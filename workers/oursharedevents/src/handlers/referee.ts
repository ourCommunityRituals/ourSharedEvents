/**
 * Referee seats and the referee screen (migration 0134; Part of OSE-2239, the
 * first slice of the referee add-on, leagues proposal section 7).
 *
 * ORGANIZER (auth, brand-scoped by guardAdminObjectScope, audited by the router):
 *   GET    /api/v2/admin/competitions/:id/referee-seats          → seats, add-on state
 *   POST   /api/v2/admin/competitions/:id/referee-seats          → a new seat; its code once
 *   DELETE /api/v2/admin/competitions/:id/referee-seats/:seatId  → take a seat back
 *
 * REFEREE (no account, the code alone; rate-limited in the router):
 *   GET  /referee                                   → the referee screen, HTML
 *   POST /api/v2/referee/matches                    → {code, round?} → that round's matches
 *   PUT  /api/v2/referee/fixtures/:fixtureId/result → {code, score_a, score_b} → the score
 *
 * The code travels in the JSON body, never in a URL, so it is in no log line.
 * The referee screen keeps it in the tab's sessionStorage, never a cookie, and
 * forgets it when the tab closes.
 *
 * THE ADD-ON. Seats need the brand's 'referees' add-on (lib/brand-addons.ts).
 * Turning it off stops every code of the brand at once; the seats stay, so
 * turning it on again needs no new codes. Without it, the league enters its
 * scores itself, as before.
 *
 * NEVER WHO. A seat is a number. No route here takes or answers a name, an
 * email or an account id. A referee's score records 'referee' and the seat id
 * (fixture_results.entered_seat) and nothing else. The audit row's actor is
 * the seat. The public league page and the TV board never show which seat or
 * who scored.
 *
 * ADULTS ONLY. Referees are adult officials (owner, 2026-11-28: 18+). The
 * organizer confirms it for each seat (`adult: true`); a seat cannot be made
 * without it.
 */

import { hasAddon } from '../lib/brand-addons';
import { limitOf, parseId, parseResult, rulesetOf, type CompetitionRow } from '../lib/competitions';
import { shortTime } from '../lib/competition-page-render';
import {
  SEAT_MAX,
  formatCode,
  hashCode,
  newRefereeCode,
  newSeatId,
  normalizeCode,
} from '../lib/referee-seats';
import { html } from './pages';
import { SCORE_SCREEN_CSS } from './competition-score-screen';
import {
  closedToHost,
  entryOf,
  fail,
  fixtureOf,
  guarded,
  loaded,
  noDb,
  noFixture,
  readCompetition,
  readEntries,
  readFixtures,
  readJson,
  reply,
  writeResult,
  type CompetitionsEnv,
} from './competitions';
import { bracketWriteRefusal, pruneBracket } from './competition-brackets';

export const ADDON_OFF_WORDS = 'Referee seats are an add-on. Ask us to turn them on.';
const BAD_CODE_WORDS = 'That referee code does not work. Ask the league for a new one.';

interface SeatRow {
  id: string;
  seat_no: number;
  created_at: string;
  revoked_at: string | null;
  games: number;
}

const projectSeat = (s: SeatRow) => ({
  id: s.id,
  number: s.seat_no,
  label: `Referee ${s.seat_no}`,
  created_at: s.created_at,
  revoked_at: s.revoked_at,
  games_scored: s.games,
});

async function readSeats(db: D1Database, competitionId: string): Promise<SeatRow[]> {
  const rs = await db
    .prepare(
      `SELECT s.id, s.seat_no, s.created_at, s.revoked_at,
              (SELECT COUNT(*) FROM fixture_results r WHERE r.entered_seat = s.id) AS games
         FROM referee_seats s
        WHERE s.competition_id = ?
        ORDER BY s.seat_no ASC`
    )
    .bind(competitionId)
    .all<SeatRow>();
  return rs.results ?? [];
}

// ─── Organizer ────────────────────────────────────────────────────────────────

export function handleListRefereeSeats(request: Request, env: CompetitionsEnv, id: string) {
  return loaded(
    request,
    env,
    id,
    async (db, c) =>
      reply(request, 200, {
        addon: await hasAddon(db, c.brand_id, 'referees'),
        seats: (await readSeats(db, c.id)).map(projectSeat),
      }),
    'handleListRefereeSeats'
  );
}

