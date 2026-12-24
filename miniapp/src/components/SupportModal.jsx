import { useEffect, useState } from 'react';

// Backend base URL (the apply script replaces VITE_BACKEND_URL with the variable your app already uses).
const API = String(import.meta.env.VITE_BACKEND_URL || '')
  .replace(/\/+$/, '')
  .replace(/\/api$/, '');

// Set to false if you only want to open the sheet from your own button:
//   window.dispatchEvent(new Event('king-support-open'))
const SHOW_FLOATING_BUTTON = false;

// ---- the help tree ---------------------------------------------------------------------------------
// type 'menu' = a list of choices, 'answer' = a ready answer, 'form' = a request that goes to the admin.
const T = {
  root: { type: 'menu', title: 'እገዛ / Support', options: [
    ['reg', 'ከምዝገባ ጋር ለተያያዘ እገዛ'],
    ['tx', 'ከሂሳብ እንቅስቃሴ (Transaction) ጋር ለተያያዘ እገዛ'],
    ['game', 'በጨዋታዎች ወቅት የገጠመኝ ችግር'],
    ['bonus', 'ስለ ቦነስ እና ሽልማት'],
    ['account', 'የአካውንት ወይም የስልክ ቁጥር ለውጥ'],
    ['rules', 'ስለ ጨዋታ ህጎች እና አሸናፊነት'],
    ['other', 'ሌሎች / Other'],
  ] },

  reg: { type: 'menu', title: 'ከምዝገባ ጋር ለተያያዘ እገዛ', options: [
    ['reg_how', 'እንዴት እመዘገባለሁ?'],
    ['reg_username', '«ተመዝገብ» ስነካ ምንም አይመጣም / አይሠራም'],
    ['reg_noopen', 'ቦቱ ወይም አፑ አይከፈትም ("ግንኙነት አልተሳካም")'],
    ['reg_nofound', 'ቀድሞ ተመዝግቤያለሁ ግን አካውንቴ አይታይም'],
  ] },
  reg_how: { type: 'answer', title: 'እንዴት እመዘገባለሁ?', text: 'ቦቱን /start ብለው ከፍተው «ተመዝገብ» ን ይንኩ፣ ከዚያ ስልክ ቁጥርዎን (Share Contact) ይላኩ። ምዝገባው ሲጠናቀቅ 20 ብር Welcome Bonus ይደርስዎታል።' },
  reg_username: { type: 'answer', title: '«ተመዝገብ» ሲነኩ አይመጣም', text: 'የ Telegram መለያዎ ዩዘር ኔም (Username) ከሌለው «ተመዝገብ» ሲነኩ ላይመጣ ይችላል።\n\n1) Telegram ን ይክፈቱ → Settings (ቅንብሮች)\n2) «Username» ን ይንኩ እና ለመለያዎ ዩዘር ኔም ይስጡ (ለምሳሌ king_abebe)\n3) ወደ ቦቱ ተመልሰው /start ይበሉ እና «ተመዝገብ» ን እንደገና ይሞክሩ።\n\nአሁንም ካልሠራ «ሌሎች» ውስጥ ችግርዎን ይጻፉልን።' },
  reg_noopen: { type: 'answer', title: 'ቦቱ ወይም አፑ አይከፈትም', text: '1) ኢንተርኔትዎን ያረጋግጡ\n2) አፑን ዘግተው እንደገና ይክፈቱ\n3) ቦቱ ላይ /start ይበሉ\n4) Telegram ን ወደ አዲሱ ስሪት ያዘምኑ\n\nአሁንም ካልተፈታ «ሌሎች» ውስጥ ችግሩን ይጻፉልን።' },
  reg_nofound: { type: 'answer', title: 'አካውንቴ አይታይም', text: 'ከተመዘገቡበት Telegram መለያ ጋር መግባትዎን ያረጋግጡ። ሌላ መለያ ከሆነ «የአካውንት ወይም የስልክ ቁጥር ለውጥ» ውስጥ ይጠይቁ።' },

  tx: { type: 'menu', title: 'ከሂሳብ እንቅስቃሴ ጋር ለተያያዘ እገዛ', options: [
    ['tx_dep', 'እንዴት ዲፖዚት አደርጋለሁ?'],
    ['tx_wd', 'እንዴት ገንዘብ አወጣለሁ?'],
    ['dep_missing', 'ያስገባሁት ገንዘብ ወደ ሂሳቤ አልገባም'],
    ['wd_missing', 'ያወጣሁት ገንዘብ አልደረሰኝም'],
  ] },
  tx_dep: { type: 'answer', title: 'እንዴት ዲፖዚት አደርጋለሁ?', text: 'Deposit ገጹ ላይ Telebirr ወይም CBE ይምረጡ፣ የሂሳብ ቁጥሩን Copy ያድርጉ፣ ገንዘቡን (ዝቅተኛ 50 ብር) ይላኩ፣ ከዚያ የ Transaction ID ያስገቡ። ማረጋገጫው ጥቂት ደቂቃዎች ይወስዳል።' },
  tx_wd: { type: 'answer', title: 'እንዴት ገንዘብ አወጣለሁ?', text: 'Withdraw ገጹ ላይ መጠኑን (ዝቅተኛ 50 ብር) እና የሚቀበሉበትን አካውንት ያስገቡ። ከተረጋገጠ በኋላ ይላክልዎታል። ቦነስ ብቻ ከሆነ ማውጣት የሚቻለው ተጨማሪ ጨዋታዎችን ከተጫወቱ በኋላ ነው።' },
  dep_missing: { type: 'form', form: 'dep' },
  wd_missing: { type: 'form', form: 'wd' },

  game: { type: 'menu', title: 'በጨዋታ ወቅት የገጠመኝ ችግር', options: [
    ['game_bingo', 'Bingo'], ['game_ludo', 'Ludo'], ['game_dama', 'Dama'],
  ] },
  game_bingo: { type: 'menu', title: 'Bingo - ችግሩ ምንድነው?', options: [
    ['gb_net', 'ኢንተርኔት ተቋረጠ'],
    ['gb_cancel', 'ጨዋታው ተሰረዘ'],
    ['form_game_bingo', 'አሸንፌ ሽልማት አልደረሰኝም / የተሳሳተ ነው'],
    ['form_game_bingo', 'ሌላ ችግር'],
  ] },
  gb_net: { type: 'answer', title: 'ኢንተርኔት ተቋረጠ', text: 'ጨዋታው በሰርቨር ላይ ይቀጥላል። እንደገና ሲገቡ ወደ ክፍሉ ይመለሳሉ፣ የተጠሩ ቁጥሮችም አይጠፉም። Auto win አብርተው ከነበረ ማሸነፍዎ በራሱ ይታያል።', retry: 'form_game_bingo' },
  gb_cancel: { type: 'answer', title: 'ጨዋታው ተሰረዘ', text: 'ተጫዋች ባለመሟላቱ የተሰረዘ ጨዋታ የመግቢያ ክፍያ በራስ-ሰር ወደ ሂሳብዎ ይመለሳል። ሂሳብዎን Refresh ያድርጉ።', retry: 'form_game_bingo' },
  form_game_bingo: { type: 'form', form: 'game', game: 'bingo' },

  game_ludo: { type: 'menu', title: 'Ludo - ችግሩ ምንድነው?', options: [
    ['gl_net', 'ጨዋታው ተቋረጠ'],
    ['form_game_ludo', 'የሽልማት ወይም የክፍያ ችግር'],
    ['form_game_ludo', 'ሌላ ችግር'],
  ] },
  gl_net: { type: 'answer', title: 'ጨዋታው ተቋረጠ', text: 'ተቃዋሚ ከወጣ ወይም ጊዜ ካለፈ በጨዋታው ህግ መሠረት ውጤቱ በራሱ ይወሰናል። ውጤቱን በሂሳብ እንቅስቃሴዎ ውስጥ ይመልከቱ።', retry: 'form_game_ludo' },
  form_game_ludo: { type: 'form', form: 'game', game: 'ludo' },

  game_dama: { type: 'menu', title: 'Dama - ችግሩ ምንድነው?', options: [
    ['gd_net', 'ጨዋታው ተቋረጠ'],
    ['form_game_dama', 'የሽልማት ወይም የክፍያ ችግር'],
    ['form_game_dama', 'ሌላ ችግር'],
  ] },
  gd_net: { type: 'answer', title: 'ጨዋታው ተቋረጠ', text: 'ተቃዋሚ ከወጣ ወይም ጊዜ ካለፈ በጨዋታው ህግ መሠረት ውጤቱ በራሱ ይወሰናል። ውጤቱን በሂሳብ እንቅስቃሴዎ ውስጥ ይመልከቱ።', retry: 'form_game_dama' },
  form_game_dama: { type: 'form', form: 'game', game: 'dama' },

  bonus: { type: 'menu', title: 'ስለ ቦነስ እና ሽልማት', options: [
    ['b_welcome', 'Welcome Bonus ምንድነው?'],
    ['b_first', 'የመጀመሪያ ዲፖዚት ቦነስ'],
    ['b_ref', 'ጓደኛ ጋብዤ የማገኘው ሽልማት'],
    ['b_locked', 'ቦነሴን ለምን ማውጣት አልቻልኩም?'],
    ['b_vip', 'የ VIP ሽልማት'],
  ] },
  b_welcome: { type: 'answer', title: 'Welcome Bonus', text: 'ሲመዘገቡ 20 ብር ይሰጥዎታል። ለጨዋታ መጠቀም ይችላሉ፣ በጨዋታ ያሸነፉትን ደግሞ ማውጣት ይችላሉ። ቦነሱን ለማውጣት ተጨማሪ ጨዋታዎችን መጫወት ያስፈልጋል።' },
  b_first: { type: 'answer', title: 'የመጀመሪያ ዲፖዚት ቦነስ', text: 'የመጀመሪያ ዲፖዚትዎን (ከ50 ብር ጀምሮ) ሲያደርጉ 30 ብር ቦነስ ወደ ሂሳብዎ ይጨመራል። ቦነሱን ለማውጣት ጨዋታዎችን መጫወት ያስፈልጋል።' },
  b_ref: { type: 'answer', title: 'ጓደኛ ጋብዘው የሚያገኙት ሽልማት', text: 'በሊንክዎ የተመዘገበ ጓደኛዎ የመጀመሪያ ዲፖዚቱን ሲያደርግ 20 ብር ያገኛሉ። ሊንክዎን በ Profile ገጽ ላይ ያገኛሉ።' },
  b_locked: { type: 'answer', title: 'ቦነሴን ማውጣት አልቻልኩም', text: 'ቦነስ የሚለቀቀው ጨዋታዎችን ከተጫወቱ በኋላ ነው። ተጨማሪ ጨዋታዎችን ይጫወቱ። በጨዋታ ያሸነፉት ገንዘብ ግን ወዲያው ማውጣት ይችላሉ።' },
  b_vip: { type: 'answer', title: 'የ VIP ሽልማት', text: 'በ 50፣ 70 እና 100 ብር የ Bingo ጠረጴዛዎች ላይ፣ ሌላ ቁጥር ሳይጠራ በማሸነፊያ መስመርዎ ቁጥሮች ብቻ (4 ወይም 5 ጥሪ) ቢንጎ ካሉ ከሽልማትዎ ላይ 50% ተጨማሪ ይከፈልዎታል።' },

  account: { type: 'form', form: 'account' },

  rules: { type: 'menu', title: 'ስለ ጨዋታ ህጎች እና አሸናፊነት', options: [
    ['r_bingo', 'Bingo'], ['r_ludo', 'Ludo'], ['r_dama', 'Dama'],
  ] },
  r_bingo: { type: 'answer', title: 'Bingo', text: 'ካርድ ይመርጣሉ፣ ቁጥሮች ይጠራሉ። ረድፍ፣ ዓምድ፣ ዲያጎናል ወይም አራቱ ጥግ ሲሞላ «BINGO» ይበሉ (Auto win ካበሩ በራሱ ይላል)። በ 70 እና 100 ብር ጠረጴዛዎች የመሃል መስቀልም ይታያል። ሽልማቱ በጨዋታ ክፍሉ ላይ «Win» ላይ ይታያል።\n\n👑 VIP፦ በ 50፣ 70 እና 100 ብር ላይ ሌላ ቁጥር ሳይጠራ በማሸነፊያ መስመርዎ ቁጥሮች ብቻ ካሸነፉ 50% ተጨማሪ ይከፈልዎታል።' },
  r_ludo: { type: 'answer', title: 'Ludo', text: 'ከጓደኛ ወይም ከሌላ ተጫዋች ጋር በተራ ዳይስ እየወረወሩ ጠጠሮችዎን ወደ ቤትዎ ያደርሳሉ። መጀመሪያ ሁሉንም ጠጠሮች ያደረሰ ያሸንፋል። ዝርዝር ህጎች በጨዋታው ውስጥ ይታያሉ።' },
  r_dama: { type: 'answer', title: 'Dama', text: 'ከተቃዋሚዎ ጋር በተራ ጠጠሮችን እያንቀሳቀሱ የተቃዋሚን ጠጠሮች ይማርካሉ። ሁሉንም የተቃዋሚ ጠጠሮች የማረከ ወይም ማንቀሳቀስ እንዳይችል ያደረገ ያሸንፋል። ዝርዝር ህጎች በጨዋታው ውስጥ ይታያሉ።' },

  other: { type: 'form', form: 'other' },
};

