const { query } = require('../config/db');

const { tg } = require('./telegramApi');
const { ensureBotTables } = require('./botTables');
const { ensureAgentTables } = require('./agentTables');
const { ensureAdminTables } = require('./adminPerms');

// How many request alerts stay visible in each admin's chat. Older ones move
// behind the "የሂሳብ እንቅስቃሴዎች" button.
const VISIBLE_ALERTS = 3;

/**
 * Sends a request alert to every active admin. Only the newest VISIBLE_ALERTS
 * stay in the chat: when a 4th arrives, the oldest one is removed from the chat
 * and kept (archived) so the admin can open it from the "📋 የሂሳብ እንቅስቃሴዎች" button.
 * Never throws (alerts must not break requests).
 */
async function notifyAdmins(text, kind = 'DEPOSIT', opts = {}) {
  try {
    await ensureBotTables();
    // owners always; a limited admin only while his Approve / Reject switch is ON
    await ensureAdminTables();
    const admins = await query(
      `SELECT u.telegram_id FROM users u LEFT JOIN admin_permissions p ON p.user_id = u.id
        WHERE u.is_admin = TRUE AND u.status = 'ACTIVE' AND (p.user_id IS NULL OR p.approve = TRUE)`
    );
    // agents (deposit/withdrawal handlers) get the alert too: all of them for a withdrawal,
    // only the owner of the chosen account for a deposit (opts.agentIds = [..] or 'ALL')
    if (opts.agentIds && (opts.agentIds === 'ALL' || opts.agentIds.length)) {
      try {
        await ensureAgentTables();
        const ag = await query(
          `SELECT u.telegram_id FROM agents a JOIN users u ON u.id = a.user_id
            WHERE a.active = TRUE AND u.status = 'ACTIVE' AND COALESCE((a.permissions->>'approve')::boolean, TRUE) AND ($1::text = 'ALL' OR a.id = ANY($2::int[]))`,
          [opts.agentIds === 'ALL' ? 'ALL' : 'LIST', opts.agentIds === 'ALL' ? [] : opts.agentIds]
        );
        const have = new Set(admins.rows.map((r) => String(r.telegram_id)));
        for (const r of ag.rows) if (!have.has(String(r.telegram_id))) admins.rows.push({ ...r, isAgent: true });
      } catch (err) {
        console.error('[notify] agents lookup failed (admins still notified):', err.message);
      }
    }

    const panel = process.env.ADMIN_PANEL_URL;
    // Admin and Agent get the SAME alert at the same time. An agent's copy says "Agent Panel" (his own entrance),
    // the admin's says "Admin Panel". Someone who is no longer an agent is simply not in the list.
    const markupFor = (isAgent) => {
      const rows = [];
      // Approve / Reject right in Telegram (the bot checks again that the presser is an admin or an active agent)
      if (opts.txId) rows.push([{ text: '✅ Approve', callback_data: `rv:A:${opts.txId}` }, { text: '❌ Reject', callback_data: `rv:R:${opts.txId}` }]);
      rows.push([{ text: '📋 የሂሳብ እንቅስቃሴዎች', callback_data: 'acct:0' }]);
      if (panel && /^https:\/\//i.test(panel)) rows.push([{ text: isAgent ? '🛠 Agent Panel ክፈት' : '🛠 Admin Panel ክፈት', url: isAgent ? `${panel.replace(/\/+$/, '')}/agent` : panel }]);
      return { inline_keyboard: rows };
    };

    await Promise.all(
      admins.rows.map(async (a) => {
        try {
          const body = a.isAgent ? text.replace(/Admin Panel/g, 'Agent Panel') : text;
          const sent = await tg('sendMessage', {
            chat_id: a.telegram_id,
            text: body,
            disable_web_page_preview: true,
            reply_markup: markupFor(Boolean(a.isAgent)),
          });
          await query(
            'INSERT INTO admin_alerts (admin_telegram_id, message_id, kind, body) VALUES ($1, $2, $3, $4)',
            [a.telegram_id, sent.message_id, kind, body]
          );
          await archiveOldAlerts(a.telegram_id);
        } catch (err) {
          console.error(`[notify] admin ${a.telegram_id}:`, err.message);
        }
      })
    );
  } catch (err) {
    console.error('[notify] failed:', err.message);
  }
}

/** Removes everything older than the newest VISIBLE_ALERTS from the chat and marks it archived. */
async function archiveOldAlerts(adminTelegramId) {
  const old = await query(
    `SELECT id, message_id FROM admin_alerts
      WHERE admin_telegram_id = $1 AND archived = FALSE
      ORDER BY id DESC OFFSET $2`,
    [adminTelegramId, VISIBLE_ALERTS]
  );
  for (const row of old.rows) {
    try {
      await tg('deleteMessage', { chat_id: adminTelegramId, message_id: row.message_id });
    } catch (err) {
      // Telegram refuses to delete very old messages: shrink it instead so the chat stays tidy.
      await tg('editMessageText', {
        chat_id: adminTelegramId,
        message_id: row.message_id,
        text: '📋 ይህ ጥያቄ ወደ "የሂሳብ እንቅስቃሴዎች" ተዛውሯል።',
      }).catch(() => {});
    }
    await query('UPDATE admin_alerts SET archived = TRUE WHERE id = $1', [row.id]);
  }
}

/**
 * An agent was removed / switched off / lost the Approve switch: take his alerts out of his chat
 * (so the "Agent Panel" and Approve / Reject buttons disappear) and archive them. He gets no new alerts either,
 * because notifyAdmins only looks at ACTIVE agents with the Approve switch ON. Never throws.
 */
async function revokeAlertsFor(telegramId) {
  try {
    if (!telegramId) return;
    await ensureBotTables();
    const rows = await query('SELECT id, message_id FROM admin_alerts WHERE admin_telegram_id = $1 AND archived = FALSE', [telegramId]);
    for (const row of rows.rows) {
      try {
        await tg('deleteMessage', { chat_id: telegramId, message_id: row.message_id });
      } catch {
        await tg('editMessageReplyMarkup', { chat_id: telegramId, message_id: row.message_id, reply_markup: { inline_keyboard: [] } }).catch(() => {});
      }
    }
    await query('DELETE FROM admin_alerts WHERE admin_telegram_id = $1', [telegramId]); // also empties his "የሂሳብ እንቅስቃሴዎች" list
  } catch (err) {
    console.error('[notify] revoke failed:', err.message);
  }
}

function addisTime() {
  return new Date().toLocaleString('en-GB', { timeZone: 'Africa/Addis_Ababa', hour12: false });
}

function depositAlertText({ user, amount, senderPhone, transactionId, hasScreenshot, payTo }) {
  return [
    '💰 አዲስ Deposit ጥያቄ',
    '',
    `👤 Player: @${user.username} (ID ${user.user_id_5d})`,
    `💵 መጠን: ${amount} ETB`,
    ...(payTo ? [`🏦 የተላከበት: ${payTo.method === 'CBE' ? 'CBE' : 'Telebirr'} — ${payTo.name || ''} ${payTo.number}`.replace('  ', ' ')] : []),
    `📱 ${payTo?.method === 'CBE' ? 'CBE' : payTo?.method === 'TELEBIRR' ? 'Telebirr' : 'Telebirr / CBE'} (የላከው) ቁጥር: ${senderPhone}`,
    ...(transactionId ? [`🧾 Transaction ID: ${transactionId}`] : []),
    ...(hasScreenshot ? ['📎 Screenshot አያይዟል (በ Admin Panel ይመልከቱ)'] : []),
    `🕒 ${addisTime()}`,
    '',
    'በ Admin Panel ወይም ከታች ባሉት ቁልፎች Approve ወይም Reject ያድርጉ።',
  ].join('\n');
}

function withdrawalAlertText({ user, amount, note }) {
  return [
    '💸 አዲስ Withdrawal ጥያቄ',
    '',
    `👤 Player: @${user.username} (ID ${user.user_id_5d})`,
    `💵 መጠን: ${amount} ETB`,
    `📝 ${note || '—'}`,
    `🕒 ${addisTime()}`,
    '',
    'በ Admin Panel ወይም ከታች ባሉት ቁልፎች Approve ወይም Reject ያድርጉ።',
  ].join('\n');
}

module.exports = { notifyAdmins, revokeAlertsFor, depositAlertText, withdrawalAlertText };
