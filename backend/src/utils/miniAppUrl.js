/**
 * Public https:// address of the Mini App (used for the buttons under bot messages).
 * MINI_APP_URL if set; otherwise the first https address in CORS_ORIGINS (that is the Cloudflare page),
 * preferring one that is not the Render backend itself.
 */
function miniAppUrl() {
  const direct = String(process.env.MINI_APP_URL || '').trim().replace(/\/+$/, '');
  if (/^https:\/\//i.test(direct)) return direct;
  const list = String(process.env.CORS_ORIGINS || '')
    .split(',')
    .map((s) => s.trim().replace(/\/+$/, ''))
    .filter((s) => /^https:\/\//i.test(s));
  return list.find((s) => !/onrender\.com/i.test(s)) || list[0] || null;
}

/** miniAppLink({ tab: 'lobby', tier: 3 }) -> https://app/?tab=lobby&tier=3 (or null when no address is known) */
function miniAppLink(params = {}) {
  const base = miniAppUrl();
  if (!base) return null;
  const qs = new URLSearchParams(params).toString();
  return qs ? `${base}/?${qs}` : base;
}

module.exports = { miniAppUrl, miniAppLink };
