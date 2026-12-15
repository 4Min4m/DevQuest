import { useEffect, useRef, useState } from 'react';
import type { NotebookSession } from '../../game/notebook';
import type { SessionEvent } from '../../game/session';
import type { CellResult } from '../../py/runtime';
import { Button } from '../components/Button';
import './notebook.css';

interface Cell {
  id: number;
  code: string;
  result?: CellResult;
  /** Execution counter shown as In [n]. */
  count?: number;
}

interface Props {
  session: NotebookSession;
  /** Called with the mission events after every run (passed...). */
  onEvents: (events: SessionEvent[]) => void;
}

/** pandas tables come as HTML: keep the markup, drop anything that could run. */
function safeHtml(html: string): string {
  return html.replace(/<script[\s\S]*?<\/script>/gi, '').replace(/\son\w+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '').replace(/javascript:/gi, '');
}

function Output({ result }: { result: CellResult }) {
  return (
    <div className="nb-output">
      {result.stdout && <pre className="nb-stdout">{result.stdout}</pre>}
      {result.stderr && <pre className="nb-stderr">{result.stderr}</pre>}
      {result.error ? (
        <pre className="nb-error">{result.error}</pre>
      ) : result.html ? (
        <div className="nb-html" dangerouslySetInnerHTML={{ __html: safeHtml(result.html) }} />
      ) : (
        result.value !== undefined && <pre className="nb-value">{result.value}</pre>
      )}
      {result.images.map((src, i) => (
        <img key={i} className="nb-image" alt={`Figure ${i + 1}`} src={`data:image/png;base64,${src}`} />
      ))}
    </div>
  );
}

/** A small Jupyter-like notebook: cells of Python run in the mission's namespace. */
export function NotebookPane({ session, onEvents }: Props) {
  const nextId = useRef(1);
  const counter = useRef(0);
  const starters = session.mission.notebook?.cells ?? [];
  const [cells, setCells] = useState<Cell[]>(() => (starters.length ? starters : ['']).map((code) => ({ id: nextId.current++, code: code.replace(/\n$/, '') })));
  const [running, setRunning] = useState<number | null>(null);
  const refs = useRef(new Map<number, HTMLTextAreaElement>());
  const [focus, setFocus] = useState<number | null>(null);

  useEffect(() => {
    if (focus !== null) refs.current.get(focus)?.focus();
  }, [focus]);

  const update = (id: number, patch: Partial<Cell>) => setCells((cs) => cs.map((c) => (c.id === id ? { ...c, ...patch } : c)));

  const run = (id: number, advance: boolean) => {
    const cell = cells.find((c) => c.id === id);
    if (!cell || running !== null) return;
    setRunning(id);
    // Let React paint "running…" before Python takes the main thread.
    setTimeout(async () => {
      const { result, events } = await session.run(cell.code).catch((e: Error) => ({ result: { stdout: '', stderr: '', images: [], error: `Could not load a package: ${e.message}` } as CellResult, events: [] as SessionEvent[] }));
      counter.current++;
      update(id, { result, count: counter.current });
      setRunning(null);
      onEvents(events);
      if (advance) {
        const index = cells.findIndex((c) => c.id === id);
        if (index === cells.length - 1) {
          const fresh = { id: nextId.current++, code: '' };
          setCells((cs) => [...cs, fresh]);
          setFocus(fresh.id);
        } else setFocus(cells[index + 1].id);
      }
    }, 20);
  };

  return (
    <div className="notebook">
      {cells.map((c) => (
        <div key={c.id} className={`nb-cell${running === c.id ? ' running' : ''}`}>
          <div className="nb-prompt" aria-hidden>
            In [{running === c.id ? '*' : (c.count ?? ' ')}]:
          </div>
          <div className="nb-body">
            <textarea
              ref={(el) => {
                if (el) refs.current.set(c.id, el);
                else refs.current.delete(c.id);
              }}
              className="nb-code"
              value={c.code}
              spellCheck={false}
              aria-label={`Code cell ${cells.indexOf(c) + 1}`}
              rows={Math.max(2, c.code.split('\n').length)}
              onChange={(e) => update(c.id, { code: e.target.value })}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && (e.shiftKey || e.ctrlKey || e.metaKey)) {
                  e.preventDefault();
                  run(c.id, e.shiftKey);
                } else if (e.key === 'Tab') {
                  // Indent with four spaces instead of leaving the cell.
                  e.preventDefault();
                  const el = e.currentTarget;
                  const { selectionStart: a, selectionEnd: b } = el;
                  const code = c.code.slice(0, a) + '    ' + c.code.slice(b);
                  update(c.id, { code });
                  requestAnimationFrame(() => el.setSelectionRange(a + 4, a + 4));
                }
              }}
            />
            <div className="nb-actions">
              <Button size="sm" disabled={running !== null} onClick={() => run(c.id, false)} title="Run (Ctrl+Enter); Shift+Enter runs and moves on">
                ▶ Run
              </Button>
              <span className="nb-keys">Ctrl+Enter runs · Shift+Enter runs and moves on</span>
              {cells.length > 1 && (
                <Button size="sm" variant="ghost" onClick={() => setCells((cs) => cs.filter((x) => x.id !== c.id))} aria-label="Delete this cell">
                  ✕
                </Button>
              )}
            </div>
            {c.result && <Output result={c.result} />}
          </div>
        </div>
      ))}
      <Button
        size="sm"
        variant="secondary"
        className="nb-add"
        onClick={() => {
          const fresh = { id: nextId.current++, code: '' };
          setCells((cs) => [...cs, fresh]);
          setFocus(fresh.id);
        }}
      >
        + Code cell
      </Button>
    </div>
  );
}
