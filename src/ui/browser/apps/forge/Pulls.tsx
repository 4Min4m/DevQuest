import { useState } from 'react';
import { act, ago, Avatar, CommitRow, DiffView, duration, enc, errorText, Label, Link, runState, StatePill, StatusIcon, UserText, type Ctx, type J } from './common';
import { Steps } from './Actions';

export function PullsList({ ctx }: { ctx: Ctx }) {
  const { p } = ctx;
  const slug = p.repo!.slug;
  return (
    <div className="fg-stack">
      <div className="fg-toolbar">
        <span className="fg-grow" />
        <button type="button" className="fg-btn primary" onClick={() => ctx.navigate(`/${slug}/compare`)}>
          New pull request
        </button>
      </div>
      <div className="fg-box">
        <div className="fg-box-head">
          <Link ctx={ctx} to={`/${slug}/pulls`} className={p.state === 'open' ? 'fg-strong' : 'fg-muted'}>
            ⇄ {p.counts.open} Open
          </Link>
          <Link ctx={ctx} to={`/${slug}/pulls?state=closed`} className={p.state === 'closed' ? 'fg-strong' : 'fg-muted'}>
            ✓ {p.counts.closed} Closed
          </Link>
        </div>
        {(p.pulls as J[]).length ? (
          <ul className="fg-list">
            {(p.pulls as J[]).map((r) => (
              <li key={r.number} className="fg-row fg-start">
                <span className={`fg-pr-icon ${r.state === 'open' && r.draft ? 'draft' : r.state}`} aria-label={r.state === 'open' && r.draft ? 'Draft' : r.state}>
                  ⇄
                </span>
                <div className="fg-grow">
                  <Link ctx={ctx} to={`/${slug}/pull/${r.number}`} className="fg-strong">
                    {r.title}
                  </Link>{' '}
                  {r.status && <StatusIcon state={r.status.state} label={`${r.status.passing} / ${r.status.total} checks OK`} />}{' '}
                  {(r.labels as string[]).map((l) => (
                    <Label key={l} name={l} />
                  ))}
                  <div className="fg-muted small">
                    #{r.number} {r.state === 'merged' ? `by ${r.author} was merged ${ago(r.mergedAt, p.now)}` : r.state === 'closed' ? `by ${r.author} was closed ${ago(r.closedAt, p.now)}` : `opened ${ago(r.createdAt, p.now)} by ${r.author}`}
                    {r.draft ? ' · Draft' : ''}
                    {r.review === 'APPROVED' ? ' · Approved' : r.review === 'CHANGES_REQUESTED' ? ' · Changes requested' : r.review === 'REVIEW_REQUIRED' ? ' · Review required' : ''}
                  </div>
                </div>
                {r.comments > 0 && <span className="fg-muted small">💬 {r.comments}</span>}
              </li>
            ))}
          </ul>
        ) : (
          <p className="fg-pad fg-center fg-muted">{p.state === 'open' ? 'There aren’t any open pull requests.' : 'No closed pull requests.'}</p>
        )}
      </div>
    </div>
  );
}

