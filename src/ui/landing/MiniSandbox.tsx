import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { routePath } from '../router';
import { Button } from '../components/Button';
import { ConsolePanel, EventList, PodGrid, ResourceCard } from '../components/Console';
import { TerminalFrame, TerminalInput, TerminalLine, TerminalLog } from '../components/Terminal';
import type { ClusterView, MiniSandbox as Engine } from './miniEngine';

/** The demo's own help (the simulator's `help` lists every command; this is the short tour). */
export const DEMO_HELP: TerminalLine[] = [
  { kind: 'system', text: 'Try these (all simulated):' },
  { kind: 'system', text: '  kubectl get pods' },
  { kind: 'system', text: '  kubectl scale deploy web --replicas=4' },
  { kind: 'system', text: '  kubectl delete pod <name>' },
  { kind: 'system', text: 'Any other command of the simulator works too: ls, docker ps, kubectl describe ...' },
];


const MAX_LINES = 80;
/** Wall-clock pause between simulated seconds while pods start or stop. */
const STEP_MS = 600;
const MAX_STEPS = 20;

type Phase = 'idle' | 'loading' | 'ready' | 'failed';

/** Loaded on the first sign of intent (pointer over it, focus, a tap): the simulator is a big download. */
let enginePromise: Promise<Engine> | undefined;
const loadEngine = () => (enginePromise ??= import('./miniEngine').then((m) => m.startMiniSandbox()));

export function MiniSandbox({ welcome }: { welcome: TerminalLine[] }) {
  const [phase, setPhaseState] = useState<Phase>('idle');
  // The handlers read the phase from a ref: a tap and a focus can arrive in the same render.
  const phaseRef = useRef<Phase>('idle');
  const setPhase = (p: Phase) => {
    phaseRef.current = p;
    setPhaseState(p);
  };
  const [lines, setLines] = useState<TerminalLine[]>(welcome);
  const [input, setInput] = useState('');
  const [view, setView] = useState<ClusterView | null>(null);
  const engine = useRef<Engine | null>(null);
  const queued = useRef<string | null>(null);
  const logBox = useRef<HTMLDivElement>(null);
  const steps = useRef<ReturnType<typeof setTimeout>>();

  const append = (more: TerminalLine[]) => setLines((l) => [...l, ...more].slice(-MAX_LINES));

  const settle = (n = 0) => {
    clearTimeout(steps.current);
    const e = engine.current;
    if (!e || n >= MAX_STEPS || !e.view().settling) return;
    steps.current = setTimeout(() => {
      e.tick();
      setView(e.view());
      settle(n + 1);
    }, STEP_MS);
  };

  const exec = (raw: string) => {
    const line = raw.trim();
    if (!line) return;
    if (line === 'clear') return setLines([]);
    if (line === 'help') return append([{ kind: 'command', text: line }, ...DEMO_HELP]);
    const e = engine.current;
    if (!e) {
      queued.current = line;
      start();
      return;
    }
    append([{ kind: 'command', text: line }, ...e.run(line)]);
    setView(e.view());
    settle();
  };

  const start = () => {
    if (phaseRef.current === 'ready' || phaseRef.current === 'loading') return;
    setPhase('loading');
    loadEngine().then(
      (e) => {
        engine.current = e;
        setView(e.view());
        setPhase('ready');
      },
      () => {
        enginePromise = undefined;
        setPhase('failed');
        append([{ kind: 'error', text: 'The simulator could not be loaded. Check the connection, or open the full sandbox.' }]);
      },
    );
  };

  // A command typed or tapped while the simulator loaded runs as soon as it is there.
  useEffect(() => {
    if (phase !== 'ready' || !queued.current) return;
    const line = queued.current;
    queued.current = null;
    exec(line);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase]);

  useEffect(() => () => clearTimeout(steps.current), []);

  useLayoutEffect(() => {
    const body = logBox.current?.querySelector('.dq-term__body');
    if (body) body.scrollTop = body.scrollHeight;
  }, [lines]);

  const firstRunning = view?.pods.find((p) => p.state === 'Running')?.name;
  const chips = ['kubectl get pods', 'kubectl scale deploy web --replicas=4', ...(firstRunning ? [`kubectl delete pod ${firstRunning}`] : []), 'help'];
  const pods = view?.pods ?? [{ state: 'empty' as const }, { state: 'empty' as const }];
  const status = !view ? 'pending' : view.ready === view.want ? 'ready' : 'pending';

  return (
    <div className="dq-mini" onPointerEnter={start} onFocusCapture={start} onTouchStart={start}>
      <TerminalFrame title="Field terminal · practice-1" busy={phase === 'loading'}>
        <div ref={logBox} className="dq-mini__log">
          <TerminalLog lines={lines} />
        </div>
        <TerminalInput
          value={input}
          onChange={setInput}
          running={phase === 'loading' && queued.current !== null}
          hint="type help"
          onSubmit={(v) => {
            setInput('');
            exec(v);
          }}
        />
      </TerminalFrame>
      <div className="dq-mini__chips" role="group" aria-label="Suggested commands">
        {chips.map((c) => (
          <button key={c} type="button" className="dq-mini__chip" onClick={() => exec(c)}>
            {c}
          </button>
        ))}
      </div>
      <ConsolePanel id="kube">
        <ResourceCard title="deployment/web" status={status} statusText={view ? `${view.ready}/${view.want} ready` : phase === 'loading' ? 'starting…' : 'not started'}>
          <PodGrid pods={pods} />
          {view ? <EventList events={view.events} /> : <p className="dq-mini__note">The cluster starts when you type or tap a command.</p>}
        </ResourceCard>
      </ConsolePanel>
      <Button variant="text" size="sm" href={routePath({ view: 'sandbox' })}>
        Open the full sandbox
      </Button>
    </div>
  );
}
