import { ExamNotice } from './ExamNotice';
import { useCallback, useEffect, useRef, useState } from 'react';
import { loadMissions } from '../../content/load';
import type { BadgeDef } from '../../game/badges';
import { catalogOf } from '../../content/catalog';
import { ExamResult, ExamTask, examsOf, findExam, pickExam, scoreExam } from '../../game/exams';
import { findRoadmap } from '../../game/roadmaps';
import { scoreTask } from '../../game/examScore';
import { formatClock } from '../../game/interview';
import { loadPacks, packsForMissions } from '../../game/packs';
import { MissionSession } from '../../game/session';
import type { Mission } from '../../game/types';
import { PaneTab, WorkspaceTabs } from '../lesson/WorkspaceTabs';
import { Markdown } from '../Markdown';
import { navigate } from '../router';
import { actions, useProgress, useRoadmap } from '../state';
import { TerminalPane } from '../terminal/TerminalPane';
import { ExamReport } from './ExamReport';

type Phase =
  | { kind: 'intro' }
  | { kind: 'loading' }
  | { kind: 'running'; tasks: ExamTask[]; missions: Mission[]; startedAt: number }
  | { kind: 'done'; result: ExamResult; xp: number; badges: BadgeDef[] };

export function ExamView({ examId }: { examId: string }) {
  const def = findExam(examId);
  const { roadmap } = useRoadmap();
  // A borrowed exam draws its tasks from (and names its domains after) its home roadmap.
  const home = def ? findRoadmap(def.roadmap) : roadmap;
  const lessons = catalogOf(home.id);
  const record = useProgress((p) => (def ? p.exams[def.id] : undefined));
  const [phase, setPhase] = useState<Phase>({ kind: 'intro' });

  if (!def || !examsOf(roadmap.id).some((e) => e.id === def.id)) {
    return (
      <div className="locked-screen">
        <h2>Exam not found</h2>
        <a href="#/exams">All exams</a>
      </div>
    );
  }

  // The clock starts once the tasks and the simulators they need are loaded.
  const start = () => {
    setPhase({ kind: 'loading' });
    const tasks = pickExam(def, lessons, Date.now());
    void loadMissions(tasks.map((t) => t.missionId))
      .then((missions) => loadPacks(packsForMissions(missions)).then(() => missions))
      .then((missions) => setPhase({ kind: 'running', tasks, missions, startedAt: Date.now() }));
  };

  if (phase.kind === 'intro' || phase.kind === 'loading') {
    return (
      <div className="interview-intro">
        <h1>🎓 {def.title}</h1>
        <ExamNotice modelledOn={def.modelledOn} />
        <p>{def.description}</p>
        <ul>
          <li>
            <strong>{def.tasks} tasks</strong> in <strong>{def.minutes} minutes</strong>; you pass at <strong>{def.passPercent}%</strong>.
          </li>
          <li>Each task starts on its own machine. Move between tasks freely; their machines keep your work.</li>
          <li>No hints and no feedback while the clock runs: check your own work, as in the certification exams.</li>
          <li>Partial credit: every requirement you meet counts. Destroying something a task says to keep halves that task.</li>
        </ul>
        {record && (
          <p className="muted">
            Your record: best {record.best}%, last {record.last}%, {record.passes}/{record.attempts} passed.
          </p>
        )}
        <div className="actions">
          <button className="primary" disabled={phase.kind === 'loading'} onClick={start}>
            {phase.kind === 'loading' ? 'Preparing the tasks…' : 'Start the exam'}
          </button>
          <button onClick={() => navigate({ view: 'exams' })}>Back</button>
        </div>
      </div>
    );
  }

  if (phase.kind === 'done') {
    return <ExamReport def={def} result={phase.result} xp={phase.xp} badges={phase.badges} roadmap={home} lessons={lessons} onRetry={() => setPhase({ kind: 'intro' })} />;
  }

  return (
    <Sitting
      minutes={def.minutes}
      tasks={phase.tasks}
      missions={phase.missions}
      startedAt={phase.startedAt}
      onFinish={(sessions) => {
        const scores = phase.tasks.map((t, i) => scoreTask(t, phase.missions[i], sessions[i] ?? null));
        const result = scoreExam(def, scores, Math.min(Date.now() - phase.startedAt, def.minutes * 60_000));
        const { xp, badges } = actions().recordExam(def, result);
        setPhase({ kind: 'done', result, xp, badges });
      }}
    />
  );
}