export function Compare({ ctx }: { ctx: Ctx }) {
  const { p, url } = ctx;
  const slug = p.repo!.slug;
  const [form, setForm] = useState(new URL(url).searchParams.get('expand') === '1');
  const [title, setTitle] = useState<string>(p.defaults?.title ?? '');
  const [body, setBody] = useState<string>(p.defaults?.body ?? '');
  const go = (base: string, head: string | null) => ctx.navigate(`/${slug}/compare/${head ? `${enc(base)}...${enc(head)}` : enc(base)}`);
  const create = (draft: boolean) => {
    const r = ctx.call('POST', `/repos/${slug}/pulls`, { title, body, head: p.head, base: p.base, draft });
    if (!r.ok) return ctx.notify(errorText(r));
    ctx.navigate(`/${slug}/pull/${(r.data as J).number}`);
  };
  return (
    <div className="fg-stack">
      <h1 className="fg-h2">{p.state === 'diff' ? 'Open a pull request' : 'Compare changes'}</h1>
      <p className="fg-muted">Choose two branches to see what’s changed or to start a new pull request.</p>
      <div className="fg-box fg-box-head fg-wrap">
        <label className="fg-select">
          <span>base:</span>
          <select aria-label="Base branch" value={p.base} onChange={(e) => go(e.target.value, p.head)}>
            {(p.branches as string[]).map((b) => (
              <option key={b}>{b}</option>
            ))}
          </select>
        </label>
        <span aria-hidden>←</span>
        <label className="fg-select">
          <span>compare:</span>
          <select aria-label="Compare branch" value={p.head ?? ''} onChange={(e) => go(p.base, e.target.value || null)}>
            <option value="">choose a branch</option>
            {(p.branches as string[]).map((b) => (
              <option key={b}>{b}</option>
            ))}
          </select>
        </label>
        {p.state === 'diff' && (p.mergeable ? <span className="fg-ok">✓ Able to merge.</span> : <span className="fg-bad">✕ Can’t automatically merge.</span>)}
      </div>
      {p.state === 'missing' && <div className="fg-banner bad">There isn’t anything to compare: {p.missing} is not a branch of this repository.</div>}
      {p.state === 'identical' && (
        <div className="fg-box fg-pad fg-center">
          <h2 className="fg-h3">There isn’t anything to compare.</h2>
          <p className="fg-muted">
            {p.base} is up to date with all commits from {p.head}.
          </p>
        </div>
      )}
      {p.state === 'diff' &&
        (p.existing ? (
          <div className="fg-banner">
            <span>
              A pull request for these branches already exists:{' '}
              <Link ctx={ctx} to={`/${slug}/pull/${p.existing.number}`} className="fg-strong">
                #{p.existing.number} {p.existing.title}
              </Link>
            </span>
          </div>
        ) : form ? (
          <form
            className="fg-box fg-pad fg-stack"
            aria-label="New pull request"
            onSubmit={(e) => {
              e.preventDefault();
              create(false);
            }}
          >
            <label className="fg-field">
              <span>Title</span>
              <input value={title} onChange={(e) => setTitle(e.target.value)} />
            </label>
            <label className="fg-field">
              <span>Description</span>
              <textarea rows={6} value={body} placeholder="Add a description" onChange={(e) => setBody(e.target.value)} />
            </label>
            <div className="fg-row-end">
              <button type="button" className="fg-btn" onClick={() => create(true)}>
                Create draft pull request
              </button>
              <button type="submit" className="fg-btn primary">
                Create pull request
              </button>
            </div>
          </form>
        ) : (
          <div className="fg-banner">
            <span>Discuss and review the changes in this comparison with others.</span>
            <button type="button" className="fg-btn primary" onClick={() => setForm(true)}>
              Create pull request
            </button>
          </div>
        ))}
      {p.state === 'diff' && (
        <>
          <section className="fg-box" aria-label="Commits">
            <h2 className="fg-h3 fg-pad fg-border-b">
              {(p.commits as J[]).length} commit{(p.commits as J[]).length === 1 ? '' : 's'} · {(p.files as J[]).length} file{(p.files as J[]).length === 1 ? '' : 's'} changed
            </h2>
            <ul className="fg-list">
              {(p.commits as J[]).map((c) => (
                <CommitRow key={c.sha} ctx={ctx} c={c} now={p.now} />
              ))}
            </ul>
          </section>
          <DiffView files={p.files} />
        </>
      )}
    </div>
  );
}

const REVIEW_TEXT: Record<string, string> = { APPROVED: 'approved these changes', CHANGES_REQUESTED: 'requested changes', COMMENTED: 'reviewed', DISMISSED: 'reviewed (dismissed)' };

