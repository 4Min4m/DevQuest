import { Component, type ReactNode } from 'react';
import { buttonClass, Button } from '../components/Button';
import { ReportLink } from '../ReportLink';
import { describeError, errorRef, isChunkError } from './errorRef';

/**
 * The global error state (design 10, brief 4.11): a page that throws shows this in its place, with "Report this";
 * the header, footer and the rest of the app keep working. It clears itself when the route changes (`resetKey`).
 */
export class ErrorBoundary extends Component<{ children: ReactNode; where: string; resetKey: string }, { error: unknown }> {
  state: { error: unknown } = { error: null };

  static getDerivedStateFromError(error: unknown) {
    return { error: error ?? new Error('unknown error') };
  }

  componentDidUpdate(prev: { resetKey: string }) {
    if (prev.resetKey !== this.props.resetKey && this.state.error) this.setState({ error: null });
  }

  render() {
    return this.state.error ? <ErrorState error={this.state.error} where={this.props.where} /> : this.props.children;
  }
}

export function ErrorState({ error, where }: { error: unknown; where: string }) {
  const reload = () => window.location.reload();
  if (isChunkError(error)) {
    const offline = typeof navigator !== 'undefined' && !navigator.onLine;
    return (
      <section className="dq-state dq-state--error" role="alert">
        <h1 className="dq-state__title">{offline ? 'This page isn’t saved for offline use yet' : 'Opsipelago was updated'}</h1>
        <p className="dq-state__text">
          {offline
            ? 'You’re offline, and this part of Opsipelago was never opened on this device. Reconnect once and it works offline from then on. Your progress is safe.'
            : 'A newer version came out while this page was open. Reload to get it; your progress is safe.'}
        </p>
        <div className="dq-state__actions">
          <Button onClick={reload}>{offline ? 'Try again' : 'Reload the page'}</Button>
          <a className={buttonClass({ variant: 'ghost' })} href="/map">
            Back to the map
          </a>
        </div>
      </section>
    );
  }
  const text = describeError(error);
  const ref = errorRef('app', text);
  return (
    <section className="dq-state dq-state--error" role="alert">
      <h1 className="dq-state__title">This page hit a snag</h1>
      <p className="dq-state__text">That’s on us, not you. Your progress is saved in this browser; reloading usually helps.</p>
      <div className="dq-state__actions">
        <Button onClick={reload}>Reload the page</Button>
        <ReportLink className={buttonClass({ variant: 'ghost' })} label="Report this" context={() => ({ where, error: `ref: ${ref} · ${text}` })} />
      </div>
      <p className="dq-state__ref">ref: {ref}</p>
    </section>
  );
}
