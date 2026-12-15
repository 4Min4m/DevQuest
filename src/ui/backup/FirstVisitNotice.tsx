import { Button } from '../components/Button';
import { navigate } from '../router';
import { countEvent } from '../../counter';
import { actions } from '../state';
import './notice.css';

/** "Your progress is saved in this browser": once, after the first command. Bottom-left on desktop, a bottom sheet on phones. */
export function FirstVisitNotice() {
  const done = () => {
    actions().markNoticeSeen();
    countEvent('first-visit-notice-dismissed');
  };
  return (
    <aside className="bk-notice" role="region" aria-labelledby="bk-notice-title">
      <span className="bk-notice__tile" aria-hidden="true">
        ✓
      </span>
      <div className="bk-notice__body">
        <h2 id="bk-notice-title">Your progress is saved in this browser</h2>
        <p>No account needed. Clearing site data or switching browsers starts fresh, so export a backup now and then.</p>
        <div className="bk-notice__actions">
          <Button size="sm" onClick={done}>
            Got it
          </Button>
          <Button
            variant="text"
            size="sm"
            onClick={() => {
              done();
              navigate({ view: 'profile' });
              // The Profile loads on demand: its backup panel scrolls itself into view when the address ends in #backup.
              window.history.replaceState(window.history.state, '', `${window.location.pathname}#backup`);
            }}
          >
            How backups work
          </Button>
        </div>
      </div>
    </aside>
  );
}
