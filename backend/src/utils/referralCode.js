const { query } = require('../config/db');

/**
 * Invitation codes:
 *   - 5 digits (00005)            -> a player's Player ID (the inviter earns the 20 ETB commission)
 *   - a name (MRLAW, abel_tt ...)  -> a PROMOTER link  https://t.me/<bot>?start=MRLAW
 *                                     stored in users.referred_by as MRLAW (upper case); nobody earns the automatic
 *                                     commission (it only looks for a Player ID), it is only used to see who came from whom.
 */
const PLAYER_ID = /^[0-9]{5}$/;
const PROMOTER = /^[A-Za-z][A-Za-z0-9_]{1,19}$/;

function classify(raw) {
  const code = String(raw ?? '').trim();
  if (PLAYER_ID.test(code)) return { type: 'player', value: code };
  if (PROMOTER.test(code)) return { type: 'promoter', value: code.toUpperCase() };
  return { type: null, value: null };
}

// users.referred_by used to be VARCHAR(5) REFERENCES users(user_id_5d): widen it and drop the foreign key so it can hold a promoter name
let ready = null;
function ensureReferralColumn() {
  if (!ready) {
    ready = (async () => {
      const fks = await query(
        `SELECT con.conname
           FROM pg_constraint con
           JOIN pg_attribute att ON att.attrelid = con.conrelid AND att.attnum = ANY (con.conkey)
          WHERE con.contype = 'f' AND con.conrelid = 'users'::regclass AND att.attname = 'referred_by'`
      );
      for (const r of fks.rows) await query(`ALTER TABLE users DROP CONSTRAINT IF EXISTS "${r.conname}"`);
      await query('ALTER TABLE users ALTER COLUMN referred_by TYPE VARCHAR(20)');
    })().catch((err) => {
      ready = null;
      throw err;
    });
  }
  return ready;
}

module.exports = { classify, ensureReferralColumn, PLAYER_ID, PROMOTER };
