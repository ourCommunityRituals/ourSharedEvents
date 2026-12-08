// @ts-check
//
// OSE-1186 G1 — mutation testing (StrykerJS). The "teeth-check" on the test
// pyramid: a surviving mutant in invariant-enforcing code = the pyramid defending
// that invariant is HOLLOW (green with no teeth) — the gap the integrity guards
// can't see (they catch *skipped*, not *hollow*).
//
// CONSTITUTION-FIRST TARGETS. Mutation targets are chosen by the architectural
// invariant register (OCR-docs `architectural-invariants.yaml`), not by
// convenience. Slice 1 covers the two most covenant-critical numeric/omission
// guards, both pure-logic so mutation runs on the FAST node vitest project
// (off the workerd pool, which is too slow per-mutant + Windows-incompatible):
//
//   • src/lib/count-floor.ts   → Invariant #8 (K-anon floor, K>=5). A survived
//     mutant here means a sub-K count could publish — the covenant's numeric guard.
//   • src/lib/report-depth.ts  → Invariant #5 (tier equity / depth omission).
//     A survived mutant means a paid section could leak to a lower depth.
//
// Both modules are covered by node-project unit specs (count-floor.spec.ts,
// report-depth.spec.ts — in vitest.node-specs.mjs), so the node runner exercises
// their assertions directly.
//
// Run: `npm run test:mutation` (needs the one-time devDep install:
//   npm install -D @stryker-mutator/core @stryker-mutator/vitest-runner).
// CI wiring (nightly + workflow_dispatch) follows once the baseline score is known.

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { MUTATION_GROUPS, groupFromEnv, mutateForGroup } from './mutation-groups.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));

/**
 * `file:start-end` for the lines from the first one containing `from` to the
 * next one containing `to` (inclusive), so a range in a big handler file
 * follows its code when lines above it move. A marker that is missing throws:
 * a range that points nowhere would be a gate that cannot fail.
 */
export function rangeOf(file, from, to) {
  const lines = readFileSync(join(HERE, file), 'utf8').split(/\r?\n/);
  const start = lines.findIndex((l) => l.includes(from));
  if (start < 0) throw new Error(`stryker.conf: "${from}" not found in ${file}`);
  const end = lines.findIndex((l, i) => i > start && l.includes(to));
  if (end < 0) throw new Error(`stryker.conf: "${to}" not found after "${from}" in ${file}`);
  return `${file}:${start + 1}-${end + 1}`;
}

/**
 * A whole file cut in two ranges of lines at the first line containing
 * `marker`: `file:1-(k-1)` and `file:k-last`. Every line is in exactly one
 * range, and the cut follows the marker when lines above it move, so no mutant
 * is dropped and none is counted twice. Used for a file too big for one job
 * (mutation-groups.mjs names the file in two groups). A marker that is missing,
 * or on the first line, throws.
 */
export function halvesAt(file, marker) {
  return partsAt(file, [marker]);
}

/**
 * A whole file cut at several markers, in order: the first range ends just
 * before the first marker's line, each next range starts at a marker's line,
 * and the last ends at the last line. `n` markers give `n + 1` ranges, and every
 * line is in exactly one. A marker that is missing, on the first line, or not
 * below the one before it throws.
 */
export function partsAt(file, markers) {
  const lines = readFileSync(join(HERE, file), 'utf8').split(/\r?\n/);
  // A final newline leaves an empty last element, not a line.
  const last = lines.length && lines[lines.length - 1] === '' ? lines.length - 1 : lines.length;
  const cuts = [];
  let from = 0;
  for (const marker of markers) {
    const at = lines.findIndex((l, i) => i >= from && l.includes(marker));
    if (at < 1 || (cuts.length && at <= cuts[cuts.length - 1])) {
      throw new Error(`stryker.conf: "${marker}" not found in ${file} after line ${from + 1}`);
    }
    cuts.push(at);
    from = at + 1;
  }
  const edges = [0, ...cuts, last];
  return edges.slice(1).map((end, i) => `${file}:${edges[i] + 1}-${end}`);
}

