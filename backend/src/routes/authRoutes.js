const express = require('express');
const jwt = require('jsonwebtoken');
const { query } = require('../config/db');
const { verifyInitData } = require('../utils/telegramAuth');
const userModel = require('../models/userModel');
const crypto = require('crypto');
const { rateLimit } = require('../middleware/rateLimit');
const { closeRegisterPrompts } = require('../utils/registerPrompt');
const { requireAuth } = require('../middleware/auth');
const { ensureAgentTables } = require('../utils/agentTables');
const { verifyCode } = require('../utils/agents');
const { limitedRow } = require('../utils/adminPerms');

const router = express.Router();

router.post('/telegram', async (req, res) => {
  const { initData } = req.body;
  const { valid, user, startParam } = verifyInitData(initData, process.env.TELEGRAM_BOT_TOKEN);

  if (!valid || !user) {
    return res.status(401).json({ error: 'Could not verify Telegram identity' });
  }

  if (!user.username) {
    return res.status(403).json({
      error: 'USERNAME_REQUIRED',
      message: 'ይሄንን Bot ለመጠቀም የቴሌግራም @username ያስፈልጋል። እባክዎ በቴሌግራም ፕሮፋይል ቅንብር ውስጥ ➝"Add username" የሚለውን ነክተው username ያስቀምጡና /start ብለው እንደገና ይላኩ። ወይም ካስቸገሮት በዚህ username እርዳታ ይጠይቁ @KingSupport07\n\nA Telegram @username is required to use this bot. Open your profile settings, select \'Add username\', and send /start once more. If you run into any issues, contact @KingSupport07 for assistance.',
    });
  }

  const existing = await userModel.findByTelegramId(user.id);
  if (!existing) {
    return res.status(200).json({
      needsRegistration: true,
      telegramProfile: {
        telegramId: user.id,
        username: user.username,
        firstName: user.first_name,
        lastName: user.last_name,
      },
      referralCandidate: startParam || null,
    });
  }

  const token = jwt.sign(
    { sub: existing.id, telegram_id: existing.telegram_id, user_id_5d: existing.user_id_5d, is_admin: existing.is_admin },
    process.env.JWT_SECRET,
    { expiresIn: process.env.JWT_EXPIRES_IN || '7d' }
  );

  // the player opened the Mini App: the "someone is waiting" alert did its job, remove it from the chat
  require('../utils/trackedMessages').purgeUser(existing.id, 'wait_alert').catch(() => {});

  return res.json({
    needsRegistration: false,
    token,
    user: {
      id: existing.id,
      userId5d: existing.user_id_5d,
      username: existing.username,
      isAdmin: existing.is_admin,
    },
  });
});

router.post('/register', async (req, res) => {
  try {
    const { initData, phoneNumber, referredBy } = req.body;
    const { valid, user } = verifyInitData(initData, process.env.TELEGRAM_BOT_TOKEN);

    if (!valid || !user) return res.status(401).json({ error: 'Could not verify Telegram identity' });
    if (!user.username) {
      return res.status(403).json({
        error: 'USERNAME_REQUIRED',
        message: 'ይሄንን Bot ለመጠቀም የቴሌግራም @username ያስፈልጋል። እባክዎ በቴሌግራም ፕሮፋይል ቅንብር ውስጥ ➝"Add username" የሚለውን ነክተው username ያስቀምጡና /start ብለው እንደገና ይላኩ። ወይም ካስቸገሮት በዚህ username እርዳታ ይጠይቁ @KingSupport07\n\nA Telegram @username is required to use this bot. Open your profile settings, select \'Add username\', and send /start once more. If you run into any issues, contact @KingSupport07 for assistance.',
      });
    }

    const cleanPhone = String(phoneNumber || '').replace(/[\s-]/g, '');
    if (!/^(09|07)[0-9]{8}$/.test(cleanPhone)) {
      return res.status(400).json({ error: 'ትክክለኛ የስልክ ቁጥር ያስገቡ (ለምሳሌ 0912345678)።' });
    }

    const already = await userModel.findByTelegramId(user.id);
    if (already) return res.status(409).json({ error: 'ቀድሞ ተመዝግበዋል።' });

    const phoneTaken = await query('SELECT 1 FROM users WHERE phone_number = $1', [cleanPhone]);
    if (phoneTaken.rowCount > 0) {
      return res.status(409).json({ error: 'ይህ ስልክ ቁጥር ቀድሞ ተመዝግቧል።' });
    }

    // Invitation ID is optional: a real Player ID (5 digits) or a promoter name from a promoter link (MRLAW).
    let cleanReferral = null;
    const typedReferral = String(referredBy ?? '').trim();
    if (typedReferral) {
      const code = require('../utils/referralCode').classify(typedReferral);
      if (!code.type) {
        return res.status(400).json({ error: 'Invitation ID 5 ቁጥር መሆን አለበት (ለምሳሌ 00005)።' });
      }
      if (code.type === 'player') {
        const inviter = await userModel.findByUserId5d(code.value);
        if (!inviter) {
          return res.status(400).json({ error: `Invitation ID ${code.value} አልተገኘም። ትክክለኛውን ያስገቡ ወይም ባዶ ይተዉት።` });
        }
      }
      cleanReferral = code.value;
    }

    const newUser = await userModel.registerUser({
      telegramId: user.id,
      username: user.username,
      firstName: user.first_name,
      lastName: user.last_name,
      phoneNumber: cleanPhone,
      referredBy: cleanReferral,
    });

    try { require('../utils/balanceNotify').notifyWelcomeBonus(newUser.id, require('../utils/welcomeBonus').WELCOME_BONUS); } catch (_) {}

    const token = jwt.sign(
      { sub: newUser.id, telegram_id: newUser.telegram_id, user_id_5d: newUser.user_id_5d, is_admin: false },
      process.env.JWT_SECRET,
      { expiresIn: process.env.JWT_EXPIRES_IN || '7d' }
    );

    return res.status(201).json({
      message: `Registered Successfully! Your Player ID: ${newUser.user_id_5d}`,
      token,
      user: { id: newUser.id, userId5d: newUser.user_id_5d, username: newUser.username, isAdmin: false },
    });
  } catch (err) {
    console.error('[auth/register]', err);
    return res.status(500).json({ error: 'ምዝገባው አልተሳካም። እባክዎ እንደገና ይሞክሩ።' });
  }
});

