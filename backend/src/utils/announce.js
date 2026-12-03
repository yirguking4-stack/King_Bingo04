const { query } = require('../config/db');
const { adminAccess } = require('./adminPerms');

/**
 * Admin announcements (the "ማስታወቂያ" button of the Mini App).
 * The admin writes a message -> it is saved in the database -> the backend sends it to every ACTIVE player
 * (and agent / admin) as an urgent Telegram message from the bot. Other players never see the compose page.
 */
const MAX_LENGTH = 1000;
const DELAY_MS = Number(process.env.ANNOUNCE_DELAY_MS || 45); // ~22 messages / second, below Telegram's ~30/s limit
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// who may announce: a full-access admin (owner), or a limited admin whose "Settings" switch is ON
async function canAnnounce(user) {
  if (!user || !user.is_admin) return false;
  const a = await adminAccess(user);
  return a.admin === true && a.agent !== true && (a.owner === true || (a.perms && a.perms.settings === true));
}

let ready = null;
function ensureAnnouncementTables() {
  if (!ready) {
    ready = (async () => {
      await query(`CREATE TABLE IF NOT EXISTS announcements (
        id            BIGSERIAL PRIMARY KEY,
        admin_user_id BIGINT REFERENCES users(id),
        body          TEXT NOT NULL,
        status        VARCHAR(12) NOT NULL DEFAULT 'SENDING',
        total         INTEGER NOT NULL DEFAULT 0,
        sent          INTEGER NOT NULL DEFAULT 0,
        blocked       INTEGER NOT NULL DEFAULT 0,
        failed        INTEGER NOT NULL DEFAULT 0,
        created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
        finished_at   TIMESTAMPTZ
      )`);
      // a SENDING row left behind by a previous process can never finish
      await query("UPDATE announcements SET status = 'INTERRUPTED', finished_at = now() WHERE status = 'SENDING'");
    })().catch((e) => {
      ready = null;
      throw e;
    });
  }
  return ready;
}

// photo: { fileId } once Telegram has the picture, or { buffer } for the very first send (uploaded as multipart)
async function sendOne(chatId, payload, photo) {
  const token = process.env.TELEGRAM_BOT_TOKEN || '';
  for (let attempt = 0; attempt < 3; attempt++) {
    let j;
    try {
      let r;
      if (photo && photo.buffer) {
        const { text, ...rest } = payload;
        const form = new FormData();
        form.append('chat_id', String(chatId));
        form.append('caption', text);
        if (rest.reply_markup) form.append('reply_markup', JSON.stringify(rest.reply_markup));
        form.append('photo', new Blob([photo.buffer], { type: 'image/jpeg' }), 'announcement.jpg');
        r = await fetch(`https://api.telegram.org/bot${token}/sendPhoto`, { method: 'POST', body: form });
      } else if (photo && photo.fileId) {
        const { text, disable_web_page_preview, ...rest } = payload;
        r = await fetch(`https://api.telegram.org/bot${token}/sendPhoto`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ chat_id: chatId, photo: photo.fileId, caption: text, ...rest }),
        });
      } else {
        r = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ chat_id: chatId, ...payload }),
        });
      }
      j = await r.json();
    } catch (e) {
      return 'failed';
    }
    if (j.ok) {
      // remember Telegram's file_id so every other player gets the picture without re-uploading it
      if (photo && photo.buffer && Array.isArray(j.result && j.result.photo) && j.result.photo.length) {
        photo.fileId = j.result.photo[j.result.photo.length - 1].file_id;
        delete photo.buffer;
      }
      return 'ok';
    }
    if (j.error_code === 429) {
      const wait = j.parameters && Number.isFinite(j.parameters.retry_after) ? j.parameters.retry_after : 5;
      await sleep(wait * 1000 + 500);
      continue;
    }
    if (j.error_code === 403) return 'blocked'; // the player blocked the bot / never pressed Start
    return 'failed';
  }
  return 'failed';
}

async function deliver(id, text, photo) {
  let sent = 0;
  let blocked = 0;
  let failed = 0;
  try {
    const r = await query("SELECT telegram_id FROM users WHERE status = 'ACTIVE' ORDER BY id");
    const ids = r.rows.map((x) => String(x.telegram_id));
    await query('UPDATE announcements SET total = $2 WHERE id = $1', [id, ids.length]);

    const payload = { text: text ? `🚨 ማስታወቂያ\n\n${text}` : '🚨 ማስታወቂያ', disable_web_page_preview: true };
    const url = String(process.env.MINI_APP_URL || '').replace(/\/+$/, '');
    if (/^https:\/\//i.test(url)) {
      payload.reply_markup = { inline_keyboard: [[{ text: '🎮 KING BINGO ክፈት', web_app: { url } }]] };
    }

    for (let i = 0; i < ids.length; i++) {
      const res = await sendOne(ids[i], payload, photo);
      if (res === 'ok') sent++;
      else if (res === 'blocked') blocked++;
      else failed++;
      await sleep(DELAY_MS);
      if ((i + 1) % 100 === 0) {
        await query('UPDATE announcements SET sent = $2, blocked = $3, failed = $4 WHERE id = $1', [id, sent, blocked, failed]);
      }
    }
    await query("UPDATE announcements SET status = 'DONE', sent = $2, blocked = $3, failed = $4, finished_at = now() WHERE id = $1", [id, sent, blocked, failed]);
    console.log(`[announce] #${id} done sent=${sent} blocked=${blocked} failed=${failed}`);
  } catch (err) {
    console.error('[announce] failed:', err.message);
    await query("UPDATE announcements SET status = 'INTERRUPTED', sent = $2, blocked = $3, failed = $4, finished_at = now() WHERE id = $1", [id, sent, blocked, failed]).catch(() => {});
  }
}

let running = false;

async function startAnnouncement(adminUser, text, photo) {
  await ensureAnnouncementTables();
  if (running) {
    const e = new Error('ሌላ ማስታወቂያ በመላክ ላይ ነው። እስኪጨርስ ይጠብቁ።');
    e.status = 409;
    throw e;
  }
  running = true;
  let id;
  try {
    id = (await query('INSERT INTO announcements (admin_user_id, body) VALUES ($1, $2) RETURNING id', [adminUser.id, text])).rows[0].id;
    await query(
      `INSERT INTO audit_logs (actor_user_id, action, target_type, target_id, metadata) VALUES ($1, 'ANNOUNCEMENT_SENT', 'announcement', $2, $3)`,
      [adminUser.id, id, JSON.stringify({ length: text.length, photo: Boolean(photo) })]
    );
  } catch (e) {
    running = false;
    throw e;
  }
  deliver(id, text, photo).finally(() => {
    running = false;
  });
  return id;
}

async function recentAnnouncements() {
  await ensureAnnouncementTables();
  const r = await query('SELECT id, body, status, total, sent, blocked, failed, created_at, finished_at FROM announcements ORDER BY id DESC LIMIT 10');
  return r.rows.map((x) => ({
    id: x.id,
    body: x.body,
    status: x.status,
    total: x.total,
    sent: x.sent,
    blocked: x.blocked,
    failed: x.failed,
    createdAt: x.created_at,
    finishedAt: x.finished_at,
  }));
}

module.exports = { MAX_LENGTH, canAnnounce, startAnnouncement, recentAnnouncements };
