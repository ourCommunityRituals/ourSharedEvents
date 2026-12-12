/**
 * Twelve-factor gates, integration layer: the gates are wired so they can fail, and the real
 * repository passes them.
 *
 *   1. R0 Build release runs the 12F checks with nothing that can skip or swallow them.
 *   2. Both deploy jobs need R0, download its artifact, verify it against this run's commit
 *      before Deploy, and deploy it with --no-bundle. No deploy step rebuilds from source.
 *   3. The hub staging script fails, never warns, on a missing @ocr/flags.
 *   4. R0 records the configuration the release ships with, boots it under staging and
 *      production configuration, and each deploy checks the configuration it ships against that
 *      record, after the version stamp (12F-V, CCR findings J2 and G11).
 *   5. The real repository passes the host ratchet; the planted loosenings below are each caught,
 *      so the detectors cannot pass on an empty result.
 */
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { spawnSync } = require('node:child_process');
const yaml = require('js-yaml');

const ROOT = join(__dirname, '..', '..');
const WF_TEXT = readFileSync(join(ROOT, '.github/workflows/oursharedevents-ci.yml'), 'utf8');

const steps = (wf, job) => wf.jobs[job]?.steps ?? [];
const needsOf = (wf, job) => [].concat(wf.jobs[job].needs ?? []);

