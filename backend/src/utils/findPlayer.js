const { query } = require('../config/db');
const { normalizeEthioPhone } = require('./validators');

const normUsername = (s) => String(s || '').trim().replace(/^@/, '').toLowerCase();

/**
 * Finds ONE player from any of: playerId, username, telegramId, phone.
 * Everything that is given must belong to the SAME player.  Returns { user } or { status, error }.
 */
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

/** One typed value (as on the Agent login page) -> which kind it is: phone, player ID or @username. */
function classify(value) {
  const v = String(value || '').trim();
  if (!v) return {};
  if (/^@/.test(v) || /[A-Za-z_]/.test(v)) return { username: v };
  const digits = v.replace(/[\s-]/g, '');
  if (/^[0-9]{5}$/.test(digits)) return { playerId: digits };
  return { phone: v };
}

module.exports = { findPlayer, classify, normUsername };
