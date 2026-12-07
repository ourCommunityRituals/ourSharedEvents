/**
 * demo-hosts.ts — one demo page per kind of host and place, on the demo site.
 *
 * Owner ask, 2026-12-02: a URL for each host type, so a person can see what a
 * backyard, a park, a bar, a fair or a boosters group looks like on the
 * platform. The three tiers (local, anchor, enterprise) already have /demo/free,
 * /demo/mid and /demo/premium; this adds the places and the hosts between.
 *
 * Governance honored here, by construction:
 *   • Stand-in names and made-up figures only, under the demo banner. No real
 *     place, group, person or partner appears (owner, 2026-11-23).
 *   • Traffic, never people: every figure is scans of a code, published through
 *     `publishCount` (under 5 withheld and read in words, else rounded down to
 *     a multiple of 5).
 *   • A private place stays off the map by the host's choice (stated on its page).
 *   • OSE is adults and objects only; "boosters" means the adult volunteers.
 *   • A sponsor shows only when the sponsor and the organizer have both said yes.
 *   • No privacy or compliance claim beyond the product's own rules.
 */

import { esc, escUrl } from '@ocr/ui';
import { publishCount } from '../lib/count-floor.js';
import { fewerThan } from '../lib/withheld-words.js';
import { demoHtml } from './demo.js';

export type HostKind = 'place' | 'host';

interface HostPage {
  slug: string;
  kind: HostKind;
  /** The page title, after "Demo — ". */
  title: string;
  /** The tab label. */
  tab: string;
  /** What it looks like. */
  looks: string;
  /** What the host gets. */
  gets: string;
  /** Where it shows: on the map, or off it by the host's choice. */
  mapNote: string;
  /** A stand-in event and made-up scans per code. */
  event: string;
  codes: Array<[string, number]>;
}

export const HOST_PAGES: readonly HostPage[] = [
  {
    slug: 'backyard',
    kind: 'place',
    title: 'A backyard night',
    tab: 'Backyard',
    looks: 'A private gathering shared by link or poster to the people invited.',
    gets: 'An event page, a poster with a code, and a count of scans afterwards.',
    mapNote: 'Off the map. The host chose to keep this place private, and it stays that way.',
    event: 'Backyard board-game night (stand-in)',
    codes: [
      ['Gate poster', 22],
      ['Invite link', 14],
    ],
  },
  {
    slug: 'park',
    kind: 'place',
    title: 'A park gathering',
    tab: 'Park',
    looks: 'A public gathering anyone nearby can find.',
    gets: 'A map listing for the area, a poster, and a count of scans.',
    mapNote:
      'On the map as an area, not a pin on a door. Any address the host writes into the event is shown as written.',
    event: 'Saturday park bocce (stand-in)',
    codes: [
      ['Park entrance poster', 61],
      ['Map listing', 38],
    ],
  },
  {
    slug: 'bar',
    kind: 'place',
    title: 'A bar night',
    tab: 'Bar',
    looks: 'A regular night run by the venue, with sponsors who have said yes.',
    gets: 'A poster per night, check-in, and counts for the venue and its sponsors.',
    mapNote: 'On the map, if the venue chooses.',
    event: 'Tuesday trivia (stand-in)',
    codes: [
      ['Door poster', 94],
      ['Table cards', 71],
      ['Sponsor link', 3],
    ],
  },
  {
    slug: 'community-centre',
    kind: 'place',
    title: 'A community centre',
    tab: 'Community centre',
    looks: 'Classes and nights through the week, run by the centre and its volunteers.',
    gets: 'One page per event, and a view over time of how many scans each got.',
    mapNote: 'On the map, if the centre chooses.',
    event: 'Evening craft class (stand-in)',
    codes: [
      ['Lobby poster', 47],
      ['Class page', 29],
    ],
  },
  {
    slug: 'worship',
    kind: 'place',
    title: 'A place of worship',
    tab: 'Place of worship',
    looks: 'A community gathering open to all adults, announced on its own board.',
    gets: 'The same event page, poster and scan counts as any other host.',
    mapNote: 'On the map or off it, by the host’s choice.',
    event: 'Community supper (stand-in)',
    codes: [
      ['Notice board poster', 52],
      ['Bulletin link', 31],
    ],
  },
  {
    slug: 'business',
    kind: 'place',
    title: 'A private business',
    tab: 'Private business',
    looks: 'A shop or studio running its own evening.',
    gets: 'A poster, an event page, and a sponsor view of scans.',
    mapNote: 'On the map, if the business chooses.',
    event: 'Studio open night (stand-in)',
    codes: [
      ['Window poster', 66],
      ['Counter card', 43],
    ],
  },
  {
    slug: 'partnership',
    kind: 'place',
    title: 'A public and private partnership',
    tab: 'Partnership',
    looks: 'A public body and a business hosting one event together.',
    gets: 'Shared event page. A partner shows only when both sides have said yes, and reads one floored total.',
    mapNote: 'On the map as the public body’s event.',
    event: 'Riverside evening (stand-in)',
    codes: [
      ['Public notice poster', 88],
      ['Partner link', 46],
    ],
  },
  {
    slug: 'fair',
    kind: 'place',
    title: 'A fair or market',
    tab: 'Fair or market',
    looks: 'Many stalls on one day, each with its own code.',
    gets: 'One fair page and a stall page for each stall. Per-stall counts (shown here) are a paid-report example: a host without a paid report sees the stalls and the fair\u2019s total.',
    mapNote: 'On the map as one event.',
    event: 'Neighbourhood market day (stand-in)',
    codes: [
      ['Stall 1', 57],
      ['Stall 2', 34],
      ['Stall 3', 4],
    ],
  },
  {
    slug: 'boosters',
    kind: 'host',
    title: 'A boosters group',
    tab: 'Boosters',
    looks: 'The adult volunteers of a group, at every level from the parent group down.',
    gets: 'The same tools at each level. Hosting is for adults: that is a rule for hosts, not an age check, and a scan does not verify anyone\u2019s age.',
    mapNote: 'On the map or off it, by the host’s choice.',
    event: 'Season kickoff for volunteers (stand-in)',
    codes: [
      ['Kickoff poster', 41],
      ['Volunteer link', 26],
    ],
  },
  {
    slug: 'all-gender',
    kind: 'host',
    title: 'An all-gender event',
    tab: 'All-gender',
    looks: 'An event open to every adult, set up the same way as any other.',
    gets: 'The same event page, poster and counts. Nothing about setup asks anyone for a gender.',
    mapNote: 'On the map, if the host chooses.',
    event: 'Open night (stand-in)',
    codes: [
      ['Entrance poster', 39],
      ['Event page', 25],
    ],
  },
  {
    slug: 'social',
    kind: 'host',
    title: 'Social eventing',
    tab: 'Social eventing',
    looks: 'Anything people gather for: a meetup, a game night, a walk.',
    gets: 'The free tier: find and run local events, and see scan counts.',
    mapNote: 'On the map or off it, by the host’s choice.',
    event: 'Evening walk (stand-in)',
    codes: [
      ['Trailhead poster', 33],
      ['Share link', 17],
    ],
  },
] as const;

