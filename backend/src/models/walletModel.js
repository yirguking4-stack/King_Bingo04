const { withTransaction } = require('../config/db');
const welcome = require('../utils/welcomeBonus');

const FIRST_JOIN_BONUS = 30.0; // first-deposit bonus: added to the balance when the player's first deposit is approved (locked part, see below)
// The welcome bonus unlocks when EITHER
//   (1) the player played enough paid games of ONE game: Bingo 5, Ludo 3 or Dama 2, OR
//   (2) the games of every kind together brought the platform COMMISSION_TO_UNLOCK ETB of commission from THIS player
//       (default 20, env BONUS_UNLOCK_COMMISSION). Commission per game = the player's own stake x the table's commission %:
//       Bingo 10 ETB table 20% (= 2 ETB), every other table / Ludo / Dama 10% (Ludo 20 = 2, Dama 50 = 5).
// Refunded games never count. The player is never shown this calculation.
const GAMES_TO_UNLOCK = { bingo: 5, ludo: 3, dama: 2 };
const COMMISSION_TO_UNLOCK = Number(process.env.BONUS_UNLOCK_COMMISSION) > 0 ? Number(process.env.BONUS_UNLOCK_COMMISSION) : 20;
const GAMES_BEFORE_UNLOCK = GAMES_TO_UNLOCK; // kept for older imports
const BONUS_LOCK_MESSAGE = 'ቦነስዎን ለማውጣት ቢያንስ 5 እና ከዛ በላይ ጨዋታዎችን ይጫወቱ።';
const REFERRAL_BONUS = 20.0; // virtual credits, credited to referrer

/**
 * Creates a PENDING virtual-credit deposit request. This does not move any
 * real money — it only records that the player is requesting the admin
 * grant them virtual credits (e.g. after a promotional top-up, or after
 * arranging credit some other way outside the bot). The bot never
 * automates a real-money transfer here.
 */
async function requestVirtualDeposit(userId, amount, { senderPhone, paymentReference, proof, routing }) {
  return withTransaction(async (client) => {
    const wallet = await client.query('SELECT * FROM wallets WHERE user_id = $1 FOR UPDATE', [userId]);
    const balanceBefore = Number(wallet.rows[0].balance);

    const tx = await client.query(
      `INSERT INTO transactions (user_id, type, amount, balance_before, balance_after, status, reference_note, sender_phone, payment_reference)
       VALUES ($1, 'VIRTUAL_DEPOSIT', $2, $3, $3, 'PENDING', $4, $5, $6)
       RETURNING *`,
      [
        userId,
        amount,
        balanceBefore,
        `${/^0[79]\d{8}$/.test(senderPhone) ? 'Telebirr' : 'CBE'}: ${senderPhone} | ${paymentReference ? `TXN: ${paymentReference}` : 'Screenshot'}`,
        senderPhone,
        paymentReference || null,
      ]
    );
    if (proof) {
      await client.query(
        'INSERT INTO deposit_proofs (transaction_id, mime, data, sha256) VALUES ($1, $2, $3, $4)',
        [tx.rows[0].id, proof.mime, proof.data, proof.sha256]
      );
    }
    // which account the player paid to (admin or an agent) - decides who gets the alert / may approve
    if (routing) {
      await client.query('INSERT INTO deposit_routing (transaction_id, agent_id, method) VALUES ($1, $2, $3)', [tx.rows[0].id, routing.agentId, routing.method]);
    }
    return tx.rows[0];
  });
}

/**
 * Creates a PENDING virtual-credit withdrawal request (removes credits from
 * the in-game economy; has no real-world payout attached).
 */