export function handleCreateRefereeSeat(request: Request, env: CompetitionsEnv, id: string) {
  return loaded(
    request,
    env,
    id,
    async (db, c) => {
      const json = await readJson(request);
      const body = json.ok ? json.body : null;
      if (!body || typeof body !== 'object' || Array.isArray(body))
        return fail(request, 400, 'INVALID_BODY', 'Send a JSON object');
      const extra = Object.keys(body).find((k) => k !== 'adult');
      if (extra)
        return fail(request, 400, 'UNKNOWN_FIELD', `A seat does not take the field: ${extra}`);
      if ((body as { adult?: unknown }).adult !== true)
        return fail(
          request,
          400,
          'ADULT_REQUIRED',
          'Referee seats are for adult officials, 18 and over. Confirm with "adult": true'
        );
      if (!(await hasAddon(db, c.brand_id, 'referees')))
        return fail(request, 403, 'ADDON_REQUIRED', ADDON_OFF_WORDS);
      const shut = closedToHost(request, c);
      if (shut) return shut;
      const top = await db
        .prepare(
          `SELECT COALESCE(MAX(seat_no), 0) AS n FROM referee_seats WHERE competition_id = ?`
        )
        .bind(c.id)
        .first<{ n: number }>();
      const seatNo = (top?.n ?? 0) + 1;
      if (seatNo > SEAT_MAX)
        return fail(request, 409, 'TOO_MANY_SEATS', `A league has at most ${SEAT_MAX} seats`);
      const code = newRefereeCode();
      const seat: SeatRow = {
        id: newSeatId(),
        seat_no: seatNo,
        created_at: new Date().toISOString(),
        revoked_at: null,
        games: 0,
      };
      await db
        .prepare(
          `INSERT INTO referee_seats (id, competition_id, seat_no, code_hash, created_at)
           VALUES (?, ?, ?, ?, ?)`
        )
        .bind(seat.id, c.id, seat.seat_no, await hashCode(code), seat.created_at)
        .run();
      return reply(request, 201, {
        id: seat.id,
        seat: projectSeat(seat),
        // Shown here once. Only its hash is kept, so it cannot be shown again.
        code: formatCode(code),
        screen: '/referee',
      });
    },
    'handleCreateRefereeSeat'
  );
}

export function handleRevokeRefereeSeat(
  request: Request,
  env: CompetitionsEnv,
  id: string,
  rawSeatId: string
) {
  return loaded(
    request,
    env,
    id,
    async (db, c) => {
      const seatId = parseId(rawSeatId);
      const row = seatId
        ? await db
            .prepare(`SELECT id FROM referee_seats WHERE id = ? AND competition_id = ?`)
            .bind(seatId, c.id)
            .first<{ id: string }>()
        : null;
      if (!row) return fail(request, 404, 'SEAT_NOT_FOUND', 'Referee seat not found');
      await db
        .prepare(
          `UPDATE referee_seats SET revoked_at = ?
            WHERE id = ? AND competition_id = ? AND revoked_at IS NULL`
        )
        .bind(new Date().toISOString(), row.id, c.id)
        .run();
      const seats = await readSeats(db, c.id);
      const seat = seats.find((s) => s.id === row.id);
      return reply(request, 200, { seat: seat ? projectSeat(seat) : null });
    },
    'handleRevokeRefereeSeat'
  );
}

// ─── Referee ──────────────────────────────────────────────────────────────────

type SeatLookup =
  | { ok: true; seat: { id: string; seat_no: number }; c: CompetitionRow }
  | { ok: false; response: Response };

