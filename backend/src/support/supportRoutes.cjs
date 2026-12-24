'use strict';
// King Bingo - Support requests (NO database).
// Verifies the Telegram Mini App initData, then forwards the request to the
// admin through the bot. Works in both CommonJS and ESM projects (.cjs file).

const crypto = require('crypto');
const express = require('express');

const CATEGORIES = {
  reg: 'ከምዝገባ ጋር ለተያያዘ እገዛ',
  dep: 'ገንዘብ ከማስገባት (Deposit) ጋር ለተያያዘ እገዛ',
  wd: 'ገንዘብ ከማውጣት (Withdraw) ጋር ለተያያዘ እገዛ',
  dep_missing: 'ያስገባሁት ገንዘብ ወደ ሂሳቤ አልገባም',
  wd_missing: 'ያወጣሁት ገንዘብ አልደረሰኝም',
  bingo: 'በ Bingo ጨዋታ ወቅት የገጠመኝ ችግር',
  ludo_dama: 'በ Ludo / Dama ጨዋታ የገጠመኝ ችግር',
  bonus: 'ስለ ቦነስ እና ሽልማት',
  account: 'የአካውንት ወይም የስልክ ቁጥር ለውጥ',
  rules: 'ስለ ጨዋታ ህጎች እና አሸናፊነት',
  other: 'ሌሎች / Other',
};

const RATE_MS = 20 * 1000; // one request per player every 20 s (in memory only)
const lastSent = new Map();

function botToken() {
  return process.env.BOT_TOKEN || process.env.TELEGRAM_BOT_TOKEN || '';
}

