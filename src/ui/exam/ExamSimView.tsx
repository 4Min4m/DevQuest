import { ExamNotice } from './ExamNotice';
import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import { loadExamSim } from '../../content/load';
import type { BadgeDef } from '../../game/badges';
import { browserStorage } from '../../game/capstoneStore';
import { ExamSim, ExamSimResult, ExamSimSession, ExamSimSnapshot, packsForExamSim } from '../../game/examSim';
import { formatClock } from '../../game/interview';
import { loadPacks } from '../../game/packs';
import { PaneTab, WorkspaceTabs } from '../lesson/WorkspaceTabs';
import { Markdown } from '../Markdown';
import { navigate } from '../router';
import { actions, useProgress } from '../state';
import { TerminalPane } from '../terminal/TerminalPane';
import { ExamHistory } from './ExamHistory';
import { ExamSimReport } from './ExamSimReport';

const storage = browserStorage<ExamSimSnapshot>('exam-sims', (s) => s.examId);

type Phase =
  | { kind: 'loading' }
  | { kind: 'error'; message: string }
  | { kind: 'intro'; exam: ExamSim; saved: ExamSimSnapshot | null }
  | { kind: 'preparing'; exam: ExamSim }
  | { kind: 'running'; exam: ExamSim; session: ExamSimSession; resumed: boolean }
  | { kind: 'done'; exam: ExamSim; result: ExamSimResult; xp: number; badges: BadgeDef[] };

/** Let the browser paint ("Preparing the clusters…") before the heavy, synchronous build. */
const nextFrame = () => new Promise<void>((r) => setTimeout(r, 30));

export function ExamSimView({ examId }: { examId: string }) {
  const [phase, setPhase] = useState<Phase>({ kind: 'loading' });
  const record = useProgress((p) => p.exams[examId]);

  useEffect(() => {
    let live = true;
    loadExamSim(examId)
      .then((exam) => loadPacks(packsForExamSim(exam)).then(() => storage.load(examId)).then((saved) => live && setPhase({ kind: 'intro', exam, saved })))
      .catch((e: Error) => live && setPhase({ kind: 'error', message: e.message }));
    return () => {
      live = false;
    };
  }, [examId]);

  const finish = useCallback(
    (exam: ExamSim, session: ExamSimSession) => {
      const result = session.finish();
      const { xp, badges } = actions().recordExam(exam, result);
      void storage.clear(exam.id);
      setPhase({ kind: 'done', exam, result, xp, badges });
    },
    [setPhase],
  );

  if (phase.kind === 'loading') return <div className="loading-screen">Loading the exam…</div>;
  if (phase.kind === 'error') {
    return (
      <div className="locked-screen">
        <h2>Exam not found</h2>
        <a href="#/exams">All exams</a>
      </div>
    );
  }
  if (phase.kind === 'done') {
    return <ExamSimReport exam={phase.exam} result={phase.result} xp={phase.xp} badges={phase.badges} onRetry={() => setPhase({ kind: 'intro', exam: phase.exam, saved: null })} />;
  }
  if (phase.kind === 'running') {
    return <Sitting key={phase.session.startedAt} exam={phase.exam} session={phase.session} resumed={phase.resumed} onFinish={() => finish(phase.exam, phase.session)} />;
  }

  const exam = phase.exam;
  const saved = phase.kind === 'intro' ? phase.saved : null;
  const savedLeft = saved ? exam.minutes * 60_000 - (Date.now() - saved.startedAt) : 0;
  const start = (snapshot: ExamSimSnapshot | null) => {
    setPhase({ kind: 'preparing', exam });
    void nextFrame().then(() => {
      let session: ExamSimSession;
      try {
        session = new ExamSimSession(exam, snapshot ?? undefined);
      } catch {
        // A save from an older version of the exam that no longer loads: start over.
        session = new ExamSimSession(exam);
        snapshot = null;
      }
      if (snapshot && session.remaining() <= 0) return finish(exam, session);
      if (!snapshot) void storage.save(session.snapshot());
      setPhase({ kind: 'running', exam, session, resumed: !!snapshot });
    });
  };
  return (
    <div className="interview-intro exam-sim-intro">
      <h1>🧪 {exam.title}</h1>
      <p className="muted">
        <strong>{exam.tasks.length} tasks</strong> · <strong>{exam.minutes} minutes</strong> · pass
        at <strong>{exam.passPercent}%</strong>
      </p>
      <ExamNotice modelledOn={exam.modelledOn} />
      <Markdown text={exam.intro} />
      {record && (
        <>
          <p className="muted">
            Your record: best {record.best}%, last {record.last}%, {record.passes}/{record.attempts} passed.
          </p>
          <ExamHistory record={record} passPercent={exam.passPercent} />
        </>
      )}
      {phase.kind === 'preparing' && <p className="notice">Preparing the clusters and their nodes… this takes a few seconds.</p>}
      <div className="actions">
        {saved && savedLeft > 0 ? (
          <>
            <button className="primary" disabled={phase.kind === 'preparing'} onClick={() => start(saved)}>
              Resume the sitting ({formatClock(savedLeft)} left)
            </button>
            <button disabled={phase.kind === 'preparing'} onClick={() => void storage.clear(exam.id).then(() => start(null))}>
              Start over
            </button>
          </>
        ) : saved ? (
          <button className="primary" disabled={phase.kind === 'preparing'} onClick={() => start(saved)}>
            Time ran out on your saved sitting: see its result
          </button>
        ) : (
          <button className="primary" disabled={phase.kind === 'preparing'} onClick={() => start(null)}>
            {phase.kind === 'preparing' ? 'Preparing…' : 'Start the exam'}
          </button>
        )}
        <button onClick={() => navigate({ view: 'exams' })}>Back</button>
      </div>
    </div>
  );
}

