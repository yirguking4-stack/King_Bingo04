import { useEffect, useState } from 'react';
import { REGISTER, BONUS, RULES, HOWTO } from './helpContent';
import './help.css';

const API = String(import.meta.env.VITE_BACKEND_URL || '').replace(/\/+$/, '').replace(/\/api$/, '');
const initData = () => window.Telegram?.WebApp?.initData || '';

async function post(path, body) {
  const res = await fetch(`${API}/api/support${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ initData: initData(), ...body }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'መላክ አልተሳካም። እንደገና ይሞክሩ።');
  return data;
}

const MENU = [
  ['register', 'እንዴት ነው የምመዘገበው?'],
  ['money', 'የሂሳብ እንቅስቃሴዎች (Deposit / Withdraw)'],
  ['game', 'በጨዋታ ጊዜ ያጋጠሙኝ ችግሮች'],
  ['account', 'የአካውንት ለውጥ'],
  ['bonus', 'ቦነስ እና ሽልማቶች'],
  ['rules', 'የጨዋታ ህጎች'],
];

const Texts = ({ blocks }) => blocks.map(([title, lines]) => (
  <div key={title} className="hc-card">
    <b>{title}</b>
    <ul>{lines.map((l) => <li key={l}>{l}</li>)}</ul>
  </div>
));

const Choice = ({ options, value, onChange }) => (
  <div className="hc-choice">
    {options.map(([v, label]) => <button type="button" key={v} className={value === v ? 'on' : ''} onClick={() => onChange(v)}>{label}</button>)}
  </div>
);

function Field({ label, value, onChange, area, ...rest }) {
  const Tag = area ? 'textarea' : 'input';
  return (
    <label className="hc-field">
      <span>{label}</span>
      <Tag value={value || ''} onChange={(e) => onChange(e.target.value)} {...rest} />
    </label>
  );
}

const METHODS = [['CBE', 'CBE'], ['Telebirr', 'Telebirr']];
const accountHint = (m) => (m === 'CBE' ? '1000…' : m === 'Telebirr' ? '09…' : 'CBE: 1000… | Telebirr: 09…');

export default function HelpCenter() {
  const [page, setPage] = useState('menu');
  const [sub, setSub] = useState('');
  const [ctx, setCtx] = useState(null); // { registered, deposits, withdrawals }
  const [f, setF] = useState({});
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const set = (k) => (v) => setF((x) => ({ ...x, [k]: v }));

  const loadContext = () => post('/context', {}).then(setCtx).catch((e) => setCtx({ error: e.message }));
  useEffect(() => { loadContext(); }, []);

  const go = (p, s = '') => {
    setPage(p);
    setSub(s);
    setF({});
    setErr('');
  };

  async function submit(kind) {
    setBusy(true);
    setErr('');
    try {
      await post('', { kind, fields: f });
      go('done');
    } catch (e) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  }

  const Send = ({ kind }) => (
    <>
      {err && <p className="hc-err">{err}</p>}
      <button type="button" className="hc-send" disabled={busy} onClick={() => submit(kind)}>{busy ? 'በመላክ ላይ…' : 'ላክ (Submit)'}</button>
    </>
  );

  // forms that need an account
  const gate = () => {
    if (!ctx) return <p className="hc-note">በመጫን ላይ…</p>;
    if (ctx.error) return <p className="hc-err">{ctx.error} <button type="button" onClick={loadContext}>እንደገና</button></p>;
    if (!ctx.registered) return <p className="hc-note">ይህን ጥያቄ ለመላክ መጀመሪያ ይመዝገቡ።</p>;
    return null;
  };

  function moneyForm() {
    if (!sub) {
      return [
        ['howdep', 'እንዴት ዲፖዚት ማድረግ እችላለሁ? (How to Deposit)'],
        ['howwd', 'እንዴት ዊዝድሮ ማድረግ እችላለሁ? (How to Withdraw)'],
        ['dep', 'ዲፖዚት እገዛ፦ ያስገባሁት አልገባም'],
        ['wd', 'ዊዝድሮ እገዛ፦ ያወጣሁት አልደረሰኝም'],
      ].map(([k, label]) => <button type="button" key={k} className="hc-item" onClick={() => go('money', k)}>{label}<span>›</span></button>);
    }
    if (HOWTO[sub]) return <Texts blocks={HOWTO[sub]} />; // readable before registering too
    const blocked = gate();
    if (blocked) return blocked;
    const dep = sub === 'dep';
    const list = (dep ? ctx.deposits : ctx.withdrawals) || [];
    const word = dep ? 'ዲፖዚት' : 'ዊዝድሮ';
    return (
      <>
        <div className="hc-card">
          <b>ያልደረሰው {word} የትኛው ነው?</b>
          {list.map((t) => (
            <button type="button" key={t.id} className={`hc-tx${f.txId === t.id ? ' on' : ''}`} onClick={() => set('txId')(t.id)}>
              {t.amount} ETB · {new Date(t.createdAt).toLocaleString()} · {t.status}
            </button>
          ))}
          <button type="button" className={`hc-tx${f.txId === 'none' ? ' on' : ''}`} onClick={() => set('txId')('none')}>ከዝርዝሩ ውስጥ የለም</button>
        </div>
        {f.txId === 'none' && <Field label="መጠን (ብር)" value={f.amount} onChange={set('amount')} inputMode="decimal" />}
        <span className="hc-label">የክፍያ ዘዴ</span>
        <Choice options={METHODS} value={f.method} onChange={set('method')} />
        {!dep && <Field label="ሙሉ ስምዎን ድጋሚ ያስገቡ" value={f.fullName} onChange={set('fullName')} />}
        <Field label="አካውንትዎን ድጋሚ ያስገቡ" value={f.account} onChange={set('account')} placeholder={accountHint(f.method)} inputMode="numeric" />
        {dep && <Field label="የትራንዛክሽን ID (ኮፒ አድርገው ያስገቡ)" value={f.reference} onChange={set('reference')} />}
        <Send kind={dep ? 'dep_missing' : 'wd_missing'} />
      </>
    );
  }

  function body() {
    if (page === 'menu') {
      return MENU.map(([k, label], i) => <button type="button" key={k} className="hc-item" onClick={() => go(k)}>{i + 1}. {label}<span>›</span></button>);
    }
    if (page === 'done') {
      return (
        <div className="hc-done">
          <div>✅</div>
          <b>ጥያቄዎ በሂደት ላይ ነው።</b>
          <p>ተረጋግጦ ምላሽ ይሰጥዎታል።</p>
          <button type="button" className="hc-send" onClick={() => go('menu')}>እሺ</button>
        </div>
      );
    }
    if (page === 'register') return <Texts blocks={REGISTER} />;
    if (page === 'money') return moneyForm();
    if (page === 'game') {
      return gate() || (
        <>
          <Choice options={[['Bingo', 'ቢንጎ'], ['Dama', 'ዳማ'], ['Ludo', 'ሉዶ'], ['Other', 'ሌላ']]} value={f.game} onChange={set('game')} />
          <Field area label="ያጋጠመዎትን ችግር በጽሁፍ ይግለጹ" value={f.problem} onChange={set('problem')} maxLength={700} />
          <Send kind="game" />
        </>
      );
    }
    if (page === 'bonus') {
      return (
        <>
          <Texts blocks={BONUS} />
          <b className="hc-label">ቦነሴ አልደረሰኝም / ያሸነፍኩት ዋሌቴ ላይ አልገባም</b>
          {gate() || (
            <>
              <Field area label="ችግሩን በጽሁፍ ይግለጹ" value={f.problem} onChange={set('problem')} maxLength={700} />
              <Send kind="bonus" />
            </>
          )}
        </>
      );
    }
    if (page === 'account') {
      return (
        <>
          <p className="hc-note">ወደ አዲስ Telegram ከቀየሩ ጥያቄውን <b>ከአዲሱ Telegram</b> ይላኩ (አዲሱ username ሊኖረው ይገባል)። የቀድሞ አካውንትዎን መረጃ ያስገቡ።</p>
          <Field label="1. የቀድሞ Player ID" value={f.oldPlayerId} onChange={set('oldPlayerId')} inputMode="numeric" maxLength={5} />
          <Field label="2. የቀድሞ Username" value={f.oldUsername} onChange={set('oldUsername')} />
          <Field label="3. ቀሪ ሂሳብ (ብር)" value={f.oldBalance} onChange={set('oldBalance')} inputMode="decimal" />
          <span className="hc-label">4. የቅርብ ጊዜ ትራንዛክሽንዎ</span>
          <Choice options={[['DEPOSIT', 'ዲፖዚት'], ['WITHDRAW', 'ዊዝድሮ']]} value={f.txType} onChange={set('txType')} />
          <Field label="መጠን (ብር)" value={f.amount} onChange={set('amount')} inputMode="decimal" />
          <Choice options={METHODS} value={f.method} onChange={set('method')} />
          <Field label="የትራንዛክሽን ID ወይም የተጠቀሙበት አካውንት" value={f.account} onChange={set('account')} placeholder={accountHint(f.method)} />
          <Send kind="account" />
        </>
      );
    }
    if (!sub) return <Choice options={[['Bingo', 'ቢንጎ'], ['Dama', 'ዳማ'], ['Ludo', 'ሉዶ']]} value={sub} onChange={(s) => go('rules', s)} />;
    return <Texts blocks={RULES[sub]} />;
  }

  const title = page === 'menu' ? '🆘 እርዳታ / Support' : (MENU.find((m) => m[0] === page) || [])[1];
  return (
    <div className="hc">
      <h2>{title}</h2>
      {/* body() and Send are called, not mounted as components, so typing never loses focus */}
      {body()}
      {page !== 'menu' && page !== 'done' && <button type="button" className="hc-back" onClick={() => go(sub ? page : 'menu')}>← ተመለስ (Back)</button>}
    </div>
  );
}
