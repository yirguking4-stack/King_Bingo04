import { useCallback, useEffect, useRef, useState } from 'react';
import { TRACK, LANES, SAFE, SEAT_START, COLORS, COLOR_HEX, tokenXY, YARD_SLOTS, YARD_BASE, walkStep } from './geometry';

const STACK = [[-0.2, -0.2], [0.2, -0.2], [-0.2, 0.2], [0.2, 0.2]];

// outlined star on the four safe squares
function Star({ x, y }) {
  const pts = [];
  for (let i = 0; i < 10; i += 1) {
    const r = i % 2 === 0 ? 0.38 : 0.17;
    const a = (Math.PI / 5) * i - Math.PI / 2;
    pts.push(`${(x + r * Math.cos(a)).toFixed(3)},${(y + r * Math.sin(a)).toFixed(3)}`);
  }
  return <polygon points={pts.join(' ')} fill="none" stroke="#14336b" strokeWidth="0.08" strokeLinejoin="round" />;
}

// entry arrows: [row, col, rotation] per seat
const ARROWS = [[7, 0, 0], [0, 7, 90], [7, 14, 180], [14, 7, 270]];

// map-pin token: the tip stands on (0,0)
function Pin({ color, s = 1 }) {
  return (
    <g transform={`scale(${s})`}>
      <circle r="0.3" fill="none" stroke="#7d2a35" strokeWidth="0.14" />
      <path d="M0 0.04 C-0.12 -0.2 -0.46 -0.42 -0.46 -0.76 A0.46 0.46 0 1 1 0.46 -0.76 C0.46 -0.42 0.12 -0.2 0 0.04 Z" fill="#e4e7ec" stroke="#6b7280" strokeWidth="0.04" />
      <circle cy="-0.77" r="0.29" fill={color} stroke="#27364d" strokeWidth="0.06" />
      <path d="M-0.17 -0.85 A0.19 0.19 0 0 1 0 -0.96" fill="none" stroke="#fff" strokeOpacity="0.7" strokeWidth="0.06" strokeLinecap="round" />
    </g>
  );
}

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/**
 * Shows tokens walking one square at a time towards the positions the server sent
 * (a 3 walks 3 squares, it never jumps). A captured token returns to its yard only after the
 * capturing token has landed.
 */
function useWalkingTokens(tokens, onStep, onCapture) {
  const [shown, setShown] = useState(tokens);
  const cur = useRef(tokens);
  const target = useRef(tokens);
  const timer = useRef(null);
  const cb = useRef({ onStep, onCapture });
  cb.current = { onStep, onCapture };

  const tick = useCallback(() => {
    timer.current = null;
    const { next, kind, remain } = walkStep(cur.current, target.current);
    if (!kind || same(next, cur.current)) return;
    cur.current = next;
    setShown(next);
    if (kind === 'forward') cb.current.onStep?.();
    else cb.current.onCapture?.();
    if (!same(next, target.current)) timer.current = setTimeout(tick, kind === 'forward' ? (remain > 10 ? 45 : 200) : 250);
  }, []);

  useEffect(() => {
    target.current = tokens;
    if (!timer.current && !same(cur.current, tokens)) tick();
    return undefined;
  }, [tokens, tick]);
  useEffect(() => () => clearTimeout(timer.current), []);
  return [shown, same(shown, tokens)];
}

/**
 * props: seats (active seat numbers), tokens (per seat [4 positions] | null), legal (token indexes I may move),
 *        turnSeat, mySeat, onToken(tokenIdx)
 */