interface SittingProps {
  exam: ExamSim;
  session: ExamSimSession;
  resumed: boolean;
  onFinish: () => void;
}

/** The sitting: the clock, the task list and one terminal on the exam workstation. */
function Sitting({ exam, session, resumed, onFinish }: SittingProps) {
  const [, rerender] = useReducer((x: number) => x + 1, 0);
  const [index, setIndex] = useState(0);
  const [tab, setTab] = useState<PaneTab>('task');
  const [now, setNow] = useState(Date.now());
  const [confirming, setConfirming] = useState(false);
  const [copied, setCopied] = useState(false);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const finished = useRef(false);
  const left = session.remaining(now);
  const task = exam.tasks[index];
  /** Score once; a pending save must not bring a finished sitting back. */
  const finish = useCallback(() => {
    if (finished.current) return;
    finished.current = true;
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = null;
    onFinish();
  }, [onFinish]);

  /** Save shortly after the last change: a snapshot holds every cluster and its nodes. */
  const save = useCallback(() => {
    if (finished.current) return;
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => void storage.save(session.snapshot()), 600);
  }, [session]);
  useEffect(
    () => () => {
      if (saveTimer.current && !finished.current) {
        clearTimeout(saveTimer.current);
        void storage.save(session.snapshot());
      }
    },
    [session],
  );
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(t);
  }, []);
  useEffect(() => {
    if (left <= 0) finish();
  }, [left, finish]);

  const toggleFlag = () => {
    if (session.flagged.has(task.id)) session.flagged.delete(task.id);
    else session.flagged.add(task.id);
    save();
    rerender();
  };
  const useContextLine = task.context ? `kubectl config use-context ${task.context}` : '';
  const copy = () => {
    void navigator.clipboard?.writeText(useContextLine).then(
      () => {
        setCopied(true);
        setTimeout(() => setCopied(false), 1200);
      },
      () => undefined,
    );
  };
  const contexts = (exam.initialState.kubeClusters ?? []).map((c) => c.context);
  const banner =
    `\x1b[1;35m🧪 ${exam.title}\x1b[0m\n` +
    (resumed ? 'Continuing your saved sitting.\n' : `One workstation, clusters ${contexts.join(', ')}: switch context for each task (kubectl config use-context NAME).\n`) +
    (contexts.length ? `Nodes: ssh <node-name>, e.g. ssh ${contexts[0]}-node1. ` : '') +
    'Answers go to ~/answers/.\n\n';

  return (
    <div className="workspace interview exam-sim" data-tab={tab}>
      <WorkspaceTabs tab={tab} onChange={setTab} workLabel="Terminal" lessons={false} />
      <div className="mission-pane">
        <div className="interview-bar">
          <span>
            Task {index + 1}/{exam.tasks.length}
          </span>
          <span className={`clock${left < 10 * 60_000 ? ' urgent' : ''}`} aria-live="off">
            ⏱ {formatClock(Math.max(0, left))}
          </span>
        </div>
        <div className="exam-tasks" role="tablist" aria-label="Tasks">
          {exam.tasks.map((t, i) => (
            <button
              key={t.id}
              role="tab"
              aria-selected={i === index}
              className={i === index ? 'active' : ''}
              title={`${t.title} · ${t.weight}%${session.flagged.has(t.id) ? ' (flagged)' : ''}`}
              onClick={() => setIndex(i)}
            >
              {i + 1}
              {session.flagged.has(t.id) && <span aria-label="flagged"> ⚑</span>}
            </button>
          ))}
        </div>
        <h2>{task.title}</h2>
        <p className="sim-task-meta">
          <span className="sim-chip">Weight {task.weight}%</span>
          <span className="sim-chip">{task.domain}</span>
          {task.context && (
            <span className="sim-context">
              Context <code>{task.context}</code>{' '}
              <button className="link-button" onClick={copy} title={useContextLine}>
                {copied ? 'copied ✓' : 'copy use-context'}
              </button>
            </span>
          )}
        </p>
        <Markdown text={task.prompt} />
        <div className="actions">
          <button disabled={index === 0} onClick={() => setIndex(index - 1)}>
            ← Previous
          </button>
          <button disabled={index === exam.tasks.length - 1} onClick={() => setIndex(index + 1)}>
            Next →
          </button>
          <button aria-pressed={session.flagged.has(task.id)} onClick={toggleFlag}>
            {session.flagged.has(task.id) ? '⚑ Flagged' : '⚐ Flag for review'}
          </button>
        </div>
        <details className="sim-notes">
          <summary>Notes</summary>
          <textarea
            aria-label="Notes"
            value={session.notes}
            placeholder="Scratch pad: kept with your sitting, not scored."
            onChange={(e) => {
              session.notes = e.target.value;
              save();
              rerender();
            }}
          />
        </details>
        {confirming ? (
          <div className="notice">
            <p>
              Finish now with {formatClock(Math.max(0, left))} left? {session.flagged.size} task(s) are flagged. You cannot come back.
            </p>
            <div className="actions">
              <button className="primary" onClick={finish}>
                Yes, finish and score
              </button>
              <button onClick={() => setConfirming(false)}>Keep working</button>
            </div>
          </div>
        ) : (
          <div className="actions">
            <button className="primary" onClick={() => setConfirming(true)}>
              Finish exam
            </button>
          </div>
        )}
      </div>
      <main className="terminal-area">
        <TerminalPane
          shell={session.shell}
          banner={banner}
          execute={(line) => {
            const r = session.run(line);
            save();
            return r;
          }}
          onFileSaved={save}
        />
      </main>
    </div>
  );
}