function ReviewForm({ ctx, onDone }: { ctx: Ctx; onDone: () => void }) {
  const { p } = ctx;
  const [body, setBody] = useState('');
  const [event, setEvent] = useState('COMMENT');
  const own = p.pull.yours;
  return (
    <form
      className="fg-dropdown fg-review"
      aria-label="Review changes"
      onSubmit={(e) => {
        e.preventDefault();
        if (act(ctx, 'POST', `/repos/${p.repo!.slug}/pulls/${p.pull.number}/reviews`, { event, body, commit_id: p.pull.headSha }, 'Your review was submitted.')) onDone();
      }}
    >
      <strong>Finish your review</strong>
      <textarea aria-label="Review comment" rows={4} placeholder="Leave a comment" value={body} onChange={(e) => setBody(e.target.value)} />
      {(
        [
          ['COMMENT', 'Comment', 'Submit general feedback without explicit approval.'],
          ['APPROVE', 'Approve', 'Give your approval to merge these changes.'],
          ['REQUEST_CHANGES', 'Request changes', 'Submit feedback that must be addressed before merging.'],
        ] as const
      ).map(([v, label, help]) => (
        <label key={v} className={`fg-radio${own && v !== 'COMMENT' ? ' disabled' : ''}`}>
          <input type="radio" name="event" value={v} checked={event === v} disabled={own && v !== 'COMMENT'} onChange={() => setEvent(v)} />
          <span>
            <strong>{label}</strong>
            <span className="fg-muted small">{own && v !== 'COMMENT' ? ' Pull request authors can’t approve or request changes on their own pull request.' : ` ${help}`}</span>
          </span>
        </label>
      ))}
      <button type="submit" className="fg-btn primary">
        Submit review
      </button>
    </form>
  );
}

function PullHeader({ ctx }: { ctx: Ctx }) {
  const { p } = ctx;
  const pr = p.pull as J;
  const slug = p.repo!.slug;
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState<string>(pr.title);
  const [review, setReview] = useState(false);
  const tabs: [string, string, number | null][] = [
    ['conversation', 'Conversation', null],
    ['commits', 'Commits', p.counts.commits],
    ['checks', 'Checks', p.counts.checks],
    ['files', 'Files changed', p.counts.files],
  ];
  return (
    <header className="fg-stack fg-pr-head">
      {editing ? (
        <form
          className="fg-row fg-wrap"
          onSubmit={(e) => {
            e.preventDefault();
            if (act(ctx, 'PATCH', `/repos/${slug}/pulls/${pr.number}`, { title })) setEditing(false);
          }}
        >
          <input className="fg-grow fg-input" aria-label="Title" value={title} onChange={(e) => setTitle(e.target.value)} />
          <button type="submit" className="fg-btn">
            Save
          </button>
          <button type="button" className="fg-btn link" onClick={() => setEditing(false)}>
            Cancel
          </button>
        </form>
      ) : (
        <div className="fg-row fg-start">
          <h1 className="fg-h1 fg-grow">
            {pr.title} <span className="fg-muted">#{pr.number}</span>
          </h1>
          {pr.state === 'open' && (
            <button type="button" className="fg-btn small" onClick={() => setEditing(true)}>
              Edit
            </button>
          )}
        </div>
      )}
      <div className="fg-row fg-wrap">
        <StatePill state={pr.state} draft={pr.draft} />
        <span className="fg-muted">
          <strong>{pr.state === 'merged' ? pr.mergedBy : pr.author}</strong>{' '}
          {pr.state === 'merged' ? 'merged' : 'wants to merge'} {p.counts.commits} commit{p.counts.commits === 1 ? '' : 's'} into <code className="fg-branch">{pr.base}</code> from <code className="fg-branch">{pr.head}</code>
          {pr.state === 'merged' ? ` ${ago(pr.mergedAt, p.now)}` : ''}
        </span>
      </div>
      <div className="fg-tabs-row">
        <nav className="fg-tabs" role="tablist" aria-label="Pull request">
          {tabs.map(([id, label, n]) => (
            <button key={id} type="button" role="tab" aria-selected={p.tab === id} className={p.tab === id ? 'active' : ''} onClick={() => ctx.navigate(`/${slug}/pull/${pr.number}${id === 'conversation' ? '' : '/' + id}`)}>
              {label} {n !== null && <span className="fg-counter">{n}</span>}
            </button>
          ))}
        </nav>
        <span className="fg-diffstat small">
          <span className="add">+{p.counts.additions}</span> <span className="del">−{p.counts.deletions}</span>
        </span>
        {pr.state === 'open' && (
          <div className="fg-rel">
            <button type="button" className="fg-btn primary small" aria-expanded={review} onClick={() => setReview(!review)}>
              Review changes ▾
            </button>
            {review && <ReviewForm ctx={ctx} onDone={() => setReview(false)} />}
          </div>
        )}
      </div>
    </header>
  );
}

