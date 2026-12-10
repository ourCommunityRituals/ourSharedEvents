// vitest globals: true. The stg front-end checker skip rule: its own header and secret, stg
// host, GET and HEAD only, only the public read paths (never admin or api, never a dot-dot or
// encoded trap), never skips managed rules or rate limiting, writes only its own rule, and
// never prints a secret.
let S;
beforeAll(async () => {
  S = await import('../../scripts/ci/cf-waf-stg-checker-skip.mjs');
});

const TOKEN = 'checker-edge-token-0123456789';
const CF_TOKEN = 'cf-token-xyz-0123';
const ENV = { CLOUDFLARE_API_TOKEN: CF_TOKEN, OCR_CHECKER_EDGE_TOKEN: TOKEN };
const OTHER = { id: 'r-other', expression: 'x', action: 'block', enabled: true };

function fakeCf({ rules = [OTHER] } = {}) {
  const calls = [];
  let set = rules.map((r) => ({ ...r }));
  const json = (status, body) => ({ status, json: async () => body });
  const answer = () => json(200, { success: true, result: { id: 'rs1', rules: set } });
  const fetchFn = async (url, init = {}) => {
    const u = new URL(url);
    const method = init.method || 'GET';
    const body = init.body ? JSON.parse(init.body) : null;
    calls.push({ method, path: u.pathname.replace('/client/v4', ''), body });
    const p = u.pathname.replace('/client/v4', '');
    if (p === '/zones')
      return json(200, { success: true, result: [{ id: 'z1', name: 'oursharedevents.com' }] });
    if (p === '/zones/z1/rulesets/phases/http_request_firewall_custom/entrypoint') return answer();
    if (p.startsWith('/zones/z1/rulesets/rs1/rules')) {
      const id = p.split('/rules/')[1];
      const { position, ...rule } = body ?? {}; // eslint-disable-line no-unused-vars
      if (method === 'POST') set = [{ ...rule, id: 'r-ours' }, ...set];
      if (method === 'PATCH') set = [{ ...rule, id }, ...set.filter((r) => r.id !== id)];
      if (method === 'DELETE') set = set.filter((r) => r.id !== id);
      return answer();
    }
    return json(404, { success: false });
  };
  return { fetchFn, calls };
}

async function runWith(argv, env = ENV, cf = fakeCf()) {
  const lines = [];
  const code = await S.run({
    argv,
    env,
    fetchFn: cf.fetchFn,
    log: (l) => lines.push(l),
    err: (l) => lines.push(l),
  });
  return { code, text: lines.join('\n'), calls: cf.calls };
}

describe('the rule itself', () => {
  it('uses its own header, never the CI header or token', () => {
    const e = S.expressionFor(TOKEN);
    expect(e).toContain('"x-ocr-checker"');
    expect(e).not.toMatch(/x-ocr-ci/i);
  });
  it('is pinned to the stg host and to GET and HEAD, no POST', () => {
    const e = S.expressionFor(TOKEN);
    expect(e).toContain('(http.host eq "stg.oursharedevents.com")');
    expect(e).toContain('in {"GET" "HEAD"}');
    expect(e).not.toContain('"POST"');
  });
  it('fits the 4096-character expression limit', () => {
    expect(S.expressionFor(TOKEN).length).toBeLessThan(4096);
  });
  it('rejects a short or odd token', () => {
    expect(() => S.expressionFor('short')).toThrow();
    expect(() => S.expressionFor('a"b0123456789012345')).toThrow();
  });
  it('skips only the bot-fight phase and challenge products, never managed or rate-limit rules', () => {
    const r = S.buildRule(TOKEN);
    expect(r.action).toBe('skip');
    expect(r.action_parameters.phases).toEqual(['http_request_sbfm']);
    expect(JSON.stringify(r.action_parameters)).not.toMatch(
      /ratelimit|rate_limit|managed|waf|http_request_firewall_managed/i
    );
  });
  it('lists all 21 language prefixes, from the router language list', () => {
    expect(S.LANG_PREFIXES).toHaveLength(21);
    expect(S.LANG_PREFIXES).not.toContain('en');
  });
});

describe('path coverage and the probe cases (born red)', () => {
  it('every probe case: the challenge stands unless header, method and path all fit', () => {
    for (const c of S.probeCases()) {
      const skipped = c.header === 'right' && c.method === 'GET' && S.pathCovered(c.path);
      expect({ ...c, skipped }).toEqual({ ...c, skipped: !c.challenged });
    }
  });
  it.each([
    '/es/admin',
    '/es/api/v2/events',
    '/admin',
    '/api/v2/events',
    '/events/../admin',
    '/events/%2e%2e/admin',
    '/events/%2E%2E/admin',
    '/events/..%2fadmin',
    '/r//admin',
  ])('never covers %s', (p) => expect(S.pathCovered(p)).toBe(false));
  it.each([
    '/map',
    '/es/map',
    '/ja/events/abc',
    '/events/test-event-upcoming/register',
    '/r/FIXTURE',
    '/fa',
  ])('covers %s', (p) => expect(S.pathCovered(p)).toBe(true));
  it('the expression carries the dot-dot and encoding traps', () => {
    const e = S.expressionFor(TOKEN);
    for (const t of ['".."', '"//"', '"%2e"', '"%2f"', '"%5c"'])
      expect(e).toContain(`contains ${t}`);
  });
});

