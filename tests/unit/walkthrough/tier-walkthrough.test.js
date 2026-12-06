/**
 * The daily tier walkthrough (scripts/walkthrough/): what it may touch on
 * staging, how each tier's report is opened, and what the morning page and the
 * run summary carry. The walk itself was run end to end against a local worker
 * (PR body); these lock the parts that decide safety and what the owner sees.
 */
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const yaml = require('js-yaml');

const ROOT = join(__dirname, '..', '..', '..');
let W;
beforeAll(async () => {
  W = await import('../../../scripts/walkthrough/tier-walkthrough.mjs');
});

const row = (over = {}) => ({
  id: 'evt_1',
  brand_id: 'reciprocity-nights',
  title: 'Daily walkthrough · Anchor · 2026-11-28',
  data_class: 'synthetic',
  created_by: 'key:abc',
  status: 'active',
  created_at: '2026-11-28T10:40:00Z',
  ...over,
});

describe('tiers', () => {
  test('three tiers, each on a practice account, with the sponsor tier and report the plan names', () => {
    expect(W.TIERS.map((t) => t.id)).toEqual(['local', 'anchor', 'premium']);
    const by = Object.fromEntries(W.TIERS.map((t) => [t.id, t]));
    // lib/sponsor-allocation.ts: bronze = base, gold = mid, title = premium.
    expect(by.local.sponsorTier).toBe('bronze');
    expect(by.anchor.sponsorTier).toBe('gold');
    expect(by.premium.sponsorTier).toBe('title');
    // A sponsor link never carries premium depth (handlers/shared-report-read.ts).
    for (const t of W.TIERS) {
      if (t.report.role === 'sponsor') expect(t.report.depth).not.toBe('premium');
    }
    expect(by.premium.report).toEqual({ role: 'bar_owner', depth: 'premium' });
    // The map is the paid line (OSE-682): Local never expects it.
    expect(W.TIERS.map((t) => [t.id, t.paidReport, t.mapExpected])).toEqual([
      ['local', false, false],
      ['anchor', true, true],
      ['premium', true, true],
    ]);
  });

  test('every tier town is a test-area node the lifecycle seed knows', async () => {
    const L = await import('../../../scripts/lifecycle/event-lifecycle.mjs');
    for (const t of W.TIERS) expect(L.TEST_TOWNS).toContain(t.town);
  });

  test('tiersFor picks all or one, and refuses anything else', () => {
    expect(W.tiersFor('all')).toHaveLength(3);
    expect(W.tiersFor(undefined)).toHaveLength(3);
    expect(W.tiersFor(' Anchor ').map((t) => t.id)).toEqual(['anchor']);
    expect(() => W.tiersFor('gold')).toThrow(/unknown tier/);
  });

  test('scans made reach the floor, so the report can show a number', () => {
    expect(W.SCANS).toBe(W.FLOOR);
    expect(W.FLOOR).toBe(5);
  });
});

describe('which events the walk may archive', () => {
  const anchor = () => W.TIERS.find((t) => t.id === 'anchor');

  test('only its own: the prefix, the brand, synthetic and a key creator', () => {
    expect(W.isWalkthroughEvent(row(), anchor())).toBe(true);
    expect(W.isWalkthroughEvent(row({ brand_id: 'reciprocity-house' }), anchor())).toBe(false);
    expect(W.isWalkthroughEvent(row({ data_class: 'demo' }), anchor())).toBe(false);
    expect(W.isWalkthroughEvent(row({ created_by: 'matt@example.com' }), anchor())).toBe(false);
    expect(W.isWalkthroughEvent(row({ title: 'Trivia night' }), anchor())).toBe(false);
    // Another tier's event on the same brand is not this tier's.
    expect(
      W.isWalkthroughEvent(row({ title: 'Daily walkthrough · Local · 2026-11-28' }), anchor())
    ).toBe(false);
    expect(W.isWalkthroughEvent(null, anchor())).toBe(false);
  });

  test('archived ones are history: left out; the newest comes first', () => {
    const items = [
      row({ id: 'old', created_at: '2026-11-26T10:40:00Z' }),
      row({ id: 'gone', status: 'archived', created_at: '2026-11-27T10:40:00Z' }),
      row({ id: 'new', created_at: '2026-11-28T10:40:00Z' }),
      row({ id: 'theirs', created_by: 'someone' }),
    ];
    expect(W.walkthroughEventsOf(items, anchor()).map((e) => e.id)).toEqual(['new', 'old']);
  });
});

