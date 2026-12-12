/**
 * No link may rely on a `javascript:` address (owner, 2026-12-12).
 *
 * The /privacy page had `<a href="javascript:history.back()">`. Opened from a QR
 * code or a shared link there is no history, so it did nothing, and the page's own
 * policy (script-src 'none') blocks the script anyway. It also fails with scripts
 * off and for keyboard and screen-reader users. A Back link needs a real address.
 */
import { describe, expect, test } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { handlePrivacyPage } from '../src/handlers/privacy';

const SRC = join(__dirname, '..', 'src');

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? sources(p) : /\.(ts|html)$/.test(name) ? [p] : [];
  });
}

describe('/privacy Back link', () => {
  test('is a real address that works with no history and no script', async () => {
    const html = await handlePrivacyPage().text();
    const back = html.match(/<a\b[^>]*data-testid="privacy-back"[^>]*>/)?.[0] ?? '';
    expect(back, 'the Back link is on the page').not.toBe('');
    expect(back).not.toMatch(/javascript:/i);
    expect(back).toMatch(/href="\/"/);
  });

  test('the Back link needs no script to go anywhere', async () => {
    const html = await handlePrivacyPage().text();
    expect(html).toMatch(/<a href="\/" class="back" data-testid="privacy-back">/);
  });
});

describe('no page links to a javascript: address', () => {
  test('no source file writes href="javascript:"', () => {
    const bad = sources(SRC).filter((f) =>
      /href=["']\s*javascript:/i.test(readFileSync(f, 'utf8'))
    );
    expect(bad.map((f) => f.slice(SRC.length))).toEqual([]);
  });
});

describe('/privacy contact address works with no mail app', () => {
  const ADDR = 'privacy@oursharedevents.com';

  test('every mention keeps the visible address and the mailto link', async () => {
    const html = await handlePrivacyPage().text();
    const links = html.match(/<a\b[^>]*data-copy-address="[^"]*"[^>]*>[^<]*<\/a>/g) ?? [];
    expect(links.length, 'the three places the page gives the address').toBe(3);
    for (const a of links) {
      expect(a).toContain(`href="mailto:${ADDR}"`);
      expect(a).toContain(`data-copy-address="${ADDR}"`);
      expect(a).toContain(`>${ADDR}</a>`);
    }
    expect((html.match(/href="mailto:/g) ?? []).length).toBe(links.length);
  });

  test('one nonce script adds a Copy address button; the CSP allows only that nonce', async () => {
    const res = handlePrivacyPage();
    const csp = res.headers.get('Content-Security-Policy') ?? '';
    const html = await res.text();
    const nonce = csp.match(/script-src 'nonce-([^']+)'/)?.[1] ?? '';
    expect(nonce, "script-src is the page's own nonce, nothing else").not.toBe('');
    expect(csp).not.toMatch(/script-src[^;]*('unsafe-inline'|'self'|\*)/);
    const scripts = html.match(/<script\b[^>]*>/gi) ?? [];
    expect(scripts).toEqual([`<script nonce="${nonce}">`]);
    expect(html).toContain('Copy address');
    expect(html).toContain('navigator.clipboard');
    expect(html, 'announced to screen readers').toContain('role="status"');
    expect(html, 'hub button classes, no new CSS').toContain('btn btn-outline');
  });

  test('a new nonce on every request', () => {
    const n = () => handlePrivacyPage().headers.get('Content-Security-Policy');
    expect(n()).not.toEqual(n());
  });
});