function CheckRow({ ctx, ch }: { ctx: Ctx; ch: J }) {
  const text =
    ch.bucket === 'expected'
      ? 'Expected — Waiting for status to be reported'
      : ch.bucket === 'pending'
        ? 'In progress — This check has started...'
        : ch.bucket === 'pass'
          ? `Successful in ${duration((ch.completedAt ?? 0) - (ch.startedAt ?? 0))}`
          : ch.bucket === 'skipping'
            ? 'Skipped'
            : ch.bucket === 'cancel'
              ? 'Cancelled'
              : `Failing after ${duration((ch.completedAt ?? 0) - (ch.startedAt ?? 0))}`;
  return (
    <li className="fg-row">
      <StatusIcon state={ch.bucket} />
      <span className="fg-grow">
        <strong>
          {ch.workflow ? `${ch.workflow} / ` : ''}
          {ch.name}
          {ch.event ? ` (${ch.event})` : ''}
        </strong>{' '}
        <span className="fg-muted small">{text}</span>
      </span>
      {ch.required && <span className="fg-label">Required</span>}
      {ch.url && (
        <Link ctx={ctx} to={ch.url} className="small">
          Details
        </Link>
      )}
    </li>
  );
}

function MergeBox({ ctx }: { ctx: Ctx }) {
  const { p } = ctx;
  const pr = p.pull as J;
  const m = p.merge as J;
  const slug = p.repo!.slug;
  const [method, setMethod] = useState<'merge' | 'squash' | 'rebase'>('merge');
  const [confirm, setConfirm] = useState(false);
  const [bypass, setBypass] = useState(false);
  const preset = m.methods[method] as J | null;
  const [title, setTitle] = useState('');
  const [message, setMessage] = useState('');
  const checks = m.checks as J[];
  const count = (b: string) => checks.filter((c) => c.bucket === b).length;
  const failing = count('fail') + count('cancel');
  const pending = count('pending') + count('expected');
  const head = failing ? 'Some checks were not successful' : pending ? 'Some checks haven’t completed yet' : checks.length ? 'All checks have passed' : null;
  const summary = [failing && `${failing} failing`, pending && `${pending} ${count('expected') ? 'expected or ' : ''}in progress`, count('skipping') && `${count('skipping')} skipped`, count('pass') && `${count('pass')} successful`].filter(Boolean).join(', ');
  const canMerge = m.allowed || (bypass && m.adminBypass);
  const methodLabel = { merge: 'Merge pull request', squash: 'Squash and merge', rebase: 'Rebase and merge' }[method];
  const open = () => {
    setTitle(preset?.title ?? '');
    setMessage(preset?.message ?? '');
    setConfirm(true);
  };
  const merge = () => {
    const body: J = { merge_method: method, sha: m.headSha, ...(bypass ? { admin: true } : {}) };
    if (method !== 'rebase') Object.assign(body, { commit_title: title, commit_message: message });
    if (act(ctx, 'PUT', `/repos/${slug}/pulls/${pr.number}/merge`, body)) setConfirm(false);
  };
  const reviewLine =
    m.review === 'APPROVED'
      ? ['ok', 'Changes approved', 'The required reviews have been given.']
      : m.review === 'CHANGES_REQUESTED'
        ? ['bad', 'Changes requested', 'A reviewer requested changes on this pull request.']
        : m.review === 'REVIEW_REQUIRED'
          ? ['bad', 'Review required', `At least ${m.rule?.requiredApprovals ?? 1} approving review${(m.rule?.requiredApprovals ?? 1) === 1 ? ' is' : 's are'} required by reviewers with write access.`]
          : null;
  return (
    <section className="fg-box fg-merge" aria-label="Merge">
      {pr.draft && (
        <div className="fg-merge-sec">
          <StatusIcon state="expected" label="Draft" />
          <div className="fg-grow">
            <strong>This pull request is still a work in progress</strong>
            <div className="fg-muted small">Draft pull requests cannot be merged.</div>
          </div>
          <button type="button" className="fg-btn" onClick={() => act(ctx, 'PATCH', `/repos/${slug}/pulls/${pr.number}`, { draft: false })}>
            Ready for review
          </button>
        </div>
      )}
      {reviewLine && (
        <div className="fg-merge-sec">
          <StatusIcon state={reviewLine[0] === 'ok' ? 'success' : 'failure'} label={reviewLine[1]} />
          <div>
            <strong>{reviewLine[1]}</strong>
            <div className="fg-muted small">{reviewLine[2]}</div>
          </div>
        </div>
      )}
      {head && (
        <div className="fg-merge-sec fg-col">
          <div className="fg-row">
            <StatusIcon state={failing ? 'failure' : pending ? 'pending' : 'success'} label={head} />
            <div>
              <strong>{head}</strong>
              <div className="fg-muted small">{summary} checks</div>
            </div>
          </div>
          <ul className="fg-list fg-checks">
            {checks.map((ch) => (
              <CheckRow key={`${ch.name}-${ch.runId}-${ch.jobId}`} ctx={ctx} ch={ch} />
            ))}
          </ul>
        </div>
      )}
      <div className="fg-merge-sec fg-col">
        {m.status === 'DIRTY' ? (
          <div>
            <strong className="fg-bad">This branch has conflicts that must be resolved</strong>
            <div className="fg-muted small">Resolve them in the terminal: merge {pr.base} into {pr.head}, fix the files, commit and push.</div>
          </div>
        ) : m.status === 'BEHIND' ? (
          <div>
            <strong>This branch is out-of-date with the base branch</strong>
            <div className="fg-muted small">Merge the latest changes from {pr.base} into this branch (in the terminal) before merging.</div>
          </div>
        ) : m.allowed ? (
          <div>
            <strong className="fg-ok">{m.status === 'UNSTABLE' ? 'This branch can be merged, but some checks were not successful' : 'No conflicts with base branch'}</strong>
            <div className="fg-muted small">Merging can be performed automatically.</div>
          </div>
        ) : (
          <div>
            <strong className="fg-bad">Merging is blocked</strong>
            {(m.reasons as string[]).map((r) => (
              <div key={r} className="fg-muted small">
                {r}
              </div>
            ))}
          </div>
        )}
        {m.adminBypass && (
          <label className="fg-check">
            <input type="checkbox" checked={bypass} onChange={(e) => setBypass(e.target.checked)} /> Merge without waiting for requirements to be met (bypass rules)
          </label>
        )}
        {confirm ? (
          <form
            className="fg-stack"
            aria-label="Confirm merge"
            onSubmit={(e) => {
              e.preventDefault();
              merge();
            }}
          >
            {method !== 'rebase' && (
              <>
                <label className="fg-field">
                  <span>Commit message</span>
                  <input value={title} onChange={(e) => setTitle(e.target.value)} />
                </label>
                <label className="fg-field">
                  <span>Extended description</span>
                  <textarea rows={4} value={message} onChange={(e) => setMessage(e.target.value)} />
                </label>
              </>
            )}
            <div className="fg-row">
              <button type="submit" className="fg-btn primary">
                Confirm {method === 'merge' ? 'merge' : method === 'squash' ? 'squash and merge' : 'rebase and merge'}
              </button>
              <button type="button" className="fg-btn" onClick={() => setConfirm(false)}>
                Cancel
              </button>
            </div>
          </form>
        ) : (
          <div className="fg-row fg-wrap">
            <div className="fg-split">
              <button type="button" className={`fg-btn${canMerge ? ' primary' : ''}`} disabled={!canMerge || pr.draft} onClick={open}>
                {methodLabel}
              </button>
              <select aria-label="Merge method" value={method} onChange={(e) => setMethod(e.target.value as typeof method)}>
                <option value="merge">Create a merge commit</option>
                <option value="squash">Squash and merge</option>
                <option value="rebase">Rebase and merge</option>
              </select>
            </div>
            {m.autoMerge && <span className="fg-muted small">Auto-merge is enabled ({m.autoMerge}).</span>}
          </div>
        )}
      </div>
    </section>
  );
}

