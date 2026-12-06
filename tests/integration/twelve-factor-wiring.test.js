/**
 * Twelve-factor gates, integration layer: the gates are wired so they can fail, and the real
 * repository passes them.
 *
 *   1. R0 Build release runs the 12F checks with nothing that can skip or swallow them.
 *   2. Both deploy jobs need R0, download its artifact, verify it against this run's commit
 *      before Deploy, and deploy it with --no-bundle. No deploy step rebuilds from source.
 *   3. The hub staging script fails, never warns, on a missing @ocr/flags.
 *   4. The real repository passes the host ratchet; the planted loosenings below are each caught,
 *      so the detectors cannot pass on an empty result.
 */
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { spawnSync } = require('node:child_process');
const yaml = require('js-yaml');

const ROOT = join(__dirname, '..', '..');
const WF_TEXT = readFileSync(join(ROOT, '.github/workflows/oursharedevents-ci.yml'), 'utf8');

const steps = (wf, job) => wf.jobs[job].steps ?? [];
const needsOf = (wf, job) => [].concat(wf.jobs[job].needs ?? []);

/** Problems with the 12F wiring of one parsed workflow. Pure, so a planted fault can be fed in. */
function wiringProblems(wf) {
  const p = [];
  const r0 = wf.jobs['build-release'];
  if (!r0) return ['no build-release job'];
  if (r0.if) p.push('build-release has an if:');
  if (r0['continue-on-error']) p.push('build-release continues on error');
  const built = steps(wf, 'build-release').find((s) => /release-bundle\.mjs build\b/.test(s.run ?? ''));
  if (!built || built.id !== 'release' || String(r0.outputs?.digest ?? '').replace(/\s/g, '') !== '${{steps.release.outputs.digest}}') {
    p.push('build-release does not publish the release digest as a job output');
  }
  // Line by line: a self-test line does not count as running the real check, and a line that
  // swallows its own exit code (|| true, || :, ; true) does not count either.
  const lines = steps(wf, 'build-release').flatMap((s) => String(s.run ?? '').split('\n')).map((l) => l.trim());
  // `:` is not a word character, so it ends at a shell-token delimiter, not at \b.
  const swallows = (l) => /\|\|\s*(?:true\b|:(?=\s|$|[;&|)]))|;\s*(?:true|:)\s*$|\|\|\s*exit 0\b/.test(l);
  for (const want of ['deps-resolved.mjs', 'config-literals.mjs', 'release-bundle.mjs build', 'promote-check', 'release-smoke.sh']) {
    if (!lines.some((l) => l.includes(want) && !l.includes('--self-test') && !swallows(l))) p.push(`build-release does not run ${want}`);
  }
  for (const l of lines) if (/scripts\/ci\//.test(l) && swallows(l)) p.push(`build-release swallows the exit code of: ${l}`);
  for (const s of steps(wf, 'build-release')) {
    if (s['continue-on-error']) p.push(`build-release step '${s.name}' continues on error`);
    if (s.if) p.push(`build-release step '${s.name}' has an if:`);
  }
  // The PR-time rehearsal of the deploy jobs' first steps.
  const rv = wf.jobs['build-release-verify'];
  if (!rv) p.push('no build-release-verify job');
  else if (rv.if || rv['continue-on-error']) p.push('build-release-verify can be skipped or swallowed');
  for (const job of ['build-release-verify', 'deploy-staging', 'deploy-production']) {
    if (!wf.jobs[job]) { if (job !== 'build-release-verify') p.push(`no ${job} job`); continue; }
    if (!needsOf(wf, job).includes('build-release')) p.push(`${job} does not need build-release`);
    const st = steps(wf, job);
    const dl = st.findIndex((s) => String(s.uses ?? '').startsWith('actions/download-artifact@') && s.with?.name === 'worker-release');
    const vf = st.findIndex((s) => /release-bundle\.mjs verify .*--expect-sha "\$GITHUB_SHA" --expect-digest "\$RELEASE_DIGEST"/.test(s.run ?? ''));
    if (vf >= 0 && String(st[vf].env?.RELEASE_DIGEST ?? '').replace(/\s/g, '') !== '${{needs.build-release.outputs.digest}}') {
      p.push(`${job}: verify does not pin the digest R0 published`);
    }
    const dep = job === 'build-release-verify' ? st.length : st.findIndex((s) => s.name === 'Deploy');
    if (dl < 0) p.push(`${job} does not download worker-release`);
    if (vf < 0) p.push(`${job} does not verify the release against this commit`);
    if (dep < 0) p.push(`${job} has no Deploy step`);
    if (!(dl < vf && vf < dep)) p.push(`${job}: download, verify and Deploy are out of order`);
    if (vf >= 0 && (st[vf]['continue-on-error'] || st[vf].if)) p.push(`${job}: verify can be skipped or swallowed`);
    if (vf >= 0 && String(st[vf].run).split('\n').some((l) => swallows(l.trim()))) p.push(`${job}: verify swallows its own exit code`);
    const deployRuns = st.filter((s) => /wrangler deploy\b/.test(s.run ?? ''));
    for (const s of deployRuns) {
      if (!/dist\/worker-release\/index\.js" --no-bundle/.test(s.run)) p.push(`${job}: '${s.name}' deploys something other than the release artifact`);
    }
  }
  return p;
}

describe('12F wiring in oursharedevents-ci.yml', () => {
  const wf = yaml.load(WF_TEXT);

  test('the real workflow is wired', () => {
    expect(wiringProblems(wf)).toEqual([]);
  });

  const plant = (mutate) => {
    const copy = yaml.load(WF_TEXT);
    mutate(copy);
    return wiringProblems(copy);
  };

  test.each([
    ['R0 made conditional', (w) => (w.jobs['build-release'].if = 'false')],
    ['a 12F step swallowed', (w) => (w.jobs['build-release'].steps.find((s) => (s.run ?? '').trim() === 'node scripts/ci/deps-resolved.mjs').run = 'true')],
    ['a 12F check made to always pass', (w) => {
      const s = w.jobs['build-release'].steps.find((x) => /config-literals\.mjs$/.test((x.run ?? '').trim()));
      s.run = 'node scripts/ci/config-literals.mjs || true';
    }],
    ['a 12F check swallowed with || : at the end of the line', (w) => {
      const s = w.jobs['build-release'].steps.find((x) => /config-literals\.mjs$/.test((x.run ?? '').trim()));
      s.run = 'node scripts/ci/config-literals.mjs || :';
    }],
    ['a 12F check swallowed with ||: before another command', (w) => {
      const s = w.jobs['build-release'].steps.find((x) => /config-literals\.mjs$/.test((x.run ?? '').trim()));
      s.run = 'node scripts/ci/config-literals.mjs ||:; echo done';
    }],
    ['production verify stops pinning the digest', (w) => {
      const s = w.jobs['deploy-production'].steps.find((x) => /release-bundle\.mjs verify/.test(x.run ?? ''));
      s.run = 'node scripts/ci/release-bundle.mjs verify --dir dist/worker-release --expect-sha "$GITHUB_SHA"';
    }],
    ['the digest pin reads from the artifact instead of R0', (w) => {
      w.jobs['deploy-staging'].steps.find((x) => /release-bundle\.mjs verify/.test(x.run ?? '')).env.RELEASE_DIGEST = '${{ steps.read.outputs.digest }}';
    }],
    ['the PR-time verify is dropped', (w) => delete w.jobs['build-release-verify']],
    ['the PR-time verify skips the digest pin', (w) => {
      const s = w.jobs['build-release-verify'].steps.find((x) => /release-bundle\.mjs verify/.test(x.run ?? ''));
      s.run = 'node scripts/ci/release-bundle.mjs verify --dir dist/worker-release --expect-sha "$GITHUB_SHA"';
    }],
    ['R0 stops publishing the digest', (w) => delete w.jobs['build-release'].outputs],
    ['the promote check removed', (w) => (w.jobs['build-release'].steps = w.jobs['build-release'].steps.filter((s) => !(s.run ?? '').includes('promote-check')))],
    ['staging no longer needs R0', (w) => (w.jobs['deploy-staging'].needs = w.jobs['deploy-staging'].needs.filter((n) => n !== 'build-release'))],
    ['production rebuilds from source', (w) => (w.jobs['deploy-production'].steps.find((s) => s.name === 'Deploy').run = 'npx wrangler deploy --env production')],
    ['production verify made skippable', (w) => (w.jobs['deploy-production'].steps.find((s) => /release-bundle\.mjs verify/.test(s.run ?? ''))['continue-on-error'] = true)],
    ...['build-release-verify', 'deploy-staging', 'deploy-production'].flatMap((job) => [
      [`${job} verify swallowed with || true`, (w) => {
        const s = w.jobs[job].steps.find((x) => /release-bundle\.mjs verify/.test(x.run ?? ''));
        s.run = `${s.run.trimEnd()} || true`;
      }],
      [`${job} verify swallowed with ; true on its own line`, (w) => {
        const s = w.jobs[job].steps.find((x) => /release-bundle\.mjs verify/.test(x.run ?? ''));
        s.run = `${s.run.trimEnd()}; true`;
      }],
    ]),
    ['staging verify drops the commit check', (w) => {
      const s = w.jobs['deploy-staging'].steps.find((x) => /release-bundle\.mjs verify/.test(x.run ?? ''));
      s.run = 'node scripts/ci/release-bundle.mjs verify --dir dist/worker-release';
    }],
  ])('planted: %s is caught', (_n, mutate) => {
    expect(plant(mutate).length).toBeGreaterThan(0);
  });
});

describe('12F-II hub staging', () => {
  const script = readFileSync(join(ROOT, 'scripts/ci-stage-ocr-workspace.sh'), 'utf8');
  test('a missing @ocr/flags fails the step, it does not warn and go on', () => {
    expect(script).toMatch(/packages\/flags\/package\.json" \] \|\| fail /);
    expect(script).not.toMatch(/@ocr\/flags staging skipped/);
  });
});

describe('12F-III host ratchet on the real tree', () => {
  test('the repository passes its own baseline', () => {
    const r = spawnSync(process.execPath, ['scripts/ci/config-literals.mjs'], { cwd: ROOT, encoding: 'utf8' });
    expect(r.stdout).toMatch(/none new/);
    expect(r.status).toBe(0);
  });
});
