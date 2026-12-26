'use strict';
// Help requests from the mini app. Telegram initData proves who is asking; the request is saved and the
// OWNER (never an agent) gets an alert with an አረጋግጥ button that opens it in the admin panel.
const crypto = require('crypto');
const express = require('express');
const { query } = require('../config/db');
const { tg } = require('../utils/telegramApi');
const { ensureAdminTables } = require('../utils/adminPerms');
const { ensureSupportTable } = require('./supportStore');

const RATE_MS = 60 * 1000; // one request per person per minute (in memory only)
const MAX_OPEN = 5; // unanswered requests per person
const lastSent = new Map();

function botToken() {
  return process.env.BOT_TOKEN || process.env.TELEGRAM_BOT_TOKEN || '';
}

// Returns the Telegram user object when initData is genuine, otherwise null.
function verifyInitData(initData, token) {
  if (!initData || !token) return null;
  const params = new URLSearchParams(initData);
  const hash = params.get('hash');
  if (!hash) return null;
  params.delete('hash');
  const dataCheckString = [...params.entries()]
    .map(([k, v]) => `${k}=${v}`)
    .sort()
    .join('\n');
  const secret = crypto.createHmac('sha256', 'WebAppData').update(token).digest();
  const calc = crypto.createHmac('sha256', secret).update(dataCheckString).digest('hex');
  const a = Buffer.from(calc, 'hex');
  const b = Buffer.from(hash, 'hex');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  const authDate = Number(params.get('auth_date') || 0);
  if (!authDate || Date.now() / 1000 - authDate > 24 * 3600) return null;
  try {
    const user = JSON.parse(params.get('user') || 'null');
    return user && user.id ? user : null;
  } catch (e) {
    return null;
  }
}

const clean = (v, max = 100) => String(v ?? '').trim().slice(0, max);

async function findUser(telegramId) {
  const r = await query(
    `SELECT u.id, u.user_id_5d, u.username, COALESCE(w.balance, 0) AS balance
       FROM users u LEFT JOIN wallets w ON w.user_id = u.id WHERE u.telegram_id = $1`,
    [telegramId]
  );
  return r.rows[0] || null;
}

async function lastThree(userId, type) {
  const r = await query(
    `SELECT id, amount, status, created_at FROM transactions WHERE user_id = $1 AND type = $2 ORDER BY created_at DESC LIMIT 3`,
    [userId, type]
  );
  return r.rows.map((t) => ({ id: String(t.id), amount: Number(t.amount), status: t.status, createdAt: t.created_at }));
}

const METHODS = ['CBE', 'Telebirr'];

/** Checks the form of one kind. Returns { payload, reference } or { error }. */
async function buildRequest(kind, f, user) {
  const bad = (error) => ({ error });
  if (kind === 'account') {
    const oldPlayerId = clean(f.oldPlayerId, 5);
    const payload = {
      oldPlayerId,
      oldUsername: clean(f.oldUsername, 40).replace(/^@/, ''),
      oldBalance: clean(f.oldBalance, 15),
      txType: f.txType === 'WITHDRAW' ? 'WITHDRAW' : 'DEPOSIT',
      amount: clean(f.amount, 15),
      method: METHODS.includes(f.method) ? f.method : '',
      account: clean(f.account, 40),
    };
    if (!/^[0-9]{5}$/.test(oldPlayerId) || !payload.oldUsername || !payload.oldBalance || !payload.amount || !payload.method || !payload.account) {
      return bad('ሁሉንም መረጃ በትክክል ይሙሉ።');
    }
    return { payload };
  }
  if (!user) return bad('ይህን ጥያቄ ለመላክ መጀመሪያ መመዝገብ ያስፈልግዎታል።');

  if (kind === 'dep_missing' || kind === 'wd_missing') {
    const dep = kind === 'dep_missing';
    const list = await lastThree(user.id, dep ? 'VIRTUAL_DEPOSIT' : 'VIRTUAL_WITHDRAWAL');
    const picked = list.find((t) => t.id === String(f.txId));
    const payload = {
      txId: picked ? picked.id : '',
      amount: picked ? picked.amount : clean(f.amount, 15),
      method: METHODS.includes(f.method) ? f.method : '',
      account: clean(f.account, 40),
    };
    if (!payload.method || !payload.account || !payload.amount) return bad('ሁሉንም መረጃ በትክክል ይሙሉ።');
    if (dep) {
      payload.reference = clean(f.reference, 64);
      if (payload.reference.length < 6) return bad('የትራንዛክሽን ID ያስገቡ።');
      return { payload, reference: payload.reference.toUpperCase() };
    }
    payload.fullName = clean(f.fullName, 80);
    if (payload.fullName.length < 3) return bad('ሙሉ ስምዎን ያስገቡ።');
    return { payload };
  }

  if (kind === 'game' || kind === 'bonus') {
    const problem = clean(f.problem, 700);
    if (problem.length < 5) return bad('ችግርዎን በጽሁፍ ይግለጹ።');
    if (kind === 'bonus') return { payload: { problem } };
    const game = ['Bingo', 'Dama', 'Ludo', 'Other'].includes(f.game) ? f.game : '';
    if (!game) return bad('ጨዋታውን ይምረጡ።');
    return { payload: { game, problem } };
  }
  return bad('ያልታወቀ ጥያቄ።');
}