/** The code's seat and competition, or the one answer for any code that does not work. */
async function seatFor(request: Request, db: D1Database, raw: unknown): Promise<SeatLookup> {
  const code = normalizeCode(raw);
  const bad = {
    ok: false as const,
    response: fail(request, 404, 'CODE_NOT_FOUND', BAD_CODE_WORDS),
  };
  if (!code) return bad;
  const seat = await db
    .prepare(
      `SELECT id, seat_no, competition_id FROM referee_seats
        WHERE code_hash = ? AND revoked_at IS NULL`
    )
    .bind(await hashCode(code))
    .first<{ id: string; seat_no: number; competition_id: string }>();
  if (!seat) return bad;
  const c = await readCompetition(db, seat.competition_id);
  if (!c) return bad;
  if (!(await hasAddon(db, c.brand_id, 'referees')))
    return {
      ok: false,
      response: fail(request, 403, 'ADDON_OFF', 'Referee scoring is off for this league.'),
    };
  return { ok: true, seat: { id: seat.id, seat_no: seat.seat_no }, c };
}

async function bodyOf(request: Request): Promise<Record<string, unknown> | null> {
  const json = await readJson(request);
  if (!json.ok || !json.body || typeof json.body !== 'object' || Array.isArray(json.body))
    return null;
  return json.body as Record<string, unknown>;
}

export async function handleRefereeMatches(
  request: Request,
  env: CompetitionsEnv
): Promise<Response> {
  const db = env.DB;
  if (!db) return noDb(request);
  return guarded(request, 'handleRefereeMatches', async () => {
    const body = await bodyOf(request);
    if (!body) return fail(request, 400, 'INVALID_BODY', 'Send a JSON object');
    const extra = Object.keys(body).find((k) => k !== 'code' && k !== 'round');
    if (extra) return fail(request, 400, 'UNKNOWN_FIELD', `This does not take the field: ${extra}`);
    const found = await seatFor(request, db, body.code);
    if (!found.ok) return found.response;
    const { c, seat } = found;
    const labels = new Map((await readEntries(db, c.id)).map((e) => [e.id, e.label]));
    const fixtures = await readFixtures(db, c.id);
    const rounds = [...new Set(fixtures.map((f) => f.round))].sort((a, b) => a - b);
    const open = fixtures.filter((f) => f.status === 'scheduled');
    const asked = body.round;
    const round =
      typeof asked === 'number' && rounds.includes(asked)
        ? asked
        : open.length
          ? Math.min(...open.map((f) => f.round))
          : null;
    const rules = rulesetOf(c.ruleset, c.rules);
    return reply(request, 200, {
      competition: {
        name: c.name,
        status: c.status,
        allows_draw: rules.draw !== null,
        limit: limitOf(rules),
      },
      seat: `Referee ${seat.seat_no}`,
      rounds,
      round,
      matches: fixtures
        .filter((f) => f.round === round && f.status !== 'postponed')
        .map((f) => ({
          id: f.id,
          a: labels.get(f.entry_a) ?? 'Team',
          b: labels.get(f.entry_b) ?? 'Team',
          where: [f.slot_label, shortTime(f.slot_time)].filter(Boolean).join(' · '),
          score_a: f.score_a,
          score_b: f.score_b,
          final: f.state === 'final' || c.status === 'finished',
        })),
    });
  });
}

export async function handleRefereeResult(
  request: Request,
  env: CompetitionsEnv,
  rawFixtureId: string
): Promise<Response> {
  const db = env.DB;
  if (!db) return noDb(request);
  return guarded(request, 'handleRefereeResult', async () => {
    const body = await bodyOf(request);
    if (!body) return fail(request, 400, 'INVALID_BODY', 'Send a JSON object');
    const { code, ...score } = body;
    const found = await seatFor(request, db, code);
    if (!found.ok) return found.response;
    const { c, seat } = found;
    const fixtureId = parseId(rawFixtureId);
    // Only a match of the code's own league: any other id is "not found".
    const fixture = fixtureId ? await fixtureOf(db, fixtureId, c.id) : null;
    if (!fixture) return noFixture(request);
    const rules = rulesetOf(c.ruleset, c.rules);
    const sizeOf = async (entryId: string) =>
      (await entryOf(db, entryId, c.id))?.team_size ?? rules.team_size ?? 4;
    const input = parseResult(score, rules, {
      a: await sizeOf(fixture.entry_a),
      b: await sizeOf(fixture.entry_b),
    });
    if (!input.ok) return fail(request, 400, input.code, input.error);
    const shut = closedToHost(request, c);
    if (shut) return shut;
    if (c.status === 'draft')
      return fail(request, 409, 'COMPETITION_DRAFT', 'This league has not started yet');
    const held = await bracketWriteRefusal(request, db, fixture, input.value);
    if (held) return held;
    await writeResult(db, c.id, fixture.id, input.value, 'referee', seat.id);
    if (fixture.bracket_game) await pruneBracket(db, fixture.stage_id);
    await auditRefereeScore(db, c, seat.id, fixture.id);
    const saved = await db
      .prepare(`SELECT score_a, score_b, state FROM fixture_results WHERE fixture_id = ?`)
      .bind(fixture.id)
      .first<{ score_a: number; score_b: number; state: string }>();
    return reply(request, 200, {
      fixture: {
        id: fixture.id,
        score_a: saved?.score_a ?? null,
        score_b: saved?.score_b ?? null,
        state: saved?.state ?? null,
      },
    });
  });
}

