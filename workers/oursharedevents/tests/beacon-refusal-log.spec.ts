/**
 * The line the Worker writes when it answers a beacon "accepted, not counted".
 *
 * The answer to the caller stays the same 202 with no reason (OSE-1310: telling a
 * flooder which rule tripped is telling them how to tune around it). What the
 * Worker may keep for ITSELF is the reason, as one word from a closed set, so a
 * red in CI can say why a beacon was refused instead of leaving a guess.
 *
 * Deny-first (the owner's logging rule, 2026-12-11): every key the line may carry
 * names the shape its value must fit, and a value that does not fit is replaced
 * by a fixed string. A key with no shape cannot be written. Nothing here reads
 * the request: no address, user agent, id, token or path can reach the line.
 */
import { describe, test, expect } from 'vitest';
import {
  BEACON_REFUSAL_REASONS,
  BEACON_REFUSAL_KEY_SHAPES,
  beaconRefusalLine,
} from '../src/lib/beacon-refusal';

const NOT_SHAPED = '[not the expected shape]';
const parse = (s: string) => JSON.parse(s) as Record<string, unknown>;

describe('beacon refusal line (lib)', () => {
  test('the reasons are exactly token, bot, duplicate and flood', () => {
    expect([...BEACON_REFUSAL_REASONS].sort()).toEqual(['bot', 'duplicate', 'flood', 'token']);
  });

  test.each(['token', 'bot', 'duplicate', 'flood'] as const)(
    'a %s refusal writes the type, the reason and the kind, and nothing else',
    (reason) => {
      const line = parse(beaconRefusalLine(reason, 'impression'));
      expect(Object.keys(line).sort()).toEqual(['kind', 'reason', 'type']);
      expect(line).toEqual({ type: 'BEACON_NOT_COUNTED', reason, kind: 'impression' });
    }
  );

  test('a click names its kind', () => {
    expect(parse(beaconRefusalLine('flood', 'click')).kind).toBe('click');
  });

  test('every key the line may carry names a shape (deny-first)', () => {
    const written = Object.keys(parse(beaconRefusalLine('bot', 'click')));
    for (const key of written) {
      expect(BEACON_REFUSAL_KEY_SHAPES[key], `${key} has a shape`).toBeInstanceOf(RegExp);
    }
    expect(Object.keys(BEACON_REFUSAL_KEY_SHAPES).sort()).toEqual(written.sort());
  });

  test('a value that is not in the closed set is replaced, whatever it holds', () => {
    const canaries = [
      '203.0.113.7',
      'Mozilla/5.0 (X11; Linux x86_64)',
      'si_0123456789abcdef',
      'eyJhbGciOiJIUzI1NiJ9.payload.signature',
      '/sponsor?t=secret',
      'bot ',
      'BOT',
      '',
    ];
    for (const canary of canaries) {
      const out = beaconRefusalLine(canary as never, 'impression');
      expect(parse(out).reason, `reason ${JSON.stringify(canary)}`).toBe(NOT_SHAPED);
      expect(out).not.toContain(canary === '' ? '\u0000' : canary);
      const kindOut = beaconRefusalLine('bot', canary as never);
      expect(parse(kindOut).kind, `kind ${JSON.stringify(canary)}`).toBe(NOT_SHAPED);
    }
  });
});