const S = {
  fab: {
    position: 'fixed', right: 14, bottom: 90, zIndex: 9998, width: 46, height: 46,
    borderRadius: 23, border: 'none', background: '#f5b301', color: '#111',
    fontSize: 22, fontWeight: 700, boxShadow: '0 4px 14px rgba(0,0,0,.4)', cursor: 'pointer',
  },
  backdrop: {
    position: 'fixed', inset: 0, zIndex: 9999, background: 'rgba(0,0,0,.55)',
    display: 'flex', alignItems: 'flex-end', justifyContent: 'center',
  },
  sheet: {
    background: '#fff', color: '#111', width: '100%', maxWidth: 520, maxHeight: '88vh',
    borderTopLeftRadius: 20, borderTopRightRadius: 20, display: 'flex', flexDirection: 'column',
    fontFamily: 'inherit',
  },
  head: {
    display: 'flex', justifyContent: 'space-between', alignItems: 'center',
    padding: '16px 18px 10px', borderBottom: '1px solid #ececec',
  },
  title: { fontSize: 18, fontWeight: 700 },
  close: { background: 'none', border: 'none', fontSize: 22, color: '#555', cursor: 'pointer' },
  body: { overflowY: 'auto', padding: '4px 18px', flex: 1 },
  row: {
    display: 'flex', alignItems: 'center', gap: 14, padding: '14px 0',
    borderBottom: '1px solid #ececec', cursor: 'pointer', fontSize: 15, lineHeight: 1.35,
  },
  circle: {
    flex: '0 0 auto', width: 26, height: 26, borderRadius: '50%', boxSizing: 'border-box',
    border: '2px solid #d4d4d8', background: '#fff', display: 'flex',
    alignItems: 'center', justifyContent: 'center',
  },
  circleOn: { border: '2px solid #111', background: '#111' },
  dot: { width: 9, height: 9, borderRadius: '50%', background: '#fff' },
  area: {
    width: '100%', boxSizing: 'border-box', margin: '12px 0', padding: 12, minHeight: 90,
    borderRadius: 12, border: '1px solid #d4d4d8', fontSize: 15, fontFamily: 'inherit', resize: 'vertical',
  },
  foot: { padding: '12px 18px 18px', borderTop: '1px solid #ececec' },
  submit: {
    width: '100%', padding: '14px 0', borderRadius: 12, border: 'none', fontSize: 16,
    fontWeight: 700, background: '#111', color: '#fff', cursor: 'pointer',
  },
  submitOff: { background: '#c9c9cf', cursor: 'not-allowed' },
  msg: { fontSize: 14, margin: '0 0 10px', textAlign: 'center' },
  q: { fontSize: 15, fontWeight: 700, margin: '16px 0 4px' },
  hint: { fontSize: 13, color: '#777', margin: '6px 0' },
  lab: { display: 'block', fontSize: 13, color: '#444', margin: '12px 0 4px' },
  input: { width: '100%', boxSizing: 'border-box', padding: 12, borderRadius: 12, border: '1px solid #d4d4d8', fontSize: 16, fontFamily: 'inherit' },
};