function countText(raw: number): string {
  const p = publishCount(raw);
  return p.count === null ? fewerThan() : p.count.toLocaleString('en-US');
}

function nav(active: string | null): string {
  const tabs = HOST_PAGES.map((h) => {
    const current = h.slug === active ? ' aria-current="page"' : '';
    return `<a class="demo-tab" href="${escUrl(`/demo/hosts/${h.slug}`)}"${current}>${esc(h.tab)}</a>`;
  }).join('');
  const tiers = `<a class="demo-tab" href="/demo/free">Local</a><a class="demo-tab" href="/demo/mid">Anchor</a><a class="demo-tab" href="/demo/premium">Enterprise</a>`;
  return `<nav class="demo-tabs" aria-label="Host types"><a class="demo-tab" href="/demo">← Front door</a><a class="demo-tab" href="/demo/hosts">All host types</a>${tabs}${tiers}</nav>`;
}

function indexBody(): string {
  const cards = HOST_PAGES.map(
    (h) => `<div class="demo-card">
      <h3>${esc(h.tab)}</h3>
      <p>${esc(h.looks)}</p>
      <a class="demo-tab" href="${escUrl(`/demo/hosts/${h.slug}`)}">See this host</a>
    </div>`
  ).join('');
  return `<section class="demo-hero">
    <h1>Demo — Who hosts, and where</h1>
    <p class="demo-lede">One page for each kind of place and host. Stand-in names and made-up figures only.</p>
  </section>
  ${nav(null)}
  <section class="demo-section" aria-labelledby="hosts-h">
    <h2 id="hosts-h">Places and hosts</h2>
    <div class="demo-grid">${cards}</div>
    <p class="demo-note">Local, anchor and enterprise are the three tiers: see <a href="/demo/free">Local</a>, <a href="/demo/mid">Anchor</a> and <a href="/demo/premium">Enterprise</a>.</p>
  </section>`;
}

function pageBody(h: HostPage): string {
  const rows = h.codes
    .map(([label, n]) => `<tr><th scope="row">${esc(label)}</th><td>${esc(countText(n))}</td></tr>`)
    .join('');
  return `<section class="demo-hero">
    <h1>Demo — ${esc(h.title)}</h1>
    <p class="demo-lede">${esc(h.looks)}</p>
  </section>
  ${nav(h.slug)}
  <section class="demo-section" aria-labelledby="gets-h">
    <h2 id="gets-h">What the host gets</h2>
    <p>${esc(h.gets)}</p>
    <p class="demo-note">${esc(h.mapNote)}</p>
  </section>
  <section class="demo-section" aria-labelledby="counts-h">
    <h2 id="counts-h">${esc(h.event)}</h2>
    <p class="demo-note">Made-up whole-event figures. Each code is counted on its own, and none of them counts people. In a real report each code\u2019s hourly count under 5 is withheld before the hours are added, so a real total can read lower.</p>
    <table class="ladder" id="host-codes" aria-labelledby="counts-h">
      <thead><tr><th scope="col">Code</th><th scope="col">Scans</th></tr></thead>
      <tbody>${rows}</tbody>
    </table>
    <p class="demo-note">A sponsor shows only when the sponsor and the organizer have both said yes. Hosting is for adults: a rule for hosts, not an age check.</p>
  </section>`;
}

/** GET /demo/hosts and /demo/hosts/:slug. */
export function handleHostsDemo(slug: string | null): Response {
  if (slug === null) return demoHtml(indexBody());
  const page = HOST_PAGES.find((h) => h.slug === slug);
  if (!page) {
    const body = `<section class="demo-hero">
      <h1>No such demo site</h1>
      <p class="demo-lede">Try one of the host types.</p>
    </section>${nav(null)}`;
    return demoHtml(body, 404);
  }
  return demoHtml(pageBody(page));
}
