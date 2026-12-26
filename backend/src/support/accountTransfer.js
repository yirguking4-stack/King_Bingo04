const { ensureWelcomeColumn } = require('../utils/welcomeBonus');
const { ensureAgentTables } = require('../utils/agentTables');

/**
 * An approved "account change" request, inside the review transaction.
 *  - new Telegram NOT registered yet: the old account is re-pointed to it (Player ID, balance, history all stay).
 *  - new Telegram already registered: the whole balance (locked bonus too) moves to the new account, old one is suspended.
 */
async function transferAccount(client, sr, adminId) {
  await ensureWelcomeColumn();
  await ensureAgentTables();
  const o = await client.query('SELECT * FROM users WHERE user_id_5d = $1 FOR UPDATE', [sr.payload.oldPlayerId]);
  const old = o.rows[0];
  if (!old) throw new Error('No account has that old Player ID');
  if (old.status !== 'ACTIVE') throw new Error('The old account is not active');
  const agent = await client.query('SELECT 1 FROM agents WHERE user_id = $1', [old.id]);
  if (old.is_admin || agent.rowCount) throw new Error('Admin / agent accounts cannot be transferred');
  if (String(old.telegram_id) === String(sr.telegram_id)) throw new Error('This Telegram already owns that account');

  const w = await client.query('SELECT * FROM wallets WHERE user_id = $1 FOR UPDATE', [old.id]);
  const amount = Number(w.rows[0]?.balance || 0);
  const n = await client.query('SELECT * FROM users WHERE telegram_id = $1 FOR UPDATE', [sr.telegram_id]);
  const fresh = n.rows[0];

  if (!fresh) {
    await client.query('UPDATE users SET telegram_id = $2, username = $3, updated_at = now() WHERE id = $1', [old.id, sr.telegram_id, sr.tg_username]);
    return { oldUserId5d: old.user_id_5d, oldTelegramId: old.telegram_id, amount };
  }
  if (fresh.status !== 'ACTIVE') throw new Error('The new account is not active');

  const nw = await client.query('SELECT * FROM wallets WHERE user_id = $1 FOR UPDATE', [fresh.id]);
  if (!w.rowCount || !nw.rowCount) throw new Error('Wallet not found');
  const before = Number(nw.rows[0].balance);
  await client.query(
    `UPDATE wallets SET balance = balance + $2, locked_balance = locked_balance + $3, welcome_locked = welcome_locked + $4, updated_at = now() WHERE user_id = $1`,
    [fresh.id, amount, w.rows[0].locked_balance, w.rows[0].welcome_locked]
  );
  await client.query('UPDATE wallets SET balance = 0, locked_balance = 0, welcome_locked = 0, updated_at = now() WHERE user_id = $1', [old.id]);
  if (amount > 0) {
    const ledger = `INSERT INTO transactions (user_id, type, amount, balance_before, balance_after, status, reference_note, reviewed_by, reviewed_at)
                    VALUES ($1, $2, $3, $4, $5, 'COMPLETED', $6, $7, now())`;
    await client.query(ledger, [old.id, 'ADMIN_DEBIT', amount, amount, 0, `Account change #${sr.id} -> ${fresh.user_id_5d}`, adminId]);
    await client.query(ledger, [fresh.id, 'ADMIN_CREDIT', amount, before, before + amount, `Account change #${sr.id} <- ${old.user_id_5d}`, adminId]);
  }
  await client.query(`UPDATE users SET status = 'SUSPENDED', updated_at = now() WHERE id = $1`, [old.id]);
  return { oldUserId5d: old.user_id_5d, oldTelegramId: old.telegram_id, amount };
}

module.exports = { transferAccount };