async function requestVirtualWithdrawal(userId, amount, note) {
  return withTransaction(async (client) => {
    const walletRes = await client.query('SELECT * FROM wallets WHERE user_id = $1 FOR UPDATE', [userId]);
    const wallet = walletRes.rows[0];
    await welcome.ensureWelcomeColumn();
    const walletRes2 = await client.query('SELECT welcome_locked FROM wallets WHERE user_id = $1', [userId]);
    const welcomeLocked = Number(walletRes2.rows[0].welcome_locked);
    const withdrawable = Math.max(0, Number(wallet.balance) - Number(wallet.locked_balance) - welcomeLocked);

    if (amount > withdrawable) {
      const lockedBonus = (Number(wallet.locked_balance) > 0 || welcomeLocked > 0) && amount <= Number(wallet.balance);
      const err = new Error(
        lockedBonus
          ? (Number(wallet.locked_balance) > 0 ? BONUS_LOCK_MESSAGE : welcome.WELCOME_LOCK_MESSAGE)
          : 'ማውጣት የሚችሉት ቀሪ ሂሳብ (ETB) በቂ አይደለም'
      );
      err.code = 'INSUFFICIENT_BALANCE';
      err.bonusLocked = lockedBonus;
      throw err;
    }

    const tx = await client.query(
      `INSERT INTO transactions (user_id, type, amount, balance_before, balance_after, status, reference_note)
       VALUES ($1, 'VIRTUAL_WITHDRAWAL', $2, $3, $3, 'PENDING', $4)
       RETURNING *`,
      [userId, amount, wallet.balance, note || null]
    );
    return tx.rows[0];
  });
}

/**
 * Admin approves or rejects a pending transaction. Only on APPROVE does the
 * wallet balance actually change — this is the "real admin workflow acting
 * on a virtual ledger" pattern.
 */
async function reviewTransaction(transactionId, adminUserId, decision) {
  if (!['APPROVED', 'REJECTED'].includes(decision)) throw new Error('Invalid decision');

  return withTransaction(async (client) => {
    const txRes = await client.query('SELECT * FROM transactions WHERE id = $1 FOR UPDATE', [transactionId]);
    if (txRes.rowCount === 0) throw new Error('Transaction not found');
    const tx = txRes.rows[0];
    if (tx.status !== 'PENDING') throw new Error('Transaction already reviewed');

    let newBalanceAfter = tx.balance_before;
    const notices = []; // bonuses granted by this approval (used to notify the players afterwards)

    if (decision === 'APPROVED') {
      const walletRes = await client.query('SELECT * FROM wallets WHERE user_id = $1 FOR UPDATE', [tx.user_id]);
      const wallet = walletRes.rows[0];

      if (tx.type === 'VIRTUAL_DEPOSIT') {
        newBalanceAfter = Number(wallet.balance) + Number(tx.amount);
        await client.query('UPDATE wallets SET balance = $2, updated_at = now() WHERE user_id = $1', [
          tx.user_id,
          newBalanceAfter,
        ]);

        // first-ever approved deposit -> bonus + referral payout.
        // Lock the depositor's row so two simultaneous approvals can never both count as "first".
        await client.query('SELECT id FROM users WHERE id = $1 FOR UPDATE', [tx.user_id]);
        const priorDeposits = await client.query(
          `SELECT COUNT(*) FROM transactions WHERE user_id = $1 AND type = 'VIRTUAL_DEPOSIT' AND status = 'APPROVED'`,
          [tx.user_id]
        );
        if (Number(priorDeposits.rows[0].count) === 0) {
          // First-deposit bonus (30 ETB), once per player. Players who already received a bonus earlier (the short-lived
          // 50 ETB registration bonus) do not get a second one.
          const hadBonus = await client.query(`SELECT 1 FROM transactions WHERE user_id = $1 AND type = 'FIRST_JOIN_BONUS' AND reference_note IS DISTINCT FROM '${welcome.WELCOME_NOTE}' LIMIT 1`, [tx.user_id]);
          if (hadBonus.rowCount === 0) {
            await grantFirstJoinBonus(client, tx.user_id);
            notices.push({ userId: tx.user_id, amount: FIRST_JOIN_BONUS, reason: 'FIRST_JOIN_BONUS' });
          }
          const referrerId = await grantReferralBonusIfEligible(client, tx.user_id);
          if (referrerId) notices.push({ userId: referrerId, amount: REFERRAL_BONUS, reason: 'REFERRAL_BONUS' });
        }
      } else if (tx.type === 'VIRTUAL_WITHDRAWAL') {
        if (Number(wallet.balance) < Number(tx.amount)) {
          throw new Error('Wallet balance insufficient at review time');
        }
        newBalanceAfter = Number(wallet.balance) - Number(tx.amount);
        await client.query('UPDATE wallets SET balance = $2, updated_at = now() WHERE user_id = $1', [
          tx.user_id,
          newBalanceAfter,
        ]);
      }
    }

    const updated = await client.query(
      `UPDATE transactions
       SET status = $2, reviewed_by = $3, reviewed_at = now(), balance_after = $4
       WHERE id = $1 RETURNING *`,
      [transactionId, decision, adminUserId, newBalanceAfter]
    );

    await client.query(
      `INSERT INTO audit_logs (actor_user_id, action, target_type, target_id, metadata)
       VALUES ($1, $2, 'transaction', $3, $4)`,
      [adminUserId, `TRANSACTION_${decision}`, transactionId, JSON.stringify({ type: tx.type, amount: tx.amount })]
    );

    const row = updated.rows[0];
    Object.defineProperty(row, 'notices', { value: notices, enumerable: false }); // not part of the JSON response
    return row;
  });
}

