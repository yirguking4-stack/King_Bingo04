const express = require('express');
const { query } = require('../config/db');
const { requireAuth, requireAdmin, requirePerm, requireOwner, noAgent } = require('../middleware/auth');
const { adminAccess } = require('../utils/adminPerms');
const walletModel = require('../models/walletModel');
const { ensureProofTable, ensureCbeTable } = require('../utils/botTables');
const { ensureAgentTables } = require('../utils/agentTables');
const { notifyReviewResult, notifyAdminAdjust } = require('../utils/balanceNotify');

const router = express.Router();
router.use(requireAuth, requireAdmin);

// What may the logged-in admin do? The panel uses this to show only the allowed pages and buttons.
router.get('/me', async (req, res) => {
  const a = await adminAccess(req.user);
  res.json({ owner: a.owner, agent: a.agent === true, permissions: a.perms, userId5d: req.user.user_id_5d, username: req.user.username });
});

// ---- Dashboard ----
// Needs the Dashboard switch. Inside it every card only appears when the switch behind it is ON.
// The daily COMMISSION (King Bingo / King Ludo / King Dama) is for the OWNER only - never sent to an agent or a limited admin.
const DAY_TZ = 'Africa/Addis_Ababa';

async function commissionByDay(days) {
  const sources = [
    ['bingo', 'game_rooms'],
    ['ludo', 'ludo_rooms'],
    ['dama', 'dama_rooms'],
  ];
  const map = new Map();
  for (const [game, table] of sources) {
    try {
      const r = await query(
        `SELECT to_char((ended_at AT TIME ZONE '${DAY_TZ}')::date, 'YYYY-MM-DD') AS day, COALESCE(SUM(commission_taken), 0) AS c
           FROM ${table}
          WHERE status = 'FINISHED' AND ended_at IS NOT NULL
            AND (ended_at AT TIME ZONE '${DAY_TZ}')::date > ((now() AT TIME ZONE '${DAY_TZ}')::date - $1::int)
          GROUP BY 1`,
        [days]
      );
      for (const row of r.rows) {
        const d = map.get(row.day) || { date: row.day, bingo: 0, ludo: 0, dama: 0 };
        d[game] = Number(row.c);
        map.set(row.day, d);
      }
    } catch (err) {
      console.error(`[dashboard] commission ${table}:`, err.message); // table missing = that game has no commission yet
    }
  }
  const today = (await query(`SELECT to_char((now() AT TIME ZONE '${DAY_TZ}')::date, 'YYYY-MM-DD') AS d`)).rows[0].d;
  const out = [];
  for (let i = 0; i < days; i += 1) {
    const t = new Date(`${today}T00:00:00Z`);
    t.setUTCDate(t.getUTCDate() - i);
    const key = t.toISOString().slice(0, 10);
    const d = map.get(key) || { date: key, bingo: 0, ludo: 0, dama: 0 };
    out.push({ ...d, total: d.bingo + d.ludo + d.dama });
  }
  return out; // newest first, today = out[0]
}

router.get('/dashboard', requirePerm('dashboard'), async (req, res) => {
  const a = await adminAccess(req.user);
  const can = (p) => a.owner || a.perms[p] === true;
  const out = { totalUsers: Number((await query('SELECT COUNT(*) FROM users')).rows[0].count) };
  if (can('approve')) out.pendingTransactions = Number((await query(`SELECT COUNT(*) FROM transactions WHERE status = 'PENDING'`)).rows[0].count);
  if (can('games')) out.roomsToday = Number((await query('SELECT COUNT(*) FROM game_rooms WHERE created_at >= CURRENT_DATE')).rows[0].count);
  if (a.owner) {
    out.totalVirtualCreditsInCirculation = Number((await query('SELECT COALESCE(SUM(balance),0) AS total FROM wallets')).rows[0].total);
    const days = await commissionByDay(14);
    out.commission = { today: days[0], days };
  }
  res.json(out);
});

// ---- Users ----
router.get('/users', requirePerm('adjust', 'suspend'), async (req, res) => {
  const { search } = req.query;
  let sql = `SELECT u.id, u.user_id_5d, u.referred_by, u.username, u.telegram_id, u.status, u.created_at, w.balance, w.locked_balance
             FROM users u JOIN wallets w ON w.user_id = u.id`;
  const params = [];
  if (search) {
    params.push(`%${search}%`);
    sql += ` WHERE u.username ILIKE $1 OR u.user_id_5d = $2 OR u.referred_by ILIKE $1`;
    params.push(search);
  }
  sql += ' ORDER BY u.created_at DESC LIMIT 200';
  const result = await query(sql, params);
  res.json(result.rows);
});

