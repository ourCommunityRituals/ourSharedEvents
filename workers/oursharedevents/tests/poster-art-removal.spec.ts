/**
 * Poster art that is removed or replaced is deleted from storage (owner,
 * 2026-11-30: a picture taken off an event must be gone, not only unlinked).
 *
 * Before this, clearing cover_image_url left the file in R2 and its old
 * address kept serving it. The admin poster-art card also had no way to
 * remove a picture at all.
 *
 * @born-red | method: ran the storage tests against the handler without
 * deleteReplacedCover; the removed file still answered 200 | date: 2026-11-30
 */

import { describe, test, expect, beforeAll } from 'vitest';
import { env, SELF } from 'cloudflare:test';
import { ownUploadKey } from '../src/lib/cover-cleanup';

const ADMIN_HEADERS = { Authorization: 'Bearer test-admin-key-e2e-2026' };
const BRAND = 'poster-art-removal-test';

interface TestEnv {
  DB: D1Database;
  UPLOADS_BUCKET: R2Bucket;
  TEST_MIGRATION_STATEMENTS: string;
}
const tenv = env as unknown as TestEnv;

beforeAll(async () => {
  const stmts: string[] = JSON.parse(tenv.TEST_MIGRATION_STATEMENTS);
  for (const stmt of stmts) {
    try {
      await tenv.DB.prepare(stmt).run();
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e);
      if (/duplicate column name|already exists|no such column/.test(msg)) continue;
      throw e;
    }
  }
  await tenv.DB.prepare('DELETE FROM events WHERE brand_id = ?').bind(BRAND).run();
});

async function create(title: string): Promise<string> {
  const res = await SELF.fetch('https://t.test/api/v2/admin/events', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...ADMIN_HEADERS },
    body: JSON.stringify({
      title,
      attendance_mode: 'in_person',
      location: 'Test Hall',
      brand_id: BRAND,
    }),
  });
  expect(res.status, await res.clone().text()).toBe(201);
  return ((await res.json()) as { id: string }).id;
}

const put = (id: string, body: Record<string, unknown>) =>
  SELF.fetch(`https://t.test/api/v2/admin/events/${id}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', ...ADMIN_HEADERS },
    body: JSON.stringify(body),
  });

/** Store a file the way the upload route does, and point the event at it. */
async function withArt(id: string, name: string): Promise<{ key: string; url: string }> {
  const key = `events/${id}/${name}`;
  await tenv.UPLOADS_BUCKET.put(key, 'png-bytes', { httpMetadata: { contentType: 'image/png' } });
  const url = `/api/v2/uploads/${key}`;
  const res = await put(id, { cover_image_url: url });
  expect(res.status, await res.clone().text()).toBe(200);
  return { key, url };
}

const served = async (url: string) => (await SELF.fetch(`https://t.test${url}`)).status;

describe('removing poster art deletes the file', () => {
  test('clearing the cover deletes the file and its address answers 404', async () => {
    const id = await create('Art removed');
    const { key, url } = await withArt(id, '1-picture.png');
    expect(await served(url)).toBe(200);

    const res = await put(id, { cover_image_url: null });
    expect(res.status).toBe(200);

    expect(await tenv.UPLOADS_BUCKET.head(key)).toBeNull();
    expect(await served(url)).toBe(404);
  });

  test('replacing the cover deletes the old file and keeps the new one', async () => {
    const id = await create('Art replaced');
    const old = await withArt(id, '1-old.png');
    const next = await withArt(id, '2-new.png');

    expect(await tenv.UPLOADS_BUCKET.head(old.key)).toBeNull();
    expect(await tenv.UPLOADS_BUCKET.head(next.key)).not.toBeNull();
  });

  test('an edit that does not touch the cover keeps the file', async () => {
    const id = await create('Art kept');
    const { key } = await withArt(id, '1-kept.png');
    const res = await put(id, { title: 'Art kept, renamed' });
    expect(res.status).toBe(200);
    expect(await tenv.UPLOADS_BUCKET.head(key)).not.toBeNull();
  });

  test('a file another event still uses is kept', async () => {
    const a = await create('Art shared owner');
    const b = await create('Art shared borrower');
    const { key, url } = await withArt(a, '1-shared.png');
    expect((await put(b, { cover_image_url: url })).status).toBe(200);

    expect((await put(a, { cover_image_url: null })).status).toBe(200);
    expect(await tenv.UPLOADS_BUCKET.head(key)).not.toBeNull();
  });

  test("clearing another event's upload never deletes it", async () => {
    const a = await create('Art foreign owner');
    const b = await create('Art foreign borrower');
    const { key, url } = await withArt(a, '1-foreign.png');
    expect((await put(b, { cover_image_url: url })).status).toBe(200);
    // a lets go first, while b still uses it: kept.
    expect((await put(a, { cover_image_url: null })).status).toBe(200);
    // b lets go: the file is a's upload, not b's, so b's edit never deletes it.
    expect((await put(b, { cover_image_url: null })).status).toBe(200);
    expect(await tenv.UPLOADS_BUCKET.head(key)).not.toBeNull();
  });
});

describe('ownUploadKey: only a file uploaded for this event', () => {
  test.each([
    ['/api/v2/uploads/events/evt_1/1-a.png', 'events/evt_1/1-a.png'],
    ['/api/v2/uploads/events/evt_2/1-a.png', null],
    ['/api/v2/uploads/events/evt_1/sub/1-a.png', null],
    ['/api/v2/uploads/events/evt_1/..', null],
    ['/api/v2/uploads/sponsors/evt_1/1-a.png', null],
    ['/elsewhere/events/evt_1/1-a.png', null],
    [null, null],
  ])('%s → %s', (url, want) => {
    expect(ownUploadKey('evt_1', url)).toBe(want);
  });
});

describe('the admin card has a Remove button', () => {
  test('it is served, hidden until there is art, and clears the cover', async () => {
    const res = await SELF.fetch('https://t.test/admin', { headers: ADMIN_HEADERS });
    const html = await res.text();
    expect(html).toMatch(
      /id="pa-remove"[\s\S]{0,80}data-testid="poster-art-remove"[\s\S]{0,20}hidden/
    );
    expect(html).toContain('removeBtn.hidden = !url');
    expect(html).toContain('JSON.stringify({ cover_image_url: null })');
  });
});
