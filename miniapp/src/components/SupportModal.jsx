import { useEffect, useState } from 'react';
import HelpCenter from './HelpCenter';

// opened by the SOS tab / registration screen (event) and by the bot's help button (?help=1)
export default function SupportModal() {
  const [open, setOpen] = useState(() => new URLSearchParams(window.location.search).get('help') === '1');

  useEffect(() => {
    const onOpen = () => setOpen(true);
    window.addEventListener('king-support-open', onOpen);
    return () => window.removeEventListener('king-support-open', onOpen);
  }, []);

  if (!open) return null;
  return (
    <div className="hc-back-drop">
      <button type="button" className="hc-close" onClick={() => setOpen(false)} aria-label="Close">✕</button>
      <HelpCenter />
    </div>
  );
}
