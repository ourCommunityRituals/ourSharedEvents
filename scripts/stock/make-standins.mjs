// One-time (owner rule, 2026-11-30): staging holds made-up data only. Rewrites
// stock/seed/seed.json so no real venue, business, address, link or pinpoint
// remains. What the tests and totals read is kept exactly: offsetDays, local
// start, node, sector, event type, and the H3 cell each row sits in. A row's
// coordinates become the centre of its res 9 cell (inside the same res 7 cell,
// in the same node), so nothing points at one building.
//
//   node scripts/stock/make-standins.mjs
//
// The output is deterministic: running it again over its own output changes
// nothing, because it keys on the order of rows, not on the old text.
import { readFileSync, writeFileSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import * as h3 from 'h3-js';

import { nodeAt } from './validate-finds.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const SEED = join(ROOT, 'stock', 'seed', 'seed.json');

export const STANDIN_HOST = 'example.org';
export const STANDIN_STREET = 'Sample Street';
const PLANTS = [
  'Hollyhock',
  'Sagebrush',
  'Teasel',
  'Vervain',
  'Foxglove',
  'Marigold',
  'Yarrow',
  'Sorrel',
  'Tansy',
  'Lupine',
  'Bluestem',
  'Clover',
  'Aster',
  'Primrose',
  'Sumac',
  'Heather',
  'Fennel',
  'Mullein',
  'Chicory',
  'Goldenrod',
  'Coneflower',
  'Bergamot',
  'Columbine',
  'Sedum',
];
const KINDS = ['Hall', 'Library', 'Center', 'Room', 'Pavilion', 'Lodge'];
const TRADES = [
  'Bakery',
  'Hardware',
  'Books',
  'Cafe',
  'Florist',
  'Garage',
  'Tailor',
  'Grocer',
  'Studio',
  'Printing',
  'Pharmacy',
  'Hair',
  'Cycles',
  'Dental',
  'Realty',
  'Foods',
];
const TYPE_WORDS = {
  'etr-civ-meeting': 'Community meeting',
  'etr-art-music': 'Music evening',
  'etr-lit-bookclub': 'Book club',
  'etr-art-cultural': 'Cultural night',
  'etr-ent-film': 'Film night',
  'etr-ent-gamenight': 'Game night',
  'etr-soc-dinner': 'Community dinner',
  'etr-mkt-craft': 'Craft market',
  'etr-tab-boardgame': 'Board game night',
  'etr-art-gallery': 'Gallery night',
  'etr-rec-pickup': 'Pickup game',
  'etr-biz-workshop': 'Workshop',
};

const tail = (address) => {
  // keep "City, ST ZIP" (the last two parts); a unit or suite line goes with the street
  const parts = String(address)
    .split(',')
    .map((s) => s.trim());
  return parts.slice(-2).join(', ');
};
const round6 = (x) => Math.round(x * 1e6) / 1e6;
const NODES = JSON.parse(readFileSync(join(ROOT, 'stock', 'nodes.json'), 'utf8')).nodes;
const nodeOf = (lat, lng) => nodeAt(NODES, lat, lng) ?? 'area';
// The centre of the row's res 9 cell, or of a neighbouring res 9 cell, whichever
// keeps the same res 7 cell and the same node (a res 9 centre can sit just over
// a res 7 or node border). Never the original point.
const centre = (lat, lng) => {
  const home = h3.latLngToCell(lat, lng, 9);
  const cell7 = h3.latLngToCell(lat, lng, 7);
  const node = nodeOf(lat, lng);
  const tries = [home, ...h3.gridDisk(home, 2).filter((c) => c !== home)];
  // The point is written to 6 decimals, and a res 9 centre can sit on a res 7
  // border, so the rounded point and its four neighbours at 2e-5 degrees (about
  // 2 m) must all stay in the same res 7 cell and node.
  const ok = (la, ln) => h3.latLngToCell(la, ln, 7) === cell7 && nodeOf(la, ln) === node;
  for (const c of tries) {
    const la = round6(h3.cellToLatLng(c)[0]);
    const ln = round6(h3.cellToLatLng(c)[1]);
    const d = 2e-5;
    if (
      [
        [0, 0],
        [d, 0],
        [-d, 0],
        [0, d],
        [0, -d],
      ].every(([a, b]) => ok(la + a, ln + b))
    ) {
      return [la, ln];
    }
  }
  throw new Error(`no stand-in point keeps cell and node for ${lat},${lng}`);
};

export function standIns(seed) {
  const venueIndex = new Map();
  const venueName = (key) => {
    if (!venueIndex.has(key)) venueIndex.set(key, venueIndex.size);
    const i = venueIndex.get(key);
    return `${PLANTS[i % PLANTS.length]} ${KINDS[Math.floor(i / PLANTS.length) % KINDS.length]}`;
  };
  const venueStreet = new Map();
  const streetFor = (key) => {
    if (!venueStreet.has(key)) venueStreet.set(key, 100 + ((venueStreet.size * 37) % 880));
    return `${venueStreet.get(key)} ${STANDIN_STREET}`;
  };
  const events = seed.events.map((e, n) => {
    const key = `${e.venue}|${e.address}`;
    const [lat, lng] = centre(e.lat, e.lng);
    return {
      ...e,
      venue: venueName(key),
      address: `${streetFor(key)}, ${tail(e.address)}`,
      lat: round6(lat),
      lng: round6(lng),
      title: `${TYPE_WORDS[e.event_type_id] ?? 'Community event'} ${n + 1}`,
      summary: 'A made-up event for testing.',
      source_url: `https://${STANDIN_HOST}/stand-in/event/${n + 1}`,
    };
  });
  const businesses = seed.businesses.map((b, n) => {
    const [lat, lng] = centre(b.lat, b.lng);
    return {
      ...b,
      name: `${PLANTS[n % PLANTS.length]} ${TRADES[Math.floor(n / PLANTS.length) % TRADES.length]}`,
      address: `${100 + ((n * 53) % 880)} ${STANDIN_STREET}, ${tail(b.address)}`,
      lat: round6(lat),
      lng: round6(lng),
    };
  });
  return { ...seed, events, businesses };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const seed = JSON.parse(readFileSync(SEED, 'utf8'));
  writeFileSync(SEED, `${JSON.stringify(standIns(seed), null, 2)}\n`);
  console.log(`wrote ${seed.events.length} events and ${seed.businesses.length} businesses`);
}
