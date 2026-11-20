import { describe, expect, it } from 'vitest';
import '../../game/packs/ml';
import { buildInitialState } from '../../game/initialState';
import { evaluateMl } from '../../game/mlChecks';
import { makeShell } from '../testing';
import { ks2samp } from './drift';
import { DRIFT_PY, PARAMS_YAML, TRAIN_PY } from './fixtures';

const DIR = '/home/student/churn';

function world() {
  return makeShell(
    buildInitialState({
      cwd: DIR,
      files: { [`${DIR}/train.py`]: TRAIN_PY, [`${DIR}/params.yaml`]: PARAMS_YAML, [`${DIR}/drift.py`]: DRIFT_PY },
      datasets: [
        { path: `${DIR}/data/churn.csv`, rows: 200 },
        { path: `${DIR}/data/production.csv`, rows: 120, seed: 7, drift: 40, json: `${DIR}/production.json` },
        { path: `${DIR}/data/last-week.csv`, rows: 120, seed: 3 },
      ],
    }),
  );
}

describe('data drift', () => {
  it('computes the two-sample KS test', () => {
    expect(ks2samp([1, 2, 3, 4], [1, 2, 3, 4])).toEqual({ stat: 0, p: 1 });
    const far = ks2samp([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], [11, 12, 13, 14, 15, 16, 17, 18, 19, 20]);
    expect(far.stat).toBe(1);
    expect(far.p).toBeLessThan(0.001);
  });

  it('flags the feature that drifted, writes a report and fails the run', () => {
    const t = world();
    const r = t.run('python3 drift.py data/churn.csv data/production.csv');
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/^tenure_months {4}KS=0\.\d{3} p=\d\.\d{4} ok\n/);
    expect(r.out).toMatch(/\nmonthly_charges  KS=0\.\d{3} p=0\.0000 DRIFT\n/);
    expect(r.out).toMatch(/\n1 of 4 features drifted\n$/);
    expect(JSON.parse(t.read(`${DIR}/drift_report.json`)).monthly_charges.drift).toBe(true);
    const ok = t.run('python3 drift.py data/churn.csv data/last-week.csv');
    expect(ok).toMatchObject({ code: 0 });
    expect(ok.out).toMatch(/0 of 4 features drifted\n$/);
    expect(t.run('python3 drift.py data/churn.csv').err).toContain('IndexError: list index out of range');
  });

  it('serves /metrics from real traffic, with drift against the training data', () => {
    const t = world();
    t.setup('export MLFLOW_TRACKING_URI=./mlruns', 'python3 train.py', 'mlflow models build-docker -m models:/churn/1 -n churn-model', 'docker run -d --name churn -p 5001:8080 churn-model');
    const before = t.run('curl -s localhost:5001/metrics').out;
    expect(before).toContain('model_requests_total 0\n');
    expect(before).toContain('model_feature_drift_zscore{feature="monthly_charges"} NaN');
    expect(evaluateMl({ type: 'modelDrift', url: 'http://localhost:5001/metrics', feature: 'monthly_charges', max: 1 }, t.state)).toBe(false);
    t.setup("curl -s -H 'Content-Type: application/json' -d @production.json localhost:5001/invocations");
    const m = t.run('curl -s localhost:5001/metrics').out;
    expect(m).toContain('model_requests_total 1\n');
    expect(m).toContain('model_rows_scored_total 120\n');
    const z = Number(/model_feature_drift_zscore\{feature="monthly_charges"\} (\S+)/.exec(m)![1]);
    expect(z).toBeGreaterThan(1);
    expect(Math.abs(Number(/model_feature_drift_zscore\{feature="tenure_months"\} (\S+)/.exec(m)![1]))).toBeLessThan(0.5);
    expect(evaluateMl({ type: 'modelDrift', url: 'http://localhost:5001/metrics', feature: 'monthly_charges', max: 1 }, t.state)).toBe(false);
    // Retrain on recent data (the production rows, now labelled) and redeploy.
    t.setup('tail -n +2 data/production.csv >> data/churn.csv', 'python3 train.py', 'mlflow models build-docker -m models:/churn/2 -n churn-model', 'docker rm -f churn', 'docker run -d --name churn -p 5001:8080 churn-model');
    t.setup("curl -s -H 'Content-Type: application/json' -d @production.json localhost:5001/invocations");
    const after = Number(/model_feature_drift_zscore\{feature="monthly_charges"\} (\S+)/.exec(t.run('curl -s localhost:5001/metrics').out)![1]);
    expect(Math.abs(after)).toBeLessThan(1);
    expect(evaluateMl({ type: 'modelDrift', url: 'http://localhost:5001/metrics', feature: 'monthly_charges', max: 1 }, t.state)).toBe(true);
  });
});
