#!/usr/bin/env node
/**
 * Is a newer push to main already waiting for the staging lock?
 *
 * Every run that touches stg holds one lock (`ose-staging-chain`, queue: max), so
 * pushes to main run T1–T4 one after another. When several merges land within
 * minutes, each waited for every older one's full chain (~26 min each; 28 Nov 2026:
 * run 46183380751 did 26 min of work after ~74 min in the queue).
 *
 * When this run is a push to main and a newer push to main of the same workflow is
 * waiting, this run skips T1–T4: the newer run deploys and tests a main that contains
 * this commit, which AGENTS.md accepts for Done ("a later main SHA containing it").
 * This commit gets no staging check of its own. A run already running is never
 * touched; tags, the nightly, dispatches and PRs never skip. On any error the answer
 * is "not superseded", so the chain runs as before.
 *
 * Writes `superseded=true|false` (and `newer_run`) to $GITHUB_OUTPUT.
 */
import { appendFileSync } from 'node:fs';

const WAITING = new Set(['queued', 'waiting', 'requested', 'pending']);

/** The newest push-to-main run that is newer than this one and still waiting, or null. */
export function newerMainRunWaiting(runs, { runId, runNumber }) {
  const found = (runs || []).filter(
    (r) =>
      r &&
      r.event === 'push' &&
      r.head_branch === 'main' &&
      WAITING.has(r.status) &&
      Number(r.id) !== Number(runId) &&
      Number(r.run_number) > Number(runNumber)
  );
  found.sort((a, b) => Number(b.run_number) - Number(a.run_number));
  return found[0] || null;
}

/** Only a push to main may be superseded. */
export function decide({ EVENT_NAME, REF, runs, runId, runNumber }) {
  if (EVENT_NAME !== 'push' || REF !== 'refs/heads/main') {
    return { superseded: false, reason: 'not a push to main' };
  }
  const newer = newerMainRunWaiting(runs, { runId, runNumber });
  return newer
    ? { superseded: true, newer, reason: `newer push to main waiting: run ${newer.id}` }
    : { superseded: false, reason: 'no newer push to main is waiting' };
}

/** Exported so the fail-safe can be tested with a fake fetch and env. */
export async function main({ env = process.env, fetchImpl = globalThis.fetch } = {}) {
  const out = (k, v) => env.GITHUB_OUTPUT && appendFileSync(env.GITHUB_OUTPUT, `${k}=${v}\n`);
  const summary = (t) => env.GITHUB_STEP_SUMMARY && appendFileSync(env.GITHUB_STEP_SUMMARY, `${t}\n`);
  const base = { EVENT_NAME: env.EVENT_NAME, REF: env.REF, runId: env.GITHUB_RUN_ID, runNumber: env.GITHUB_RUN_NUMBER };

  let result = decide({ ...base, runs: [] });
  if (base.EVENT_NAME === 'push' && base.REF === 'refs/heads/main') {
    try {
      const api = `${env.GITHUB_API_URL || 'https://api.github.com'}/repos/${env.GITHUB_REPOSITORY}`;
      const headers = {
        Authorization: `Bearer ${env.GH_TOKEN}`,
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
      };
      const selfRes = await fetchImpl(`${api}/actions/runs/${base.runId}`, { headers });
      if (!selfRes.ok) throw new Error(`read this run: HTTP ${selfRes.status}`);
      const self = await selfRes.json();
      if (!self.workflow_id) throw new Error('could not read this run');
      const res = await fetchImpl(
        `${api}/actions/workflows/${self.workflow_id}/runs?branch=main&event=push&per_page=50`,
        { headers }
      );
      if (!res.ok) throw new Error(`list runs: HTTP ${res.status}`);
      const { workflow_runs: runs } = await res.json();
      result = decide({ ...base, runs });
    } catch (err) {
      console.log(`::warning::supersede check failed (${err.message}); running the staging chain as usual`);
      result = { superseded: false, reason: 'check failed, so not superseded' };
    }
  }

  out('superseded', String(result.superseded));
  out('newer_run', result.newer ? result.newer.html_url || String(result.newer.id) : '');
  console.log(`supersede: ${result.superseded} (${result.reason})`);
  if (result.superseded) {
    const link = result.newer.html_url || `run ${result.newer.id}`;
    console.log(`::notice::T1–T4 skipped for this commit: a newer push to main is waiting (${link}) and will deploy and test a main that contains it.`);
    summary(`### Staging chain skipped for this commit\n\nA newer push to main is waiting: ${link}. It deploys and tests a main that contains this commit, so this commit gets no staging check of its own. Done evidence for this commit is the newer run's T1–T4, not this run.`);
  }
  return result;
}

const isMain = process.argv[1]?.endsWith('newer-main-run-waiting.mjs');
if (isMain) main();