// ---------------------------------------------------------------------------
// Admin helpers
// ---------------------------------------------------------------------------
function safeEqual(a, b) {
  const ha = crypto.createHash('sha256').update(String(a ?? '')).digest();
  const hb = crypto.createHash('sha256').update(String(b ?? '')).digest();
  return crypto.timingSafeEqual(ha, hb);
}

function adminCodeOk(code) {
  return Boolean(process.env.ADMIN_BOOTSTRAP_CODE) && safeEqual(code, process.env.ADMIN_BOOTSTRAP_CODE);
}

function allowedAdminTelegramIds() {
  return (process.env.ADMIN_TELEGRAM_IDS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

const adminLimiter = rateLimit({ windowMs: 15 * 60 * 1000, max: 10 });

/**
 * Called when the player taps "Back to home" on the "ምዝገባው ተጠናቋል ✅" screen.
 * Only now is the "ተመዝገብ" button removed from the bot chat.
 */
router.post('/registration-done', requireAuth, (req, res) => {
  closeRegisterPrompts(req.user.telegram_id);
  res.json({ ok: true });
});

/**
 * Self-promotion to admin from the Mini App. Three locks must ALL pass:
 *  1) ALLOW_ADMIN_BOOTSTRAP=true (switch it off after you became admin)
 *  2) your Telegram ID is listed in ADMIN_TELEGRAM_IDS
 *  3) the secret ADMIN_BOOTSTRAP_CODE is correct
 */
router.post('/become-admin', adminLimiter, async (req, res) => {
  const { initData, code } = req.body;
  const { valid, user } = verifyInitData(initData, process.env.TELEGRAM_BOT_TOKEN);

  if (!valid || !user) return res.status(401).json({ error: 'Could not verify Telegram identity' });

  // already an admin: nothing to do (the Admin Panel is the web page, log in there)
  const current = await userModel.findByTelegramId(user.id);
  if (current && current.is_admin) {
    return res.json({ message: `✅ Player ID ${current.user_id_5d} አስቀድሞ Admin ነው። ወደ Admin Panel (ድር አድራሻው) በ Player ID እና በ Admin Code ይግቡ።` });
  }

  if (process.env.ALLOW_ADMIN_BOOTSTRAP !== 'true') {
    return res.status(403).json({ error: 'Admin የመሆን አማራጭ አሁን ዝግ ነው። Admin ለመሆን የስርዓቱን ባለቤት ያነጋግሩ።' });
  }
  if (!allowedAdminTelegramIds().includes(String(user.id))) {
    return res.status(403).json({ error: 'ይህ የቴሌግራም አካውንት admin እንዲሆን አልተፈቀደም።' });
  }
  if (!adminCodeOk(code)) {
    return res.status(403).json({ error: 'የገባው ኮድ ትክክል አይደለም።' });
  }

  const existing = await userModel.findByTelegramId(user.id);
  if (!existing) {
    return res.status(404).json({ error: 'መጀመሪያ በ Mini App ይመዝገቡ፣ ከዚያ እንደገና ይሞክሩ።' });
  }

  await query('UPDATE users SET is_admin = TRUE, updated_at = now() WHERE id = $1', [existing.id]);

  await query(
    `INSERT INTO audit_logs (actor_user_id, action, target_type, target_id, metadata)
     VALUES ($1, 'ADMIN_SELF_BOOTSTRAP', 'user', $1, '{}')`,
    [existing.id]
  );

  res.json({ message: `እንኳን ደስ አለዎት! Player ID ${existing.user_id_5d} አሁን Admin ሆኗል።` });
});

/**
 * Admin panel login: Player ID + secret admin code. The account must already
 * have is_admin = TRUE and be ACTIVE. Same error for every failure so nobody
 * can discover which Player IDs are admins.
 */
router.post('/admin-login-code', adminLimiter, async (req, res) => {
  const { playerId, code } = req.body;
  const fail = () => res.status(403).json({ error: 'Player ID ወይም ኮድ ትክክል አይደለም።' });

  const user = await userModel.findByUserId5d(String(playerId || '').trim());
  if (!user || !user.is_admin || user.status !== 'ACTIVE') return fail();

  // An owner (admin without a permission row) logs in with the shared ADMIN_BOOTSTRAP_CODE.
  // A limited admin logs in ONLY with his personal code - the shared code never works for him,
  // and his personal code is never accepted for an owner account.
  const limited = await limitedRow(user.id);
  if (limited) {
    if (!verifyCode(code, limited.code_salt, limited.code_hash)) return fail();
  } else if (!adminCodeOk(code)) {
    return fail();
  }

  const token = jwt.sign(
    { sub: user.id, telegram_id: user.telegram_id, user_id_5d: user.user_id_5d, is_admin: true },
    process.env.JWT_SECRET,
    { expiresIn: '12h' }
  );

  res.json({ token, role: 'admin', user: { userId5d: user.user_id_5d, username: user.username } });
});

/**
 * AGENT PANEL LOGIN - no code to remember.
 * The agent types ONE of: phone number, Player ID or @username (whatever the admin registered him with).
 * The bot then sends a message to HIS Telegram with a confirm button; only the owner of that Telegram account can press it.
 * (Phone / Player ID / username alone are not secrets, so they can never be enough to enter a panel that approves money.)
 */
const { tg } = require('../utils/telegramApi');
const { findPlayer, classify } = require('../utils/findPlayer');

const agentRequests = new Map(); // id -> { userId, tgId, k, p, status, exp, user }
const lastAsk = new Map(); // userId -> time of the last request (anti-spam)
const REQUEST_TTL_MS = 5 * 60 * 1000;

function sweepRequests() {
  const now = Date.now();
  for (const [id, r] of agentRequests) if (r.exp < now) agentRequests.delete(id);
}

const agentLoginLimiter = rateLimit({ windowMs: 15 * 60 * 1000, max: 20 });
const agentPollLimiter = rateLimit({ windowMs: 15 * 60 * 1000, max: 600 });

router.post('/agent-login-request', agentLoginLimiter, async (req, res) => {
  const fail = (msg = 'መረጃው ትክክል አይደለም ወይም Agent አይደሉም።') => res.status(403).json({ error: msg });
  try {
    sweepRequests();
    const found = await findPlayer(classify(req.body && req.body.identifier));
    if (found.error) return fail();
    const user = found.user;
    if (user.status !== 'ACTIVE') return fail();
    await ensureAgentTables();
    const a = await query('SELECT 1 FROM agents WHERE user_id = $1 AND active = TRUE', [user.id]);
    if (!a.rowCount) return fail();

    const last = lastAsk.get(user.id) || 0;
    if (Date.now() - last < 15000) return res.status(429).json({ error: 'ጥቂት ሰከንድ ቆይተው እንደገና ይሞክሩ።' });
    lastAsk.set(user.id, Date.now());

    const id = crypto.randomBytes(16).toString('hex');
    const k = crypto.randomBytes(16).toString('hex'); // inside the link sent to his Telegram
    const p = crypto.randomBytes(16).toString('hex'); // stays in the panel's browser
    const proto = String(req.get('x-forwarded-proto') || req.protocol).split(',')[0];
    const base = (process.env.PUBLIC_BACKEND_URL || `${proto}://${req.get('host')}`).replace(/\/+$/, '');
    const link = `${base}/api/auth/agent-login-confirm?r=${id}&k=${k}`;

    try {
      await tg('sendMessage', {
        chat_id: user.telegram_id,
        text: '🔐 የ Agent Panel መግቢያ ጥያቄ\n\nእርስዎ ከሆኑ ከታች ያለውን ቁልፍ ተጭነው ያረጋግጡ። እርስዎ ካልጠየቁ ችላ ይበሉ፣ ማንም አይገባም።\n(ጥያቄው በ 5 ደቂቃ ውስጥ ይጠፋል)',
        disable_web_page_preview: true,
        reply_markup: { inline_keyboard: [[{ text: '✅ አዎ፣ እኔ ነኝ — ግባ', url: link }]] },
      });
    } catch (err) {
      console.error('[auth/agent-login] telegram send failed:', err.message);
      return res.status(502).json({ error: 'በቴሌግራም መልዕክት መላክ አልተቻለም። ቦቱን Start አድርገውት መሆኑን ያረጋግጡ።' });
    }

    agentRequests.set(id, { userId: user.id, tgId: user.telegram_id, k, p, status: 'pending', exp: Date.now() + REQUEST_TTL_MS, user });
    return res.json({ requestId: id, secret: p, expiresInSec: REQUEST_TTL_MS / 1000 });
  } catch (err) {
    console.error('[auth/agent-login-request]', err);
    return res.status(500).json({ error: 'Internal server error' });
  }
});

const hex32 = /^[a-f0-9]{32}$/;
const page = (title, body) =>
  `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title></head>` +
  `<body style="font-family:sans-serif;background:#1b1b22;color:#fff;display:flex;min-height:100vh;align-items:center;justify-content:center;margin:0">` +
  `<div style="max-width:360px;padding:24px;text-align:center">${body}</div></body></html>`;

// the link in Telegram opens this page; a link preview can never approve a login by itself - a button must be pressed
router.get('/agent-login-confirm', (req, res) => {
  const { r, k } = req.query;
  const q = hex32.test(String(r)) && hex32.test(String(k));
  const req1 = q ? agentRequests.get(String(r)) : null;
  res.set('Cache-Control', 'no-store');
  if (!req1 || req1.k !== k || req1.exp < Date.now()) return res.status(410).send(page('Expired', '<h2>ጥያቄው ጊዜው አልፏል</h2><p>ወደ Agent Panel ተመልሰው እንደገና ይሞክሩ።</p>'));
  res.send(page('Confirm', `<h2>♛ King Bingo Agent Panel</h2><p>ይህ እርስዎ ነዎት?</p><form method="POST" action="/api/auth/agent-login-confirm"><input type="hidden" name="r" value="${r}"><input type="hidden" name="k" value="${k}"><button style="font-size:18px;padding:12px 24px;border:0;border-radius:10px;background:#1e8e3e;color:#fff">✅ አዎ፣ ግባ</button></form>`));
});

router.post('/agent-login-confirm', express.urlencoded({ extended: false }), (req, res) => {
  const { r, k } = req.body || {};
  const q = hex32.test(String(r)) && hex32.test(String(k));
  const req1 = q ? agentRequests.get(String(r)) : null;
  res.set('Cache-Control', 'no-store');
  if (!req1 || req1.k !== k || req1.exp < Date.now()) return res.status(410).send(page('Expired', '<h2>ጥያቄው ጊዜው አልፏል</h2><p>እንደገና ይሞክሩ።</p>'));
  req1.status = 'approved';
  res.send(page('Done', '<h2>✅ ተረጋግጧል</h2><p>አሁን ወደ Agent Panel ገጹ ይመለሱ፤ በራሱ ይገባል።</p>'));
});

router.get('/agent-login-status', agentPollLimiter, async (req, res) => {
  const { r, p } = req.query;
  const req1 = hex32.test(String(r)) ? agentRequests.get(String(r)) : null;
  if (!req1 || req1.p !== p || req1.exp < Date.now()) return res.json({ status: 'expired' });
  if (req1.status !== 'approved') return res.json({ status: 'pending' });
  agentRequests.delete(String(r)); // one use only
  // the permission is checked AGAIN now: an agent removed meanwhile cannot get in
  const a = await query('SELECT 1 FROM agents WHERE user_id = $1 AND active = TRUE', [req1.userId]);
  if (!a.rowCount) return res.json({ status: 'expired' });
  const u = req1.user;
  const token = jwt.sign(
    { sub: u.id, telegram_id: u.telegram_id, user_id_5d: u.user_id_5d, is_admin: false, role: 'agent' },
    process.env.JWT_SECRET,
    { expiresIn: '12h' }
  );
  return res.json({ status: 'approved', token, role: 'agent', user: { userId5d: u.user_id_5d, username: u.username } });
});

module.exports = router;
