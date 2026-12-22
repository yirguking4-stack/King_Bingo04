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

/** "Winning Patterns": 4 shapes (10 / 20 / 30 / 50 ETB) or 5 shapes with the short centre cross (70 / 100 ETB). */
export default function PatternGuide({ stake }) {
  const five = Number(stake) >= 70;
  const list = five ? [...PATTERNS, CROSS] : PATTERNS;
  return (
    <div className="pg-wrap">
      <div className="pg-title">Winning Patterns</div>
      <div className={`pg-grid ${five ? 'five' : 'four'}`}>
        {list.map((p) => (
          <Mini key={p.id} cells={p.cells} free={five} />
        ))}
      </div>
      <style>{`
        .pg-wrap { flex: 1; min-width: 0; border-radius: 14px; overflow: hidden; border: 2px solid #3d44a8; background: #131850; display: flex; flex-direction: column; }
        .pg-title { background: #0e8f2f; color: #fff; font-weight: 800; font-size: 19px; text-align: center; padding: 6px 4px; }
        .pg-grid { flex: 1; display: flex; flex-wrap: wrap; justify-content: center; align-content: center; gap: 8px; padding: 8px; }
        .pg-grid.four .pg-mini { width: calc(50% - 8px); max-width: 84px; }
        .pg-grid.five .pg-mini { width: calc(33.3% - 8px); max-width: 76px; }
        .pg-mini {
          display: grid; grid-template-columns: repeat(5, 1fr); gap: 2px;
          background: #131850; padding: 3px; border: 2px solid #ffffff; border-radius: 8px;
        }
        .pg-cell { aspect-ratio: 1; background: #2a2f78; border-radius: 2px; position: relative; display: flex; align-items: center; justify-content: center; }
        .pg-cell.lit { background: #ffffff; }
        .pg-free { font-size: 6px; font-weight: 800; color: #131850; line-height: 1; }
      `}</style>
    </div>
  );
}
