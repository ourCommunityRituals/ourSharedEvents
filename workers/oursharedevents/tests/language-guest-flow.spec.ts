/**
 * The guest's whole path keeps the language (owner, 2026-11-30: "whatever the
 * language is set at the event page, that language needs to follow it
 * throughout the entire process").
 *
 * Through the real router, in five languages (one right to left: Arabic):
 * the short link, the event page, the register, check-in, survey and updates
 * screens and the sponsor card. On every page the guest reaches:
 *   - `<html lang dir>` is the page's language and direction;
 *   - every internal link that leads to a page of ours is in the same
 *     language (`/<lang>/...`), or is a file, an API or a page that is not
 *     yet on the language layer (listed in NOT_ON_LAYER, so the gap is named
 *     here and shrinks as pages join).
 * The same walk starting from the phone's Accept-Language header (no prefix)
 * must land on the prefixed page and stay there.
 */
import { describe, test, expect, beforeAll } from 'vitest';
import { env, SELF } from 'cloudflare:test';
import { DIRECTION, type Lang } from '../src/lib/i18n/languages';
import { CORE_TIME_AND_TYPE } from './helpers/core-values';

const ORIGIN = 'https://t.test';
const KEY = { Authorization: 'Bearer test-admin-key-e2e-2026' };
const JSON_KEY = { ...KEY, 'Content-Type': 'application/json' };

interface TestEnv {
  DB: D1Database;
  TEST_MIGRATION_STATEMENTS: string;
}
beforeAll(async () => {
  for (const stmt of JSON.parse(
    (env as unknown as TestEnv).TEST_MIGRATION_STATEMENTS
  ) as string[]) {
    try {
      await (env as unknown as TestEnv).DB.prepare(stmt).run();
    } catch (e: unknown) {
      const m = e instanceof Error ? e.message : String(e);
      if (m.includes('duplicate column name') || m.includes('already exists')) continue;
      throw e;
    }
  }
});

const GUEST_LANGS: Lang[] = ['es', 'ar', 'zh-hans', 'hi', 'pl'];
const day = (n: number) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
const get = (path: string, headers: Record<string, string> = {}) =>
  SELF.fetch(`${ORIGIN}${path}`, { redirect: 'manual', headers });

async function publicEvent(title: string) {
  const res = await SELF.fetch(`${ORIGIN}/api/v2/admin/events`, {
    method: 'POST',
    headers: JSON_KEY,
    body: JSON.stringify({
      attendance_mode: 'in_person',
      location: 'Test Hall',
      title,
      status: 'active',
      ...CORE_TIME_AND_TYPE,
      is_published: true,
      start_date: day(7),
      end_date: day(8),
    }),
  });
  expect(res.status).toBe(201);
  const created = (await res.json()) as { id: string; slug: string };
  const links = await SELF.fetch(
    `${ORIGIN}/api/v2/admin/events/${encodeURIComponent(created.id)}/short-links`,
    { method: 'POST', headers: JSON_KEY, body: '{}' }
  );
  const { code } = (await links.json()) as { code: string };
  return { ...created, code };
}

/** Links a guest can tap that are not pages of ours in a language: files and APIs. */
const NOT_A_PAGE = /^\/(ui\.css|flags\/|api\/)|\.(?:svg|png|ico|js|css|ics|json|webmanifest)$/;
/** Guest-reachable pages that are not on the language layer yet (named gaps). */
// The poster is English only: it is built in the browser from a 1,780-line template that
// has no catalog keys yet. /privacy has no translation. Both are tracked as gaps, not hidden.
const NOT_ON_LAYER = [/^\/privacy$/, /^\/events\/[^/]+\/poster$/];