router.patch('/users/:id/status', requirePerm('suspend'), async (req, res) => {
  const { status } = req.body;
  if (!['ACTIVE', 'SUSPENDED', 'BANNED'].includes(status)) {
    return res.status(400).json({ error: 'Invalid status' });
  }
  const target = await query('SELECT id, is_admin FROM users WHERE id = $1', [req.params.id]);
  if (target.rowCount === 0) return res.status(404).json({ error: 'User not found' });
  if (target.rows[0].is_admin && status !== 'ACTIVE') {
    return res.status(400).json({ error: 'Admin account cannot be suspended or banned' });
  }
  const result = await query('UPDATE users SET status = $2, updated_at = now() WHERE id = $1 RETURNING *', [
    req.params.id,
    status,
  ]);
  await query(
    `INSERT INTO audit_logs (actor_user_id, action, target_type, target_id, metadata)
     VALUES ($1, 'USER_STATUS_CHANGED', 'user', $2, $3)`,
    [req.user.id, req.params.id, JSON.stringify({ newStatus: status })]
  );
  res.json(result.rows[0]);
});

// Admin manual credit/debit adjustment (e.g. promotional grant, correction)
router.post('/users/:id/adjust-balance', requirePerm('adjust'), async (req, res) => {
  // a limited admin may not change his own balance (the owner is not restricted)
  if (!req.adminAccess.owner && String(req.params.id) === String(req.user.id)) {
    return res.status(403).json({ error: 'የራስዎን Balance መቀየር አይችሉም።' });
  }
  const { amount, direction, reason } = req.body; // direction: 'CREDIT' | 'DEBIT'
  const amt = Number(amount);
  if (!amt || amt <= 0) return res.status(400).json({ error: 'Amount must be positive' });
  if (!['CREDIT', 'DEBIT'].includes(direction)) return res.status(400).json({ error: 'Invalid direction' });

  const { withTransaction } = require('../config/db');
  let result;
  try {
  result = await withTransaction(async (client) => {
    const walletRes = await client.query('SELECT * FROM wallets WHERE user_id = $1 FOR UPDATE', [req.params.id]);
    if (walletRes.rowCount === 0) throw new Error('Wallet not found');
    const wallet = walletRes.rows[0];

    const delta = direction === 'CREDIT' ? amt : -amt;
    const newBalance = Number(wallet.balance) + delta;
    if (newBalance < 0) throw new Error('Resulting balance would be negative');

    await client.query('UPDATE wallets SET balance = $2, updated_at = now() WHERE user_id = $1', [
      req.params.id,
      newBalance,
    ]);

    const tx = await client.query(
      `INSERT INTO transactions (user_id, type, amount, balance_before, balance_after, status, reference_note, reviewed_by, reviewed_at)
       VALUES ($1, $2, $3, $4, $5, 'COMPLETED', $6, $7, now()) RETURNING *`,
      [
        req.params.id,
        direction === 'CREDIT' ? 'ADMIN_CREDIT' : 'ADMIN_DEBIT',
        amt,
        wallet.balance,
        newBalance,
        reason || null,
        req.user.id,
      ]
    );

    await client.query(
      `INSERT INTO audit_logs (actor_user_id, action, target_type, target_id, metadata)
       VALUES ($1, $2, 'user', $3, $4)`,
      [req.user.id, `BALANCE_${direction}`, req.params.id, JSON.stringify({ amount: amt, reason })]
    );

    return tx.rows[0];
  });
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }

  notifyAdminAdjust({ userId: req.params.id, direction, amount: amt, reason }); // tell the player (fire-and-forget)
  res.json(result);
});

