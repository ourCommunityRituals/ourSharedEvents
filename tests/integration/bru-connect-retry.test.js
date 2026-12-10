// vitest globals: true.
//
// The Bruno step sends a request once more when the connection to the server was refused
// (main run 48649229858: one of 808 requests got `connect ECONNREFUSED` and failed T2, which
// skipped T3 and T4). Only a failed connect is retried: nothing was sent, so nothing runs twice.
// A real answer (any HTTP status), a reset, a hang-up and a second refusal still fail.
//
// Seen red: delete scripts/ci/bru-connect-retry.cjs, or drop the NODE_OPTIONS line from the
// step, and the cases below fail.
const http = require('node:http');
const net = require('node:net');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const axios = require('axios');
const yaml = require('js-yaml');

process.env.BRU_CONNECT_RETRY_NO_INSTALL = '1';
const { isConnectFailure, withConnectRetry } = require('../../scripts/ci/bru-connect-retry.cjs');

const freePort = () =>
  new Promise((resolve) => {
    const s = net.createServer();
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });

const listenOn = (port, handler) =>
  new Promise((resolve) => {
    const server = http.createServer(handler);
    server.listen(port, '127.0.0.1', () => resolve(server));
  });

const client = (log, waitMs = 700) =>
  withConnectRetry(axios.create({ proxy: false, timeout: 5000 }), { waitMs, log });

describe('isConnectFailure', () => {
  const connect = (code, syscall) => Object.assign(new Error(code), { code, syscall });
  test.each([
    ['refused', connect('ECONNREFUSED', 'connect'), true],
    ['connect timeout', connect('ETIMEDOUT', 'connect'), true],
    ['dns hiccup', connect('EAI_AGAIN', 'getaddrinfo'), true],
    ['a reset', connect('ECONNRESET', 'read'), false],
    ['a reset on connect', connect('ECONNRESET', 'connect'), false],
    ['a read timeout', connect('ETIMEDOUT', 'read'), false],
    ['a TLS error', connect('ERR_TLS_CERT_ALTNAME_INVALID', 'connect'), false],
    ['no code', new Error('x'), false],
  ])('%s', (_n, err, want) => {
    expect(isConnectFailure(err)).toBe(want);
  });
  test('an HTTP answer is never a connect failure', () => {
    const err = Object.assign(connect('ECONNREFUSED', 'connect'), { response: { status: 502 } });
    expect(isConnectFailure(err)).toBe(false);
  });
  test('reads the cause an axios error carries', () => {
    const err = Object.assign(new Error('Request failed'), {
      code: 'ECONNREFUSED',
      cause: connect('ECONNREFUSED', 'connect'),
    });
    expect(isConnectFailure(err)).toBe(true);
  });
});

describe('withConnectRetry against a real socket', () => {
  test('a refused connect is sent once more and then answers', async () => {
    const port = await freePort();
    const lines = [];
    let hits = 0;
    const later = new Promise((resolve) =>
      setTimeout(
        () =>
          listenOn(port, (_q, r) => {
            hits += 1;
            r.end('ok');
          }).then(resolve),
        250
      )
    );
    const res = await client((l) => lines.push(l))({
      url: `http://127.0.0.1:${port}/a/path?secret=1`,
      method: 'get',
    });
    (await later).close();
    expect(res.status).toBe(200);
    expect(hits).toBe(1);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('GET /a/path (ECONNREFUSED)');
    expect(lines[0]).not.toContain('secret');
  });

  test('a second refusal is the failure, after exactly one retry', async () => {
    const port = await freePort();
    const lines = [];
    await expect(
      client((l) => lines.push(l), 50)({ url: `http://127.0.0.1:${port}/x`, method: 'get' })
    ).rejects.toMatchObject({ code: 'ECONNREFUSED' });
    expect(lines).toHaveLength(1);
  });

  test('a 500 answer is a result, not retried', async () => {
    const port = await freePort();
    let hits = 0;
    const server = await listenOn(port, (_q, r) => {
      hits += 1;
      r.statusCode = 500;
      r.end('no');
    });
    const lines = [];
    await expect(
      client((l) => lines.push(l))({ url: `http://127.0.0.1:${port}/`, method: 'get' })
    ).rejects.toMatchObject({ response: { status: 500 } });
    server.close();
    expect(hits).toBe(1);
    expect(lines).toHaveLength(0);
  });

  test('a hang-up after the connection is made is not retried', async () => {
    const port = await freePort();
    let hits = 0;
    const server = await listenOn(port, (q) => {
      hits += 1;
      q.socket.destroy();
    });
    const lines = [];
    await expect(
      client((l) => lines.push(l))({ url: `http://127.0.0.1:${port}/`, method: 'post', data: 'x' })
    ).rejects.toBeTruthy();
    server.close();
    expect(hits).toBe(1);
    expect(lines).toHaveLength(0);
  });
});

describe('the Bruno contract step loads it', () => {
  const wf = yaml.load(
    readFileSync(join(__dirname, '../../.github/workflows/oursharedevents-ci.yml'), 'utf8')
  );
  const step = wf.jobs['contract-staging-sub'].steps.find(
    (s) => s.name === 'Bruno contract section'
  );
  test('NODE_OPTIONS requires the retry file, from the repository root', () => {
    expect(step.env.NODE_OPTIONS).toBe(
      '--require=${{ github.workspace }}/scripts/ci/bru-connect-retry.cjs'
    );
  });
  test('the step still runs bru run, with the same limit', () => {
    expect(step.run).toContain('npx bru run . -r --env ose-staging');
    expect(step['timeout-minutes']).toBe(10);
  });
});
