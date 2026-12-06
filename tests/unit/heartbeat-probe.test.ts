import { describe, it, expect, vi } from 'vitest';
import {
  TARGETS,
  probeTarget,
  summarize,
  heartbeatLine,
  alertText,
  runHeartbeat,
  SLOW_MS,
  TIMEOUT_MS,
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

describe('delivery and stalls', () => {
  it('the alert POST does not follow redirects', async () => {
    const { calls } = await (async () => {
      const calls: unknown[][] = [];
      await runHeartbeat(
        { ALERT_WEBHOOK_URL: 'https://hook.example/x' },
        (async (u: string, i: unknown) => {
          calls.push([u, i]);
          return { status: u.includes('ourwkrp') ? 503 : 200 };
        }) as never,
        () => {}
      );
      return { calls };
    })();
    const post = calls.find((c) => c[0] === 'https://hook.example/x');
    expect((post?.[1] as { redirect: string }).redirect).toBe('manual');
  });

  it.each([401, 429, 503, 307])(
    'a %i from the recipient is logged without the address',
    async (status) => {
      const logs: string[] = [];
      await runHeartbeat(
        { ALERT_WEBHOOK_URL: 'https://hook.example/secret-path' },
        (async (u: string) => ({
          status: u.includes('hook.example') ? status : u.includes('ourwkrp') ? 503 : 200,
        })) as never,
        (l) => logs.push(l)
      );
      const line = logs.find((l) => l.includes('HEARTBEAT_DELIVERY'));
      expect(JSON.parse(line as string)).toEqual({ type: 'HEARTBEAT_DELIVERY', ok: false, status });
      expect(logs.join('')).not.toContain('secret-path');
    }
  );

  it('a send that throws is logged as status 0', async () => {
    const logs: string[] = [];
    await runHeartbeat(
      { ALERT_WEBHOOK_URL: 'https://hook.example/x' },
      (async (u: string) => {
        if (u.includes('hook.example')) throw new Error('down');
        return { status: 500 };
      }) as never,
      (l) => logs.push(l)
    );
    expect(logs.some((l) => l.includes('"status":0') && l.includes('HEARTBEAT_DELIVERY'))).toBe(
      true
    );
  });

  it('a 2xx from the recipient logs no delivery failure', async () => {
    const logs: string[] = [];
    await runHeartbeat(
      { ALERT_WEBHOOK_URL: 'https://hook.example/x' },
      (async (u: string) => ({ status: u.includes('hook.example') ? 204 : 500 })) as never,
      (l) => logs.push(l)
    );
    expect(logs.some((l) => l.includes('HEARTBEAT_DELIVERY'))).toBe(false);
  });

  it('a stalled target is aborted at the timeout and the run still completes with it down', async () => {
    vi.useFakeTimers();
    try {
      const stalled = (_u: string, init?: { signal?: AbortSignal }) =>
        new Promise<{ status: number }>((_res, rej) => {
          init?.signal?.addEventListener('abort', () => rej(new Error('aborted')));
        });
      const logs: string[] = [];
      const run = runHeartbeat({}, stalled as never, (l) => logs.push(l));
      await vi.advanceTimersByTimeAsync(TIMEOUT_MS + 1);
      const summary = await run;
      expect(summary.ok).toBe(false);
      expect(summary.down).toEqual(['ose-staging', 'ow-staging']);
      expect(JSON.parse(logs[0]).probes.map((p: { status: number }) => p.status)).toEqual([0, 0]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('a stalled alert recipient is aborted at the timeout and the failed delivery is logged', async () => {
    vi.useFakeTimers();
    try {
      const fetchFn = (u: string, init?: { signal?: AbortSignal }) => {
        if (!u.includes('hook.example')) return Promise.resolve({ status: 503 });
        return new Promise<{ status: number }>((_res, rej) => {
          init?.signal?.addEventListener('abort', () => rej(new Error('aborted')));
        });
      };
      const logs: string[] = [];
      const run = runHeartbeat(
        { ALERT_WEBHOOK_URL: 'https://hook.example/x' },
        fetchFn as never,
        (l) => logs.push(l)
      );
      await vi.advanceTimersByTimeAsync(TIMEOUT_MS + 1);
      await run;
      const d = logs.find((l) => l.includes('HEARTBEAT_DELIVERY'));
      expect(d).toBeDefined();
      expect(JSON.parse(d as string).status).toBe(0);
      expect(d).not.toContain('hook.example');
    } finally {
      vi.useRealTimers();
    }
  });
});