async function grantFirstJoinBonus(client, userId) {  // also used by userModel.registerUser (welcome bonus)
  const walletRes = await client.query('SELECT * FROM wallets WHERE user_id = $1 FOR UPDATE', [userId]);
  const wallet = walletRes.rows[0];
  const newBalance = Number(wallet.balance) + FIRST_JOIN_BONUS;
  const newLocked = Number(wallet.locked_balance) + FIRST_JOIN_BONUS;

  await client.query('UPDATE wallets SET balance = $2, locked_balance = $3, updated_at = now() WHERE user_id = $1', [
    userId,
    newBalance,
    newLocked,
  ]);

  await client.query(
    `INSERT INTO transactions (user_id, type, amount, balance_before, balance_after, status)
     VALUES ($1, 'FIRST_JOIN_BONUS', $2, $3, $4, 'COMPLETED')`,
    [userId, FIRST_JOIN_BONUS, wallet.balance, newBalance]
  );
}

async function grantReferralBonusIfEligible(client, newUserId) {
  const userRes = await client.query('SELECT referred_by, user_id_5d FROM users WHERE id = $1', [newUserId]);
  const referredBy = userRes.rows[0].referred_by;
  const newUserId5d = userRes.rows[0].user_id_5d;
  if (!referredBy) return;

  const referrerRes = await client.query('SELECT id FROM users WHERE user_id_5d = $1', [referredBy]);
  if (referrerRes.rowCount === 0) return;
  const referrerId = referrerRes.rows[0].id;

  // Extra safety: one commission per invited player, ever.
  const note = `የተጋበዘ ተጫዋች ${newUserId5d} የመጀመሪያ deposit`;
  const already = await client.query(
    `SELECT 1 FROM transactions WHERE user_id = $1 AND type = 'REFERRAL_BONUS' AND reference_note = $2`,
    [referrerId, note]
  );
  if (already.rowCount > 0) return;

  const walletRes = await client.query('SELECT * FROM wallets WHERE user_id = $1 FOR UPDATE', [referrerId]);
  const wallet = walletRes.rows[0];
  const newBalance = Number(wallet.balance) + REFERRAL_BONUS;

  await client.query('UPDATE wallets SET balance = $2, updated_at = now() WHERE user_id = $1', [
    referrerId,
    newBalance,
  ]);

  await client.query(
    `INSERT INTO transactions (user_id, type, amount, balance_before, balance_after, status, reference_note)
     VALUES ($1, 'REFERRAL_BONUS', $2, $3, $4, 'COMPLETED', $5)`,
    [referrerId, REFERRAL_BONUS, wallet.balance, newBalance, note]
  );

  return referrerId; // caller may use this to push a realtime/notification event
}

