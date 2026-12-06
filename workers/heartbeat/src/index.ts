import { runHeartbeat, type HeartbeatEnv } from './probe';

export default {
  async scheduled(
    _event: unknown,
    env: HeartbeatEnv,
    ctx: { waitUntil(p: Promise<unknown>): void }
  ): Promise<void> {
    ctx.waitUntil(runHeartbeat(env, fetch as never, (line) => console.log(line)));
  },
  // No HTTP surface: nothing to call, nothing to attack.
  async fetch(): Promise<Response> {
    return new Response('Not found', { status: 404 });
  },
};