/** The audit row: the seat is the actor. Never a name, never an address. */
async function auditRefereeScore(
  db: D1Database,
  c: CompetitionRow,
  seatId: string,
  fixtureId: string
): Promise<void> {
  try {
    await db
      .prepare(
        `INSERT INTO admin_audit_log
           (id, action, actor, resource_type, resource_id, request_id, outcome, details, brand_id)
         VALUES (lower(hex(randomblob(16))), 'REFEREE_ENTER_RESULT', ?, 'competition', ?, ?,
                 'success', ?, ?)`
      )
      .bind(
        `referee-seat:${seatId}`,
        c.id,
        crypto.randomUUID(),
        JSON.stringify({ fixture_id: fixtureId }),
        c.brand_id
      )
      .run();
  } catch {
    // An audit failure must not lose a score the referee already saved.
  }
}

// ─── The referee screen ───────────────────────────────────────────────────────

/** Its script: the code in this tab only, the round's matches, save, and a queue when offline. */
const REFEREE_JS = `(function(){
var K='ose-referee-code',Q='ose-referee-queue';
function g(k){try{return sessionStorage.getItem(k)}catch(e){return null}}
function s(k,v){try{v===null?sessionStorage.removeItem(k):sessionStorage.setItem(k,v)}catch(e){}}
function q(){try{return JSON.parse(g(Q)||'[]')}catch(e){return[]}}
var form=document.querySelector('[data-testid="referee-code-form"]'),list=document.querySelector('[data-testid="referee-matches"]'),msg=document.querySelector('[data-testid="referee-message"]'),head=document.querySelector('[data-testid="referee-league"]'),out=document.querySelector('[data-testid="referee-leave"]');
function el(t,c,x){var e=document.createElement(t);if(c)e.className=c;if(x!=null)e.textContent=x;return e}
function api(m,p,b){return fetch(p,{method:m,headers:{'Content-Type':'application/json'},body:JSON.stringify(b)}).then(function(r){return r.json().then(function(j){return{ok:r.ok,j:j}})})}
function say(t){msg.textContent=t||''}
function load(round){var code=g(K);if(!code){form.hidden=false;list.textContent='';head.textContent='';out.hidden=true;return}
var b={code:code};if(round)b.round=round;say('Loading...');
api('POST','/api/v2/referee/matches',b).then(function(x){if(!x.ok){s(K,null);form.hidden=false;out.hidden=true;say((x.j&&x.j.error)||'That code does not work.');return}
form.hidden=true;out.hidden=false;say('');draw(x.j)},function(){say('Offline. Try again when you are back online.')})}
function draw(d){head.textContent=d.competition.name+' · '+d.seat;list.textContent='';
if(d.rounds.length){var nav=el('nav','ss-n');nav.setAttribute('aria-label','Rounds');nav.appendChild(el('span','','Round'));d.rounds.forEach(function(r){var b=el('button','btn '+(r===d.round?'btn-primary':'btn-secondary'),String(r));b.type='button';b.setAttribute('aria-label','Round '+r);if(r===d.round)b.setAttribute('aria-current','page');b.addEventListener('click',function(){load(r)});nav.appendChild(b)});list.appendChild(nav)}
if(!d.competition.allows_draw){var p=el('p','detail-card-sub');p.appendChild(el('strong','','No ties.'));p.appendChild(document.createTextNode(' One team must win.'));list.appendChild(p)}
if(d.competition.limit){var l=el('p','detail-card-sub');l.appendChild(el('strong','',d.competition.limit));list.appendChild(l)}
if(!d.matches.length){list.appendChild(el('p','detail-card-sub ss-m','No match left to score in this round.'));return}
d.matches.forEach(function(m){var c=el('section','card ss-m');c.setAttribute('data-testid','referee-match');c.appendChild(el('p','detail-card-sub',m.where||'\\u00a0'));
function row(n,lab,v){var r=el('div','ss-row');r.appendChild(el('span','',lab));var i=el('input');i.name=n;i.type='number';i.inputMode='numeric';i.min='0';i.max='999';i.setAttribute('aria-label',lab+' score');if(v!=null)i.value=String(v);i.disabled=m.final;r.appendChild(i);c.appendChild(r);return i}
var ia=row('a',m.a,m.score_a),ib=row('b',m.b,m.score_b),st=el('p','detail-card-sub');st.setAttribute('role','status');
if(m.final){c.appendChild(el('p','detail-card-sub','Final'))}else{var w=el('div','ss-b'),sv=el('button','btn btn-primary','Save');sv.type='button';sv.addEventListener('click',function(){if(ia.value===''||ib.value===''){st.textContent='Enter both scores.';return}run({id:m.id,body:{score_a:Number(ia.value),score_b:Number(ib.value)}},st)});w.appendChild(sv);c.appendChild(w)}
c.appendChild(st);list.appendChild(c)})}
function run(item,st){var code=g(K);if(!code)return;st.textContent='Saving...';var body=Object.assign({code:code},item.body);
return api('PUT','/api/v2/referee/fixtures/'+encodeURIComponent(item.id)+'/result',body).then(function(x){st.textContent=x.ok?'Saved':(x.j&&x.j.error)||'Not saved'},function(){var l=q().filter(function(i){return i.id!==item.id});l.push(item);s(Q,JSON.stringify(l));st.textContent='Offline. Saved in this tab; it will send when you are back online.'})}
function flush(){var l=q();if(!l.length)return;s(Q,'[]');l.forEach(function(i){run(i,msg)})}
form.addEventListener('submit',function(e){e.preventDefault();var v=form.querySelector('[name=code]').value;s(K,v);form.querySelector('[name=code]').value='';load()});
out.addEventListener('click',function(){s(K,null);s(Q,null);say('Signed out of this league on this phone.');load()});
window.addEventListener('online',flush);load();flush();
})();`;

