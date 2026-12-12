/**
 * A local Worker under Playwright is told who it is talking to, not asked
 * Cloudflare (the beacon red of 2026-12-11).
 *
 * `wrangler dev --local` fetches a `request.cf` object for the machine it runs
 * on from workers.cloudflare.com, and that object carries `botManagement`. On a
 * CI runner the real answer scores the runner as a bot, and the Worker's own
 * rule (lib/invalid-traffic.ts: a score of 30 or less is automated) then refuses
 * every sponsor beacon from the test browser as "bot" (reason seen in the log of
 * PR 1801's mobile job). The spec saw no counted display and failed, on any PR,
 * from the hour the answer changed. A machine that cannot reach that host (a
 * sandbox) gets miniflare's fixed fallback (score 99) and passes, which is why
 * the red did not reproduce there.
 *
 * `CLOUDFLARE_CF_FETCH_ENABLED=false` makes miniflare use its fixed fallback
 * everywhere, so a run no longer depends on what Cloudflare says about the
 * runner. The Worker's rule is untouched: this changes the rig, not the product.
 * Derives its subjects from the tree, so a new config that boots a local Worker
 * is covered without editing this.
 */
const { readFileSync, readdirSync } = require('fs');
const { join } = require('path');

const ROOT = join(__dirname, '..', '..');
const CONFIGS = readdirSync(ROOT).filter((f) =>
  /^playwright(\..+)?\.config\.(ts|js|mjs|cjs)$/.test(f)
);
const stripComments = (src) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
const LOCAL_WORKER = CONFIGS.filter((f) =>
  /wrangler dev/.test(stripComments(readFileSync(join(ROOT, f), 'utf-8')))
);

describe('a Playwright config that boots a local Worker pins its request.cf', () => {
  it('finds its subjects (not vacuous)', () => {
    expect(LOCAL_WORKER).toEqual(
      expect.arrayContaining(['playwright.mobile.config.ts', 'playwright.component.config.ts'])
    );
  });

  it.each(LOCAL_WORKER)("%s sets CLOUDFLARE_CF_FETCH_ENABLED: 'false' on its webServer", (file) => {
    const code = stripComments(readFileSync(join(ROOT, file), 'utf-8'));
    const webServer = code.slice(code.indexOf('webServer'));
    expect(webServer).toMatch(/env\s*:\s*\{[^}]*CLOUDFLARE_CF_FETCH_ENABLED\s*:\s*'false'/);
  });
});