// ---- Transactions (deposit/withdrawal approval workflow) ----
router.get('/transactions', requirePerm('approve'), noAgent, async (req, res) => {
  const { status, type } = req.query;
  await Promise.all([ensureProofTable(), ensureAgentTables()]);
  let sql = `SELECT t.*, u.user_id_5d, u.username,
                    dr.method AS pay_method, au.username AS pay_agent_username,
                    EXISTS (SELECT 1 FROM deposit_proofs dp WHERE dp.transaction_id = t.id) AS has_proof
               FROM transactions t JOIN users u ON u.id = t.user_id
               LEFT JOIN deposit_routing dr ON dr.transaction_id = t.id
               LEFT JOIN agents ag ON ag.id = dr.agent_id
               LEFT JOIN users au ON au.id = ag.user_id
              WHERE 1=1`;
  const params = [];
  if (status) {
    params.push(status);
    sql += ` AND t.status = $${params.length}`;
  }
  if (type) {
    params.push(type);
    sql += ` AND t.type = $${params.length}`;
  }
  sql += ' ORDER BY t.created_at DESC LIMIT 200';
  const result = await query(sql, params);
  res.json(result.rows);
});

// the screenshot a player attached to a deposit request
router.get('/transactions/:id/proof', requirePerm('approve'), noAgent, async (req, res) => {
  const id = parseInt(req.params.id, 10);
  if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid id' });
  await ensureProofTable();
  const r = await query('SELECT mime, data FROM deposit_proofs WHERE transaction_id = $1', [id]);
  if (r.rowCount === 0) return res.status(404).json({ error: 'No screenshot' });
  res.set('Content-Type', r.rows[0].mime);
  res.set('Cache-Control', 'private, max-age=3600');
  res.send(r.rows[0].data);
});