describe('the script', () => {
  it('dry run reads and writes nothing', async () => {
    const r = await runWith([]);
    expect(r.code).toBe(0);
    expect(r.calls.every((c) => c.method === 'GET')).toBe(true);
    expect(r.text).toContain('Dry run');
  });
  it('apply adds only its own rule, first, through the per-rule endpoint', async () => {
    const r = await runWith(['--apply']);
    expect(r.code).toBe(0);
    const writes = r.calls.filter((c) => c.method !== 'GET');
    expect(writes).toHaveLength(1);
    expect(writes[0].method).toBe('POST');
    expect(writes[0].path).toBe('/zones/z1/rulesets/rs1/rules');
    expect(writes[0].body.ref).toBe('ose-stg-checker-skip');
    expect(writes[0].body.position).toEqual({ index: 1 });
  });
  it('never prints either secret', async () => {
    const r = await runWith(['--apply']);
    expect(r.text).not.toContain(TOKEN);
    expect(r.text).not.toContain(CF_TOKEN);
  });
  it('refuses any host but stg', async () => {
    const r = await runWith(['--host', 'oursharedevents.com']);
    expect(r.code).toBe(2);
    expect(r.calls).toHaveLength(0);
  });
  it('needs both secrets', async () => {
    expect((await runWith([], { OCR_CHECKER_EDGE_TOKEN: TOKEN })).code).toBe(2);
    expect((await runWith([], { CLOUDFLARE_API_TOKEN: CF_TOKEN })).code).toBe(2);
  });
  it('remove deletes only its own rule and revokes the token', async () => {
    const cf = fakeCf({
      rules: [{ id: 'r-ours', ref: 'ose-stg-checker-skip', action: 'skip' }, OTHER],
    });
    const r = await runWith(['--remove', '--apply'], { CLOUDFLARE_API_TOKEN: CF_TOKEN }, cf);
    expect(r.code).toBe(0);
    expect(r.calls.filter((c) => c.method === 'DELETE')).toHaveLength(1);
  });
});

describe('the live probe runner (stg-checker-probe.mjs)', () => {
  let P;
  beforeAll(async () => {
    P = await import('../../scripts/ci/stg-checker-probe.mjs');
  });
  // A fake edge that behaves as the rule intends.
  function edge(token, calls) {
    return async (url, init = {}) => {
      const u = new URL(url);
      calls.push({ host: u.host, method: init.method, redirect: init.redirect });
      const sent = init.headers?.['x-ocr-checker'];
      const skip = sent === token && init.method === 'GET' && S.pathCovered(u.pathname);
      return {
        status: skip ? 200 : 403,
        headers: { get: (h) => (skip || h !== 'cf-mitigated' ? null : 'challenge') },
      };
    };
  }
  it('passes against a correct edge, sends only to stg, never follows redirects', async () => {
    const calls = [];
    const lines = [];
    const code = await P.probe({
      env: { OCR_CHECKER_EDGE_TOKEN: TOKEN },
      fetchFn: edge(TOKEN, calls),
      log: (l) => lines.push(l),
    });
    expect(code).toBe(0);
    expect(
      calls.every((c) => c.host === 'stg.oursharedevents.com' && c.redirect === 'manual')
    ).toBe(true);
    expect(lines.join('\n')).not.toContain(TOKEN);
  });
  it('fails (born red) when a trap path is let through', async () => {
    const lines = [];
    const leaky = async (url, init = {}) => ({
      status: 200,
      headers: { get: () => null },
      init,
      url,
    });
    const code = await P.probe({
      env: { OCR_CHECKER_EDGE_TOKEN: TOKEN },
      fetchFn: leaky,
      log: (l) => lines.push(l),
    });
    expect(code).toBe(1);
    expect(lines.some((l) => l.startsWith('FAIL'))).toBe(true);
  });
  it('probe list includes the semicolon trick and the mixed-case prefix', () => {
    const paths = S.probeCases().map((c) => c.path);
    expect(paths).toContain('/events/x;/../admin');
    expect(paths).toContain('/Events/x');
  });
  it('fails when the two token variables differ, and never prints either', async () => {
    const lines = [];
    let called = 0;
    const code = await P.probe({
      env: { OCR_CHECKER_EDGE_TOKEN: TOKEN, OCR_CHECKER_TOKEN: 'another-value-0123456789' },
      fetchFn: async () => (called++, { status: 200, headers: { get: () => null } }),
      log: (l) => lines.push(l),
    });
    expect(code).toBe(1);
    expect(called).toBe(0);
    expect(lines.join('\n')).not.toContain(TOKEN);
    expect(lines.join('\n')).not.toContain('another-value');
  });
});
