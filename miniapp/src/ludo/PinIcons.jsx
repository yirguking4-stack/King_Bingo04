import { COLOR_HEX, COLORS } from './geometry';

// small board-style pin token (white pin, coloured ball, dark-red base) used for "tokens to win"
export function PinIcon({ color, size = 22 }) {
  return (
    <svg viewBox="-0.5 -0.62 1 1.05" width={size} height={size * 1.05} aria-hidden="true">
      <ellipse cx="0" cy="0.3" rx="0.4" ry="0.17" fill="#7a1018" stroke="#3d070b" strokeWidth="0.03" />
      <ellipse cx="0" cy="0.27" rx="0.27" ry="0.1" fill="#b8202b" />
      <path d="M0 0.3 C-0.1 0.1 -0.34 -0.06 -0.34 -0.3 A0.34 0.34 0 0 1 0.34 -0.3 C0.34 -0.06 0.1 0.1 0 0.3 Z" fill="#fff" stroke="rgba(0,0,0,.35)" strokeWidth="0.03" />
      <circle cx="0" cy="-0.3" r="0.22" fill={color} stroke="rgba(0,0,0,.3)" strokeWidth="0.03" />
      <circle cx="-0.07" cy="-0.37" r="0.06" fill="#fff" opacity="0.7" />
    </svg>
  );
}

// n pins, one per seat colour (red, green, yellow, blue as on the board)
export default function PinRow({ n, size = 22 }) {
  const order = [COLORS[0], COLORS[1], COLORS[2], COLORS[3]];
  return (
    <span className="lu-pinrow">
      {Array.from({ length: n }, (_, i) => <PinIcon key={i} color={COLOR_HEX[order[i % 4]]} size={size} />)}
    </span>
  );
}
