/**
 * A league's public page in every language (OSE-2257, the Harbor Cabins bocce
 * weekend; owner 2026-11-28: every string in every listed language, CI blocks
 * a gap).
 *
 * Rules held here:
 *   1. the page says its language and direction (`lang`, `dir="rtl"` for
 *      Arabic, Urdu and Persian), and every word of ours comes from the catalog;
 *   2. every league string is in every language, with the same slots as the
 *      English one, and none is left as the English text (a few one- and
 *      two-letter table headings excepted);
 *   3. the rules under the table read in the page's language, and in English
 *      they are word for word what `describeRules` writes for the API, for
 *      every preset and every change an organizer can make;
 *   4. links keep the language: a night's event page, the home page and the
 *      event list are under the same prefix, and the language menu offers this
 *      same league in every language;
 *   5. privacy does not change with the language: what an organizer typed is
 *      escaped in every language, and the page has no count of people.
 *
 * @born-red OSE-2257 | method: one fault at a time, each restored before the
 * next:
 *   1. `lang` dropped from renderCompetitionPage (always English): rule 1 red;
 *   2. the Spanish 'league.standings' set to 'Standings': rule 2 red;
 *   3. `describeRulesIn` joining with ' and ' instead of the catalog's word:
 *      rule 3 red;
 *   4. `nightLink` writing the bare href: rule 4 red;
 *   5. `sitsOut` not escaping the team label: rule 5 red.
 * date: 2026-11-29
 */
import { describe, it, expect } from 'vitest';
import { JSDOM } from 'jsdom';
import {
  describeRulesIn,
  renderCompetitionPage,
  shortTime,
  type CompetitionPageInput,
} from '../src/lib/competition-page-render';
import { RULESETS, RULESET_KEYS, rulesetOf, describeRules } from '../src/lib/competitions';
import { CATALOG, msg, type MessageKey } from '../src/lib/i18n/catalog';
import { DIRECTION, LANGUAGES, DEFAULT_LANG, type Lang } from '../src/lib/i18n/languages';

const ID = `cmp_${'a'.repeat(32)}`;

function input(over: Partial<CompetitionPageInput> = {}): CompetitionPageInput {
  const night = { event_id: 'evt_1', day: '2027-06-18', href: '/events/evt_1/bocce-night' };
  return {
    name: 'ZZLEAGUE',
    format: 'one_off',
    status: 'active',
    starts_on: '2027-06-17',
    ends_on: '2027-06-20',
    ruleset: rulesetOf('usbf_open', JSON.stringify({ baci: true })),
    standings: [
      {
        entry_id: 'e1',
        label: 'ZZTEAMA',
        rank: 1,
        played: 1,
        won: 1,
        drawn: 0,
        lost: 0,
        scored: 12,
        conceded: 8,
        diff: 4,
        points: 1,
      },
      {
        entry_id: 'e2',
        label: 'ZZTEAMB',
        rank: 2,
        played: 1,
        won: 0,
        drawn: 0,
        lost: 1,
        scored: 8,
        conceded: 12,
        diff: -4,
        points: 0,
      },
      {
        entry_id: 'e3',
        label: '<b>ZZTEAMC</b>',
        rank: 3,
        played: 0,
        won: 0,
        drawn: 0,
        lost: 0,
        scored: 0,
        conceded: 0,
        diff: 0,
        points: 0,
      },
    ] as CompetitionPageInput['standings'],
    fixtures: [
      {
        round: 1,
        a: 'ZZTEAMA',
        b: 'ZZTEAMB',
        slot_label: 'ZZCOURT',
        slot_time: '19:00',
        status: 'played',
        score_a: 12,
        score_b: 8,
        night,
      },
      {
        round: 2,
        a: 'ZZTEAMA',
        b: '<b>ZZTEAMC</b>',
        slot_label: 'ZZCOURT',
        slot_time: '19:30',
        status: 'scheduled',
        score_a: null,
        score_b: null,
        night,
      },
      {
        round: 3,
        a: 'ZZTEAMB',
        b: '<b>ZZTEAMC</b>',
        slot_label: 'ZZCOURT',
        slot_time: '20:00',
        status: 'postponed',
        score_a: null,
        score_b: null,
        night,
      },
    ],
    byes: new Map([
      [1, '<b>ZZTEAMC</b>'],
      [2, 'ZZTEAMB'],
    ]),
    today: '2027-06-01',
    lang: DEFAULT_LANG,
    id: ID,
    ...over,
  };
}

