'use strict';
/* global process, URL, setTimeout, __dirname */
// Retry a Bruno request once when the TCP connection to the server could not be made.
//
// Why (OSE, main run 48649229858): one of 808 requests got `connect ECONNREFUSED` from the
// Cloudflare edge and failed the whole T2 job, which skipped T3 and T4. A refused connection
// means nothing was sent, so the request can be sent again, whatever its method, without
// doing anything twice.
//
// Loaded with NODE_OPTIONS=--require=<this file> in the Bruno contract step. It wraps the
// axios instance the Bruno CLI makes, and only that.
//
// Retried (once, after a short wait): a connect-phase failure, that is an error whose syscall
// is `connect` or `getaddrinfo` and whose code is ECONNREFUSED, ETIMEDOUT or EAI_AGAIN.
// NOT retried, so a real failure still shows: any HTTP answer (a 4xx or 5xx is a result, not
// a transport fault), ECONNRESET and "socket hang up" (the request may have been delivered),
// a read or response timeout, a TLS error, and a second connect failure.
// Each retry is printed as one line: method, path (no query, no header, no body) and code.

const RETRY_CODES = new Set(['ECONNREFUSED', 'ETIMEDOUT', 'EAI_AGAIN']);
const RETRY_SYSCALLS = new Set(['connect', 'getaddrinfo']);
const WAIT_MS = 1500;

/** The Node-level cause of an axios error, where there is one. */
function causeOf(err) {
  return err && typeof err === 'object' && err.cause && typeof err.cause === 'object'
    ? err.cause
    : err;
}

/** True only for a failure to connect, before any byte of the request left. */
function isConnectFailure(err) {
  if (!err || typeof err !== 'object' || err.response) return false;
  const c = causeOf(err);
  const code = c.code || err.code;
  const syscall = c.syscall || err.syscall;
  return RETRY_CODES.has(code) && RETRY_SYSCALLS.has(syscall);
}

function describe(config, err) {
  let path = '(unknown path)';
  try {
    path = new URL(config.url, config.baseURL || 'http://x').pathname;
  } catch {
    /* keep the placeholder */
  }
  const c = causeOf(err);
  return `${String(config.method || 'get').toUpperCase()} ${path} (${c.code || err.code})`;
}

/**
 * Wrap an axios instance so a call that fails to connect is made once more.
 * @param {Function} instance an axios instance (callable)
 * @param {{waitMs?: number, log?: (line: string) => void}} [opts]
 */
function withConnectRetry(instance, opts = {}) {
  const waitMs = opts.waitMs ?? WAIT_MS;
  const log = opts.log ?? ((line) => process.stderr.write(`${line}\n`));
  return new Proxy(instance, {
    async apply(target, thisArg, args) {
      try {
        return await Reflect.apply(target, thisArg, args);
      } catch (err) {
        const config = args[0];
        if (!config || typeof config !== 'object' || !isConnectFailure(err)) throw err;
        log(
          `::warning::bru-connect-retry: ${describe(config, err)} refused the connection; sending it once more`
        );
        await new Promise((r) => setTimeout(r, waitMs));
        return Reflect.apply(target, thisArg, args);
      }
    },
  });
}

/** Patch axios.create so every instance it makes retries a failed connect once. */
function install(axios, opts) {
  if (!axios || axios.__bruConnectRetry) return axios;
  const create = axios.create.bind(axios);
  axios.create = (...a) => withConnectRetry(create(...a), opts);
  Object.defineProperty(axios, '__bruConnectRetry', { value: true });
  return axios;
}

module.exports = { isConnectFailure, withConnectRetry, install, WAIT_MS };

if (require.main !== module && process.env.BRU_CONNECT_RETRY_NO_INSTALL !== '1') {
  try {
    const cliPkg = require.resolve('@usebruno/cli/package.json', {
      paths: [process.cwd(), __dirname],
    });
    const axiosPath = require.resolve('axios', { paths: [require('node:path').dirname(cliPkg)] });
    // eslint-disable-next-line security/detect-non-literal-require -- the axios the Bruno CLI itself resolves
    install(require(axiosPath));
  } catch {
    // Bruno CLI not reachable from here (a plain node run): nothing to patch.
  }
}
