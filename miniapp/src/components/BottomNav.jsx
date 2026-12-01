import GameIcon from './GameIcon';

const TABS = [
  { key: 'home', label: 'ዋና', icon: '🏠' },
  { key: 'games', label: 'ጨዋታ', icon: '🎟️' },
  { key: 'wallet', label: 'ዋሌት', icon: '💳', img: 'wallet' },
  { key: 'profile', label: 'ፕሮፋይል', icon: '👤' },
  { key: 'support', label: 'እርዳታ', icon: '🆘' },
];

// admins (canAnnounce) get "ማስታወቂያ" instead of "እርዳታ"; players and agents keep the original menu
const ANNOUNCE_TAB = { key: 'announce', label: 'ማስታወቂያ', icon: '📢' };

export default function BottomNav({ active, onChange, canAnnounce }) {
  const tabs = canAnnounce ? TABS.map((t) => (t.key === 'support' ? ANNOUNCE_TAB : t)) : TABS;
  return (
    <nav className="bottom-nav">
      {tabs.map((tab) => (
        <button key={tab.key} className={active === tab.key ? 'active' : ''} onClick={() => (tab.key === 'support' ? window.dispatchEvent(new Event('king-support-open')) : onChange(tab.key))}>
          <span className="nav-icon">{tab.img ? <GameIcon name={tab.img} size={26} /> : tab.icon}</span>
          {tab.label}
        </button>
      ))}
    </nav>
  );
}