const TABS = [
  { tab: 'next' },
  { tab: 'table' },
  { tab: 'rounds', round: '1' },
  { tab: 'rounds', round: '2' },
  { tab: 'rounds', round: '3' },
] as const;

/** Every text a reader sees or hears: text nodes and the readable attributes. */
function pieces(html: string): string[] {
  const doc = new JSDOM(html).window.document;
  for (const el of doc.querySelectorAll('script, style')) el.remove();
  // The language menu names each language in that language, on purpose.
  doc.querySelector('[data-testid="language-menu"]')?.remove();
  const out = [doc.title];
  const walker = doc.createTreeWalker(doc.body, 4);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) out.push(n.textContent ?? '');
  for (const el of doc.body.querySelectorAll('[aria-label],[title]')) {
    for (const a of ['aria-label', 'title']) if (el.getAttribute(a)) out.push(el.getAttribute(a)!);
  }
  return out
    .map((t) =>
      t
        .replace(/\bZZ\w*/g, ' ')
        .replace(/OurSharedEvents/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
    )
    .filter((t) => /\p{L}{3,}/u.test(t));
}

const LEAGUE_KEYS = (Object.keys(CATALOG.en) as MessageKey[]).filter(
  (k) => k.startsWith('league.') || k === 'deeperDive.label'
);

describe('1. the page says its language and direction', () => {
  for (const lang of LANGUAGES) {
    it(lang, () => {
      const doc = new JSDOM(renderCompetitionPage(input({ lang }))).window.document;
      expect(doc.documentElement.lang).toBe(lang);
      expect(doc.documentElement.dir).toBe(DIRECTION[lang]);
      expect(doc.title).toBe(msg(lang, 'league.title').replace('{name}', 'ZZLEAGUE'));
    });
  }
  it('Arabic, Urdu and Persian read right to left', () => {
    for (const lang of ['ar', 'ur', 'fa'] as Lang[]) {
      const html = renderCompetitionPage(input({ lang, tab: 'table' }));
      expect(html).toContain('dir="rtl"');
      // A score gap keeps its sign on the left in a right-to-left table.
      expect(html).toContain('<bdi dir="ltr">-4</bdi>');
      expect(html).toContain('<bdi dir="ltr">+4</bdi>');
    }
  });
});

describe('2. every league string, in every language', () => {
  it('has fifty keys, the same in every catalog', () => {
    expect(LEAGUE_KEYS.length).toBe(50);
    for (const lang of LANGUAGES) {
      for (const key of LEAGUE_KEYS) expect(CATALOG[lang][key], `${lang} ${key}`).toBeTruthy();
    }
  });

  it('keeps every {slot} of the English text', () => {
    const slots = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
    for (const lang of LANGUAGES) {
      for (const key of LEAGUE_KEYS) {
        expect(slots(msg(lang, key)), `${lang} ${key}`).toEqual(slots(msg('en', key)));
      }
    }
  });

  for (const lang of LANGUAGES.filter((l) => l !== DEFAULT_LANG)) {
    it(`${lang}: no English of ours left on any tab`, () => {
      for (const t of TABS) {
        const en = new Set(pieces(renderCompetitionPage(input({ ...t, lang: DEFAULT_LANG }))));
        const left = pieces(renderCompetitionPage(input({ ...t, lang }))).filter((p) => en.has(p));
        expect(left, `${lang} ${t.tab}`).toEqual([]);
      }
    });
  }
});

