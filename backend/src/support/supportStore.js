const { query } = require('../config/db');

// Support requests that need a person (missing deposit / withdrawal, game problem, account change, other).
// Only the OWNER sees them in the admin panel (Support page).
let ready = null;
function ensureSupportTable() {
  if (!ready) {
    ready = query(`
      CREATE TABLE IF NOT EXISTS support_requests (
        id            BIGSERIAL PRIMARY KEY,
        user_id       BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        kind          VARCHAR(20) NOT NULL,            -- dep_missing | wd_missing | game | account | other
        payload       JSONB NOT NULL DEFAULT '{}',
        reference     TEXT,                            -- upper-cased Transaction ID (deposit claims) for duplicate checks
        status        VARCHAR(12) NOT NULL DEFAULT 'OPEN',   -- OPEN | APPROVED | REJECTED
        admin_comment TEXT,
        reviewed_by   BIGINT REFERENCES users(id) ON DELETE SET NULL,
        reviewed_at   TIMESTAMPTZ,
        created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
      )`)
      .then(() => query('CREATE INDEX IF NOT EXISTS idx_support_requests_status ON support_requests(status, created_at DESC)'))
      .catch((err) => {
        ready = null;
        throw err;
      });
  }
  return ready;
}

module.exports = { ensureSupportTable };