function Timeline({ ctx }: { ctx: Ctx }) {
  const { p } = ctx;
  const pr = p.pull as J;
  const slug = p.repo!.slug;
  return (
    <ol className="fg-timeline">
      {(p.timeline as J[]).map((ev, i) => {
        if (ev.kind === 'opened' || ev.kind === 'comment' || (ev.kind === 'review' && ev.body))
          return (
            <li key={i} className="fg-event fg-comment">
              <Avatar user={ev.user} />
              <div className="fg-box fg-grow">
                <div className={`fg-box-head small${ev.kind === 'review' ? ` ${ev.state === 'APPROVED' ? 'ok' : ev.state === 'CHANGES_REQUESTED' ? 'bad' : ''}` : ''}`}>
                  <strong>{ev.user}</strong>&nbsp;
                  <span className="fg-muted">
                    {ev.kind === 'review' ? REVIEW_TEXT[ev.state] ?? 'reviewed' : 'commented'} {ago(ev.at, p.now)}
                    {ev.kind === 'review' && ev.stale && ev.state === 'APPROVED' ? ' · Outdated' : ''}
                  </span>
                  {ev.kind === 'opened' && pr.author === ev.user && <span className="fg-label">Author</span>}
                </div>
                <div className="fg-pad">
                  <UserText text={ev.body ?? ''} />
                </div>
              </div>
            </li>
          );
        if (ev.kind === 'review')
          return (
            <li key={i} className="fg-event">
              <StatusIcon state={ev.state === 'APPROVED' ? 'success' : ev.state === 'CHANGES_REQUESTED' ? 'failure' : 'skipped'} label={REVIEW_TEXT[ev.state]} />
              <span>
                <strong>{ev.user}</strong> {REVIEW_TEXT[ev.state] ?? 'reviewed'} <span className="fg-muted">{ago(ev.at, p.now)}</span>
                {ev.stale && ev.state === 'APPROVED' ? <span className="fg-muted"> · Outdated</span> : null}
              </span>
            </li>
          );
        if (ev.kind === 'commit')
          return (
            <li key={i} className="fg-event">
              <span className="fg-dot" aria-hidden>
                ◦
              </span>
              <span className="fg-grow fg-ellipsis">
                <Avatar user={ev.user} /> <Link ctx={ctx} to={`/${slug}/commit/${ev.commit.sha}`}>{ev.commit.headline}</Link>
              </span>
              {ev.commit.status && <StatusIcon state={ev.commit.status.state} />}
              <Link ctx={ctx} to={`/${slug}/commit/${ev.commit.sha}`} className="fg-sha">
                {ev.commit.short}
              </Link>
            </li>
          );
        if (ev.kind === 'merged')
          return (
            <li key={i} className="fg-event">
              <span className="fg-pr-icon merged" aria-hidden>
                ⇄
              </span>
              <span>
                <strong>{ev.user}</strong> merged commit{' '}
                <Link ctx={ctx} to={`/${slug}/commit/${ev.sha}`} className="fg-sha">
                  {String(ev.sha).slice(0, 7)}
                </Link>{' '}
                into <code className="fg-branch">{ev.base}</code> <span className="fg-muted">{ago(ev.at, p.now)}</span>
              </span>
            </li>
          );
        return (
          <li key={i} className="fg-event">
            <span className="fg-pr-icon closed" aria-hidden>
              ⇄
            </span>
            <span>
              <strong>{ev.user}</strong> closed this <span className="fg-muted">{ago(ev.at, p.now)}</span>
            </span>
          </li>
        );
      })}
    </ol>
  );
}

