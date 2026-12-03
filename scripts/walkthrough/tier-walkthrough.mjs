// The daily tier walkthrough on staging: one event per sponsor tier (Local,
// Anchor, Premium) walked from nothing to the SharedReport, with a screenshot of
// every step, so the owner can open one page each morning and see how the three
// basic flows look (owner, 2026-11-28).
//
//   from nothing   create the event (admin API, the same door the admin site uses)
//   sponsor        add the tier's sponsor; the sponsor accepts on its own page
//   poster         make the poster and its QR; open the poster
//   scan           5 phones scan the QR (5 is the count floor) and one opens the
//                  short link
//   register       one phone registers on the form the /r/ link opens
//   report         open the tier's SharedReport: the scans counted, the map
//   live           check in, the TV screen, the organizer's live view
//   report again   back to the SharedReport after the live part
//
// The event of each tier is kept until the next run: it is the reference event
// the owner can click through on staging all day. The next run first opens its
// SharedReport again, because the map's areas are drawn from the overnight
// roll-up (03:00 UTC cron), and only then deletes it and starts from nothing.
//
// Staging only. assertTarget (scripts/lifecycle) refuses every other host, and
// production is never touched (AGENTS.md).
//
// Never who, only how many: the guests are synthetic, one name each, no email.
// Every count the report shows passes the under-5 floor; the walk makes exactly
// enough scans to reach it, never a person.

/** Every event and sponsor this job makes starts with this. */
export const TITLE_PREFIX = 'Daily walkthrough';

/**
 * The three tiers. `brand` is a practice account already on staging (stand-in
 * names, bruno/fixtures): Common Good is the circus school, Reciprocity the
 * neighborhood tavern, All of Us the bocce company (owner, 2026-11-28: use the
 * practice accounts, in the six-node area). `town` is a test-area node from
 * stock/nodes.json. `sponsorTier` is sponsors.tier: bronze is the base (local)
 * rung, gold mid, title premium (lib/sponsor-allocation.ts SOV_TIER_MAP).
 * `report` is how the tier's SharedReport link is minted
 * (handlers/shared-report-read.ts): a sponsor may hold local or mid, never
 * premium, so the Premium tier reads the host's (bar_owner) premium link.
 * `paidReport` is the event's plan, the `analytics.shared-report` flag set on
 * the event (lib/report-plan.ts): the report's depth is capped by it, so a Local
 * event reads the Local report whatever link opens it.
 */
export const TIERS = Object.freeze([
  Object.freeze({
    id: 'local',
    label: 'Local',
    brand: 'common-good-classes',
    town: 'evergreen-park',
    sponsorTier: 'bronze',
    sponsorName: 'Corner Bakery',
    report: Object.freeze({ role: 'sponsor', depth: 'local' }),
    mapExpected: false,
    paidReport: false,
  }),
  Object.freeze({
    id: 'anchor',
    label: 'Anchor',
    brand: 'reciprocity-nights',
    town: 'blue-island',
    sponsorTier: 'gold',
    sponsorName: 'Hardware & Supply',
    report: Object.freeze({ role: 'sponsor', depth: 'mid' }),
    mapExpected: true,
    paidReport: true,
  }),
  Object.freeze({
    id: 'premium',
    label: 'Premium',
    brand: 'lakeside-league',
    town: 'oak-lawn',
    sponsorTier: 'title',
    sponsorName: 'Credit Union',
    report: Object.freeze({ role: 'bar_owner', depth: 'premium' }),
    mapExpected: true,
    paidReport: true,
  }),
]);

/** The count floor: a published count under 5 is withheld (AGENTS.md invariant 2). */
export const FLOOR = 5;
/** Phones that scan the QR: exactly the floor, so the report shows a number. */
export const SCANS = FLOOR;

/**
 * The guest's languages for the language walk (owner, 2026-11-30: the three
 * flows also run in languages other than English, one of them right to left).
 * Four is enough: if three or four work, the rest of the 22 do (same catalog,
 * same layer). `dir` is what the page must say; it is the layer's own table
 * (workers/oursharedevents/src/lib/i18n/languages.ts DIRECTION).
 */
export const GUEST_LANGS = Object.freeze([
  Object.freeze({ lang: 'es', dir: 'ltr', name: 'Spanish' }),
  Object.freeze({ lang: 'ar', dir: 'rtl', name: 'Arabic' }),
  Object.freeze({ lang: 'zh-hans', dir: 'ltr', name: 'Simplified Chinese' }),
  Object.freeze({ lang: 'hi', dir: 'ltr', name: 'Hindi' }),
]);

