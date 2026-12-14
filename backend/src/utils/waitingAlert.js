const { query } = require('../config/db');
const { tg } = require('./telegramApi');
const { miniAppLink } = require('./miniAppUrl');
const tracked = require('./trackedMessages');

/**
 * "A player is waiting alone" alert - one separate message for each game (KING BINGO / LUDO / DAMA).
 *
 * Rules (per game):
 *  - the FIRST player of an empty room -> every active player gets one Telegram alert, unless it is muted / switched off.
 *  - once an opponent joins (a game starts) the alert is MUTED: players are active, so the next lone first
 *    player of the following games is NOT alerted (no alert spam).
 *  - if a lone first player waits until the time runs out with nobody coming (refunded / room expired) the
 *    alert is UN-MUTED, so the next lone first player alerts everybody again.
 *  - the admin can switch each game's alert ON / OFF in the admin panel Settings (admin_settings keys
 *    wait_alert_bingo / wait_alert_ludo / wait_alert_dama, 'on' by default).
 *  - MIN_GAP_MS is an extra flood guard between two alerts of the same game.
 * The muted state lives in memory (a restart simply un-mutes).
 */
const ALERT_LIFETIME_MS = Number(process.env.WAIT_ALERT_LIFETIME_MS || 15 * 60 * 1000); // an alert message deletes itself after this
const MIN_GAP_MS = Number(process.env.WAIT_ALERT_MIN_GAP_MS || 5 * 60 * 1000);
const SEND_PER_SECOND = 20; // well under Telegram's ~30 messages/second

const GAMES = {
  bingo: { name: 'KING BINGO', button: '🎮 ቢንጎ ተጫወት', tab: 'lobby', text: '🎮 KING BINGO\n\n🔥 በኪንግ ቢንጎ በርካታ ሰዎች ቢንጎ እየተጫወቱ ዘና እያሉ ነው!\nእርስዎም አሁን ገብተው ዘና ይበሉ 👇' },
  ludo: { name: 'KING LUDO', button: '🎲 ሉዶ ተጫወት', tab: 'ludo', text: '🎲 KING LUDO\n\n🔥 በኪንግ ቢንጎ በርካታ ሰዎች ሉዶ እየተጫወቱ ዘና እያሉ ነው!\nእርስዎም አሁን ገብተው ዘና ይበሉ 👇' },
  dama: { name: 'KING DAMA', button: '♟ ዳማ ተጫወት', tab: 'dama', text: '♟ KING DAMA\n\n🔥 በኪንግ ቢንጎ በርካታ ሰዎች ዳማ እየተጫወቱ ዘና እያሉ ነው!\nእርስዎም አሁን ገብተው ዘና ይበሉ 👇' },
};
const state = new Map(); // game -> { muted, lastAt }

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const slot = (game) => {
  if (!state.has(game)) state.set(game, { muted: false, lastAt: 0 });
  return state.get(game);
};

async function isEnabled(game) {
  const r = await query('SELECT value FROM admin_settings WHERE key = $1', [`wait_alert_${game}`]);
  return !(r.rowCount && String(r.rows[0].value).toLowerCase() === 'off');
}

/** A player took a seat in an empty room of `game`. Fire-and-forget: never throws, never delays the request. */
function onFirstPlayer(game, userId, opts = {}) {
  if (!GAMES[game]) return;
  (async () => {
    const s = slot(game);
    if (s.muted || Date.now() - s.lastAt < MIN_GAP_MS) return;
    if (!(await isEnabled(game))) return; // admin switched this alert off
    s.lastAt = Date.now();
    await send(game, userId, opts);
  })().catch((e) => console.error('[waiting-alert]', e.message));
}

/** A second player arrived: the game is alive, stay quiet for the next games. */
function onOpponentJoined(game) {
  if (!GAMES[game]) return;
  slot(game).muted = true;
  // the invitation is out of date now: take it out of the players' chats
  tracked.purgeKind(`wait_alert:${game}`).catch((e) => console.error('[waiting-alert]', e.message));
}

/** The lone player's waiting time ran out (refunded): the next lone first player alerts again. */
function onWaitingTimeout(game) {
  if (GAMES[game]) slot(game).muted = false;
}

async function send(game, firstUserId, opts) {
  const recipients = await query(
    `SELECT id, telegram_id FROM users WHERE status = 'ACTIVE' AND id <> $1 AND telegram_id IS NOT NULL`,
    [firstUserId]
  );
  const text = GAMES[game].text;
  // the button opens the game that has the waiting player (Bingo: straight on the card selection of that table)
  const params = { tab: GAMES[game].tab };
  if (game === 'bingo' && opts.tierId) params.tier = opts.tierId;
  const url = miniAppLink(params);
  const reply_markup = url ? { inline_keyboard: [[{ text: GAMES[game].button, web_app: { url } }]] } : undefined;
  if (!url) console.error('[waiting-alert] no Mini App address (set MINI_APP_URL on the backend): sending without a button');
  const deleteAt = new Date(Date.now() + ALERT_LIFETIME_MS);

  let ok = 0;
  for (let i = 0; i < recipients.rows.length; i += SEND_PER_SECOND) {
    const chunk = recipients.rows.slice(i, i + SEND_PER_SECOND);
    await Promise.all(
      chunk.map((r) =>
        tg('sendMessage', { chat_id: r.telegram_id, text, disable_web_page_preview: true, reply_markup })
          .then((sent) => {
            ok += 1;
            return tracked.track({ kind: `wait_alert:${game}`, userId: r.id, chatId: r.telegram_id, messageId: sent.message_id, deleteAt });
          })
          .catch(() => {}) // blocked the bot / chat unavailable
      )
    );
    await sleep(1000);
  }
  console.log(`[waiting-alert] ${game}: sent ${ok}/${recipients.rows.length}`);
}

module.exports = { onFirstPlayer, onOpponentJoined, onWaitingTimeout };
