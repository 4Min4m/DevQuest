/** Page models for Actions: workflow runs, one run, one job's steps and logs. Only what the clock has revealed. */
import { blobText } from '../../git/ops';
import { commitTree } from '../../git/repo';
import { jobState, runEnd, runState } from '../../forge';
import type { CiJob, CiRun } from '../../forge/types';
import { parseWorkflow } from '../github';
import { defaultBranch, ruleFor, type RepoCtx } from './common';
import { repoHeader } from './code';

type J = Record<string, unknown>;

export function jobJson(job: CiJob, now: number, withLogs: boolean): J {
  const s = jobState(job, now);
  const done = s.status === 'completed';
  return {
    id: job.id,
    name: job.name,
    key: job.key,
    status: s.status,
    conclusion: done ? s.conclusion ?? null : null,
    startedAt: job.startedAt !== undefined && job.startedAt <= now ? job.startedAt : null,
    durationMs: done && job.startedAt !== undefined && job.completedAt !== undefined ? job.completedAt - job.startedAt : job.startedAt !== undefined && job.startedAt <= now ? now - job.startedAt : null,
    needs: job.needs,
    labels: job.labels ?? [],
    environment: job.environment ?? null,
    waiting: job.status === 'stuck' ? `Waiting for a runner to pick up this job... (no runner with the labels: ${(job.labels ?? []).join(', ')})` : null,
    steps: job.steps
      .filter((st) => st.startedAt <= now || done)
      .map((st) => {
        const finished = st.completedAt <= now;
        return {
          name: st.name,
          status: finished ? 'completed' : 'in_progress',
          conclusion: finished ? st.status : null,
          durationMs: finished ? st.completedAt - st.startedAt : now - st.startedAt,
          ...(withLogs ? { log: finished ? st.log : st.log.slice(0, Math.max(0, Math.floor((now - st.startedAt) / 500))) } : {}),
        };
      }),
  };
}

export function runJson(c: RepoCtx, run: CiRun, withJobs = false): J {
  const s = runState(run, c.now);
  const annotations: J[] = [];
  if (run.error) annotations.push({ level: 'failure', job: null, message: run.error });
  for (const j of run.jobs) {
    const js = jobState(j, c.now);
    if (js.status === 'completed' && j.status === 'failure') {
      const err = j.steps.flatMap((st) => st.log.filter((l) => l.startsWith('##[error]'))).pop();
      if (err) annotations.push({ level: 'failure', job: j.name, jobId: j.id, message: err.replace('##[error]', '') });
    }
    if (j.status === 'stuck') annotations.push({ level: 'warning', job: j.name, jobId: j.id, message: 'Waiting for a runner to pick up this job...' });
  }
  return {
    id: run.id,
    number: run.number,
    attempt: run.attempt,
    workflow: run.workflow,
    file: run.file,
    event: run.event,
    branch: run.branch,
    tag: run.tag ?? null,
    sha: run.sha,
    title: run.title,
    actor: run.actor,
    createdAt: run.createdAt,
    status: s.status,
    conclusion: s.status === 'completed' ? s.conclusion ?? null : null,
    durationMs: Math.max(0, Math.min(c.now, runEnd(run)) - run.createdAt),
    pr: run.pr ?? null,
    inputs: run.inputs ?? null,
    error: run.error ?? null,
    ...(withJobs
      ? {
          jobs: run.jobs.map((j) => jobJson(j, c.now, false)),
          annotations,
          artifacts: s.status === 'completed' ? Object.entries(run.artifacts).map(([name, files]) => ({ name, files: Object.keys(files).length })) : [],
          canRerun: s.status === 'completed' && !run.error,
          canRerunFailed: s.status === 'completed' && !run.error && s.conclusion !== 'success',
        }
      : {}),
  };
}

/** The workflows on the default branch, with their manual-run inputs. */
export function workflowsOf(c: RepoCtx): J[] {
  const tip = c.remote.heads[defaultBranch(c.remote)];
  if (!tip) return [];
  const out: J[] = [];
  for (const [path, e] of Object.entries(commitTree(c.remote, tip))) {
    if (!/^\.github\/workflows\/[^/]+\.ya?ml$/.test(path)) continue;
    const wf = parseWorkflow(path, blobText(c.remote, e.sha));
    if ('error' in wf) {
      out.push({ file: path, name: path, error: wf.error, dispatch: null });
      continue;
    }
    const on = wf.on;
    const cfg = typeof on === 'string' ? (on === 'workflow_dispatch' ? {} : undefined) : Array.isArray(on) ? (on.includes('workflow_dispatch') ? {} : undefined) : on && typeof on === 'object' && 'workflow_dispatch' in on ? on.workflow_dispatch ?? {} : undefined;
    const inputs = cfg?.inputs && typeof cfg.inputs === 'object' ? Object.entries(cfg.inputs as Record<string, J>).map(([name, d]) => ({ name, description: d?.description ?? '', required: !!d?.required, default: d?.default ?? null, type: d?.type ?? 'string', options: Array.isArray(d?.options) ? d.options : null })) : [];
    out.push({ file: path, name: wf.name, error: null, dispatch: cfg === undefined ? null : { inputs } });
  }
  return out.sort((a, b) => String(a.name).localeCompare(String(b.name)));
}

export function actionsPage(c: RepoCtx, q: URLSearchParams): J {
  const wf = q.get('workflow');
  let runs = [...c.repo.runs].sort((a, b) => b.createdAt - a.createdAt || b.id - a.id);
  if (wf) runs = runs.filter((r) => r.file === wf || r.file.endsWith(`/${wf}`));
  for (const [k, field] of [['event', 'event'], ['branch', 'branch']] as const) {
    const v = q.get(k);
    if (v) runs = runs.filter((r) => r[field] === v);
  }
  const status = q.get('status');
  if (status) runs = runs.filter((r) => {
    const s = runState(r, c.now);
    return status === s.status || status === s.conclusion;
  });
  return {
    page: 'actions',
    title: `Workflow runs · ${c.slug}`,
    repo: repoHeader(c, 'actions'),
    workflow: wf,
    filters: { event: q.get('event'), branch: q.get('branch'), status },
    workflows: workflowsOf(c),
    branches: Object.keys(c.remote.heads).sort(),
    runs: runs.slice(0, 50).map((r) => runJson(c, r)),
    total: runs.length,
  };
}

export function runPage(c: RepoCtx, run: CiRun): J {
  return { page: 'run', title: `${run.title} · ${c.slug}@${run.sha.slice(0, 7)}`, repo: repoHeader(c, 'actions'), run: runJson(c, run, true), live: runState(run, c.now).status !== 'completed' };
}

export function jobPage(c: RepoCtx, run: CiRun, job: CiJob): J {
  const required = run.pr ? (ruleFor(c, run.pr.base)?.requiredChecks ?? []).includes(job.name) : false;
  return {
    page: 'job',
    title: `${job.name} · ${run.title} · ${c.slug}`,
    repo: repoHeader(c, 'actions'),
    run: runJson(c, run, true),
    job: { ...jobJson(job, c.now, true), required },
    live: jobState(job, c.now).status !== 'completed',
  };
}
