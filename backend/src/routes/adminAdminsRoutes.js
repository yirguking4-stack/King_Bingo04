const express = require('express');
const { query, withTransaction } = require('../config/db');
const { requireAuth, requireAdmin, requireOwner } = require('../middleware/auth');
const userModel = require('../models/userModel');
const { generateCode, hashCode } = require('../utils/agents');
const { ensureAgentTables } = require('../utils/agentTables');
const { PERMISSIONS, ensureAdminTables } = require('../utils/adminPerms');

/**
 * Managing the OTHER admins - OWNER ONLY (an admin that has no permission row).  /api/admin/admins
 * A limited admin never sees or reaches this, whatever switches are on for him.
 */
const router = express.Router();
router.use(requireAuth, requireAdmin, requireOwner);

const normUsername = (s) => String(s || '').trim().replace(/^@/, '').toLowerCase();


const { normalizeEthioPhone } = require('../utils/validators');

/** Finds ONE player from any of: playerId, username, telegramId, phone. All the given values must match the same player. */
async function findPlayer(b) {
  const playerId = String(b.playerId || '').trim();
  const username = normUsername(b.username);
  const telegramId = String(b.telegramId || '').trim();
  const phoneRaw = String(b.phone || '').trim();
  if (!playerId && !username && !telegramId && !phoneRaw) {
    return { status: 400, error: 'Player ID፣ Username፣ Telegram ID ወይም ስልክ ቁጥር ቢያንስ አንዱን ያስገቡ።' };
  }
  const where = [];
  const args = [];
  if (playerId) {
    if (!/^[0-9]{5}$/.test(playerId)) return { status: 400, error: 'Player ID 5 ቁጥር መሆን አለበት (ለምሳሌ 00005)።' };
    args.push(playerId);
    where.push(`user_id_5d = $${args.length}`);
  }
  if (username) {
    args.push(username);
    where.push(`lower(username) = $${args.length}`);
  }
  if (telegramId) {
    if (!/^[0-9]{5,15}$/.test(telegramId)) return { status: 400, error: 'Telegram ID ቁጥር ብቻ መሆን አለበት።' };
    args.push(telegramId);
    where.push(`telegram_id::text = $${args.length}`);
  }
  if (phoneRaw) {
    const ph = normalizeEthioPhone(phoneRaw);
    if (!ph) return { status: 400, error: 'የስልክ ቁጥሩ ትክክል አይደለም (09XXXXXXXX)።' };
    args.push(ph, '+251' + ph.slice(1), '251' + ph.slice(1));
    where.push(`phone_number IN ($${args.length - 2}, $${args.length - 1}, $${args.length})`);
  }
  const r = await query(`SELECT * FROM users WHERE ${where.join(' AND ')} LIMIT 2`, args);
  if (r.rowCount === 0) return { status: 404, error: 'በተሰጠው መረጃ ተጫዋች አልተገኘም (ወይም መረጃዎቹ ከአንድ ተጫዋች ጋር አይዛመዱም)።' };
  if (r.rowCount > 1) return { status: 400, error: 'ከአንድ በላይ ተጫዋች ተገኘ። ተጨማሪ መረጃ (Player ID) ያስገቡ።' };
  return { user: r.rows[0] };
}

const SELECT_ADMIN = `SELECT p.*, u.user_id_5d, u.username, u.status FROM admin_permissions p JOIN users u ON u.id = p.user_id`;

const publicAdmin = (r) => ({
  userId: r.user_id,
  userId5d: r.user_id_5d,
  username: r.username,
  status: r.status,
  permissions: Object.fromEntries(PERMISSIONS.map((p) => [p, r[p] === true])),
  createdAt: r.created_at,
});

// only an explicit `true` switches something on
function cleanPerms(input) {
  const src = input && typeof input === 'object' ? input : {};
  return Object.fromEntries(PERMISSIONS.map((p) => [p, src[p] === true]));
}

async function audit(actorId, action, targetUserId, metadata = {}) {
  await query(
    `INSERT INTO audit_logs (actor_user_id, action, target_type, target_id, metadata) VALUES ($1, $2, 'admin', $3, $4)`,
    [actorId, action, targetUserId, JSON.stringify(metadata)]
  );
}

router.get('/', async (req, res) => {
  await ensureAdminTables();
  const r = await query(`${SELECT_ADMIN} ORDER BY p.created_at`);
  res.json(r.rows.map(publicAdmin));
});

