/**
 * Voting on a bad connection: slow wifi, a dropped connection, a lost answer,
 * and no host but our own (OSE ADR-040 decisions 1 and 4: one vote each, never
 * lost, never double; ADR-016: the plain-HTTPS fallback stands in until the
 * Oblivious HTTP gateway exists).
 *
 * Stock profiles: tests/playwright/helpers/network-profiles.ts. Worker-pool
 * twin for races and replays: workers/oursharedevents/tests/vote-concurrency.spec.ts.
 *
 * What it holds (phone, 375x812):
 *   1. SLOW 3G: the vote goes in, the buttons lock while it is in flight (no
 *      second tap), and the page ends on "vote in".
 *   2. OFFLINE at the tap: the voter is told to check the connection and the
 *      buttons come back; back online, the same tap goes through.
 *   3. THE ANSWER IS LOST: the server counted the vote but the phone heard
 *      nothing; the voter taps again and is told the vote is in (no error, no
 *      double: the counted-once half is held by the workers-pool twin).
 *   4. NO OUTSIDE HOST: the whole vote talks to this one origin only.
 *
 * Placement: the mobile Playwright project (playwright.mobile.config.ts).
 * Chromium only (CDP throttling). Voting must be on (staging: on).
 *
 * @born-red | method: injected-fault (the buttons left enabled while a vote is
 *   in flight; the error words removed), each removed after | date: 2026-12-08
 */
import { test, expect, type APIRequestContext, type Page } from '@playwright/test';
import { goOffline, hostsSeen, loseTheAnswer, SLOW_3G, throttle } from './helpers/network-profiles';

const ADMIN_BEARER = process.env.OSE_ADMIN_BEARER || '';
const AUTH = { Authorization: `Bearer ${ADMIN_BEARER}` };
const BRAND = 'pw-vote-net';
const NET_WORDS = /could not reach the vote/i;
const IN_WORDS = /vote is in|vote in/i;

test.describe.configure({ mode: 'serial' });

