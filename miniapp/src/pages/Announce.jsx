import { useEffect, useState } from 'react';
import { api } from '../services/api';

const MAX = 1000;
const STATUS = { SENDING: '⏳ በመላክ ላይ…', DONE: '✅ ተጠናቋል', INTERRUPTED: '⚠️ ተቋርጧል' };

// only admins ever get here (the "ማስታወቂያ" tab of the bottom menu)
export default function Announce() {
  const [text, setText] = useState('');
  const [photo, setPhoto] = useState(null); // compressed picture (data URL)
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

  // shrink the picture to a ~1280px JPEG so it uploads fast and fits the server limit
  function pickPhoto(file) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const scale = Math.min(1, 1280 / Math.max(img.width, img.height));
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(img.width * scale);
        canvas.height = Math.round(img.height * scale);
        canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
        let q = 0.8;
        let out = canvas.toDataURL('image/jpeg', q);
        while (out.length > 600 * 1024 && q > 0.3) {
          q -= 0.1;
          out = canvas.toDataURL('image/jpeg', q);
        }
        setPhoto(out);
        setError('');
      };
      img.onerror = () => setError('ምስሉን ማንበብ አልተቻለም። ሌላ ምስል ይምረጡ።');
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  }

  async function send() {
    const body = text.trim();
    if ((!body && !photo) || busy || sending) return;
    if (!window.confirm('ይህ ማስታወቂያ ለሁሉም ተጠቃሚ ይላካል። መላክ ይፈልጋሉ?')) return;
    setBusy(true);
    setError('');
    try {
      await api.sendAnnouncement(body, photo);
      setText('');
      setPhoto(null);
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

      <input
        id="announce-photo"
        type="file"
        accept="image/*"
        style={{ display: 'none' }}
        onChange={(e) => {
          pickPhoto(e.target.files?.[0]);
          e.target.value = '';
        }}
      />
      {!photo ? (
        <button className="btn-secondary" style={{ width: '100%', marginBottom: 12 }} onClick={() => document.getElementById('announce-photo').click()}>
          🖼️ ምስል ያያይዙ
        </button>
      ) : (
        <div style={{ marginBottom: 12 }}>
          <img src={photo} alt="" style={{ width: '100%', maxHeight: 260, objectFit: 'contain', borderRadius: 10, border: '1px solid var(--color-border)' }} />
          <button className="btn-secondary" style={{ width: 'auto', padding: '6px 12px', marginTop: 8 }} onClick={() => setPhoto(null)}>
            ✕ ምስሉን አስወግድ
          </button>
        </div>
      )}

      {(text.trim() || photo) && (
        <div className="ticket-card" style={{ marginBottom: 12, whiteSpace: 'pre-wrap' }}>
          <div style={{ fontSize: 12, color: 'var(--color-text-muted)', marginBottom: 6 }}>ተጠቃሚዎች የሚያዩት፦</div>
          {photo && <img src={photo} alt="" style={{ width: '100%', borderRadius: 8, marginBottom: 8 }} />}
          {text.trim() ? `🚨 ማስታወቂያ\n\n${text.trim()}` : '🚨 ማስታወቂያ'}
        </div>
      )}

      {error && <div style={{ color: '#ff6b6b', marginBottom: 10 }}>{error}</div>}

      <button className="btn-primary" disabled={(!text.trim() && !photo) || busy || sending} onClick={send}>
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
              <div style={{ margin: '6px 0', whiteSpace: 'pre-wrap' }}>{a.body ? (a.body.length > 140 ? `${a.body.slice(0, 140)}…` : a.body) : '🖼️ ምስል'}</div>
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