const initData = () => (window.Telegram && window.Telegram.WebApp && window.Telegram.WebApp.initData) || '';

async function post(path, body) {
  const res = await fetch(`${API}/api/support${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ initData: initData(), ...body }),
  });
  let data = {};
  try { data = await res.json(); } catch (e) { /* ignore */ }
  return { status: res.status, ok: res.ok && data.ok, data };
}

const ERR = {
  too_fast: (d) => `እባክዎ ${d.retryAfter || 20} ሰከንድ ቆይተው ደግመው ይሞክሩ።`,
  duplicate_reference: () => 'ይህ Transaction ID ቀድሞ ተልኳል።',
  bad_reference: () => 'Transaction ID ትክክል አይመስልም (ፊደልና ቁጥር ብቻ፣ ቢያንስ 6)።',
  bad_account: () => 'የስልክ ወይም የአካውንት ቁጥር ትክክል አይመስልም (ቁጥር ብቻ)።',
  bad_amount: () => 'መጠኑን ያስገቡ።',
  message_required: () => 'እባክዎ መረጃውን ይሙሉ።',
  not_registered: () => 'መጀመሪያ ይመዝገቡ።',
};
function errText(res) {
  if (res.status === 401) return 'እባክዎ Mini App ን በ Telegram ውስጥ ከፍተው ይሞክሩ።';
  if (res.status === 503) return 'የእገዛ አገልግሎቱ ገና አልተዘጋጀም። ቆይተው ይሞክሩ።';
  const f = ERR[res.data && res.data.error];
  return f ? f(res.data) : 'መላክ አልተሳካም። እባክዎ ደግመው ይሞክሩ።';
}

const fmtDate = (v) => {
  try { return new Date(v).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }); } catch (e) { return ''; }
};

function Radio({ on, children, onClick }) {
  return (
    <div style={S.row} onClick={onClick} role="radio" aria-checked={on}>
      <span style={{ ...S.circle, ...(on ? S.circleOn : null) }}>{on && <span style={S.dot} />}</span>
      <span>{children}</span>
    </div>
  );
}

// One request form: deposit / withdrawal / game / account / other.
function RequestForm({ form, game, onDone }) {
  const isDep = form === 'dep';
  const isWd = form === 'wd';
  const needsHistory = isDep || isWd || form === 'game';
  const histKind = isDep ? 'dep' : isWd ? 'wd' : game;

  const [items, setItems] = useState(null); // null = loading
  const [pick, setPick] = useState(''); // chosen history id, or 'none'
  const [method, setMethod] = useState('');
  const [amount, setAmount] = useState('');
  const [account, setAccount] = useState('');
  const [reference, setReference] = useState('');
  const [note, setNote] = useState('');
  const [change, setChange] = useState('phone');
  const [newValue, setNewValue] = useState('');
  const [verify, setVerify] = useState('');
  const [state, setState] = useState('idle');
  const [err, setErr] = useState('');

  useEffect(() => {
    if (!needsHistory) return;
    let alive = true;
    post('/history', { kind: histKind })
      .then((r) => alive && setItems(r.ok ? r.data.items || [] : []))
      .catch(() => alive && setItems([]));
    return () => { alive = false; };
  }, [needsHistory, histKind]);

  function choose(it) {
    setPick(it ? it.id : 'none');
    if (it && it.amount && (isDep || isWd)) setAmount(String(it.amount));
  }

  let ready = false;
  if (isDep) ready = !!pick && !!method && Number(amount) > 0 && /^[0-9]{6,20}$/.test(account) && /^[A-Za-z0-9]{6,40}$/.test(reference);
  else if (isWd) ready = !!pick && !!method && Number(amount) > 0 && /^[0-9]{6,20}$/.test(account);
  else if (form === 'game') ready = (pick !== '' || (items && items.length === 0)) && note.trim().length >= 3;
  else if (form === 'account') ready = newValue.trim().length >= 3;
  else ready = note.trim().length >= 3;

  async function submit() {
    if (!ready || state === 'sending') return;
    setState('sending');
    setErr('');
    const picked = (items || []).find((x) => x.id === pick);
    let body;
    if (isDep) body = { kind: 'dep_missing', txId: picked ? picked.id : '', amount: Number(amount), method, account, reference };
    else if (isWd) body = { kind: 'wd_missing', txId: picked ? picked.id : '', amount: Number(amount), method, account };
    else if (form === 'game') body = { kind: 'game', game, room: picked ? picked.code : '', problem: '', note };
    else if (form === 'account') body = { kind: 'account', change, newValue, verify, note };
    else body = { kind: 'other', note };
    try {
      const r = await post('', body);
      if (r.ok) { setState('done'); return; }
      setState('error');
      setErr(errText(r));
    } catch (e) {
      setState('error');
      setErr('ግንኙነት አልተሳካም። ኢንተርኔትዎን ያረጋግጡ።');
    }
  }

  if (state === 'done') {
    return (
      <div style={{ padding: '40px 18px', textAlign: 'center' }}>
        <div style={{ fontSize: 44 }}>✅</div>
        <p style={{ fontSize: 17, fontWeight: 700 }}>ጥያቄዎ ተልኳል</p>
        <p style={{ fontSize: 14, color: '#555' }}>
          {isDep || isWd
            ? 'ጥያቄዎ ከተረጋገጠ በኋላ ይመለስልዎታል። እስከዚያ ድረስ በትዕግስት ይጠብቁ።'
            : 'ጥያቄዎን ደርሶናል፣ ውጤቱን በ Telegram እናሳውቅዎታለን።'}
        </p>
        <button type="button" style={{ ...S.submit, marginTop: 18 }} onClick={onDone}>ዝጋ</button>
      </div>
    );
  }

  const histTitle = isDep ? 'ከሚከተሉት የትኛው ነው ወደ ሂሳብዎ ያልገባው?' : isWd ? 'ከሚከተሉት የትኛው ነው ያልደረስዎት?' : 'ችግሩ የገጠመዎት የትኛው ጨዋታ ነው?';
  const CBE = method === 'CBE';

  return (
    <>
      <div style={S.body}>
        {needsHistory && (
          <>
            <p style={S.q}>{histTitle}</p>
            {items === null && <p style={S.hint}>በመጫን ላይ...</p>}
            {items && items.map((it) => (
              <Radio key={it.id} on={pick === it.id} onClick={() => choose(it)}>
                {form === 'game' ? `${game.toUpperCase()} ${it.code ? '#' + it.code : ''} — ` : ''}
                <b>{it.amount} ETB</b> — {fmtDate(it.at)}
              </Radio>
            ))}
            {items && (isDep || isWd) && (
              <Radio on={pick === 'none'} onClick={() => choose(null)}>ከላይ የለም / ሌላ መጠን</Radio>
            )}
            {items && form === 'game' && items.length > 0 && (
              <Radio on={pick === 'none'} onClick={() => choose(null)}>ሌላ / ከላይ የለም</Radio>
            )}
            {items && items.length === 0 && form === 'game' && <p style={S.hint}>ምንም የጨዋታ ታሪክ አልተገኘም። ችግሩን ከታች ይጻፉ።</p>}
          </>
        )}

        {(isDep || isWd) && pick && (
          <>
            <p style={S.q}>{isDep ? 'በየትኛው የመክፈያ መንገድ ከፈሉ?' : 'በየትኛው ለመቀበል ጠይቀው ነበር?'}</p>
            <Radio on={method === 'TELEBIRR'} onClick={() => setMethod('TELEBIRR')}>Telebirr</Radio>
            <Radio on={method === 'CBE'} onClick={() => setMethod('CBE')}>CBE (ንግድ ባንክ)</Radio>
          </>
        )}

        {(isDep || isWd) && pick && method && (
          <>
            <p style={S.q}>{isDep ? 'ያስገቡበትን መረጃ እንደገና ያስገቡ' : 'የተቀበሉበትን መረጃ ያስገቡ'}</p>
            <label style={S.lab}>መጠን (ETB)</label>
            <input style={S.input} inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^0-9.]/g, ''))} placeholder="ለምሳሌ 50" />
            <label style={S.lab}>
              {isDep ? (CBE ? 'የላኩበት የንግድ ባንክ አካውንት ቁጥር' : 'የላኩበት የ Telebirr ስልክ ቁጥር') : (CBE ? 'የተቀበሉበት የንግድ ባንክ አካውንት ቁጥር' : 'የተቀበሉበት የ Telebirr ስልክ ቁጥር')}
            </label>
            <input style={S.input} inputMode="numeric" value={account} onChange={(e) => setAccount(e.target.value.replace(/[^0-9]/g, ''))} placeholder={CBE ? '1000xxxxxxxxx' : '09xxxxxxxx'} />
            {isDep && (
              <>
                <label style={S.lab}>Transaction ID (በጽሁፍ — ስክሪንሻት አይደለም)</label>
                <input style={S.input} value={reference} onChange={(e) => setReference(e.target.value.replace(/[^A-Za-z0-9]/g, ''))} placeholder={CBE ? 'ለምሳሌ FT24xxxxxxxx' : 'ለምሳሌ CLA1B2C3D4'} />
              </>
            )}
          </>
        )}

        {form === 'game' && (
          <>
            <p style={S.q}>ችግሩን ይግለጹ</p>
            <textarea style={S.area} value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} placeholder="ምን እንደተፈጠረ ይጻፉ..." />
          </>
        )}

        {form === 'account' && (
          <>
            <p style={S.q}>ምን መቀየር ይፈልጋሉ?</p>
            <Radio on={change === 'phone'} onClick={() => setChange('phone')}>የስልክ ቁጥር</Radio>
            <Radio on={change === 'telegram'} onClick={() => setChange('telegram')}>ወደ አዲስ Telegram መለያ</Radio>
            <label style={S.lab}>{change === 'phone' ? 'አዲሱ ስልክ ቁጥር' : 'አዲሱ Telegram መለያ (Username)'}</label>
            <input style={S.input} value={newValue} onChange={(e) => setNewValue(e.target.value)} maxLength={60} />
            <label style={S.lab}>ማረጋገጫ: ያደረጉት የመጨረሻ ዲፖዚት መጠን ወይም Transaction ID</label>
            <input style={S.input} value={verify} onChange={(e) => setVerify(e.target.value)} maxLength={80} />
            <label style={S.lab}>ተጨማሪ መረጃ (አማራጭ)</label>
            <textarea style={{ ...S.area, minHeight: 60 }} value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} />
          </>
        )}

        {form === 'other' && (
          <>
            <p style={S.q}>ጥያቄዎን ወይም ችግርዎን ይጻፉ</p>
            <textarea style={S.area} value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} placeholder="እዚህ ይጻፉ..." />
          </>
        )}
      </div>
      <div style={S.foot}>
        {state === 'error' && <p style={{ ...S.msg, color: '#c62828' }}>{err}</p>}
        <button type="button" style={{ ...S.submit, ...(ready && state !== 'sending' ? null : S.submitOff) }} disabled={!ready || state === 'sending'} onClick={submit}>
          {state === 'sending' ? 'በመላክ ላይ...' : 'ያመልክቱ / Submit'}
        </button>
      </div>
    </>
  );
}

export default function SupportModal() {
  const [open, setOpen] = useState(false);
  const [stack, setStack] = useState(['root']);

  useEffect(() => {
    const onOpen = () => {
      setStack(['root']);
      setOpen(true);
    };
    window.addEventListener('king-support-open', onOpen);
    return () => window.removeEventListener('king-support-open', onOpen);
  }, []);

  const id = stack[stack.length - 1];
  const node = T[id] || T.root;
  const go = (next) => setStack((st) => [...st, next]);
  const back = () => setStack((st) => (st.length > 1 ? st.slice(0, -1) : st));
  const title = node.type === 'form' ? (node.form === 'dep' ? 'ያስገባሁት ገንዘብ አልገባም' : node.form === 'wd' ? 'ያወጣሁት ገንዘብ አልደረሰኝም' : node.form === 'account' ? 'የአካውንት ወይም የስልክ ቁጥር ለውጥ' : node.form === 'game' ? 'ችግሩን ያስገቡ' : 'ሌሎች / Other') : node.title;

  return (
    <>
      {SHOW_FLOATING_BUTTON && !open && (
        <button type="button" style={S.fab} aria-label="Support" onClick={() => window.dispatchEvent(new Event('king-support-open'))}>?</button>
      )}
      {open && (
        <div style={S.backdrop} onClick={() => setOpen(false)}>
          <div style={S.sheet} onClick={(e) => e.stopPropagation()}>
            <div style={S.head}>
              {stack.length > 1 ? (
                <button type="button" style={S.close} onClick={back} aria-label="Back">←</button>
              ) : <span style={{ width: 22 }} />}
              <span style={{ ...S.title, flex: 1, margin: '0 10px' }}>{title}</span>
              <button type="button" style={S.close} onClick={() => setOpen(false)} aria-label="Close">✕</button>
            </div>

            {node.type === 'menu' && (
              <div style={S.body} role="radiogroup">
                {node.options.map(([next, text], i) => (
                  <div key={next + i} style={S.row} onClick={() => go(next)}>
                    <span style={{ ...S.circle }} />
                    <span>{id === 'root' ? `${i + 1}. ` : ''}{text}</span>
                  </div>
                ))}
              </div>
            )}

            {node.type === 'answer' && (
              <>
                <div style={S.body}>
                  <p style={{ fontSize: 15, lineHeight: 1.6, whiteSpace: 'pre-line' }}>{node.text}</p>
                </div>
                <div style={S.foot}>
                  {node.retry && (
                    <button type="button" style={{ ...S.submit, marginBottom: 8 }} onClick={() => go(node.retry)}>
                      ችግሬ አልተፈታም — ጥያቄ ላክ
                    </button>
                  )}
                  <button type="button" style={{ ...S.submit, background: '#e5e5ea', color: '#111' }} onClick={() => setOpen(false)}>ዝጋ</button>
                </div>
              </>
            )}

            {node.type === 'form' && <RequestForm key={id} form={node.form} game={node.game} onDone={() => setOpen(false)} />}
          </div>
        </div>
      )}
    </>
  );
}