export function renderRefereeScreen(): string {
  return `<!DOCTYPE html>
<html lang="en" data-surface="ose-referee-screen">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <meta name="robots" content="noindex, nofollow" />
    <title>Referee scores</title>
    <link rel="stylesheet" href="/ui.css" />
    <style>${SCORE_SCREEN_CSS}</style>
  </head>
  <body>
    <main id="main-content" data-testid="referee-screen">
      <h1>Referee scores</h1>
      <p class="detail-card-sub" data-testid="referee-league"></p>
      <form class="ss-m" data-testid="referee-code-form" autocomplete="off">
        <div class="form-field"><label for="referee-code">Your referee code</label><input class="input" id="referee-code" name="code" type="text" inputmode="text" autocapitalize="characters" spellcheck="false" maxlength="20" required placeholder="XXXX-XXXX-XXXX" /></div>
        <div class="ss-b"><button type="submit" class="btn btn-primary">Open my league</button></div>
        <p class="detail-card-sub">The league gives you this code. It stays on this phone only while this tab is open.</p>
      </form>
      <p class="detail-card-sub" role="status" data-testid="referee-message"></p>
      <div data-testid="referee-matches"></div>
      <div class="ss-b"><button type="button" class="btn btn-secondary" data-testid="referee-leave" hidden>Sign out of this league</button></div>
    </main>
    <script>${REFEREE_JS}</script>
  </body>
</html>`;
}

const NO_STORE = { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex, nofollow' };

export function handleRefereeScreen(): Response {
  const res = html(renderRefereeScreen());
  for (const [k, v] of Object.entries(NO_STORE)) res.headers.set(k, v);
  return res;
}
