/**
 * Pure render for the public schedule and standings page of a competition
 * (GET /competitions/:id, OSE-527; phase 1 of the leagues design).
 *
 * No env, no DB: the handler reads the rows and hands them here.
 *
 * Mobile first (owner, 2026-11-26): the first screen carries what a player
 * opens the page for. Top to bottom:
 *   1. the competition's name as the one <h1>, and its kind and dates;
 *   2. "Next up": the next night's matches, each with its time, court and the
 *      two teams, so a team can see when and where it plays before it leaves home;
 *   3. the standings table;
 *   4. every round: its night, its matches and their scores, and who sits out;
 *   5. how the table is ordered.
 *
 * What it never says: anything about a person. A team is its public label; a
 * score is a game's score, not a count of people (design section 5.1), so it
 * shows as it is. No count of players, scans or visitors appears.
 *
 * Every stored value goes through the one escaper. Colours come from /ui.css
 * only; the page's own CSS is layout and stays inside the inline budget.
 */

import { escapeHtml as esc } from './html-escape';
import { deeperDive } from './deeper-dive';
import { injectLegalFooter } from './legal-footer';
import { eventPagePath } from './canonical';
import {
  type CompetitionFormat,
  type Rules,
  type Ruleset,
  type StandingsRow,
  type TiebreakKey,
} from './competitions';
import { fmt, fmtCount, msg, type MessageKey } from './i18n/catalog';
import { DEFAULT_LANG, DIRECTION, INTL_LOCALE, type Lang } from './i18n/languages';
import { LANGUAGE_MENU_CSS, renderLanguageMenu } from './i18n/language-menu';
import { withLangPrefix } from './i18n/path-prefix';

export interface PageNight {
  event_id: string;
  /** YYYY-MM-DD in the event's own zone, or '' when the night has no date. */
  day: string;
  /** Link to the night's event page, when that page is public. */
  href: string | null;
}

export interface PageFixture {
  round: number;
  a: string;
  b: string;
  slot_label: string | null;
  slot_time: string | null;
  status: 'scheduled' | 'played' | 'postponed';
  score_a: number | null;
  score_b: number | null;
  night: PageNight | null;
}

export interface CompetitionPageInput {
  name: string;
  format: CompetitionFormat;
  status: 'active' | 'finished';
  starts_on: string | null;
  ends_on: string | null;
  ruleset: Ruleset;
  standings: StandingsRow[];
  fixtures: PageFixture[];
  /** Round → the team that sits out, when the count is odd. */
  byes: Map<number, string>;
  /** Today, YYYY-MM-DD, so "Next up" skips a night already past. */
  today: string;
  /** The tab asked for in `?tab=`; anything else falls back to the default. */
  tab?: string | null;
  /** The round asked for in `?round=` on the Rounds tab. */
  round?: string | null;
  /** The page of the table asked for in `?page=` on the Table tab. */
  page?: string | null;
  /** The page's language (OSE-2257): from the path, never stored. */
  lang?: Lang;
  /** The competition's id, for the language menu's links to this page. */
  id?: string;
}

/** Teams on one screen of the table; "More" shows the next ones (owner, 2026-11-27). */
export const TABLE_PAGE = 6;

/**
 * Tabs, not one long page (owner, 2026-11-27: reduce scrolling). Each tab is a
 * plain link to `?tab=`, and the server renders only that panel, so the page
 * needs no script and works the same on any phone.
 */
export const COMPETITION_TABS = [
  ['next', 'league.next'],
  ['table', 'league.table'],
  ['rounds', 'league.rounds'],
] as const satisfies readonly (readonly [string, MessageKey])[];
export type CompetitionTab = (typeof COMPETITION_TABS)[number][0];

/** The tab to show: the one asked for, else Next up while a match is left, else the table. */
export function pickTab(input: CompetitionPageInput): CompetitionTab {
  const asked = COMPETITION_TABS.find(([k]) => k === input.tab)?.[0];
  if (asked && (asked !== 'next' || nextRound(input.fixtures, input.today) !== null)) return asked;
  return nextRound(input.fixtures, input.today) !== null ? 'next' : 'table';
}

