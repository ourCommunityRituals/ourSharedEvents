#!/usr/bin/env node
// The daily tier walkthrough on staging (see tier-walkthrough.mjs for the walk):
//   node scripts/walkthrough/run.mjs [all|local|anchor|premium]
//
// Writes walkthrough-out/: index.html (the morning page), one folder of
// screenshots per tier, results.json, and the run summary when GITHUB_STEP_SUMMARY
// is set. Exit 1 when any step of any tier failed, after every tier has run.
//
// Environment:
//   ADMIN_KEY, CF_ACCESS_CLIENT_ID, CF_ACCESS_CLIENT_SECRET   staging secrets (required)
//   OCR_CI_EDGE_TOKEN       lets the page reads past the staging edge challenge
//   WALKTHROUGH_BASE_URL    only for a local worker (with WALKTHROUGH_ALLOW_LOCAL=1, never in CI)
//   WALKTHROUGH_REPORT_WAIT_MS   how long to wait for the scans to reach the report (default 120000)
//
// Secrets go in request headers only, never in a log line or the results.
/* eslint-disable security/detect-non-literal-fs-filename -- writes the run's own output folder */
import { mkdirSync, readFileSync, writeFileSync, appendFileSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import {
  STAGING_BASE_URL,
  START_TIME,
  assertTarget,
  chicagoDate,
  createSite,
  placesFrom,
} from '../lifecycle/event-lifecycle.mjs';
import {
  SCANS,
  TITLE_PREFIX,
  createResults,
  eventTitle,
  galleryHtml,
  mintBody,
  publishedScans,
  sponsorName,
  stepOk,
  summaryMarkdown,
  tierPassed,
  tiersFor,
  langsFor,
  judgeLanguagePage,
  walkthroughEventsOf,
} from './tier-walkthrough.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const OUT = join(ROOT, 'walkthrough-out');
const SECRETS = [
  'ADMIN_KEY',
  'CF_ACCESS_CLIENT_ID',
  'CF_ACCESS_CLIENT_SECRET',
  'OCR_CI_EDGE_TOKEN',
];
const SENSITIVE_QUERY_KEY_RE =
  /^(?:token|access_token|id_token|refresh_token|bearer|auth|authorization|key|api[_-]?key|secret|signature|sig)$/i;

export function redactSensitiveQueryParams(text) {
  if (!text) return text;
  return text.replace(/https?:\/\/[^\s)<>"']+/gi, (raw) => {
    const trimmed = raw.replace(/[),.;:!?]+$/, '');
    const suffix = raw.slice(trimmed.length);
    const question = trimmed.indexOf('?');
    if (question < 0) return trimmed + suffix;
    const hash = trimmed.indexOf('#', question);
    const queryEnd = hash < 0 ? trimmed.length : hash;
    const params = new URLSearchParams(trimmed.slice(question + 1, queryEnd));
    let changed = false;
    for (const key of params.keys()) {
      if (SENSITIVE_QUERY_KEY_RE.test(key)) {
        params.set(key, '[REDACTED]');
        changed = true;
      }
    }
    return (
      (changed
        ? `${trimmed.slice(0, question)}?${params.toString()}${hash < 0 ? '' : trimmed.slice(hash)}`
        : trimmed) + suffix
    );
  });
}

export function safeErrorNote(err) {
  const raw = String((err && err.message) || err || '');
  return redactSensitiveQueryParams(raw).slice(0, 300);
}
const PHONE = { width: 390, height: 844 };
const DESK = { width: 1280, height: 800 };
const TZ = 'America/Chicago';
// A phone's browser; the headless default is classed as automated by the edge.
const PHONE_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1';

const q = encodeURIComponent;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const readJson = (rel) => JSON.parse(readFileSync(join(ROOT, rel), 'utf8'));

function slug(s) {
  return String(s)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 48);
}

