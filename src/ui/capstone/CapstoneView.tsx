import { TerminalLoading } from '../states/Loading';
import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import { loadCapstone } from '../../content/load';
import type { BadgeDef } from '../../game/badges';
import { Capstone, CapstoneEvent, CapstoneSession, packsForCapstone } from '../../game/capstone';
import { browserCapstoneStorage } from '../../game/capstoneStore';
import { loadPacks } from '../../game/packs';
import type { CheckResult } from '../../game/validators';
import { PaneTab, WorkspaceTabs } from '../lesson/WorkspaceTabs';
import { Markdown } from '../Markdown';
import { navigate } from '../router';
import { actions, progressStore } from '../state';
import { levelInfo } from '../../game/progress';
import { projectShare } from '../share/achievementCards';
import { shareRequests } from '../share/shareRequests';
import { TerminalPane } from '../terminal/TerminalPane';
import { assistedStageXp } from '../../game/walkthrough';
import { Walkthrough } from '../lesson/Walkthrough';
import { Button } from '../components/Button';
import { EmptyState } from '../states/EmptyState';
import { Modal } from '../components/Modal';
import { StageList } from './CapstoneList';
import '../exam/examsim.css';
import './capstone.css';

const storage = browserCapstoneStorage();
const plain = (s: string) => s.replace(/`/g, '');

type Loaded = { capstone: Capstone; session: CapstoneSession; resumed: boolean } | { error: string } | null;

/** Load the project, the simulators it needs and the saved machine, if there is one. */
function useCapstone(id: string, generation: number): Loaded {
  const [loaded, setLoaded] = useState<Loaded>(null);
  useEffect(() => {
    let live = true;
    setLoaded(null);
    loadCapstone(id)
      .then((capstone) => loadPacks(packsForCapstone(capstone)).then(() => storage.load(id)).then((saved) => ({ capstone, saved })))
      .then(({ capstone, saved }) => {
        if (!live) return;
        let session: CapstoneSession;
        try {
          session = new CapstoneSession(capstone, saved ?? undefined);
        } catch {
          // A save from an older version of the project that no longer loads: start over.
          session = new CapstoneSession(capstone);
        }
        setLoaded({ capstone, session, resumed: !!saved });
      })
      .catch((e: Error) => live && setLoaded({ error: e.message }));
    return () => {
      live = false;
    };
  }, [id, generation]);
  return loaded;
}

export function CapstoneView({ projectId }: { projectId: string }) {
  const [generation, setGeneration] = useState(0);
  const loaded = useCapstone(projectId, generation);
  if (!loaded) return <TerminalLoading done={['terminal ready']} now="loading the project and your saved machine" />;
  if ('error' in loaded) {
    return (
      <EmptyState cap="off the map" title="Project not found" action={<Button href="/projects">All projects</Button>} />
    );
  }
  return (
    <Project
      key={generation}
      {...loaded}
      onRestart={() => {
        void storage.clear(projectId).then(() => setGeneration((g) => g + 1));
      }}
    />
  );
}

interface ProjectProps {
  capstone: Capstone;
  session: CapstoneSession;
  resumed: boolean;
  onRestart: () => void;
}

function Project({ capstone, session, resumed, onRestart }: ProjectProps) {
  const [, rerender] = useReducer((x: number) => x + 1, 0);
  const [tab, setTab] = useState<PaneTab>('task');
  const [feedback, setFeedback] = useState<CheckResult[] | null>(null);
  const [reward, setReward] = useState<{ xp: number; badges: BadgeDef[] } | null>(null);
  const [confirmRestart, setConfirmRestart] = useState(false);
  /** Bumped when the terminal has to start over (a new stage keeps the machine but clears the screen). */
  const [screen, setScreen] = useState(0);
  const pendingEvents = useRef<CapstoneEvent[]>([]);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  /** Save shortly after the last change: a snapshot is a few megabytes, not something for every keystroke. */
  const save = useCallback(() => {
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => void storage.save(session.snapshot()), 400);
  }, [session]);
  useEffect(
    () => () => {
      if (saveTimer.current) {
        clearTimeout(saveTimer.current);
        void storage.save(session.snapshot());
      }
    },
    [session],
  );

  const handle = useCallback(
    (events: CapstoneEvent[]) => {
      pendingEvents.current.push(...events);
      for (const e of events) {
        if (e.type !== 'stagePassed') continue;
        const stage = capstone.stages[e.stage];
        const xp = session.walkthroughShown ? assistedStageXp(stage.xp) : stage.xp;
        const r = actions().completeCapstoneStage(capstone.id, e.stage, xp, capstone.stages.length);
        setReward({ xp: r.awarded, badges: r.badges });
        setFeedback(null);
        setTab('task');
      }
      save();
      rerender();
    },
    [capstone, session, save],
  );

  const stage = session.current;
  const total = capstone.stages.length;
  const banner =
    `\x1b[1;36m🚢 ${capstone.title}\x1b[0m` +
    (stage ? ` — stage ${session.stage + 1}/${total}: \x1b[1m${stage.title}\x1b[0m\n` : ' — finished\n') +
    (resumed && screen === 0 ? 'Continuing on your saved machine.\n\n' : 'This machine keeps its state through the whole project.\n\n');

  return (
    <div className="workspace interview" data-tab={tab}>
      <WorkspaceTabs tab={tab} onChange={setTab} workLabel="Terminal" lessons={false} />
      <div className="mission-pane cp-pane">
        <header className="cp-head">
          <p className="xs-eyebrow">Project · {session.finished ? 'finished' : `stage ${session.stage + 1} of ${total}`}</p>
          <h1 className="cp-head__title">{capstone.title}</h1>
        </header>
        <StageList
          titles={capstone.stages.map((s) => s.title)}
          done={session.stage + (session.stagePassed ? 1 : 0)}
          current={session.finished || session.stagePassed ? undefined : session.stage}
        />

        {session.stage === 0 && !session.stagePassed && (
          <details className="cp-intro" open>
            <summary>The scenario</summary>
            <Markdown text={capstone.intro} />
          </details>
        )}

        {stage ? (
          <>
            <h2 className="cp-stage__title">{stage.title}</h2>
            <div className="cp-stage__prompt">
              <Markdown text={stage.prompt} />
            </div>
            {session.stagePassed ? (
              <div className="notice success">
                <h3>✓ Stage complete{reward && reward.xp > 0 ? ` · +${reward.xp} XP` : ''}</h3>
                {reward?.badges.map((b) => (
                  <p key={b.id}>
                    {b.icon} <strong>Badge unlocked: {b.title}</strong>
                  </p>
                ))}
                {stage.explain && <Markdown text={stage.explain} />}
                <div className="cp-actions">
                  <Button
                    onClick={() => {
                      session.advance();
                      setReward(null);
                      setScreen((n) => n + 1);
                      save();
                      rerender();
                    }}
                  >
                    {session.stage + 1 < total ? 'Next stage →' : 'Finish the project'}
                  </Button>
                </div>
              </div>
            ) : (
              <>
                {stage.hints.slice(0, session.hintsRevealed).map((h, i) => (
                  <div key={i} className="notice">
                    <Markdown text={`💡 ${h}`} />
                  </div>
                ))}
                {session.walkthroughShown && (
                  <Walkthrough
                    steps={stage.solution}
                    explain={stage.explain}
                    note={`One way to finish this stage on your machine. Type the steps yourself and read what each one prints. The stage still counts, for ${assistedStageXp(stage.xp)} of its ${stage.xp} XP.`}
                  />
                )}
                {feedback && (
                  <div className="notice error">
                    <strong>Not yet:</strong>
                    <ul>
                      {feedback
                        .filter((r) => !r.passed)
                        .map((r, i) => (
                          <li key={i}>
                            <Markdown text={r.message} />
                          </li>
                        ))}
                    </ul>
                  </div>
                )}
                <div className="cp-actions">
                  <Button
                    onClick={() => {
                      const before = session.stage;
                      const v = session.check();
                      if (v.passed) handle([{ type: 'stagePassed', stage: before }]);
                      else {
                        setFeedback(v.results);
                        save();
                      }
                    }}
                  >
                    Check
                  </Button>
                  <Button
                    variant="secondary"
                    disabled={session.hintsRevealed >= stage.hints.length}
                    onClick={() => {
                      session.revealHint();
                      save();
                      rerender();
                    }}
                  >
                    {session.hintsRevealed >= stage.hints.length ? 'No more hints' : `Hint (${stage.hints.length - session.hintsRevealed} left)`}
                  </Button>
                  {session.walkthroughAvailable && (
                    <Button
                      variant="ghost"
                      title="Shows the reference solution for this stage. The stage still counts, for half its XP."
                      onClick={() => {
                        session.showWalkthrough();
                        save();
                        rerender();
                      }}
                    >
                      Stuck? Show walkthrough
                    </Button>
                  )}
                </div>
              </>
            )}
          </>
        ) : (
          <div className="notice success">
            <h3>✓ Project complete</h3>
            <p>Every stage of “{capstone.title}” is done. The machine is still yours: keep exploring it in the terminal, or start over.</p>
            <div className="cp-actions">
              <Button onClick={() => navigate({ view: 'projects' })}>All projects</Button>
              <Button
                variant="secondary"
                onClick={() => {
                  const p = progressStore.getState().progress;
                  const info = { id: capstone.id, title: capstone.title, stages: total, roadmap: capstone.roadmap ?? progressStore.getState().active };
                  shareRequests.open(projectShare(info, { level: levelInfo(p.xp).level, streak: p.streak.current, best: p.streak.best }));
                }}
              >
                Share this project
              </Button>
            </div>
          </div>
        )}

        <div className="cp-footer">
          <Button variant="text" className="cp-restart" onClick={() => setConfirmRestart(true)}>
            Restart the project
          </Button>
        </div>
        <Modal
          open={confirmRestart}
          onClose={() => setConfirmRestart(false)}
          title="Start this project over?"
          actions={
            <>
              <Button variant="ghost" onClick={() => setConfirmRestart(false)}>
                Keep my machine
              </Button>
              <Button onClick={onRestart}>
                Yes, start over
              </Button>
            </>
          }
        >
          <p>The saved machine is deleted. XP you already earned stays.</p>
        </Modal>
      </div>
      <main className="terminal-area">
        <TerminalPane
          key={screen}
          shell={session.shell}
          banner={banner}
          execute={(line) => {
            const { result, events } = session.run(line);
            handle(events);
            return result;
          }}
          onCommand={() => {
            let extra = '';
            for (const e of pendingEvents.current) {
              if (e.type === 'stagePassed') extra += '\n\x1b[1;32m✔ Stage complete!\x1b[0m See the project panel for what comes next.\n\n';
              else extra += `\x1b[33m⚠ ${plain(e.result.message)}\x1b[0m\n`;
            }
            pendingEvents.current = [];
            return extra;
          }}
          onFileSaved={() => {
            handle(session.reevaluate());
            const passed = pendingEvents.current.some((e) => e.type === 'stagePassed');
            pendingEvents.current = [];
            return passed ? '\n\x1b[1;32m✔ Stage complete!\x1b[0m\n\n' : undefined;
          }}
        />
      </main>
    </div>
  );
}