function renderTabs(current: CompetitionTab, hasNext: boolean, lang: Lang): string {
  return `<nav class="cp-tabs" aria-label="${msg(lang, 'league.sections')}" data-testid="competition-tabs">${COMPETITION_TABS.filter(
    ([k]) => k !== 'next' || hasNext
  )
    .map(([k, key]) => [k, msg(lang, key)] as const)
    .map(([k, label]) =>
      k === current
        ? `<a class="btn btn-primary" aria-current="page" href="?tab=${k}" data-tab="${k}">${label}</a>`
        : `<a class="btn btn-secondary" href="?tab=${k}" data-tab="${k}">${label}</a>`
    )
    .join('')}</nav>`;
}

/** Layout only, no colour. Under the 400-character inline budget. */
export const COMPETITION_PAGE_CSS =
  'main{max-width:640px;margin:0 auto;padding:.5rem 16px;overflow-wrap:anywhere}' +
  '.cp-gap{margin-top:1rem}.cp-tabs{display:flex;gap:.4rem}.cp-tabs .btn{flex:1;margin:0}' +
  '.cp-list{list-style:none;padding:0}.cp-list li{padding:.45rem 0}' +
  '.cp-s{display:flex;justify-content:space-between}summary{padding:.7rem 0}' +
  'table{width:100%}th,td{padding:.4rem;text-align:right}th:nth-child(2){text-align:left}';

/**
 * Phones skim (owner, 2026-11-27): short dates and times, cards and rows,
 * and every paragraph of explanation behind a tap.
 */
export function shortDay(day: string, lang: Lang = DEFAULT_LANG): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return '';
  return new Date(`${day}T12:00:00Z`).toLocaleDateString(INTL_LOCALE[lang], {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });
}

/**
 * "19:00" → "7 PM", "19:30" → "7:30 PM" in English; the language's own clock
 * elsewhere ("19:00" in German, "下午7:00" in Chinese). Anything else is shown
 * as it is. English is written by hand: ICU puts a narrow no-break space before
 * "PM", and the page has always used a plain one.
 */
export function shortTime(t: string | null, lang: Lang = DEFAULT_LANG): string {
  const m = t ? /^(\d{2}):(\d{2})$/.exec(t) : null;
  if (!m) return t ?? '';
  const h = Number(m[1]);
  if (h > 23 || Number(m[2]) > 59) return t ?? '';
  if (lang !== DEFAULT_LANG) {
    return new Date(Date.UTC(2000, 0, 1, h, Number(m[2]))).toLocaleTimeString(INTL_LOCALE[lang], {
      hour: 'numeric',
      minute: '2-digit',
      timeZone: 'UTC',
    });
  }
  return `${h % 12 || 12}${m[2] === '00' ? '' : `:${m[2]}`} ${h < 12 ? 'AM' : 'PM'}`;
}

export function dateRange(
  starts: string | null,
  ends: string | null,
  lang: Lang = DEFAULT_LANG
): string {
  const s = starts ? shortDay(starts, lang) : '';
  const e = ends ? shortDay(ends, lang) : '';
  if (s && e) return `${s} – ${e}`;
  return s
    ? fmt(lang, 'league.from', { date: s })
    : e
      ? fmt(lang, 'league.until', { date: e })
      : '';
}

const FORMAT_KEYS: Readonly<Record<CompetitionFormat, MessageKey>> = {
  league: 'league.format.league',
  seasonal: 'league.format.seasonal',
  temporal: 'league.format.temporal',
  one_off: 'league.format.one_off',
};

const TIEBREAK_KEYS: Readonly<Record<TiebreakKey, MessageKey>> = {
  wins: 'league.tb.wins',
  diff: 'league.tb.diff',
  scored: 'league.tb.scored',
  conceded: 'league.tb.conceded',
};

