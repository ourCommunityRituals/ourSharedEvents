/**
 * Staging holds made-up data only (owner, 2026-11-30). The committed seed must
 * carry no real venue, business, street address, link or pinpoint. These checks
 * name the stand-in shape, not any real name, so a real row added back fails.
 */
const { readFileSync } = require('node:fs');
const path = require('node:path');
const h3 = require('h3-js');

const ROOT = path.join(__dirname, '../../..');
const SEED = JSON.parse(readFileSync(path.join(ROOT, 'stock/seed/seed.json'), 'utf8'));

let M;
beforeAll(async () => {
  M = await import('../../../scripts/stock/make-standins.mjs');
});

const STREET = /^\d{3} Sample Street, [^,]+, [A-Z]{2} \d{5}$/;
const isCentre = (r) => {
  const [la, ln] = h3.cellToLatLng(h3.latLngToCell(r.lat, r.lng, 9));
  return Math.abs(la - r.lat) < 2e-6 && Math.abs(ln - r.lng) < 2e-6;
};

describe('the committed seed is made-up data only', () => {
  test('every event has a stand-in address, link and title, and every business a stand-in address', () => {
    for (const e of SEED.events) {
      expect(e.address).toMatch(STREET);
      expect(new URL(e.source_url).hostname).toBe(M.STANDIN_HOST);
      expect(e.title).toMatch(/ \d+$/);
      expect(e.summary).toBe('A made-up event for testing.');
    }
    for (const b of SEED.businesses) expect(b.address).toMatch(STREET);
  });

  test('no row points at one building: each sits at a res 9 cell centre', () => {
    for (const r of [...SEED.events, ...SEED.businesses]) expect(isCentre(r)).toBe(true);
  });

  test('the stand-in names are the generated ones, one per venue and per business', () => {
    const out = M.standIns(SEED);
    expect(out.events.map((e) => e.venue)).toEqual(SEED.events.map((e) => e.venue));
    expect(out.businesses.map((b) => b.name)).toEqual(SEED.businesses.map((b) => b.name));
  });

  test('running the generator over the seed changes nothing', () => {
    expect(M.standIns(SEED)).toEqual(SEED);
  });
});
