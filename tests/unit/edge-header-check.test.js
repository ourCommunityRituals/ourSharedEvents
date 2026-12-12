// Born red: a fixture that carries each banned thing must be caught, a clean one must not.
let c;
beforeAll(async () => {
  c = await import('../e2e/helpers/edge-header-check');
});

const CLEAN_BODY = '<html><head><title>Events</title></head><body><h1>Events</h1></body></html>';
const BEACON =
  '<script defer src="https://static.cloudflareinsights.com/beacon.min.js" data-cf-beacon=\'{"token":"x"}\'></script>';

describe('edgeHeaderProblems', () => {
  it('passes a clean page', () => {
    expect(
      c.edgeHeaderProblems({ server: 'cloudflare', 'content-type': 'text/html' }, CLEAN_BODY)
    ).toEqual([]);
  });
  it('catches the Web Analytics beacon in the body, in any case', () => {
    expect(c.edgeHeaderProblems({}, CLEAN_BODY.replace('</body>', `${BEACON}</body>`))).toEqual([
      'the page body contains "cloudflareinsights"',
    ]);
    expect(c.edgeHeaderProblems({}, 'CloudflareInsights')).toHaveLength(1);
  });
  it('catches a nel header and a report-to header, any header-name case', () => {
    expect(c.edgeHeaderProblems({ NEL: '{}' }, CLEAN_BODY)).toEqual([
      'the response carries a "nel" header',
    ]);
    expect(c.edgeHeaderProblems({ 'Report-To': '{}' }, CLEAN_BODY)).toEqual([
      'the response carries a "report-to" header',
    ]);
    expect(c.edgeHeaderProblems({ nel: '{}', 'report-to': '{}' }, BEACON)).toHaveLength(3);
  });
  it('never returns a header value', () => {
    const secretish = ['https://a.nel.cloudflare.com/report/v4?s=', 'zzvalue'].join('');
    const text = c.edgeHeaderProblems({ 'report-to': secretish }, CLEAN_BODY).join(' ');
    expect(text).not.toContain('zzvalue');
  });
  it('is not fooled by a header whose name only contains nel', () => {
    expect(c.edgeHeaderProblems({ channel: 'x', 'x-nelson': 'y' }, CLEAN_BODY)).toEqual([]);
  });
});

describe('ciTokenHeaders', () => {
  const T = 'fake-token-for-test';
  it('sends the header to the staging host only', () => {
    expect(c.ciTokenHeaders('https://stg.oursharedevents.com', T)).toEqual({ 'X-OCR-CI': T });
    for (const base of [
      ['https://', 'oursharedevents', '.com'].join(''),
      'https://stg.oursharedevents.com.evil.test',
      'https://stg.ourwkrp.com',
      'http://localhost:8787',
      'not a url',
    ]) {
      expect(c.ciTokenHeaders(base, T), base).toEqual({});
    }
    expect(c.ciTokenHeaders('https://stg.oursharedevents.com', '')).toEqual({});
  });
});

describe('wiring', () => {
  const { readFileSync } = require('node:fs');
  const { join } = require('node:path');
  it('a workflow step runs the spec', () => {
    const wf = readFileSync(
      join(__dirname, '..', '..', '.github/workflows/oursharedevents-ci.yml'),
      'utf8'
    );
    expect(wf).toContain('tests/e2e/3-flows/edge-headers.spec.ts');
  });
});