test.describe('voting on a bad connection', () => {
  let eventId = '';

  test.beforeAll(async ({ request }) => {
    expect(ADMIN_BEARER, 'OSE_ADMIN_BEARER is set by playwright.mobile.config.ts').not.toBe('');
    const json = { ...AUTH, 'Content-Type': 'application/json' };
    const made = await request.post('/api/v2/admin/events', {
      headers: json,
      data: {
        attendance_mode: 'in_person',
        brand_id: BRAND,
        title: `Vote network night ${Date.now()}`,
        start_date: '2027-05-15',
        start_time: '19:00',
        timezone: 'America/Chicago',
        event_type_id: 'etr-rec-bocce',
        location: 'Eagles Hall',
      },
    });
    expect(made.ok(), await made.text()).toBe(true);
    eventId = ((await made.json()) as { id: string }).id;
    const venue = await request.post('/api/v2/admin/venues', {
      headers: json,
      data: { brand_id: BRAND, name: 'Eagles Hall' },
    });
    expect(venue.status(), await venue.text()).toBe(201);
    const venueId = ((await venue.json()) as { id: string }).id;
    const setUp = await request.put(`/api/v2/admin/venues/${venueId}/room-ceiling`, {
      headers: json,
      data: { room_kind: 'outdoor', room_cap: null },
    });
    expect(setUp.status(), await setUp.text()).toBe(200);
    const linked = await request.put(`/api/v2/admin/events/${eventId}/venue`, {
      headers: json,
      data: { venue_id: venueId },
    });
    expect(linked.ok(), await linked.text()).toBe(true);
    for (const status of ['ready', 'active']) {
      const put = await request.put(`/api/v2/admin/events/${eventId}`, {
        headers: json,
        data: { status },
      });
      expect(put.ok(), await put.text()).toBe(true);
    }
    const vp = (tail = '') => `/api/v2/admin/events/${eventId}/votables${tail}`;
    const songIds: string[] = [];
    expect(
      (await request.post(vp(), { headers: json, data: { played_by: 'object' } })).status()
    ).toBe(201);
    // Four songs: each case votes on its own, so no case depends on another.
    for (const label of ['Song one', 'Song two', 'Song three', 'Song four']) {
      const song = await request.post(vp('/objects'), {
        headers: json,
        data: { kind: 'entry', label },
      });
      expect(song.status()).toBe(201);
      const body = (await song.json()) as { object?: { id: string } };
      songIds.push(body.object?.id ?? '');
    }
    expect(
      (await request.post(vp('/open'), { headers: json, data: { room_size: 200 } })).ok()
    ).toBe(true);
    for (const id of songIds) {
      const open = await request.post(vp(`/objects/${id}/open`), {
        headers: json,
        data: { window_seconds: 600 },
      });
      expect(open.ok(), await open.text()).toBe(true);
    }
  });

  /** A fresh stamped code for each visit: a code expires after 60 to 120 seconds. */
  async function freshCodeUrl(request: APIRequestContext): Promise<string> {
    const c = await request.post(`/api/v2/admin/events/${eventId}/votables/code`, {
      headers: { ...AUTH, 'Content-Type': 'application/json' },
      data: {},
    });
    expect(c.ok(), await c.text()).toBe(true);
    return ((await c.json()) as { code: { url: string } }).code.url;
  }

  /** A phone on the vote page, with its pass, showing the n-th song. */
  async function phoneOnVotePage(page: Page, request: APIRequestContext): Promise<void> {
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto(await freshCodeUrl(request), { waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('vote-object').first()).toBeVisible({ timeout: 30_000 });
  }
  const song = (page: Page, i: number) => page.getByTestId('vote-object').nth(i);

  test('1. slow 3G: the buttons lock while the vote is in flight and it ends in "vote in"', async ({
    page,
    request,
  }) => {
    test.setTimeout(120_000);
    await phoneOnVotePage(page, request);
    const lift = await throttle(page, SLOW_3G);
    const up = song(page, 0).getByTestId('vote-up');
    await up.click();
    // In flight: both buttons are disabled, so a second tap cannot send a second vote.
    await expect(up).toBeDisabled();
    await expect(song(page, 0).getByTestId('vote-down')).toBeDisabled();
    await expect(page.getByTestId('vote-status')).toHaveText(IN_WORDS, { timeout: 90_000 });
    await expect(song(page, 0).getByTestId('vote-done')).toBeVisible({ timeout: 30_000 });
    await lift();
  });

  test('2. offline at the tap: told to check the connection, buttons back; online, the same tap works', async ({
    page,
    request,
    context,
  }) => {
    await phoneOnVotePage(page, request);
    await goOffline(context, true);
    const up = song(page, 1).getByTestId('vote-up');
    await up.click();
    await expect(page.getByTestId('vote-status')).toHaveText(NET_WORDS);
    await expect(up).toBeEnabled();
    await expect(song(page, 1).getByTestId('vote-done')).toHaveCount(0);
    await goOffline(context, false);
    await up.click();
    await expect(page.getByTestId('vote-status')).toHaveText(IN_WORDS, { timeout: 30_000 });
    await expect(song(page, 1).getByTestId('vote-done')).toBeVisible();
  });

  test('3. the answer is lost: the voter taps again and is told the vote is in, no error', async ({
    page,
    request,
  }) => {
    await phoneOnVotePage(page, request);
    const drop = await loseTheAnswer(page, /\/api\/v2\/vote\/[^/]+$/, 1);
    const up = song(page, 2).getByTestId('vote-up');
    await up.click();
    await expect(page.getByTestId('vote-status')).toHaveText(NET_WORDS);
    expect(drop.lost()).toBe(1); // the server did receive the first vote
    await expect(up).toBeEnabled();
    await up.click(); // the same vote again
    await expect(page.getByTestId('vote-status')).toHaveText(IN_WORDS, { timeout: 30_000 });
    await expect(song(page, 2).getByTestId('vote-done')).toBeVisible();
  });

  test('4. no outside host: a whole vote talks to this one origin only (the HTTPS fallback)', async ({
    page,
    request,
    baseURL,
  }) => {
    const hosts = hostsSeen(page);
    await phoneOnVotePage(page, request);
    await song(page, 3).getByTestId('vote-up').click();
    await expect(song(page, 3).getByTestId('vote-done')).toBeVisible({ timeout: 30_000 });
    const origin = new URL(baseURL as string).host;
    expect(hosts().filter((h) => h !== origin)).toEqual([]);
  });
});
