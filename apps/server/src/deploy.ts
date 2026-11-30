/** Following the GitHub Actions runs (CI, auto deploy) of a commit a finished card merged. */
import { runsState, type CardDeploy, type DeployRun, type DeployTarget } from '@localkan/protocol';

/** How often the runs are read while followed. */
export const DEPLOY_POLL_MS = 15_000;
/** No run showed up by then: the push started no workflow. */
const NO_RUNS_MS = 4 * 60_000;
/** After every run finished, keep looking this long for one that starts after another
 *  (a deploy workflow triggered when CI completes). */
const SETTLE_MS = 75_000;
/** Give up on runs that never finish. */
const MAX_MS = 3 * 3600_000;

export function newDeploy(targets: DeployTarget[], now = new Date()): CardDeploy {
  return { targets, state: 'waiting', runs: [], startedAt: now.toISOString(), checkedAt: null, watching: true, settledAt: null, error: null };
}

/** The followed state after one reading of the runs (`runs` null: GitHub could not be read). */
export function nextDeploy(d: CardDeploy, runs: DeployRun[] | null, error: string | null, now = new Date()): CardDeploy {
  const t = now.getTime();
  const since = t - Date.parse(d.startedAt);
  const seen = runs ?? d.runs;
  const state = runsState(seen);
  const next: CardDeploy = { ...d, runs: seen, checkedAt: now.toISOString(), error };
  if (state === null) {
    const over = since > NO_RUNS_MS;
    return { ...next, state: over ? (error ? 'unknown' : 'none') : 'waiting', watching: !over };
  }
  if (state === 'running') {
    const over = since > MAX_MS;
    return { ...next, state: over ? 'unknown' : 'running', settledAt: null, watching: !over };
  }
  const settledAt = d.settledAt ?? now.toISOString();
  return { ...next, state, settledAt, watching: t - Date.parse(settledAt) < SETTLE_MS };
}