const TITLE = {
  dep_missing: 'ያስገባሁት ገንዘብ አልገባም (Deposit)',
  wd_missing: 'ያወጣሁት ገንዘብ አልደረሰኝም (Withdraw)',
  game: 'የጨዋታ ችግር',
  bonus: 'ቦነስ እና ሽልማት',
  account: 'የአካውንት ለውጥ',
};
const FIELD = {
  txId: 'የመረጠው ትራንዛክሽን #', amount: 'መጠን (ETB)', method: 'የክፍያ ዘዴ', account: 'አካውንት/ስልክ', reference: 'Transaction ID',
  fullName: 'ሙሉ ስም', game: 'ጨዋታ', problem: 'ችግሩ', oldPlayerId: 'የቀድሞ Player ID', oldUsername: 'የቀድሞ Username',
  oldBalance: 'የቀድሞ ቀሪ ሂሳብ', txType: 'የቅርብ ትራንዛክሽን',
};

// owners only: an admin with a permission row or an agent never gets help requests
async function alertOwners(id, kind, payload, user, from) {
  await ensureAdminTables();
  const owners = await query(
    `SELECT u.telegram_id FROM users u LEFT JOIN admin_permissions p ON p.user_id = u.id
      WHERE u.is_admin = TRUE AND u.status = 'ACTIVE' AND p.user_id IS NULL`
  );
  const panel = String(process.env.ADMIN_PANEL_URL || '').replace(/\/+$/, '');
  const text = [
    `🆘 አዲስ የእገዛ ጥያቄ #${id}`,
    '',
    user ? `🎫 Player ID: ${user.user_id_5d}` : '🎫 Player ID: (ያልተመዘገበ አዲስ Telegram)',
    `👤 Username: ${from.username ? `@${from.username}` : '—'}`,
    user ? `💰 ቀሪ ሂሳብ: ${Number(user.balance).toFixed(2)} ETB` : null,
    `📂 ምድብ: ${TITLE[kind]}`,
    '',
    ...Object.entries(payload).filter(([, v]) => v !== '').map(([k, v]) => `• ${FIELD[k] || k}: ${v}`),
  ].filter((l) => l !== null).join('\n');
  const reply_markup = /^https:\/\//i.test(panel)
    ? { inline_keyboard: [[{ text: '✅ አረጋግጥ', url: `${panel}/?support=${id}` }]] }
    : undefined;
  if (!reply_markup) console.error('[support] ADMIN_PANEL_URL is not set: alert sent without the አረጋግጥ button');
  await Promise.all(owners.rows.map((o) => tg('sendMessage', { chat_id: o.telegram_id, text, reply_markup }).catch((e) => console.error('[support] alert:', e.message))));
}

const router = express.Router();
router.use(express.json({ limit: '10kb' }));

const whoIs = (req) => verifyInitData(String((req.body || {}).initData || ''), botToken());

// who is this, and their last 3 deposits / withdrawals
router.post('/context', async (req, res) => {
  const from = whoIs(req);
  if (!from) return res.status(401).json({ error: 'unauthorized' });
  const user = await findUser(from.id);
  if (!user) return res.json({ registered: false });
  res.json({
    registered: true,
    userId5d: user.user_id_5d,
    deposits: await lastThree(user.id, 'VIRTUAL_DEPOSIT'),
    withdrawals: await lastThree(user.id, 'VIRTUAL_WITHDRAWAL'),
  });
});

router.post('/', async (req, res) => {
  const from = whoIs(req);
  if (!from) return res.status(401).json({ error: 'እባክዎ Mini App ን በ Telegram ውስጥ ከፍተው ይሞክሩ።' });
  const { kind, fields } = req.body || {};
  if (!TITLE[kind]) return res.status(400).json({ error: 'ያልታወቀ ጥያቄ።' });
  if (kind === 'account' && !from.username) return res.status(400).json({ error: 'መጀመሪያ በ Telegram ላይ username ያስገቡ።' });

  const wait = RATE_MS - (Date.now() - (lastSent.get(from.id) || 0));
  if (wait > 0) return res.status(429).json({ error: `እባክዎ ${Math.ceil(wait / 1000)} ሰከንድ ቆይተው ይሞክሩ።` });

  await ensureSupportTable();
  const open = await query(`SELECT COUNT(*) FROM support_requests WHERE telegram_id = $1 AND status = 'OPEN'`, [from.id]);
  if (Number(open.rows[0].count) >= MAX_OPEN) return res.status(429).json({ error: 'ያልተመለሱ ጥያቄዎች አሉዎት። ምላሽ እስኪያገኙ ይጠብቁ።' });

  const user = await findUser(from.id);
  const built = await buildRequest(kind, fields || {}, user);
  if (built.error) return res.status(400).json({ error: built.error });

  const saved = await query(
    `INSERT INTO support_requests (user_id, telegram_id, tg_username, kind, payload, reference)
     VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
    [user ? user.id : null, from.id, from.username || null, kind, JSON.stringify(built.payload), built.reference || null]
  );
  lastSent.set(from.id, Date.now());
  alertOwners(saved.rows[0].id, kind, built.payload, user, from).catch((e) => console.error('[support] alert failed:', e.message));
  res.json({ ok: true });
});

module.exports = router;
module.exports.verifyInitData = verifyInitData;
