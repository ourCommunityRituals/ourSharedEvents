/**
 * Fine-detail audit (8 Dec 2026): anything that moves on a page the Worker
 * renders must stop when the system asks for reduced motion (WCAG 2.3.3).
 * Before this gate only the TV was checked, and the live event page's pulsing
 * dot and the admin loading shimmer kept moving.
 *
 * Rule: a file under workers/oursharedevents/src/{templates,handlers} that
 * declares a CSS `animation:` (other than `none`) must also hold a
 * `prefers-reduced-motion` rule.
 */
/* eslint-disable security/detect-non-literal-fs-filename -- paths are built from fixed repo directories */
const { readdirSync, readFileSync } = require('fs');
const { join } = require('path');

const ROOT = join(__dirname, '..', '..', 'workers', 'oursharedevents', 'src');
const DIRS = ['templates', 'handlers'];

function files() {
  return DIRS.flatMap((d) =>
    readdirSync(join(ROOT, d))
      .filter((f) => /\.(html|ts)$/.test(f))
      .map((f) => join(ROOT, d, f))
  );
}

// A declaration that starts motion: `animation` (any spacing, any shorthand order)
// or `animation-name`, whose value is not `none`.
const STARTS = /(?:^|[;{\s])animation(?:-name)?\s*:\s*(?!\s|none\b)[^;}]*[a-z]/i;
// A reduced-motion block that turns animation off again.
const REDUCE_BLOCK =
  /@media\s*\(\s*prefers-reduced-motion\s*:\s*reduce\s*\)\s*\{[^@]*animation(?:-name)?\s*:\s*none/i;

describe('reduced-motion guard', () => {
  it('every file that animates also turns animation off under reduced motion', () => {
    const missing = files().filter((f) => {
      const src = readFileSync(f, 'utf8');
      return STARTS.test(src) && !REDUCE_BLOCK.test(src);
    });
    expect(missing.map((f) => f.slice(ROOT.length + 1))).toEqual([]);
  });

  it('the detector sees every spelling of a running animation', () => {
    for (const css of [
      'a { animation: x 1s; }',
      'a { animation: 1.5s ose-pulse infinite; }',
      'a { animation: ose-pulse; }',
      'a { animation : ose-pulse 1.5s infinite }',
      'a { animation-name: spin; }',
    ]) {
      expect(STARTS.test(css), css).toBe(true);
    }
    expect(STARTS.test('a { animation: none; }')).toBe(false);
  });

  it('an empty reduced-motion block does not count as a guard', () => {
    expect(REDUCE_BLOCK.test('@media (prefers-reduced-motion: reduce) { a { color: red; } }')).toBe(
      false
    );
    expect(
      REDUCE_BLOCK.test('@media (prefers-reduced-motion: reduce) { a { animation: none; } }')
    ).toBe(true);
  });
});
