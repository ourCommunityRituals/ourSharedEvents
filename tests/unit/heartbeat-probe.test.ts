import { describe, it, expect } from 'vitest';
import {
  TARGETS,
  probeTarget,
  summarize,
  heartbeatLine,
  alertText,
  runHeartbeat,
  SLOW_MS,
} from '../../workers/heartbeat/src/probe';

const ok = async () => ({ status: 200 });
const clock = (...times) => {
  let i = 0;
  return () => times[Math.min(i++, times.length - 1)];
};

describe('heartbeat probe', () => {
  it('calls only the fixed list of health routes', () => {
    expect(TARGETS.map((t) => t.url)).toEqual([
      'https://stg.oursharedevents.com/health',
      'https://stg.ourwkrp.com/health',
    ]);
  });

  it('a 200 inside the time is up', async () => {
    const r = await probeTarget(ok, TARGETS[0], clock(0, 100));
    expect(r).toMatchObject({ ok: true, status: 200, ms: 100 });
  });

  it('a non-200 is down', async () => {
    const r = await probeTarget(async () => ({ status: 503 }), TARGETS[0], clock(0, 10));
    expect(r.ok).toBe(false);
  });

  it('a 200 that is too slow is down', async () => {
    const r = await probeTarget(ok, TARGETS[0], clock(0, SLOW_MS + 1));
    expect(r.ok).toBe(false);
  });

  it('a thrown error (certificate, no answer) is down with status 0', async () => {
    const r = await probeTarget(
      async () => {
        throw new Error('tls');
      },
      TARGETS[1],
      clock(0, 5)
    );
    expect(r).toMatchObject({ ok: false, status: 0 });
  });

  it('summarize names what is down', () => {
    expect(
      summarize([
        { name: 'a', ok: true },
        { name: 'b', ok: false },
      ])
    ).toEqual({ ok: false, down: ['b'] });
  });

  it('the log line and the alert carry names and numbers only', () => {
    const line = heartbeatLine([{ name: 'ow-staging', ok: false, status: 0, ms: 9 }], new Date(0));
    expect(JSON.parse(line)).toEqual({
      type: 'HEARTBEAT',
      ok: false,
      down: ['ow-staging'],
      probes: [{ name: 'ow-staging', status: 0, ms: 9 }],
      at: '1970-01-01T00:00:00.000Z',
    });
    expect(alertText(['ow-staging'])).toBe(
      'Heartbeat: ow-staging did not answer /health with 200 in time.'
    );
  });
});

describe('runHeartbeat', () => {
  const run = (env, impl) => {
    const calls = [];
    const logs = [];
    const f = async (url, init) => {
      calls.push([url, init]);
      return impl(url, init);
    };
    return runHeartbeat(env, f, (l) => logs.push(l)).then((s) => ({ s, calls, logs }));
  };

  it('all up: logs, calls nothing else', async () => {
    const { s, calls, logs } = await run({ ALERT_WEBHOOK_URL: 'https://hook.example/x' }, ok);
    expect(s.ok).toBe(true);
    expect(calls.map((c) => c[0])).toEqual(TARGETS.map((t) => t.url));
    expect(logs).toHaveLength(1);
  });

  it('one down with no recipient set: log only, no send', async () => {
    const { s, calls } = await run({}, async (u) => ({ status: u.includes('ourwkrp') ? 0 : 200 }));
    expect(s.down).toEqual(['ow-staging']);
    expect(calls).toHaveLength(2);
  });

  it('one down with a recipient: one POST with the names only', async () => {
    const { calls } = await run({ ALERT_WEBHOOK_URL: 'https://hook.example/x' }, async (u) => ({
      status: u.includes('ourwkrp') ? 503 : 200,
    }));
    const post = calls.find((c) => c[0] === 'https://hook.example/x');
    expect(JSON.parse(post[1].body)).toEqual({
      text: 'Heartbeat: ow-staging did not answer /health with 200 in time.',
    });
  });

  it('a failing recipient does not throw', async () => {
    await expect(
      run({ ALERT_WEBHOOK_URL: 'https://hook.example/x' }, async (u) => {
        if (u.includes('hook.example')) throw new Error('down');
        return { status: 500 };
      })
    ).resolves.toBeTruthy();
  });
});
