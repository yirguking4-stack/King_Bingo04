import GameIcon from '../components/GameIcon';
import { useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../services/api';
import { useGameSocket } from '../services/ws';
import { hapticImpact, hapticSuccess, hapticError, closeApp } from '../services/telegram';
import { speakCall, speakBingo, isVoiceOn, setVoiceOn, primeVoice, isVoiceReady, speakTest } from '../services/voice';
import WinnerScreen from '../components/WinnerScreen';
import BingoCard from '../components/BingoCard';
import PatternGuide from '../components/PatternGuide';

function letterOf(n) {
  if (n <= 15) return 'B';
  if (n <= 30) return 'I';
  if (n <= 45) return 'N';
  if (n <= 60) return 'G';
  return 'O';
}

const AUTO_KEY = 'kb_autowin';

// does the marked set complete a winning pattern? (same rules as the server: row, column, diagonal, 4 corners; short cross on 70 / 100 ETB)
function hasWin(card, markedList, cross) {
  if (!card) return false;
  const cols = ['B', 'I', 'N', 'G', 'O'];
  const grid = [0, 1, 2, 3, 4].map((r) => cols.map((c) => card[c][r]));
  const m = new Set(markedList);
  m.add(0);
  const ok = (v) => m.has(v);
  for (let i = 0; i < 5; i++) {
    if (grid[i].every(ok)) return true;
    if (grid.every((row) => ok(row[i]))) return true;
  }
  if ([0, 1, 2, 3, 4].every((i) => ok(grid[i][i]))) return true;
  if ([0, 1, 2, 3, 4].every((i) => ok(grid[i][4 - i]))) return true;
  if ([grid[0][0], grid[0][4], grid[4][0], grid[4][4]].every(ok)) return true;
  if (cross && [grid[1][2], grid[2][1], grid[2][3], grid[3][2]].every(ok)) return true;
  return false;
}


const u = (n) => `calc(var(--u) * ${n})`;
// every size below is the design screenshot measured in px / 3, scaled by --u, so the whole screen is the
// same picture on every phone and always fits ONE screen (no scrolling).
const CSS = `
  .gr-root { --u: min(calc(100vw / 420), calc(100dvh / 735)); position: fixed; inset: 0; background: #070a2c; color: #fff; overflow: hidden; display: flex; justify-content: center; z-index: 5; }
  .gr-stage, .gr-stage * { box-sizing: border-box; }
  .gr-stage { width: ${u(420)}; max-width: 100vw; height: 100dvh; padding: ${u(4)} ${u(4)} ${u(6)}; display: flex; flex-direction: column; justify-content: space-between; gap: ${u(5)}; font-family: var(--font-body); }
  .gr-panel { background: #11174a; border: ${u(1.5)} solid #4a52a8; border-radius: ${u(15)}; }
  .gr-top { flex: 0 0 ${u(47)}; display: flex; align-items: center; justify-content: space-between; padding: 0 ${u(16)}; }
  .gr-title { font-weight: 800; font-size: ${u(26)}; display: flex; align-items: center; gap: ${u(8)}; white-space: nowrap; }
  .gr-crown { font-size: ${u(26)}; }
  .gr-credit { display: flex; align-items: center; gap: ${u(8)}; font-weight: 800; font-size: ${u(17)}; white-space: nowrap; }
  .gr-credit img { width: ${u(26)} !important; height: ${u(26)} !important; }
  .gr-inforow { flex: 0 0 ${u(64)}; display: flex; gap: ${u(6)}; }
  .gr-info { flex: 1; min-width: 0; display: grid; grid-template-columns: 1.15fr 1fr; align-content: center; gap: ${u(10)} ${u(4)}; padding: 0 ${u(12)}; font-weight: 700; font-size: ${u(14)}; }
  .gr-info span { white-space: nowrap; }
  .gr-tools { flex: 0 0 ${u(112)}; display: flex; flex-direction: column; gap: ${u(6)}; }
  .gr-tool { flex: 1; color: #fff; font-weight: 800; font-size: ${u(16)}; padding: 0; }
  .gr-tool .spin { display: inline-block; animation: grspin .8s linear infinite; }
  @keyframes grspin { to { transform: rotate(360deg); } }
  .gr-hint { flex: 0 0 auto; background: #11174a; border: 1px solid #4a52a8; border-radius: ${u(10)}; padding: ${u(4)} ${u(8)}; font-size: ${u(12)}; text-align: center; color: #fff; }
  .gr-tapvoice { border-color: #22d3ee; color: #22d3ee; }
  .gr-called { flex: 0 0 ${u(72)}; padding: ${u(3)} ${u(8)} ${u(8)}; display: flex; flex-direction: column; }
  .gr-called-title { text-align: center; font-weight: 800; font-size: ${u(15.5)}; line-height: 1.3; }
  .gr-called-grid { flex: 1; display: grid; grid-template-columns: repeat(10, 1fr); gap: ${u(4)}; }
  .gr-called-cell { background: #11174a; border: ${u(1.5)} solid #4a52a8; border-radius: ${u(9)}; display: flex; flex-direction: column; align-items: center; justify-content: center; line-height: 1.05; min-width: 0; }
  .gr-called-cell small { font-size: ${u(11)}; font-weight: 700; }
  .gr-called-cell b { font-size: ${u(17)}; font-weight: 800; }
  .gr-mid { flex: 0 0 ${u(120)}; display: flex; gap: ${u(7)}; }
  .gr-current { flex: 0 0 ${u(140)}; border: ${u(2)} solid #22d3ee; border-radius: ${u(14)}; overflow: hidden; background: #062a45; display: flex; flex-direction: column; }
  .gr-current-label { background: #c8102e; text-align: center; font-weight: 800; font-size: ${u(17)}; line-height: ${u(28)}; flex: 0 0 ${u(28)}; }
  .gr-current-body { flex: 1; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: ${u(3)}; }
  .gr-ball { width: ${u(66)}; height: ${u(66)}; border-radius: 50%; background: #fff; border: ${u(5)} solid #22d3ee; color: #08103d; display: flex; flex-direction: column; align-items: center; justify-content: center; line-height: .95; animation: gr-pop .45s ease-out; }
  .gr-ball small { font-size: ${u(16)}; font-weight: 800; }
  .gr-ball b { font-size: ${u(27)}; font-weight: 800; }
  @keyframes gr-pop { 0% { transform: scale(.7); } 60% { transform: scale(1.08); } 100% { transform: scale(1); } }
  .gr-count { font-weight: 800; font-size: ${u(14)}; }
  .gr-cardbox { flex: 0 0 ${u(301)}; background: #24105c; border: ${u(1.5)} solid #4a52a8; border-radius: ${u(15)}; padding: ${u(4)} ${u(7)} ${u(7)}; display: flex; flex-direction: column; position: relative; }
  .gr-cardlabel { flex: 0 0 ${u(30)}; text-align: center; font-weight: 800; font-size: ${u(18)}; line-height: ${u(30)}; }
  .gr-bottom { flex: 1; min-height: 0; display: flex; gap: ${u(7)}; }
  .gr-cardcol { flex: 0 0 ${u(281)}; min-width: 0; display: flex; }
  .gr-cardcol .bingo-card { flex: 1; display: flex; flex-direction: column; background: #11174a; border: ${u(1.5)} solid #4a52a8; border-radius: ${u(12)}; padding: ${u(5)} ${u(6)}; }
  .gr-cardcol .bingo-card-header { gap: ${u(5)}; flex: 0 0 ${u(34)}; }
  .gr-cardcol .bingo-col-label { color: #ffd21f; font-family: Georgia, 'Times New Roman', serif; font-size: ${u(25)}; font-weight: 800; padding: 0; display: flex; align-items: center; justify-content: center; }
  .gr-cardcol .bingo-card-grid { flex: 1; display: flex; flex-direction: column; gap: ${u(5)}; min-height: 0; }
  .gr-cardcol .bingo-card-row { flex: 1; margin: 0; gap: ${u(5)}; min-height: 0; }
  .gr-cardcol .bingo-cell { aspect-ratio: auto; height: 100%; width: 100%; background: #11174a; border: ${u(1.5)} solid #4a52a8; color: #fff; font-size: ${u(19)}; font-weight: 800; border-radius: ${u(10)}; opacity: 1; padding: 0; }
  .gr-cardcol .bingo-cell.marked { background: #ffbf12; color: #08103d; border-color: #ffbf12; }
  .gr-chat { flex: 1; min-width: 0; display: flex; flex-direction: column; background: #11174a; border: ${u(1.5)} solid #4a52a8; border-radius: ${u(12)}; overflow: hidden; padding: ${u(5)}; }
  .gr-chat-list { flex: 1; min-height: 0; overflow-y: auto; font-size: ${u(10.5)}; line-height: 1.3; padding: ${u(2)}; }
  .gr-chat-msg { margin-bottom: ${u(5)}; word-break: break-word; }
  .gr-chat-msg b { color: #9fb4c8; }
  .gr-chat-msg b.me { color: #ffd21f; }
  .gr-chat-err { color: #ff8a8a; font-size: ${u(10)}; padding: 0 ${u(2)} ${u(3)}; }
  .gr-chat-input { display: flex; gap: ${u(3)}; max-height: 0; opacity: 0; overflow: hidden; transition: max-height .15s, opacity .15s; }
  .gr-chat-input.open { max-height: ${u(40)}; opacity: 1; padding-bottom: ${u(4)}; }
  .gr-chat-input input { flex: 1; min-width: 0; background: #070a2c; border: 1px solid #4a52a8; border-radius: ${u(7)}; color: #fff; padding: ${u(4)}; font-size: 16px; }
  .gr-chat-input button { background: #ffbf12; border: none; border-radius: ${u(7)}; padding: 0 ${u(8)}; font-size: ${u(13)}; color: #08103d; }
  .gr-chat-btn { flex: 0 0 ${u(54)}; border: none; border-bottom: ${u(4)} solid #0b3c9e; background: #1677ff; color: #fff; font-weight: 800; font-size: ${u(20)}; border-radius: ${u(18)}; display: flex; align-items: center; justify-content: center; gap: ${u(5)}; }
  .gr-chat-btn span { font-size: ${u(20)}; }
  .gr-claimmsg { position: absolute; left: ${u(10)}; right: ${u(10)}; bottom: ${u(10)}; background: #11174a; border: 1px solid #ffbf12; border-radius: ${u(10)}; padding: ${u(5)}; font-size: ${u(12)}; text-align: center; }
  .gr-actions { flex: 0 0 ${u(74)}; display: flex; align-items: center; gap: ${u(10)}; padding: 0 ${u(12)}; }
  .gr-bingo { flex: 1; height: ${u(58)}; border: none; border-radius: ${u(14)}; font-family: Georgia, 'Times New Roman', serif; font-weight: 800; font-size: ${u(36)}; color: #08103d; background: #ffbf12; opacity: .55; line-height: 1; }
  .gr-bingo:not(:disabled) { opacity: 1; }
  .gr-auto { flex: 0 0 ${u(122)}; display: flex; flex-direction: column; align-items: center; gap: ${u(5)}; font-weight: 800; font-size: ${u(16)}; }
  .gr-switch { width: ${u(58)}; height: ${u(30)}; border-radius: ${u(15)}; background: #4b5280; position: relative; transition: background .15s; }
  .gr-switch.on { background: #18c43c; }
  .gr-switch i { position: absolute; top: ${u(3)}; left: ${u(3)}; width: ${u(24)}; height: ${u(24)}; border-radius: 50%; background: #fff; transition: transform .15s; }
  .gr-switch.on i { transform: translateX(${u(28)}); }
`;

export default function GameRoom({ roomCode, balance, myUserId5d, onExit, onPlayAgain, onWalletRefresh }) {
  const { connected, send } = useGameSocket((evt) => handleEvent(evt));
  const [card, setCard] = useState(null);
  const [cardId, setCardId] = useState(null);
  const [marked, setMarked] = useState([]);
  const [calledNumbers, setCalledNumbers] = useState([]);
  const [currentCall, setCurrentCall] = useState(null);
  const [status, setStatus] = useState('WAITING');
  const [waitingSecondsLeft, setWaitingSecondsLeft] = useState(null);
  const [countdown, setCountdown] = useState(null);
  const [players, setPlayers] = useState([]);
  const [potTotal, setPotTotal] = useState(0);
  const [result, setResult] = useState(null); // end-of-game screen data
  const [voiceOn, setVoiceOnState] = useState(isVoiceOn());
  const [voiceReady, setVoiceReady] = useState(isVoiceReady());
  const [claimMsg, setClaimMsg] = useState(null);
  const [timeoutMsg, setTimeoutMsg] = useState(null);
  const [refreshing, setRefreshing] = useState(false);
  const [stake, setStake] = useState(null);
  const [playerCount, setPlayerCount] = useState(null);
  const [chatMessages, setChatMessages] = useState([]);
  const [chatOpen, setChatOpen] = useState(false);
  const [chatText, setChatText] = useState('');
  const [chatError, setChatError] = useState(null);
  const chatListRef = useRef(null);
  const chatInputRef = useRef(null);
  const autoClaimedRef = useRef(false);
  const [autoWin, setAutoWin] = useState(() => {
    try {
      return localStorage.getItem(AUTO_KEY) !== '0'; // ON by default
    } catch {
      return true;
    }
  });

  // shows a "tap to enable voice" button if the phone has not allowed sound yet
  useEffect(() => {
    const id = setInterval(() => setVoiceReady(isVoiceReady()), 1000);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    const el = chatListRef.current;
    if (el) el.scrollTop = el.scrollHeight; // scroll only the chat list, never the whole page
  }, [chatMessages]);

  function sendChat() {
    const text = chatText.trim();
    if (!text) return;
    send('chat_message', { text, roomCode });
    setChatText('');
    chatInputRef.current?.focus(); // keep the keyboard open for the next message
  }

  // focus() must run inside the tap itself, otherwise phones do not open the keyboard
  function toggleChat() {
    if (chatOpen) {
      chatInputRef.current?.blur();
      setChatOpen(false);
    } else {
      setChatOpen(true);
      chatInputRef.current?.focus();
    }
  }

  function toggleAuto() {
    const next = !autoWin;
    setAutoWin(next);
    try {
      localStorage.setItem(AUTO_KEY, next ? '1' : '0');
    } catch {
      /* ignore */
    }
    hapticImpact('light');
  }

  function loadRoomState() {
    return api.roomState(roomCode).then((data) => {
      setCard(data.myEntry?.card_numbers || null);
      setCardId(data.myEntry?.card_id ?? null);
      setMarked(data.myEntry?.marked_numbers || []);
      setCalledNumbers(data.room.called_numbers || []);
      setStatus(data.room.status);
      setPotTotal(data.room.pot_total);
      setStake(data.stake ?? null);
      if (data.playerCount != null) setPlayerCount(data.playerCount);
    });
  }

  useEffect(() => {
    loadRoomState();
  }, [roomCode]); // eslint-disable-line react-hooks/exhaustive-deps

  async function refreshAll() {
    setRefreshing(true);
    try {
      await loadRoomState();
      if (connected) send('join_room', { roomCode }); // re-sync player list + room state
      onWalletRefresh?.();
    } catch (e) {
      /* ignore, user can tap again */
    } finally {
      setTimeout(() => setRefreshing(false), 500);
    }
  }

  useEffect(() => {
    if (connected) send('join_room', { roomCode });
  }, [connected, roomCode, send]);

  function handleEvent(evt) {
    const { type, payload } = evt;

    switch (type) {
      case 'room_state':
        setStatus(payload.status);
        setPotTotal(payload.pot_total);
        setCalledNumbers(payload.called_numbers || []);
        break;
      case 'chat_history':
        setChatMessages(payload.messages || []);
        break;
      case 'chat':
        setChatMessages((prev) => [...prev, payload].slice(-50));
        break;
      case 'error':
        setChatError(payload?.message || 'Error');
        setTimeout(() => setChatError(null), 2500);
        break;
      case 'chat_error':
        setChatError(payload.message);
        setTimeout(() => setChatError(null), 2000);
        break;
      case 'player_list':
        setPlayers(payload.players);
        setPlayerCount(payload.players.length);
        break;
      case 'player_joined':
        setPotTotal(payload.potTotal);
        if (payload.playerCount != null) setPlayerCount(payload.playerCount);
        hapticImpact('light');
        break;

      case 'waiting_started':
        setStatus('WAITING');
        setWaitingSecondsLeft(payload.secondsLeft);
        break;
      case 'waiting_tick':
        setWaitingSecondsLeft(payload.secondsLeft);
        break;
      case 'waiting_timeout':
        setTimeoutMsg('ተጫዋች ስላልተገኘ ጨዋታው ተሰርዟል። ያስገቡት መጠን ወደ ዋሌትዎ ተመልሷል።');
        hapticError();
        onWalletRefresh?.();
        setTimeout(() => onExit?.(), 2500);
        break;

      case 'countdown_started':
        setStatus('COUNTDOWN');
        setWaitingSecondsLeft(null);
        setCountdown(payload.secondsLeft);
        break;
      case 'countdown_tick':
        setCountdown(payload.secondsLeft);
        break;
      case 'game_started':
        setStatus('IN_PROGRESS');
        setCountdown(null);
        break;

      case 'number_called':
        setCurrentCall(payload);
        setCalledNumbers(payload.calledNumbers);
        hapticImpact('light');
        speakCall(payload);
        break;
      case 'winner_declared':
        setResult({ kind: 'winner', ...payload });
        speakBingo();
        hapticSuccess();
        onWalletRefresh?.();
        break;
      case 'game_ended':
        setStatus('FINISHED');
        // winner_declared normally arrives first; this is the fallback (or the "no winner" case)
        setResult((prev) => prev || (payload.cardId != null ? { kind: 'winner', ...payload } : { kind: 'nowinner' }));
        onWalletRefresh?.();
        break;
      case 'claim_result':
        if (payload.valid) {
          setClaimMsg('🎉 BINGO confirmed! Prize added to your wallet.');
        } else {
          setClaimMsg(`Not yet: ${payload.reason}`);
          hapticError();
          autoClaimedRef.current = false; // allow another try
        }
        break;
      default:
        break;
    }
  }

  // tell the server about the Auto win switch (it keeps winning for you even if the phone sleeps)
  useEffect(() => {
    if (connected) send('set_auto_win', { roomCode, enabled: autoWin });
  }, [connected, roomCode, autoWin, send]);

  // Auto win: tick every called number that is on my card
  useEffect(() => {
    if (!autoWin || !card) return;
    const onCard = Object.values(card).flat().filter((n) => n !== 0 && calledNumbers.includes(n));
    setMarked((prev) => (onCard.every((n) => prev.includes(n)) ? prev : [...new Set([...prev, ...onCard])]));
  }, [autoWin, card, calledNumbers]);

  // Auto win (backup for the server): claim BINGO as soon as the card completes a pattern
  useEffect(() => {
    if (!autoWin || status !== 'IN_PROGRESS' || autoClaimedRef.current || result) return;
    if (hasWin(card, marked, Number(stake) >= 70)) {
      autoClaimedRef.current = true;
      send('claim_bingo', { markedNumbers: marked });
    }
  }, [autoWin, status, card, marked, stake, result, send]);

  const calledSet = useMemo(() => new Set(calledNumbers), [calledNumbers]);

  function toggleMark(num) {
    if (marked.includes(num)) return;
    const updated = [...marked, num];
    setMarked(updated);
    send('mark_number', { number: num });
  }

  function claimBingo() {
    send('claim_bingo', { markedNumbers: marked });
  }

  if (timeoutMsg) {
    return (
      <div className="app-content">
        <div className="notice" style={{ textAlign: 'center' }}>{timeoutMsg}</div>
      </div>
    );
  }

  // while waiting for players / counting down, this text covers the top bar; when the seconds end it disappears
  const waiting = (status === 'WAITING' && waitingSecondsLeft != null) || (status === 'COUNTDOWN' && countdown != null);
  const waitText = status === 'COUNTDOWN' ? `🎮 ጨዋታው በ ${countdown}s ውስጥ ይጀምራል` : `⏳ ሌላ ተጫዋች በመጠበቅ ላይ… ${waitingSecondsLeft}s`;

  const recent = calledNumbers.slice().reverse().slice(0, 10);
  while (recent.length < 10) recent.push(null);

  return (
    <div className="gr-root">
      <div className="gr-stage">
        {/* top bar */}
        <div className="gr-panel gr-top">
          {waiting && <div className="gr-wait">{waitText}</div>}
          <button
            className="gr-back"
            onClick={onExit}
            disabled={status === 'WAITING' || status === 'COUNTDOWN'}
            style={status === 'WAITING' || status === 'COUNTDOWN' ? { visibility: 'hidden' } : undefined}
          >
            ← Back
          </button>
          <div className="gr-title"><span className="gr-crown">♛</span>KING BINGO</div>
          <div className="gr-credit">
            <GameIcon name="wallet" size={46} />
            <span>{Number(balance ?? 0).toFixed(2)} ETB</span>
          </div>
        </div>

        {/* info + tools */}
        <div className="gr-inforow">
          <div className="gr-panel gr-info">
            <span># Game id: {roomCode}</span>
            <span>👥 Player: {playerCount ?? players.length}</span>
            <span>🪙 Stake: {stake ?? '—'} ETB</span>
            <span>🏆 Win: {potTotal} ETB</span>
          </div>
          <div className="gr-tools" style={waiting ? { visibility: 'hidden' } : undefined}>
            <button
              className={`gr-panel gr-tool ${voiceOn && !voiceReady ? 'needs-tap' : ''}`}
              onClick={() => {
                if (voiceOn && !voiceReady) {
                  // voice is ON but the phone still needs one tap to allow sound
                  primeVoice();
                  setTimeout(() => {
                    setVoiceReady(isVoiceReady());
                    speakTest();
                  }, 400);
                  return;
                }
                const next = !voiceOn;
                setVoiceOn(next);
                setVoiceOnState(next);
                if (next) {
                  primeVoice();
                  setTimeout(() => speakTest(), 400);
                }
              }}
            >
              {voiceOn ? '🔊 Sound' : '🔇 Sound'}
            </button>
            <button className="gr-panel gr-tool" onClick={refreshAll} disabled={refreshing}>
              <span className={refreshing ? 'spin' : ''}>🔄</span> Refresh
            </button>
          </div>
        </div>

        {/* called numbers */}
        <div className="gr-panel gr-called">
          <div className="gr-called-title">
            {claimMsg || 'called number'}
          </div>
          <div className="gr-called-grid">
            {recent.map((n, idx) => (
              <div key={idx} className="gr-called-cell">
                {n ? (
                  <>
                    <small>{letterOf(n)}</small>
                    <b>{n}</b>
                  </>
                ) : null}
              </div>
            ))}
          </div>
        </div>

        {/* current call + winning patterns (one small row) */}
        <div className="gr-mid">
          <div className="gr-current">
            <div className="gr-current-label">Current Call</div>
            <div className="gr-current-body">
              <div className="gr-ball" key={currentCall ? `${currentCall.letter}${currentCall.number}` : 'none'}>
                {currentCall ? (
                  <>
                    <small>{currentCall.letter}</small>
                    <b>{currentCall.number}</b>
                  </>
                ) : (
                  <b>—</b>
                )}
              </div>
              <div className="gr-count">{calledNumbers.length > 0 ? calledNumbers.length : '—'} / 75</div>
            </div>
          </div>
          <PatternGuide stake={stake} />
        </div>

        {/* card (left) + chat (right) */}
        <div className="gr-cardbox">
          <div className="gr-cardlabel">Your Card: #{cardId ?? '—'}</div>
          <div className="gr-bottom">
            <div className="gr-cardcol">
              <BingoCard card={card} marked={marked} calledSet={calledSet} onToggle={toggleMark} />
            </div>

            <div className="gr-chat">
              <div className="gr-chat-list" ref={chatListRef}>
                {chatMessages.map((m) => (
                  <div key={m.id} className="gr-chat-msg">
                    <b className={m.userId5d === myUserId5d ? 'me' : ''}>@{m.username}:</b> {m.text}
                  </div>
                ))}
              </div>
              {chatError && <div className="gr-chat-err">{chatError}</div>}
              <button className="gr-chat-btn" onClick={toggleChat}>
                <span>💬</span> chat
              </button>
            </div>
          </div>
        </div>

        {/* BINGO + auto win */}
        <div className="gr-panel gr-actions">
          <button className="gr-bingo" disabled={status !== 'IN_PROGRESS'} onClick={claimBingo}>
            BINGO!
          </button>
          <div className="gr-auto" onClick={toggleAuto} role="switch" aria-checked={autoWin}>
            <span>Auto win</span>
            <span className={`gr-switch ${autoWin ? 'on' : ''}`}>
              <i />
            </span>
          </div>
        </div>
      </div>

      {/* chat typing bar: sits at the bottom, above the keyboard. Always mounted so the chat button can focus it (opens the keyboard). */}
      <div className={`gr-chat-bar ${chatOpen ? 'open' : ''}`}>
        <input
          ref={chatInputRef}
          maxLength={60}
          placeholder="መልዕክት…"
          value={chatText}
          enterKeyHint="send"
          onChange={(e) => setChatText(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && sendChat()}
        />
        <button onClick={sendChat} aria-label="Send">➤</button>
      </div>

      <style>{`

        /* The whole game room is ONE fixed full screen: it never scrolls or slides. Every size is a share of the design width (1260). */
        .gr-root { --gh: var(--tg-viewport-stable-height, 100svh); --u: min(calc(100vw / 1260), calc(var(--gh) / 2139)); position: fixed; inset: 0; z-index: 40; overflow: hidden; background: #070a2c; color: #fff; display: flex; justify-content: center; touch-action: manipulation; overscroll-behavior: none; }
        .gr-stage { width: calc(var(--u) * 1260); max-width: 100vw; height: 100%; padding: calc(var(--u) * 14); display: flex; flex-direction: column; justify-content: space-between; gap: calc(var(--u) * 14); }
        .gr-panel { background: #11174a; border: calc(var(--u) * 4) solid #4a52a8; border-radius: calc(var(--u) * 34); }
        .gr-top { position: relative; flex: none; height: calc(var(--u) * 138); display: flex; align-items: center; justify-content: space-between; gap: calc(var(--u) * 12); padding: 0 calc(var(--u) * 30); }
        .gr-title { font-weight: 800; font-size: calc(var(--u) * 64); display: flex; align-items: center; gap: calc(var(--u) * 14); white-space: nowrap; }
        .gr-crown { font-size: calc(var(--u) * 64); }
        .gr-back { background: none; border: none; color: #fff; font-weight: 800; font-size: calc(var(--u) * 40); padding: 0; white-space: nowrap; }
        .gr-credit { display: flex; align-items: center; gap: calc(var(--u) * 10); font-weight: 800; font-size: calc(var(--u) * 40); white-space: nowrap; }
        .gr-credit img { width: calc(var(--u) * 60) !important; height: calc(var(--u) * 60) !important; }
        .gr-inforow { flex: none; height: calc(var(--u) * 184); display: flex; gap: calc(var(--u) * 20); }
        .gr-info { flex: 1; min-width: 0; display: grid; grid-template-columns: 1.15fr 1fr; align-content: center; gap: calc(var(--u) * 28) calc(var(--u) * 14); padding: 0 calc(var(--u) * 34); font-weight: 700; font-size: calc(var(--u) * 40); }
        .gr-info span { white-space: nowrap; }
        .gr-wait { position: absolute; inset: 0; z-index: 3; display: flex; align-items: center; justify-content: center; background: #11174a; border-radius: inherit; font-weight: 800; font-size: calc(var(--u) * 50); text-align: center; padding: 0 calc(var(--u) * 20); }
        .gr-tools { flex: 0 0 calc(var(--u) * 334); display: flex; flex-direction: column; gap: calc(var(--u) * 14); }
        .gr-tool { flex: 1; min-height: 0; color: #fff; font-weight: 800; font-size: calc(var(--u) * 44); border-radius: calc(var(--u) * 30); padding: 0; }
        .gr-tool .spin { display: inline-block; animation: grspin .8s linear infinite; }
        @keyframes grspin { to { transform: rotate(360deg); } }
        .gr-called { flex: none; height: calc(var(--u) * 214); padding: calc(var(--u) * 6) calc(var(--u) * 20) calc(var(--u) * 18); display: flex; flex-direction: column; }
        .gr-called-title { text-align: center; font-weight: 800; font-size: calc(var(--u) * 52); line-height: calc(var(--u) * 66); }
        .gr-called-grid { flex: 1; min-height: 0; display: grid; grid-template-columns: repeat(10, 1fr); gap: calc(var(--u) * 10); }
        .gr-called-cell { background: #11174a; border: calc(var(--u) * 3) solid #4a52a8; border-radius: calc(var(--u) * 20); display: flex; flex-direction: column; align-items: center; justify-content: center; line-height: 1.05; }
        .gr-called-cell small { font-size: calc(var(--u) * 32); font-weight: 700; }
        .gr-called-cell b { font-size: calc(var(--u) * 52); font-weight: 800; }
        .gr-mid { flex: none; height: calc(var(--u) * 330); display: flex; gap: calc(var(--u) * 20); }
        .gr-current { flex: 0 0 calc(var(--u) * 418); border: calc(var(--u) * 4) solid #22d3ee; border-radius: calc(var(--u) * 30); overflow: hidden; background: #062a45; display: flex; flex-direction: column; }
        .gr-current-label { flex: none; background: #c8102e; text-align: center; font-weight: 800; font-size: calc(var(--u) * 46); line-height: calc(var(--u) * 70); height: calc(var(--u) * 70); }
        .gr-current-body { flex: 1; min-height: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: calc(var(--u) * 8); }
        .gr-ball { width: calc(var(--u) * 176); height: calc(var(--u) * 176); border-radius: 50%; background: #fff; border: calc(var(--u) * 14) solid #22d3ee; color: #08103d; display: flex; flex-direction: column; align-items: center; justify-content: center; line-height: .92; animation: gr-pop .45s ease-out; }
        .gr-ball small { font-size: calc(var(--u) * 44); font-weight: 800; }
        .gr-ball b { font-size: calc(var(--u) * 82); font-weight: 800; }
        @keyframes gr-pop { 0% { transform: scale(.7); } 60% { transform: scale(1.08); } 100% { transform: scale(1); } }
        .gr-count { font-weight: 800; font-size: calc(var(--u) * 42); }
        .gr-cardbox { flex: 1; min-height: 0; background: #24105c; border: calc(var(--u) * 4) solid #4a52a8; border-radius: calc(var(--u) * 34); padding: calc(var(--u) * 8) calc(var(--u) * 20) calc(var(--u) * 22); display: flex; flex-direction: column; }
        .gr-cardlabel { flex: none; font-weight: 800; font-size: calc(var(--u) * 58); text-align: center; line-height: calc(var(--u) * 76); }
        .gr-bottom { flex: 1; min-height: 0; display: flex; gap: calc(var(--u) * 20); }
        .gr-cardcol { flex: 0 0 calc(var(--u) * 844); min-width: 0; min-height: 0; }
        .gr-cardcol .bingo-card { height: 100%; display: flex; flex-direction: column; background: #1c2050; border: calc(var(--u) * 4) solid #4a52a8; border-radius: calc(var(--u) * 30); padding: calc(var(--u) * 14) calc(var(--u) * 22) calc(var(--u) * 22); }
        .gr-cardcol .bingo-card-header { gap: calc(var(--u) * 14); flex: none; }
        .gr-cardcol .bingo-col-label { color: #ffd21f !important; font-family: Georgia, 'Times New Roman', serif !important; font-size: calc(var(--u) * 84) !important; font-weight: 800 !important; padding-bottom: 0 !important; line-height: calc(var(--u) * 96); }
        .gr-cardcol .bingo-card-grid { flex: 1; min-height: 0; display: flex; flex-direction: column; gap: calc(var(--u) * 14); }
        .gr-cardcol .bingo-card-row { flex: 1; min-height: 0; margin: 0 !important; gap: calc(var(--u) * 14) !important; }
        .gr-cardcol .bingo-cell { height: 100% !important; aspect-ratio: auto !important; background: #1c1c4c !important; border: calc(var(--u) * 4) solid #242858 !important; color: #b9b7e0 !important; font-size: calc(var(--u) * 64) !important; font-weight: 800 !important; border-radius: calc(var(--u) * 26) !important; opacity: 1 !important; padding: 0; }
        .gr-cardcol .bingo-cell:disabled { opacity: 1 !important; color: #b9b7e0 !important; }
        /* a CALLED number: only its box outline turns white (the hint). Nothing else changes. */
        .gr-cardcol .bingo-cell.callable { border-color: #ffffff !important; }
        .gr-cardcol .bingo-cell.marked { background: #ffbf12 !important; color: #08103d !important; border-color: #ffbf12 !important; }
        .gr-cardcol .bingo-cell.marked:disabled { color: #08103d !important; }
        .gr-cardcol .bingo-cell.free, .gr-cardcol .bingo-cell.free:disabled { background: #90703c !important; border-color: #90703c !important; color: #1a1030 !important; }
        .gr-chat { flex: 1; min-width: 0; min-height: 0; display: flex; flex-direction: column; background: #11174a; border: calc(var(--u) * 4) solid #4a52a8; border-radius: calc(var(--u) * 30); padding: calc(var(--u) * 20); gap: calc(var(--u) * 12); }
        .gr-chat-list { flex: 1; min-height: 0; overflow-y: auto; overscroll-behavior: contain; font-size: max(11px, calc(var(--u) * 34)); line-height: 1.3; }
        .gr-chat-msg { margin-bottom: calc(var(--u) * 14); word-break: break-word; }
        .gr-chat-msg b { color: #9fb4c8; }
        .gr-chat-msg b.me { color: #ffd21f; }
        .gr-chat-err { color: #ff8a8a; font-size: max(10px, calc(var(--u) * 30)); }
        .gr-chat-btn { flex: none; height: calc(var(--u) * 160); border: none; border-bottom: calc(var(--u) * 12) solid #0a4bad; background: #1677ff; color: #fff; font-weight: 800; font-size: calc(var(--u) * 66); border-radius: calc(var(--u) * 50); display: flex; align-items: center; justify-content: center; gap: calc(var(--u) * 14); }
        .gr-chat-btn span { font-size: calc(var(--u) * 66); }
        .gr-actions { flex: none; height: calc(var(--u) * 220); display: flex; align-items: center; gap: calc(var(--u) * 36); padding: 0 calc(var(--u) * 36); }
        .gr-bingo { flex: 0 0 calc(var(--u) * 690); height: calc(var(--u) * 174); border: none; border-radius: calc(var(--u) * 44); font-family: Georgia, 'Times New Roman', serif; font-weight: 800; font-size: calc(var(--u) * 124); line-height: 1; color: #08103d; background: #ffbf12; opacity: .6; }
        .gr-bingo:not(:disabled) { opacity: 1; }
        .gr-auto { flex: 1; min-width: 0; display: flex; align-items: center; justify-content: space-between; gap: calc(var(--u) * 14); font-weight: 800; font-size: calc(var(--u) * 46); white-space: nowrap; }
        .gr-switch { flex: none; width: calc(var(--u) * 174); height: calc(var(--u) * 92); border-radius: calc(var(--u) * 46); background: #4b5280; position: relative; transition: background .15s; }
        .gr-switch.on { background: #18c43c; }
        .gr-switch i { position: absolute; top: calc(var(--u) * 8); left: calc(var(--u) * 8); width: calc(var(--u) * 76); height: calc(var(--u) * 76); border-radius: 50%; background: #fff; transition: transform .15s; }
        .gr-switch.on i { transform: translateX(calc(var(--u) * 82)); }
        .gr-chat-bar { position: fixed; left: 0; right: 0; bottom: 0; z-index: 60; display: flex; gap: 8px; padding: 8px; background: #11174a; border-top: 2px solid #4a52a8; opacity: 0; pointer-events: none; }
        .gr-chat-bar.open { opacity: 1; pointer-events: auto; }
        .gr-chat-bar input { flex: 1; min-width: 0; background: #070a2c; border: 1px solid #4a52a8; border-radius: 10px; color: #fff; padding: 10px; font-size: 16px; }
        .gr-chat-bar button { background: #ffbf12; border: none; border-radius: 10px; padding: 0 16px; font-size: 18px; }
        .gr-tool.needs-tap { border-color: #22d3ee; }

      `}</style>

      {result && (
        <WinnerScreen
          result={result}
          isMe={result.kind === 'winner' && cardId != null && Number(result.cardId) === Number(cardId)}
          onPlayAgain={onPlayAgain}
          onExit={() => {
            onExit?.();
            closeApp();
          }}
        />
      )}
    </div>
  );
}
