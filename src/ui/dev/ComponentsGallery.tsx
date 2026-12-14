import { ReactNode, useEffect, useState } from 'react';
import type { Theme } from '../../storage';
import { Button, ButtonSize, ButtonVariant, Card, createToastStore, Modal, Tabs, ToastRegion, ToastView, Tone } from '../components';
import type { Toast } from '../components';
import { progressStore } from '../state';
import { setPageTheme, THEME_LABEL } from '../theme';
import './gallery.css';

/**
 * `/dev/components` (step 122): every component of design/handoff/components.md in every state, in either theme.
 * Only the dev server shows it: App.tsx loads this module behind `import.meta.env.DEV`, so a production build
 * leaves it out (check-bundle.mjs fails if `dq-gallery` reaches dist/).
 */
const VARIANTS: ButtonVariant[] = ['primary', 'secondary', 'ghost', 'text'];
const SIZES: ButtonSize[] = ['lg', 'md', 'sm'];
const TONES: Tone[] = ['warning', 'basecamp', 'devops', 'cloud', 'sre', 'platform', 'ml'];

function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section id={id} className="dq-gallery__section" aria-labelledby={`${id}-h`}>
      <h2 id={`${id}-h`}>{title}</h2>
      {children}
    </section>
  );
}

const Row = ({ label, children }: { label: string; children: ReactNode }) => (
  <div className="dq-gallery__row">
    <span className="dq-gallery__label">{label}</span>
    <div className="dq-gallery__items">{children}</div>
  </div>
);

const STATIC_TOASTS: Toast[] = [
  { id: -1, variant: 'info', title: 'Progress saved', body: 'On this device.', leaving: false },
  { id: -2, variant: 'success', title: '+40 XP', body: 'Boss defeated within par.', leaving: false },
  { id: -3, variant: 'share', title: 'Nice run. Share it?', body: 'Make a card of this badge.', leaving: false, action: { label: 'Make card', onClick: () => {} } },
  { id: -4, variant: 'offline', title: "You're offline", body: 'Lessons you opened still work.', leaving: false },
];