export default function LudoBoard({ seats, tokens: targetTokens, legal = [], turnSeat, mySeat, onToken, onStep, onCapture }) {
  const [tokens, settled] = useWalkingTokens(targetTokens, onStep, onCapture);
  // group tokens that share a square so they are drawn side by side
  const groups = {};
  const placed = [];
  seats.forEach((seat) => {
    (tokens[seat] || []).forEach((pos, idx) => {
      const [x, y] = tokenXY(seat, pos, idx);
      const key = pos === -1 ? `y${seat}${idx}` : `${x.toFixed(2)}:${y.toFixed(2)}`;
      (groups[key] = groups[key] || []).push(placed.length);
      placed.push({ seat, idx, pos, x, y, key });
    });
  });
  placed.forEach((t, i) => {
    const g = groups[t.key];
    t.n = g.length;
    t.k = g.indexOf(i);
  });

  return (
    <svg viewBox="0 0 15 15" className="lu-board" role="img" aria-label="Ludo board">
      <rect x="0" y="0" width="15" height="15" fill="#fff" />
      {YARD_BASE.map(([r, c], seat) => {
        const col = COLOR_HEX[COLORS[seat]];
        return (
          <g key={seat}>
            <rect x={c} y={r} width="6" height="6" rx="0.2" fill={col} />
            <rect x={c + 0.95} y={r + 0.95} width="4.1" height="4.1" rx="0.25" fill="#fff" />
            {YARD_SLOTS.map(([dy, dx]) => <circle key={`${dy}${dx}`} cx={c + dx} cy={r + dy} r="0.62" fill={col} stroke="rgba(0,0,0,.25)" strokeWidth="0.07" />)}
          </g>
        );
      })}

      {/* track squares (start squares take the seat colour; outline stars on the other safe squares) */}
      {TRACK.map(([r, c], i) => {
        const startSeat = SEAT_START.indexOf(i);
        return (
          <g key={`t${i}`}>
            <rect x={c} y={r} width="1" height="1" fill={startSeat >= 0 ? COLOR_HEX[COLORS[startSeat]] : '#fff'} stroke="#7e93b5" strokeWidth="0.04" />
            {SAFE.has(i) && startSeat < 0 && <Star x={c + 0.5} y={r + 0.5} />}
          </g>
        );
      })}
      {ARROWS.map(([r, c, deg], seat) => (
        <path key={`a${seat}`} d="M-0.3 0 H0.28 M0.04 -0.25 L0.3 0 L0.04 0.25" transform={`translate(${c + 0.5} ${r + 0.5}) rotate(${deg})`} fill="none" stroke={COLOR_HEX[COLORS[seat]]} strokeWidth="0.14" strokeLinecap="round" strokeLinejoin="round" />
      ))}
      {/* finishing lanes */}
      {LANES.map((lane, seat) =>
        lane.map(([r, c], i) => <rect key={`l${seat}${i}`} x={c} y={r} width="1" height="1" fill={COLOR_HEX[COLORS[seat]]} stroke="#7e93b5" strokeWidth="0.04" />)
      )}
      {/* centre */}
      <polygon points="6,6 9,6 7.5,7.5" fill={COLOR_HEX.green} />
      <polygon points="9,6 9,9 7.5,7.5" fill={COLOR_HEX.yellow} />
      <polygon points="6,9 9,9 7.5,7.5" fill={COLOR_HEX.blue} />
      <polygon points="6,6 6,9 7.5,7.5" fill={COLOR_HEX.red} />

      {/* tokens */}
      {placed.map((t) => {
        const col = COLOR_HEX[COLORS[t.seat]];
        const [ox, oy] = t.n > 1 ? STACK[t.k % 4] : [0, 0];
        const s = t.n > 1 ? 0.78 : t.pos === -1 ? 1.15 : 0.95;
        const movable = settled && t.seat === mySeat && turnSeat === mySeat && legal.includes(t.idx);
        return (
          <g
            key={`${t.seat}-${t.idx}`}
            className="lu-token"
            style={{ transform: `translate(${t.x + ox}px, ${t.y + oy}px)`, cursor: movable ? 'pointer' : 'default', pointerEvents: movable ? 'auto' : 'none' }}
            onClick={movable ? () => onToken(t.idx) : undefined}
          >
            {movable && <circle r="0.62" className="lu-pulse" fill="none" stroke="#14336b" strokeWidth="0.1" />}
            <Pin color={col} s={s} />
            {movable && <circle cy="-0.4" r="0.75" fill="transparent" />}
          </g>
        );
      })}
    </svg>
  );
}
