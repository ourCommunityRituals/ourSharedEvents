/**
 * OSE-2363: the edge probe reads the five short-code addresses, with fixture codes only
 * and HEAD, so a green probe means /e/ /p/ /tv/ /r/ /c/ get past the edge.
 */
let PROBES;
let readOk;
let pathCovered;
beforeAll(async () => {
  ({ PROBES, readOk } = await import('../../scripts/stock/edge-probe.mjs'));
  ({ pathCovered } = await import('../../scripts/ci/cf-waf-stg-ci-skip.mjs'));
});

// Seeded by tests/ui/smoke/fixtures/test-event-001.sql: the only codes a probe may use.
const FIXTURE_CODES = ['W8RH3K', 'U9PCMG'];
const short = () => PROBES.filter((p) => /^\/(e|p|tv|r|c)\//.test(p.path));

describe('edge probe: short codes', () => {
  it('has one read for each of the five addresses', () => {
    expect(
      short()
        .map((p) => p.path.split('/')[1])
        .sort()
    ).toEqual(['c', 'e', 'p', 'r', 'tv']);
  });
  it('uses fixture codes only', () => {
    for (const p of short()) {
      expect(FIXTURE_CODES, p.path).toContain(p.path.split('/')[2]);
    }
  });
  it('writes nothing: every one is a HEAD, and the skip rule covers the path', () => {
    for (const p of short()) {
      expect(p.method, p.path).toBe('HEAD');
      expect(pathCovered(p.path), p.path).toBe(true);
    }
  });
  it('accepts only the Worker 302 to a page on this site', () => {
    const row = (over) => ({
      shape: 'check',
      path: '/r/U9PCMG',
      status: 302,
      challenged: false,
      redirect: 'this-site',
      ray: '',
      ...over,
    });
    expect(readOk(row({}))).toBe(true);
    expect(readOk(row({ redirect: 'home' }))).toBe(false);
    expect(readOk(row({ redirect: 'elsewhere' }))).toBe(false);
    expect(readOk(row({ status: 403, redirect: '' }))).toBe(false);
    expect(readOk(row({ challenged: true, status: 403, redirect: '' }))).toBe(false);
    expect(readOk(row({ status: 200, redirect: '' }))).toBe(false);
  });
  it('still accepts the old /q/ redirect home, and nothing else for it', () => {
    const q = {
      shape: 'check',
      path: '/q/edge-probe',
      status: 302,
      challenged: false,
      redirect: 'home',
      ray: '',
    };
    expect(readOk(q)).toBe(true);
    expect(readOk({ ...q, redirect: 'this-site' })).toBe(false);
  });
});