/** Problems with the 12F wiring of one parsed workflow. Pure, so a planted fault can be fed in. */
function wiringProblems(wf) {
  const p = [];
  const r0 = wf.jobs['build-release'];
  if (!r0) return ['no build-release job'];
  if (r0.if) p.push('build-release has an if:');
  if (r0['continue-on-error']) p.push('build-release continues on error');
  const built = steps(wf, 'build-release').find((s) =>
    /release-bundle\.mjs build\b/.test(s.run ?? '')
  );
  if (
    !built ||
    built.id !== 'release' ||
    String(r0.outputs?.digest ?? '').replace(/\s/g, '') !== '${{steps.release.outputs.digest}}'
  ) {
    p.push('build-release does not publish the release digest as a job output');
  }
  const recorded = steps(wf, 'build-release').find((s) =>
    /release-config\.mjs record\b/.test(s.run ?? '')
  );
  if (
    !recorded ||
    recorded.id !== 'config' ||
    String(r0.outputs?.config_digest ?? '').replace(/\s/g, '') !==
      '${{steps.config.outputs.config_digest}}'
  ) {
    p.push('build-release does not publish the configuration digest as a job output');
  }
  // Line by line: a self-test line does not count as running the real check, and a line that
  // swallows its own exit code (|| true, || :, ; true) does not count either.
  const lines = steps(wf, 'build-release')
    .flatMap((s) => String(s.run ?? '').split('\n'))
    .map((l) => l.trim());
  // `:` is not a word character, so it ends at a shell-token delimiter, not at \b.
  const swallows = (l) =>
    /\|\|\s*(?:true\b|:(?=\s|$|[;&|)]))|;\s*(?:true|:)\s*$|\|\|\s*exit 0\b/.test(l);
  for (const want of [
    'deps-resolved.mjs',
    'config-literals.mjs',
    'release-bundle.mjs build',
    'promote-check',
    'release-smoke.sh',
    'release-config.mjs record',
    'release-config.mjs check',
  ]) {
    if (!lines.some((l) => l.includes(want) && !l.includes('--self-test') && !swallows(l)))
      p.push(`build-release does not run ${want}`);
  }
  for (const l of lines)
    if (/scripts\/ci\//.test(l) && swallows(l))
      p.push(`build-release swallows the exit code of: ${l}`);
  for (const s of steps(wf, 'build-release')) {
    if (s['continue-on-error']) p.push(`build-release step '${s.name}' continues on error`);
    if (s.if) p.push(`build-release step '${s.name}' has an if:`);
  }
  // The PR-time rehearsal of the deploy jobs' first steps.
  const rv = wf.jobs['build-release-verify'];
  if (!rv) p.push('no build-release-verify job');
  else if (rv.if || rv['continue-on-error'])
    p.push('build-release-verify can be skipped or swallowed');
  for (const job of ['build-release-verify', 'deploy-staging', 'deploy-production']) {
    if (!wf.jobs[job]) {
      if (job !== 'build-release-verify') p.push(`no ${job} job`);
      continue;
    }
    if (!needsOf(wf, job).includes('build-release')) p.push(`${job} does not need build-release`);
    const st = steps(wf, job);
    const dl = st.findIndex(
      (s) =>
        String(s.uses ?? '').startsWith('actions/download-artifact@') &&
        s.with?.name === 'worker-release'
    );
    const vf = st.findIndex((s) =>
      /release-bundle\.mjs verify .*--expect-sha "\$GITHUB_SHA" --expect-digest "\$RELEASE_DIGEST"/.test(
        s.run ?? ''
      )
    );
    // Every verify step, not only the first: a deploy job checks the release twice.
    const verifies = st.filter((s) => /release-bundle\.mjs verify/.test(s.run ?? ''));
    for (const v of verifies) {
      if (
        String(v.env?.RELEASE_DIGEST ?? '').replace(/\s/g, '') !==
        '${{needs.build-release.outputs.digest}}'
      ) {
        p.push(`${job}: verify '${v.name}' does not pin the digest R0 published`);
      }
      if (v['continue-on-error'] || v.if)
        p.push(`${job}: verify '${v.name}' can be skipped or swallowed`);
      if (
        String(v.run)
          .split('\n')
          .some((l) => swallows(l.trim()))
      )
        p.push(`${job}: verify '${v.name}' swallows its own exit code`);
    }
    // 12F-V (G1): the database is migrated only after the release is in hand and checked, so a
    // missing or altered release stops the run with the database unchanged.
    const mig = st.findIndex((s) => /\bd1\s+migrations\s+apply\b/.test(s.run ?? ''));
    if (mig >= 0 && !(dl >= 0 && vf >= 0 && dl < mig && vf < mig))
      p.push(`${job}: a migration runs before the release is downloaded and verified`);
    const dep =
      job === 'build-release-verify' ? st.length : st.findIndex((s) => s.name === 'Deploy');
    if (dl < 0) p.push(`${job} does not download worker-release`);
    if (vf < 0) p.push(`${job} does not verify the release against this commit`);
    if (dep < 0) p.push(`${job} has no Deploy step`);
    if (!(dl < vf && vf < dep)) p.push(`${job}: download, verify and Deploy are out of order`);
    const deployRuns = st.filter((s) => /wrangler deploy\b/.test(s.run ?? ''));
    for (const s of deployRuns) {
      if (!/dist\/worker-release\/index\.js" --no-bundle/.test(s.run))
        p.push(`${job}: '${s.name}' deploys something other than the release artifact`);
    }
  }
  return p.concat(exactWiringProblems(wf));
}

/** The exact commands the gates and deploys run. Anything else (extra flags, a fallback) is a problem. */
const EXACT_12F_LINES = [
  'node scripts/ci/deps-resolved.mjs',
  'node scripts/ci/config-literals.mjs "${ARGS[@]}"',
  'node scripts/ci/release-bundle.mjs build --worker-dir "$WORKER_DIR" --out dist/worker-release',
  'node scripts/ci/release-bundle.mjs promote-check --worker-dir "$WORKER_DIR" --dir dist/worker-release --env "$ENV"',
  'node scripts/ci/release-config.mjs record --worker-dir "$WORKER_DIR" --dir dist/worker-release',
  'node scripts/ci/release-config.mjs check --worker-dir "$WORKER_DIR" --dir dist/worker-release --env "$ENV" --expect-digest "$CONFIG_DIGEST"',
  'bash scripts/ci/release-smoke.sh dist/worker-release',
  'bash scripts/ci/release-smoke.sh dist/worker-release 8798 staging',
  'bash scripts/ci/release-smoke.sh dist/worker-release 8797 production',
];
const VERIFY =
  'node scripts/ci/release-bundle.mjs verify --dir dist/worker-release --expect-sha "$GITHUB_SHA" --expect-digest "$RELEASE_DIGEST"';
const CONFIG_CHECK = (env) =>
  `node scripts/ci/release-config.mjs check --worker-dir "$WORKER_DIR" --dir dist/worker-release --env ${env} --expect-digest "$CONFIG_DIGEST"`;
const DEPLOY = (env) =>
  `npx wrangler deploy "$GITHUB_WORKSPACE/dist/worker-release/index.js" --no-bundle --config wrangler.toml --env ${env}`;
const DEPLOY_JOBS = { 'deploy-staging': 'staging', 'deploy-production': 'production' };
// Ways to turn a failing command into a passing step, or to ship by another road.
const LOOSE = /\bset\s+\+e\b|\bset\s+\+o\s+errexit\b|\|\|\s*(?:echo|exit\s+0)\b|;\s*exit\s+0\b/;
const OTHER_SHIP =
  /\bwrangler\s+versions\s+(?:upload|deploy)\b|\bnpm\s+run\s+deploy\b|\bwrangler\s+deploy\b/;

function exactWiringProblems(wf) {
  const p = [];
  if (wf.defaults?.run?.shell !== 'bash') p.push('the workflow default shell is not bash');
  const runLines = (job) =>
    steps(wf, job)
      .flatMap((s) => String(s.run ?? '').split('\n'))
      .map((l) => l.trim())
      .filter(Boolean);
  for (const job of ['build-release', 'build-release-verify', ...Object.keys(DEPLOY_JOBS)]) {
    const j = wf.jobs[job];
    if (!j) continue;
    if (j.defaults?.run?.shell) p.push(`${job} overrides the shell`);
    if (j['continue-on-error']) p.push(`${job} continues on error`);
    for (const s of steps(wf, job))
      if (s.shell && s.shell !== 'bash') p.push(`${job} step '${s.name}' runs in another shell`);
    for (const l of runLines(job)) if (LOOSE.test(l)) p.push(`${job} loosens a command: ${l}`);
    for (const s of steps(wf, job)) {
      if (
        String(s.uses ?? '').startsWith('actions/download-artifact@') &&
        s.with?.name === 'worker-release' &&
        s.with?.path !== 'dist/worker-release'
      ) {
        p.push(`${job} downloads the release somewhere other than dist/worker-release`);
      }
    }
  }
  const r0 = runLines('build-release');
  for (const want of EXACT_12F_LINES)
    if (!r0.includes(want)) p.push(`build-release does not run exactly: ${want}`);
  for (const l of r0) {
    if (
      /scripts\/ci\/(?:deps-resolved|config-literals|release-bundle|release-config)\.mjs|release-smoke\.sh/.test(
        l
      ) &&
      !l.includes('--self-test') &&
      !EXACT_12F_LINES.includes(l)
    ) {
      p.push(`build-release runs a 12F check in another form: ${l}`);
    }
  }
  const r0Check = steps(wf, 'build-release').find((s) =>
    /release-config\.mjs check/.test(s.run ?? '')
  );
  if (r0Check) {
    if (!/for ENV in staging production; do/.test(r0Check.run))
      p.push('the R0 configuration check does not cover both environments');
    if (
      String(r0Check.env?.CONFIG_DIGEST ?? '').replace(/\s/g, '') !==
      '${{steps.config.outputs.config_digest}}'
    )
      p.push('the R0 configuration check does not pin the digest just recorded');
  }
  const promote = steps(wf, 'build-release').find((s) => /promote-check/.test(s.run ?? ''));
  if (promote && !/for ENV in staging production; do/.test(promote.run))
    p.push('the promote check does not cover both environments');
  for (const job of ['build-release-verify', ...Object.keys(DEPLOY_JOBS)]) {
    for (const v of steps(wf, job).filter((s) => /release-bundle\.mjs verify/.test(s.run ?? '')))
      if (String(v.run).trim() !== VERIFY)
        p.push(`${job}: verify '${v.name}' is not exactly the pinned command`);
  }
  for (const [job, env] of Object.entries(DEPLOY_JOBS)) {
    const st = steps(wf, job);
    if (!st.length) continue;
    const vf = st.findLastIndex((s) => /release-bundle\.mjs verify/.test(s.run ?? ''));
    const dep = st.findIndex((s) => s.name === 'Deploy');
    if (dep < 0) continue;
    const d = st[dep];
    if (dep !== vf + 1) p.push(`${job}: a step runs between the last verify and Deploy`);
    // The configuration check runs after the version stamp (the last change to wrangler.toml)
    // and before Deploy, pinned to the digest R0 recorded.
    const stamp = st.findIndex((s) => /WORKER_BUILD_VERSION/.test(String(s.run ?? '')));
    const checks = st.filter((s) => /release-config\.mjs check/.test(s.run ?? ''));
    const cc = st.findIndex((s) => /release-config\.mjs check/.test(s.run ?? ''));
    if (checks.length !== 1) p.push(`${job}: not exactly one configuration check`);
    else {
      const c = checks[0];
      if (String(c.run).trim() !== CONFIG_CHECK(env))
        p.push(`${job}: the configuration check is not exactly the ${env} check`);
      if (
        String(c.env?.CONFIG_DIGEST ?? '').replace(/\s/g, '') !==
        '${{needs.build-release.outputs.config_digest}}'
      )
        p.push(`${job}: the configuration check does not pin the digest R0 recorded`);
      if (c.if || c['continue-on-error'])
        p.push(`${job}: the configuration check can be skipped or swallowed`);
      if (c['working-directory'])
        p.push(`${job}: the configuration check runs from another folder`);
      if (!(stamp >= 0 && stamp < cc && cc < dep))
        p.push(`${job}: the configuration check does not run between the version stamp and Deploy`);
    }
    if (String(d.run ?? '').trim() !== DEPLOY(env))
      p.push(`${job}: Deploy is not exactly the ${env} release deploy`);
    if (d.if) p.push(`${job}: Deploy has an if:`);
    if (d['continue-on-error']) p.push(`${job}: Deploy continues on error`);
    if (d['working-directory'] !== '${{ env.WORKER_DIR }}')
      p.push(`${job}: Deploy runs from another folder`);
    st.forEach((s, i) => {
      if (i !== dep && OTHER_SHIP.test(String(s.run ?? '')))
        p.push(`${job}: '${s.name}' ships the Worker by another road`);
    });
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
    [
      'a 12F step swallowed',
      (w) =>
        (w.jobs['build-release'].steps.find(
          (s) => (s.run ?? '').trim() === 'node scripts/ci/deps-resolved.mjs'
        ).run = 'true'),
    ],
    [
      'a 12F check made to always pass',
      (w) => {
        const s = w.jobs['build-release'].steps.find((x) =>
          /config-literals\.mjs "\$\{ARGS\[@\]\}"$/.test((x.run ?? '').trim())
        );
        s.run = s.run.trimEnd() + ' || true';
      },
    ],
    [
      'a 12F check swallowed with || : at the end of the line',
      (w) => {
        const s = w.jobs['build-release'].steps.find((x) =>
          /config-literals\.mjs "\$\{ARGS\[@\]\}"$/.test((x.run ?? '').trim())
        );
        s.run = s.run.trimEnd() + ' || :';
      },
    ],
    [
      'a 12F check swallowed with ||: before another command',
      (w) => {
        const s = w.jobs['build-release'].steps.find((x) =>
          /config-literals\.mjs "\$\{ARGS\[@\]\}"$/.test((x.run ?? '').trim())
        );
        s.run = s.run.trimEnd() + ' ||:; echo done';
      },
    ],
    [
      'production verify stops pinning the digest',
      (w) => {
        const s = w.jobs['deploy-production'].steps.find((x) =>
          /release-bundle\.mjs verify/.test(x.run ?? '')
        );
        s.run =
          'node scripts/ci/release-bundle.mjs verify --dir dist/worker-release --expect-sha "$GITHUB_SHA"';
      },
    ],
    [
      'the digest pin reads from the artifact instead of R0',
      (w) => {
        w.jobs['deploy-staging'].steps.find((x) =>
          /release-bundle\.mjs verify/.test(x.run ?? '')
        ).env.RELEASE_DIGEST = '${{ steps.read.outputs.digest }}';
      },
    ],
    ['the PR-time verify is dropped', (w) => delete w.jobs['build-release-verify']],
    [
      'the PR-time verify skips the digest pin',
      (w) => {
        const s = w.jobs['build-release-verify'].steps.find((x) =>
          /release-bundle\.mjs verify/.test(x.run ?? '')
        );
        s.run =
          'node scripts/ci/release-bundle.mjs verify --dir dist/worker-release --expect-sha "$GITHUB_SHA"';
      },
    ],
    ['R0 stops publishing the digest', (w) => delete w.jobs['build-release'].outputs],
    [
      'R0 stops publishing the configuration digest',
      (w) => delete w.jobs['build-release'].outputs.config_digest,
    ],
    [
      'R0 stops recording the configuration',
      (w) =>
        (w.jobs['build-release'].steps = w.jobs['build-release'].steps.filter(
          (s) => !/release-config\.mjs record/.test(s.run ?? '')
        )),
    ],
    [
      'R0 checks only staging configuration',
      (w) => {
        const s = w.jobs['build-release'].steps.find((x) =>
          /release-config\.mjs check/.test(x.run ?? '')
        );
        s.run = s.run.replace('for ENV in staging production; do', 'for ENV in staging; do');
      },
    ],
    [
      'the production smoke dropped',
      (w) =>
        (w.jobs['build-release'].steps = w.jobs['build-release'].steps.filter(
          (s) => !/release-smoke\.sh .* production$/.test((s.run ?? '').trim())
        )),
    ],
    [
      'the production smoke boots without its environment',
      (w) => {
        const s = w.jobs['build-release'].steps.find((x) =>
          /release-smoke\.sh .* production$/.test((x.run ?? '').trim())
        );
        s.run = 'bash scripts/ci/release-smoke.sh dist/worker-release 8797';
      },
    ],
    ...Object.entries({ 'deploy-staging': 'staging', 'deploy-production': 'production' }).flatMap(
      ([job, env]) => {
        const cfg = (w) =>
          w.jobs[job].steps.find((s) => /release-config\.mjs check/.test(s.run ?? ''));
        return [
          [
            `${job}: the configuration check dropped`,
            (w) => (w.jobs[job].steps = w.jobs[job].steps.filter((s) => s !== cfg(w))),
          ],
          [`${job}: the configuration check loses its digest`, (w) => delete cfg(w).env],
          [
            `${job}: the configuration check checks the other environment`,
            (w) =>
              (cfg(w).run = cfg(w).run.replace(
                `--env ${env}`,
                `--env ${env === 'staging' ? 'production' : 'staging'}`
              )),
          ],
          [`${job}: the configuration check || true`, (w) => (cfg(w).run += ' || true')],
          [`${job}: the configuration check gets an if:`, (w) => (cfg(w).if = 'false')],
          [
            `${job}: the configuration check runs before the version stamp`,
            (w) => {
              const st = w.jobs[job].steps;
              const c = cfg(w);
              st.splice(st.indexOf(c), 1);
              st.splice(
                st.findIndex((s) => /WORKER_BUILD_VERSION/.test(String(s.run ?? ''))),
                0,
                c
              );
            },
          ],
        ];
      }
    ),
    [
      'the promote check removed',
      (w) =>
        (w.jobs['build-release'].steps = w.jobs['build-release'].steps.filter(
          (s) => !(s.run ?? '').includes('promote-check')
        )),
    ],
    [
      'staging no longer needs R0',
      (w) =>
        (w.jobs['deploy-staging'].needs = w.jobs['deploy-staging'].needs.filter(
          (n) => n !== 'build-release'
        )),
    ],
    [
      'production rebuilds from source',
      (w) =>
        (w.jobs['deploy-production'].steps.find((s) => s.name === 'Deploy').run =
          'npx wrangler deploy --env production'),
    ],
    [
      'production verify made skippable',
      (w) =>
        (w.jobs['deploy-production'].steps.find((s) =>
          /release-bundle\.mjs verify/.test(s.run ?? '')
        )['continue-on-error'] = true),
    ],
    ...['build-release-verify', 'deploy-staging', 'deploy-production'].flatMap((job) => [
      [
        `${job} verify swallowed with || true`,
        (w) => {
          const s = w.jobs[job].steps.find((x) => /release-bundle\.mjs verify/.test(x.run ?? ''));
          s.run = `${s.run.trimEnd()} || true`;
        },
      ],
      [
        `${job} verify swallowed with ; true on its own line`,
        (w) => {
          const s = w.jobs[job].steps.find((x) => /release-bundle\.mjs verify/.test(x.run ?? ''));
          s.run = `${s.run.trimEnd()}; true`;
        },
      ],
    ]),
    ...Object.entries({ 'deploy-staging': 'staging', 'deploy-production': 'production' }).flatMap(
      ([job, env]) => {
        const dep = (w) => w.jobs[job].steps.find((s) => s.name === 'Deploy');
        return [
          [
            `${job}: Deploy through npm run deploy`,
            (w) => (dep(w).run = `npm run deploy:${env === 'production' ? 'prod' : 'stg'}`),
          ],
          [
            `${job}: Deploy through wrangler versions upload`,
            (w) => (dep(w).run = `npx wrangler versions upload --env ${env}`),
          ],
          [
            `${job}: Deploy falls back to a rebuild`,
            (w) => (dep(w).run = `${dep(w).run} || npx wrangler deploy --env ${env}`),
          ],
          [`${job}: Deploy continues on error`, (w) => (dep(w)['continue-on-error'] = true)],
          [`${job}: Deploy runs if: always()`, (w) => (dep(w).if = 'always()')],
          [`${job}: Deploy in another shell`, (w) => (dep(w).shell = 'sh')],
          [`${job}: Deploy with an extra flag`, (w) => (dep(w).run = `${dep(w).run} --minify`)],
          [
            `${job}: a step between verify and Deploy`,
            (w) => {
              const st = w.jobs[job].steps;
              st.splice(
                st.findIndex((s) => s.name === 'Deploy'),
                0,
                { name: 'Rebuild', run: 'npm run build' }
              );
            },
          ],
          [
            `${job}: verify with set +e`,
            (w) => {
              const s = w.jobs[job].steps.find((x) =>
                /release-bundle\.mjs verify/.test(x.run ?? '')
              );
              s.run = `set +e\n${s.run}`;
            },
          ],
          [
            `${job}: verify followed by ; exit 0`,
            (w) => {
              const s = w.jobs[job].steps.find((x) =>
                /release-bundle\.mjs verify/.test(x.run ?? '')
              );
              s.run = `${s.run.trimEnd()}; exit 0`;
            },
          ],
          [
            `${job}: verify || echo`,
            (w) => {
              const s = w.jobs[job].steps.find((x) =>
                /release-bundle\.mjs verify/.test(x.run ?? '')
              );
              s.run = `${s.run.trimEnd()} || echo skipped`;
            },
          ],
          [
            `${job}: verify in another shell`,
            (w) =>
              (w.jobs[job].steps.find((x) => /release-bundle\.mjs verify/.test(x.run ?? '')).shell =
                'pwsh'),
          ],
          [
            `${job}: the job overrides the shell`,
            (w) => (w.jobs[job].defaults = { run: { shell: 'sh' } }),
          ],
          ...['first', 'last'].flatMap((which) => {
            const pick = (w) => {
              const v = w.jobs[job].steps.filter((x) =>
                /release-bundle\.mjs verify/.test(x.run ?? '')
              );
              return which === 'first' ? v[0] : v[v.length - 1];
            };
            return [
              [`${job}: the ${which} verify || true`, (w) => (pick(w).run += ' || true')],
              [`${job}: the ${which} verify loses the digest`, (w) => delete pick(w).env],
              [
                `${job}: the ${which} verify continues on error`,
                (w) => (pick(w)['continue-on-error'] = true),
              ],
              [`${job}: the ${which} verify gets an if:`, (w) => (pick(w).if = 'false')],
              [
                `${job}: the ${which} verify drops the commit check`,
                (w) =>
                  (pick(w).run =
                    'node scripts/ci/release-bundle.mjs verify --dir dist/worker-release --expect-digest "$RELEASE_DIGEST"'),
              ],
            ];
          }),
          [
            `${job}: (G1) download and first verify moved after the migrations`,
            (w) => {
              const st = w.jobs[job].steps;
              const dl = st.findIndex((x) => x.with?.name === 'worker-release');
              const pair = st.splice(dl, 2);
              const mig = st.findLastIndex((x) => /d1 migrations apply/.test(x.run ?? ''));
              st.splice(mig + 1, 0, ...pair);
            },
          ],
          [
            `${job}: (G1) the first verify dropped, so only the last one checks`,
            (w) => {
              const st = w.jobs[job].steps;
              st.splice(
                st.findIndex((x) => /release-bundle\.mjs verify/.test(x.run ?? '')),
                1
              );
            },
          ],
          [
            `${job}: (G1) the last verify dropped`,
            (w) => {
              const st = w.jobs[job].steps;
              st.splice(
                st.findLastIndex((x) => /release-bundle\.mjs verify/.test(x.run ?? '')),
                1
              );
            },
          ],
          [
            `${job}: the release downloaded elsewhere`,
            (w) =>
              (w.jobs[job].steps.find((x) => x.with?.name === 'worker-release').with.path =
                'other'),
          ],
        ];
      }
    ),
    [
      'production Deploy pointed at staging',
      (w) => {
        const d = w.jobs['deploy-production'].steps.find((s) => s.name === 'Deploy');
        d.run = d.run.replace('--env production', '--env staging');
      },
    ],
    [
      'a 12F check given an extra flag',
      (w) => {
        const s = w.jobs['build-release'].steps.find((x) =>
          /config-literals\.mjs "\$\{ARGS\[@\]\}"$/.test((x.run ?? '').trim())
        );
        s.run = s.run.replace(
          'config-literals.mjs "${ARGS[@]}"',
          'config-literals.mjs --write-baseline'
        );
      },
    ],
    [
      'the promote check narrowed to one environment',
      (w) => {
        const s = w.jobs['build-release'].steps.find((x) => /promote-check/.test(x.run ?? ''));
        s.run = s.run.replace('for ENV in staging production; do', 'for ENV in staging; do');
      },
    ],
    [
      'the deps check run with an extra argument',
      (w) => {
        w.jobs['build-release'].steps.find(
          (x) => (x.run ?? '').trim() === 'node scripts/ci/deps-resolved.mjs'
        ).run = 'node scripts/ci/deps-resolved.mjs package.json';
      },
    ],
    ['the workflow default shell dropped', (w) => delete w.defaults],
    [
      'staging verify drops the commit check',
      (w) => {
        const s = w.jobs['deploy-staging'].steps.find((x) =>
          /release-bundle\.mjs verify/.test(x.run ?? '')
        );
        s.run = 'node scripts/ci/release-bundle.mjs verify --dir dist/worker-release';
      },
    ],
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
    const r = spawnSync(process.execPath, ['scripts/ci/config-literals.mjs'], {
      cwd: ROOT,
      encoding: 'utf8',
    });
    expect(r.stdout).toMatch(/none new/);
    expect(r.status).toBe(0);
  });
});