describe('the report link', () => {
  test('a sponsor link names its sponsor; the host link does not', () => {
    const [local, , premium] = W.TIERS;
    expect(W.mintBody(local, 'sp_1')).toEqual({
      role: 'sponsor',
      depth: 'local',
      ttl_days: 2,
      sponsor_id: 'sp_1',
    });
    expect(W.mintBody(premium, 'sp_1')).toEqual({
      role: 'bar_owner',
      depth: 'premium',
      ttl_days: 2,
    });
  });

  test('publishedScans reads a number, and a withheld count as null', () => {
    expect(W.publishedScans({ scans: 5 })).toBe(5);
    expect(W.publishedScans({ scans: null })).toBeNull();
    expect(W.publishedScans(null)).toBeNull();
  });
});

describe('the morning page and the run summary', () => {
  function sample() {
    const r = W.createResults({
      startedAt: '2026-11-28T10:40:00Z',
      base: 'https://stg.oursharedevents.com',
    });
    const e = r.tier(W.TIERS[1]);
    e.links['Event page'] = 'https://stg.oursharedevents.com/events/evt_1';
    e.links.Bad = 'javascript:alert(1)';
    W.stepOk(e, 'Create the event', true, 'ok', 'anchor/01-create.png');
    W.stepOk(e, 'SharedReport shows the map', false, 'no map <b>', null);
    e.screens.push({ name: 'Poster', file: 'anchor/02-poster.png' });
    return r;
  }

  test('the page shows every step and every screen, escapes text, and keeps only https links', () => {
    const html = W.galleryHtml(sample());
    expect(html).toContain('1. Create the event');
    expect(html).toContain('FAIL');
    expect(html).toContain('needs a look');
    expect(html).toContain('src="anchor/01-create.png"');
    expect(html).toContain('src="anchor/02-poster.png"');
    expect(html).toContain('no map &lt;b&gt;');
    expect(html).not.toContain('javascript:');
    // Nothing fetched from outside, and no hex colour (tokens rule, CLAUDE.md).
    expect(html).not.toMatch(/<script|https:\/\/fonts|#[0-9a-f]{3,6}\b/i);
  });

  test('the summary lists the tier, its result and the failed step', () => {
    const md = W.summaryMarkdown(sample());
    expect(md).toContain('| Anchor | FAIL | 1/2 |');
    expect(md).toContain('[Event page](https://stg.oursharedevents.com/events/evt_1)');
    expect(md).toContain('- Anchor: SharedReport shows the map (no map <b>)');
    expect(md).not.toContain('javascript:');
  });

  test('a table cell escapes backslashes before pipes, so a note cannot break the row', () => {
    const r = W.createResults({ startedAt: 'x', base: 'y' });
    const e = r.tier({ ...W.TIERS[0], label: 'a\\|b' });
    W.stepOk(e, 's', true);
    expect(W.summaryMarkdown(r)).toContain('| a\\\\\\|b | PASS |');
  });

  test('a tier passes only when every step passed', () => {
    const r = W.createResults({ startedAt: 'x', base: 'y' });
    const e = r.tier(W.TIERS[0]);
    expect(W.tierPassed(e)).toBe(false);
    W.stepOk(e, 'a', true);
    expect(W.tierPassed(e)).toBe(true);
    W.stepOk(e, 'b', false);
    expect(W.tierPassed(e)).toBe(false);
  });
});

describe('the runner and its workflow', () => {
  const run = readFileSync(join(ROOT, 'scripts', 'walkthrough', 'run.mjs'), 'utf8');
  const wf = yaml.load(
    readFileSync(join(ROOT, '.github', 'workflows', 'stg-tier-walkthrough.yml'), 'utf8')
  );
  const job = wf.jobs.walkthrough;

  test('the runner reaches staging only through the lifecycle guard', () => {
    expect(run).toMatch(/assertTarget\(env\.WALKTHROUGH_BASE_URL \|\| STAGING_BASE_URL/);
    // A SharedReport link is a bearer link: never kept in the results or the page.
    expect(run).not.toMatch(/links\.SharedReport\s*=/);
  });

  test('daily, by hand, only from main, one stg writer at a time', () => {
    const on = wf.on ?? wf[true];
    expect(on.schedule).toEqual([{ cron: '40 10 * * *' }]);
    expect(on.workflow_dispatch.inputs.tier.options).toEqual(['all', 'local', 'anchor', 'premium']);
    expect(job.if).toBe("${{ github.ref == 'refs/heads/main' }}");
    expect(wf.permissions).toEqual({ contents: 'read' });
  });

  test('secrets reach only the walk step, and the screenshots are kept even on a red run', () => {
    const withSecrets = job.steps.filter((s) => /secrets\./.test(JSON.stringify(s)));
    expect(withSecrets.map((s) => s.run)).toEqual(['node scripts/walkthrough/run.mjs']);
    const keep = job.steps.find((s) => String(s.uses || '').startsWith('actions/upload-artifact@'));
    expect(keep.if).toBe('always()');
    expect(keep.with.path).toBe('walkthrough-out/');
  });
});

describe('the language walk', () => {
  test('four languages by default, one of them right to left; none turns it off', () => {
    const all = W.langsFor('all');
    expect(all.map((l) => l.lang)).toEqual(['es', 'ar', 'zh-hans', 'hi']);
    expect(all.filter((l) => l.dir === 'rtl').map((l) => l.lang)).toEqual(['ar']);
    expect(W.langsFor('none')).toEqual([]);
    expect(W.langsFor('ar, es').map((l) => l.lang)).toEqual(['ar', 'es']);
    expect(() => W.langsFor('xx')).toThrow(/unknown language/);
  });

  const ar = { lang: 'ar', dir: 'rtl' };
  const good = {
    htmlLang: 'ar',
    htmlDir: 'rtl',
    links: [
      { href: '/ar/events/evt_1/register', hreflang: null },
      { href: '/events/evt_1/calendar.ics', hreflang: null },
      { href: '/events/evt_1/poster?kind=digital', hreflang: null },
      { href: '/privacy', hreflang: null },
      { href: '/events/evt_1', hreflang: 'en' },
      { href: 'https://example.org/x', hreflang: null },
    ],
  };

  test('a page in its language, direction and links passes', () => {
    expect(W.judgeLanguagePage(ar, good)).toEqual({ ok: true, problems: [] });
  });

  test('a wrong lang, a wrong direction and a link that drops the language each fail', () => {
    expect(W.judgeLanguagePage(ar, { ...good, htmlLang: 'en' }).ok).toBe(false);
    expect(W.judgeLanguagePage(ar, { ...good, htmlDir: 'ltr' }).ok).toBe(false);
    const dropped = W.judgeLanguagePage(ar, {
      ...good,
      links: [...good.links, { href: '/events?when=today', hreflang: null }],
    });
    expect(dropped.ok).toBe(false);
    expect(dropped.problems.join()).toContain('/events');
  });
});

// A browser error can quote the address it was opening, and the walkthrough
// opens the report with its signed token in the query string. Whatever a step
// note, a failed run's stderr line, results.json, the morning page or the
// Actions summary carries must not hold that token.
describe('walkthrough errors never carry a token', () => {
  const TOKEN = 'rpt_SECRETSECRETSECRET123';
  const nav = `page.goto: net::ERR_ABORTED at https://stg.example.test/report?event=evt_1&token=${TOKEN}\nCall log:\n  - navigating to "https://stg.example.test/report?event=evt_1&token=${TOKEN}", waiting until "networkidle"`;

  test('redactSensitiveQueryParams hides the value of every sensitive key and keeps the rest', () => {
    const out = W.redactSensitiveQueryParams(nav);
    expect(out).not.toContain(TOKEN);
    expect(out).toContain('event=evt_1');
    expect(out).toContain('token=[REDACTED]');
    for (const key of [
      't',
      'token',
      'access_token',
      'id_token',
      'refresh_token',
      'bearer',
      'auth',
      'authorization',
      'key',
      'api_key',
      'apikey',
      'secret',
      'signature',
      'sig',
      'pass',
    ]) {
      const o = W.redactSensitiveQueryParams(`see https://x.test/p?a=1&${key}=LEAKED&b=2).`);
      expect(o).not.toContain('LEAKED');
      expect(o).toContain('a=1');
      expect(o).toContain('b=2');
    }
  });

  test('a token in the fragment, a sponsor ?t= and an upper-case key are hidden too', () => {
    expect(W.redactSensitiveQueryParams('https://x.test/v#t=LEAKED')).not.toContain('LEAKED');
    expect(W.redactSensitiveQueryParams('https://x.test/sponsor?t=LEAKED')).not.toContain('LEAKED');
    expect(W.redactSensitiveQueryParams('https://x.test/r?TOKEN=LEAKED')).not.toContain('LEAKED');
  });

  test('the common variants are hidden by suffix, not by a list of names', () => {
    for (const key of [
      'w',
      'password',
      'passwd',
      'client_secret',
      'sessionToken',
      'session_token',
      'x-api-key',
      'accessKey',
      'oauth',
      'client_sig',
    ]) {
      const o = W.redactSensitiveQueryParams(`https://x.test/q?a=1&${key}=LEAKED`);
      expect(o).not.toContain('LEAKED');
      expect(o).toContain('a=1');
    }
  });

  test('an address inside another address (percent-encoded) is hidden', () => {
    const o = W.redactSensitiveQueryParams(
      'next=https%3A%2F%2Fx.test%2Fr%3Fevent%3D1%26token%3DLEAKED%26b%3D2'
    );
    expect(o).not.toContain('LEAKED');
  });

  test('a JSON body and a bearer header are hidden', () => {
    expect(W.redactSensitiveQueryParams('body {"token":"LEAKED","n":1}')).not.toContain('LEAKED');
    expect(
      W.redactSensitiveQueryParams(
        JSON.stringify(Object.fromEntries([['client' + 'Secret', 'LEAK' + 'ED']]), null, 1)
      )
    ).not.toContain('LEAKED');
    expect(W.redactSensitiveQueryParams('Authorization: Bearer LEAKED.abc-def')).not.toContain(
      'LEAKED'
    );
    expect(W.redactSensitiveQueryParams('body {"n":1,"title":"hello"}')).toBe(
      'body {"n":1,"title":"hello"}'
    );
  });

  test('a semicolon separator is hidden', () => {
    const o = W.redactSensitiveQueryParams('https://x.test/r?a=1;token=LEAKED;b=2');
    expect(o).not.toContain('LEAKED');
    expect(o).toContain('a=1');
    expect(o).toContain('b=2');
  });

  test("a percent-encoded key name and a value holding ) or ' are hidden whole", () => {
    expect(W.redactSensitiveQueryParams('https://x.test/r?%74=LEAKED&a=1')).not.toContain('LEAKED');
    expect(W.redactSensitiveQueryParams('https://x.test/r?a=1&to%6Ben=LEAKED')).not.toContain(
      'LEAKED'
    );
    expect(
      W.redactSensitiveQueryParams('https://x.test/r?token=prefix)SECRET_SUFFIX&a=1')
    ).not.toContain('SECRET_SUFFIX');
    expect(W.redactSensitiveQueryParams("https://x.test/r?token=pre'LEAKED")).not.toContain(
      'LEAKED'
    );
    expect(W.redactSensitiveQueryParams('https://x.test/r?%74=LEAKED&a=1')).toContain('a=1');
    expect(W.redactSensitiveQueryParams('https://x.test/r?%zz=1&a=2')).toContain('a=2');
  });

  test('a value is kept only when it is plain; escapes, nesting and escaped quotes are hidden whole', () => {
    const r = (t) => W.redactSensitiveQueryParams(t);
    // an encoded separator inside a sensitive value belongs to the value
    for (const sep of ['%26', '%23', '%3B', '%3b']) {
      expect(r(`https://x.test/r?token=prefix${sep}LEAKED&b=2`)).not.toContain('LEAKED');
    }
    // a nested address in a harmless-looking key is judged by what it holds
    expect(
      r('https://outer.test/login?next=https%3A%2F%2Fx.test%2Fr%3Ftoken%3DLEAKED%26b%3D2')
    ).not.toContain('LEAKED');
    expect(r('https://outer.test/login?next=https://x.test/r?token=LEAKED&b=2')).not.toContain(
      'LEAKED'
    );
    // an escaped quote does not end a JSON string
    expect(r(JSON.stringify({ password: 'prefix"LEAKED' }))).not.toContain('LEAKED');
    expect(r(JSON.stringify({ a: 1, token: 'x\\y"LEAKED"z', b: 2 }))).not.toContain('LEAKED');
    // what is plain stays
    expect(r('https://x.test/events?when=today&lang=ar#top')).toBe(
      'https://x.test/events?when=today&lang=ar#top'
    );
  });

  test('text with no address, an ordinary parameter and empty input pass through unchanged', () => {
    expect(W.redactSensitiveQueryParams('check-in answered 500')).toBe('check-in answered 500');
    expect(W.redactSensitiveQueryParams('https://x.test/events?when=today&lang=ar')).toBe(
      'https://x.test/events?when=today&lang=ar'
    );
    expect(W.redactSensitiveQueryParams('')).toBe('');
    expect(W.redactSensitiveQueryParams(undefined)).toBe('');
  });

  test('safeErrorNote redacts an Error or a string, then cuts to 300 characters', () => {
    expect(W.safeErrorNote(new Error(nav))).not.toContain(TOKEN);
    expect(W.safeErrorNote(nav)).not.toContain(TOKEN);
    // The token sits past the cut when the note is long: redact first, then cut.
    expect(W.safeErrorNote(`${'x'.repeat(280)} https://x.test/r?token=${TOKEN}`)).not.toContain(
      'SECRETSECRET'
    );
    expect(W.safeErrorNote(new Error('y'.repeat(900))).length).toBe(300);
    expect(W.safeErrorNote(undefined)).toBe('');
  });

  test('stepOk keeps a token out of the step even when a caller forgets to redact', () => {
    const e = { steps: [] };
    W.stepOk(e, 'Open the report', false, nav, null);
    expect(JSON.stringify(e.steps)).not.toContain(TOKEN);
  });

  test('every error path in run.mjs goes through the redactor', () => {
    const run = readFileSync(join(ROOT, 'scripts', 'walkthrough', 'run.mjs'), 'utf8');
    expect(run).not.toMatch(/err\s*&&\s*err\.message/);
    expect(run).toContain('safeErrorNote');
  });
});
