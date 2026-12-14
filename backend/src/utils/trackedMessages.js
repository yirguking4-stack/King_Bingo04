const { query } = require('../config/db');
const { tg } = require('./telegramApi');

/**
 * Bot messages that must disappear from the players' chats by themselves ("alert" messages that would
 * otherwise clutter the chat): the sent message ids are stored and deleted when
 *   - their time is up (delete_at; checked every minute by the sweeper), or
 *   - the thing they announced is over (purgeRef / purgeKind), or
 *   - the player opened the Mini App (purgeUser).
 */
let ready = null;
function ensureTable() {
  if (!ready) {
    ready = (async () => {
      await query(`
        CREATE TABLE IF NOT EXISTS tracked_messages (
          id         BIGSERIAL PRIMARY KEY,
          kind       TEXT NOT NULL,
          ref        TEXT,
          user_id    INTEGER,
          chat_id    BIGINT NOT NULL,
          message_id BIGINT NOT NULL,
          delete_at  TIMESTAMPTZ NOT NULL
        )`);
      await query('CREATE INDEX IF NOT EXISTS tracked_messages_due_idx ON tracked_messages (delete_at)');
      await query('CREATE INDEX IF NOT EXISTS tracked_messages_user_idx ON tracked_messages (user_id, kind)');
    })().catch((err) => {
      ready = null;
      throw err;
    });
  }
  return ready;
}

async function track({ kind, ref = null, userId = null, chatId, messageId, deleteAt }) {
  await ensureTable();
  await query(
    'INSERT INTO tracked_messages (kind, ref, user_id, chat_id, message_id, delete_at) VALUES ($1, $2, $3, $4, $5, $6)',
    [kind, ref == null ? null : String(ref), userId, chatId, messageId, deleteAt]
  );
}

async function deleteRows(rows) {
  for (let i = 0; i < rows.length; i += 20) {
    await Promise.all(rows.slice(i, i + 20).map((r) => tg('deleteMessage', { chat_id: r.chat_id, message_id: r.message_id }).catch(() => {})));
    if (rows.length > 20) await new Promise((r) => setTimeout(r, 1000));
  }
}

/** Removes the tracked rows matching `where` from the chats and from the table. */
async function purge(where, params) {
  await ensureTable();
  const res = await query(`DELETE FROM tracked_messages WHERE ${where} RETURNING chat_id, message_id`, params);
  await deleteRows(res.rows);
  return res.rowCount;
}

const purgeUser = (userId, kindPrefix) => purge(`user_id = $1 AND kind LIKE $2`, [userId, `${kindPrefix}%`]);
const purgeKind = (kind) => purge('kind = $1', [kind]);
const purgeRef = (kind, ref) => purge('kind = $1 AND ref = $2', [kind, String(ref)]);
const purgeDue = () => purge('delete_at <= now()', []);

function startSweeper() {
  const run = () => purgeDue().catch((e) => console.error('[tracked-messages] sweep failed:', e.message));
  run(); // messages that expired while the server was down
  return setInterval(run, 60 * 1000);
}

module.exports = { track, purgeUser, purgeKind, purgeRef, startSweeper };
