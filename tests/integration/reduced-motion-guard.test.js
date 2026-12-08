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

// Every `animation` / `animation-name` declaration value in a stylesheet text.
const DECL = /(?:^|[;{\s])animation(?:-name)?\s*:\s*([^;}]*)/gi;

// True when any declaration starts motion: some entry in its comma list is not `none`.
function startsMotion(css) {
  for (const m of css.matchAll(DECL)) {
    const entries = m[1]
      .replace(/!important/gi, '')
      .split(',')
      .map((e) => e.trim());
    if (entries.some((e) => e !== '' && e !== 'none')) return true;
  }
  return false;
}

// The text inside each `@media (prefers-reduced-motion: reduce) { ... }`, found
// by counting braces, so a rule after the block's closing brace is never inside.
function reduceBlocks(css) {
  const out = [];
  const open = /@media\s*\(\s*prefers-reduced-motion\s*:\s*reduce\s*\)\s*\{/gi;
  for (const m of css.matchAll(open)) {
    let depth = 1;
    let i = m.index + m[0].length;
    const start = i;
    while (i < css.length && depth > 0) {
      if (css[i] === '{') depth++;
      else if (css[i] === '}') depth--;
      i++;
    }
    out.push(css.slice(start, i - 1));
  }
  return out;
}

// A reduced-motion block that turns animation off again.
function hasOffSwitch(css) {
  return reduceBlocks(css).some((b) =>
    [...b.matchAll(DECL)].some(
      (m) =>
        m[1]
          .replace(/!important/gi, '')
          .trim()
          .toLowerCase() === 'none'
    )
  );
}

describe('reduced-motion guard', () => {
  it('every file that animates also turns animation off under reduced motion', () => {
    const missing = files().filter((f) => {
      const src = readFileSync(f, 'utf8');
      return startsMotion(src) && !hasOffSwitch(src);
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
      'a { animation: none, pulse 1s infinite; }',
      'a { animation-name: none, pulse; }',
    ]) {
      expect(startsMotion(css), css).toBe(true);
    }
    expect(startsMotion('a { animation: none; }')).toBe(false);
    expect(startsMotion('a { animation: none !important; }')).toBe(false);
  });

  it('an empty or unrelated reduced-motion block is not a guard', () => {
    expect(hasOffSwitch('@media (prefers-reduced-motion: reduce) { a { color: red; } }')).toBe(
      false
    );
    // The `animation: none` sits after the block closes, so it is not inside it.
    expect(
      hasOffSwitch(
        '@media (prefers-reduced-motion: reduce) { .s { color: red; } } .s { animation: none; }'
      )
    ).toBe(false);
    expect(hasOffSwitch('@media (prefers-reduced-motion: reduce) { a { animation: none; } }')).toBe(
      true
    );
    expect(
      hasOffSwitch('@media (prefers-reduced-motion: reduce) { a { animation: none !important; } }')
    ).toBe(true);
  });
});
