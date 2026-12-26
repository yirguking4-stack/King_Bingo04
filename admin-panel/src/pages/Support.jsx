import { useEffect, useState } from 'react';
import { api } from '../services/api';

const KIND = {
  dep_missing: 'ያስገባሁት ገንዘብ አልገባም',
  wd_missing: 'ያወጣሁት ገንዘብ አልደረሰኝም',
  game: 'የጨዋታ ችግር',
  account: 'የአካውንት ለውጥ',
  bonus: 'ቦነስ እና ሽልማት',
  other: 'ሌላ ጥያቄ',
};

const LABEL = {
  method: 'Method', amount: 'Amount (ETB)', account: 'Account / Phone', reference: 'Transaction ID', txId: 'Linked transaction #',
  fullName: 'Full name', oldPlayerId: 'Old Player ID', oldUsername: 'Old username', oldBalance: 'Old balance (claimed)', txType: 'Recent transaction', game: 'Game', room: 'Room code', problem: 'Problem', note: 'Note', change: 'Change', newValue: 'New value', verify: 'Verification',
};

function Details({ payload }) {
  const rows = Object.entries(payload || {}).filter(([, v]) => v !== '' && v != null);
  return (
    <table style={{ marginBottom: 12 }}>
      <tbody>
        {rows.map(([k, v]) => (
          <tr key={k}>
            <td style={{ width: 170, color: 'var(--admin-muted)' }}>{LABEL[k] || k}</td>
            <td style={{ fontWeight: 600, wordBreak: 'break-all' }}>{String(v)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function History({ rows }) {
  return (
    <div style={{ overflowX: 'auto' }}>
      <b>Recent deposits / withdrawals </b>
      <table style={{ margin: '6px 0 14px' }}>
        <thead><tr><th>ID</th><th>Type</th><th>Amount</th><th>Status</th><th>Reference / Phone</th><th>Date</th></tr></thead>
        <tbody>
          {rows.map((t) => (
            <tr key={t.id}>
              <td>#{t.id}</td><td>{t.type.replace('VIRTUAL_', '')}</td><td>{Number(t.amount)}</td>
              <td><span className={`badge ${t.status.toLowerCase()}`}>{t.status}</span></td>
              <td>{t.payment_reference || t.sender_phone || t.reference_note || ''}</td>
              <td>{new Date(t.created_at).toLocaleString()}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Games({ rows }) {
  if (!rows || !rows.length) return null;
  return (
    <div style={{ overflowX: 'auto', marginBottom: 14 }}>
      <b>Recent games</b>
      <table>
        <thead><tr><th>Game</th><th>Room</th><th>Bet</th><th>Status</th><th>Won</th><th>Date</th></tr></thead>
        <tbody>
          {rows.map((g) => (
            <tr key={`${g.game}${g.room_code}`}><td>{g.game}</td><td>{g.room_code}</td><td>{Number(g.bet || 0)}</td><td>{g.status}</td><td>{g.is_winner ? '🏆' : ''}</td><td>{g.at ? new Date(g.at).toLocaleString() : ''}</td></tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Review({ id, onClose, onDone }) {
  const [d, setD] = useState(null);
  const [comment, setComment] = useState('');
  const [adjOn, setAdjOn] = useState(false);
  const [dir, setDir] = useState('CREDIT');
  const [amt, setAmt] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  useEffect(() => {
    api.supportOne(id).then((r) => {
      setD(r);
      if (r.payload && r.payload.amount) setAmt(String(r.payload.amount));
      setAdjOn(false);
    }).catch((e) => setErr(e.message));
  }, [id]);

  async function decide(decision) {
    if (decision === 'REJECT' && comment.trim().length < 3) return setErr('Reject ለማድረግ ምክንያቱን ይጻፉ።');
    if (decision === 'APPROVE' && d.kind === 'account' && !window.confirm('የቀድሞው አካውንት ቀሪ ሂሳብ ወደ ጠያቂው ይዛወር?')) return undefined;
    setBusy(true);
    setErr('');
    try {
      await api.supportReview(id, { decision, comment, adjust: adjOn && Number(amt) > 0 ? { direction: dir, amount: Number(amt) } : undefined });
      onDone();
    } catch (e) {
      setErr(e.message);
      setBusy(false);
    }
  }

  if (!d) return <div className="stat-card" style={{ marginTop: 16 }}>{err || 'Loading…'}</div>;
  const open = d.status === 'OPEN';
  return (
    <div className="stat-card" style={{ marginTop: 16, textAlign: 'left' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <h3 style={{ margin: 0 }}>#{d.id} — {KIND[d.kind] || d.kind}</h3>
        <button className="btn btn-outline" onClick={onClose}>Close</button>
      </div>
      <p style={{ color: 'var(--admin-muted)' }}>
        Player <b>{d.player.userId5d}</b> {d.player.username ? `(@${d.player.username})` : ''} · Balance <b>{d.player.balance.toFixed(2)} ETB</b> · {new Date(d.createdAt).toLocaleString()}
      </p>

      <Details payload={d.payload} />

      {d.kind === 'account' && (d.oldAccount ? (
        <div style={{ marginBottom: 14, overflowX: 'auto' }}>
          <b>Old account (from our database)</b>
          <p style={{ margin: '4px 0' }}>ID <b>{d.oldAccount.userId5d}</b> · @{d.oldAccount.username} · Balance <b>{d.oldAccount.balance.toFixed(2)} ETB</b> · Phone {d.oldAccount.phone || '—'} · {d.oldAccount.status}</p>
          <History rows={d.oldAccount.history} />
          <Games rows={d.oldAccount.games} />
        </div>
      ) : <p style={{ color: 'var(--admin-danger)' }}>No account has this old Player ID.</p>)}

      {d.matchingTransactions.length > 0 && (
        <div style={{ marginBottom: 12 }}>
          <b>Transactions with the same Transaction ID:</b>
          <table><tbody>
            {d.matchingTransactions.map((t) => (
              <tr key={t.id}><td>#{t.id}</td><td>user {t.user_id}</td><td>{Number(t.amount)} ETB</td><td><span className={`badge ${t.status.toLowerCase()}`}>{t.status}</span></td></tr>
            ))}
          </tbody></table>
        </div>
      )}

      <History rows={d.history} />
      <Games rows={d.games} />

      {open ? (
        <>
          <label style={{ display: 'block', margin: '8px 0 4px' }}>Message to the player (required for Reject)</label>
          <textarea className="text-input" style={{ width: '100%', minHeight: 60 }} value={comment} maxLength={400} onChange={(e) => setComment(e.target.value)} />
          {d.kind !== 'account' && d.player.id && <label style={{ display: 'flex', gap: 8, alignItems: 'center', margin: '12px 0' }}>
            <input type="checkbox" checked={adjOn} onChange={(e) => setAdjOn(e.target.checked)} /> Adjust the player's balance together with the decision
          </label>}
          {adjOn && (
            <div style={{ display: 'flex', gap: 8, marginBottom: 12 }}>
              <select className="text-input" value={dir} onChange={(e) => setDir(e.target.value)}>
                <option value="CREDIT">Add (+)</option>
                <option value="DEBIT">Subtract (−)</option>
              </select>
              <input className="text-input" inputMode="decimal" value={amt} onChange={(e) => setAmt(e.target.value.replace(/[^0-9.]/g, ''))} placeholder="Amount" />
            </div>
          )}
          {err && <p style={{ color: 'var(--admin-danger)' }}>{err}</p>}
          <div style={{ display: 'flex', gap: 8 }}>
            <button className="btn btn-approve" disabled={busy} onClick={() => decide('APPROVE')}>Approve</button>
            <button className="btn btn-reject" disabled={busy} onClick={() => decide('REJECT')}>Reject</button>
          </div>
        </>
      ) : (
        <p><span className={`badge ${d.status === 'APPROVED' ? 'approved' : 'rejected'}`}>{d.status}</span> {d.adminComment ? `— ${d.adminComment}` : ''}</p>
      )}
    </div>
  );
}

// Owner only: requests that players send from the Support sheet of the mini app.
export default function Support({ initialId }) {
  const [tab, setTab] = useState('OPEN');
  const [list, setList] = useState([]);
  const [sel, setSel] = useState(initialId || null);

  function load() {
    api.supportList(tab === 'DONE' ? 'DONE' : 'OPEN').then(setList).catch(() => setList([]));
  }
  useEffect(() => {
    load();
    const t = setInterval(load, 15000);
    return () => clearInterval(t);
  }, [tab]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div>
      <h1 className="page-title">Support</h1>
      <div style={{ display: 'flex', gap: 8, marginBottom: 12 }}>
        <button className={`btn ${tab === 'OPEN' ? 'btn-approve' : 'btn-outline'}`} onClick={() => { setTab('OPEN'); setSel(null); }}>New</button>
        <button className={`btn ${tab === 'DONE' ? 'btn-approve' : 'btn-outline'}`} onClick={() => { setTab('DONE'); setSel(null); }}>Answered</button>
      </div>
      <table>
        <thead><tr><th>#</th><th>Player</th><th>Request</th><th>Amount</th><th>Date</th><th /></tr></thead>
        <tbody>
          {list.length === 0 && <tr><td colSpan={6} style={{ color: 'var(--admin-muted)' }}>No requests.</td></tr>}
          {list.map((r) => (
            <tr key={r.id}>
              <td>{r.id}</td>
              <td>{r.user_id_5d}{r.username ? ` (@${r.username})` : ''}</td>
              <td>{KIND[r.kind] || r.kind}</td>
              <td>{r.payload && r.payload.amount ? `${r.payload.amount} ETB` : ''}</td>
              <td>{new Date(r.created_at).toLocaleString()}</td>
              <td><button className="btn btn-outline" onClick={() => setSel(r.id)}>{r.status === 'OPEN' ? 'አረጋግጥ' : 'View'}</button></td>
            </tr>
          ))}
        </tbody>
      </table>
      {sel && <Review key={sel} id={sel} onClose={() => setSel(null)} onDone={() => { setSel(null); load(); }} />}
    </div>
  );
}
