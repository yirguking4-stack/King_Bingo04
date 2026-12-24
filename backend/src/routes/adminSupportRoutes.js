const express = require('express');
const { query, withTransaction } = require('../config/db');
const { requireAuth, requireAdmin, requireOwner } = require('../middleware/auth');
const { ensureSupportTable } = require('../support/supportStore');
const { tg } = require('../utils/telegramApi');

// OWNER ONLY - agents and limited admins never see support requests.
const router = express.Router();
router.use(requireAuth, requireAdmin, requireOwner);

router.get('/', async (req, res) => {
  await ensureSupportTable();
  const done = req.query.status === 'DONE';
  const r = await query(
    `SELECT s.id, s.kind, s.payload, s.status, s.created_at, s.reviewed_at, u.user_id_5d, u.username
       FROM support_requests s JOIN users u ON u.id = s.user_id
      WHERE ${done ? "s.status <> 'OPEN'" : "s.status = 'OPEN'"}
      ORDER BY s.created_at DESC LIMIT 200`
  );
  res.json(r.rows);
});

router.get('/:id', async (req, res) => {
  await ensureSupportTable();
  const r = await query(
    `SELECT s.*, u.user_id_5d, u.username, u.id AS uid, w.balance
       FROM support_requests s JOIN users u ON u.id = s.user_id LEFT JOIN wallets w ON w.user_id = u.id
      WHERE s.id = $1`,
    [req.params.id]
  );
  if (!r.rowCount) return res.status(404).json({ error: 'Not found' });
  const s = r.rows[0];
  const history = await query(
    `SELECT id, type, amount, status, payment_reference, sender_phone, reference_note, created_at
       FROM transactions WHERE user_id = $1 AND type IN ('VIRTUAL_DEPOSIT','VIRTUAL_WITHDRAWAL','ADMIN_CREDIT','ADMIN_DEBIT')
      ORDER BY created_at DESC LIMIT 12`,
    [s.uid]
  );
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
    player: { id: s.uid, userId5d: s.user_id_5d, username: s.username, balance: Number(s.balance || 0) },
    history: history.rows,
    matchingTransactions: match,
  });
});

// decision: APPROVE | REJECT, optional comment, optional balance adjustment { direction: CREDIT|DEBIT, amount }
router.post('/:id/review', async (req, res) => {
  await ensureSupportTable();
  const decision = String(req.body.decision || '');
  if (!['APPROVE', 'REJECT'].includes(decision)) return res.status(400).json({ error: 'Invalid decision' });
  const comment = String(req.body.comment || '').trim().slice(0, 400);
  const adj = req.body.adjust && Number(req.body.adjust.amount) > 0 ? req.body.adjust : null;
  if (adj && !['CREDIT', 'DEBIT'].includes(adj.direction)) return res.status(400).json({ error: 'Invalid direction' });

  let outcome;
  try {
    outcome = await withTransaction(async (client) => {
      const r = await client.query('SELECT * FROM support_requests WHERE id = $1 FOR UPDATE', [req.params.id]);
      if (!r.rowCount) throw new Error('Request not found');
      const sr = r.rows[0];
      if (sr.status !== 'OPEN') throw new Error('This request was already answered');

      let adjusted = null;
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
        [req.user.id, sr.id, JSON.stringify({ decision, adjusted })]
      );
      return { sr, adjusted };
    });
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }

  // tell the player (fire and forget)
  (async () => {
    try {
      const u = await query('SELECT telegram_id FROM users WHERE id = $1', [outcome.sr.user_id]);
      if (!u.rowCount) return;
      const adjusted = outcome.adjusted;
      const lines = [
        decision === 'APPROVE' ? '✅ ጥያቄዎ ተረጋግጧል።' : '❌ ጥያቄዎ ተቀባይነት አላገኘም።',
        adjusted ? `${adjusted.direction === 'CREDIT' ? '💰 +' : '➖ -'}${adjusted.amount} ETB ሂሳብዎ ተስተካክሏል።` : null,
        comment ? `📝 ${comment}` : null,
      ].filter(Boolean);
      await tg('sendMessage', { chat_id: u.rows[0].telegram_id, text: lines.join('\n') });
    } catch (e) {
      console.error('[support] notify failed:', e.message);
    }
  })();

  res.json({ ok: true });
});

module.exports = router;
