const express = require('express');
const { query, withTransaction } = require('../config/db');
const { requireAuth, requireAdmin, requireOwner } = require('../middleware/auth');
const { ensureSupportTable } = require('../support/supportStore');
const { tg } = require('../utils/telegramApi');
const { transferAccount } = require('../support/accountTransfer');

// OWNER ONLY - agents and limited admins never see support requests.
const router = express.Router();
router.use(requireAuth, requireAdmin, requireOwner);

async function recentMoney(userId) {
  if (!userId) return [];
  const r = await query(
    `SELECT id, type, amount, status, payment_reference, sender_phone, reference_note, created_at
       FROM transactions WHERE user_id = $1 AND type IN ('VIRTUAL_DEPOSIT','VIRTUAL_WITHDRAWAL','ADMIN_CREDIT','ADMIN_DEBIT')
      ORDER BY created_at DESC LIMIT 12`,
    [userId]
  );
  return r.rows;
}

// last games of each kind, so a game complaint can be checked (a missing table only hides that game)
async function recentGames(userId) {
  if (!userId) return [];
  const sql = [
    `SELECT 'Bingo' AS game, gr.room_code, st.entry_credits AS bet, gr.status, ge.is_winner, gr.started_at AS at
       FROM game_entries ge JOIN game_rooms gr ON gr.id = ge.game_room_id LEFT JOIN stake_tiers st ON st.id = gr.stake_tier_id
      WHERE ge.user_id = $1 ORDER BY gr.id DESC LIMIT 8`,
    `SELECT 'Ludo' AS game, r.room_code, r.bet_amount AS bet, CASE WHEN p.status = 'REMOVED' THEN 'REMOVED' ELSE r.status END AS status, p.is_winner, r.created_at AS at
       FROM ludo_players p JOIN ludo_rooms r ON r.id = p.room_id WHERE p.user_id = $1 ORDER BY r.id DESC LIMIT 8`,
    `SELECT 'Dama' AS game, r.room_code, r.bet_amount AS bet, r.status, (r.winner_user_id = $1) AS is_winner, r.created_at AS at
       FROM dama_players p JOIN dama_rooms r ON r.id = p.room_id WHERE p.user_id = $1 ORDER BY r.id DESC LIMIT 8`,
  ];
  const out = await Promise.all(sql.map((q) => query(q, [userId]).then((r) => r.rows).catch((e) => { console.error('[support] games:', e.message); return []; })));
  return out.flat();
}

router.get('/', async (req, res) => {
  await ensureSupportTable();
  const done = req.query.status === 'DONE';
  const r = await query(
    `SELECT s.id, s.kind, s.payload, s.status, s.created_at, s.reviewed_at, u.user_id_5d, COALESCE(u.username, s.tg_username) AS username
       FROM support_requests s LEFT JOIN users u ON u.id = s.user_id
      WHERE ${done ? "s.status <> 'OPEN'" : "s.status = 'OPEN'"}
      ORDER BY s.created_at DESC LIMIT 200`
  );
  res.json(r.rows);
});

router.get('/:id', async (req, res) => {
  await ensureSupportTable();
  const r = await query(
    `SELECT s.*, u.user_id_5d, u.username, u.id AS uid, w.balance
       FROM support_requests s LEFT JOIN users u ON u.id = s.user_id LEFT JOIN wallets w ON w.user_id = u.id
      WHERE s.id = $1`,
    [req.params.id]
  );
  if (!r.rowCount) return res.status(404).json({ error: 'Not found' });
  const s = r.rows[0];
  const history = await recentMoney(s.uid);
  // account change: show the OLD account next to the claim, so the two can be compared
  let oldAccount = null;
  if (s.kind === 'account') {
    const o = await query(
      `SELECT u.id, u.user_id_5d, u.username, u.phone_number, u.status, COALESCE(w.balance, 0) AS balance
         FROM users u LEFT JOIN wallets w ON w.user_id = u.id WHERE u.user_id_5d = $1`,
      [s.payload.oldPlayerId]
    );
    if (o.rowCount) {
      const x = o.rows[0];
      oldAccount = {
        userId5d: x.user_id_5d, username: x.username, phone: x.phone_number, status: x.status, balance: Number(x.balance),
        history: await recentMoney(x.id), games: await recentGames(x.id),
      };
    }
  }
  let match = [];
  if (s.reference) {
    const m = await query(
      `SELECT id, user_id, amount, status, payment_reference, created_at FROM transactions
        WHERE UPPER(payment_reference) = $1 LIMIT 5`,
      [s.reference]
    );
    match = m.rows;
  }
  res.json({
    id: s.id,
    kind: s.kind,
    payload: s.payload,
    status: s.status,
    adminComment: s.admin_comment,
    createdAt: s.created_at,
    player: { id: s.uid, userId5d: s.user_id_5d, username: s.username || s.tg_username, telegramId: s.telegram_id, balance: Number(s.balance || 0) },
    oldAccount,
    games: await recentGames(s.uid),
    history,
    matchingTransactions: match,
  });
});