/** @type {import('@stryker-mutator/api/core').PartialStrykerOptions} */
const config = {
  packageManager: 'npm',
  testRunner: 'vitest',
  vitest: {
    // Only the fast Node project — the covenant guards are pure logic; keep the
    // workerd pool out of the per-mutant loop. vitest.mutation.config.mts is the
    // node project less the specs it lists, with the reason for each.
    configFile: 'vitest.mutation.config.mts',
  },
  mutate: [
    'src/lib/count-floor.ts',
    'src/lib/report-depth.ts',
    // OSE-1273 (G1 follow-on) — the PII-scrub crypto (email hashing/encryption),
    // covered by the node-project pii-crypto.spec.ts.
    'src/lib/pii.ts',
    // OSE-1278 slice 2 (G1 authZ mutation) — the admin auth guard. Slice 1 landed
    // the JWKS/RSA harness (auth-jwks-verify.spec.ts) that makes verifyCfAccessJWT
    // testable off the workerd pool; at that point admin.ts scored 56.65% (87
    // survivors + 27 no-cov). Slice 2 added auth-guard-mutation.spec.ts — the
    // behavioural kill loop over every reachable branch (constantTimeEqual via
    // Methods 2/3, extractAdminActor, extractBearer/getAdminKey trim + legacy
    // alias, extractCfAccessPayload/verifyCfAccessJWT exp/iat/segment/some-vs-every
    // branches, JWKS TTL + cache-age, the 401 response shape, and the two audit
    // log lines via console spies). Residual survivors are documented EQUIVALENT
    // mutants (`// Stryker disable` with written reasons in src/auth/admin.ts).
    'src/auth/admin.ts',
    // OSE-826 (owner 2026-11-13): when a registration expires, the later of 90
    // days and the day after its event. A privacy rule: a survivor here is a
    // registration kept too long or deleted before its event. Killed by
    // registration-expiry.spec.ts.
    'src/lib/retention-windows.ts',
    // OSE-1824 — the landing's Type row by event-type category (owner 2026-11-09).
    // The catalog grouping and its read are whole files; the renderer is the
    // whole landing area (its CSS-only filter is the behaviour); in the two big
    // handler files only the code this feature owns is mutated. Killed by
    // landing-area.spec.ts, landing-category-scenarios.spec.ts and the goldens.
    'src/lib/event-type-catalog.ts',
    'src/lib/event-type-catalog-read.ts',
    ...halvesAt('src/lib/landing-area.ts', 'function buildAreaMarkup('),
    // W1 (OSE-2095, owner 2026-11-16) — the ZIP at the Where step: the zip finds
    // an event, and a zip never becomes a cell. event-zip.ts reads the field and
    // makes the wizard's fill-in; zip-areas.ts decides which zip an event is in
    // (a no-cell event: the zip it gives); place-names.ts and place-search.ts
    // carry that rule to /events?q= and the landing's ?where=; export-geography.ts
    // refuses the zip names at the BigQuery boundary. Killed by
    // event-zip-unit.spec.ts, landing-where-unit.spec.ts, place-search.spec.ts,
    // booth-export-boundary.spec.ts and admin-wizard-where-zip.spec.ts. The
    // handler lines that call them (events.ts) run only in the workers pool.
    // event-zip.ts is new and mutated whole; in the other four, only the code
    // W1 wrote or changed. Their older code was never in a mutation pass, and
    // mutating it whole (W1's first run, 2026-11-16: 72.07%, and
    // 178 of the 210 mutants no test caught sat on lines W1 never touched) is
    // its own piece of work, not this slice's.
    'src/lib/event-zip.ts',
    rangeOf(
      'src/lib/zip-areas.ts',
      'export function eventZip(',
      'return normalizeZip(event.zip_code)'
    ),
    rangeOf(
      'src/lib/zip-areas.ts',
      'export function inZipsOwnArea(',
      'if (said && withinBound(said, res7))'
    ),
    rangeOf(
      'src/lib/place-names.ts',
      'export function inSearchPlace(',
      'return (event) => tests.some'
    ),
    rangeOf('src/lib/place-search.ts', 'export function inPlaceMatches(', 'return inAreas(event);'),
    rangeOf('src/lib/export-geography.ts', 'const SUB_CORRIDOR_KEY =', '/^(h3(_res'),
    // The landing's catalog read (started with the event list since OSE-2094),
    // then the zoomed area's panel links and the origin. Killed by
    // landing-category-scenarios.spec.ts, landing-reads-together.spec.ts and
    // map-place-links.spec.ts.
    rangeOf(
      'src/handlers/pages.ts',
      'const typeCategoriesRead',
      'await readEventTypeCatalog(db, resolveAllowedMaxTier(env as ClearanceEnv))'
    ),
    rangeOf('src/handlers/pages.ts', 'const zoomCell = zoom.cell;', 'const areaOpts = {'),
    rangeOf(
      'src/handlers/events.ts',
      'export async function handleAdminListEventTypes(',
      'Failed to list event types'
    ),
    // Epic OSE-1880 (owner, 2026-11-09) — the map's deterministic rules. Where a
    // dot sits is AGENTS.md invariant 3 (place, not person): every event at its
    // res-9 block centre, no coordinate on the page, no dot map without a street
    // map (attendee-map.ts). The street map under it is drawn by the Worker from
    // bytes it decodes itself, so a hollow decoder test is a hollow map
    // (pmtiles.ts reads the archive, mvt.ts the tile). `landingZoom`, the one
    // thing a visitor can type into the map, is in landing-area.ts above, with
    // its fat-finger properties in fat-finger.property.spec.ts. Killed by
    // attendee-map.spec.ts, map-zoom.spec.ts, mvt.spec.ts, pmtiles.spec.ts and
    // the two street-map specs.
    ...partsAt('src/lib/attendee-map.ts', ['const VIEW_PAD = 24;', 'export function mapDots(']),
    'src/lib/mvt.ts',
    'src/lib/pmtiles.ts',
    // The street layer, same epic (owner 2026-11-10), the whole file since the
    // street-map CCR of 2026-11-15 (R17): the frame and the tile choice, the
    // drawing and its point budget (which kind is paid first, what each is sure
    // of, how a kind is thinned and cut to fit), the floor under a layer that
    // is shown, the floor under a frame's width, and the loader (which object
    // is read, no layer without a tile, one failed, short or late read is no
    // layer and never a throw). Until then only the archive name and the loader
    // were mutated, and the file's floor read 100 for that part alone. Killed
    // by street-map.spec.ts, street-map-landing.spec.ts and map-areas.spec.ts.
    'src/lib/street-map.ts',
    // The two callers of the street layer (base-map plan, gap G11, 2026-11-16).
    // The public area map's handler, the whole file: what it refuses (a
    // coordinate, no cells, too many, a cell that is not one or not resolution
    // 7, a bad `around`), the frame it fits, the outlines and centres it
    // projects, the street layer it hands on with its CSS and OpenStreetMap
    // credit, and the two cache lifetimes. The file is small and almost all
    // decision, so its strings are the error codes and headers a caller reads,
    // not page text. And the landing's own street call in pages.ts: the second
    // pass drawn only for cells the first pass drew, with the surface named in
    // the STREET_LAYER line, and a second pass that throws keeps the first.
    // Killed by map-areas.spec.ts and landing-street-call.spec.ts.
    'src/handlers/map-areas.ts',
    rangeOf(
      'src/handlers/pages.ts',
      'if (area.mapCells?.length) {',
      'area = renderEmptyLandingArea(lang);'
    ),
    // OSE-1936 (epic OSE-1927, owner 2026-11-10) — the header Language menu: the
    // whole renderer, and in pages.ts only the two places that put it on a page
    // (the event top bar, and the marker on /events and the landing). Killed by
    // language-menu.spec.ts, language-menu-third-language.spec.ts,
    // list-landing-spanish.spec.ts and the two golden specs; each mutant maps to
    // a scenario id (H/N/E/F) in OSE-1936.
    'src/lib/i18n/language-menu.ts',
    rangeOf('src/handlers/pages.ts', 'function renderEventTopbar(', '</div>`;'),
    rangeOf('src/handlers/pages.ts', 'function withLanguageSwitch(', 'const LANGUAGE_MENU_MARKER'),
    // OSE-1952 (feature OSE-1948, owner 2026-11-09) — the event page's sponsor
    // art: art or name, website or card link, the rel set, alt = the escaped
    // title, the encoded proxy src, the address line only without art, and the
    // list around them. Only this range of pages.ts; the has_logo SQL is a string
    // Stryker does not mutate (its branches are pinned by the workers-pool
    // public-event-stakeholder-surfaces.spec.ts). Killed by
    // sponsor-thumb-render.spec.ts and the language-layer goldens.
    rangeOf('src/handlers/pages.ts', 'function renderSponsorItem(', 'const SPONSOR_LIST_CSS'),
    // OSE-1955 (owner 2026-11-10: "adding mutation executions") — the rest of the
    // sponsor thumbnails. sponsor-logo.ts: the host rule and the two URL checks a
    // sponsor logo passes at write and before every proxy fetch, the credentials
    // refusal included (killed by sponsor-logo.spec.ts and the fat-finger
    // properties). In pages.ts, the sponsor query of fetchEventPageSocialData (not
    // the lines that read its result: every way they can fail falls back to the
    // same empty list, so their mutants are equivalent); in sponsors.ts, the logo proxy's slot pick and its
    // consent-gated query. The SQL text itself is one string to Stryker (it can
    // only empty it); its clauses are pinned case by case, and were each watched
    // failing, by sponsor-thumb-sql.spec.ts on node:sqlite with the real migrations.
    rangeOf(
      'src/lib/sponsor-logo.ts',
      'export function isBlockedLogoHost(',
      'https-only variant for PUBLIC OUTBOUND'
    ),
    rangeOf('src/handlers/pages.ts', 'const [sponsorsResult, regResult', '.all<SponsorBasicRow>()'),
    rangeOf(
      'src/handlers/sponsors.ts',
      'OSE-1317: ?slot=sidebar serves the compact',
      'if (!row || !row.logo_url) {'
    ),
    // The language layer (Polish OSE-1957, Arabic epic OSE-1959) is mutated in
    // its own pass, stryker.language.conf.mjs: its files run on every page
    // render, so here each mutant reran thousands of unrelated specs.
    // OSE-1850 (i18n slice C4) and OSE-1943 — the form pages on the language
    // layer (owner report 2026-11-10: "Does not translate to the selected
    // language"). In form-pages.ts only the code that decides or writes the
    // page's language: the privacy notice (English legal text, marked, with the
    // note), the catalog copy in the forms and their script, the next step's
    // links and dates, the shell (lang, dir, menu, Back), and in the handler the
    // language source, the mended-link and archived forwards, the fallback title
    // and Vary. Turnstile, CSP and the sponsor fetch are not mutated. In pages.ts,
    // the choice links that now carry the prefix. Killed by
    // form-pages-language.spec.ts, form-pages-language-golden.spec.ts (16
    // goldens), language-layer-golden.spec.ts and list-landing-language-golden.
    rangeOf('src/handlers/form-pages.ts', 'function privacyNotice(', '// ── Shared CSS'),
    rangeOf('src/handlers/form-pages.ts', 'function js(lang', '// ── Sponsor strip + cache loader'),
    rangeOf(
      'src/handlers/form-pages.ts',
      'const formJsSponsor =',
      '})(${jsonForScript(eventId)});'
    ),
    rangeOf(
      'src/handlers/form-pages.ts',
      'function registrationForm(',
      '// ── Next step after a confirmation'
    ),
    rangeOf('src/handlers/form-pages.ts', 'function registerNextStep(', '// ── Page shell'),
    rangeOf('src/handlers/form-pages.ts', 'const menuPath = eventFormPath(', '</html>`;'),
    rangeOf('src/handlers/form-pages.ts', 'pathLang?: Lang', 'if (!isValidEventId(eventId))'),
    rangeOf(
      'src/handlers/form-pages.ts',
      'Location: withLangPrefix(',
      "'Cache-Control': 'no-store',"
    ),
    rangeOf(
      'src/handlers/form-pages.ts',
      'if (isStaleForPublicLanding(row.status))',
      'if (typeof row.title'
    ),
    rangeOf(
      'src/handlers/form-pages.ts',
      'const eventName = escapeHtml(',
      'const nonce = generateNonce();'
    ),
    rangeOf('src/handlers/form-pages.ts', 'nextStep,', "Vary: 'Accept-Language' }),"),
    rangeOf(
      'src/lib/event-staleness.ts',
      'path: string = STALE_FORWARD_PATH',
      'Location: `${origin}${path}`'
    ),
    rangeOf('src/handlers/pages.ts', 'const href = (type: EventFormType) =>', 'const off = inert'),
  ],
  coverageAnalysis: 'perTest',
  // Stryker writes `// @ts-nocheck` into its sandbox copy of each file this
  // pattern matches. Its default also matches `.html`, so it went into the
  // inline <script> blocks of src/templates/*.html. The pages it rendered were
  // then not the real pages, and the byte-exact golden renders
  // (list-landing-language-golden.spec.ts) failed the dry run. Script and type
  // files only; templates are copied as they are.
  disableTypeChecks: '{src,tests}/**/*.{js,mjs,cjs,ts,mts,cts}',
  // `json` feeds the per-file floor (scripts/ci/mutation-file-floor.mjs, OSE-1801):
  // the break threshold below is global, so one file can hide under another.
  reporters: ['html', 'clear-text', 'progress', 'json'],
  htmlReporter: { fileName: 'reports/mutation/index.html' },
  jsonReporter: { fileName: 'reports/mutation/mutation.json' },
  // Covenant guards are held to the SAME bar as the CCR artifact standard (>=95%)
  // so OCR's quality thresholds read as one coherent system. Residual survivors
  // below a raw 100% are documented EQUIVALENT mutants (`// Stryker disable`
  // annotations with written reasons in count-floor.ts / report-depth.ts) —
  // excluded honestly, never faked. Break below 95% so a real hollow spot in an
  // invariant-enforcing module fails loudly, not quietly.
  thresholds: { high: 95, low: 95, break: 95 },
};

// CI runs this pass as six jobs side by side, one per group in
// mutation-groups.mjs (each a share of the work, with only the specs that can
// reach its files: vitest.mutation.config.mts). Every target above is checked to
// be in exactly one group on every load, grouped run or not, so a new target
// with no group fails here and never goes unmutated. MUTATION_GROUP unset (a
// local `npm run test:mutation`) runs every target into reports/mutation/.
const ALL_TARGETS = config.mutate;
mutateForGroup(ALL_TARGETS, Object.keys(MUTATION_GROUPS)[0]);
const GROUP = groupFromEnv();
if (GROUP) {
  config.mutate = mutateForGroup(ALL_TARGETS, GROUP);
  config.htmlReporter = { fileName: `reports/mutation-${GROUP}/index.html` };
  config.jsonReporter = { fileName: `reports/mutation-${GROUP}/mutation.json` };
}

export default config;
