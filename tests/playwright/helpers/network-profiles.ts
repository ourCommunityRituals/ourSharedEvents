/**
 * Stock network profiles for Playwright: the standard "bad connection" cases a
 * critical flow runs, starting with voting (owner, 2026-12-08: "these
 * variations should be stock"). The worker-pool twin for races, replays and
 * lost answers is workers/oursharedevents/tests/helpers/stock-conditions.ts.
 *
 *   slow3g / slow4g  throttled speed and high latency (Chromium only: CDP)
 *   goOffline        the radio drops; fetches fail at once
 *   loseTheAnswer    the server DOES the work, the answer never arrives
 *   sameOriginOnly   records every host the page talks to (the HTTPS fallback
 *                    standing in for OHTTP until the privacy gateway exists)
 */
import type { BrowserContext, Page, Route } from '@playwright/test';

export interface Throttle {
  latency: number; // ms added to each request
  down: number; // bytes per second
  up: number; // bytes per second
}

export const SLOW_3G: Throttle = { latency: 400, down: (400 * 1024) / 8, up: (400 * 1024) / 8 };
export const SLOW_4G: Throttle = { latency: 150, down: (1600 * 1024) / 8, up: (750 * 1024) / 8 };

/** Throttle one page's network. Returns a function that lifts the limit. */
export async function throttle(page: Page, t: Throttle): Promise<() => Promise<void>> {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Network.enable');
  await cdp.send('Network.emulateNetworkConditions', {
    offline: false,
    latency: t.latency,
    downloadThroughput: t.down,
    uploadThroughput: t.up,
  });
  return async () => {
    await cdp.send('Network.emulateNetworkConditions', {
      offline: false,
      latency: 0,
      downloadThroughput: -1,
      uploadThroughput: -1,
    });
  };
}

/** The radio drops (true) or comes back (false). */
export const goOffline = (context: BrowserContext, offline: boolean) => context.setOffline(offline);

/**
 * For the next `times` requests that match, the server does the work and the
 * client never sees the answer: the request is sent on, the response thrown away.
 * Returns how many answers were lost, so the test can prove the drop happened.
 */
export async function loseTheAnswer(
  page: Page,
  match: string | RegExp,
  times = 1
): Promise<{ lost: () => number }> {
  let lost = 0;
  let claimed = 0; // slots taken, so two overlapping requests cannot both claim the last one
  await page.route(match, async (route: Route) => {
    if (claimed >= times) return route.continue();
    claimed++;
    const real = await route.fetch(); // the server receives and handles it
    // Only a real answer is worth losing: a refused request is no lost vote, so give the slot back.
    if (!real.ok()) {
      claimed--;
      return route.fulfill({ response: real });
    }
    lost++;
    await route.abort('connectionreset'); // the phone never hears back
  });
  return { lost: () => lost };
}

/** Collect every host the page asks for. For the HTTPS-fallback check. */
export function hostsSeen(page: Page): () => string[] {
  const hosts = new Set<string>();
  page.on('request', (r) => {
    try {
      const u = new URL(r.url());
      if (u.protocol === 'http:' || u.protocol === 'https:') hosts.add(u.host);
    } catch {
      /* data: and blob: urls carry no host */
    }
  });
  return () => [...hosts];
}
