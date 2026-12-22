const { query } = require('../config/db');

// Welcome bonus: 20 ETB credited at registration. Playable, but it cannot be withdrawn until the player's total
// game stakes (entries minus refunds) reach WELCOME_TURNOVER. The threshold lives only here - it is never shown to players.
const WELCOME_BONUS = 20;
const WELCOME_TURNOVER = Number(process.env.WELCOME_TURNOVER) > 0 ? Number(process.env.WELCOME_TURNOVER) : 1000;
const WELCOME_NOTE = 'WELCOME_BONUS';
const WELCOME_LOCK_MESSAGE = 'ቦነስዎን ለማውጣት ተጨማሪ ጨዋታዎችን ይጫወቱ።';

let ready = null;
function ensureWelcomeColumn() {
  if (!ready) {
    ready = query('ALTER TABLE wallets ADD COLUMN IF NOT EXISTS welcome_locked NUMERIC(14,2) NOT NULL DEFAULT 0').catch((err) => {
      ready = null;
      throw err;
    });
  }
  return ready;
}

/** Credits the welcome bonus to a brand-new wallet (inside the registration transaction). */
async function grantWelcomeBonus(client, userId) {
  await client.query(
    'UPDATE wallets SET balance = balance + $2, welcome_locked = welcome_locked + $2, updated_at = now() WHERE user_id = $1',
    [userId, WELCOME_BONUS]
  );
  const w = await client.query('SELECT balance FROM wallets WHERE user_id = $1', [userId]);
  const after = Number(w.rows[0].balance);
  await client.query(
    `INSERT INTO transactions (user_id, type, amount, balance_before, balance_after, status, reference_note)
     VALUES ($1, 'FIRST_JOIN_BONUS', $2, $3, $4, 'COMPLETED', $5)`,
    [userId, WELCOME_BONUS, after - WELCOME_BONUS, after, WELCOME_NOTE]
  );
}

module.exports = { WELCOME_BONUS, WELCOME_TURNOVER, WELCOME_NOTE, WELCOME_LOCK_MESSAGE, ensureWelcomeColumn, grantWelcomeBonus };