describe('3. the rules read in the page language, and English matches the API', () => {
  const variants = [
    ...RULESET_KEYS.map((k) => RULESETS[k]),
    rulesetOf('win_loss', JSON.stringify({ tiebreak: [] })),
    rulesetOf('win_loss', JSON.stringify({ time_limit_minutes: 90 })),
    rulesetOf(
      'three_one_zero',
      JSON.stringify({ loss: 1, baci: true, tiebreak: ['conceded', 'wins'] })
    ),
    rulesetOf('win_loss', JSON.stringify({ win: 0 })),
  ];

  it('English is word for word describeRules, for every preset and change', () => {
    for (const r of variants) expect(describeRulesIn('en', r)).toBe(describeRules(r));
  });

  it('Spanish uses the catalog, with its own plural', () => {
    expect(describeRulesIn('es', RULESETS.win_loss)).toBe(
      'Una victoria vale 1 punto. Si hay empate a puntos: más victorias, luego la mayor diferencia de tantos, luego más tantos a favor.'
    );
    expect(describeRulesIn('es', RULESETS.three_one_zero)).toContain('vale 3 puntos.');
  });

  it('the table tab shows the rules in the page language', () => {
    const html = renderCompetitionPage(input({ tab: 'table', lang: 'es' }));
    expect(html).toContain('Se juega a 12.');
    expect(html).toContain('Más a fondo ›');
    expect(html).not.toContain('Deeper Dive');
  });
});

describe('4. links keep the language', () => {
  it('a night, home and the event list stay under /es/', () => {
    const html = renderCompetitionPage(input({ tab: 'rounds', round: '2', lang: 'es' }));
    expect(html).toContain('href="/es/events/evt_1/bocce-night"');
    expect(html).toContain('href="/es/" data-testid="competition-home"');
    expect(html).toContain('href="/es/events" data-testid="competition-events"');
  });

  it('English links stay bare', () => {
    const html = renderCompetitionPage(input({ tab: 'rounds', round: '2' }));
    expect(html).toContain('href="/events/evt_1/bocce-night"');
    expect(html).not.toContain('/en/');
  });

  it('the language menu offers this league in every language', () => {
    const html = renderCompetitionPage(input({ lang: 'es' }));
    // The current language is marked, not linked; English is the bare address.
    for (const lang of LANGUAGES.filter((l) => l !== DEFAULT_LANG && l !== 'es')) {
      expect(html, lang).toContain(`href="/${lang}/competitions/${ID}"`);
    }
    expect(html).toContain(`href="/competitions/${ID}"`);
    expect(html).toContain('data-testid="site-menu-language-es"');
  });

  it('times use the language’s own clock; English keeps "7 PM"', () => {
    expect(shortTime('19:00')).toBe('7 PM');
    expect(shortTime('19:30')).toBe('7:30 PM');
    expect(shortTime('19:00', 'de')).toBe('19:00');
    expect(shortTime('19:30', 'es')).toMatch(/7:30/);
    expect(shortTime('25:00', 'de')).toBe('25:00');
    expect(shortTime('Court 1', 'de')).toBe('Court 1');
  });
});

describe('the prefix takes a well-formed id only (security review, PR 1639)', () => {
  it('matches cmp_ and 32 hex, nothing else', async () => {
    const { matchLanguagePage } = await import('../src/lib/i18n/path-prefix');
    expect(matchLanguagePage(`/competitions/${ID}`)).toEqual({ kind: 'competition', id: ID });
    for (const p of [
      `/competitions/a'"<`,
      '/competitions/nope',
      `/competitions/${ID}/x`,
      `/competitions/${ID.toUpperCase()}`,
      `/competitions/cmp_${'a'.repeat(31)}`,
    ]) {
      expect(matchLanguagePage(p), p).toBeNull();
    }
  });
});

describe('5. privacy does not change with the language', () => {
  for (const lang of LANGUAGES) {
    it(`${lang}: a team label in markup shape is escaped on every tab`, () => {
      for (const t of TABS) {
        const html = renderCompetitionPage(input({ ...t, lang }));
        expect(html).not.toContain('<b>ZZTEAMC</b>');
      }
    });
  }

  it('the page holds no count of people in any language', () => {
    for (const lang of LANGUAGES) {
      for (const t of TABS) {
        const html = renderCompetitionPage(input({ ...t, lang }));
        for (const key of [
          'stats.checkedIn',
          'stats.registered',
          'stats.walkedIn',
        ] as MessageKey[]) {
          expect(html).not.toContain(msg(lang, key));
        }
      }
    }
  });
});