// make a player a limited admin. His personal login code is returned ONCE - only its hash is stored.
router.post('/', async (req, res) => {
  await Promise.all([ensureAdminTables(), ensureAgentTables()]);
  // The helper admin can be found by ANY of: Player ID, @username, Telegram ID, phone number.
  // Everything the owner types must belong to the SAME player.
  const found = await findPlayer(req.body || {});
  if (found.error) return res.status(found.status).json({ error: found.error });
  const user = found.user;
  const playerId = user.user_id_5d;
  if (user.status !== 'ACTIVE') return res.status(400).json({ error: 'ይህ አካውንት ንቁ አይደለም።' });
  if (user.is_admin) {
    // an existing full-access admin (owner) can be limited here - but never yourself
    if (String(user.id) === String(req.user.id)) return res.status(400).json({ error: 'ራስዎን መገደብ አይችሉም።' });
    const already = await query('SELECT 1 FROM admin_permissions WHERE user_id = $1', [user.id]);
    if (already.rowCount) return res.status(409).json({ error: 'ይህ ሰው አስቀድሞ ገደብ ያለው Admin ነው። ማብሪያዎቹን ከዝርዝሩ ያስተካክሉ።' });
  }
  const isAgent = await query('SELECT 1 FROM agents WHERE user_id = $1', [user.id]);
  if (isAgent.rowCount) return res.status(409).json({ error: 'ይህ ተጫዋች Agent ነው። መጀመሪያ ከ Agent ዝርዝር ያስወግዱት።' });

  const perms = cleanPerms(req.body.permissions);
  const code = generateCode();
  const { salt, hash } = hashCode(code);
  await withTransaction(async (client) => {
    await client.query('UPDATE users SET is_admin = TRUE, updated_at = now() WHERE id = $1', [user.id]);
    await client.query(
      `INSERT INTO admin_permissions (user_id, dashboard, adjust, suspend, approve, games, audit, settings, code_salt, code_hash, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
      [user.id, perms.dashboard, perms.adjust, perms.suspend, perms.approve, perms.games, perms.audit, perms.settings, salt, hash, req.user.id]
    );
  });
  await audit(req.user.id, 'ADMIN_ADDED', user.id, { playerId, permissions: perms });
  const row = (await query(`${SELECT_ADMIN} WHERE p.user_id = $1`, [user.id])).rows[0];
  res.status(201).json({ admin: publicAdmin(row), code });
});

// change the switches
router.put('/:userId', async (req, res) => {
  await ensureAdminTables();
  const id = parseInt(req.params.userId, 10);
  if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid id' });
  const perms = cleanPerms(req.body.permissions);
  const r = await query(
    `UPDATE admin_permissions SET dashboard = $2, adjust = $3, suspend = $4, approve = $5, games = $6, audit = $7, settings = $8, updated_at = now()
      WHERE user_id = $1 RETURNING user_id`,
    [id, perms.dashboard, perms.adjust, perms.suspend, perms.approve, perms.games, perms.audit, perms.settings]
  );
  if (!r.rowCount) return res.status(404).json({ error: 'Admin not found' });
  await audit(req.user.id, 'ADMIN_PERMISSIONS_CHANGED', id, { permissions: perms });
  const row = (await query(`${SELECT_ADMIN} WHERE p.user_id = $1`, [id])).rows[0];
  res.json(publicAdmin(row));
});

router.post('/:userId/reset-code', async (req, res) => {
  await ensureAdminTables();
  const id = parseInt(req.params.userId, 10);
  if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid id' });
  const code = generateCode();
  const { salt, hash } = hashCode(code);
  const r = await query('UPDATE admin_permissions SET code_salt = $2, code_hash = $3, updated_at = now() WHERE user_id = $1 RETURNING user_id', [id, salt, hash]);
  if (!r.rowCount) return res.status(404).json({ error: 'Admin not found' });
  await audit(req.user.id, 'ADMIN_CODE_RESET', id);
  res.json({ code });
});

// take the admin role away completely
router.delete('/:userId', async (req, res) => {
  await ensureAdminTables();
  const id = parseInt(req.params.userId, 10);
  if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid id' });
  const removed = await withTransaction(async (client) => {
    const d = await client.query('DELETE FROM admin_permissions WHERE user_id = $1 RETURNING user_id', [id]);
    if (!d.rowCount) return false;
    await client.query('UPDATE users SET is_admin = FALSE, updated_at = now() WHERE id = $1', [id]);
    return true;
  });
  if (!removed) return res.status(404).json({ error: 'Admin not found' });
  await audit(req.user.id, 'ADMIN_REMOVED', id);
  res.json({ ok: true });
});

module.exports = router;