function Conversation({ ctx }: { ctx: Ctx }) {
  const { p } = ctx;
  const pr = p.pull as J;
  const slug = p.repo!.slug;
  const [comment, setComment] = useState('');
  return (
    <div className="fg-pr-body">
      <div className="fg-grow fg-stack">
        <Timeline ctx={ctx} />
        {pr.state === 'merged' && (
          <div className="fg-box fg-merge-sec">
            <span className="fg-pr-icon merged" aria-hidden>
              ⇄
            </span>
            <div className="fg-grow">
              <strong>Pull request successfully merged and closed</strong>
              <div className="fg-muted small">{pr.headExists ? `You’re all set — the ${pr.head} branch can be safely deleted.` : `The ${pr.head} branch has been deleted.`}</div>
            </div>
            {pr.headDeletable && (
              <button type="button" className="fg-btn" onClick={() => act(ctx, 'DELETE', `/repos/${slug}/git/refs/heads/${enc(pr.head)}`, undefined, `Branch ${pr.head} deleted.`)}>
                Delete branch
              </button>
            )}
          </div>
        )}
        {p.merge && <MergeBox ctx={ctx} />}
        <form
          className="fg-box fg-pad fg-stack"
          aria-label="Add a comment"
          onSubmit={(e) => {
            e.preventDefault();
            if (act(ctx, 'POST', `/repos/${slug}/issues/${pr.number}/comments`, { body: comment })) setComment('');
          }}
        >
          <textarea aria-label="Comment" rows={4} placeholder="Leave a comment" value={comment} onChange={(e) => setComment(e.target.value)} />
          <div className="fg-row-end">
            {pr.state === 'open' && (
              <button type="button" className="fg-btn" onClick={() => act(ctx, 'PATCH', `/repos/${slug}/pulls/${pr.number}`, { state: 'closed' }, 'Pull request closed.')}>
                Close pull request
              </button>
            )}
            {pr.state === 'closed' && (
              <button type="button" className="fg-btn" onClick={() => act(ctx, 'PATCH', `/repos/${slug}/pulls/${pr.number}`, { state: 'open' })}>
                Reopen pull request
              </button>
            )}
            <button type="submit" className="fg-btn primary" disabled={!comment.trim()}>
              Comment
            </button>
          </div>
        </form>
      </div>
      <aside className="fg-pr-side">
        <section>
          <h2 className="fg-h4">Reviewers</h2>
          {(pr.reviewers as J[]).length ? (
            <ul className="fg-plain">
              {(pr.reviewers as J[]).map((r) => (
                <li key={r.user} className="fg-row">
                  <Avatar user={r.user} /> <span className="fg-grow">{r.user}</span>
                  <span className="fg-muted small">{r.state === 'REQUESTED' ? 'Awaiting review' : r.state === 'APPROVED' ? '✓ Approved' : r.state === 'CHANGES_REQUESTED' ? '± Changes requested' : 'Commented'}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="fg-muted small">No reviews</p>
          )}
        </section>
        <section>
          <h2 className="fg-h4">Labels</h2>
          {(pr.labels as string[]).length ? (pr.labels as string[]).map((l) => <Label key={l} name={l} />) : <p className="fg-muted small">None yet</p>}
        </section>
      </aside>
    </div>
  );
}

function Checks({ ctx }: { ctx: Ctx }) {
  const { p } = ctx;
  const slug = p.repo!.slug;
  const runs = p.runs as J[];
  const first = runs.flatMap((r) => (r.jobs as J[]).map((j) => ({ run: r, job: j })));
  const [sel, setSel] = useState<number | null>(null);
  const cur = first.find((x) => x.job.id === sel) ?? first.find((x) => x.job.conclusion === 'failure') ?? first[0];
  if (!runs.length) return <p className="fg-box fg-pad fg-muted">No checks have run on this pull request’s head commit.</p>;
  return (
    <div className="fg-checks-page">
      <nav className="fg-box fg-checks-nav" aria-label="Checks">
        {runs.map((r) => (
          <div key={r.id}>
            <div className="fg-h4 fg-pad-s">
              <StatusIcon state={runState(r)} /> {r.workflow}
              <span className="fg-muted small"> on: {r.event}</span>
            </div>
            {(r.jobs as J[]).map((j) => (
              <button key={j.id} type="button" className={`fg-nav-item${cur?.job.id === j.id ? ' active' : ''}`} aria-current={cur?.job.id === j.id} onClick={() => setSel(j.id)}>
                <StatusIcon state={runState(j)} /> {j.name}
                {j.required && <span className="fg-label">Required</span>}
              </button>
            ))}
          </div>
        ))}
      </nav>
      {cur && (
        <section className="fg-box fg-grow fg-logs-box" aria-label={`${cur.job.name} job`}>
          <div className="fg-box-head fg-wrap">
            <div className="fg-grow">
              <h2 className="fg-h3">{cur.job.name}</h2>
              <div className="fg-muted small">
                {cur.job.status === 'completed' ? `${cur.job.conclusion === 'success' ? 'succeeded' : cur.job.conclusion === 'failure' ? 'failed' : cur.job.conclusion} ${duration(cur.job.durationMs)}` : cur.job.status === 'queued' ? 'queued' : 'in progress'}
              </div>
            </div>
            <Link ctx={ctx} to={`/${slug}/actions/runs/${cur.run.id}/job/${cur.job.id}`} className="small">
              View in Actions
            </Link>
            {cur.run.canRerunFailed && (
              <button type="button" className="fg-btn small" onClick={() => act(ctx, 'POST', `/repos/${slug}/actions/runs/${cur.run.id}/rerun-failed-jobs`, undefined, 'Re-running failed jobs.')}>
                Re-run failed jobs
              </button>
            )}
            {cur.run.canRerun && (
              <button type="button" className="fg-btn small" onClick={() => act(ctx, 'POST', `/repos/${slug}/actions/runs/${cur.run.id}/rerun`, undefined, 'Re-running all jobs.')}>
                Re-run all jobs
              </button>
            )}
          </div>
          <Steps job={cur.job} />
        </section>
      )}
    </div>
  );
}

export function Pull({ ctx }: { ctx: Ctx }) {
  const { p } = ctx;
  return (
    <div className="fg-stack">
      <PullHeader ctx={ctx} />
      {p.tab === 'conversation' && <Conversation ctx={ctx} />}
      {p.tab === 'commits' && (
        <ul className="fg-box fg-list">
          {(p.commits as J[]).map((c) => (
            <CommitRow key={c.sha} ctx={ctx} c={c} now={p.now} />
          ))}
        </ul>
      )}
      {p.tab === 'checks' && <Checks ctx={ctx} />}
      {p.tab === 'files' && <DiffView files={p.files} />}
    </div>
  );
}