/**
 * Unlocks the locked first-deposit bonus once the player has played GAMES_BEFORE_UNLOCK paid games.
 * Called whenever a paid game starts / finishes for a player (King Bingo, King Ludo, King Dama).
 *
 * "Games played" = paid game entries that were not refunded: every GAME_ENTRY (stake > 0) counts +1 and
 * every GAME_REFUND (cancelled / expired / left before start / voided) counts -1. This works the same for
 * all three games and also counts games a player played earlier, with no schema change.
 */
async function unlockBonusAfterGames(client, userId) {
  await welcome.ensureWelcomeColumn();
  const peek = await client.query('SELECT locked_balance, welcome_locked FROM wallets WHERE user_id = $1', [userId]);
  if (!peek.rowCount) return;
  const hasLocked = Number(peek.rows[0].locked_balance) > 0;
  const hasWelcome = Number(peek.rows[0].welcome_locked) > 0;
  if (!hasLocked && !hasWelcome) return;

  // per game kind: net number of paid games (entries minus refunds), the commission they brought and the net stake
  const played = await client.query(
    `SELECT CASE WHEN t.reference_note LIKE 'LUDO:%' THEN 'ludo'
                 WHEN t.reference_note LIKE 'DAMA:%' THEN 'dama'
                 ELSE 'bingo' END AS game,
            SUM(CASE WHEN t.type = 'GAME_ENTRY' THEN 1 ELSE -1 END) AS games,
            SUM((CASE WHEN t.type = 'GAME_ENTRY' THEN t.amount ELSE -t.amount END) * COALESCE(st.commission_percent, 10) / 100) AS commission,
            SUM(CASE WHEN t.type = 'GAME_ENTRY' THEN t.amount ELSE -t.amount END) AS stake
       FROM transactions t
       LEFT JOIN game_rooms gr ON gr.id = t.game_room_id
       LEFT JOIN stake_tiers st ON st.id = gr.stake_tier_id
      WHERE t.user_id = $1 AND t.type IN ('GAME_ENTRY', 'GAME_REFUND') AND t.status = 'COMPLETED' AND t.amount > 0
      GROUP BY 1`,
    [userId]
  );

  if (hasLocked) {
    const oneGameEnough = played.rows.some((r) => Number(r.games) >= GAMES_TO_UNLOCK[r.game]);
    const commission = played.rows.reduce((sum, r) => sum + Number(r.commission), 0);
    if (oneGameEnough || commission >= COMMISSION_TO_UNLOCK) {
      await client.query('UPDATE wallets SET locked_balance = 0, updated_at = now() WHERE user_id = $1 AND locked_balance > 0', [userId]);
    }
  }
  if (hasWelcome) {
    const stake = played.rows.reduce((sum, r) => sum + Number(r.stake), 0);
    if (stake >= welcome.WELCOME_TURNOVER) {
      await client.query('UPDATE wallets SET welcome_locked = 0, updated_at = now() WHERE user_id = $1 AND welcome_locked > 0', [userId]);
    }
  }
}

module.exports = {
  FIRST_JOIN_BONUS,
  GAMES_TO_UNLOCK,
  COMMISSION_TO_UNLOCK,
  BONUS_LOCK_MESSAGE,
  REFERRAL_BONUS,
  requestVirtualDeposit,
  requestVirtualWithdrawal,
  reviewTransaction,
  grantFirstJoinBonus,
  grantReferralBonusIfEligible,
  GAMES_BEFORE_UNLOCK,
  unlockBonusAfterGames,
  unlockBonusAfterFirstGame: unlockBonusAfterGames, // old name, kept so nothing else breaks
};