export function ComponentsGallery() {
  const [theme, setTheme] = useState<Theme>(() => progressStore.getState().settings.theme);
  useEffect(() => {
    setPageTheme(theme);
  }, [theme]);
  // Leaving the gallery puts the stored theme back (the gallery's switch is never saved).
  useEffect(() => () => setPageTheme(progressStore.getState().settings.theme), []);

  const [loading, setLoading] = useState(false);
  const [tab, setTab] = useState<'lesson' | 'terminal' | 'console'>('terminal');
  const [consoleTab, setConsoleTab] = useState<'cluster' | 'metrics' | 'cloud' | 'gitops'>('cluster');
  const [selected, setSelected] = useState(1);
  const [toastStore] = useState(() => createToastStore());
  const [modal, setModal] = useState<'none' | 'dialog' | 'moment'>('none');
  const [closedBy, setClosedBy] = useState('');

  return (
    <main className="dq-gallery">
      <header className="dq-gallery__head">
        <div>
          <p className="dq-gallery__kicker">Development only · not in the production build</p>
          <h1>Components</h1>
          <p>Every component of <code>design/handoff/components.md</code>, in every state. Built only from tokens.</p>
        </div>
        <div role="radiogroup" aria-label="Theme" className="dq-gallery__themes">
          {(['system', 'dark', 'light'] as Theme[]).map((t) => (
            <Button key={t} variant={theme === t ? 'primary' : 'secondary'} size="sm" role="radio" aria-checked={theme === t} onClick={() => setTheme(t)}>
              {THEME_LABEL[t]}
            </Button>
          ))}
        </div>
      </header>

      <nav className="dq-gallery__toc" aria-label="Components">
        {[
          ['button', 'Button'],
          ['card', 'Card'],
          ['tabs', 'Tabs'],
          ['toast', 'Toast'],
          ['modal', 'Modal / sheet'],
        ].map(([id, t]) => (
          <a key={id} href={`#${id}`}>
            {t}
          </a>
        ))}
      </nav>

      <Section id="button" title="1 · Button">
        {VARIANTS.map((v) => (
          <Row key={v} label={v}>
            {SIZES.map((s) => (
              <Button key={s} variant={v} size={s}>
                Start mission
              </Button>
            ))}
            <Button variant={v} disabled>
              Disabled
            </Button>
            <Button variant={v} loading>
              Checking
            </Button>
          </Row>
        ))}
        <Row label="context">
          {TONES.map((t) => (
            <Button key={t} variant="context" tone={t}>
              {t === 'warning' ? 'Start exam' : `Fight ${t} boss`}
            </Button>
          ))}
        </Row>
        <Row label="loading toggle">
          <Button loading={loading} onClick={() => setLoading(true)} data-testid="load-btn">
            Run check
          </Button>
          <Button variant="text" onClick={() => setLoading(false)}>
            Reset
          </Button>
        </Row>
        <Row label="link">
          <Button href="/map" variant="secondary">
            Back to the map
          </Button>
        </Row>
      </Section>

      <Section id="card" title="2 · Card">
        <div className="dq-gallery__grid">
          <Card>
            <h3>Default</h3>
            <p>A static card.</p>
          </Card>
          {[1, 2].map((n) => (
            <Card key={n} selected={selected === n} onClick={() => setSelected(n)}>
              <h3>Interactive {n}</h3>
              <p>{selected === n ? 'Selected.' : 'Hover or click me.'}</p>
            </Card>
          ))}
          <Card locked lockedReason="Opens after Linux basics">
            <h3>Locked</h3>
            <p>Fog over the trail.</p>
          </Card>
        </div>
      </Section>

      <Section id="tabs" title="3 · Tabs">
        <Row label="mission (md)">
          <Tabs
            label="Mission panes"
            value={tab}
            onChange={setTab}
            idPrefix="g-mission"
            items={[
              { id: 'lesson', label: 'Lesson' },
              { id: 'terminal', label: 'Terminal' },
              { id: 'console', label: 'Console', updated: true },
            ]}
          />
          <p id={`g-mission-panel-${tab}`} role="tabpanel" aria-labelledby={`g-mission-tab-${tab}`}>
            Showing: {tab}
          </p>
        </Row>
        <Row label="console (sm)">
          <Tabs
            label="Console views"
            tone="console"
            size="sm"
            value={consoleTab}
            onChange={setConsoleTab}
            items={[
              { id: 'cluster', label: 'Cluster' },
              { id: 'metrics', label: 'Metrics', updated: true },
              { id: 'cloud', label: 'Cloud' },
              { id: 'gitops', label: 'GitOps' },
            ]}
          />
        </Row>
      </Section>

      <Section id="toast" title="4 · Toast">
        <div className="dq-gallery__stack">
          {STATIC_TOASTS.map((t) => (
            <ToastView key={t.id} toast={t} />
          ))}
        </div>
        <Row label="live">
          <Button variant="secondary" size="sm" onClick={() => toastStore.show({ variant: 'info', title: 'Progress saved', body: 'On this device.' })}>
            Show info
          </Button>
          <Button variant="secondary" size="sm" onClick={() => toastStore.show({ variant: 'success', title: '+40 XP', body: 'Mission complete.' })}>
            Show success
          </Button>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => toastStore.show({ variant: 'share', title: 'Nice run. Share it?', action: { label: 'Make card', onClick: () => setClosedBy('toast action') } })}
          >
            Show share (stays)
          </Button>
          <Button variant="secondary" size="sm" onClick={() => toastStore.show({ variant: 'offline', title: "You're offline", body: 'Lessons you opened still work.' })}>
            Show offline
          </Button>
        </Row>
        <ToastRegion store={toastStore} />
      </Section>

      <Section id="modal" title="5 · Modal / sheet">
        <Row label="open">
          <Button variant="secondary" onClick={() => setModal('dialog')}>
            Open dialog
          </Button>
          <Button variant="context" tone="platform" onClick={() => setModal('moment')}>
            Play a moment
          </Button>
          <span className="dq-gallery__note" aria-live="polite">
            {closedBy && `Closed by: ${closedBy}`}
          </span>
        </Row>
        <Modal
          open={modal === 'dialog'}
          onClose={() => {
            setModal('none');
            setClosedBy('Esc or scrim');
          }}
          title="Reset this mission?"
          actions={
            <>
              <Button
                variant="ghost"
                onClick={() => {
                  setModal('none');
                  setClosedBy('Cancel');
                }}
              >
                Cancel
              </Button>
              <Button
                onClick={() => {
                  setModal('none');
                  setClosedBy('Reset');
                }}
              >
                Reset
              </Button>
            </>
          }
        >
          <p>The machine goes back to how the mission started. Your XP and badges stay.</p>
        </Modal>
        <Modal
          kind="moment"
          open={modal === 'moment'}
          onClose={() => {
            setModal('none');
            setClosedBy('moment skipped or timed out');
          }}
          title="Level 4"
        >
          <p>You reached Level 4: Trailblazer.</p>
        </Modal>
      </Section>
    </main>
  );
}
