import { useEffect, useState } from 'react';
import { api } from '../services/api';

const MAX = 1000;
const STATUS = { SENDING: '⏳ በመላክ ላይ…', DONE: '✅ ተጠናቋል', INTERRUPTED: '⚠️ ተቋርጧል' };

// only admins ever get here (the "ማስታወቂያ" tab of the bottom menu)
export default function Announce() {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [list, setList] = useState([]);

  const load = () =>
    api
      .announcements()
      .then(setList)
      .catch((e) => setError(e.message));

  useEffect(() => {
    load();
  }, []);

  // while a message is going out the counters refresh by themselves
  const sending = list.some((a) => a.status === 'SENDING');
  useEffect(() => {
    if (!sending) return undefined;
    const t = setInterval(load, 4000);
    return () => clearInterval(t);
  }, [sending]);

  async function send() {
    const body = text.trim();
    if (!body || busy || sending) return;
    if (!window.confirm('ይህ ማስታወቂያ ለሁሉም ተጠቃሚ ይላካል። መላክ ይፈልጋሉ?')) return;
    setBusy(true);
    setError('');
    try {
      await api.sendAnnouncement(body);
      setText('');
      await load();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="app-content">
      <h1 className="section-title">📢 ማስታወቂያ</h1>
      <div style={{ fontSize: 13, color: 'var(--color-text-muted)', marginBottom: 12 }}>
        የሚጽፉት መልእክት ለሁሉም ተጠቃሚ በ Telegram እንደ አስቸኳይ መልእክት ይላካል።
      </div>

      <textarea
        className="text-input"
        rows={6}
        maxLength={MAX}
        placeholder="ማስታወቂያዎን እዚህ ይጻፉ…"
        value={text}
        onChange={(e) => setText(e.target.value)}
        style={{ width: '100%', resize: 'vertical' }}
      />
      <div style={{ textAlign: 'right', fontSize: 12, color: 'var(--color-text-muted)', marginBottom: 10 }}>
        {text.length} / {MAX}
      </div>

      {text.trim() && (
        <div className="ticket-card" style={{ marginBottom: 12, whiteSpace: 'pre-wrap' }}>
          <div style={{ fontSize: 12, color: 'var(--color-text-muted)', marginBottom: 6 }}>ተጠቃሚዎች የሚያዩት፦</div>
          {`🚨 ማስታወቂያ\n\n${text.trim()}`}
        </div>
      )}

      {error && <div style={{ color: '#ff6b6b', marginBottom: 10 }}>{error}</div>}

      <button className="btn-primary" disabled={!text.trim() || busy || sending} onClick={send}>
        {sending ? 'በመላክ ላይ…' : busy ? 'በመላክ ላይ…' : '📢 ለሁሉም ላክ'}
      </button>

      {list.length > 0 && (
        <div style={{ marginTop: 22 }}>
          <div className="section-title" style={{ fontSize: 16 }}>የተላኩ ማስታወቂያዎች</div>
          {list.map((a) => (
            <div key={a.id} className="ticket-card" style={{ marginBottom: 10 }}>
              <div style={{ fontSize: 12, color: 'var(--color-text-muted)' }}>
                {new Date(a.createdAt).toLocaleString()} · {STATUS[a.status] || a.status}
              </div>
              <div style={{ margin: '6px 0', whiteSpace: 'pre-wrap' }}>{a.body.length > 140 ? `${a.body.slice(0, 140)}…` : a.body}</div>
              <div style={{ fontSize: 13 }}>
                📬 {a.sent} / {a.total} · 🚫 {a.blocked} · ⚠️ {a.failed}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