router.post('/transactions/:id/review', requirePerm('approve'), noAgent, async (req, res) => {
  const { decision } = req.body; // 'APPROVED' | 'REJECTED'
  try {
    // a limited admin may not approve his own request (the owner is not restricted)
    if (!req.adminAccess.owner) {
      const own = await query('SELECT user_id FROM transactions WHERE id = $1', [req.params.id]);
      if (own.rowCount && String(own.rows[0].user_id) === String(req.user.id)) {
        return res.status(403).json({ error: 'የራስዎን ጥያቄ ማጽደቅ አይችሉም።' });
      }
    }
    const tx = await walletModel.reviewTransaction(req.params.id, req.user.id, decision);
    notifyReviewResult(tx, tx.notices || []); // tell the player (fire-and-forget)
    res.json(tx);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// ---- Game rooms ----
router.get('/rooms', requirePerm('games'), async (req, res) => {
  const result = await query(
    `SELECT gr.*, st.entry_credits, st.commission_percent,
            (SELECT COUNT(*) FROM game_entries ge WHERE ge.game_room_id = gr.id) AS player_count
     FROM game_rooms gr JOIN stake_tiers st ON st.id = gr.stake_tier_id
     ORDER BY gr.created_at DESC LIMIT 100`
  );
  res.json(result.rows);
});

// ---- King Bingo game history (finished + cancelled) ----
router.get('/bingo/history', requirePerm('games'), async (req, res) => {
  const result = await query(
    `SELECT gr.room_code, gr.status, gr.winner_pattern, gr.pot_total, gr.commission_taken, gr.started_at, gr.ended_at, gr.created_at,
            st.entry_credits AS bet_amount,
            CASE WHEN gr.status = 'FINISHED' THEN 'FINISHED' WHEN gr.started_at IS NULL THEN 'EXPIRED' ELSE 'CANCELLED' END AS end_reason,
            (SELECT COALESCE(SUM(e.prize_credits), 0) FROM game_entries e WHERE e.game_room_id = gr.id AND e.is_winner) AS prize,
            COALESCE((SELECT json_agg(json_build_object('id_5d', u.user_id_5d, 'username', u.username) ORDER BY e.id)
                      FROM game_entries e JOIN users u ON u.id = e.user_id
                      WHERE e.game_room_id = gr.id AND e.is_winner), '[]'::json) AS winners
       FROM game_rooms gr JOIN stake_tiers st ON st.id = gr.stake_tier_id
      WHERE gr.status IN ('FINISHED', 'CANCELLED')
      ORDER BY gr.ended_at DESC NULLS LAST, gr.id DESC LIMIT 200`
  );
  res.json(result.rows);
});

// ---- Audit logs ----
router.get('/audit-logs', requirePerm('audit'), async (req, res) => {
  const result = await query(
    `SELECT al.*, u.user_id_5d AS actor_user_id_5d, u.username AS actor_username
     FROM audit_logs al LEFT JOIN users u ON u.id = al.actor_user_id
     ORDER BY al.created_at DESC LIMIT 300`
  );
  res.json(result.rows);
});

// ---- Settings (Telebirr display info, editable by admin) ----
router.get('/settings', requirePerm('settings'), async (req, res) => {
  const result = await query('SELECT key, value FROM admin_settings');
  res.json(result.rows);
});

router.put('/settings/:key', requirePerm('settings'), async (req, res) => {
  const { value } = req.body;
  const result = await query(
    `INSERT INTO admin_settings (key, value) VALUES ($1, $2)
     ON CONFLICT (key) DO UPDATE SET value = $2, updated_at = now() RETURNING *`,
    [req.params.key, value]
  );
  res.json(result.rows[0]);
});

// ---- CBE accounts (shown on the players' Deposit page for copying) ----
function cleanCbe(body) {
  const accountName = String(body.accountName || '').trim().slice(0, 80);
  const accountNumber = String(body.accountNumber || '').replace(/\s+/g, '');
  if (!accountName) return { error: 'Account name is required' };
  if (!/^[0-9]{6,20}$/.test(accountNumber)) return { error: 'Account number must be 6-20 digits' };
  return { accountName, accountNumber };
}

router.get('/cbe-accounts', requirePerm('settings'), async (req, res) => {
  await ensureCbeTable();
  const r = await query('SELECT id, account_name, account_number FROM cbe_accounts ORDER BY sort_order, id');
  res.json(r.rows.map((x) => ({ id: x.id, accountName: x.account_name, accountNumber: x.account_number })));
});

router.post('/cbe-accounts', requirePerm('settings'), async (req, res) => {
  await ensureCbeTable();
  const c = cleanCbe(req.body);
  if (c.error) return res.status(400).json({ error: c.error });
  const r = await query(
    `INSERT INTO cbe_accounts (account_name, account_number, sort_order)
     VALUES ($1, $2, COALESCE((SELECT MAX(sort_order) + 1 FROM cbe_accounts), 0)) RETURNING id, account_name, account_number`,
    [c.accountName, c.accountNumber]
  );
  await query(
    `INSERT INTO audit_logs (actor_user_id, action, target_type, target_id, metadata) VALUES ($1, 'CBE_ACCOUNT_ADDED', 'cbe_account', $2, $3)`,
    [req.user.id, r.rows[0].id, JSON.stringify({ accountName: c.accountName })]
  );
  res.status(201).json({ id: r.rows[0].id, accountName: r.rows[0].account_name, accountNumber: r.rows[0].account_number });
});

router.put('/cbe-accounts/:id', requirePerm('settings'), async (req, res) => {
  await ensureCbeTable();
  const id = parseInt(req.params.id, 10);
  if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid id' });
  const c = cleanCbe(req.body);
  if (c.error) return res.status(400).json({ error: c.error });
  const r = await query(
    `UPDATE cbe_accounts SET account_name = $2, account_number = $3, updated_at = now()
     WHERE id = $1 RETURNING id, account_name, account_number`,
    [id, c.accountName, c.accountNumber]
  );
  if (r.rowCount === 0) return res.status(404).json({ error: 'Account not found' });
  await query(
    `INSERT INTO audit_logs (actor_user_id, action, target_type, target_id, metadata) VALUES ($1, 'CBE_ACCOUNT_UPDATED', 'cbe_account', $2, $3)`,
    [req.user.id, id, JSON.stringify({ accountName: c.accountName })]
  );
  res.json({ id: r.rows[0].id, accountName: r.rows[0].account_name, accountNumber: r.rows[0].account_number });
});

router.delete('/cbe-accounts/:id', requirePerm('settings'), async (req, res) => {
  await ensureCbeTable();
  const id = parseInt(req.params.id, 10);
  if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid id' });
  const r = await query('DELETE FROM cbe_accounts WHERE id = $1 RETURNING id', [id]);
  if (r.rowCount === 0) return res.status(404).json({ error: 'Account not found' });
  await query(
    `INSERT INTO audit_logs (actor_user_id, action, target_type, target_id) VALUES ($1, 'CBE_ACCOUNT_DELETED', 'cbe_account', $2)`,
    [req.user.id, id]
  );
  res.json({ ok: true });
});

module.exports = router;