/** Which languages a run walks: 'all', 'none', or a comma list of tags from GUEST_LANGS. */
export function langsFor(choice) {
  const c = String(choice ?? 'all')
    .trim()
    .toLowerCase();
  if (c === 'none' || c === 'off' || c === 'en') return [];
  if (c === 'all' || c === '') return [...GUEST_LANGS];
  return c.split(',').map((tag) => {
    const l = GUEST_LANGS.find((x) => x.lang === tag.trim());
    if (!l)
      throw new Error(`walkthrough: unknown language "${tag}" (all, none, es, ar, zh-hans, hi)`);
    return l;
  });
}

/**
 * Reads one guest page for the language walk: its `<html lang dir>` against the
 * language it was asked for, and the links that leave it for another page of
 * ours without the language. `links` are the hrefs of the page's own anchors
 * with their `hreflang` marker (the language menu leads to other languages on
 * purpose). Files, the API and the pages not yet on the language layer (the
 * poster, /privacy) are not counted: they are the named gaps, not hidden.
 */
export function judgeLanguagePage({ lang, dir }, page) {
  const problems = [];
  if (page.htmlLang !== lang) problems.push(`html lang is "${page.htmlLang}", not "${lang}"`);
  if (page.htmlDir !== dir) problems.push(`html dir is "${page.htmlDir}", not "${dir}"`);
  const notPage = /^\/(ui\.css|flags\/|api\/)|\.(?:svg|png|ico|js|css|ics|json|webmanifest)$/;
  const notOnLayer = [/^\/privacy$/, /^\/events\/[^/]+\/poster$/];
  const dropped = (page.links || [])
    .filter((l) => !l.hreflang && typeof l.href === 'string' && l.href.startsWith('/'))
    .map((l) => l.href.split(/[?#]/)[0])
    .filter((path) => !notPage.test(path) && !notOnLayer.some((re) => re.test(path)))
    .filter((path) => path !== `/${lang}` && !path.startsWith(`/${lang}/`));
  if (dropped.length)
    problems.push(`links that drop the language: ${[...new Set(dropped)].join(', ')}`);
  return { ok: problems.length === 0, problems };
}

/** Which tiers a run walks: 'all' or one tier id. */
export function tiersFor(choice) {
  const c = String(choice || 'all')
    .trim()
    .toLowerCase();
  if (c === 'all') return [...TIERS];
  const t = TIERS.find((x) => x.id === c);
  if (!t) throw new Error(`walkthrough: unknown tier "${choice}" (all, local, anchor, premium)`);
  return [t];
}

export const eventTitle = (tier, ymd) => `${TITLE_PREFIX} · ${tier.label} · ${ymd}`;
export const sponsorName = (tier) => `${TITLE_PREFIX} ${tier.label} ${tier.sponsorName}`;

/**
 * True only for an event this job made for this tier: the title prefix, the
 * tier's brand, data_class 'synthetic' (only automation may set it) and a key
 * creator. A person's event never matches, whatever its title.
 */
export function isWalkthroughEvent(e, tier) {
  return Boolean(
    e &&
    e.brand_id === tier.brand &&
    typeof e.title === 'string' &&
    e.title.startsWith(`${TITLE_PREFIX} · ${tier.label} · `) &&
    e.data_class === 'synthetic' &&
    typeof e.created_by === 'string' &&
    e.created_by.startsWith('key:')
  );
}

/**
 * The tier's live reference events, newest first, so the run opens yesterday's
 * report before it archives it. Archived ones are history and stay out.
 */
export function walkthroughEventsOf(items, tier) {
  return (items || [])
    .filter((e) => isWalkthroughEvent(e, tier) && e.status !== 'archived')
    .sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')));
}

/** The mint-link body for a tier (sponsor links name their sponsor). */
export function mintBody(tier, sponsorId, ttlDays = 2) {
  const body = { role: tier.report.role, depth: tier.report.depth, ttl_days: ttlDays };
  if (tier.report.role === 'sponsor') body.sponsor_id = sponsorId;
  return body;
}

/** Read the published scan total off the report payload: a number, or null when withheld. */
export function publishedScans(report) {
  if (!report || typeof report !== 'object') return null;
  const s = report.scans;
  if (typeof s === 'number') return s;
  if (s && typeof s === 'object' && typeof s.count === 'number') return s.count;
  if (s && typeof s === 'object' && typeof s.total === 'number') return s.total;
  return null;
}

// ── Results ─────────────────────────────────────────────────────────────────

/** One run's record: per tier, its steps in order, each with a screenshot or not. */
export function createResults({ startedAt, base }) {
  const tiers = [];
  return {
    startedAt,
    base,
    tiers,
    tier(t) {
      const entry = {
        id: t.id,
        label: t.label,
        brand: t.brand,
        links: {},
        steps: [],
        screens: [],
      };
      tiers.push(entry);
      return entry;
    },
  };
}

// A browser error can quote the address it was opening, and the report is
// opened with its signed token in the query string (or a sponsor link's ?t=,
// or a vote pass in the fragment). Masking environment secrets does not cover
// a token minted during the run, so a value under a sensitive key is replaced
// before any note is stored or printed. Text the walkthrough itself writes
// never needs the value, so nothing is lost.
// A key is sensitive by its ending, not by a list of names we remember:
// anything ending in token, secret, key, pass/password/passwd, sig/signature
// or auth(orization), plus the two short signed-link keys `t` (sponsor link,
// vote and crowd pass) and `w` (vote-code stamp).
const KEY = String.raw`(?:[\w.-]*(?:token|secret|key|pass(?:word|wd)?|sig(?:nature)?|auth(?:orization)?|bearer)|t|w)`;
const SENSITIVE_KEY_RE = new RegExp(`^${KEY}$`, 'i');
// A query string or fragment (`?...` or `#...` stuck to the text before it) is
// read as a list of pairs. A pair is kept only when its name is not sensitive
// (decoded once, so `%74=` is `t=`) AND its value is plain: letters, digits,
// `.`, `_`, `~`, `-`. Any other value (an escape, a nested address, a quote)
// is hidden whole, because we cannot tell where a secret inside it ends.
const PLAIN_VALUE_RE = /^[\w.~-]*$/;
const SAFE_KEY_TEXT_RE = /^[\w.~%-]*$/;

function decodeKey(key) {
  try {
    return decodeURIComponent(key);
  } catch {
    return key;
  }
}

function redactQueryTail(tail) {
  return tail
    .split(/([&;#?])/)
    .map((part, i) => {
      if (i % 2 === 1 || part === '') return part;
      const eq = part.indexOf('=');
      if (eq === -1) return PLAIN_VALUE_RE.test(part) ? part : '[REDACTED]';
      const key = part.slice(0, eq);
      const value = part.slice(eq + 1);
      if (!SENSITIVE_KEY_RE.test(decodeKey(key)) && PLAIN_VALUE_RE.test(value)) return part;
      return `${SAFE_KEY_TEXT_RE.test(key) ? key : 'x'}=[REDACTED]`;
    })
    .join('');
}

// A word with an encoded separator in it (an address inside another address,
// with no real `?` in sight) is judged by what it holds once decoded: if that
// has a sensitive pair, the whole word goes.
const ENCODED_WORD_RE = /[^\s"]*%(?:3[FDBfdb]|2[36])[^\s"]*/g;
const holdsSensitivePair = (decoded) =>
  new RegExp(String.raw`(?:^|[?&#;])${KEY}=`, 'i').test(decoded);

// A JSON string value: any run of non-quote characters or backslash escapes.
const SENSITIVE_JSON_RE = new RegExp(String.raw`("${KEY}"\s*:\s*")(?:[^"\\]|\\.)*(")`, 'gi');
const BEARER_RE = /(\bBearer\s+)[\w.~+/=-]+/gi;

export function redactSensitiveQueryParams(text) {
  if (!text) return '';
  return String(text)
    .replace(/(?<=\S)([?#])([^\s"]+)/g, (_m, d, tail) => {
      const prose = /[).,:!]+$/.exec(tail)?.[0] ?? '';
      return d + redactQueryTail(tail.slice(0, tail.length - prose.length)) + prose;
    })
    .replace(ENCODED_WORD_RE, (word) => (holdsSensitivePair(decodeKey(word)) ? '[REDACTED]' : word))
    .replace(SENSITIVE_JSON_RE, '$1[REDACTED]$2')
    .replace(BEARER_RE, '$1[REDACTED]');
}

// Redact first, then cut: a token past the cut must not survive as a prefix.
export function safeErrorNote(err) {
  const raw = String((err && err.message) || err || '');
  return redactSensitiveQueryParams(raw).slice(0, 300);
}

export function stepOk(entry, name, ok, note = '', shot = null) {
  entry.steps.push({
    name,
    ok: Boolean(ok),
    note: redactSensitiveQueryParams(String(note || '')),
    shot,
  });
  return Boolean(ok);
}

export function tierPassed(entry) {
  return entry.steps.length > 0 && entry.steps.every((s) => s.ok);
}

const esc = (s) =>
  String(s).replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]
  );

/**
 * The morning page: one section per tier, every step with its picture. Plain
 * system colours only (no hex, no outside font or script), so it opens from the
 * downloaded folder with nothing fetched.
 */
export function galleryHtml(results) {
  const parts = results.tiers.map((t) => {
    const links = Object.entries(t.links)
      .filter(([, href]) => typeof href === 'string' && href.startsWith('https://'))
      .map(([name, href]) => `<a href="${esc(href)}">${esc(name)}</a>`)
      .join(' · ');
    const steps = t.steps
      .map(
        (s, i) =>
          `<figure class="${s.ok ? 'ok' : 'bad'}"><figcaption><b>${i + 1}. ${esc(s.name)}</b> ` +
          `<span>${s.ok ? 'PASS' : 'FAIL'}</span>${s.note ? ` · ${esc(s.note)}` : ''}</figcaption>` +
          (s.shot ? `<img loading="lazy" src="${esc(s.shot)}" alt="${esc(s.name)}">` : '') +
          `</figure>`
      )
      .join('');
    // Every picture the walk took, in order: the steps above show one each,
    // this shows them all (each map layer, the whole report page).
    const screens = (t.screens || [])
      .map(
        (sc) =>
          `<figure><figcaption>${esc(sc.name)}</figcaption>` +
          `<img loading="lazy" src="${esc(sc.file)}" alt="${esc(sc.name)}"></figure>`
      )
      .join('');
    return (
      `<section><h2>${esc(t.label)} <small>${tierPassed(t) ? 'all steps pass' : 'needs a look'}</small></h2>` +
      (links ? `<p>Open on staging: ${links}</p>` : '') +
      `<div class="grid">${steps}</div>` +
      (screens ? `<h3>Every screen</h3><div class="grid">${screens}</div>` : '') +
      `</section>`
    );
  });
  return (
    `<!doctype html><html lang="en"><head><meta charset="utf-8">` +
    `<meta name="viewport" content="width=device-width, initial-scale=1">` +
    `<title>Tier walkthrough</title><style>` +
    `body{font:16px/1.4 system-ui,sans-serif;margin:16px;background:Canvas;color:CanvasText}` +
    `.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(240px,1fr));gap:12px}` +
    `figure{margin:0;border:1px solid GrayText;border-radius:8px;padding:8px}` +
    `figure.bad{border-width:3px}img{width:100%;height:auto;display:block;margin-top:6px}` +
    `h1{font-size:1.4rem}h2{margin-top:2rem}small{font-weight:normal}` +
    `</style></head><body><h1>Tier walkthrough · ${esc(results.startedAt)}</h1>` +
    `<p>Staging: ${esc(results.base)}. Each tier walks from nothing to the SharedReport and back.</p>` +
    parts.join('') +
    `</body></html>`
  );
}

/** The run summary for the Actions page: one row per tier, then the failed steps. */
export function summaryMarkdown(results) {
  const cell = (v) => String(v).replace(/\\/g, '\\\\').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
  const lines = [
    '## Tier walkthrough',
    '',
    '| Tier | Result | Steps | Open on staging |',
    '| --- | --- | --- | --- |',
  ];
  for (const t of results.tiers) {
    const pass = t.steps.filter((s) => s.ok).length;
    const links = Object.entries(t.links)
      .filter(([, href]) => String(href).startsWith('https://'))
      .map(([name, href]) => `[${cell(name)}](${href})`)
      .join(' · ');
    lines.push(
      `| ${cell(t.label)} | ${tierPassed(t) ? 'PASS' : 'FAIL'} | ${pass}/${t.steps.length} | ${links} |`
    );
  }
  const failed = results.tiers.flatMap((t) =>
    t.steps
      .filter((s) => !s.ok)
      .map((s) => `- ${t.label}: ${s.name}${s.note ? ` (${s.note})` : ''}`)
  );
  if (failed.length) lines.push('', '### Failed steps', '', ...failed);
  lines.push('', 'Screenshots: the `tier-walkthrough` artifact, open `index.html`.');
  return `${lines.join('\n')}\n`;
}