interface SittingProps {
  minutes: number;
  tasks: ExamTask[];
  missions: Mission[];
  startedAt: number;
  onFinish: (sessions: (MissionSession | undefined)[]) => void;
}

/** The exam itself: a clock, the task list and one machine per task. */
function Sitting({ minutes, tasks, missions, startedAt, onFinish }: SittingProps) {
  const [index, setIndex] = useState(0);
  const [flagged, setFlagged] = useState<Set<number>>(new Set());
  const [now, setNow] = useState(Date.now());
  const [tab, setTab] = useState<PaneTab>('task');
  const [confirming, setConfirming] = useState(false);
  /** One machine per task, created when the task is first opened and kept until the end. */
  const sessions = useRef<(MissionSession | undefined)[]>([]);
  const session = (sessions.current[index] ??= new MissionSession(missions[index]));
  const left = minutes * 60_000 - (now - startedAt);
  const finish = useCallback(() => onFinish(sessions.current), [onFinish]);

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(t);
  }, []);
  useEffect(() => {
    if (left <= 0) finish();
  }, [left, finish]);

  const mission = missions[index];
  return (
    <div className="workspace interview" data-tab={tab}>
      <WorkspaceTabs tab={tab} onChange={setTab} workLabel="Terminal" lessons={false} />
      <div className="mission-pane">
        <div className="interview-bar">
          <span>
            Task {index + 1}/{tasks.length}
          </span>
          <span className={`clock${left < 120_000 ? ' urgent' : ''}`} aria-live="off">
            ⏱ {formatClock(left)}
          </span>
        </div>
        <div className="exam-tasks" role="tablist" aria-label="Tasks">
          {tasks.map((t, i) => (
            <button
              key={t.missionId}
              role="tab"
              aria-selected={i === index}
              className={`${i === index ? 'active' : ''}${sessions.current[i] ? ' opened' : ''}`}
              title={`${t.title}${flagged.has(i) ? ' (flagged)' : ''}`}
              onClick={() => setIndex(i)}
            >
              {i + 1}
              {flagged.has(i) && <span aria-label="flagged"> ⚑</span>}
            </button>
          ))}
        </div>
        <h2>{mission.title}</h2>
        <Markdown text={mission.prompt} />
        <div className="actions">
          <button disabled={index === 0} onClick={() => setIndex(index - 1)}>
            ← Previous
          </button>
          <button disabled={index === tasks.length - 1} onClick={() => setIndex(index + 1)}>
            Next →
          </button>
          <button
            aria-pressed={flagged.has(index)}
            onClick={() => {
              const next = new Set(flagged);
              if (next.has(index)) next.delete(index);
              else next.add(index);
              setFlagged(next);
            }}
          >
            {flagged.has(index) ? '⚑ Flagged' : '⚐ Flag for review'}
          </button>
        </div>
        {confirming ? (
          <div className="notice">
            <p>
              Finish now? {tasks.length - sessions.current.filter(Boolean).length} task(s) were never opened and {flagged.size} are flagged. You
              cannot come back.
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
          key={index}
          shell={session.shell}
          banner={`\x1b[1;35m🎓 Exam\x1b[0m — task ${index + 1}/${tasks.length}: \x1b[1m${mission.title}\x1b[0m\nThis task has its own machine. Your work is kept when you switch tasks (the screen is not).\n\n`}
          execute={(line) => session.run(line).result}
          onFileSaved={() => void session.reevaluate()}
        />
      </main>
    </div>
  );
}