// decision: APPROVE | REJECT (REJECT needs a reason), optional balance adjustment { direction: CREDIT|DEBIT, amount }
router.post('/:id/review', async (req, res) => {
  await ensureSupportTable();
  const decision = String(req.body.decision || '');
  if (!['APPROVE', 'REJECT'].includes(decision)) return res.status(400).json({ error: 'Invalid decision' });
  const comment = String(req.body.comment || '').trim().slice(0, 400);
  const adj = req.body.adjust && Number(req.body.adjust.amount) > 0 ? req.body.adjust : null;
  if (adj && !['CREDIT', 'DEBIT'].includes(adj.direction)) return res.status(400).json({ error: 'Invalid direction' });

  if (decision === 'REJECT' && comment.length < 3) return res.status(400).json({ error: 'Reject ለማድረግ ምክንያቱን ይጻፉ።' });

  let outcome;
  try {
    outcome = await withTransaction(async (client) => {
      const r = await client.query('SELECT * FROM support_requests WHERE id = $1 FOR UPDATE', [req.params.id]);
      if (!r.rowCount) throw new Error('Request not found');
      const sr = r.rows[0];
      if (sr.status !== 'OPEN') throw new Error('This request was already answered');

      let adjusted = null;
      let transfer = null;
      if (sr.kind === 'account' && decision === 'APPROVE') transfer = await transferAccount(client, sr, req.user.id);
      if (adj && (sr.kind === 'account' || !sr.user_id)) throw new Error('Balance of an account change moves by itself');
      if (adj) {
        const amt = Number(adj.amount);
        const w = await client.query('SELECT balance FROM wallets WHERE user_id = $1 FOR UPDATE', [sr.user_id]);
        if (!w.rowCount) throw new Error('Wallet not found');
        const before = Number(w.rows[0].balance);
        const after = before + (adj.direction === 'CREDIT' ? amt : -amt);
        if (after < 0) throw new Error('Resulting balance would be negative');
        await client.query('UPDATE wallets SET balance = $2, updated_at = now() WHERE user_id = $1', [sr.user_id, after]);
        await client.query(
          `INSERT INTO transactions (user_id, type, amount, balance_before, balance_after, status, reference_note, reviewed_by, reviewed_at)
           VALUES ($1, $2, $3, $4, $5, 'COMPLETED', $6, $7, now())`,
          [sr.user_id, adj.direction === 'CREDIT' ? 'ADMIN_CREDIT' : 'ADMIN_DEBIT', amt, before, after, `Support #${sr.id}`, req.user.id]
        );
        adjusted = { direction: adj.direction, amount: amt };
      }

      await client.query(
        `UPDATE support_requests SET status = $2, admin_comment = $3, reviewed_by = $4, reviewed_at = now() WHERE id = $1`,
        [sr.id, decision === 'APPROVE' ? 'APPROVED' : 'REJECTED', comment || null, req.user.id]
      );
      await client.query(
        `INSERT INTO audit_logs (actor_user_id, action, target_type, target_id, metadata)
         VALUES ($1, 'SUPPORT_REVIEWED', 'support_request', $2, $3)`,
        [req.user.id, sr.id, JSON.stringify({ decision, adjusted, transfer })]
      );
      return { sr, adjusted, transfer };
    });
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }

  // tell the player (fire and forget)
  (async () => {
    try {
      const { sr, adjusted, transfer } = outcome;
      let chat = sr.telegram_id;
      if (!chat && sr.user_id) chat = (await query('SELECT telegram_id FROM users WHERE id = $1', [sr.user_id])).rows[0]?.telegram_id;
      if (!chat) return;
      const lines = [
        decision === 'APPROVE' ? `✅ ጥያቄዎ (#${sr.id}) ተረጋግጧል።` : `❌ ጥያቄዎ (#${sr.id}) ውድቅ ሆኗል።`,
        adjusted ? `${adjusted.direction === 'CREDIT' ? '💰 +' : '➖ -'}${adjusted.amount} ETB ሂሳብዎ ተስተካክሏል።` : null,
        transfer ? `🔁 የቀድሞ አካውንትዎ (ID ${transfer.oldUserId5d}) ቀሪ ሂሳብ ${transfer.amount.toFixed(2)} ETB ወደዚህ Telegram ተዛውሯል። /start ይላኩ።` : null,
        comment ? `📝 ${decision === 'REJECT' ? 'ምክንያት' : 'ማስታወሻ'}፦ ${comment}` : null,
      ].filter(Boolean);
      await tg('sendMessage', { chat_id: chat, text: lines.join('\n') });
      // warn the old Telegram too, in case somebody else claimed the account
      if (transfer && transfer.oldTelegramId) {
        await tg('sendMessage', { chat_id: transfer.oldTelegramId, text: `⚠️ KING BINGO አካውንትዎ (ID ${transfer.oldUserId5d}) ወደ ሌላ Telegram ተዛውሯል። እርስዎ ካልጠየቁ ወዲያውኑ አድሚኑን ያነጋግሩ።` }).catch(() => {});
      }
    } catch (e) {
      console.error('[support] notify failed:', e.message);
    }
  })();

  res.json({ ok: true });
});

module.exports = router;
