const { query } = require('../config/db');
const { tg } = require('./telegramApi');
const { ensureAppointmentTables } = require('./botTables');
const { maskName } = require('./maskName');
const { miniAppLink } = require('./miniAppUrl');
const tracked = require('./trackedMessages');

const APPOINTMENT_LIFETIME_MS = 24 * 60 * 60 * 1000; // same 24 hours the ቀጠሮ stays in the list

const SEND_PER_SECOND = 20; // well under Telegram's ~30 messages/second limit
const MAX_BROADCASTS_PER_HOUR = 6; // flood guard: beyond this, suggestions are still listed but not pushed
const sentAt = []; // timestamps of recent broadcasts (in memory)

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Pushes a new "ቀጠሮ" suggestion to every active player through the bot
 * (except the author and anyone who switched notifications off).
 * Fire-and-forget: never throws and never delays the request that triggered it.
 */
function notifyNewAppointment({ appointmentId, authorUserId, body, authorName }) {
  (async () => {
    const now = Date.now();
    while (sentAt.length && now - sentAt[0] > 60 * 60 * 1000) sentAt.shift();
    if (sentAt.length >= MAX_BROADCASTS_PER_HOUR) {
      console.log('[appointments] push skipped (hourly limit reached)');
      return;
    }
    sentAt.push(now);

    await ensureAppointmentTables();
    const recipients = await query(
      `SELECT u.id, u.telegram_id
         FROM users u
         LEFT JOIN notification_prefs p ON p.user_id = u.id
        WHERE u.status = 'ACTIVE' AND u.id <> $1 AND COALESCE(p.appointments, TRUE) = TRUE`,
      [authorUserId]
    );

    const text = `🗓 አዲስ ቀጠሮ ሀሳብ\n\n"${body}"\n— @${maskName(authorName)}`;
    const link = miniAppLink({ tab: 'appointments' });
    const replyMarkup = link ? { inline_keyboard: [[{ text: 'የሚስማሙ ከሆነ 👍 ይጫኑ', web_app: { url: link } }]] } : undefined;
    const deleteAt = new Date(Date.now() + APPOINTMENT_LIFETIME_MS);

    let ok = 0;
    for (let i = 0; i < recipients.rows.length; i += SEND_PER_SECOND) {
      const chunk = recipients.rows.slice(i, i + SEND_PER_SECOND);
      await Promise.all(
        chunk.map((r) =>
          tg('sendMessage', { chat_id: r.telegram_id, text, disable_web_page_preview: true, reply_markup: replyMarkup })
            .then((sent) => {
              ok += 1;
              // disappears from the chat when the ቀጠሮ expires (24 h) or is deleted
              return tracked.track({ kind: 'appointment', ref: appointmentId, userId: r.id, chatId: r.telegram_id, messageId: sent.message_id, deleteAt });
            })
            .catch(() => {}) // blocked the bot / chat unavailable: skip
        )
      );
      await sleep(1000);
    }
    console.log(`[appointments] pushed to ${ok}/${recipients.rows.length} players`);
  })().catch((err) => console.error('[appointments] push failed:', err.message));
}

module.exports = { notifyNewAppointment };
