/**
 * demo-hosts.spec.ts — the host-type demo pages (/demo/hosts and /demo/hosts/:type).
 *
 * Born red: raise the fair's third stall to 5 or more and "withholds a count
 * under 5" fails; add a cookie header or a person's name field and the
 * "traffic, never people" case fails.
 */
import { describe, it, expect } from 'vitest';
import { handleHostsDemo, HOST_PAGES } from '../src/handlers/demo-hosts';

describe('host-type demo pages', () => {
  it('the index links every host page', async () => {
    const html = await handleHostsDemo(null).text();
    for (const h of HOST_PAGES) expect(html).toContain(`/demo/hosts/${h.slug}`);
  });

  it('every page is 200 with one <h1> and the demo banner', async () => {
    for (const h of HOST_PAGES) {
      const res = handleHostsDemo(h.slug);
      expect(res.status).toBe(200);
      const html = await res.text();
      expect((html.match(/<h1\b/g) ?? []).length, h.slug).toBe(1);
      expect(html).toContain(`Demo — ${h.title.replace(/'/g, '&#39;')}`);
      expect(res.headers.get('set-cookie')).toBeNull();
    }
  });

  it('an unknown host is a 404', () => {
    expect(handleHostsDemo('no-such-site').status).toBe(404);
  });

  it('withholds a count under 5 and rounds the rest down to a multiple of 5', async () => {
    const fair = await handleHostsDemo('fair').text();
    expect(fair).toContain('Fewer than 5');
    expect(fair).toContain('<td>55</td>');
    expect(fair).toContain('<td>30</td>');
    expect(fair).not.toContain('<td>4</td>');
  });

  it('a private place says it stays off the map by the host’s choice', async () => {
    expect(await handleHostsDemo('backyard').text()).toContain('Off the map');
  });

  it('boosters says adults-only is a host rule, not an age check, and shows no name or address', async () => {
    const html = await handleHostsDemo('boosters').text();
    expect(html).toContain('not an age check');
    expect(html).not.toContain('No one under 18');
    for (const h of HOST_PAGES) {
      const page = await handleHostsDemo(h.slug).text();
      expect(page).not.toMatch(/<input|@[a-z0-9-]+\.[a-z]{2,}|\bcookie\b/i);
    }
  });

  it('the fair says per-stall counts are a paid-report example', async () => {
    expect(await handleHostsDemo('fair').text()).toContain('paid-report example');
  });

  it('the park does not promise that an address is never shown', async () => {
    const html = await handleHostsDemo('park').text();
    expect(html).not.toContain('never an address');
    expect(html).toContain('shown as written');
  });

  it('the figures say a real report withholds hourly counts under 5', async () => {
    expect(await handleHostsDemo('bar').text()).toContain('hourly count under 5 is withheld');
  });

  it('every event is marked as a stand-in', () => {
    for (const h of HOST_PAGES) expect(h.event).toContain('(stand-in)');
  });
});
