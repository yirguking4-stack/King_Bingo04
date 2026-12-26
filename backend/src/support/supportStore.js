const { query } = require('../config/db');

// Help requests (የእርዳታ ጥያቄዎች). Only the OWNER sees them in the admin panel (Support page).
let ready = null;
function ensureSupportTable() {
  if (!ready) {
    ready = query(`
      CREATE TABLE IF NOT EXISTS support_requests (
        id            BIGSERIAL PRIMARY KEY,
        user_id       BIGINT REFERENCES users(id) ON DELETE CASCADE,
        kind          VARCHAR(20) NOT NULL,            -- dep_missing | wd_missing | game | bonus | account
        payload       JSONB NOT NULL DEFAULT '{}',
        reference     TEXT,                            -- upper-cased Transaction ID (deposit claims) for duplicate checks
        status        VARCHAR(12) NOT NULL DEFAULT 'OPEN',   -- OPEN | APPROVED | REJECTED
        admin_comment TEXT,
        reviewed_by   BIGINT REFERENCES users(id) ON DELETE SET NULL,
        reviewed_at   TIMESTAMPTZ,
        created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
      )`)
      // a player who moved to a new Telegram is not registered yet: keep who sent it
      .then(() => query('ALTER TABLE support_requests ADD COLUMN IF NOT EXISTS telegram_id BIGINT'))
      .then(() => query('ALTER TABLE support_requests ADD COLUMN IF NOT EXISTS tg_username VARCHAR(64)'))
      .then(() => query('ALTER TABLE support_requests ALTER COLUMN user_id DROP NOT NULL'))
      .then(() => query('CREATE INDEX IF NOT EXISTS idx_support_requests_status ON support_requests(status, created_at DESC)'))
      .catch((err) => {
        ready = null;
        throw err;
      });
  }
  return ready;
}

module.exports = { ensureSupportTable };
