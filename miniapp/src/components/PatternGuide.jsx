// cells are "row-col" (0-4), same as WinnerScreen.winningCells
const PATTERNS = [
  { id: 'horizontal', cells: ['0-0', '0-1', '0-2', '0-3', '0-4'] },
  { id: 'vertical', cells: ['0-2', '1-2', '2-2', '3-2', '4-2'] },
  { id: 'diagonal', cells: ['0-0', '1-1', '2-2', '3-3', '4-4'] },
  { id: 'corners', cells: ['0-0', '0-4', '4-0', '4-4'] },
];

// short centre cross: the free centre + the 4 cells touching it. Only for the 70 and 100 ETB tables.
const CROSS = { id: 'cross', cells: ['1-2', '2-1', '2-2', '2-3', '3-2'] };

function Mini({ cells, free }) {
  const on = new Set(cells);
  return (
    <div className="pg-mini">
      {[0, 1, 2, 3, 4].map((r) =>
        [0, 1, 2, 3, 4].map((c) => (
          <div key={`${r}-${c}`} className={`pg-cell ${on.has(`${r}-${c}`) || (free && r === 2 && c === 2) ? 'lit' : ''}`}>
            {free && r === 2 && c === 2 ? <span className="pg-free">Free</span> : null}
          </div>
        ))
      )}
    </div>
  );
}

/** "Winning Patterns": ALL shapes in ONE small row. 4 shapes (10 / 20 / 30 / 50 ETB) or 5 with the short centre cross (70 / 100 ETB). */
export default function PatternGuide({ stake }) {
  const five = Number(stake) >= 70;
  const list = five ? [...PATTERNS, CROSS] : PATTERNS;
  return (
    <div className="pg-wrap">
      <div className="pg-title">Winning Patterns</div>
      <div className="pg-row">
        {list.map((p) => (
          <Mini key={p.id} cells={p.cells} free={five} />
        ))}
      </div>
      <style>{`

        .pg-wrap { flex: 1; min-width: 0; display: flex; flex-direction: column; border-radius: calc(var(--u) * 30); overflow: hidden; border: calc(var(--u) * 4) solid #4a52a8; background: #11174a; }
        .pg-title { background: #0c8f2e; color: #fff; font-weight: 800; font-size: calc(var(--u) * 46); text-align: center; line-height: calc(var(--u) * 70); height: calc(var(--u) * 70); flex: none; }
        .pg-row { flex: 1; min-height: 0; display: flex; align-items: center; justify-content: center; gap: calc(var(--u) * 12); padding: 0 calc(var(--u) * 14); }
        .pg-mini { flex: 1; min-width: 0; max-width: calc(var(--u) * 150); aspect-ratio: 1; display: grid; grid-template-columns: repeat(5, 1fr); gap: calc(var(--u) * 4); background: #11174a; padding: calc(var(--u) * 6); border: calc(var(--u) * 5) solid #ffffff; border-radius: calc(var(--u) * 16); }
        .pg-cell { background: #2a3270; border-radius: calc(var(--u) * 3); display: flex; align-items: center; justify-content: center; overflow: hidden; }
        .pg-cell.lit { background: #ffffff; }
        .pg-free { font-size: calc(var(--u) * 16); font-weight: 800; color: #11174a; line-height: 1; }

      `}</style>
    </div>
  );
}