/**
 * The rules in the reader's language. The same sentences as `describeRules`
 * (lib/competitions.ts), built from the catalog; in English the two are word
 * for word the same, and a test holds them so.
 */
export function describeRulesIn(lang: Lang, r: Rules): string {
  const out = [
    fmtCount(lang, r.win, { one: 'league.rule.win.one', other: 'league.rule.win.other' }),
  ];
  if (r.draw !== null) out.push(fmt(lang, 'league.rule.draw', { n: r.draw }));
  if (r.loss > 0) out.push(fmt(lang, 'league.rule.loss', { n: r.loss }));
  if (r.target !== null && r.time_limit_minutes !== null)
    out.push(
      fmt(lang, 'league.rule.targetTime', { target: r.target, minutes: r.time_limit_minutes })
    );
  else if (r.target !== null) out.push(fmt(lang, 'league.rule.target', { target: r.target }));
  else if (r.time_limit_minutes !== null)
    out.push(fmt(lang, 'league.rule.time', { minutes: r.time_limit_minutes }));
  if (r.baci) out.push(msg(lang, 'league.rule.baci'));
  out.push(
    r.tiebreak.length
      ? fmt(lang, 'league.rule.tiebreak', {
          list: r.tiebreak
            .map((k) => msg(lang, TIEBREAK_KEYS[k]))
            .join(msg(lang, 'league.rule.then')),
        })
      : msg(lang, 'league.rule.share')
  );
  return out.join(' ');
}

/** The round whose matches a team needs next: the first with a match still to play. */
export function nextRound(fixtures: PageFixture[], today: string): number | null {
  const open = fixtures.filter(
    (f) => f.status === 'scheduled' && (!f.night?.day || f.night.day >= today)
  );
  if (!open.length) return null;
  return Math.min(...open.map((f) => f.round));
}

function where(f: PageFixture, lang: Lang): string {
  return [f.slot_label, shortTime(f.slot_time, lang)]
    .filter(Boolean)
    .map((v) => esc(v as string))
    .join(' · ');
}

/** One match: a played one reads like a scoreboard, the winner in bold. */
function renderMatch(f: PageFixture, lang: Lang): string {
  const a = esc(f.a);
  const b = esc(f.b);
  if (f.status === 'played' && f.score_a !== null && f.score_b !== null) {
    const line = (t: string, s: number, won: boolean) =>
      `<span class="cp-s">${won ? `<strong>${t}</strong><strong>${s}</strong>` : `<span>${t}</span><span>${s}</span>`}</span>`;
    return `<li data-testid="competition-match" data-status="played" data-score="${f.score_a}-${f.score_b}">${line(a, f.score_a, f.score_a > f.score_b)}${line(b, f.score_b, f.score_b > f.score_a)}</li>`;
  }
  const note = f.status === 'postponed' ? msg(lang, 'league.postponed') : where(f, lang);
  return `<li data-testid="competition-match" data-status="${f.status}">${
    note ? `<span class="detail-card-sub">${note}</span><br>` : ''
  }<strong>${a}</strong> ${msg(lang, 'league.vs')} <strong>${b}</strong></li>`;
}

function nightDay(night: PageNight | null, lang: Lang): string {
  return night && night.day ? esc(shortDay(night.day, lang)) : msg(lang, 'league.nightTbd');
}

function sitsOut(lang: Lang, team: string): string {
  return fmt(lang, 'league.sitsOut', { team: esc(team) });
}

/** A night's link keeps the page's language when the event page has one. */
function nightLink(night: PageNight, lang: Lang): string {
  return `<a href="${esc(withLangPrefix(lang, night.href as string))}">${nightDay(night, lang)}</a>`;
}

