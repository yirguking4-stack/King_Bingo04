import { Die } from './ludoUtils';

export default function Splash() {
  return (
    <div className="lu-splash" role="status">
      <div className="crown">👑</div>
      <div className="lu-logo"><span className="k">KING</span> <span className="l">LUDO</span></div>
      <Die value={6} />
      <div>በመጫን ላይ…</div>
    </div>
  );
}
