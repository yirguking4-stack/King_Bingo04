import { useEffect, useRef, useState } from 'react';
import { api, setToken, panelMode } from '../services/api';

export default function Login({ onLoggedIn }) {
  const asAgent = panelMode() === 'agent'; // /agent = Agent panel, / = Admin panel
  const [playerId, setPlayerId] = useState('');
  const [code, setCode] = useState('');
  const [identifier, setIdentifier] = useState(''); // agent: phone, Player ID or @username
  const [waiting, setWaiting] = useState(false);
  const [error, setError] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const timer = useRef(null);

  useEffect(() => () => clearInterval(timer.current), []);

  async function submitAdmin() {
    setError(null);
    if (!playerId.trim() || !code.trim()) {
      setError('Player ID እና ኮድ ሁለቱንም ያስገቡ።');
      return;
    }
    setSubmitting(true);
    try {
      const result = await api.adminLoginCode(playerId.trim(), code.trim());
      setToken(result.token);
      onLoggedIn(result.user);
    } catch (err) {
      setError(err.message);
    } finally {
      setSubmitting(false);
    }
  }

  // AGENT: no code. The bot sends a confirm button to the agent's own Telegram; this page waits for it.
  async function submitAgent() {
    setError(null);
    if (!identifier.trim()) {
      setError('ስልክ ቁጥር፣ Player ID ወይም @username ያስገቡ።');
      return;
    }
    setSubmitting(true);
    try {
      const r = await api.agentLoginRequest(identifier.trim());
      setWaiting(true);
      const until = Date.now() + (r.expiresInSec || 300) * 1000;
      clearInterval(timer.current);
      timer.current = setInterval(async () => {
        try {
          const s = await api.agentLoginStatus(r.requestId, r.secret);
          if (s.status === 'approved') {
            clearInterval(timer.current);
            setToken(s.token);
            onLoggedIn(s.user);
          } else if (s.status === 'expired' || Date.now() > until) {
            clearInterval(timer.current);
            setWaiting(false);
            setError('ጥያቄው ጊዜው አልፏል። እንደገና ይሞክሩ።');
          }
        } catch {
          /* network hiccup: keep waiting */
        }
      }, 2000);
    } catch (err) {
      setError(err.message);
    } finally {
      setSubmitting(false);
    }
  }

  function cancel() {
    clearInterval(timer.current);
    setWaiting(false);
  }

  return (
    <div className="login-shell">
      <div className="login-card">
        <h1>♛ KING BINGO {asAgent ? 'Agent' : 'Admin'}</h1>
        <p style={{ color: 'var(--admin-muted)', fontSize: 14, marginBottom: 20 }}>
          {asAgent ? 'ኤጀንት ኖት ወደ ኤጀንት ፓናል ይግቡ።' : 'አድሚን ኖት ወደ አድሚን ፓናል ይግቡ።'}
        </p>

        {asAgent ? (
          waiting ? (
            <>
              <p style={{ fontSize: 15, lineHeight: 1.5 }}>
                📲 በቴሌግራምዎ (King Bingo bot) ውስጥ መልዕክት ተልኳል። <b>«✅ አዎ፣ እኔ ነኝ — ግባ»</b> የሚለውን ቁልፍ ይጫኑ፤ ይህ ገጽ በራሱ ይገባል።
              </p>
              <p style={{ fontSize: 13, color: 'var(--admin-muted)' }}>በመጠበቅ ላይ…</p>
              <button className="btn btn-outline" style={{ width: '100%', padding: '10px 0' }} onClick={cancel}>Cancel</button>
            </>
          ) : (
            <>
              <input
                className="text-input"
                style={{ marginBottom: 14 }}
                placeholder="ስልክ ቁጥር፣ Player ID ወይም @username"
                value={identifier}
                onChange={(e) => setIdentifier(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && submitAgent()}
              />
              {error && <p style={{ color: 'var(--admin-danger)', fontSize: 13 }}>{error}</p>}
              <button className="btn btn-approve" style={{ width: '100%', padding: '10px 0' }} disabled={submitting} onClick={submitAgent}>
                {submitting ? 'በመላክ ላይ…' : 'Log in'}
              </button>
            </>
          )
        ) : (
          <>
            <input className="text-input" style={{ marginBottom: 10 }} placeholder="Player ID (ለምሳሌ 00001)" value={playerId} onChange={(e) => setPlayerId(e.target.value)} />
            <input
              className="text-input"
              style={{ marginBottom: 14 }}
              type="password"
              placeholder="Admin Code"
              value={code}
              onChange={(e) => setCode(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && submitAdmin()}
            />
            {error && <p style={{ color: 'var(--admin-danger)', fontSize: 13 }}>{error}</p>}
            <button className="btn btn-approve" style={{ width: '100%', padding: '10px 0' }} disabled={submitting} onClick={submitAdmin}>
              {submitting ? 'በመግባት ላይ…' : 'Log in'}
            </button>
          </>
        )}
      </div>
    </div>
  );
}
