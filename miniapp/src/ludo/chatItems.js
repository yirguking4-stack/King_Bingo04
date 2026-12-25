// Preset chat items. The server only relays the id (t0, e3, r5 ...).
const pack = (prefix, list) => list.map(([icon, text], i) => ({ id: `${prefix}${i}`, icon, text }));

export const CHAT_TABS = [
  { key: 'text', tab: '💬', items: pack('t', ['Hello', 'Nice!', 'Oops!', 'Haha', 'Bye', 'Thanks', 'Good luck!', 'Hurry up!', 'Well played'].map((t) => ['', t])) },
  { key: 'emoji', tab: '😀', items: pack('e', ['😍', '🤣', '😫', '😎', '😂', '😊', '😜', '😋', '❤️', '😱', '💪🏽'].map((e) => [e, ''])) },
  { key: 'react', tab: '🤯', items: pack('r', [['🎲', 'SIX!'], ['😤', 'COME ON 6!'], ['😮‍💨', 'SERIOUSLY?!'], ['🧐', 'NO WAY!'], ['😩', 'SO CLOSE!'], ['🥺', 'ALMOST!'], ['🤩', 'WOW!'], ['🤯', 'MIND BLOWN!']]) },
];

export const CHAT_BY_ID = Object.fromEntries(CHAT_TABS.flatMap((t) => t.items).map((i) => [i.id, i]));