export async function main(argv = process.argv.slice(2), env = process.env) {
  for (const name of SECRETS) {
    const v = env[name];
    if (typeof v === 'string' && v !== '' && env.GITHUB_ACTIONS === 'true') {
      for (const line of v.split(/\r?\n/)) if (line) process.stdout.write(`::add-mask::${line}\n`);
    }
  }
  const inCi = env.CI === 'true' || env.GITHUB_ACTIONS === 'true';
  const base = assertTarget(env.WALKTHROUGH_BASE_URL || STAGING_BASE_URL, {
    allowLocal: env.WALKTHROUGH_ALLOW_LOCAL === '1',
    inCi,
  });
  const onStaging = base === STAGING_BASE_URL;
  if (onStaging && (!env.CF_ACCESS_CLIENT_ID || !env.CF_ACCESS_CLIENT_SECRET)) {
    throw new Error('CF_ACCESS_CLIENT_ID and CF_ACCESS_CLIENT_SECRET are not set');
  }
  const tiers = tiersFor(argv[0] || env.WALKTHROUGH_TIER || 'all');
  // The guest's languages for the language walk (default: all four; 'none' skips it).
  const guestLangs = langsFor(env.WALKTHROUGH_LANGS ?? 'all');
  const reportWaitMs = Number(env.WALKTHROUGH_REPORT_WAIT_MS || 120_000);

  const site = createSite({
    baseUrl: base,
    adminKey: env.ADMIN_KEY,
    accessClientId: env.CF_ACCESS_CLIENT_ID,
    accessClientSecret: env.CF_ACCESS_CLIENT_SECRET,
    edgeToken: env.OCR_CI_EDGE_TOKEN || '',
  });
  // Headers for the browser: the edge pass on every page; the admin key and the
  // Access pair only on the admin site's own requests (adminContext below).
  const edge = env.OCR_CI_EDGE_TOKEN ? { 'X-OCR-CI': env.OCR_CI_EDGE_TOKEN } : {};
  const access =
    env.CF_ACCESS_CLIENT_ID && env.CF_ACCESS_CLIENT_SECRET
      ? {
          'CF-Access-Client-Id': env.CF_ACCESS_CLIENT_ID,
          'CF-Access-Client-Secret': env.CF_ACCESS_CLIENT_SECRET,
        }
      : {};

  const places = placesFrom(readJson('stock/nodes.json'), readJson('stock/seed/seed.json'));
  const today = chicagoDate(Date.now());

  rmSync(OUT, { recursive: true, force: true });
  mkdirSync(OUT, { recursive: true });
  const results = createResults({ startedAt: new Date().toISOString(), base });

  const browser = await chromium.launch(
    env.PW_CHROMIUM_PATH ? { executablePath: env.PW_CHROMIUM_PATH } : {}
  );
  const origin = new URL(base).origin;

  /** A fresh phone: its own cookies, so each one is a new anonymous visitor. */
  async function phone(viewport = PHONE, locale = 'en-US') {
    const context = await browser.newContext({
      viewport,
      userAgent: PHONE_UA,
      locale,
      timezoneId: TZ,
    });
    if (Object.keys(edge).length) {
      await context.route(
        (url) => url.origin === origin,
        (route) => route.continue({ headers: { ...route.request().headers(), ...edge } })
      );
    }
    return context;
  }

  /** The organizer's browser: the admin key on the site's own requests only. */
  async function adminContext(viewport = PHONE) {
    const context = await browser.newContext({ viewport, locale: 'en-US', timezoneId: TZ });
    const headers = { ...edge, ...access, Authorization: `Bearer ${env.ADMIN_KEY}` };
    await context.route(
      (url) => url.origin === origin,
      (route) => route.continue({ headers: { ...route.request().headers(), ...headers } })
    );
    return context;
  }

  try {
    for (const tier of tiers) {
      const entry = results.tier(tier);
      const dir = join(OUT, tier.id);
      mkdirSync(dir, { recursive: true });
      let n = 0;
      async function shot(page, name, { full = false, locator = null } = {}) {
        n += 1;
        const file = `${String(n).padStart(2, '0')}-${slug(name)}.png`;
        try {
          if (locator)
            await page
              .locator(locator)
              .first()
              .screenshot({ path: join(dir, file) });
          else await page.screenshot({ path: join(dir, file), fullPage: full });
          entry.screens.push({ name, file: `${tier.id}/${file}` });
          return `${tier.id}/${file}`;
        } catch {
          return null;
        }
      }
      /** One step: a thrown error is a failed step, and the walk goes on where it can. */
      async function step(name, fn) {
        try {
          const out = await fn();
          const r = out && typeof out === 'object' ? out : { ok: Boolean(out) };
          stepOk(entry, name, r.ok !== false, r.note, r.shot || null);
          process.stdout.write(
            `${r.ok !== false ? 'PASS' : 'FAIL'} ${tier.label}: ${name}${r.note ? ` (${r.note})` : ''}\n`
          );
          return r.ok !== false;
        } catch (err) {
          const note = safeErrorNote(err);
          stepOk(entry, name, false, note, null);
          process.stdout.write(`FAIL ${tier.label}: ${name} (${note})\n`);
          return false;
        }
      }

      async function list() {
        const items = [];
        let cursor = null;
        for (let p = 0; p < 20; p++) {
          const qs = `?mine=1&limit=100${cursor ? `&cursor=${q(cursor)}` : ''}`;
          const res = await site.admin('GET', `/api/v2/admin/events${qs}`);
          if (res.status !== 200 || !res.json || !Array.isArray(res.json.items)) {
            throw new Error(`the admin list answered ${res.status}`);
          }
          items.push(...res.json.items);
          const pg = res.json.pagination || {};
          if (!pg.hasMore || !pg.nextCursor) break;
          cursor = pg.nextCursor;
        }
        return items;
      }

      async function mint(eventId, sponsorId) {
        const res = await site.admin(
          'POST',
          `/api/v2/admin/events/${q(eventId)}/shared-report/mint-link`,
          mintBody(tier, sponsorId)
        );
        if (res.status !== 200 || !res.json || typeof res.json.token !== 'string') {
          throw new Error(`mint-link answered ${res.status} ${(res.json && res.json.code) || ''}`);
        }
        return res.json.token;
      }

      async function reportShots(evId, token, label, { layers = false } = {}) {
        const ctx = await phone();
        const page = await ctx.newPage();
        try {
          await page.goto(`${base}/report?event=${q(evId)}&token=${q(token)}`, {
            waitUntil: 'networkidle',
          });
          const article = page.locator('[data-testid="signed-link-report-article"]');
          const signedLinkError = page.locator('[data-testid="signed-link-error"]:visible');
          const ready = await Promise.race([
            article
              .waitFor({ state: 'visible', timeout: 20_000 })
              .then(() => 'article'),
            signedLinkError
              .waitFor({ state: 'visible', timeout: 20_000 })
              .then(() => 'error'),
          ]);
          if (ready === 'error') {
            throw new Error('signed-link report failed: signed-link error is visible');
          }
          // The map draws its layers after the article; give it a moment.
          await page.waitForTimeout(1500);
          const top = await shot(page, `${label} first screen`);
          const full = await shot(page, `${label} whole page`, { full: true });
          const hasMap =
            (await page
              .locator('[data-testid="corridor-map-section"] [data-corridor-svg] svg')
              .count()) > 0;
          const map = hasMap
            ? await shot(page, `${label} map`, { locator: '[data-testid="corridor-map-section"]' })
            : null;
          // The NCR layer map builds up in four steps (lib/ncr/layer-stack.ts):
          // one picture per step, so the morning page shows every layer.
          const layerShots = [];
          if (hasMap && layers) {
            const buttons = page.locator(
              '[data-testid="corridor-map-section"] [data-lm-steps] button'
            );
            const count = await buttons.count();
            for (let i = 0; i < count; i++) {
              await buttons.nth(i).click();
              await page.waitForTimeout(400);
              const name = ((await buttons.nth(i).textContent()) || `step ${i + 1}`).trim();
              layerShots.push(
                await shot(page, `${label} layer ${name}`, {
                  locator: '[data-testid="corridor-map-section"]',
                })
              );
            }
          }
          return { top, full, map, hasMap, layerShots };
        } finally {
          await ctx.close();
        }
      }

      // ── 0  Yesterday's reference event: its report, now with the overnight map ──
      let old = [];
      await step(
        "Yesterday's reference event: its SharedReport after the overnight roll-up",
        async () => {
          old = walkthroughEventsOf(await list(), tier);
          if (old.length === 0) return { ok: true, note: 'none yet (first run)' };
          const prev = old[0];
          const sp = await site.admin('GET', `/api/v2/admin/sponsors?eventId=${q(prev.id)}`);
          const sponsorId =
            sp.json && Array.isArray(sp.json.items) && sp.json.items[0]
              ? sp.json.items[0].id
              : null;
          const token = await mint(prev.id, sponsorId);
          const s = await reportShots(prev.id, token, 'Yesterday report', { layers: true });
          const mapOk = tier.mapExpected ? s.hasMap : !s.hasMap;
          return {
            ok: mapOk,
            note: `${prev.title}; map ${s.hasMap ? 'shown' : 'not shown'}${tier.mapExpected ? '' : ' (Local has no map: the map is the paid line, OSE-682)'}`,
            shot: s.map || s.top,
          };
        }
      );
      // An event that has met reality (scans) is archived, never deleted
      // (handlers/events.ts EVENT_HAS_ACTIVITY); one with none is deleted.
      await step('Clear yesterday: archive the reference event, remove its sponsor', async () => {
        let archived = 0;
        let deleted = 0;
        for (const e of old) {
          const path = `/api/v2/admin/events/${q(e.id)}`;
          const sp = await site.admin('GET', `/api/v2/admin/sponsors?eventId=${q(e.id)}`);
          for (const s of (sp.json && sp.json.items) || []) {
            if (String(s.name || '').startsWith(TITLE_PREFIX)) {
              await site.admin('DELETE', `/api/v2/admin/sponsors/${q(s.id)}`);
            }
          }
          await site.admin('PUT', path, { is_published: false });
          const del = await site.admin('DELETE', path);
          if (del.status === 200) {
            deleted += 1;
            continue;
          }
          const arch = await site.admin('PUT', path, { status: 'archived' });
          if (arch.status !== 200) {
            throw new Error(`${e.id}: delete ${del.status}, archive ${arch.status}`);
          }
          archived += 1;
        }
        return { ok: true, note: `${archived} archived, ${deleted} deleted` };
      });

      // ── 1  From nothing: the event ──
      const place = places.find((p) => p.node === tier.town);
      const title = eventTitle(tier, today);
      let eventId = null;
      await step('Create the event (admin site, then the API)', async () => {
        const admin = await adminContext();
        const page = await admin.newPage();
        let wizardShot = null;
        try {
          await page.goto(`${base}/admin`, { waitUntil: 'domcontentloaded' });
          const door = page.locator('[data-testid="admin-path-wizard"]');
          if (await door.isVisible({ timeout: 8_000 }).catch(() => false)) {
            await door.click();
            await page.locator('[data-testid="wizard-event-name"]').fill(title);
            await page.locator('[data-testid="wizard-event-venue"]').fill(place.venue);
          }
          wizardShot = await shot(page, 'Admin create event screen');
        } finally {
          await admin.close();
        }
        const res = await site.admin('POST', '/api/v2/admin/events', {
          brand_id: tier.brand,
          is_published: true,
          data_class: 'synthetic',
          attendance_mode: 'in_person',
          title,
          description:
            'The daily walkthrough of one tier, made and replaced by a staging job. Testing only.',
          start_date: today,
          location: place.venue,
          where_address: place.address,
          lat: place.lat,
          lon: place.lon,
          settings: { useSponsors: true },
        });
        if (res.status !== 201 || !res.json || typeof res.json.id !== 'string') {
          throw new Error(`create answered ${res.status} ${(res.json && res.json.code) || ''}`);
        }
        eventId = res.json.id;
        for (const status of ['ready', 'active']) {
          const body =
            status === 'ready'
              ? { status, start_time: START_TIME, event_type_id: place.eventTypeId }
              : { status };
          const put = await site.admin('PUT', `/api/v2/admin/events/${q(eventId)}`, body);
          if (put.status !== 200) throw new Error(`event -> ${status} answered ${put.status}`);
        }
        return { ok: true, note: `${title} in ${place.town}`, shot: wizardShot };
      });
      if (!eventId) continue;
      await step(
        `Set the event's plan: ${tier.paidReport ? 'paid report (map and more)' : 'free report'}`,
        async () => {
          const res = await site.admin(
            'PUT',
            `/api/v2/admin/events/${q(eventId)}/flags/analytics.shared-report`,
            { enabled: tier.paidReport }
          );
          return { ok: res.status === 200, note: `answered ${res.status}` };
        }
      );
      entry.links['Event page'] = `${base}/events/${eventId}`;

      // ── 2  The sponsor, and its own yes ──
      let sponsor = null;
      await step(`Add the ${tier.label} sponsor (${tier.sponsorTier})`, async () => {
        const res = await site.admin('POST', '/api/v2/admin/sponsors', {
          name: sponsorName(tier),
          tier: tier.sponsorTier,
          event_id: eventId,
        });
        if (res.status !== 201 && res.status !== 200) {
          throw new Error(
            `sponsor create answered ${res.status} ${(res.json && res.json.code) || ''}`
          );
        }
        sponsor = res.json;
        if (!sponsor || !sponsor.id || !sponsor.placement_id)
          throw new Error('no sponsor or placement id');
        const admin = await adminContext();
        const page = await admin.newPage();
        let s = null;
        try {
          await page.goto(`${base}/admin`, { waitUntil: 'domcontentloaded' });
          const door = page.locator('[data-testid="admin-path-sponsor"]');
          if (await door.isVisible({ timeout: 8_000 }).catch(() => false)) await door.click();
          s = await shot(page, 'Admin add sponsor screen');
        } finally {
          await admin.close();
        }
        return { ok: true, note: sponsorName(tier), shot: s };
      });
      if (sponsor) {
        await step('The sponsor says yes on its own page', async () => {
          const link = await site.admin(
            'POST',
            `/api/v2/admin/sponsors/${q(sponsor.id)}/home-link`,
            {}
          );
          if (!link.json || typeof link.json.url !== 'string')
            throw new Error(`home-link answered ${link.status}`);
          const t = new URL(link.json.url).searchParams.get('t') || '';
          const ctx = await phone();
          const page = await ctx.newPage();
          try {
            await page.goto(`${base}/sponsor?t=${q(t)}`, { waitUntil: 'networkidle' });
            await shot(page, 'Sponsor page: the offer');
            const accept = page.locator('[data-testid="placement-accept"]').first();
            await accept.waitFor({ state: 'visible', timeout: 8_000 });
            const [resp] = await Promise.all([
              page.waitForResponse(
                (r) =>
                  r.request().method() === 'POST' &&
                  new URL(r.url()).pathname ===
                    `/api/v2/sponsor/placements/${q(sponsor.placement_id)}/respond`,
                { timeout: 10_000 }
              ),
              accept.click(),
            ]);
            if (!resp.ok()) throw new Error(`respond answered ${resp.status()}`);
            await page
              .locator('[data-testid="placement-state"]')
              .filter({ hasText: /^Accepted$/ })
              .waitFor({ state: 'visible', timeout: 10_000 });
            await accept.waitFor({ state: 'hidden', timeout: 10_000 });
            return { ok: true, shot: await shot(page, 'Sponsor page: accepted') };
          } finally {
            await ctx.close();
          }
        });
      }

      // ── 3  The poster and its codes ──
      let qrToken = null;
      let code = null;
      await step('Make the poster and its QR', async () => {
        const res = await site.admin(
          'POST',
          `/api/v2/admin/events/${q(eventId)}/poster-deployments`,
          {
            placement_label: 'Front window',
            location_desc: `${place.venue}, front window`,
          }
        );
        if (res.status !== 201 || !res.json || !res.json.qr_token) {
          throw new Error(`poster deployment answered ${res.status}`);
        }
        qrToken = res.json.qr_token;
        const links = await site.admin(
          'POST',
          `/api/v2/admin/events/${q(eventId)}/short-links`,
          {}
        );
        code = links.json && links.json.code;
        if (!code) throw new Error(`short-links answered ${links.status}`);
        const ctx = await phone(DESK);
        const page = await ctx.newPage();
        try {
          await page.goto(`${base}/events/${q(eventId)}/poster`, { waitUntil: 'networkidle' });
          return {
            ok: true,
            note: `code ${code}`,
            shot: await shot(page, 'Poster', { full: true }),
          };
        } finally {
          await ctx.close();
        }
      });
      entry.links.Poster = `${base}/events/${eventId}/poster`;
      if (code) {
        entry.links['Short link'] = `${base}/e/${code}`;
        entry.links.Register = `${base}/r/${code}`;
        entry.links['Check in'] = `${base}/c/${code}`;
      }
      entry.links.TV = `${base}/events/${eventId}/tv`;

      // ── 4  Scans: five phones, then the short link ──
      if (qrToken) {
        await step(`${SCANS} phones scan the poster QR`, async () => {
          let landed = 0;
          let first = null;
          for (let i = 0; i < SCANS; i++) {
            const ctx = await phone();
            const page = await ctx.newPage();
            try {
              const r = await page.goto(`${base}/q/${q(qrToken)}`, {
                waitUntil: 'domcontentloaded',
              });
              if (r && r.ok()) landed += 1;
              if (i === 0) first = await shot(page, 'Scan lands on the event page');
            } finally {
              await ctx.close();
            }
          }
          return { ok: landed === SCANS, note: `${landed} of ${SCANS} landed`, shot: first };
        });
      }
      if (code) {
        await step('Open the digital short link', async () => {
          const ctx = await phone();
          const page = await ctx.newPage();
          try {
            const r = await page.goto(`${base}/e/${q(code)}`, { waitUntil: 'domcontentloaded' });
            return {
              ok: Boolean(r && r.ok()),
              shot: await shot(page, 'Short link opens the event'),
            };
          } finally {
            await ctx.close();
          }
        });

        // ── 5  Register ──
        await step('Register on the form', async () => {
          const ctx = await phone();
          const page = await ctx.newPage();
          try {
            await page.goto(`${base}/r/${q(code)}`, { waitUntil: 'networkidle' });
            await page
              .locator('[data-testid="register-name-input"]')
              .fill(`Walkthrough Guest ${tier.label}`);
            await shot(page, 'Register form');
            await page.locator('[data-testid="register-submit"]').click();
            const done = await page
              .locator('[data-testid="form-success"]')
              .first()
              .waitFor({ state: 'visible', timeout: 15_000 })
              .then(() => true)
              .catch(() => false);
            return { ok: done, shot: await shot(page, 'Registered') };
          } finally {
            await ctx.close();
          }
        });
      }

      // ── 6  The SharedReport: the scans counted, the map ──
      let token = null;
      await step('SharedReport counts the scans', async () => {
        token = await mint(eventId, sponsor && sponsor.id);
        const until = Date.now() + reportWaitMs;
        let scans = null;
        for (;;) {
          const res = await fetch(`${base}/api/v2/events/${q(eventId)}/shared-report`, {
            headers: { ...edge, ...access, Authorization: `Bearer ${token}` },
          });
          const json = await res.json().catch(() => null);
          scans = publishedScans(json && json.report);
          if ((scans !== null && scans >= SCANS) || Date.now() > until) break;
          await sleep(10_000);
        }
        const s = await reportShots(eventId, token, 'SharedReport');
        return {
          ok: scans !== null && scans >= SCANS,
          note: `scans shown: ${scans === null ? 'withheld (Fewer than 5)' : scans}`,
          shot: s.top,
        };
      });
      await step(
        tier.mapExpected
          ? 'SharedReport shows the map'
          : 'SharedReport: map is a paid section (Local)',
        async () => {
          const s = await reportShots(eventId, token, 'SharedReport map', { layers: true });
          if (tier.mapExpected) {
            return {
              ok: s.hasMap,
              note: s.hasMap ? 'map shown' : 'no map section',
              shot: s.map || s.top,
            };
          }
          return { ok: !s.hasMap, note: 'locked for Local, shown from Anchor up', shot: s.full };
        }
      );

      // ── 7  The live event ──
      if (code) {
        await step('Check in at the door', async () => {
          const ctx = await phone();
          const page = await ctx.newPage();
          try {
            await page.goto(`${base}/c/${q(code)}`, { waitUntil: 'networkidle' });
            await shot(page, 'Check-in screen');
            const checkinResponse = page.waitForResponse(
              (res) =>
                res.request().method() === 'POST' &&
                /\/checkin(?:[/?#]|$)/.test(new URL(res.url()).pathname),
              { timeout: 15_000 }
            ).then((res) => res.ok()).catch(() => false);
            await page.locator('[data-testid="checkin-submit"]').click();
            const done = await Promise.all([
              checkinResponse,
              page
                .locator('[data-testid="checkin-count"]')
                .filter({ hasText: /\S/ })
                .waitFor({ state: 'visible', timeout: 15_000 })
                .then(() => true)
                .catch(() => false),
            ]).then(([responseOk, uiOk]) => responseOk && uiOk);
            return { ok: done, shot: await shot(page, 'Checked in') };
          } finally {
            await ctx.close();
          }
        });
      }

      // ── 7b  The guest in other languages (owner, 2026-11-30) ──
      // The same guest path on this tier's event, in each language: the short
      // link from a phone set to that language, the event page, register,
      // check in. Each page must say its language and direction, and every link
      // out to another page of ours must keep the language.
      for (const L of guestLangs) {
        if (!code) break;
        await step(
          `Guest in ${L.name} (${L.lang}, ${L.dir}): link, event, register, check in`,
          async () => {
            const ctx = await phone(PHONE, L.lang);
            const page = await ctx.newPage();
            /* eslint-disable no-undef -- the callback runs in the page, where document exists */
            const read = (pg) =>
              pg.evaluate(() => ({
                htmlLang: document.documentElement.lang,
                htmlDir: document.documentElement.dir,
                url: location.href,
                links: [...document.querySelectorAll('a[href]')].map((a) => ({
                  href: a.getAttribute('href'),
                  hreflang: a.getAttribute('hreflang'),
                })),
              }));
            /* eslint-enable no-undef */
            const problems = [];
            const judge = async (where) => {
              const v = judgeLanguagePage(L, await read(page));
              if (!v.ok) problems.push(`${where}: ${v.problems.join('; ')}`);
            };
            try {
              // The phone's own language, from the short link.
              await page.goto(`${base}/e/${q(code)}`, { waitUntil: 'networkidle' });
              await judge('short link, phone language');
              // The guest's own pick: the prefixed address.
              await page.goto(`${base}/${L.lang}/events/${q(eventId)}`, {
                waitUntil: 'networkidle',
              });
              await judge('event page');
              const eventShot = await shot(page, `Event page in ${L.name}`, { full: true });
              await page.goto(`${base}/${L.lang}/events/${q(eventId)}/register`, {
                waitUntil: 'networkidle',
              });
              await judge('register form');
              await page
                .locator('[data-testid="register-name-input"]')
                .fill(`Walkthrough Guest ${tier.label} ${L.lang}`);
              await shot(page, `Register form in ${L.name}`);
              await page.locator('[data-testid="register-submit"]').click();
              const registered = await page
                .locator('[data-testid="form-success"]')
                .first()
                .waitFor({ state: 'visible', timeout: 15_000 })
                .then(() => true)
                .catch(() => false);
              if (!registered) problems.push('register: no confirmation');
              await judge('registered');
              await shot(page, `Registered in ${L.name}`);
              await page.goto(`${base}/${L.lang}/events/${q(eventId)}/checkin`, {
                waitUntil: 'networkidle',
              });
              await judge('check-in screen');
              const checkinResponse = page.waitForResponse(
                (res) =>
                  res.request().method() === 'POST' &&
                  /\/checkin(?:[/?#]|$)/.test(new URL(res.url()).pathname),
                { timeout: 15_000 }
              ).then((res) => res.ok()).catch(() => false);
              await page.locator('[data-testid="checkin-submit"]').click();
              const checked = await Promise.all([
                checkinResponse,
                page
                  .locator('[data-testid="checkin-count"]')
                  .filter({ hasText: /\S/ })
                  .waitFor({ state: 'visible', timeout: 15_000 })
                  .then(() => true)
                  .catch(() => false),
              ]).then(([responseOk, uiOk]) => responseOk && uiOk);
              if (!checked) problems.push('check-in: submission not confirmed');
              await judge('checked in');
              const done = await shot(page, `Checked in in ${L.name}`);
              return {
                ok: problems.length === 0,
                note: problems.length
                  ? problems.join(' | ').slice(0, 280)
                  : 'language and direction kept on every page',
                shot: done || eventShot,
              };
            } finally {
              await ctx.close();
            }
          }
        );
      }

      await step('TV screen at the event', async () => {
        const ctx = await phone({ width: 1280, height: 720 });
        const page = await ctx.newPage();
        try {
          const r = await page.goto(`${base}/events/${q(eventId)}/tv`, {
            waitUntil: 'networkidle',
          });
          await page.waitForTimeout(2000);
          return { ok: Boolean(r && r.ok()), shot: await shot(page, 'TV screen') };
        } finally {
          await ctx.close();
        }
      });
      await step("Organizer's live view", async () => {
        const admin = await adminContext();
        const page = await admin.newPage();
        try {
          const r = await page.goto(`${base}/api/v2/admin/events/${q(eventId)}/live`, {
            waitUntil: 'networkidle',
          });
          return {
            ok: Boolean(r && r.ok()),
            shot: await shot(page, 'Organizer live view', { full: true }),
          };
        } finally {
          await admin.close();
        }
      });
      await step('Registrations and check-ins in the admin count', async () => {
        const reg = await site.admin(
          'GET',
          `/api/v2/admin/events/${q(eventId)}/forms/registrations`
        );
        const chk = await site.admin(
          'GET',
          `/api/v2/admin/events/${q(eventId)}/forms/checkin-count`
        );
        return {
          ok: reg.status === 200 && chk.status === 200,
          note: `registrations ${reg.status}, check-ins ${chk.status} (under 5 reads "Fewer than 5")`,
        };
      });

      // ── 8  Back to the SharedReport ──
      if (token) {
        // No report link is kept: it is a bearer link, and the artifact is read by
        // anyone with the repo. The organizer makes one from the admin site.
        await step('Back to the SharedReport after the live part', async () => {
          const s = await reportShots(eventId, token, 'SharedReport after');
          return { ok: Boolean(s.top), shot: s.full };
        });
      }
      process.stdout.write(`${tier.label}: ${tierPassed(entry) ? 'PASS' : 'FAIL'}\n`);
    }
  } finally {
    await browser.close();
  }

  writeFileSync(join(OUT, 'index.html'), galleryHtml(results));
  writeFileSync(join(OUT, 'results.json'), `${JSON.stringify(results, null, 2)}\n`);
  if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, summaryMarkdown(results));
  const failed = results.tiers.some((t) => !tierPassed(t));
  return failed ? 1 : 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().then(
    (code) => process.exit(code),
    (err) => {
      process.stderr.write(`walkthrough: ${safeErrorNote(err)}\n`);
      process.exit(1);
    }
  );
}
