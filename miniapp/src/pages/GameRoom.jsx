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
  const chatEndRef = useRef(null);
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
    chatEndRef.current?.scrollIntoView({ block: 'nearest' });
  }, [chatMessages]);

  function sendChat() {
    const text = chatText.trim();
    if (!text) return;
    send('chat_message', { text });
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

  const recent = calledNumbers.slice().reverse().slice(0, 10);
  while (recent.length < 10) recent.push(null);

  return (
    <div className="gr-root">
      {/* top bar */}
      <div className="gr-panel gr-top">
        <div className="gr-title"><span className="gr-crown">♛</span>KING BINGO</div>
        <div className="gr-credit">
          <GameIcon name="wallet" size={30} />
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
        <div className="gr-tools">
          <button
            className="gr-panel gr-tool"
            onClick={() => {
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

      {voiceOn && !voiceReady && (
        <button
          className="gr-tapvoice"
          onClick={() => {
            primeVoice();
            setTimeout(() => {
              setVoiceReady(isVoiceReady());
              speakTest();
            }, 400);
          }}
        >
          🔊 ድምፁን ለማብራት እዚህ ይንኩ
        </button>
      )}

      {status === 'WAITING' && waitingSecondsLeft != null && (
        <div className="gr-notice">⏳ ሌላ ተጫዋች በመጠበቅ ላይ… {waitingSecondsLeft}s</div>
      )}
      {status === 'COUNTDOWN' && countdown != null && (
        <div className="gr-notice">🎮 ጨዋታው በ {countdown}s ውስጥ ይጀምራል</div>
      )}

      {/* called numbers */}
      <div className="gr-panel gr-called">
        <div className="gr-called-title">called number</div>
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

      {/* current call + winning patterns */}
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
            <div className="gr-count">{currentCall ? currentCall.letter : '—'} / 75</div>
          </div>
        </div>
        <PatternGuide stake={stake} />
      </div>

      {/* card (left) + chat (right) */}
      <div className="gr-panel gr-cardbox">
        <div className="gr-cardlabel">Your Card: #{cardId ?? '—'}</div>
        <div className="gr-bottom">
          <div className="gr-cardcol">
            <BingoCard card={card} marked={marked} calledSet={calledSet} onToggle={toggleMark} />
            {claimMsg && <div className="gr-notice" style={{ marginTop: 8 }}>{claimMsg}</div>}
          </div>

          <div className="gr-chat">
            <div className="gr-chat-list">
              {chatMessages.map((m) => (
                <div key={m.id} className="gr-chat-msg">
                  <b className={m.userId5d === myUserId5d ? 'me' : ''}>@{m.username}:</b> {m.text}
                </div>
              ))}
              <div ref={chatEndRef} />
            </div>
            {chatError && <div className="gr-chat-err">{chatError}</div>}
            {/* always mounted (just collapsed) so the chat button can focus it and open the keyboard */}
            <div className={`gr-chat-input ${chatOpen ? 'open' : ''}`}>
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

      <style>{`
        .gr-root { padding: 8px 8px 18px; max-width: 520px; margin: 0 auto; background: #0a0e2c; min-height: 100vh; color: #fff; }
        .gr-panel { background: #131850; border: 2px solid #3d44a8; border-radius: 18px; }
        .gr-top { display: flex; align-items: center; justify-content: space-between; padding: 10px 14px; }
        .gr-title { font-weight: 800; font-size: 32px; letter-spacing: .5px; display: flex; align-items: center; gap: 8px; }
        .gr-crown { font-size: 34px; }
        .gr-credit { display: flex; align-items: center; gap: 8px; font-weight: 800; font-size: 20px; white-space: nowrap; }
        .gr-inforow { display: flex; gap: 8px; margin: 8px 0; align-items: stretch; }
        .gr-info { flex: 1; min-width: 0; display: grid; grid-template-columns: 1.2fr 1fr; gap: 12px 6px; padding: 14px 12px; font-weight: 700; font-size: 14px; align-content: center; }
        .gr-info span { white-space: nowrap; }
        .gr-tools { flex: 0 0 34%; display: flex; flex-direction: column; gap: 8px; }
        .gr-tool { flex: 1; color: #fff; font-weight: 800; font-size: 17px; padding: 6px; border-radius: 16px; }
        .gr-tool .spin { display: inline-block; animation: grspin .8s linear infinite; }
        @keyframes grspin { to { transform: rotate(360deg); } }
        .gr-notice { background: #1a2070; border: 1px solid #3d44a8; border-radius: 10px; padding: 6px 10px; font-size: 12px; text-align: center; margin-bottom: 8px; }
        .gr-tapvoice { width: 100%; background: #1a2070; border: 1px solid #22d3ee; color: #22d3ee; border-radius: 10px; padding: 7px; font-size: 12px; margin-bottom: 8px; }
        .gr-called { padding: 4px 8px 8px; margin-bottom: 8px; }
        .gr-called-title { text-align: center; font-weight: 800; font-size: 22px; line-height: 1.2; }
        .gr-called-grid { display: grid; grid-template-columns: repeat(10, 1fr); gap: 4px; }
        .gr-called-cell { background: #1a2070; border: 1px solid #3d44a8; border-radius: 9px; text-align: center; min-height: 52px; display: flex; flex-direction: column; align-items: center; justify-content: center; line-height: 1.1; }
        .gr-called-cell small { font-size: 12px; font-weight: 700; }
        .gr-called-cell b { font-size: 19px; font-weight: 800; }
        .gr-mid { display: flex; gap: 8px; margin-bottom: 8px; align-items: stretch; }
        .gr-current { flex: 0 0 34%; border: 2px solid #22d3ee; border-radius: 14px; overflow: hidden; background: #062a46; display: flex; flex-direction: column; }
        .gr-current-label { background: #c8102e; text-align: center; font-weight: 800; font-size: 19px; padding: 6px 2px; }
        .gr-current-body { flex: 1; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 6px; padding: 10px 4px; }
        .gr-ball { width: 100px; height: 100px; max-width: 100%; border-radius: 50%; background: #fff; border: 7px solid #22d3ee; color: #0e1240; display: flex; flex-direction: column; align-items: center; justify-content: center; line-height: .95; animation: gr-pop .45s ease-out; }
        .gr-ball small { font-size: 24px; font-weight: 800; }
        .gr-ball b { font-size: 40px; font-weight: 800; }
        @keyframes gr-pop { 0% { transform: scale(.7); } 60% { transform: scale(1.08); } 100% { transform: scale(1); } }
        .gr-count { font-weight: 800; font-size: 19px; }
        .gr-cardbox { background: #2a0f5c; border-color: #4a3aa8; padding: 6px 8px 10px; margin-bottom: 8px; }
        .gr-cardlabel { font-weight: 800; font-size: 25px; text-align: center; margin-bottom: 6px; }
        .gr-bottom { display: flex; gap: 8px; align-items: stretch; }
        .gr-cardcol { flex: 0 0 66%; min-width: 0; }
        .gr-cardcol .bingo-card { background: #2a0f5c; border: 2px solid #4a3aa8; border-radius: 16px; }
        .gr-cardcol .bingo-col-label { color: #ffc21a !important; font-family: Georgia, 'Times New Roman', serif !important; font-size: 34px !important; font-weight: 800 !important; }
        .gr-cardcol .bingo-cell { background: #131850 !important; border: 2px solid #3d44a8 !important; color: #fff !important; font-size: 24px !important; font-weight: 800 !important; border-radius: 14px !important; opacity: 1 !important; }
        .gr-cardcol .bingo-cell.callable { border-color: #22d3ee !important; }
        .gr-cardcol .bingo-cell.marked { background: #ffc21a !important; color: #1a1340 !important; border-color: #ffc21a !important; }
        .gr-chat { flex: 1; min-width: 0; display: flex; flex-direction: column; background: #131850; border: 2px solid #3d44a8; border-radius: 16px; overflow: hidden; padding: 6px; }
        .gr-chat-list { flex: 1; min-height: 120px; max-height: 300px; overflow-y: auto; padding: 4px; font-size: 12px; line-height: 1.35; }
        .gr-chat-msg { margin-bottom: 8px; word-break: break-word; }
        .gr-chat-msg b { color: #9fb4c8; }
        .gr-chat-msg b.me { color: #f7d477; }
        .gr-chat-err { color: #ff8a8a; font-size: 11px; padding: 0 4px 4px; }
        .gr-chat-input { display: flex; gap: 4px; max-height: 0; opacity: 0; overflow: hidden; transition: max-height .15s, opacity .15s; }
        .gr-chat-input.open { max-height: 48px; opacity: 1; padding-bottom: 6px; }
        .gr-chat-input input { flex: 1; min-width: 0; background: #1a2070; border: 1px solid #3d44a8; border-radius: 8px; color: #fff; padding: 6px; font-size: 16px; }
        .gr-chat-input button { background: #ffc21a; border: none; border-radius: 8px; padding: 0 10px; font-size: 14px; }
        .gr-chat-btn { border: none; border-bottom: 4px solid #0b3c9e; background: #1a73f0; color: #fff; font-weight: 800; font-size: 28px; padding: 6px 8px; border-radius: 22px; display: flex; align-items: center; justify-content: center; gap: 6px; }
        .gr-chat-btn span { font-size: 28px; }
        .gr-actions { display: flex; align-items: center; gap: 12px; padding: 12px; }
        .gr-bingo { flex: 1; padding: 14px 6px; border: none; border-radius: 22px; font-family: Georgia, 'Times New Roman', serif; font-weight: 800; font-size: 56px; line-height: 1.1; color: #1a1340; background: #ffc21a; opacity: .55; }
        .gr-bingo:not(:disabled) { opacity: 1; box-shadow: 0 0 16px rgba(255,194,26,.55); }
        .gr-auto { flex: 0 0 38%; display: flex; flex-direction: column; align-items: center; gap: 6px; font-weight: 800; font-size: 21px; }
        .gr-switch { width: 76px; height: 44px; border-radius: 22px; background: #4b5280; position: relative; transition: background .15s; }
        .gr-switch.on { background: #19c04a; }
        .gr-switch i { position: absolute; top: 4px; left: 4px; width: 36px; height: 36px; border-radius: 50%; background: #fff; transition: transform .15s; }
        .gr-switch.on i { transform: translateX(32px); }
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
