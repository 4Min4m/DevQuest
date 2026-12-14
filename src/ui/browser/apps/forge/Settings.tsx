import { useState } from 'react';
import { act, ago, enc, Link, type Ctx, type J } from './common';

function General({ ctx }: { ctx: Ctx }) {
  const { p } = ctx;
  return (
    <div className="fg-stack">
      <h2 className="fg-h2 fg-border-b">General</h2>
      <label className="fg-field">
        <span>Repository name</span>
        <input readOnly value={p.name} aria-describedby="fg-name-help" />
        <span id="fg-name-help" className="fg-muted small">
          Renaming repositories is not simulated.
        </span>
      </label>
      <div className="fg-field">
        <span>Default branch</span>
        <div className="fg-muted">
          <code className="fg-branch">{p.defaultBranch}</code> — the base branch for pull requests and code commits.
        </div>
      </div>
    </div>
  );
}

function Rules({ ctx }: { ctx: Ctx }) {
  const { p } = ctx;
  const slug = p.repo!.slug;
  return (
    <div className="fg-stack">
      <div className="fg-row fg-border-b">
        <h2 className="fg-h2 fg-grow">Branch protection rules</h2>
        <button type="button" className="fg-btn" onClick={() => ctx.navigate(`/${slug}/settings/branch_protection_rules/new`)}>
          Add rule
        </button>
      </div>
      <p className="fg-muted">Define branch protection rules to disable force pushing, prevent branches from being deleted, and optionally require status checks before merging.</p>
      {(p.rules as J[]).length ? (
        <ul className="fg-box fg-list">
          {(p.rules as J[]).map((r) => (
            <li key={r.branch} className="fg-row fg-wrap">
              <div className="fg-grow">
                <code className="fg-branch">{r.branch}</code>
                <div className="fg-muted small">
                  {[
                    r.requirePullRequest && `Pull request${r.requiredApprovals ? ` + ${r.requiredApprovals} approval${r.requiredApprovals === 1 ? '' : 's'}` : ''}`,
                    r.requiredChecks.length && `Checks: ${r.requiredChecks.join(', ')}`,
                    r.strict && 'Up to date',
                    r.enforceAdmins && 'Includes administrators',
                  ]
                    .filter(Boolean)
                    .join(' · ') || 'No restrictions'}
                </div>
              </div>
              <button type="button" className="fg-btn small" onClick={() => ctx.navigate(`/${slug}/settings/branch_protection_rules/${enc(r.branch)}`)}>
                Edit
              </button>
              <button type="button" className="fg-btn small danger" onClick={() => act(ctx, 'DELETE', `/repos/${slug}/branches/${enc(r.branch)}/protection`, undefined, `Branch protection rule for ${r.branch} deleted.`)}>
                Delete
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="fg-box fg-pad fg-center">No branch protection rules defined yet.</p>
      )}
    </div>
  );
}

function RuleForm({ ctx }: { ctx: Ctx }) {
  const { p } = ctx;
  const slug = p.repo!.slug;
  const r = p.rule as J;
  const [branch, setBranch] = useState<string>(r.branch || p.repo!.defaultBranch || '');
  const [pr, setPr] = useState<boolean>(r.requirePullRequest);
  const [approvals, setApprovals] = useState<number>(r.requiredApprovals);
  const [stale, setStale] = useState<boolean>(r.dismissStaleReviews);
  const [checksOn, setChecksOn] = useState<boolean>(r.requiredChecks.length > 0 || r.strict);
  const [strict, setStrict] = useState<boolean>(r.strict);
  const [checks, setChecks] = useState<string[]>(r.requiredChecks);
  const [add, setAdd] = useState('');
  const [admins, setAdmins] = useState<boolean>(r.enforceAdmins);
  const save = () => {
    const body = {
      required_status_checks: checksOn ? { strict, contexts: checks } : null,
      enforce_admins: admins,
      required_pull_request_reviews: pr ? { required_approving_review_count: approvals, dismiss_stale_reviews: stale } : null,
      restrictions: null,
    };
    if (act(ctx, 'PUT', `/repos/${slug}/branches/${enc(branch)}/protection`, body, p.editing ? 'Branch protection rule updated.' : 'Branch protection rule created.')) ctx.navigate(`/${slug}/settings/branches`);
  };
  const addCheck = (name: string) => {
    const n = name.trim();
    if (n && !checks.includes(n)) setChecks([...checks, n]);
    setAdd('');
  };
  const known = (p.knownChecks as string[]).filter((c) => !checks.includes(c));
  return (
    <form
      className="fg-stack fg-rule"
      aria-label="Branch protection rule"
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
    >
      <h2 className="fg-h2 fg-border-b">{p.editing ? `Edit ${p.editing} protection` : 'New branch protection rule'}</h2>
      <label className="fg-field">
        <span>Branch name pattern</span>
        {p.editing ? (
          <input readOnly value={branch} />
        ) : (
          <select value={branch} onChange={(e) => setBranch(e.target.value)}>
            {(p.branches as string[]).map((b) => (
              <option key={b}>{b}</option>
            ))}
          </select>
        )}
      </label>
      <h3 className="fg-h4">Protect matching branches</h3>
      <label className="fg-check">
        <input type="checkbox" checked={pr} onChange={(e) => setPr(e.target.checked)} />
        <span>
          <strong>Require a pull request before merging</strong>
          <span className="fg-muted small"> All commits must be made to a non-protected branch and submitted via a pull request.</span>
        </span>
      </label>
      {pr && (
        <div className="fg-indent fg-stack">
          <label className="fg-field fg-inline">
            <span>Required number of approvals before merging</span>
            <select value={approvals} onChange={(e) => setApprovals(Number(e.target.value))}>
              {[0, 1, 2, 3, 4, 5, 6].map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          </label>
          <label className="fg-check">
            <input type="checkbox" checked={stale} onChange={(e) => setStale(e.target.checked)} />
            <span>
              <strong>Dismiss stale pull request approvals when new commits are pushed</strong>
            </span>
          </label>
        </div>
      )}
      <label className="fg-check">
        <input type="checkbox" checked={checksOn} onChange={(e) => setChecksOn(e.target.checked)} />
        <span>
          <strong>Require status checks to pass before merging</strong>
          <span className="fg-muted small"> Choose which status checks must pass before branches can be merged into a branch that matches this rule.</span>
        </span>
      </label>
      {checksOn && (
        <div className="fg-indent fg-stack">
          <label className="fg-check">
            <input type="checkbox" checked={strict} onChange={(e) => setStrict(e.target.checked)} />
            <span>
              <strong>Require branches to be up to date before merging</strong>
            </span>
          </label>
          <div className="fg-row fg-wrap">
            <input className="fg-input fg-grow" aria-label="Search for status checks" list="fg-known-checks" placeholder="Search for status checks in the last week for this repository" value={add} onChange={(e) => setAdd(e.target.value)} onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                addCheck(add);
              }
            }} />
            <datalist id="fg-known-checks">
              {known.map((c) => (
                <option key={c} value={c} />
              ))}
            </datalist>
            <button type="button" className="fg-btn" onClick={() => addCheck(add)}>
              Add check
            </button>
          </div>
          {known.length > 0 && (
            <div className="fg-muted small">
              Found in the last week:{' '}
              {known.map((c) => (
                <button key={c} type="button" className="fg-btn small" onClick={() => addCheck(c)}>
                  + {c}
                </button>
              ))}
            </div>
          )}
          <ul className="fg-box fg-list" aria-label="Required status checks">
            {checks.length ? (
              checks.map((c) => (
                <li key={c} className="fg-row">
                  <span className="fg-grow">{c}</span>
                  <button type="button" className="fg-icon danger" aria-label={`Remove ${c}`} onClick={() => setChecks(checks.filter((x) => x !== c))}>
                    ✕
                  </button>
                </li>
              ))
            ) : (
              <li className="fg-row fg-muted">No required checks</li>
            )}
          </ul>
        </div>
      )}
      <label className="fg-check">
        <input type="checkbox" checked={admins} onChange={(e) => setAdmins(e.target.checked)} />
        <span>
          <strong>Do not allow bypassing the above settings</strong>
          <span className="fg-muted small"> The above settings will apply to administrators and custom roles with the "bypass branch protections" permission.</span>
        </span>
      </label>
      <div className="fg-row">
        <button type="submit" className="fg-btn primary">
          {p.editing ? 'Save changes' : 'Create'}
        </button>
        <Link ctx={ctx} to={`/${slug}/settings/branches`}>
          Cancel
        </Link>
      </div>
    </form>
  );
}

/** Secrets (names only, values are never shown again) or variables (values shown). */
function Store({ ctx, kind }: { ctx: Ctx; kind: 'secrets' | 'variables' }) {
  const { p } = ctx;
  const slug = p.repo!.slug;
  const rows = (kind === 'secrets' ? p.secrets : p.variables) as J[];
  const [edit, setEdit] = useState<{ name: string; value: string; isNew: boolean } | null>(null);
  const one = kind === 'secrets' ? 'secret' : 'variable';
  const save = () => {
    if (!edit) return;
    const name = edit.name.trim().toUpperCase();
    if (!/^[A-Z_][A-Z0-9_]*$/.test(name) || name.startsWith('GITHUB_')) return ctx.notify(`${one === 'secret' ? 'Secret' : 'Variable'} names can only contain alphanumeric characters ([a-z], [A-Z], [0-9]) or underscores (_), must not start with a number or GITHUB_.`);
    const base = `/repos/${slug}/actions/${kind}`;
    const ok =
      kind === 'secrets'
        ? act(ctx, 'PUT', `${base}/${name}`, { value: edit.value }, edit.isNew ? 'Repository secret added.' : 'Repository secret updated.')
        : edit.isNew
          ? act(ctx, 'POST', base, { name, value: edit.value }, 'Repository variable added.')
          : act(ctx, 'PATCH', `${base}/${name}`, { value: edit.value }, 'Repository variable updated.');
    if (ok) setEdit(null);
  };
  return (
    <div className="fg-stack">
      <div className="fg-row fg-border-b">
        <h2 className="fg-h2 fg-grow">Actions {kind}</h2>
        <button type="button" className="fg-btn primary" onClick={() => setEdit({ name: '', value: '', isNew: true })}>
          New repository {one}
        </button>
      </div>
      <p className="fg-muted">
        {kind === 'secrets'
          ? 'Secrets are encrypted and are used for sensitive data. Anyone with collaborator access can use them in workflows as ${{ secrets.NAME }}; their values cannot be read back.'
          : 'Variables are shown as plain text and are used for non-sensitive configuration: ${{ vars.NAME }} in workflows.'}
      </p>
      {edit && (
        <form
          className="fg-box fg-pad fg-stack"
          aria-label={edit.isNew ? `New ${one}` : `Update ${one}`}
          onSubmit={(e) => {
            e.preventDefault();
            save();
          }}
        >
          <label className="fg-field">
            <span>Name</span>
            <input value={edit.name} readOnly={!edit.isNew} placeholder="YOUR_SECRET_NAME" onChange={(e) => setEdit({ ...edit, name: e.target.value })} />
          </label>
          <label className="fg-field">
            <span>{kind === 'secrets' ? 'Secret' : 'Value'}</span>
            <textarea rows={3} value={edit.value} onChange={(e) => setEdit({ ...edit, value: e.target.value })} />
          </label>
          <div className="fg-row">
            <button type="submit" className="fg-btn primary">
              {edit.isNew ? `Add ${one}` : `Update ${one}`}
            </button>
            <button type="button" className="fg-btn" onClick={() => setEdit(null)}>
              Cancel
            </button>
          </div>
        </form>
      )}
      <section className="fg-box" aria-label={`Repository ${kind}`}>
        <h3 className="fg-h4 fg-pad fg-border-b">Repository {kind}</h3>
        {rows.length ? (
          <ul className="fg-list">
            {rows.map((s) => (
              <li key={s.name} className="fg-row fg-wrap">
                <code className="fg-grow">{s.name}</code>
                {kind === 'variables' && <code className="fg-muted fg-ellipsis">{s.value}</code>}
                <span className="fg-muted small">Updated {ago(s.updatedAt, p.now)}</span>
                <button type="button" className="fg-icon" aria-label={`Update ${s.name}`} onClick={() => setEdit({ name: s.name, value: kind === 'variables' ? s.value : '', isNew: false })}>
                  ✎
                </button>
                <button type="button" className="fg-icon danger" aria-label={`Delete ${s.name}`} onClick={() => act(ctx, 'DELETE', `/repos/${slug}/actions/${kind}/${s.name}`, undefined, `${one === 'secret' ? 'Secret' : 'Variable'} deleted.`)}>
                  🗑
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="fg-pad fg-muted">This repository has no {kind}.</p>
        )}
      </section>
      {kind === 'secrets' &&
        (p.environments as J[]).map((env) => (
          <section key={env.name} className="fg-box" aria-label={`Environment ${env.name}`}>
            <h3 className="fg-h4 fg-pad fg-border-b">Environment: {env.name}</h3>
            <ul className="fg-list">
              {(env.secrets as J[]).map((s) => (
                <li key={s.name} className="fg-row">
                  <code className="fg-grow">{s.name}</code>
                  <span className="fg-muted small">Updated {ago(s.updatedAt, p.now)}</span>
                </li>
              ))}
              {!(env.secrets as J[]).length && <li className="fg-row fg-muted">No secrets</li>}
            </ul>
          </section>
        ))}
    </div>
  );
}

export function Settings({ ctx }: { ctx: Ctx }) {
  const { p } = ctx;
  const slug = p.repo!.slug;
  const isRule = /\/settings\/branch_protection_rules\//.test(ctx.url);
  return (
    <div className="fg-settings">
      <nav className="fg-settings-nav" aria-label="Settings">
        {(p.sections as J[]).map((s) => (
          <Link key={s.id} ctx={ctx} to={`/${slug}/settings${s.path}`} className={`fg-nav-item${p.section === s.id ? ' active' : ''}`}>
            {s.title}
          </Link>
        ))}
      </nav>
      <div className="fg-grow">
        {p.section === 'general' && <General ctx={ctx} />}
        {p.section === 'branches' && (isRule ? <RuleForm ctx={ctx} /> : <Rules ctx={ctx} />)}
        {p.section === 'secrets' && <Store ctx={ctx} kind="secrets" />}
        {p.section === 'variables' && <Store ctx={ctx} kind="variables" />}
      </div>
    </div>
  );
}
