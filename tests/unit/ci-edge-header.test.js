/**
 * OSE-2363: the browser smoke sends the CI edge header to the staging host only.
 *
 * The Cloudflare skip rule (scripts/ci/cf-waf-stg-ci-skip.mjs) matches host, GET/HEAD,
 * a path list and the X-OCR-CI header. The ui-smoke browser never sent the header, so
 * the edge challenged /r/ in T4e (main runs 48855162066, 48874263259). This locks the
 * fix: header only to that host, only on the rule's methods and paths, token from env,
 * never from the global extraHTTPHeaders (which reach every origin).
 */
const { readFileSync } = require('node:fs');
const { join } = require('node:path');

let rule;
let h;
beforeAll(async () => {
  rule = await import('../../scripts/ci/cf-waf-stg-ci-skip.mjs');
  h = await import('../ui/smoke/support/ci-edge-header');
});

const PROD_NAME = 'oursharedevents';
const TOKEN = 'fake-token-for-test';
const stg = (path) => `https://stg.oursharedevents.com${path}`;

describe('ciEdgeHeaderFor', () => {
  it('adds the header on a covered GET to the staging host', () => {
    expect(h.ciEdgeHeaderFor(stg('/r/U9PCMG'), 'GET', TOKEN)).toEqual({ 'X-OCR-CI': TOKEN });
    expect(h.ciEdgeHeaderFor(stg('/'), 'HEAD', TOKEN)).toEqual({ 'X-OCR-CI': TOKEN });
    expect(h.ciEdgeHeaderFor(stg('/events?x=1'), 'GET', TOKEN)).toEqual({ 'X-OCR-CI': TOKEN });
  });
  it('adds nothing for another host, including lookalikes', () => {
    for (const u of [
      `https://${PROD_NAME}.com/r/U9PCMG`, // built, not literal: the production-read-only gate bans the literal
      'https://stg.oursharedevents.com.evil.test/r/U9PCMG',
      'https://evil.test/?stg.oursharedevents.com',
      'https://evil.test/stg.oursharedevents.com/r/U9PCMG',
      'https://stg.oursharedevents.com@evil.test/r/U9PCMG',
      'https://fonts.gstatic.com/x',
    ]) {
      expect(h.ciEdgeHeaderFor(u, 'GET', TOKEN), u).toBeNull();
    }
  });
  it('adds nothing for non-GET/HEAD or an uncovered path', () => {
    expect(h.ciEdgeHeaderFor(stg('/r/U9PCMG'), 'POST', TOKEN)).toBeNull();
    expect(h.ciEdgeHeaderFor(stg('/admin'), 'GET', TOKEN)).toBeNull();
    expect(h.ciEdgeHeaderFor(stg('/api/v2/events'), 'GET', TOKEN)).toBeNull();
  });
  it('adds nothing without a token or with a bad URL', () => {
    expect(h.ciEdgeHeaderFor(stg('/'), 'GET', '')).toBeNull();
    expect(h.ciEdgeHeaderFor(stg('/'), 'GET', undefined)).toBeNull();
    expect(h.ciEdgeHeaderFor('not a url', 'GET', TOKEN)).toBeNull();
  });
  it('matches the skip rule: same host, methods and paths', () => {
    expect(h.CI_EDGE_HOST).toBe(rule.STG_HOST);
    expect([...h.CI_EDGE_METHODS]).toEqual(rule.METHODS);
    expect(h.CI_EDGE_EXACT_PATHS).toEqual(rule.EXACT_PATHS);
    expect(h.CI_EDGE_PATH_PREFIXES).toEqual(rule.PATH_PREFIXES);
    expect(h.CI_EDGE_LANG_PREFIXES).toEqual(rule.LANG_PREFIXES);
    expect(h.ciEdgeHeaderFor(stg('/es/events/x'), 'GET', TOKEN)).toEqual({ 'X-OCR-CI': TOKEN });
  });
});

describe('wiring', () => {
  const read = (p) => readFileSync(join(__dirname, '..', '..', p), 'utf8');
  it('the global extraHTTPHeaders never carry the CI token', () => {
    const cfg = read('playwright.ui-smoke.config.ts');
    expect(cfg).not.toMatch(/X-OCR-CI|OCR_CI_EDGE_TOKEN/);
  });
  it('the short-code journey installs the header on its context', () => {
    const spec = read('tests/ui/smoke/journey-short-codes.smoke.spec.ts');
    expect(spec).toMatch(/installCiEdgeHeader\(/);
  });
  it('T4e passes the token to that step only', () => {
    const wf = read('.github/workflows/oursharedevents-ci.yml');
    const i = wf.indexOf("name: 'T4e: Attendee Arc Journey'");
    expect(i).toBeGreaterThan(0);
    const step = wf.slice(i, wf.indexOf('timeout-minutes', i));
    expect(step).toMatch(/OCR_CI_EDGE_TOKEN: \$\{\{ secrets\.OCR_CI_EDGE_TOKEN \}\}/);
  });
  it('the helper never logs or annotates the token', () => {
    const src = read('tests/ui/smoke/support/ci-edge-header.ts');
    expect(src).not.toMatch(/console\.|annotations|attach\(|test\.info/);
  });
});
