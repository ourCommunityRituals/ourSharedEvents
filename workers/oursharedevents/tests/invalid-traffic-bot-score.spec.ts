/**
 * The platform's bot score is a bot signal, whatever the user agent says.
 *
 * Kept on purpose after the local Playwright rig stopped taking its request.cf
 * from Cloudflare (CLOUDFLARE_CF_FETCH_ENABLED=false): CI no longer meets a
 * runner scored as a bot, so this is where "a low score is refused" is tested.
 */
import { describe, test, expect } from 'vitest';
import { isAutomatedClient, BOT_SCORE_THRESHOLD } from '../src/lib/invalid-traffic';

const PLAIN_CHROME =
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

function withCf(botManagement: Record<string, unknown> | undefined): Request {
  const req = new Request('http://localhost/x', { headers: { 'User-Agent': PLAIN_CHROME } });
  Object.defineProperty(req, 'cf', { value: botManagement ? { botManagement } : {} });
  return req;
}

describe('isAutomatedClient and the platform bot score', () => {
  test('a plain browser user agent with no score is a person', () => {
    expect(isAutomatedClient(withCf(undefined))).toBe(false);
  });

  test('a high score is a person', () => {
    expect(isAutomatedClient(withCf({ score: 99 }))).toBe(false);
    expect(isAutomatedClient(withCf({ score: BOT_SCORE_THRESHOLD + 1 }))).toBe(false);
  });

  test('a score at or under the threshold is automated, whatever the user agent', () => {
    expect(isAutomatedClient(withCf({ score: 1 }))).toBe(true);
    expect(isAutomatedClient(withCf({ score: BOT_SCORE_THRESHOLD }))).toBe(true);
  });

  test('a verified bot is automated', () => {
    expect(isAutomatedClient(withCf({ verifiedBot: true, score: 99 }))).toBe(true);
  });

  test('a score of 0 means "not scored", not "certainly a bot"', () => {
    expect(isAutomatedClient(withCf({ score: 0 }))).toBe(false);
  });
});
