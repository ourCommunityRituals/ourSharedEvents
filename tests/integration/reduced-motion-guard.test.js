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

describe('reduced-motion guard', () => {
  it('every file that animates also honours prefers-reduced-motion', () => {
    const missing = files().filter((f) => {
      const src = readFileSync(f, 'utf8');
      const animates = /animation:\s*(?!none)[a-z-]+\s/i.test(src);
      return animates && !/prefers-reduced-motion/.test(src);
    });
    expect(missing.map((f) => f.slice(ROOT.length + 1))).toEqual([]);
  });
});
