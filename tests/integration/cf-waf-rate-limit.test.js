// vitest globals: true (vitest.config.ts). The script is ESM, so it is loaded with import().
let buildRule, expressionFor, redactRule, removeRule, mergeRules, LIMIT_REQUESTS, PERIOD_SECONDS;
beforeAll(async () => {
  ({
    buildRule,
    expressionFor,
    redactRule,
    removeRule,
    mergeRules,
    LIMIT_REQUESTS,
    PERIOD_SECONDS,
  } = await import('../../scripts/ci/cf-waf-rate-limit.mjs'));
});

const STG = 'stg.oursharedevents.com';

test('the rule enforces the PO bar: 60 per 10 s, blocked with a 429', () => {
  const r = buildRule(STG);
  expect(r.ratelimit.requests_per_period).toBe(LIMIT_REQUESTS);
  expect(r.ratelimit.period).toBe(PERIOD_SECONDS);
  expect(r.action).toBe('block');
  expect(r.action_parameters.response.status_code).toBe(429);
  // 60 per 10 s leaves a 5-a-second user (50 per window) unblocked.
  expect(LIMIT_REQUESTS).toBeGreaterThan(5 * PERIOD_SECONDS);
});

test('the rule matches the one host it is applied for, never the whole zone', () => {
  // The zone serves production too: a rule applied for stg must not limit oursharedevents.com.
  const expr = buildRule(STG).expression;
  expect(expr).toContain(`http.host eq "${STG}"`);
  expect(expr).toContain('starts_with(http.request.uri.path, "/api/v2/events")');
  expect(buildRule('oursharedevents.com').expression).toContain(
    'http.host eq "oursharedevents.com"'
  );
});

test('a host that is missing or could break out of the expression is refused', () => {
  expect(() => buildRule()).toThrow();
  expect(() => buildRule('')).toThrow();
  expect(() => expressionFor('stg.oursharedevents.com" or true or "x')).toThrow();
  expect(() => expressionFor('https://stg.oursharedevents.com')).toThrow();
});

test('merge keeps other rules and replaces only our own', () => {
  const other = { ref: 'someone-else', expression: 'true', action: 'block' };
  const stale = { ...buildRule(STG), ratelimit: { requests_per_period: 9999 } };
  const merged = mergeRules([other, stale], buildRule(STG));
  expect(merged).toHaveLength(2);
  expect(merged[0]).toEqual(other);
  expect(merged[1].ratelimit.requests_per_period).toBe(LIMIT_REQUESTS);
  expect(mergeRules(undefined, buildRule(STG))).toHaveLength(1);
});

test('the CI exemption is a secret header match, and the token never prints', () => {
  const token = 'ci-edge-token-0123456789abcdef';
  const rule = buildRule(STG, token);
  expect(rule.expression).toContain('not any(http.request.headers["x-ocr-ci"][*]');
  expect(rule.expression).toContain(token);
  expect(JSON.stringify(redactRule(rule, token))).not.toContain(token);
  expect(buildRule(STG).expression).not.toContain('x-ocr-ci');
});

test('a token that could break out of the expression is refused', () => {
  expect(() => expressionFor(STG, 'x" or true or "')).toThrow();
});

test('rollback removes only our rule', () => {
  const other = { ref: 'someone-else', expression: 'true', action: 'block' };
  expect(removeRule([other, buildRule(STG)])).toEqual([other]);
  expect(removeRule(undefined)).toEqual([]);
});