function adminChat() {
  return (
    process.env.SUPPORT_CHAT_ID ||
    process.env.ADMIN_CHAT_ID ||
    process.env.ADMIN_TELEGRAM_ID ||
    process.env.ADMIN_ID ||
    ''
  );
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

const router = express.Router();
router.use(express.json({ limit: '10kb' }));

const { query } = require('../config/db');
const { ensureSupportTable } = require('./supportStore');

const KIND_LABEL = {
  dep_missing: 'ያስገባሁት ገንዘብ አልገባም',
  wd_missing: 'ያወጣሁት ገንዘብ አልደረሰኝም',
  game: 'በጨዋታ ወቅት የገጠመ ችግር',
  account: 'የአካውንት ወይም የስልክ ቁጥር ለውጥ',
  other: 'ሌላ ጥያቄ',
};

const clip = (v, n) => String(v == null ? '' : v).trim().slice(0, n);

// Finds the registered player behind a genuine Telegram Mini App session (or sends the error itself).
async function playerOf(req, res) {
  const token = botToken();
  if (!token) {
    res.status(503).json({ ok: false, error: 'support_not_configured' });
    return null;
  }
  const tgUser = verifyInitData(String((req.body && req.body.initData) || ''), token);
  if (!tgUser) {
    res.status(401).json({ ok: false, error: 'unauthorized' });
    return null;
  }
  const r = await query('SELECT id, user_id_5d, username FROM users WHERE telegram_id = $1', [tgUser.id]);
  if (!r.rowCount) {
    res.status(404).json({ ok: false, error: 'not_registered' });
    return null;
  }
  return { ...r.rows[0], tg: tgUser };
}

// The player's own recent deposits / withdrawals / games (NO status is returned - the player only picks which one).
router.post('/history', async (req, res) => {
  try {
    const me = await playerOf(req, res);
    if (!me) return;
    const kind = String((req.body && req.body.kind) || '');
    let rows = [];
    if (kind === 'dep' || kind === 'wd') {
      const r = await query(
        `SELECT id, amount, created_at FROM transactions
          WHERE user_id = $1 AND type = $2 ORDER BY created_at DESC LIMIT 8`,
        [me.id, kind === 'dep' ? 'VIRTUAL_DEPOSIT' : 'VIRTUAL_WITHDRAWAL']
      );
      rows = r.rows.map((x) => ({ id: String(x.id), amount: Number(x.amount), at: x.created_at }));
    } else if (kind === 'bingo' || kind === 'ludo' || kind === 'dama') {
      const r = await query(
        `SELECT t.id, t.amount, t.created_at, t.reference_note, gr.room_code
           FROM transactions t LEFT JOIN game_rooms gr ON gr.id = t.game_room_id
          WHERE t.user_id = $1 AND t.type = 'GAME_ENTRY'
          ORDER BY t.created_at DESC LIMIT 60`,
        [me.id]
      );
      rows = r.rows
        .map((x) => {
          const note = String(x.reference_note || '');
          const game = note.startsWith('LUDO:') ? 'ludo' : note.startsWith('DAMA:') ? 'dama' : 'bingo';
          const code = game === 'bingo' ? x.room_code : note.split(':')[1];
          return { id: String(x.id), game, code: code || '', amount: Number(x.amount), at: x.created_at };
        })
        .filter((x) => x.game === kind)
        .slice(0, 8);
    } else {
      return res.status(400).json({ ok: false, error: 'bad_kind' });
    }
    return res.json({ ok: true, items: rows });
  } catch (e) {
    console.error('[support/history]', e && e.message);
    return res.status(500).json({ ok: false, error: 'server_error' });
  }
});

// A request that needs a person. It lands on the OWNER's admin panel (Support page), not in a chat.
router.post('/', async (req, res) => {
  try {
    const me = await playerOf(req, res);
    if (!me) return;
    const b = req.body || {};
    const kind = String(b.kind || '');
    if (!KIND_LABEL[kind]) return res.status(400).json({ ok: false, error: 'bad_category' });

    const now = Date.now();
    const prev = lastSent.get(me.id) || 0;
    if (now - prev < RATE_MS) {
      return res.status(429).json({ ok: false, error: 'too_fast', retryAfter: Math.ceil((RATE_MS - (now - prev)) / 1000) });
    }

    const payload = { note: clip(b.note, 500) };
    let reference = null;
    if (kind === 'dep_missing' || kind === 'wd_missing') {
      const method = String(b.method || '').toUpperCase();
      if (!['TELEBIRR', 'CBE'].includes(method)) return res.status(400).json({ ok: false, error: 'bad_method' });
      const amount = Number(b.amount);
      if (!(amount > 0)) return res.status(400).json({ ok: false, error: 'bad_amount' });
      const account = clip(b.account, 40);
      if (!/^[0-9]{6,20}$/.test(account)) return res.status(400).json({ ok: false, error: 'bad_account' });
      Object.assign(payload, { method, amount, account, txId: clip(b.txId, 20) });
      if (kind === 'dep_missing') {
        const ref = clip(b.reference, 40);
        if (ref.length < 6 || !/^[A-Za-z0-9]+$/.test(ref)) return res.status(400).json({ ok: false, error: 'bad_reference' });
        payload.reference = ref;
        reference = ref.toUpperCase();
        await ensureSupportTable();
        const dup = await query(
          `SELECT 1 FROM support_requests WHERE kind = 'dep_missing' AND reference = $1 AND status <> 'REJECTED' LIMIT 1`,
          [reference]
        );
        if (dup.rowCount) return res.status(409).json({ ok: false, error: 'duplicate_reference' });
      }
    } else if (kind === 'game') {
      const game = String(b.game || '');
      if (!['bingo', 'ludo', 'dama'].includes(game)) return res.status(400).json({ ok: false, error: 'bad_game' });
      Object.assign(payload, { game, problem: clip(b.problem, 80), room: clip(b.room, 20) });
      if (payload.note.length < 3 && !payload.problem) return res.status(400).json({ ok: false, error: 'message_required' });
    } else if (kind === 'account') {
      Object.assign(payload, { change: clip(b.change, 40), newValue: clip(b.newValue, 60), verify: clip(b.verify, 80) });
      if (!payload.newValue) return res.status(400).json({ ok: false, error: 'message_required' });
    } else if (kind === 'other' && payload.note.length < 3) {
      return res.status(400).json({ ok: false, error: 'message_required' });
    }

    await ensureSupportTable();
    const ins = await query(
      'INSERT INTO support_requests (user_id, kind, payload, reference) VALUES ($1, $2, $3, $4) RETURNING id',
      [me.id, kind, JSON.stringify(payload), reference]
    );
    lastSent.set(me.id, now);
    if (lastSent.size > 5000) {
      for (const [id, t] of lastSent) if (now - t > RATE_MS) lastSent.delete(id);
    }

    // a short ping to the owner's chat (the full request is on the Support page of the admin panel)
    const chat = adminChat();
    const token = botToken();
    if (chat && token) {
      fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chat_id: chat,
          text: `🆘 አዲስ የእገዛ ጥያቄ #${ins.rows[0].id}\n👤 Player ${me.user_id_5d}\n📂 ${KIND_LABEL[kind]}\n\nበ Admin Panel → Support ገጽ ይመልከቱ።`,
        }),
      }).catch(() => {});
    }
    return res.json({ ok: true, id: ins.rows[0].id });
  } catch (e) {
    console.error('[support] error:', e && e.message);
    return res.status(500).json({ ok: false, error: 'server_error' });
  }
});

module.exports = router;
module.exports.verifyInitData = verifyInitData;