function renderNext(input: CompetitionPageInput, lang: Lang): string {
  const round = nextRound(input.fixtures, input.today);
  if (round === null) return '';
  const matches = input.fixtures.filter((f) => f.round === round && f.status === 'scheduled');
  const night = matches.find((f) => f.night)?.night ?? null;
  const bye = input.byes.get(round);
  const day = night?.href ? nightLink(night, lang) : nightDay(night, lang);
  return `<section class="card cp-gap" aria-labelledby="cp-next" data-testid="competition-next">
        <h2 class="section-title" id="cp-next">${msg(lang, 'league.next')} · <span data-testid="competition-next-night">${day}</span></h2>
        <ul class="cp-list">${matches.map((f) => renderMatch(f, lang)).join('')}</ul>${
          bye
            ? `<p class="detail-card-sub" data-testid="competition-next-bye">${sitsOut(lang, bye)}</p>`
            : ''
        }
      </section>`;
}

function renderStandings(input: CompetitionPageInput, lang: Lang): string {
  if (!input.standings.length) return '';
  const draws = input.ruleset.draw !== null;
  const abbr = (title: MessageKey, short: MessageKey | null) =>
    `<th scope="col"><abbr title="${msg(lang, title)}">${short ? msg(lang, short) : '+/-'}</abbr></th>`;
  const head = `<tr><th scope="col">#</th><th scope="col">${msg(lang, 'league.team')}</th>${abbr('league.won', 'league.wonShort')}${
    draws ? abbr('league.tied', 'league.tiedShort') : ''
  }${abbr('league.lost', 'league.lostShort')}${abbr('league.diff', null)}${abbr('league.points', 'league.pointsShort')}</tr>`;
  const pages = Math.max(1, Math.ceil(input.standings.length / TABLE_PAGE));
  const asked = Number(input.page);
  const page = Number.isInteger(asked) && asked >= 1 && asked <= pages ? asked : 1;
  const more =
    pages > 1
      ? `<nav class="cp-tabs cp-gap" aria-label="${msg(lang, 'league.tablePages')}">${
          page > 1
            ? `<a class="btn btn-secondary" href="?tab=table&amp;page=${page - 1}">${msg(lang, 'league.back')}</a>`
            : ''
        }${
          page < pages
            ? `<a class="btn btn-outline" href="?tab=table&amp;page=${page + 1}" data-testid="competition-more">${msg(lang, 'league.more')}</a>`
            : ''
        }</nav>`
      : '';
  const rows = input.standings
    .slice((page - 1) * TABLE_PAGE, page * TABLE_PAGE)
    .map(
      (r) =>
        `<tr data-testid="competition-standing"><td>${r.rank}</td><th scope="row">${esc(r.label)}</th><td>${r.won}</td>${
          draws ? `<td>${r.drawn}</td>` : ''
        }<td>${r.lost}</td><td><bdi dir="ltr">${r.diff > 0 ? `+${r.diff}` : r.diff}</bdi></td><td><strong>${r.points}</strong></td></tr>`
    )
    .join('');
  return `<section class="card cp-gap" aria-labelledby="cp-table" data-testid="competition-standings">
        <h2 class="section-title" id="cp-table">${msg(lang, 'league.standings')}</h2>
        <table><thead>${head}</thead><tbody>${rows}</tbody></table>${more}
        ${deeperDive(msg(lang, 'league.howOrdered'), lang === DEFAULT_LANG ? input.ruleset.says : describeRulesIn(lang, input.ruleset), 'competition-rule', msg(lang, 'deeperDive.label'))}
      </section>`;
}

/**
 * One round at a time, with arrows to the round before and after, so the tab
 * fits on one phone screen however long the season is (owner, 2026-11-27: no
 * scrolling). It opens on the next round, else the last one.
 */