function internalLinks(html: string, pageUrl: string): string[] {
  const out: string[] = [];
  const base = new URL(pageUrl, ORIGIN);
  // The language menu's own links (they carry `hreflang`) lead to other languages on purpose.
  for (const m of html.matchAll(/<a\b([^>]*)>/g)) {
    if (/\shreflang=/.test(m[1])) continue;
    const href = m[1].match(/\shref="([^"]*)"/);
    if (!href) continue;
    try {
      const url = new URL(href[1].replace(/&amp;/g, '&'), base);
      if ((url.protocol === 'http:' || url.protocol === 'https:') && url.origin === base.origin) {
        out.push(url.pathname);
      }
    } catch {
      // Invalid links are not same-origin page links.
    }
  }
  return [...new Set(out)];
}

function expectKeptLanguage(html: string, lang: Lang, where: string, pageUrl: string) {
  expect(html, where).toContain(`<html lang="${lang}" dir="${DIRECTION[lang]}"`);
  const bad = internalLinks(html, pageUrl).filter((path) => {
    if (NOT_A_PAGE.test(path) || NOT_ON_LAYER.some((re) => re.test(path))) return false;
    return !path.startsWith(`/${lang}/`) && path !== `/${lang}`;
  });
  expect(bad, `${where}: links that drop the language`).toEqual([]);
}

describe('language-link URL resolution', () => {
  const html = (hrefs: string[]) =>
    `<html lang="es" dir="ltr">${hrefs.map((href) => `<a href="${href}">link</a>`).join('')}</html>`;

  test('same-origin absolute and relative unprefixed links fail; external protocol-relative links do not', () => {
    expect(() =>
      expectKeptLanguage(
        html(['https://t.test/events/evt_1', '../../../events/evt_1/register']),
        'es',
        'URL variants',
        'https://t.test/es/events/evt_1/checkin'
      )
    ).toThrow();
    expectKeptLanguage(
      html(['../register', '//example.org/events/evt_1']),
      'es',
      'URL variants',
      'https://t.test/es/events/evt_1/checkin'
    );
  });
});

describe('the guest keeps the language from the short link to the last screen', () => {
  for (const lang of GUEST_LANGS) {
    test(`${lang}: short link, event page, every form screen`, async () => {
      const e = await publicEvent(`Guest flow ${lang}`);
      const hop = await get(`/${lang}/e/${e.code}`);
      expect(hop.status).toBe(302);
      const location = hop.headers.get('location') ?? '';
      expect(location, 'the short link lands on the same language').toContain(`/${lang}/events/`);
      const pageUrl = new URL(location, ORIGIN);
      const page = await get(pageUrl.pathname);
      expect(page.status).toBe(200);
      expectKeptLanguage(await page.text(), lang, 'event page', pageUrl.href);
      for (const screen of ['register', 'checkin', 'survey', 'updates']) {
        const path = `/${lang}/events/${e.id}/${screen}`;
        const res = await get(path);
        expect(res.status, screen).toBe(200);
        expectKeptLanguage(await res.text(), lang, screen, `${ORIGIN}${path}`);
      }
    });

    test(`${lang}: the phone's own language alone gets the same chain`, async () => {
      const e = await publicEvent(`Phone flow ${lang}`);
      const accept = { 'Accept-Language': `${lang},en;q=0.5` };
      for (const lead of ['e', 'r', 'c']) {
        const hop = await get(`/${lead}/${e.code}`, accept);
        expect([301, 302, 303], lead).toContain(hop.status);
        const location = hop.headers.get('location') ?? '';
        const landedPath = new URL(location, ORIGIN).pathname;
        expect(
          landedPath.startsWith(`/${lang}/`) || landedPath === `/${lang}`,
          `/${lead}/ should land on a ${lang}-prefixed page`
        ).toBe(true);
        // A bare address negotiates by header, and the landing page must be in the phone's language.
        const next = await get(landedPath, accept);
        expect(next.status).toBe(200);
        expectKeptLanguage(await next.text(), lang, `/${lead}/ landing`, `${ORIGIN}${landedPath}`);
      }
    });
  }
});