function renderRounds(input: CompetitionPageInput, lang: Lang): string {
  const rounds = [...new Set(input.fixtures.map((f) => f.round))].sort((a, b) => a - b);
  if (!rounds.length) return '';
  const fallback = nextRound(input.fixtures, input.today) ?? rounds[rounds.length - 1];
  const round = rounds.includes(Number(input.round)) ? Number(input.round) : fallback;
  const i = rounds.indexOf(round);
  const matches = input.fixtures.filter((f) => f.round === round);
  const night = matches.find((f) => f.night)?.night ?? null;
  const bye = input.byes.get(round);
  const round_ = (n: number) => fmt(lang, 'league.round', { n });
  const arrow = (to: number | undefined, sign: string) =>
    to === undefined
      ? `<span class="btn btn-secondary" aria-hidden="true">&nbsp;</span>`
      : `<a class="btn btn-secondary" href="?tab=rounds&amp;round=${to}" aria-label="${round_(to)}">${sign}</a>`;
  return `<section class="card cp-gap" aria-labelledby="cp-rounds" data-testid="competition-rounds">
        <nav class="cp-tabs" aria-label="${msg(lang, 'league.rounds')}">${arrow(rounds[i - 1], `‹ ${round_(rounds[i - 1])}`)}${arrow(rounds[i + 1], `${round_(rounds[i + 1])} ›`)}</nav>
        <div data-testid="competition-round" data-round="${round}">
          <h2 class="section-title cp-gap" id="cp-rounds">${round_(round)} · ${night?.href ? nightLink(night, lang) : nightDay(night, lang)}</h2>
          <ul class="cp-list">${matches.map((f) => renderMatch(f, lang)).join('')}</ul>${
            bye ? `<p class="detail-card-sub">${sitsOut(lang, bye)}</p>` : ''
          }
        </div>
      </section>`;
}

export function renderCompetitionPage(input: CompetitionPageInput): string {
  const lang = input.lang ?? DEFAULT_LANG;
  const name = esc(input.name);
  const kind = msg(lang, FORMAT_KEYS[input.format]);
  const range = dateRange(input.starts_on, input.ends_on, lang);
  const sub = [kind, range, input.status === 'finished' ? msg(lang, 'league.final') : '']
    .filter(Boolean)
    .map((s) => esc(s))
    .join(' · ');
  const tab = pickTab(input);
  const empty =
    !input.fixtures.length && !input.standings.length
      ? `<p class="detail-card-sub cp-gap" data-testid="competition-empty">${msg(lang, 'league.empty')}</p>`
      : '';
  const page = `<!DOCTYPE html>
<html lang="${lang}" dir="${DIRECTION[lang]}" data-surface="ose-competition">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <meta name="robots" content="noindex" />
    <title>${fmt(lang, 'league.title', { name })}</title>
    <link rel="stylesheet" href="/ui.css" />
    <style>${COMPETITION_PAGE_CSS}${input.id ? LANGUAGE_MENU_CSS : ''}</style>
  </head>
  <body>
    <header class="header">
      ${input.id ? renderLanguageMenu({ lang, path: competitionPagePath(input.id) }) : ''}
      <a class="btn btn-link" href="${withLangPrefix(lang, '/')}" data-testid="competition-home">OurSharedEvents</a>
      <a class="btn btn-link" href="${withLangPrefix(lang, '/events')}" data-testid="competition-events">${msg(lang, 'league.whatsOn')}</a>
    </header>
    <main id="main-content" data-testid="competition-page">
      <h1 data-testid="competition-name">${name}</h1>
      <p class="detail-card-sub" data-testid="competition-when">${sub}</p>
      ${empty || renderTabs(tab, nextRound(input.fixtures, input.today) !== null, lang)}
      ${empty || (tab === 'next' ? renderNext(input, lang) : tab === 'table' ? renderStandings(input, lang) : renderRounds(input, lang))}
    </main>
    <!--OCR_LEGAL_FOOTER-->
  </body>
</html>`;
  return injectLegalFooter(page, 'public', undefined, lang);
}

/** The page a night's own event page could link to. */
export function competitionPagePath(id: string): string {
  return `/competitions/${encodeURIComponent(id)}`;
}

export { eventPagePath };
