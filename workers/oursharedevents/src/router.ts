/**
 * OurSharedEvents – Central Router
 *
 * Route table:
 *
 *   GET /                        → landing page. ?where= is a town name first, then a zip
 *                                  (owner 2026-11-06): one place lists its events; a name
 *                                  that is many places lists every match to choose from
 *                                  ("Springfield, IL" …) and the events of all of them
 *                                  (lib/place-search.ts). ?zip= lists events near a zip.
 *                                  Limited per caller, with its aliases and language prefixes
 *                                  (OSE-1986, OSE ADR-038): 600 loads a minute; past that an HTML
 *                                  429 in the page's language. GET /events has the same limit,
 *                                  counted apart.
 *                                  OSE-2086 (ADR-038 D7): the same limit, counted apart for each
 *                                  kind, on the event page, the form pages (GET), the TV, the
 *                                  poster and the SharedReport shell. /health and /api/status
 *                                  take the same number and answer JSON; /robots.txt takes the
 *                                  public-read default.
 *   GET /map                     → the attendee map's own address (OSE-1990): the landing page
 *                                  opened on its map view, in the landing's limit scope. Its
 *                                  hexagon and Back links stay on /map. /<lang>/map too.
 *   POST /near                   → phone's rough box (form body g=) → 303 /?zip=, or
 *                                  /map?zip= when the form on /map sent it (page=map)
 *   GET /home /welcome /landing /about /info → the landing page at five more addresses, in the
 *                                  landing's limit scope
 *   GET /admin                   → admin dashboard (auth required)
 *   GET /manage /dashboard /create → the admin dashboard at three more addresses (auth required)
 *   GET /briefing /overview /summary → the briefing page (auth required, platform actors only, OSE-574)
 *   GET /privacy /privacy-policy → the privacy policy page
 *   GET /demo                    → the demo site's front door (public, mock data only, OSE-605)
 *   GET /demo/:site              → one of the standing demo sites
 *   GET /demo/bocce              → the practice bocce family's parent page (OSE-2219)
 *   GET /demo/bocce/:site        → one practice bocce venture, one look per brand (OSE-2219)
 *   GET /demo/hosts              → who hosts, and where: the index of host-type demo pages
 *   GET /demo/hosts/:type        → one demo page per kind of place or host (stand-in data only)
 *   GET /ui.css                  → shared OCR stylesheet (@ocr/ui)
 *   GET /ui-toast.js             → shared OCR toast script (@ocr/ui), loaded by admin and sponsor home
 *   GET /ui-preview              → component showcase for Claude Design (no auth)
 *   GET /health                  → health check
 *   GET /robots.txt              → crawl policy (prod indexable; else Disallow: /)
 *   GET /sitemap.xml             → static pages + published/active events
 *   GET /api/status              → alias for /health
 *   GET /api/v2/events           → list active events; `series` beside `items` maps an event id to its confirmed series (OSE ADR-029)
 *   GET /api/v2/events/:id       → single event; `series` beside `item` is its confirmed series or null;
 *                                  `booths` beside it lists the fair's stalls in use, six fields each
 *                                  (OSE-1998, lib/public-booths.ts). Not on the list read.
 *   GET /es/events/:id[/:name]   → the event page in Spanish (OSE-1761). A language prefix is
 *                                  the visitor's explicit choice and beats Accept-Language; English
 *                                  stays unprefixed. Only pages on the language layer exist under a
 *                                  prefix (lib/i18n/path-prefix.ts); any other path under one is a 404.
 *   GET /es/e/:code              → 302 to the Spanish event page; counted as /e/:code is
 *   GET /es/events/:id/register|checkin|survey|updates → the form page in that language
 *                                  (OSE-1850); /es stands for any listed language. The form posts
 *                                  to the unprefixed API; no language is stored.
 *   GET /es/sponsors/:id         → the public sponsor card in that language (owner 2026-11-28);
 *                                  the same gate and read limit as /sponsors/:id
 *   GET /events                  → the public events list page; limited per caller, its own scope
 *   GET /events/:id              → the public event page (any path under /events/ with one segment)
 *   GET /events/:id/:name        → the same page at its readable address (OSE-1684); a name that
 *                                  is not the event's own is forwarded to the right one
 *   GET /events/:id/tv|poster    → the event's TV and poster, the addresses the platform writes;
 *                                  /display?event= and /poster?event= keep working
 *   GET /public /schedule /calendar /agenda /lineup → 301 to /events, query string kept (OSE-1520)
 *   GET /event /event/*rest      → 301 to /events and /events/<rest>: the singular people type
 *   GET /events/:id/calendar.ics → public event calendar download
 *   GET /events/:id/booths       → a fair's stalls (OSE-1998, OSE ADR-034): the fair's title and
 *                                  date, its sponsor strip when sponsors are on show, one <h1>
 *                                  "Stalls", the stalls in use grouped by category (fixed labels,
 *                                  "Other" last), each a link to its stall page. An unknown or
 *                                  closed event, or one with no stall in use, is the stall page's
 *                                  404. No count, no cookie; rate-limited.
 *   GET /events/:id/booths/:number → one stall at a fair (OSE-1998, OSE ADR-034): the fair's title
 *                                  and date, its sponsor strip when sponsors are on show, the
 *                                  stall's number, trading name and category, a link to the
 *                                  fair's stall list and one to the fair.
 *                                  The number is read in any case. An unknown or closed event,
 *                                  number or stall is one 404. No count, no cookie; rate-limited.
 *   GET /events/:id/vote         → the voter page (OSE-2129, OSE ADR-040): the event's title and
 *                                  date, its sponsor strip, one <h1> "Vote", the night's result
 *                                  once final, the songs open now (filled by its script from the
 *                                  open-objects read), and the house rule. The pass rides in the
 *                                  fragment and stays in memory. no-store, no referrer, never
 *                                  framed; no count, no cookie; rate-limited. An unknown or
 *                                  closed event is one 404.
 *   GET /competitions/:id        → a league's public schedule and standings (leagues phase 1, OSE-527):
 *                                  the name as one <h1>, the next night's matches, the table,
 *                                  every round with its scores. Only a started or finished
 *                                  competition; a draft or unknown id is one 404. Team labels and
 *                                  scores only, never a person; no cookie; rate-limited.
 *   GET /referee                 → the referee score screen (Part of OSE-2239): a referee types
 *                                  the league's seat code and enters that league's scores. HTML,
 *                                  no-store + noindex, no cookie; the code stays in the tab.
 *   POST /api/v2/referee/matches → {code, round?} → the code's league: one round's matches
 *                                  (team labels, court, time, scores). Never a person. Rate-limited.
 *   PUT  /api/v2/referee/fixtures/:fixtureId/result → {code, score_a, score_b}: a referee's
 *                                  score, confirmed at once, entered_by 'referee' and the seat;
 *                                  only a match of the code's own league; needs the brand's
 *                                  'referees' add-on. Audited with the seat as actor. Rate-limited.
 *   GET /brands/:brand/calendar.ics → a brand's public events as one calendar feed (OSE-2013):
 *                                  the rows GET /api/v2/events?brand= lists, through the public
 *                                  projection; rate-limited; 404 for an unknown or invalid brand
 *   GET /api/v2/events/map       → attendee map, cell-scoped (OSE-1242).
 *                                  Accepts ?cell=<h3 res7>; REFUSES lat/lon.
 *   GET /api/v2/map/areas        → the drawn map for a list of areas (OSE-2039, OSE ADR-033):
 *                                  ?cells=<h3 res7>,… (12 at most) [&around=1]. JSON: the frame,
 *                                  each cell's outline in it, and the street layer as SVG, or
 *                                  `streets: null`. REFUSES lat/lon; reads no database; rate-limited.
 *   GET /api/v2/events/:id/shared-report     → SharedReport (signed-link auth, OSE-272 S5)
 *   POST /api/v2/events/shared-reports/batch → SharedReport batch (WKRP service token, OSE-272 S5)
 *   POST /api/v2/admin/events/:id/shared-report/mint-link → mint signed token (admin, S-3.5.1)
 *   GET /api/v2/admin/events     → admin event list (auth required)
 *   GET /api/v2/admin/event-templates → seeded event templates (auth, OSE-868)
 *   GET /api/v2/admin/event-types     → Category → Type catalog for the picker (auth, OSE-1344)
 *   POST /api/v2/admin/zip-suggest    → the ZIP the wizard fills in from a typed address or one-zip town;
 *                                       reads the zip and town lists only, stores nothing (auth, W1 OSE-2095)
 *   POST /api/v2/admin/events/backfill-h3-cells → one-shot H3 backfill of event cells (auth, OSE-489)
 *   GET  /api/v2/admin/events/portfolio-rollup  → the brand-scoped rollup strip (auth, OSE-669)
 *   PUT    /api/v2/admin/events/:id → update event (auth required)
 *   DELETE /api/v2/admin/events/:id → hard-delete event, scan-guarded (auth, OSE-982)
 *   POST   /api/v2/admin/events/:id/repeat → draft copy of a finished event, new date, nothing about who took part (auth, rate-limited, audited, OSE-1531)
 *   GET    /api/v2/admin/series → the confirmed series a new event can join, in the brand a create lands in (auth, OSE-2249)
 *   GET    /api/v2/admin/events/:id/series → the event's series and the brand's pending suggestions (auth, OSE ADR-029)
 *   POST   /api/v2/admin/events/:id/series → declare a series anchored on this event: name, cadence, day, hour; `event_ids` join it (auth, audited)
 *   PUT    /api/v2/admin/events/:id/series → attach this event to a confirmed series of its brand (auth, audited)
 *   DELETE /api/v2/admin/events/:id/series → detach this event from its series (auth, audited)
 *   PUT    /api/v2/admin/events/:id/series/sessions → set or clear how many sessions the event's series has (auth, audited, OSE-2250)
 *   POST   /api/v2/admin/events/:id/series/skip → skip this one date of its series; the series goes on (auth, audited, OSE-2252)
 *   DELETE /api/v2/admin/events/:id/series/skip → bring a skipped date back (auth, audited, OSE-2252)
 *   POST   /api/v2/admin/events/:id/series/confirm → accept a detector suggestion (auth, audited)
 *   POST   /api/v2/admin/events/:id/series/reject  → turn a detector suggestion down (auth, audited)
 *   GET    /api/v2/admin/events/:id/booths → the event's booths, in use first, then by sort and number (auth, OSE-1998, OSE ADR-034)
 *   POST   /api/v2/admin/events/:id/booths → add one booth: number, trading name, category, hall spot; no person field (auth, audited)
 *   POST   /api/v2/admin/events/:id/booths/bulk → add up to 200 booths, all or nothing; names every refused row (auth, audited)
 *   PUT    /api/v2/admin/events/:id/booths/:boothId → change a booth of this event (auth, audited)
 *   DELETE /api/v2/admin/events/:id/booths/:boothId → take a booth out of use; never removed, its placements stay (auth, audited)
 *   GET    /api/v2/admin/events/:id/booths/counts → scans per stall, per category, for placements with no stall, and the fair's total, each a FlooredCount from the floored poster-hour cells; any_withheld is a boolean (auth, plan-capped like the poster list, OSE-2004)
 *   GET    /api/v2/admin/events/:id/partners → the event's partner links, each with both sides' answers (auth, owner 2026-11-28, migration 0128)
 *   POST   /api/v2/admin/events/:id/partners → invite another brand as partner or co-host (a public body is always a co-host); a second invite re-offers (auth, audited)
 *   POST   /api/v2/admin/events/:id/partners/:linkId/withdraw → the organizer ends a link (auth, audited)
 *   GET    /api/v2/admin/partner-links → links offered to the caller's brands, with the event's title and date (auth, scoped by the link's partner brand)
 *   POST   /api/v2/admin/partner-links/:linkId/respond → the partner accepts or declines; another brand's link is 404 (auth, audited)
 *   GET    /api/v2/admin/partner-links/:linkId/counts → while both accept, the event's scan total as a FlooredCount, nothing else (auth)
 *   GET    /api/v2/admin/events/:id/votables → the event's vote set and its objects; no count, no T or V, no epoch (auth, OSE-2127, OSE ADR-040)
 *   POST   /api/v2/admin/events/:id/votables → make the event's one vote set, played by objects or teams (auth, audited)
 *   POST   /api/v2/admin/events/:id/votables/code → make the room's vote code, or return the one in use; its token is in no public answer (auth, audited, OSE-2140)
 *   POST   /api/v2/admin/events/:id/votables/code/replace → retire the vote code and make a new token, in one batch (auth, audited, OSE-2140)
 *   POST   /api/v2/admin/events/:id/votables/open|reopen|close → open { room_size } (stamps the epoch, draws T and V once, fixes the room size), reopen, close the set; refused when final; open and reopen need the event Published (auth, audited, OSE-2142)
 *   POST   /api/v2/admin/events/:id/votables/finalize → compute the night's result and make a closed set final, for good; the answer's set.result is the outcome and the winner only (auth, audited, OSE-2130)
 *   POST   /api/v2/admin/events/:id/votables/objects → add a song or stall to the set (auth, audited)
 *   PUT    /api/v2/admin/events/:id/votables/objects/:oid → change an object of this event (auth, audited)
 *   POST   /api/v2/admin/events/:id/votables/objects/:oid/open|reopen|close → an object's window; closes_at set by the server (auth, audited)
 *   GET    /api/v2/admin/events/:id/votables/access-passes → the Access Passes given (id, revoked) and how many are left; never a token or link (auth, OSE ADR-040 decision 13)
 *   POST   /api/v2/admin/events/:id/votables/access-passes → give an Access Pass, at most 4 a set, ever; its link is in this answer only (auth, audited, no recipient)
 *   POST   /api/v2/admin/events/:id/votables/access-passes/:pid/revoke → take a pass back, for good; votes already cast stay (auth, audited)
 *   POST   /api/v2/admin/events/:id/votables/online-pick → { on: true | false }, the Online Pick; never on a team night or after final (auth, audited)
 *   GET    /api/v2/admin/events/:id/preview → draft/ready pre-event page, HTML, no-store + noindex (auth, OSE-1355)
 *   GET    /api/v2/admin/events/:id/poster-preview → draft/ready poster, HTML, no-store + noindex (auth)
 *   GET    /api/v2/admin/events/:id/live → organizer's live view of one event, HTML, no-store + noindex (auth)
 *   GET    /api/v2/admin/events/:id/vote-screen → the host's vote-code screen: the vote code's QR and "Scan to vote", HTML, no-store + noindex (auth, OSE-2226, OSE ADR-040)
 *   GET    /api/v2/admin/events/:id/layouts → each page's layout (report, vote screen), the skins, and each as a .md skin file (auth, OSE-2232)
 *   PUT    /api/v2/admin/events/:id/layouts → save a layout from a .md skin file {markdown} (auth, audited, OSE-2232)
 *   GET    /api/v2/admin/addons?brand_id= → a brand's paid add-ons (platform only, OSE-2232)
 *   PUT    /api/v2/admin/addons → turn a brand's add-on on or off {brand_id, addon, on} (platform only, audited, OSE-2232)
 *   GET    /api/v2/admin/vetting?brand_id= → what a brand is vetted for (platform only, owner 2026-11-28)
 *   PUT    /api/v2/admin/vetting → vet a brand for a capability or revoke it {brand_id, capability, tier, on} (platform only, audited)
 *   GET    /api/v2/admin/events/:id/poster-bundle  → poster bundle for draft/ready/live, no-store (auth)
 *
 *   Competitions: leagues, seasons and their matches (leagues phase 1, OSE-525/526/527/529):
 *   GET    /api/v2/admin/competitions → the caller's brands' competitions (auth)
 *   POST   /api/v2/admin/competitions → make one, with its round-robin stage (auth, audited)
 *   GET    /api/v2/admin/competitions/:id → it, its teams, matches, scores and computed table (auth)
 *   PUT    /api/v2/admin/competitions/:id → name, sport, dates, ruleset, status; finished makes every score final (auth, audited)
 *   POST   /api/v2/admin/competitions/:id/entries → add a team entry: a public label and a seed, no person (auth, audited)
 *   PUT    /api/v2/admin/competitions/:id/entries/:entryId → rename, reseed or withdraw a team (auth, audited)
 *   POST   /api/v2/admin/competitions/:id/schedule → the round robin on the given nights, courts and times; scored rounds stay (auth, audited)
 *   POST   /api/v2/admin/competitions/:id/fixtures → add one match by hand (auth, audited)
 *   PUT    /api/v2/admin/competitions/:id/fixtures/:fixtureId → move, swap or postpone a match (auth, audited)
 *   PUT    /api/v2/admin/competitions/:id/fixtures/:fixtureId/result → the host's score, confirmed at once (auth, audited)
 *   DELETE /api/v2/admin/competitions/:id/fixtures/:fixtureId/result → take a mistaken score back (auth, audited)
 *   GET    /api/v2/admin/competitions/:id/brackets → every knockout bracket: seeds, games, scores, winner (auth; OSE-530)
 *   POST   /api/v2/admin/competitions/:id/brackets → seed a gold, silver or main bracket from teams or table places (auth, audited)
 *   DELETE /api/v2/admin/competitions/:id/brackets/:stageId → remove a bracket with no score yet (auth, audited)
 *   POST   /api/v2/admin/competitions/:id/brackets/:stageId/games/:game → put a game on a night once both teams are known (auth, audited)
 *   GET    /api/v2/admin/competitions/:id/score-screen → the host's one-handed score screen, HTML, no-store + noindex (auth)
 *   GET    /api/v2/admin/competitions/:id/referee-seats → the league's referee seats and the add-on state (auth; Part of OSE-2239)
 *   POST   /api/v2/admin/competitions/:id/referee-seats → a new numbered seat; its code shown once, only its hash kept; 18+ confirmed (auth, audited)
 *   DELETE /api/v2/admin/competitions/:id/referee-seats/:seatId → take a seat back; its code stops at once (auth, audited)
 *
 *   POST /api/v2/events/:id/forms/register      → submit registration (public)
 *   POST /api/v2/events/:id/forms/checkin        → increment check-in (public)
 *   POST /api/v2/events/:id/forms/survey         → submit survey (public)
 *   POST /api/v2/events/:id/forms/email-signup   → email signup (public)
 *   GET  /api/v2/admin/events/:id/forms/registrations  → list registrations (admin)
 *   GET  /api/v2/admin/events/:id/forms/checkin-count  → check-in count (admin)
 *   GET  /api/v2/admin/events/:id/forms/surveys        → surveys, PII-scrubbed (admin)
 *   GET  /api/v2/admin/events/:id/forms/email-signups  → email signup count (admin)
 *   GET  /api/v2/admin/events/:id/forms/contacts       → registrant contacts (admin, audited)
 *   GET  /api/v2/admin/events/:id/forms/export         → forms export (admin, audited)
 *   GET  /events/:id/register|checkin|survey|updates  → public form page (OSE-1684)
 *   GET  /forms/:eventId?type=register|checkin|survey|email  → the same page at its older address
 *   POST /subscribe              → email capture
 *   POST /signup /newsletter      → email capture at two more addresses
 *   GET /display                  → TV/kiosk live event display
 *   GET /tv /kiosk /screen        → the same display at three more addresses
 *   GET /q/crowd/:eventId         → the way into the Online Pick: with it open, a crowd pass in the fragment of /events/:id/online-pick, else the event page; reads the cookie only here inside /q (OSE ADR-040 decision 13). Limited per caller
 *   GET /access                   → the Access Pass page: its script reads the token from the fragment and redeems it (OSE ADR-040 decision 13); no-store, no referrer, never framed
 *   GET /events/:id/online-pick   → the Online Pick's voter page: the voter page with the crowd's fixed words and route (OSE ADR-040 decision 13); rate-limited
 *   GET /q/:token                 → poster QR scan: records an anonymous scan, 302 to the event page; per-caller count limit, never a 429 (OSE-625, OSE-1496)
 *   GET /s/*code                  → shortlink resolver: 302, counts a click (counter and time only); per-caller count limit (OSE-240, OSE-1496)
 *   GET /e/:code /p/:code         → 302 to the event page / poster; a share open (what + when, never who; OSE-1684)
 *   GET /r/:code /c/:code         → 302 to that event's register / check-in form; a share open
 *   GET /tv/:code                 → 302 to that event's TV; typed on the TV, not counted
 *   GET /poster                   → printable poster with QR codes
 *   GET /posters /flyers /tabletop /tent /signage → the poster at five more addresses; the path picks the format (OSE-310)
 *   GET /sharedReport             → shareable analytics dashboard
 *   GET /report /analytics /reports /insights /stats → the SharedReport page at five more addresses
 *   GET /api/v2/uec/resolve?code=<id|label>  → UEC code resolution (OSE-320)
 *                                            — returns canonical metadata + QR data URI.
 *                                            UEC is a semantic-category contract
 *                                            for any URL: QR, shortlink, deep link.
 *
 *   Sponsor Admin (auth required):
 *   GET    /api/v2/admin/campaigns             → list the caller's brands' campaigns (S14)
 *   POST   /api/v2/admin/campaigns             → create a campaign on a brand (title, status)
 *   PUT    /api/v2/admin/campaigns/:id         → rename a campaign, or change its status (title, status only)
 *   PUT    /api/v2/admin/campaigns/:id/placements/:placementId → put a sponsor placement in the campaign
 *   DELETE /api/v2/admin/campaigns/:id/placements/:placementId → take it out
 *   GET    /api/v2/admin/campaigns/:id/events  → the events in the campaign (OSE-1552)
 *   PUT    /api/v2/admin/campaigns/:id/events/:eventId → put an event in the campaign (same brand only)
 *   DELETE /api/v2/admin/campaigns/:id/events/:eventId → take it out
 *   GET    /api/v2/admin/sponsors              → list all sponsors
 *   POST   /api/v2/admin/sponsor-requests/:id/respond → organizer approves/declines a sponsor's request
 *   GET    /api/v2/admin/sponsors/:id          → get sponsor
 *   POST   /api/v2/admin/sponsors              → create sponsor
 *   POST   /api/v2/admin/sponsors/promote      → promote a sponsor onboarding draft to a live sponsor (audited, OSE-736)
 *   POST   /api/v2/admin/sponsors/:id/home-link → mint the sponsor's own page link (rate-limited, audited)
 *   PUT    /api/v2/admin/sponsors/:id          → update sponsor
 *   DELETE /api/v2/admin/sponsors/:id          → soft delete
 *   PUT    /api/v2/admin/sponsors/:id/event-types  → set event type associations
 *   GET    /api/v2/admin/sponsors/:id/event-types  → get event type associations
 *   PUT    /api/v2/admin/sponsors/:id/areas    → set service areas
 *   GET    /api/v2/admin/sponsors/:id/areas    → get service areas
 *
 *   Sponsor Public (no auth):
 *   GET    /api/v2/events/:id/sponsors         → resolved sponsors for event
 *   GET    /api/v2/events/:id/sponsor-bundle   → sponsor bundle (surface filtering)
 *   GET    /api/v2/sponsors/:id/logo[?slot=sidebar] → logo proxy (edge-cached; misses rate-limited)
 *   GET    /sponsors/:id                       → public sponsor card: title, location, contact (0083)
 *   GET    /sponsor?t=<token>                  → the sponsor's own page (token-gated, read-limited)
 *   GET    /sponsor-default-logo.svg           → the OSE default sponsor image (0083)
 *   GET    /flags/:lang.svg                    → the flag or letter badge beside a language's name
 *   GET    /event-default-thumb.svg            → the OSE default event card image
 *   POST   /api/v2/events/:id/sponsors/:sid/impression → log impression
 *   POST   /api/v2/events/:id/sponsors/:sid/click      → log click
 *   POST   /api/v2/sponsor/requests            → sponsor asks to back an event (sponsor-home token in body)
 *   POST   /api/v2/sponsor/placements/:id/respond → a sponsor accepts or declines a placement (sponsor-home token in body; rate-limited)
 *   POST   /api/v2/sponsors/draft              → onboarding draft capture (signed invite token, OSE-732)
 *   POST   /api/v2/sponsors/draft/:draftToken/asset/:format → upload one asset format for a draft (invite token, OSE-733)
 *   GET    /api/v2/sponsors/:id/asset/:format  → serve one asset format, always 200 (OSE-735)
 *   GET    /api/v2/maps/venue-image?event=<id> → venue map image, proxied so the key stays server-side; rate-limited, edge-cached (OSE-217)
 *   GET    /api/v2/events/:id/poster-bundle    → poster bundle (QR data URIs + form links)
 *   GET    /api/v2/events/:id/league-board     → the TV's league card: next matches by court, latest scores, brackets; labels and scores only, no count of people (ETag, 304; OSE-528)
 *   GET    /api/v2/events/:id/display-config   → TV order + dwell + league/donate links + event QR (ETag, 304)
 *   POST   /api/v2/vote/:eventId                → one vote {object_id, side: up|down, pass}: 200 {ok:true} for counted and already counted alike, no count, no cookie read or set (OSE-2128, OSE ADR-040). Routed only while VOTING_ENABLED is "on". Limited per caller: 600 a minute (ADR-040 decision 5)
 *   POST   /api/v2/vote/:eventId/crowd          → one Online Pick vote, the same body and answers, with a crowd pass; never touches the Room Pick (OSE ADR-040 decision 13). Routed only while VOTING_ENABLED is "on". Limited per caller: 600 a minute
 *   POST   /api/v2/vote/access                  → redeem an Access Pass {token}: 200 {ok,event_id,pass} or one 403 for any refusal; no cookie (OSE ADR-040 decision 13). Routed only while VOTING_ENABLED is "on". Limited per caller
 *   GET    /api/v2/vote/:eventId/objects        → what a voter can vote on now: {objects:[{id,kind,label}]}; no count, no time (OSE-2135, OSE ADR-040). Routed only while VOTING_ENABLED is "on" (lib/voting-switch.ts); off, it is the router's own 404. Limited per caller: 600 a minute
 *
 *   Poster Deployments Admin (auth required):
 *   POST   /api/v2/admin/events/:id/poster-deployments  → create deployment (with H3 tagging; optional booth_id, an active booth of the same event)
 *   GET    /api/v2/admin/events/:id/poster-deployments  → list deployments for event
 *   GET    /api/v2/admin/poster-deployments/:id         → get single deployment
 *   PUT    /api/v2/admin/poster-deployments/:id         → update (re-tags H3 when coords change; booth_id an active booth of its event, or null)
 *   DELETE /api/v2/admin/poster-deployments/:id         → soft-delete (is_active=0)
 *   POST   /api/v2/admin/poster-deployments/backfill-h3 → backfill H3 for existing rows
 *   POST   /api/v2/admin/geocode                        → address to coordinates for a placement; the server derives the H3 cell from them (auth, OSE-238)
 *   GET    /api/v2/admin/events/:id/poster-codes        → the poster's codes, in order (OSE-1357)
 *   GET    /api/v2/admin/events/:id/display-config      → TV order + dwell + league/donate links, any status (admin)
 *   POST   /api/v2/admin/events/:id/short-links         → the event's code + its five short addresses, minted on first ask (admin, OSE-1684)
 *   PUT    /api/v2/admin/events/:id/poster-codes        → save codes + targets (tier-limited)
 *   GET    /api/v2/admin/events/:id/pre-event-activity  → poster link + QR, scans/taps/
 *                                                         posters/places + scans per day
 *                                                         (counts only, read-only)
 *
 *   Governed dashboards (auth required — OSE-1468; contract: lib/dashboard-contract.ts):
 *   GET    /api/v2/admin/dashboards/operations      → founder cockpit, brand-scoped aggregates
 *   GET    /api/v2/admin/dashboards/corridor        → event cells, source cells, flows (res 7)
 *   GET    /api/v2/admin/events/:id/dashboard       → organizer / partner report, one event
 *   GET    /api/v2/admin/events/:id/stats           → dashboard aggregate counts for one event (OSE-896)
 *
 *   Venues (auth required — OSE-2221; a place owner and the operators who run events there):
 *   GET    /api/v2/admin/venues                         → venues the caller owns or runs events at
 *   POST   /api/v2/admin/venues                         → make a venue owned by a brand in scope (audited)
 *   PUT    /api/v2/admin/venues/:id/operators           → list a brand at the venue: on_platform or grandfathered (owner only, audited)
 *   DELETE /api/v2/admin/venues/:id/operators/:brand    → take a brand off the venue's list; its events stop counting (owner only, audited)
 *   GET    /api/v2/admin/venues/:id/rollup              → floored scans, taps and sponsors at the venue, per operator and in total (owner only)
 *   Parent company report (auth required — OSE-2241; the parent and every venture below it):
 *   GET    /api/v2/admin/brands/:brand/family-report           → floored traffic, events, sponsor traffic and footprint over the family (brand in scope; else 404)
 *   POST   /api/v2/admin/brands/:brand/family-report/mint-link → a signed link to share it, 1 to 90 days (audited)
 *   GET    /api/v2/family-report                → the family report by signed link (Bearer token; rate-limited per token)
 *   GET    /family-report?token=…               → the family report page a corporate sponsor opens (no script, no-store)
 *   PUT    /api/v2/admin/events/:id/venue               → hold the event at a venue that lists its brand, or clear it (auth, audited)
 *   PUT    /api/v2/admin/venues/:id/room-ceiling        → the voting room-size ceiling: indoor fire-marshal capacity or outdoor permit limit (platform admins only, audited; OSE-2234)
 *
 *   Admin Audit Log (auth required — OSE-212):
 *   GET    /api/v2/admin/audit-log          → paginated audit entries
 *                                             (?scope=brand&source=&since=&brand= for the Logs screen)
 *   GET    /api/v2/admin/subscribers        → email subscribers, paginated; each read is audited (OSE-207)
 *
 *   Admin Logs + Settings screens (auth required; handlers/admin-screens.ts):
 *   GET    /api/v2/admin/screens/logs       → Logs page (HTML; reads the audit-log route above)
 *   GET    /api/v2/admin/screens/settings   → Settings page (HTML, read only)
 *   GET    /api/v2/admin/settings           → Settings data: defaults, plan, timings, fixed rules
 *
 *   Security Monitoring (auth required — OSE-SEC-1):
 *   GET    /api/v2/admin/security/rate-limit-stats → top-10 currently rate-limited buckets (active 60 s windows, from KV; keyed ids, not IPs)
 *
 *   QR Verify/Unverify (auth required — OSE-213):
 *   POST   /api/v2/admin/events/:id/verify-qr    → handleV2AdminVerifyQr (READY→ACTIVE)
 *   POST   /api/v2/admin/events/:id/unverify-qr  → handleV2AdminUnverifyQr (ACTIVE→READY)
 *
 *   Feature Flag Admin (auth required):
 *   GET    /api/v2/admin/flags              → list all flags
 *   GET    /api/v2/admin/flags/tiers        → list tier presets
 *   GET    /api/v2/admin/flags/current-tier → detect active tier
 *   GET    /api/v2/admin/flags/resolve      → resolved flags (?eventId=)
 *   PUT    /api/v2/admin/flags/:key         → toggle a global flag
 *   POST   /api/v2/admin/flags/apply-tier   → apply tier preset
 *   PUT    /api/v2/admin/events/:id/flags/:key    → set event override
 *   DELETE /api/v2/admin/events/:id/flags/:key    → remove event override
 *
 *   POST /api/v2/admin/events/:id/backup   → handleAdminBackupEvent (auth required)
 *   POST /api/v2/admin/events/:id/uploads → handleAdminUploadFile (auth required)
 *   GET  /api/v2/uploads/*key             → handleGetUploadedFile (public)
 *
 *   Data Subject Rights (OSE-203 / GDPR Art. 17 / CCPA §1798.105):
 *   POST /api/v2/admin/data-subject/erase → handleDataSubjectErase (auth required)
 *   POST /api/v2/admin/data-subject/export → handleDataSubjectExport (auth required)
 *
 *   GET /.well-known/openid-configuration  → OIDC discovery (WIF)
 *   GET /.well-known/jwks.json             → WIF public key
 *
 *   *                            → 404
 */

import { serveCss, serveToastJs } from '@ocr/ui';

let uiCssEtagMemo: { css: string; etag: string } | undefined;
/** Strong ETag for the shared stylesheet, memoised per isolate. */
async function uiCssEtag(css: string): Promise<string> {
  if (uiCssEtagMemo?.css === css) return uiCssEtagMemo.etag;
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(css));
  const hex = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
  uiCssEtagMemo = { css, etag: `"${hex.slice(0, 32)}"` };
  return uiCssEtagMemo.etag;
}
import { HARDENING_HEADERS } from './lib/security-headers.js';
import { handleHealth } from './handlers/health';
import { handleRobotsTxt, handleSitemapXml } from './lib/crawl-policy.js';
import { handleEventsMap } from './handlers/events-map.js';
import { handleMapAreas } from './handlers/map-areas.js';
import { handleNear } from './lib/landing-where.js';
import {
  isPublicReadLimited,
  publicReadLimitResponse,
  publicCountLimited,
  publicPageLimited,
  publicReadLimited,
  PUBLIC_PAGE_MAX,
  type PublicReadLimitEnv,
} from './lib/public-read-limit.js';
import { SPONSOR_DEFAULT_LOGO_PATH, sponsorDefaultLogoResponse } from './lib/sponsor-card.js';
import { flagLangFromPath, languageFlagResponse } from './lib/i18n/language-flags.js';
import { EVENT_DEFAULT_THUMB_PATH, eventDefaultThumbResponse } from './lib/event-thumb.js';
import { handleSponsorCardPage } from './handlers/sponsor-card.js';
import {
  handleListEvents,
  handleGetEvent,
  handleAdminListEvents,
  handleCreateEvent,
  handleUpdateEvent,
  handleDeleteEvent,
  handleAdminListEventTemplates,
  handleAdminListEventTypes,
  handleAdminZipSuggest,
  handleBackfillH3Cells,
  type EventsEnv,
} from './handlers/events';
import { handleAdminRepeatEvent } from './handlers/event-repeat';
import {
  handleAttachEventSeries,
  handleConfirmEventSeries,
  handleDeclareEventSeries,
  handleDetachEventSeries,
  handleGetEventSeries,
  handleListBrandSeries,
  handleSetSeriesSessionCount,
  handleSkipSeriesDate,
  handleRejectEventSeries,
} from './handlers/event-series';
import {
  handleBulkCreateEventBooths,
  handleCreateEventBooth,
  handleDeactivateEventBooth,
  handleListEventBooths,
  handleUpdateEventBooth,
} from './handlers/event-booths';
import { handleVotables, matchVotablesRoute } from './handlers/votables';
import { handleVoteObjects } from './handlers/vote-objects';
import { handleCrowdVote, handleVote } from './handlers/vote';
import { handleAccessPage, handleAccessRedeem } from './handlers/vote-access';
import { handleVotePage } from './handlers/vote-page';
import { votingEnabled, type VotingSwitchEnv } from './lib/voting-switch';
import { handlePortfolioRollup } from './handlers/portfolio-rollup';
import {
  familyReportBucketKey,
  handleAdminFamilyReport,
  handleAdminMintFamilyLink,
  handleFamilyReportPage,
  handlePublicFamilyReport,
} from './handlers/family-report';
import {
  handleOperationsDashboard,
  handleCorridorDashboard,
  handleEventDashboard,
} from './handlers/dashboards';
import {
  handleCreateVenue,
  handleDeleteVenueOperator,
  handleListVenues,
  handlePutVenueOperator,
  handleSetEventVenue,
  handleVenueRollup,
  handlePutVenueRoomCeiling,
} from './handlers/venues';
import { handleAdminEventLivePage } from './handlers/live-monitor';
import { handleAdminVoteScreenPage } from './handlers/vote-screen';
import { handleAdminAddons } from './handlers/brand-addons';
import { handleAdminVetting } from './handlers/brand-vetting';
import { handleAdminLayouts } from './handlers/layouts';
import {
  handlePublicPage,
  handlePublicEventPage,
  handleAdminEventPreviewPage,
  handleAdminPage,
  handleAdminSignInPage,
  handleLandingPage,
  pageLimitResponse,
  handleSubscribe,
  handleDisplayPage,
  handlePosterPage,
  handleAdminPosterPreviewPage,
  handleSharedReportPage,
  handleUiPreview,
  renderErrorPage,
  type PagesEnv,
} from './handlers/pages';
import { handleBoothPage } from './handlers/booth-page';
import {
  handleCreateCompetition,
  handleCreateEntry,
  handleCreateFixture,
  handleDeleteResult,
  handleGenerateSchedule,
  handleGetCompetition,
  handleListCompetitions,
  handlePutResult,
  handleUpdateCompetition,
  handleUpdateEntry,
  handleUpdateFixture,
} from './handlers/competitions';
import {
  handleCreateBracket,
  handleDeleteBracket,
  handleListBrackets,
  handleScheduleBracketGame,
} from './handlers/competition-brackets';
import { handleCompetitionPage } from './handlers/competition-page';
import { handleLeagueBoard } from './handlers/league-board';
import { handleScoreScreen } from './handlers/competition-score-screen';
import {
  handleCreateRefereeSeat,
  handleListRefereeSeats,
  handleRefereeMatches,
  handleRefereeResult,
  handleRefereeScreen,
  handleRevokeRefereeSeat,
} from './handlers/referee';
import { handleBoothListPage } from './handlers/booth-list-page';
import { handleAdminBoothCounts } from './handlers/booth-counts';
import {
  handleInviteEventPartner,
  handleListEventPartners,
  handleListPartnerLinks,
  handlePartnerLinkCounts,
  handleRespondPartnerLink,
  handleWithdrawEventPartner,
} from './handlers/event-partners';
import { handleBriefingPage } from './handlers/briefing';
import { handleDemoIndex, handleDemoSite } from './handlers/demo';
import { handleBocceDemo } from './handlers/demo-bocce';
import { handleHostsDemo } from './handlers/demo-hosts';
import {
  requireAdmin,
  extractAdminActor,
  verifyCfAccessJWT,
  logJwtRefused,
  type AdminEnv,
} from './auth/admin';
import {
  guardAdminObjectScope,
  requirePlatformScope,
  isPlatformActor,
  requireKeyActor,
  type AdminObjectScopeEnv,
} from './lib/admin-object-scope';
import { FULL_PLAN, type ReportPlan } from './lib/report-plan';
import { adminWriteRefusal, adminWriteRefusalResponse } from './lib/admin-write-guard';
import {
  handleAdminMintSponsorHomeLink,
  handleSponsorHomePage,
  handleSponsorPlacementRespond,
  type SponsorHomeEnv,
  handleSponsorRequestCreate,
  handleAdminAnswerSponsorRequest,
} from './handlers/sponsor-home';
import {
  logAdminAction,
  logReportAccess,
  logExportManifest,
  type AuditLogEnv,
} from './lib/audit-log';
import {
  handleListAuditLog,
  resolveBrandAuditView,
  AUDIT_SCOPES,
  type AuditHandlerEnv,
} from './handlers/audit';
import { errorResponse } from './lib/form-validation';
import { handleListSubscribers, type SubscribersAdminEnv } from './handlers/subscribers';
import { handleAdminGeocode, type GeocodeAdminEnv } from './handlers/geocode';
import { handleShortlinkResolve, type ShortlinkResolveEnv } from './handlers/shortlink-resolve';
import { handleEventCalendar, type CalendarEnv } from './handlers/calendar';
import { handleBrandCalendar } from './handlers/brand-calendar';
import { handleUecResolve } from './handlers/uec-resolve';
import {
  handleV2AdminVerifyQr,
  handleV2AdminUnverifyQr,
  type QrVerifyEnv,
} from './handlers/qr-verify';
import {
  handleFormRegistration,
  handleSelfDeleteRegistration,
  handleFormCheckin,
  handleFormSurvey,
  handleFormEmailSignup,
  handleAdminRegistrations,
  handleAdminRegistrantContacts,
  handleAdminCheckinCount,
  handleAdminSurveys,
  handleAdminEmailSignupCount,
  handleAdminExport,
  type FormsEnv,
} from './handlers/forms';
import { handleFormPage, type FormPagesEnv } from './handlers/form-pages';
import type { EventFormScreen } from './lib/canonical';
import { handlePrivacyPage } from './handlers/privacy';
import {
  isFeatureEnabled,
  listFlags,
  detectCurrentTier,
  isPaidReportEnabled,
  readReportPlan,
  type FeatureFlagEnv,
} from './lib/feature-flags';
import {
  handleAdminLogsPage,
  handleAdminSettingsPage,
  handleAdminSettings,
} from './handlers/admin-screens';
import type { AdminSettingsEnv } from './lib/admin-settings';
import {
  handleListFlags,
  handleListTiers,
  handleGetCurrentTier,
  handleResolveFlags,
  handleSetFlag,
  handleApplyTier,
  handleSetEventFlag,
  handleRemoveEventFlag,
} from './handlers/feature-flags';
import {
  handleAdminListSponsors,
  handleAdminGetSponsor,
  handleAdminCreateSponsor,
  handleAdminUpdateSponsor,
  handleAdminDeleteSponsor,
  handleSetSponsorEventTypes,
  handleGetSponsorEventTypes,
  handleSetSponsorAreas,
  handleGetSponsorAreas,
  handleGetSponsorsForEvent,
  handleGetSponsorBundle,
  handleLogImpression,
  handleLogClick,
  handleSponsorLogo,
  type SponsorsEnv,
} from './handlers/sponsors';
import {
  handleAdminCreateCampaign,
  handleAdminListCampaignEvents,
  handleAdminListCampaigns,
  handleAdminSetEventCampaign,
  handleAdminSetPlacementCampaign,
  handleAdminUpdateCampaign,
} from './handlers/campaigns';
import { handleAdminBackupEvent, type BigQueryHandlerEnv } from './handlers/bigquery';
import { handleCreateSponsorDraft, handlePromoteSponsorDraft } from './handlers/sponsors-draft';
import { handleSponsorAsset } from './handlers/sponsor-asset-route';
import { type MapsEnv } from './lib/maps';
import { handleVenueImage } from './handlers/venue-image';
import { handleGetPosterBundle, type PosterBundleEnv } from './handlers/poster-bundle';
import { handleAdminDisplayConfig, handleDisplayConfig } from './handlers/display-config';
import { handleAdminEventCode, handleEventCodeResolve } from './handlers/event-code';
import { EVENT_CODE_SCREENS, type EventCodeScreen } from './lib/event-code';
import { matchLanguagePage, parseLangPrefix } from './lib/i18n/path-prefix';
import {
  handleAdminCreatePosterDeployment,
  handleAdminListPosterDeployments,
  handleAdminGetPosterDeployment,
  handleAdminUpdatePosterDeployment,
  handleAdminDeletePosterDeployment,
  handleBackfillPosterH3,
  type PosterDeploymentsEnv,
} from './handlers/poster-deployments';
import { handleAdminEventStats } from './handlers/event-stats';
import { handleAdminGetPosterCodes, handleAdminPutPosterCodes } from './handlers/poster-codes';
import { handleAdminPreEventActivity } from './handlers/pre-event-activity';
import { handleCrowdEntry, handleQrScan, type QrScanEnv } from './handlers/qr-scan';
import { bindCorsEnv, corsOrigin } from './lib/cors';
import { guardPublicReadOnly } from './lib/public-readonly';
import {
  FORM_EDGE_MAX,
  edgeCallerIp,
  edgeLimitResponse,
  isEdgeLimited,
} from './lib/edge-rate-limit';
import { assertRenderable, parseEventState } from './domain/event-state';
import { checkRateLimitAtomic } from './lib/rate-limit-atomic';
import {
  checkRateLimit,
  clientIp,
  rateLimitResponse,
  RATE_LIMIT_ADMIN_MAX,
  RATE_LIMIT_BATCH_MAX,
  RATE_LIMIT_MINT_MAX,
  RATE_LIMIT_REFEREE_MAX,
  RATE_LIMIT_MAX,
  RATE_LIMIT_FORM_MAX,
  bucketLimit,
  isBucketTripped,
  scanRateLimitBuckets,
  type RateLimitEntry,
  type RateLimitEnv,
} from './lib/rate-limit';
import {
  handleAdminUploadFile,
  handleGetUploadedFile,
  handleSponsorAssetUpload,
  type UploadEnv,
} from './handlers/upload';
import { handleDataSubjectErase, type DataSubjectEnv } from './handlers/data-subject';
import { handleDataSubjectExport } from './handlers/data-subject-export';
import {
  handleAdminMintSharedReportLink,
  handleGetSharedReport,
  handleBatchSharedReports,
  sharedReportBucketKey,
  type SharedReportReadEnv,
} from './handlers/shared-report-read';
import { errorLabel } from './lib/error-label';
import type { RequestMetricsEnv } from './lib/request-metrics';
import { linkOutSql } from './lib/event-settings';
import { eventPhaseOf } from './lib/event-enrich';

export type RouterEnv = PagesEnv &
  AdminEnv &
  FormsEnv &
  FormPagesEnv &
  SponsorsEnv &
  EventsEnv &
  AuditLogEnv &
  AuditHandlerEnv &
  QrVerifyEnv &
  MapsEnv &
  BigQueryHandlerEnv &
  PosterBundleEnv &
  PosterDeploymentsEnv &
  QrScanEnv &
  UploadEnv &
  DataSubjectEnv &
  SharedReportReadEnv &
  ShortlinkResolveEnv &
  CalendarEnv &
  AdminObjectScopeEnv &
  SponsorHomeEnv &
  VotingSwitchEnv &
  RequestMetricsEnv &
  RateLimitEnv & {
    WORKER_ENV?: string;
    WORKER_BUILD_VERSION?: string;
    // OSE-272: peppered SHA-256 input for SharedReport return-rate hashing.
    // Distinct secret from IP_HASH_PEPPER per Q1 ratified (separate peppers,
    // separate rotation cadences for independent blast radii). Read only by
    // src/lib/shared-report.ts (cron-only — Gate 4).
    ANON_ID_HASH_PEPPER?: string;
    // OSE-272 Session 5: HMAC-SHA256 signing secret for signed-link tokens
    // (bar/sponsor SharedReport read auth). Unset → all signed-link reads
    // are rejected (fail-safe).
    SHARED_REPORT_SIGNING_SECRET?: string;
    // OSE-272 Session 5: WKRP service-account bearer token for the batch
    // SharedReport endpoint. OSE-577: classified `cross_product` → fails closed
    // on the batch endpoint until join-risk controls (OCR-61/62, OW-112) ship.
    WKRP_SERVICE_TOKEN?: string;
    // OSE-577: internal-fleet batch consumer token (distinct CLASS from WKRP).
    // Anonymity-respecting in-fleet consumer → receives the full SharedReport.
    // Unset → no caller is granted internal-class access.
    OSE_INTERNAL_BATCH_TOKEN?: string;
    // Security cron — Linear integration (OSE-SEC-1)
    LINEAR_API_KEY?: string;
    LINEAR_TEAM_ID?: string;
    // Security cron — tunable alert thresholds
    AUTH_FAILURE_THRESHOLD?: string;
    RATE_LIMIT_TRIGGER_THRESHOLD?: string;
    ERROR_5XX_THRESHOLD_PCT?: string;
    // TL-018: ISO timestamp of the last FORMS_ENCRYPTION_KEY rotation.
    // Set this alongside the key whenever rotating; the security cron uses it
    // to alert when the key age exceeds the 90-day rotation window.
    FORMS_KEY_ROTATED_AT?: string;
    /**
     * OSE-1351 — scan_node_returns / anon_id_returns (empty since 0119,
     * OSE-2214) TTL retention window in
     * days, read by the scheduled `runScanReturnsRetention` job in
     * `lib/scan-returns-retention.ts`. Unset → uncapped. Since OSE-1659
     * wrangler.toml sets "365" in every env (the ose_anon cookie lifetime, the
     * Q3 bound in migrations/0031_create_anon_id_returns.sql); a test keeps it
     * set and at least 180. It is independent of the OSE-1350 data-subject
     * erasure path.
     */
    SCAN_RETURNS_RETENTION_DAYS?: string;
  };

/**
 * The rate limit every public form POST and the registration self-delete meet
 * first (OSE-552, OSE-1509): the edge layer, keyed per caller per event, then
 * the per-IP KV count across events. Both are sized so one person at ~5
 * requests a second is never refused. Returns the 429 to send, or null to go on.
 *
 * The KV count fails open, like the public-read limiter: KV takes about one
 * write a second per key, so a burst on one caller's bucket makes `put` throw.
 * Unguarded, that throw was a 500 (22 of 180 in T5 run 37098251345).
 */
async function formRouteLimit(
  request: Request,
  env: RouterEnv,
  eventId: string
): Promise<Response | null> {
  const ip = edgeCallerIp(request);
  if (
    ip &&
    (await isEdgeLimited(env.FORM_EDGE_LIMITER, `${ip}:${eventId}`, {
      binding: 'FORM_EDGE_LIMITER',
      workerEnv: env.WORKER_ENV,
    }))
  ) {
    return edgeLimitResponse(FORM_EDGE_MAX);
  }
  try {
    if (await checkRateLimit(env, clientIp(request), RATE_LIMIT_FORM_MAX)) {
      return rateLimitResponse(RATE_LIMIT_FORM_MAX);
    }
  } catch (err) {
    console.warn(
      JSON.stringify({
        type: 'FORM_RATE_LIMIT_FAIL_OPEN',
        error: errorLabel(err),
      })
    );
  }
  return null;
}

/**
 * Who × plan for an admin read (OSE-682, owner 2026-11-04): a platform admin
 * sees every event as paid, and the caller audits that read once the handler
 * has answered, with its real outcome; anyone else gets the events' real plans,
 * read once and failing closed. See lib/report-plan.ts.
 */
async function reportPlanFor(
  request: Request,
  env: RouterEnv
): Promise<{ plan: ReportPlan; platform: boolean }> {
  if (await isPlatformActor(request, env)) return { plan: FULL_PLAN, platform: true };
  return { plan: await readReportPlan(env.FORMS_DB), platform: false };
}

/**
 * A public page behind the per-caller page limit (OSE-2086, OSE ADR-038 D7).
 * A refused reader gets the wait page in their language, with a link back to
 * the page they asked for. `path` is that page without a language prefix.
 */
type PageLang = Parameters<typeof pageLimitResponse>[1];

function limitedPage<E>(
  scope: string,
  path: string,
  lang: PageLang | undefined,
  handler: (request: Request, env: E) => Promise<Response>
): (request: Request, env: E & PublicReadLimitEnv) => Promise<Response> {
  return publicPageLimited(scope, handler, (req) => pageLimitResponse(req, lang, path));
}

export async function route(
  request: Request,
  env: RouterEnv,
  ctx: ExecutionContext
): Promise<Response> {
  const url = new URL(request.url);
  const { pathname, method } = { pathname: url.pathname, method: request.method };
  // OSE-1417: the CORS allowlist depends on WORKER_ENV (staging origin only on staging).
  bindCorsEnv(request, env);

  // ── Audit helpers (OSE-212) ───────────────────────────────────────────────────
  const _ip = request.headers.get('CF-Connecting-IP') ?? undefined;
  // OSE-1801: this first read resolves the request's admin actor, and the answer
  // is kept for the whole request (auth/admin.ts extractAdminActor).
  const _actor = extractAdminActor(request, env);
  function _audit(
    reqId: string,
    action: string,
    outcome: 'success' | 'denied',
    resourceType?: string,
    resourceId?: string,
    brandId?: string | null,
    details?: Record<string, unknown>
  ): void {
    ctx.waitUntil(
      logAdminAction(env, {
        action,
        actor: _actor,
        resource_type: resourceType,
        resource_id: resourceId,
        request_id: reqId,
        outcome,
        ip: _ip,
        brand_id: brandId ?? null,
        ...(details ? { details } : {}),
      })
    );
  }

  /**
   * AUD-3 Phase B: the id a successful create returned, so its audit row can be
   * attributed to the new object's brand. Undefined when the body has none.
   */
  async function _createdId(res: Response): Promise<string | undefined> {
    if (res.status >= 400) return undefined;
    try {
      const body = (await res.clone().json()) as { id?: unknown };
      return typeof body.id === 'string' ? body.id : undefined;
    } catch {
      return undefined;
    }
  }

  /**
   * An admin mutation is audited as 'success' only when the handler accepted
   * it. A 4xx/5xx (validation 400, scoped 404, state-machine 409, D1 503) is
   * recorded as 'denied': the append-only log must never claim a write that
   * did not happen (same rule as UPDATE_EVENT, CCR-PR567 item 7).
   */
  /**
   * The reference a response carries is the one its audit row must hold, so a
   * support lookup by X-Request-Id finds the row (review 2026-11-04). A handler
   * that minted its own id keeps it; one that sent none gets `reqId`.
   */
  function _withReference(res: Response, reqId: string): { res: Response; ref: string } {
    const own = res.headers.get('X-Request-Id');
    if (own) return { res, ref: own };
    const headers = new Headers(res.headers);
    headers.set('X-Request-Id', reqId);
    return {
      res: new Response(res.body, { status: res.status, statusText: res.statusText, headers }),
      ref: reqId,
    };
  }

  function _auditOutcome(res: Response): 'success' | 'denied' {
    return res.status < 400 ? 'success' : 'denied';
  }

  /**
   * AUD-3 (OSE-1447): platform-owned routes are key-actor only. Call after
   * requireAdmin; a refusal is audited and answered with the router's own 404.
   */
  async function _platformOnly(reqId: string): Promise<Response | null> {
    const off = await requirePlatformScope(request, env);
    if (off) _audit(reqId, 'PLATFORM_SCOPE_DENIED', 'denied', 'platform', pathname);
    return off;
  }

  // ── HTTPS redirect ──────────────────────────────────────────────────────
  // Use 308 (Permanent Redirect) to preserve the HTTP method across the upgrade.
  // 301 historically causes POST→GET downgrade; 308 guarantees method preservation.
  // Loopback hosts are exempt so `wrangler dev` (plain HTTP on localhost) is
  // reachable in a browser; this never affects production, which is never loopback.
  const isLoopbackHost =
    url.hostname === 'localhost' || url.hostname === '127.0.0.1' || url.hostname === '[::1]';
  if (url.protocol === 'http:' && !isLoopbackHost) {
    url.protocol = 'https:';
    return Response.redirect(url.toString(), 308);
  }

  // ── OIDC well-known endpoints (for GCP Workload Identity Federation) ──────────
  if (method === 'GET' && pathname === '/.well-known/openid-configuration') {
    const issuer =
      (env as { WIF_ISSUER?: string }).WIF_ISSUER?.trim() ?? 'https://oursharedevents.workers.dev';
    return Response.json({
      issuer,
      jwks_uri: `${issuer}/.well-known/jwks.json`,
      response_types_supported: ['id_token'],
      subject_types_supported: ['public'],
      id_token_signing_alg_values_supported: ['RS256'],
    });
  }

  if (method === 'GET' && pathname === '/.well-known/jwks.json') {
    const jwks = (env as { WIF_PUBLIC_JWKS?: string }).WIF_PUBLIC_JWKS ?? '{"keys":[]}';
    return new Response(jwks, {
      headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=3600' },
    });
  }

  // ── Public read-only guard (OSE-214) ─────────────────────────────────────
  const readOnlyBlock = guardPublicReadOnly(method, pathname);
  if (readOnlyBlock) return readOnlyBlock;

  // ── CORS preflight ────────────────────────────────────────────────────────
  if (method === 'OPTIONS') {
    const origin = corsOrigin(request);
    return new Response(null, {
      status: 204,
      headers: {
        ...(origin ? { 'Access-Control-Allow-Origin': origin } : {}),
        'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
        'Access-Control-Allow-Headers': 'Authorization, Content-Type',
        'Access-Control-Max-Age': '86400',
        Vary: 'Origin',
      },
    });
  }

  // ── Health ─────────────────────────────────────────────────────────────────
  // ── QR scan ingestion (OSE-625) — `/q/<qr_token>` ─────────────────────────
  // PUBLIC route. Records an anonymous scan row and 302-redirects to the event
  // page with ?type=<form>&deployment=<id> so the CTA can continue to the
  // attributed form. qr_token starts with 'qrt_' (distinguishes from /s/
  // shortlink codes). Set-Cookie for anon_id if the visitor is new.
  // GET /q/crowd/:eventId: the Online Pick's way in (ADR-040 decision 13).
  // Before the poster scan below, which would read "crowd/…" as a token.
  const crowdEntryMatch = pathname.match(/^\/q\/crowd\/([^/]+)$/);
  if (crowdEntryMatch && method === 'GET') {
    if (await isPublicReadLimited(request, env, 'crowd-entry')) return publicReadLimitResponse();
    return handleCrowdEntry(request, env, crowdEntryMatch[1], ctx);
  }
  if (pathname.startsWith('/q/') && method === 'GET') {
    const qrToken = pathname.slice('/q/'.length);
    // Limited per caller (OSE-1496): past the limit the visitor is still sent
    // on and the scan is not counted. Never a 429 on a poster link.
    return publicCountLimited('qr-scan', (req, e: typeof env, countable) =>
      handleQrScan(req, e, qrToken, countable, ctx)
    )(request, env);
  }

  // ── Language-prefixed pages (OSE-1761) — `/es/events/<id>`, `/es/e/<code>`,
  // and (OSE-1762) the landing `/es/` and the list `/es/events` ──
  // The visitor's explicit choice, and it beats Accept-Language. Only a page on
  // the language layer is matched here (lib/i18n/path-prefix.ts); every other
  // path under a prefix, and any prefix that is not a listed language, matches no
  // route below and gets the ordinary 404. So a prefix never reaches admin, API,
  // /q, /s or any other short link, and the admin write guard (non-GET only) and
  // the Access check are not in its path. The language is read from the path and
  // forgotten: no cookie, nothing stored.
  const langPrefix = method === 'GET' || method === 'HEAD' ? parseLangPrefix(pathname) : null;
  if (langPrefix) {
    const page = matchLanguagePage(langPrefix.rest);
    if (page?.kind === 'event') {
      // OSE-2086: the same scope as the bare event page.
      return limitedPage('event-page', langPrefix.rest, langPrefix.lang, (req, e: typeof env) =>
        handlePublicEventPage(req, e, page.id, page.name, langPrefix.lang)
      )(request, env);
    }
    if (page?.kind === 'form') {
      // OSE-1850: the same form page as /events/<id>/<screen>, in the path's
      // language. The form still posts to the unprefixed API, which stores
      // nothing about the language.
      return limitedPage('form-page', langPrefix.rest, langPrefix.lang, (req, e: typeof env) =>
        handleFormPage(req, e, page.id, 1, page.screen, langPrefix.lang)
      )(request, env);
    }
    if (page?.kind === 'landing') {
      // OSE-1986: the same scope as the bare landing, so a prefix is no second
      // allowance.
      return publicPageLimited(
        'landing',
        (req, e: typeof env) => handleLandingPage(e, ctx, req, langPrefix.lang),
        (req) => pageLimitResponse(req, langPrefix.lang, '/')
      )(request, env);
    }
    if (page?.kind === 'map') {
      // OSE-1990: the map's own address under a prefix, in the landing's scope.
      return publicPageLimited(
        'landing',
        (req, e: typeof env) => handleLandingPage(e, ctx, req, langPrefix.lang, { mapFirst: true }),
        (req) => pageLimitResponse(req, langPrefix.lang, '/map')
      )(request, env);
    }
    if (page?.kind === 'events') {
      return publicPageLimited(
        'events-page',
        (req, e: typeof env) => handlePublicPage(e, ctx, req, langPrefix.lang),
        (req) => pageLimitResponse(req, langPrefix.lang, '/events')
      )(request, env);
    }
    if (page?.kind === 'sponsor') {
      // The same card as /sponsors/<id>, in the path's language. The handler
      // keeps its own public read limit, so a prefix is no second allowance.
      return handleSponsorCardPage(request, env, page.id, langPrefix.lang);
    }
    if (page?.kind === 'competition' && method === 'GET') {
      // OSE-2257: the same league page as /competitions/<id>, in the path's
      // language, in the same rate-limit scope, so a prefix is no second allowance.
      if (await isPublicReadLimited(request, env, 'competition-page')) {
        return pageLimitResponse(request, langPrefix.lang, langPrefix.rest);
      }
      return handleCompetitionPage(request, env, page.id, langPrefix.lang);
    }
    if (page?.kind === 'share') {
      // The same count and per-caller limit as /e/<code>: a share open, what + when.
      return publicCountLimited('event-code-share', (req, e: typeof env, countable) =>
        handleEventCodeResolve(req, e, 'share', page.code, countable, langPrefix.lang)
      )(request, env);
    }
  }

  // ── Event codes (OSE-1684) — `/e|p|tv|r|c/<code>` ────────────────────────
  // PUBLIC: a TV and a passer-by cannot sign in. One code per event, a prefix
  // per screen. An open of a shared link (/e/ /p/ /r/ /c/) is counted in
  // share_opens_daily (what + when, never who) inside the same per-caller count
  // limit as /s/; the handler counts only a GET by a person, of a public event.
  // /tv/ is typed on the TV, not shared, so it only takes the public read limit.
  // `/tv` alone is still the display alias.
  const eventCodeMatch = pathname.match(/^\/(e|p|tv|r|c)\/([^/]{1,40})$/);
  if (eventCodeMatch && (method === 'GET' || method === 'HEAD')) {
    const screen = (Object.keys(EVENT_CODE_SCREENS) as EventCodeScreen[]).find(
      (k) => EVENT_CODE_SCREENS[k] === eventCodeMatch[1]
    )!;
    const raw = eventCodeMatch[2];
    if (screen === 'tv') {
      return publicReadLimited('event-code', (req, e: typeof env) =>
        handleEventCodeResolve(req, e, screen, raw)
      )(request, env);
    }
    return publicCountLimited('event-code-share', (req, e: typeof env, countable) =>
      handleEventCodeResolve(req, e, screen, raw, countable)
    )(request, env);
  }

  // ── Shortlink resolver (OSE-240) — `/s/<code>` ────────────────────────────
  // PUBLIC route. NO auth. Anonymity-principle compliant: counter +
  // last_clicked_at increments only; no IP, no anon_id, no session.
  // Matched FIRST so /s/ never collides with longer prefixes downstream.
  if (pathname.startsWith('/s/') && method === 'GET') {
    const code = pathname.slice('/s/'.length);
    // Limited per caller (OSE-1496): past the limit the link still redirects
    // and the click is not counted.
    return publicCountLimited('shortlink', (req, e: typeof env, countable) =>
      handleShortlinkResolve(req, e, code, countable)
    )(request, env);
  }

  // OSE default event card image — static, same-origin, locked down.
  if (pathname === EVENT_DEFAULT_THUMB_PATH && method === 'GET') {
    return eventDefaultThumbResponse();
  }
  // OSE default sponsor image (0083) — static, same-origin, locked down.
  if (pathname === SPONSOR_DEFAULT_LOGO_PATH && method === 'GET') {
    return sponsorDefaultLogoResponse();
  }
  // The flag or letter badge beside a language's name — static, same-origin.
  if (method === 'GET' && pathname.startsWith('/flags/')) {
    const flagLang = flagLangFromPath(pathname);
    if (flagLang) return languageFlagResponse(flagLang);
  }

  if (pathname === '/ui.css') {
    // serveCss() comes from @ocr/ui (cross-package), so harden its response
    // here: add nosniff (DAST rule 10021) and the cross-cutting isolation
    // headers so the stylesheet loads under the pages' COEP require-corp and
    // the DAST can gate on 90004. CSP/content-type from @ocr/ui are preserved.
    //
    // Cache (OSE-1398): the href never changes, so @ocr/ui's 24h max-age would
    // pair new HTML with stale CSS for a day after every .ocr-hub-ref bump.
    // Revalidate instead: a strong ETag over the stylesheet bytes, 304 when
    // the browser already holds them.
    const cssRes = serveCss();
    const css = await cssRes.text();
    const etag = await uiCssEtag(css);
    const cssHeaders = new Headers(cssRes.headers);
    cssHeaders.set('X-Content-Type-Options', 'nosniff');
    cssHeaders.set('Cache-Control', 'public, max-age=0, must-revalidate');
    cssHeaders.set('ETag', etag);
    for (const [k, v] of Object.entries(HARDENING_HEADERS)) cssHeaders.set(k, v);
    if (request.headers.get('If-None-Match') === etag) {
      return new Response(null, { status: 304, headers: cssHeaders });
    }
    return new Response(css, { status: cssRes.status, headers: cssHeaders });
  }

  // The toast script (OSE-1564): how admin and sponsor home say an action
  // worked or failed. Same-origin and external, so the pages' CSP
  // (script-src 'self' plus a nonce) allows it unchanged. serveToastJs() sets
  // the type, nosniff, no-cache and the ETag, and answers 304 itself; the
  // isolation headers are added here, as for /ui.css, so the script loads
  // under the pages' COEP require-corp.
  if (pathname === '/ui-toast.js' && (method === 'GET' || method === 'HEAD')) {
    const jsRes = serveToastJs(request);
    const jsHeaders = new Headers(jsRes.headers);
    for (const [k, v] of Object.entries(HARDENING_HEADERS)) jsHeaders.set(k, v);
    return new Response(jsRes.body, { status: jsRes.status, headers: jsHeaders });
  }

  if (pathname === '/ui-preview') {
    return handleUiPreview();
  }

  // ── Demo Site — permanent reference installation (OSE-605, thin slice) ─────
  // PUBLIC, no auth. Front door + three standing tier sites rendering the same
  // mock dataset at three depths. Depth is render-side only (SR-25 respected).
  if (pathname === '/demo' && method === 'GET') {
    return handleDemoIndex();
  }
  if (pathname === '/demo/bocce' && method === 'GET') {
    return handleBocceDemo('co');
  }
  const bocceMatch = pathname.match(/^\/demo\/bocce\/([^/]+)$/);
  if (bocceMatch && method === 'GET') {
    return handleBocceDemo(bocceMatch[1]);
  }
  if (pathname === '/demo/hosts' && method === 'GET') {
    return handleHostsDemo(null);
  }
  const hostsMatch = pathname.match(/^\/demo\/hosts\/([^/]+)$/);
  if (hostsMatch && method === 'GET') {
    return handleHostsDemo(hostsMatch[1]);
  }
  const demoSiteMatch = pathname.match(/^\/demo\/([^/]+)$/);
  if (demoSiteMatch && method === 'GET') {
    return handleDemoSite(demoSiteMatch[1]);
  }

  // ── Crawl policy — robots.txt + sitemap.xml (lib/crawl-policy) ───────────
  if (pathname === '/robots.txt' && (method === 'GET' || method === 'HEAD')) {
    // OSE-2086: where a site is indexable this lists events from D1, so it
    // takes the public-read default, as the sitemap does.
    return publicReadLimited('robots', async (req, e: typeof env) => handleRobotsTxt(req, e))(
      request,
      env
    );
  }
  if (pathname === '/sitemap.xml' && (method === 'GET' || method === 'HEAD')) {
    // Reads D1 (every published event id), so it takes the public-read default.
    return publicReadLimited('sitemap', handleSitemapXml)(request, env);
  }

  if (pathname === '/health' || pathname === '/api/status') {
    // OSE-2086: it pings D1 on every request. The page number (600 a minute),
    // not the API's, so a monitor and a deploy check behind one address are not
    // refused; past it the answer is the API's JSON 429.
    return publicPageLimited(
      'health',
      (_req, e: typeof env) => handleHealth(e),
      () => publicReadLimitResponse()
    )(request, env);
  }

  // ── UEC code resolution (OSE-320) — public, no auth ─────────────────────
  // GET /api/v2/uec/resolve?code=<id|label> — returns canonical UEC metadata
  // + a QR data URI for the code's url_path. Reads from the OSE-consumed
  // copy of the brain UEC artifact (src/lib/uec/). Anonymity-principle
  // compliant: stateless, no tracking, deterministic.
  //
  // UEC is the semantic-category contract for ANY URL the platform emits
  // — QR codes, shortlinks, deep links, sponsor placements. This endpoint
  // resolves the code → metadata + renderable QR; future endpoints in the
  // /api/v2/uec/* family will serve shortlink-creation and other surfaces.
  if (pathname === '/api/v2/uec/resolve' && method === 'GET') {
    return handleUecResolve(request);
  }

  // ── CF Access JWT pre-flight (OSE-573) ────────────────────────────────────
  // Verify the cryptographic signature of any CF Access JWT present on the
  // request BEFORE any route handler reads its claims. This closes the gap
  // where requireAdmin decoded-without-verifying; any forged token is rejected
  // here, once, rather than per-callsite.
  //
  // Skip when CF_ACCESS_TEAM_DOMAIN is not configured (local dev / CI with
  // ALLOW_ADMIN_KEY_FALLBACK or ALLOW_OCR_INTERNAL — those paths carry no JWT).
  const _cfJwt = request.headers.get('Cf-Access-Jwt-Assertion');
  if (_cfJwt && (env as AdminEnv).CF_ACCESS_TEAM_DOMAIN) {
    // `request` lets requireAdmin reuse this signature verdict (one RSA pass
    // per admin request); its own aud/iss/exp checks still run.
    // OSE-1801: the audience is pinned here too, so the object-scope guard below
    // never scopes an identity minted for another Access app of the same team.
    const _jwtResult = await verifyCfAccessJWT(
      _cfJwt,
      (env as AdminEnv).CF_ACCESS_TEAM_DOMAIN as string,
      { request, expectedAud: (env as AdminEnv).CF_ACCESS_AUD?.trim() || undefined }
    );
    if (!_jwtResult.valid) {
      // OSE-1801: say which check refused the token (reason code only; the token
      // and its claims are never logged or echoed).
      const reason = _jwtResult.reason;
      // One reference in the log line, the body and the header, so a refusal
      // can be found in the logs from the response (runbook).
      const reqId = crypto.randomUUID?.() ?? `req-${Date.now()}`;
      logJwtRefused(reason, 'preflight', env as AdminEnv, reqId);
      return new Response(
        JSON.stringify({
          ok: false,
          status: 401,
          code: 'INVALID_JWT',
          reason,
          error: 'The Access token was refused (' + reason + ')',
          requestId: reqId,
        }),
        {
          status: 401,
          headers: { 'Content-Type': 'application/json', 'X-Request-Id': reqId },
        }
      );
    }
  }

  // ── Admin route rate limit pre-flight (OSE-576) ────────────────────────────
  // Rate-limit admin-path requests by client IP. It runs AFTER the JWT pre-flight
  // above, which is deliberate: the pre-flight must see the same clock as the
  // actor read at route() entry (OSE-1801). requireAdmin also refuses an identity
  // that is not the pinned actor, so moving this block is safe but not needed.
  // tests/e2e/0-architecture/admin-guard-order.invariant.spec.ts pins the order.
  // Applies to any /admin or /api/v2/admin/* request in production only — skip
  // in test/staging to avoid exhausting the limit during automated test suites.
  if (
    env.RATE_LIMIT_KV &&
    env.WORKER_ENV === 'production' &&
    (pathname.startsWith('/api/v2/admin') || pathname === '/admin' || pathname === '/manage')
  ) {
    const adminKey = `admin:${clientIp(request)}`;
    if (await checkRateLimit(env, adminKey, RATE_LIMIT_ADMIN_MAX)) {
      return rateLimitResponse();
    }
  }

  // ── Admin write guard: cross-site requests and non-JSON bodies ─────────────
  //
  // A signed-in admin's browser attaches the Access cookie to any request to
  // this host, whichever site asked for it. So every admin request that is not
  // GET/HEAD/OPTIONS must say it came from this origin (Sec-Fetch-Site, or
  // Origin for an older browser), or come from automation holding a key
  // header; and a body must be declared as JSON. One guard, here, ahead of
  // every admin route below, so a route added later is covered without its
  // author doing anything. The rule and its exemptions: lib/admin-write-guard.ts.
  // Proof that every requireAdmin route is behind it:
  // tests/admin-write-guard.derived.spec.ts.
  const adminWriteRefused = adminWriteRefusal(request, env, url);
  if (adminWriteRefused) {
    const reqId = crypto.randomUUID?.() ?? `req-${Date.now()}`;
    console.warn(
      JSON.stringify({
        event: 'ADMIN_WRITE_REFUSED',
        kind: adminWriteRefused.kind,
        reason: adminWriteRefused.reason,
        method,
        path: pathname,
        request_id: reqId,
      })
    );
    _audit(reqId, 'ADMIN_WRITE_REFUSED', 'denied', adminWriteRefused.kind, pathname);
    return adminWriteRefusalResponse(adminWriteRefused, reqId);
  }

  // ── Admin OBJECT-level brand scope (OSE-1080, #9 tenant_isolation) ─────────
  //
  // Brand scoping used to stop at the LIST endpoints: every admin path that
  // addresses ONE object by id (PUT /admin/events/:id, /stats, /verify-qr,
  // /backup, /uploads, /poster-deployments, /flags/:key, /forms/*,
  // /shared-report/mint-link, /admin/poster-deployments/:id) took the id
  // straight to SQL, so a brand-A operator who knew a brand-B id could read AND
  // mutate it. One guard here — the single dispatch point — proves the target
  // object's brand_id is inside the caller's server-derived scope before ANY of
  // those handlers runs, and covers sub-routes added later for free.
  //
  // Placed after the CF Access JWT signature pre-flight (a forged token is
  // rejected before its claims are read) and before the first admin route, but
  // it stays silent for a caller with no verified admin identity so each route's
  // own requireAdmin still owns the 401 + audit-denied path. Scoped miss = 404,
  // never 403 — a 403 would confirm the id exists. See lib/admin-object-scope.ts.
  const objectScopeDeny = await guardAdminObjectScope(request, env, pathname);
  if (objectScopeDeny) return objectScopeDeny;

  // ── Admin routes (auth-gated) ──────────────────────────────────────────────
  //
  // R-001 fix (2026-05-15) — HTML GET /admin must return an HTML sign-in
  // page when unauthenticated, not the JSON 401 from requireAdmin. The
  // JSON dump was the literal first-touch experience for any prospect
  // clicking "Admin" from the landing nav.
  //
  // Logic: if the client accepts text/html (browsers do; API clients
  // rarely send Accept:text/html for JSON endpoints), render the HTML
  // sign-in page on auth fail. Otherwise fall through to the JSON 401
  // so machine consumers (curl, scripts, CI) still get a structured
  // response.
  //
  // EDGE-LAYER NOTE (2026-05-18, OSE-338) — On staging (and prod),
  // Cloudflare Access fronts /admin, /manage, /dashboard, /create, and
  // /api/v2/admin/* at the network edge. Unauthenticated requests are
  // redirected (302 → CF Access login at mzdano.cloudflareaccess.com)
  // BEFORE reaching the worker, so this `handleAdminSignInPage`
  // 401 path is effectively shadowed on those environments. The worker
  // remains the contract owner for local dev + any environment without
  // CF Access in front. Postman ose-pages.json OSE-R-001 tests assert
  // the unified contract — "unauthenticated request is blocked,
  // dashboard HTML is never served" — and accept either CF Access
  // 302/200 OR worker 401 as satisfying that contract.
  if (pathname === '/admin' && method === 'GET') {
    const deny = await requireAdmin(request, env, crypto.randomUUID?.() ?? `req-${Date.now()}`);
    if (deny) {
      const accept = request.headers.get('Accept') ?? '';
      if (accept.includes('text/html')) {
        return handleAdminSignInPage(env);
      }
      return deny;
    }
    return handleAdminPage(env);
  }

  if (pathname === '/api/v2/admin/events' && method === 'GET') {
    const deny = await requireAdmin(request, env, crypto.randomUUID?.() ?? `req-${Date.now()}`);
    if (deny) return deny;
    return handleAdminListEvents(request, env);
  }

  // GET /api/v2/admin/event-templates — OSE-868: expose the seeded event
  // templates so the launch wizard's picker reads real D1 rows (default_sections
  // and all) instead of a hardcoded list. Read-only, admin-gated, no audit.
  if (pathname === '/api/v2/admin/event-templates' && method === 'GET') {
    const deny = await requireAdmin(request, env, crypto.randomUUID?.() ?? `req-${Date.now()}`);
    if (deny) return deny;
    return handleAdminListEventTemplates(request, env);
  }

  // GET /api/v2/admin/event-types — OSE-1344: the Category → Type catalog
  // (event_type_category_registry ⟶ event_type_registry) behind the Create
  // Event picker. Read-only, admin-gated, no audit — same posture as templates.
  if (pathname === '/api/v2/admin/event-types' && method === 'GET') {
    const deny = await requireAdmin(request, env, crypto.randomUUID?.() ?? `req-${Date.now()}`);
    if (deny) return deny;
    return handleAdminListEventTypes(request, env);
  }

  // POST /api/v2/admin/zip-suggest — W1 (OSE-2095): the wizard's ZIP fill-in.
  // Admin-gated; a POST so a typed address stays out of URLs and logs.
  if (pathname === '/api/v2/admin/zip-suggest' && method === 'POST') {
    const deny = await requireAdmin(request, env, crypto.randomUUID?.() ?? `req-${Date.now()}`);
    if (deny) return deny;
    return handleAdminZipSuggest(request);
  }

  if (pathname === '/api/v2/admin/events' && method === 'POST') {
    const reqId = crypto.randomUUID?.() ?? `req-${Date.now()}`;
    const deny = await requireAdmin(request, env, reqId);
    if (deny) {
      _audit(reqId, 'CREATE_EVENT', 'denied', 'event');
      return deny;
    }
    const response = await handleCreateEvent(request, env);
    const outcome = _auditOutcome(response);
    _audit(reqId, 'CREATE_EVENT', outcome, 'event', await _createdId(response));
    return response;
  }

  // GET/PUT /api/v2/admin/addons — OSE-2232. A brand's paid add-ons (today
  // 'skins': any look other than the standard skin). Platform only; every PUT
  // is audited, refusals included.
  if (pathname === '/api/v2/admin/addons' && (method === 'GET' || method === 'PUT')) {
    const reqId = crypto.randomUUID?.() ?? `req-${Date.now()}`;
    const deny = await requireAdmin(request, env, reqId);
    if (deny) {
      if (method === 'PUT') _audit(reqId, 'ADDON_SET', 'denied', 'platform', pathname);
      return deny;
    }
    const offPlatform = await _platformOnly(reqId);
    if (offPlatform) {
      if (method === 'PUT') _audit(reqId, 'ADDON_SET', 'denied', 'platform', pathname);
      return offPlatform;
    }
    const res = await handleAdminAddons(request, env);
    if (method === 'PUT') _audit(reqId, 'ADDON_SET', _auditOutcome(res), 'platform', pathname);
    return res;
  }

  // GET/PUT /api/v2/admin/vetting — owner 2026-11-28. Which capabilities the
  // company has vetted a brand for (today 'link_out'). Platform only; a refusal
  // is audited here, and each change is audited with what changed by the handler.
  if (pathname === '/api/v2/admin/vetting' && (method === 'GET' || method === 'PUT')) {
    const reqId = crypto.randomUUID?.() ?? `req-${Date.now()}`;
    const deny = await requireAdmin(request, env, reqId);
    if (deny) {
      if (method === 'PUT') _audit(reqId, 'BRAND_VETTING_SET', 'denied', 'platform', pathname);
      return deny;
    }
    const offPlatform = await _platformOnly(reqId);
    if (offPlatform) {
      if (method === 'PUT') _audit(reqId, 'BRAND_VETTING_SET', 'denied', 'platform', pathname);
      return offPlatform;
    }
    const res = await handleAdminVetting(request, env, _actor, reqId);
    if (method === 'PUT' && res.status !== 200) {
      _audit(reqId, 'BRAND_VETTING_SET', _auditOutcome(res), 'platform', pathname);
    }
    return res;
  }

  // POST /api/v2/admin/events/backfill-h3-cells — OSE-489 one-shot H3 backfill
  if (pathname === '/api/v2/admin/events/backfill-h3-cells' && method === 'POST') {
    const reqId = crypto.randomUUID?.() ?? `req-${Date.now()}`;
    const deny = await requireAdmin(request, env, reqId);
    if (deny) return deny;
    const offPlatform = await _platformOnly(reqId);
    if (offPlatform) return offPlatform;
    return handleBackfillH3Cells(request, env);
  }

  // /api/v2/admin/venues/** — OSE-2221. A venue is reached by id only by its
  // owner (the handler proves the owner brand is in scope; a miss is 404).
  // Writes are audited against the venue, so the row carries its brand.
  const _venueCall = async (
    reqId: string,
    deny: Response | null,
    action: string | null,
    target: string | undefined,
    run: () => Promise<Response>
  ): Promise<Response> => {
    if (deny) {
      if (action) _audit(reqId, action, 'denied', 'venue', target);
      return deny;
    }
    const res = await run();
    if (action) {
      const outcome = _auditOutcome(res);
      let id = target;
      if (!id && outcome === 'success') {
        const body = (await res
          .clone()
          .json()
          .catch(() => null)) as { id?: unknown } | null;
        if (typeof body?.id === 'string') id = body.id;
      }
      // A room-limit change keeps its old and new values (OSE-2234, CCR loop 4).
      let details: Record<string, unknown> | undefined;
      if (action === 'SET_VENUE_ROOM_CEILING' && outcome === 'success') {
        const b = (await res
          .clone()
          .json()
          .catch(() => null)) as {
          room_kind?: unknown;
          room_cap?: unknown;
          was?: unknown;
        } | null;
        if (b) details = { room_kind: b.room_kind, room_cap: b.room_cap, was: b.was };
      }
      _audit(reqId, action, outcome, 'venue', id, undefined, details);
    }
    return res;
  };
  if (pathname === '/api/v2/admin/venues' && (method === 'GET' || method === 'POST')) {
    const reqId = crypto.randomUUID?.() ?? `req-${Date.now()}`;
    const deny = await requireAdmin(request, env, reqId);
    return method === 'POST'
      ? _venueCall(reqId, deny, 'CREATE_VENUE', undefined, () => handleCreateVenue(request, env))
      : _venueCall(reqId, deny, null, undefined, () => handleListVenues(request, env));
  }
  const venueOperatorsMatch = pathname.match(/^\/api\/v2\/admin\/venues\/([^/]+)\/operators$/);
  if (venueOperatorsMatch && method === 'PUT') {
    const reqId = crypto.randomUUID?.() ?? `req-${Date.now()}`;
    const deny = await requireAdmin(request, env, reqId);
    const id = venueOperatorsMatch[1];
    return _venueCall(reqId, deny, 'LIST_VENUE_OPERATOR', id, () =>
      handlePutVenueOperator(request, env, id)
    );
  }
  const venueOperatorMatch = pathname.match(
    /^\/api\/v2\/admin\/venues\/([^/]+)\/operators\/([^/]+)$/
  );
  if (venueOperatorMatch && method === 'DELETE') {
    const reqId = crypto.randomUUID?.() ?? `req-${Date.now()}`;
    const deny = await requireAdmin(request, env, reqId);
    const [, id, brand] = venueOperatorMatch;
    return _venueCall(reqId, deny, 'UNLIST_VENUE_OPERATOR', id, () =>
      handleDeleteVenueOperator(request, env, id, brand)
    );
  }
  // PUT /api/v2/admin/venues/:id/room-ceiling — OSE-2234 (owner, 2026-11-26): a
  // ceiling on a voting room size that no host sets. Platform admins only; any
  // other caller gets the 404 of a route that does not exist.
  const venueCeilingMatch = pathname.match(/^\/api\/v2\/admin\/venues\/([^/]+)\/room-ceiling$/);
  if (venueCeilingMatch && method === 'PUT') {
    const reqId = crypto.randomUUID?.() ?? `req-${Date.now()}`;
    const deny =
      (await requireAdmin(request, env, reqId)) ?? (await requirePlatformScope(request, env));
    const id = venueCeilingMatch[1];
    return _venueCall(reqId, deny, 'SET_VENUE_ROOM_CEILING', id, () =>
      handlePutVenueRoomCeiling(request, env, id)
    );
  }
  const venueRollupMatch = pathname.match(/^\/api\/v2\/admin\/venues\/([^/]+)\/rollup$/);
  if (venueRollupMatch && method === 'GET') {
    const reqId = crypto.randomUUID?.() ?? `req-${Date.now()}`;
    const deny = await requireAdmin(request, env, reqId);
    const id = venueRollupMatch[1];
    return _venueCall(reqId, deny, null, id, () => handleVenueRollup(request, env, id));
  }

  // /api/v2/admin/brands/:brand/family-report — OSE-2241. The parent company's
  // one report over every venture below it. The handler reads a brand only
  // when it is in the caller's scope (a miss is 404). Minting a link is audited.
  const familyReportMatch = pathname.match(/^\/api\/v2\/admin\/brands\/([^/]+)\/family-report$/);
  if (familyReportMatch && method === 'GET') {
    const reqId = crypto.randomUUID?.() ?? `req-${Date.now()}`;
    const deny = await requireAdmin(request, env, reqId);
    if (deny) return deny;
    return handleAdminFamilyReport(request, env, familyReportMatch[1]);
  }
  const familyLinkMatch = pathname.match(
    /^\/api\/v2\/admin\/brands\/([^/]+)\/family-report\/mint-link$/
  );
  if (familyLinkMatch && method === 'POST') {
    const brand = familyLinkMatch[1];
    if (env.RATE_LIMIT_KV) {
      const key = `family-mint:${clientIp(request)}:${brand}`;
      if (await checkRateLimit(env, key, RATE_LIMIT_MINT_MAX)) return rateLimitResponse();
    }
    const reqId = crypto.randomUUID?.() ?? `req-${Date.now()}`;
    const deny = await requireAdmin(request, env, reqId);
    if (deny) {
      _audit(reqId, 'MINT_FAMILY_REPORT_LINK', 'denied', 'brand', brand);
      return deny;
    }
    const res = await handleAdminMintFamilyLink(request, env, brand);
    _audit(
      reqId,
      'MINT_FAMILY_REPORT_LINK',
      _auditOutcome(res),
      'brand',
      brand,
      res.ok ? brand : null
    );
    return res;
  }

  // PUT /api/v2/admin/events/:id/venue — OSE-2221. The event is brand-scoped by
  // guardAdminObjectScope above; the handler checks the venue lists its brand.
  const eventVenueMatch = pathname.match(/^\/api\/v2\/admin\/events\/([^/]+)\/venue$/);
  if (eventVenueMatch && method === 'PUT') {
    const reqId = crypto.randomUUID?.() ?? `req-${Date.now()}`;
    const deny = await requireAdmin(request, env, reqId);
    if (deny) {
      _audit(reqId, 'SET_EVENT_VENUE', 'denied', 'event', eventVenueMatch[1]);
      return deny;
    }
    const res = await handleSetEventVenue(request, env, eventVenueMatch[1]);
    _audit(reqId, 'SET_EVENT_VENUE', _auditOutcome(res), 'event', eventVenueMatch[1]);
    return res;
  }

  // GET /api/v2/admin/dashboards/{operations,corridor} — OSE-1468 governed
  // dashboards. Brand scope is resolved inside the handler (server-derived, #9).
  if (
    (pathname === '/api/v2/admin/dashboards/operations' ||
      pathname === '/api/v2/admin/dashboards/corridor') &&
    method === 'GET'
  ) {
    const reqId = crypto.randomUUID?.() ?? `req-${Date.now()}`;
    const deny = await requireAdmin(request, env, reqId);
    if (deny) return deny;
    if (pathname.endsWith('/operations')) return handleOperationsDashboard(request, env);
    const who = await reportPlanFor(request, env);
    const res = await handleCorridorDashboard(request, env, who.plan);
    if (who.platform) {
      // The brand comes from the scope the handler validated and served, never
      // from ?brand_id= (an untrusted tenant id); a refused read names no tenant.
      const outcome = _auditOutcome(res);
      let served: string[] = [];
      if (outcome === 'success') {
        const body = (await res
          .clone()
          .json()
          .catch(() => null)) as { scope?: { brands?: unknown } } | null;
        const brands = body?.scope?.brands;
        if (Array.isArray(brands))
          served = brands.filter((b): b is string => typeof b === 'string');
      }
      const ref = _withReference(res, reqId);
      _audit(
        ref.ref,
        'READ_PAST_PLAN',
        outcome,
        'corridor',
        served.length ? served.join(',') : 'refused',
        served.length === 1 ? served[0] : null
      );
      return ref.res;
    }
    return res;
  }

  // GET /api/v2/admin/events/portfolio-rollup — OSE-669 brand-scoped rollup strip.
  // Exact match placed BEFORE the /:id matcher so "portfolio-rollup" is never
  // parsed as an event id.
  if (pathname === '/api/v2/admin/events/portfolio-rollup' && method === 'GET') {
    const deny = await requireAdmin(request, env, crypto.randomUUID?.() ?? `req-${Date.now()}`);
    if (deny) return deny;
    return handlePortfolioRollup(request, env);
  }

  // GET /api/v2/admin/events/:id/preview — OSE-1355 draft preview (HTML).
  // Under /api/v2/admin/* on purpose: Cloudflare Access fronts it at the edge,
  // guardAdminObjectScope (above) 404s a cross-brand id, and requireAdmin owns
  // the 401 here. A browser with no session gets the sign-in page, not JSON.
  const adminEventPreviewMatch = pathname.match(/^\/api\/v2\/admin\/events\/([^/]+)\/preview$/);
  if (adminEventPreviewMatch && method === 'GET') {
    const deny = await requireAdmin(request, env, crypto.randomUUID?.() ?? `req-${Date.now()}`);
    if (deny) {
      if ((request.headers.get('Accept') ?? '').includes('text/html')) {
        return handleAdminSignInPage(env);
      }
      return deny;
    }
    return handleAdminEventPreviewPage(request, env, adminEventPreviewMatch[1]);
  }

  // GET /api/v2/admin/events/:id/poster-preview — the real poster for a draft
  // (HTML), same gating as /preview above. Its data comes from the admin
  // poster-bundle below, so a draft renders without becoming public.
  const adminPosterPreviewMatch = pathname.match(
    /^\/api\/v2\/admin\/events\/([^/]+)\/poster-preview$/
  );
  if (adminPosterPreviewMatch && method === 'GET') {
    const deny = await requireAdmin(request, env, crypto.randomUUID?.() ?? `req-${Date.now()}`);
    if (deny) {
      if ((request.headers.get('Accept') ?? '').includes('text/html')) {
        return handleAdminSignInPage(env);
      }
      return deny;
    }
    return handleAdminPosterPreviewPage(env, adminPosterPreviewMatch[1]);
  }

  // GET /api/v2/admin/events/:id/live — the organizer's live view (HTML). Same
  // gating as the previews above. The page reads its numbers from the governed
  // event dashboard below; this route itself reads only the title and status.
  const adminEventLiveMatch = pathname.match(/^\/api\/v2\/admin\/events\/([^/]+)\/live$/);
  if (adminEventLiveMatch && method === 'GET') {
    const deny = await requireAdmin(request, env, crypto.randomUUID?.() ?? `req-${Date.now()}`);
    if (deny) {
      if ((request.headers.get('Accept') ?? '').includes('text/html')) {
        return handleAdminSignInPage(env);
      }
      return deny;
    }
    return handleAdminEventLivePage(env, adminEventLiveMatch[1]);
  }

  // GET /api/v2/admin/events/:id/vote-screen — the host's vote-code screen
  // (OSE-2226). Same gating as the live view above: a signed-out browser gets
  // the sign-in page. It reads the vote code and never makes one.
  const adminVoteScreenMatch = pathname.match(/^\/api\/v2\/admin\/events\/([^/]+)\/vote-screen$/);
  if (adminVoteScreenMatch && method === 'GET') {
    const deny = await requireAdmin(request, env, crypto.randomUUID?.() ?? `req-${Date.now()}`);
    if (deny) {
      if ((request.headers.get('Accept') ?? '').includes('text/html')) {
        return handleAdminSignInPage(env);
      }
      return deny;
    }
    return handleAdminVoteScreenPage(env, adminVoteScreenMatch[1], url.origin);
  }

  // /api/v2/admin/events/:id/layouts — how the event's pages are arranged
  // (OSE-2232). GET reads; PUT saves a layout from a .md skin file and is
  // audited against the event, with no detail.
  const adminLayoutsMatch = pathname.match(/^\/api\/v2\/admin\/events\/([^/]+)\/layouts$/);
  if (adminLayoutsMatch && (method === 'GET' || method === 'PUT')) {
    const reqId = crypto.randomUUID?.() ?? `req-${Date.now()}`;
    const authRes = await requireAdmin(request, env, reqId);
    if (authRes) {
      if (method === 'PUT') _audit(reqId, 'LAYOUT_SAVE', 'denied', 'event', adminLayoutsMatch[1]);
      return authRes;
    }
    const response = await handleAdminLayouts(request, env, adminLayoutsMatch[1]);
    if (method === 'PUT') {
      _audit(reqId, 'LAYOUT_SAVE', _auditOutcome(response), 'event', adminLayoutsMatch[1]);
    }
    return response;
  }

  // GET /api/v2/admin/events/:id/poster-bundle — the poster bundle for a draft
  // or ready event (admin only; the public route refuses them). Read-only.
  const adminPosterBundleMatch = pathname.match(
    /^\/api\/v2\/admin\/events\/([^/]+)\/poster-bundle$/
  );
  if (adminPosterBundleMatch && method === 'GET') {
    const deny = await requireAdmin(request, env, crypto.randomUUID?.() ?? `req-${Date.now()}`);
    if (deny) return deny;
    // Draws QR PNGs on every call, so it gets the same generous read limit as
    // the public bundle (OSE-1508, PO 2026-10-02). After auth, so a stranger
    // cannot spend an organizer's bucket.
    if (await isPublicReadLimited(request, env, 'admin-poster-bundle')) {
      return publicReadLimitResponse();
    }
    const res = await handleGetPosterBundle(request, env, adminPosterBundleMatch[1], {
      preview: true,
    });
    const headers = new Headers(res.headers);
    headers.set('Cache-Control', 'no-store');
    return new Response(res.body, { status: res.status, headers });
  }

  // PUT/DELETE /api/v2/admin/events/:id — update, or hard-delete (OSE-982) one event
  const adminEventMatch = pathname.match(/^\/api\/v2\/admin\/events\/([^/]+)$/);
  if (adminEventMatch && (method === 'PUT' || method === 'DELETE')) {
    const reqId = crypto.randomUUID?.() ?? `req-${Date.now()}`;
    const deny = await requireAdmin(request, env, reqId);
    if (deny) {
      // Literal action string per method (not a ternary) so the static
      // audit-coverage gate can see the UPDATE_EVENT and DELETE_EVENT denied
      // literals directly (OSE-562 / TL-041 matches them by regex). NB: keep the
      // audit-call syntax out of this comment — the gate's regex spans newlines
      // and will match a call pattern written in prose here too.
      if (method === 'DELETE') {
        _audit(reqId, 'DELETE_EVENT', 'denied', 'event', adminEventMatch[1]);
      } else {
        _audit(reqId, 'UPDATE_EVENT', 'denied', 'event', adminEventMatch[1]);
      }
      return deny;
    }
    if (method === 'DELETE') {
      // Status-derived outcome: the handler refuses (409) events that already
      // have scans, so the audit row must distinguish that from a real delete.
      // AUD-3 Phase B: a delete removes the row the audit INSERT would resolve
      // the brand from, so read it first and pass it explicitly.
      const deletedBrand = await env.DB.prepare('SELECT brand_id FROM events WHERE id = ?')
        .bind(adminEventMatch[1])
        .first<{ brand_id: string | null }>()
        .then((r) => r?.brand_id ?? null)
        .catch(() => null);
      const response = await handleDeleteEvent(request, env, adminEventMatch[1]);
      _audit(
        reqId,
        'DELETE_EVENT',
        response.status < 400 ? 'success' : 'denied',
        'event',
        adminEventMatch[1],
        deletedBrand
      );
      return response;
    }
    const response = await handleUpdateEvent(request, env, adminEventMatch[1]);
    // Status-derived outcome: a refused update — a 409 INVALID_TRANSITION from the
    // state machine, or a 400/404/503 — must not be audited as a successful update
    // (CCR-PR567 re-run item 7). event-manager-audit.spec.ts asserts BOTH the
    // success and denied UPDATE_EVENT audit calls exist.
    if (response.status < 400) {
      _audit(reqId, 'UPDATE_EVENT', 'success', 'event', adminEventMatch[1]);
    } else {
      _audit(reqId, 'UPDATE_EVENT', 'denied', 'event', adminEventMatch[1]);
    }
    return response;
  }

  // GET /api/v2/admin/series — OSE-2249: the series the create form's Weekly
  // choice offers. No object in the path: the handler resolves the brand from
  // the verified actor, as a create does. A read, so not audited.
  if (pathname === '/api/v2/admin/series' && method === 'GET') {
    const reqId = crypto.randomUUID?.() ?? `req-${Date.now()}`;
    const deny = await requireAdmin(request, env, reqId);
    if (deny) return deny;
    return handleListBrandSeries(request, env);
  }

  // /api/v2/admin/events/:id/series — a series an organizer declares (OSE ADR-029).
  // The event in the path is brand-scoped by guardAdminObjectScope above; the
  // handler holds every id in the body to that event's brand. Each write is
  // audited against the event, so the row carries the event's brand.
  const adminEventSeriesMatch = pathname.match(/^\/api\/v2\/admin\/events\/([^/]+)\/series$/);
  if (
    adminEventSeriesMatch &&
    (method === 'GET' || method === 'POST' || method === 'PUT' || method === 'DELETE')
  ) {
    const seriesEventId = adminEventSeriesMatch[1];
    const action =
      method === 'POST'
        ? 'DECLARE_SERIES'
        : method === 'PUT'
          ? 'ATTACH_SERIES_EVENT'
          : method === 'DELETE'
            ? 'DETACH_SERIES_EVENT'
            : null; // a read is not audited
    const reqId = crypto.randomUUID?.() ?? `req-${Date.now()}`;
    const authRes = await requireAdmin(request, env, reqId);
    if (authRes) {
      if (action) _audit(reqId, action, 'denied', 'event', seriesEventId);
      return authRes;
    }
    if (method === 'GET') return handleGetEventSeries(request, env, seriesEventId);
    const response =
      method === 'POST'
        ? await handleDeclareEventSeries(request, env, seriesEventId)
        : method === 'PUT'
          ? await handleAttachEventSeries(request, env, seriesEventId)
          : await handleDetachEventSeries(request, env, seriesEventId);
    if (action) _audit(reqId, action, _auditOutcome(response), 'event', seriesEventId);
    return response;
  }

  // PUT /api/v2/admin/events/:id/series/sessions — OSE-2250: how many sessions
  // the event's own series has. The event is brand-scoped by
  // guardAdminObjectScope; the handler reads the series through it. Audited.
  const seriesSessionsMatch = pathname.match(
    /^\/api\/v2\/admin\/events\/([^/]+)\/series\/sessions$/
  );
  if (seriesSessionsMatch && method === 'PUT') {
    const reqId = crypto.randomUUID?.() ?? `req-${Date.now()}`;
    const authRes = await requireAdmin(request, env, reqId);
    if (authRes) {
      _audit(reqId, 'SET_SERIES_SESSION_COUNT', 'denied', 'event', seriesSessionsMatch[1]);
      return authRes;
    }
    const response = await handleSetSeriesSessionCount(request, env, seriesSessionsMatch[1]);
    _audit(
      reqId,
      'SET_SERIES_SESSION_COUNT',
      _auditOutcome(response),
      'event',
      seriesSessionsMatch[1]
    );
    return response;
  }

  // POST / DELETE /api/v2/admin/events/:id/series/skip — OSE-2252: skip one
  // date of a series, or bring it back. The event is brand-scoped by
  // guardAdminObjectScope; the handler reads the series through it. Audited.
  const seriesSkipMatch = pathname.match(/^\/api\/v2\/admin\/events\/([^/]+)\/series\/skip$/);
  if (seriesSkipMatch && (method === 'POST' || method === 'DELETE')) {
    const reqId = crypto.randomUUID?.() ?? `req-${Date.now()}`;
    const action = method === 'POST' ? 'SKIP_SERIES_DATE' : 'UNSKIP_SERIES_DATE';
    const authRes = await requireAdmin(request, env, reqId);
    if (authRes) {
      _audit(reqId, action, 'denied', 'event', seriesSkipMatch[1]);
      return authRes;
    }
    const response = await handleSkipSeriesDate(
      request,
      env,
      seriesSkipMatch[1],
      method === 'POST'
    );
    _audit(reqId, action, _auditOutcome(response), 'event', seriesSkipMatch[1]);
    return response;
  }

  const adminEventSeriesConfirmMatch = pathname.match(
    /^\/api\/v2\/admin\/events\/([^/]+)\/series\/confirm$/
  );
  if (adminEventSeriesConfirmMatch && method === 'POST') {
    const reqId = crypto.randomUUID?.() ?? `req-${Date.now()}`;
    const authRes = await requireAdmin(request, env, reqId);
    if (authRes) {
      _audit(reqId, 'CONFIRM_SERIES', 'denied', 'event', adminEventSeriesConfirmMatch[1]);
      return authRes;
    }
    const response = await handleConfirmEventSeries(request, env, adminEventSeriesConfirmMatch[1]);
    _audit(
      reqId,
      'CONFIRM_SERIES',
      _auditOutcome(response),
      'event',
      adminEventSeriesConfirmMatch[1]
    );
    return response;
  }

  const adminEventSeriesRejectMatch = pathname.match(
    /^\/api\/v2\/admin\/events\/([^/]+)\/series\/reject$/
  );
  if (adminEventSeriesRejectMatch && method === 'POST') {
    const reqId = crypto.randomUUID?.() ?? `req-${Date.now()}`;
    const authRes = await requireAdmin(request, env, reqId);
    if (authRes) {
      _audit(reqId, 'REJECT_SERIES', 'denied', 'event', adminEventSeriesRejectMatch[1]);
      return authRes;
    }
    const response = await handleRejectEventSeries(request, env, adminEventSeriesRejectMatch[1]);
    _audit(
      reqId,
      'REJECT_SERIES',
      _auditOutcome(response),
      'event',
      adminEventSeriesRejectMatch[1]
    );
    return response;
  }

  // GET /api/v2/admin/events/:id/booths/counts — scans per stall (OSE-2004, OSE
  // ADR-034 decision 6). The event is brand-scoped by guardAdminObjectScope above.
  // A stall's count is poster attribution, so it takes the poster list's plan cap
  // (OSE-682), and a platform admin's read past the plan is audited the same way.
  const adminBoothCountsMatch = pathname.match(
    /^\/api\/v2\/admin\/events\/([^/]+)\/booths\/counts$/
  );
  if (adminBoothCountsMatch && method === 'GET') {
    const reqId = crypto.randomUUID?.() ?? `req-${Date.now()}`;
    const deny = await requireAdmin(request, env, reqId);
    if (deny) return deny;
    const who = await reportPlanFor(request, env);
    const id = adminBoothCountsMatch[1];
    const res = await handleAdminBoothCounts(request, env, id, who.plan);
    if (!who.platform) return res;
    const ref = _withReference(res, reqId);
    _audit(ref.ref, 'READ_PAST_PLAN', _auditOutcome(res), 'event', id);
    return ref.res;
  }

  // /api/v2/admin/events/:id/partners — partner links (owner 2026-11-28,
  // lib/event-partners.ts). The event in the path is brand-scoped by
  // guardAdminObjectScope above; every write is audited against the event.
  const adminEventPartnersMatch = pathname.match(/^\/api\/v2\/admin\/events\/([^/]+)\/partners$/);
  if (adminEventPartnersMatch && (method === 'GET' || method === 'POST')) {
    const partnerEventId = adminEventPartnersMatch[1];
    const reqId = crypto.randomUUID?.() ?? `req-${Date.now()}`;
    const authRes = await requireAdmin(request, env, reqId);
    if (authRes) {
      if (method === 'POST') _audit(reqId, 'INVITE_PARTNER', 'denied', 'event', partnerEventId);
      return authRes;
    }
    if (method === 'GET') return handleListEventPartners(request, env, partnerEventId);
    const response = await handleInviteEventPartner(request, env, partnerEventId);
    _audit(reqId, 'INVITE_PARTNER', _auditOutcome(response), 'event', partnerEventId);
    return response;
  }

  const adminEventPartnerWithdrawMatch = pathname.match(
    /^\/api\/v2\/admin\/events\/([^/]+)\/partners\/([^/]+)\/withdraw$/
  );
  if (adminEventPartnerWithdrawMatch && method === 'POST') {
    const [, partnerEventId, linkId] = adminEventPartnerWithdrawMatch;
    const reqId = crypto.randomUUID?.() ?? `req-${Date.now()}`;
    const authRes = await requireAdmin(request, env, reqId);
    if (authRes) {
      _audit(reqId, 'WITHDRAW_PARTNER', 'denied', 'event', partnerEventId);
      return authRes;
    }
    const response = await handleWithdrawEventPartner(request, env, partnerEventId, linkId);
    _audit(reqId, 'WITHDRAW_PARTNER', _auditOutcome(response), 'event', partnerEventId);
    return response;
  }

  // /api/v2/admin/partner-links — the partner's side. Not under /admin/events,
  // so the handler scopes each link by its partner brand (out of scope = 404).
  if (pathname === '/api/v2/admin/partner-links' && method === 'GET') {
    const reqId = crypto.randomUUID?.() ?? `req-${Date.now()}`;
    const authRes = await requireAdmin(request, env, reqId);
    if (authRes) return authRes;
    return handleListPartnerLinks(request, env);
  }

  const partnerLinkMatch = pathname.match(
    /^\/api\/v2\/admin\/partner-links\/([^/]+)\/(respond|counts)$/
  );
  if (partnerLinkMatch) {
    const [, linkId, what] = partnerLinkMatch;
    if (what === 'respond' && method === 'POST') {
      const reqId = crypto.randomUUID?.() ?? `req-${Date.now()}`;
      const authRes = await requireAdmin(request, env, reqId);
      if (authRes) {
        _audit(reqId, 'ANSWER_PARTNER', 'denied', 'partner_link', linkId);
        return authRes;
      }
      const response = await handleRespondPartnerLink(request, env, linkId);
      _audit(reqId, 'ANSWER_PARTNER', _auditOutcome(response), 'partner_link', linkId);
      return response;
    }
    if (what === 'counts' && method === 'GET') {
      const reqId = crypto.randomUUID?.() ?? `req-${Date.now()}`;
      const authRes = await requireAdmin(request, env, reqId);
      if (authRes) return authRes;
      return handlePartnerLinkCounts(request, env, linkId);
    }
  }

  // /api/v2/admin/events/:id/booths — a booth is part of a fair (OSE-1998, OSE ADR-034).
  // The event in the path is brand-scoped by guardAdminObjectScope above, and the
  // admin write guard has checked every write; the handler reads a booth only
  // with the path event as a bound predicate. Each write is audited against the
  // event, so the row carries the event's brand.
  const adminEventBoothsMatch = pathname.match(/^\/api\/v2\/admin\/events\/([^/]+)\/booths$/);
  if (adminEventBoothsMatch && (method === 'GET' || method === 'POST')) {
    const boothEventId = adminEventBoothsMatch[1];
    const reqId = crypto.randomUUID?.() ?? `req-${Date.now()}`;
    const authRes = await requireAdmin(request, env, reqId);
    if (authRes) {
      if (method === 'POST') _audit(reqId, 'CREATE_BOOTH', 'denied', 'event', boothEventId);
      return authRes;
    }
    if (method === 'GET') return handleListEventBooths(request, env, boothEventId); // a read is not audited
    const response = await handleCreateEventBooth(request, env, boothEventId);
    _audit(reqId, 'CREATE_BOOTH', _auditOutcome(response), 'event', boothEventId);
    return response;
  }

  const adminEventBoothsBulkMatch = pathname.match(
    /^\/api\/v2\/admin\/events\/([^/]+)\/booths\/bulk$/
  );
  if (adminEventBoothsBulkMatch && method === 'POST') {
    const boothEventId = adminEventBoothsBulkMatch[1];
    const reqId = crypto.randomUUID?.() ?? `req-${Date.now()}`;
    const authRes = await requireAdmin(request, env, reqId);
    if (authRes) {
      _audit(reqId, 'CREATE_BOOTHS_BULK', 'denied', 'event', boothEventId);
      return authRes;
    }
    const response = await handleBulkCreateEventBooths(request, env, boothEventId);
    _audit(reqId, 'CREATE_BOOTHS_BULK', _auditOutcome(response), 'event', boothEventId);
    return response;
  }

  // `bulk` is matched above for POST only; as a booth id it is simply a booth
  // that does not exist (404), never the bulk route.
  const adminEventBoothMatch = pathname.match(
    /^\/api\/v2\/admin\/events\/([^/]+)\/booths\/([^/]+)$/
  );
  if (adminEventBoothMatch && (method === 'PUT' || method === 'DELETE')) {
    const [, boothEventId, boothId] = adminEventBoothMatch;
    const action = method === 'PUT' ? 'UPDATE_BOOTH' : 'DEACTIVATE_BOOTH';
    const reqId = crypto.randomUUID?.() ?? `req-${Date.now()}`;
    const authRes = await requireAdmin(request, env, reqId);
    if (authRes) {
      _audit(reqId, action, 'denied', 'event', boothEventId);
      return authRes;
    }
    const response =
      method === 'PUT'
        ? await handleUpdateEventBooth(request, env, boothEventId, boothId)
        : await handleDeactivateEventBooth(request, env, boothEventId, boothId);
    _audit(reqId, action, _auditOutcome(response), 'event', boothEventId);
    return response;
  }

  // /api/v2/admin/events/:id/votables — the event's vote set and what can be
  // voted on (OSE-2127, OSE ADR-040 decisions 3, 4 and 10). The event in the
  // path is brand-scoped by guardAdminObjectScope above, and the admin write
  // guard has checked every write. The handler reads an object only with the
  // path event bound. Each write is audited against the event, with no detail:
  // no count, no secret and no rule is ever in the row.
  // Two matchers, the root and the root with a tail, so the write-guard gate
  // (tests/helpers/admin-write-routes.ts) can derive a sample path for each. One
  // statement, so the tenant gate reads them as one route for its requireAdmin
  // window (tenant-isolation.invariant.spec.ts, "within 20 lines").
  const adminVotablesRoot = pathname.match(/^\/api\/v2\/admin\/events\/([^/]+)\/votables$/),
    adminVotablesSub = pathname.match(/^\/api\/v2\/admin\/events\/([^/]+)\/votables\/(.+)$/);
  const adminVotablesMatch = adminVotablesRoot ?? adminVotablesSub;
  const votablesRoute = adminVotablesMatch
    ? matchVotablesRoute(method, adminVotablesSub ? `/${adminVotablesSub[2]}` : '')
    : null;
  if ((adminVotablesRoot || adminVotablesSub) && adminVotablesMatch && votablesRoute) {
    const votesEventId = adminVotablesMatch[1];
    const reqId = crypto.randomUUID?.() ?? `req-${Date.now()}`;
    const authRes = await requireAdmin(request, env, reqId);
    if (authRes) {
      if (votablesRoute.action)
        _audit(reqId, votablesRoute.action, 'denied', 'event', votesEventId);
      return authRes;
    }
    const response = await handleVotables(request, env, votesEventId, votablesRoute);
    if (!votablesRoute.action) return response; // a read is not audited
    // The handler mints its own X-Request-Id; the audit row holds that same
    // reference, so a lookup by the answer's reference finds the row.
    const ref = _withReference(response, reqId);
    _audit(ref.ref, votablesRoute.action, _auditOutcome(response), 'event', votesEventId);
    return ref.res;
  }

  // POST /api/v2/admin/events/:id/repeat — OSE-1531 "Repeat this event": a DRAFT
  // copy of the event (name, place, kind, time, settings; a new date; never who
  // took part). Rate-limited like the report mint, and the limit runs before auth
  // so a stranger cannot spend an organizer's bucket by trying. The source's brand
  // scope is guardAdminObjectScope above; the create path re-checks the target.
  const adminEventRepeatMatch = pathname.match(/^\/api\/v2\/admin\/events\/([^/]+)\/repeat$/);
  if (adminEventRepeatMatch && method === 'POST') {
    if (env.RATE_LIMIT_KV) {
      const repeatKey = `repeat-event:${clientIp(request)}:${adminEventRepeatMatch[1]}`;
      if (await checkRateLimit(env, repeatKey, RATE_LIMIT_MINT_MAX)) {
        return rateLimitResponse();
      }
    }
    const reqId = crypto.randomUUID?.() ?? `req-${Date.now()}`;
    const authRes = await requireAdmin(request, env, reqId);
    if (authRes) {
      _audit(reqId, 'REPEAT_EVENT', 'denied', 'event', adminEventRepeatMatch[1]);
      return authRes;
    }
    const response = await handleAdminRepeatEvent(request, env, adminEventRepeatMatch[1]);
    // Audited on the NEW event when there is one (so the row carries its brand);
    // a refusal is recorded against the source, as 'denied'.
    if (response.status < 400) {
      _audit(reqId, 'REPEAT_EVENT', 'success', 'event', await _createdId(response));
    } else {
      _audit(reqId, 'REPEAT_EVENT', 'denied', 'event', adminEventRepeatMatch[1]);
    }
    return response;
  }

  // ── QR verify/unverify (OSE-213) ────────────────────────────────────────────────

  // POST /api/v2/admin/events/:id/verify-qr
  if (method === 'POST' && /^\/api\/v2\/admin\/events\/([^/]+)\/verify-qr$/.test(pathname)) {
    const eventId = pathname.split('/')[5];
    const reqId = crypto.randomUUID?.() ?? `req-${Date.now()}`;
    const authRes = await requireAdmin(request, env, reqId);
    if (authRes) {
      _audit(reqId, 'VERIFY_QR', 'denied', 'event', eventId);
      return authRes;
    }
    const res = await handleV2AdminVerifyQr(request, env, eventId, reqId);
    _audit(reqId, 'VERIFY_QR', res.status < 400 ? 'success' : 'denied', 'event', eventId);
    return res;
  }

  // POST /api/v2/admin/events/:id/unverify-qr
  if (method === 'POST' && /^\/api\/v2\/admin\/events\/([^/]+)\/unverify-qr$/.test(pathname)) {
    const eventId = pathname.split('/')[5];
    const reqId = crypto.randomUUID?.() ?? `req-${Date.now()}`;
    const authRes = await requireAdmin(request, env, reqId);
    if (authRes) {
      _audit(reqId, 'UNVERIFY_QR', 'denied', 'event', eventId);
      return authRes;
    }
    const res = await handleV2AdminUnverifyQr(request, env, eventId, reqId);
    _audit(reqId, 'UNVERIFY_QR', res.status < 400 ? 'success' : 'denied', 'event', eventId);
    return res;
  }

  // POST /api/v2/admin/events/:id/backup — BigQuery event backup (OSE-215)
  if (method === 'POST' && /^\/api\/v2\/admin\/events\/([^/]+)\/backup$/.test(pathname)) {
    const eventId = pathname.split('/')[5];
    const reqId = crypto.randomUUID?.() ?? `req-${Date.now()}`;
    const authRes = await requireAdmin(request, env, reqId);
    if (authRes) {
      _audit(reqId, 'BACKUP_EVENT', 'denied', 'event', eventId);
      return authRes;
    }
    const res = await handleAdminBackupEvent(request, env, eventId);
    const backupOutcome = res.status < 400 ? 'success' : 'denied';
    _audit(reqId, 'BACKUP_EVENT', backupOutcome, 'event', eventId);
    ctx.waitUntil(
      logExportManifest(env, {
        export_type: 'BIGQUERY',
        event_id: eventId,
        actor: _actor,
        request_id: reqId,
        outcome: backupOutcome === 'success' ? 'success' : 'failed',
      })
    );
    return res;
  }

  // POST /api/v2/admin/events/:id/uploads — R2 file upload (OSE-200)
  if (method === 'POST' && /^\/api\/v2\/admin\/events\/([^/]+)\/uploads$/.test(pathname)) {
    const eventId = pathname.split('/')[5];
    const reqId = crypto.randomUUID?.() ?? `req-${Date.now()}`;
    const authRes = await requireAdmin(request, env, reqId);
    if (authRes) {
      _audit(reqId, 'UPLOAD_FILE', 'denied', 'event', eventId);
      return authRes;
    }
    const res = await handleAdminUploadFile(request, env, eventId);
    const uploadOutcome = res.status < 400 ? 'success' : 'denied';
    _audit(reqId, 'UPLOAD_FILE', uploadOutcome, 'event', eventId);
    ctx.waitUntil(
      logExportManifest(env, {
        export_type: 'UPLOAD_FILE',
        event_id: eventId,
        actor: _actor,
        request_id: reqId,
        outcome: uploadOutcome === 'success' ? 'success' : 'failed',
      })
    );
    return res;
  }

  // ── Admin competition routes (leagues phase 1; auth-gated, brand-scoped, audited) ──
  //
  // The collection routes scope their own SQL by the caller's brands; every
  // by-id route sits behind guardAdminObjectScope (above), which 404s a
  // competition outside the caller's brands. Each handler then reads an entry
  // or a match only with the path competition as a bound predicate.
  if (pathname === '/api/v2/admin/competitions' && (method === 'GET' || method === 'POST')) {
    const reqId = crypto.randomUUID?.() ?? `req-${Date.now()}`;
    const deny = await requireAdmin(request, env, reqId);
    if (deny) {
      if (method === 'POST') _audit(reqId, 'CREATE_COMPETITION', 'denied', 'competition');
      return deny;
    }
    if (method === 'GET') return handleListCompetitions(request, env);
    const response = await handleCreateCompetition(request, env);
    _audit(
      reqId,
      'CREATE_COMPETITION',
      _auditOutcome(response),
      'competition',
      await _createdId(response)
    );
    return response;
  }

  // One regex per route, written out, so the brand matrix and the write guard
  // read each route out of this file. The first group is always the competition.
  type CompetitionRoute = {
    re: RegExp;
    method: string;
    action: string | null;
    run: (cid: string, sub: string, sub2: string) => Promise<Response>;
  };
  const competitionRoutes: CompetitionRoute[] = [
    {
      re: /^\/api\/v2\/admin\/competitions\/([^/]+)$/,
      method: 'GET',
      action: null,
      run: (cid) => handleGetCompetition(request, env, cid),
    },
    {
      re: /^\/api\/v2\/admin\/competitions\/([^/]+)$/,
      method: 'PUT',
      action: 'UPDATE_COMPETITION',
      run: (cid) => handleUpdateCompetition(request, env, cid),
    },
    {
      re: /^\/api\/v2\/admin\/competitions\/([^/]+)\/score-screen$/,
      method: 'GET',
      action: null,
      run: (cid) => handleScoreScreen(request, env, cid),
    },
    {
      re: /^\/api\/v2\/admin\/competitions\/([^/]+)\/referee-seats$/,
      method: 'GET',
      action: null,
      run: (cid) => handleListRefereeSeats(request, env, cid),
    },
    {
      re: /^\/api\/v2\/admin\/competitions\/([^/]+)\/referee-seats$/,
      method: 'POST',
      action: 'CREATE_REFEREE_SEAT',
      run: (cid) => handleCreateRefereeSeat(request, env, cid),
    },
    {
      re: /^\/api\/v2\/admin\/competitions\/([^/]+)\/referee-seats\/([^/]+)$/,
      method: 'DELETE',
      action: 'REVOKE_REFEREE_SEAT',
      run: (cid, sub) => handleRevokeRefereeSeat(request, env, cid, sub),
    },
    {
      re: /^\/api\/v2\/admin\/competitions\/([^/]+)\/entries$/,
      method: 'POST',
      action: 'CREATE_COMPETITION_ENTRY',
      run: (cid) => handleCreateEntry(request, env, cid),
    },
    {
      re: /^\/api\/v2\/admin\/competitions\/([^/]+)\/entries\/([^/]+)$/,
      method: 'PUT',
      action: 'UPDATE_COMPETITION_ENTRY',
      run: (cid, sub) => handleUpdateEntry(request, env, cid, sub),
    },
    {
      re: /^\/api\/v2\/admin\/competitions\/([^/]+)\/schedule$/,
      method: 'POST',
      action: 'GENERATE_COMPETITION_SCHEDULE',
      run: (cid) => handleGenerateSchedule(request, env, cid),
    },
    {
      re: /^\/api\/v2\/admin\/competitions\/([^/]+)\/fixtures$/,
      method: 'POST',
      action: 'CREATE_FIXTURE',
      run: (cid) => handleCreateFixture(request, env, cid),
    },
    {
      re: /^\/api\/v2\/admin\/competitions\/([^/]+)\/fixtures\/([^/]+)$/,
      method: 'PUT',
      action: 'UPDATE_FIXTURE',
      run: (cid, sub) => handleUpdateFixture(request, env, cid, sub),
    },
    {
      re: /^\/api\/v2\/admin\/competitions\/([^/]+)\/fixtures\/([^/]+)\/result$/,
      method: 'PUT',
      action: 'ENTER_RESULT',
      run: (cid, sub) => handlePutResult(request, env, cid, sub),
    },
    {
      re: /^\/api\/v2\/admin\/competitions\/([^/]+)\/fixtures\/([^/]+)\/result$/,
      method: 'DELETE',
      action: 'REMOVE_RESULT',
      run: (cid, sub) => handleDeleteResult(request, env, cid, sub),
    },
    {
      re: /^\/api\/v2\/admin\/competitions\/([^/]+)\/brackets$/,
      method: 'GET',
      action: null,
      run: (cid) => handleListBrackets(request, env, cid),
    },
    {
      re: /^\/api\/v2\/admin\/competitions\/([^/]+)\/brackets$/,
      method: 'POST',
      action: 'CREATE_BRACKET',
      run: (cid) => handleCreateBracket(request, env, cid),
    },
    {
      re: /^\/api\/v2\/admin\/competitions\/([^/]+)\/brackets\/([^/]+)$/,
      method: 'DELETE',
      action: 'DELETE_BRACKET',
      run: (cid, sub) => handleDeleteBracket(request, env, cid, sub),
    },
    {
      re: /^\/api\/v2\/admin\/competitions\/([^/]+)\/brackets\/([^/]+)\/games\/([^/]+)$/,
      method: 'POST',
      action: 'SCHEDULE_BRACKET_GAME',
      run: (cid, sub, sub2) => handleScheduleBracketGame(request, env, cid, sub, sub2),
    },
  ];
  const adminCompetitionSub = pathname.match(/^\/api\/v2\/admin\/competitions\/(.+)$/);
  if (adminCompetitionSub) {
    for (const route of competitionRoutes) {
      if (route.method !== method) continue;
      const m = pathname.match(route.re);
      if (!m) continue;
      const cid = m[1];
      const reqId = crypto.randomUUID?.() ?? `req-${Date.now()}`;
      const deny = await requireAdmin(request, env, reqId);
      if (deny) {
        if (route.action) _audit(reqId, route.action, 'denied', 'competition', cid);
        return deny;
      }
      const response = await route.run(cid, m[2] ?? '', m[3] ?? '');
      // A read is not audited; every write is, against the competition, so the
      // row carries the competition's brand.
      if (route.action) _audit(reqId, route.action, _auditOutcome(response), 'competition', cid);
      return response;
    }
  }

  // ── Admin campaign routes (showcase S14; auth-gated, brand-scoped, audited) ──
  //
  // A campaign is a brand's named group of sponsor placements. The collection
  // routes scope their own SQL by the caller's brands; the by-id routes are
  // behind guardAdminObjectScope (above), which 404s a campaign in another brand.

  if (pathname === '/api/v2/admin/campaigns' && method === 'GET') {
    const deny = await requireAdmin(request, env, crypto.randomUUID?.() ?? `req-${Date.now()}`);
    if (deny) return deny;
    return handleAdminListCampaigns(request, env);
  }

  if (pathname === '/api/v2/admin/campaigns' && method === 'POST') {
    const reqId = crypto.randomUUID?.() ?? `req-${Date.now()}`;
    const deny = await requireAdmin(request, env, reqId);
    if (deny) {
      _audit(reqId, 'CREATE_CAMPAIGN', 'denied', 'campaign');
      return deny;
    }
    const response = await handleAdminCreateCampaign(request, env);
    _audit(
      reqId,
      'CREATE_CAMPAIGN',
      _auditOutcome(response),
      'campaign',
      await _createdId(response)
    );
    return response;
  }

  // PUT /api/v2/admin/campaigns/:id — rename a campaign, or change its status.
  // The brand is never changed (lib/campaigns.ts).
  const campaignMatch = pathname.match(/^\/api\/v2\/admin\/campaigns\/([^/]+)$/);
  if (campaignMatch && method === 'PUT') {
    const reqId = crypto.randomUUID?.() ?? `req-${Date.now()}`;
    const deny = await requireAdmin(request, env, reqId);
    if (deny) {
      _audit(reqId, 'UPDATE_CAMPAIGN', 'denied', 'campaign', campaignMatch[1]);
      return deny;
    }
    const response = await handleAdminUpdateCampaign(request, env, campaignMatch[1]);
    _audit(reqId, 'UPDATE_CAMPAIGN', _auditOutcome(response), 'campaign', campaignMatch[1]);
    return response;
  }

  // PUT/DELETE /api/v2/admin/campaigns/:id/placements/:placementId — put a
  // sponsor placement in the campaign, or take it out. The placement's event
  // must be in the campaign's brand (lib/campaigns.ts).
  const campaignPlacementMatch = pathname.match(
    /^\/api\/v2\/admin\/campaigns\/([^/]+)\/placements\/([^/]+)$/
  );
  if (campaignPlacementMatch && (method === 'PUT' || method === 'DELETE')) {
    const reqId = crypto.randomUUID?.() ?? `req-${Date.now()}`;
    const action = method === 'PUT' ? 'ATTACH_CAMPAIGN_PLACEMENT' : 'DETACH_CAMPAIGN_PLACEMENT';
    const deny = await requireAdmin(request, env, reqId);
    if (deny) {
      _audit(reqId, action, 'denied', 'campaign', campaignPlacementMatch[1]);
      return deny;
    }
    const response = await handleAdminSetPlacementCampaign(
      request,
      env,
      campaignPlacementMatch[1],
      campaignPlacementMatch[2],
      method === 'PUT'
    );
    _audit(reqId, action, _auditOutcome(response), 'campaign', campaignPlacementMatch[1]);
    return response;
  }

  // GET /api/v2/admin/campaigns/:id/events — the events in the campaign.
  const campaignEventsMatch = pathname.match(/^\/api\/v2\/admin\/campaigns\/([^/]+)\/events$/);
  if (campaignEventsMatch && method === 'GET') {
    const deny = await requireAdmin(request, env, crypto.randomUUID?.() ?? `req-${Date.now()}`);
    if (deny) return deny;
    return handleAdminListCampaignEvents(request, env, campaignEventsMatch[1]);
  }

  // PUT/DELETE /api/v2/admin/campaigns/:id/events/:eventId — put an event in
  // the campaign, or take it out (OSE-1552 scope 1). The event must be in the
  // campaign's brand; the rule is in the write itself (lib/campaigns.ts).
  const campaignEventMatch = pathname.match(
    /^\/api\/v2\/admin\/campaigns\/([^/]+)\/events\/([^/]+)$/
  );
  if (campaignEventMatch && (method === 'PUT' || method === 'DELETE')) {
    const reqId = crypto.randomUUID?.() ?? `req-${Date.now()}`;
    const action = method === 'PUT' ? 'ADD_CAMPAIGN_EVENT' : 'REMOVE_CAMPAIGN_EVENT';
    const deny = await requireAdmin(request, env, reqId);
    if (deny) {
      _audit(reqId, action, 'denied', 'campaign', campaignEventMatch[1]);
      return deny;
    }
    const response = await handleAdminSetEventCampaign(
      request,
      env,
      campaignEventMatch[1],
      campaignEventMatch[2],
      method === 'PUT'
    );
    _audit(reqId, action, _auditOutcome(response), 'campaign', campaignEventMatch[1]);
    return response;
  }

  // ── Admin sponsor routes (auth-gated) ──────────────────────────────────────

  if (pathname === '/api/v2/admin/sponsors' && method === 'GET') {
    const deny = await requireAdmin(request, env, crypto.randomUUID?.() ?? `req-${Date.now()}`);
    if (deny) return deny;
    return handleAdminListSponsors(request, env);
  }

  if (pathname === '/api/v2/admin/sponsors' && method === 'POST') {
    const reqId = crypto.randomUUID?.() ?? `req-${Date.now()}`;
    const deny = await requireAdmin(request, env, reqId);
    if (deny) {
      _audit(reqId, 'CREATE_SPONSOR', 'denied', 'sponsor');
      return deny;
    }
    const response = await handleAdminCreateSponsor(request, env);
    const outcome = _auditOutcome(response);
    _audit(reqId, 'CREATE_SPONSOR', outcome, 'sponsor', await _createdId(response));
    return response;
  }

  // POST /api/v2/admin/sponsors/promote — promote a sponsor onboarding draft to a
  // live sponsor (OSE-736 / T8). Placed BEFORE the /:id matchers so 'promote' is
  // never parsed as a sponsor id. Admin-gated + audited.
  if (pathname === '/api/v2/admin/sponsors/promote' && method === 'POST') {
    const reqId = crypto.randomUUID?.() ?? `req-${Date.now()}`;
    const deny = await requireAdmin(request, env, reqId);
    if (deny) {
      _audit(reqId, 'PROMOTE_SPONSOR_DRAFT', 'denied', 'sponsor');
      return deny;
    }
    const response = await handlePromoteSponsorDraft(request, env, ctx, reqId);
    _audit(reqId, 'PROMOTE_SPONSOR_DRAFT', response.ok ? 'success' : 'denied', 'sponsor');
    return response;
  }

  // PUT/GET /api/v2/admin/sponsors/:id/event-types
  const adminSponsorEventTypesMatch = pathname.match(
    /^\/api\/v2\/admin\/sponsors\/([^/]+)\/event-types$/
  );
  if (adminSponsorEventTypesMatch) {
    const reqId = crypto.randomUUID?.() ?? `req-${Date.now()}`;
    const deny = await requireAdmin(request, env, reqId);
    if (deny) {
      _audit(
        reqId,
        'UPDATE_SPONSOR_EVENT_TYPES',
        'denied',
        'sponsor',
        adminSponsorEventTypesMatch[1]
      );
      return deny;
    }
    if (method === 'PUT') {
      const response = await handleSetSponsorEventTypes(
        request,
        env,
        adminSponsorEventTypesMatch[1]
      );
      const outcome = _auditOutcome(response);
      _audit(
        reqId,
        'UPDATE_SPONSOR_EVENT_TYPES',
        outcome,
        'sponsor',
        adminSponsorEventTypesMatch[1]
      );
      return response;
    }
    if (method === 'GET')
      return handleGetSponsorEventTypes(request, env, adminSponsorEventTypesMatch[1]);
  }

  // POST /api/v2/admin/sponsors/:id/home-link — mint the sponsor's own page link
  // (sponsor corner of the triangle). Rate-limited like the report mint, admin
  // + brand-scoped inside the handler, audited.
  const sponsorHomeLinkMatch = pathname.match(/^\/api\/v2\/admin\/sponsors\/([^/]+)\/home-link$/);
  if (sponsorHomeLinkMatch && method === 'POST') {
    if (env.RATE_LIMIT_KV) {
      const mintKey = `mint-sponsor-home:${clientIp(request)}:${sponsorHomeLinkMatch[1]}`;
      if (await checkRateLimit(env, mintKey, RATE_LIMIT_MINT_MAX)) {
        return rateLimitResponse();
      }
    }
    const reqId = crypto.randomUUID?.() ?? `req-${Date.now()}`;
    const deny = await requireAdmin(request, env, reqId);
    if (deny) {
      _audit(reqId, 'MINT_SPONSOR_HOME_LINK', 'denied', 'sponsor', sponsorHomeLinkMatch[1]);
      return deny;
    }
    return handleAdminMintSponsorHomeLink(request, env, sponsorHomeLinkMatch[1]);
  }

  // POST /api/v2/admin/sponsor-requests/:placementId/respond — the organizer
  // approves (switches the placement on) or declines a sponsor's request.
  // Admin + brand-scoped inside the handler (out of scope = 404), audited.
  const sponsorRequestAnswerMatch = pathname.match(
    /^\/api\/v2\/admin\/sponsor-requests\/([^/]+)\/respond$/
  );
  if (sponsorRequestAnswerMatch && method === 'POST') {
    const reqId = crypto.randomUUID?.() ?? `req-${Date.now()}`;
    const deny = await requireAdmin(request, env, reqId);
    if (deny) {
      _audit(reqId, 'ANSWER_SPONSOR_REQUEST', 'denied', 'sponsor', sponsorRequestAnswerMatch[1]);
      return deny;
    }
    return handleAdminAnswerSponsorRequest(request, env, sponsorRequestAnswerMatch[1]);
  }

  // PUT/GET /api/v2/admin/sponsors/:id/areas
  const adminSponsorAreasMatch = pathname.match(/^\/api\/v2\/admin\/sponsors\/([^/]+)\/areas$/);
  if (adminSponsorAreasMatch) {
    const reqId = crypto.randomUUID?.() ?? `req-${Date.now()}`;
    const deny = await requireAdmin(request, env, reqId);
    if (deny) {
      _audit(reqId, 'UPDATE_SPONSOR_AREAS', 'denied', 'sponsor', adminSponsorAreasMatch[1]);
      return deny;
    }
    if (method === 'PUT') {
      const response = await handleSetSponsorAreas(request, env, adminSponsorAreasMatch[1]);
      const outcome = _auditOutcome(response);
      _audit(reqId, 'UPDATE_SPONSOR_AREAS', outcome, 'sponsor', adminSponsorAreasMatch[1]);
      return response;
    }
    if (method === 'GET') return handleGetSponsorAreas(request, env, adminSponsorAreasMatch[1]);
  }

  // GET/PUT/DELETE /api/v2/admin/sponsors/:id
  const adminSponsorMatch = pathname.match(/^\/api\/v2\/admin\/sponsors\/([^/]+)$/);
  if (adminSponsorMatch) {
    const reqId = crypto.randomUUID?.() ?? `req-${Date.now()}`;
    const deny = await requireAdmin(request, env, reqId);
    if (deny) {
      _audit(reqId, 'SPONSOR_MUTATE', 'denied', 'sponsor', adminSponsorMatch[1]);
      return deny;
    }
    if (method === 'GET') return handleAdminGetSponsor(request, env, adminSponsorMatch[1]);
    if (method === 'PUT') {
      const response = await handleAdminUpdateSponsor(request, env, adminSponsorMatch[1]);
      const outcome = _auditOutcome(response);
      _audit(reqId, 'UPDATE_SPONSOR', outcome, 'sponsor', adminSponsorMatch[1]);
      return response;
    }
    if (method === 'DELETE') {
      const response = await handleAdminDeleteSponsor(request, env, adminSponsorMatch[1]);
      const outcome = _auditOutcome(response);
      _audit(reqId, 'DELETE_SPONSOR', outcome, 'sponsor', adminSponsorMatch[1]);
      return response;
    }
  }

  // ── Admin poster deployment routes (auth-gated) ────────────────────────────

  // POST/GET /api/v2/admin/events/:id/poster-deployments
  const adminPosterListMatch = pathname.match(
    /^\/api\/v2\/admin\/events\/([^/]+)\/poster-deployments$/
  );
  if (adminPosterListMatch) {
    const reqId = crypto.randomUUID?.() ?? `req-${Date.now()}`;
    const deny = await requireAdmin(request, env, reqId);
    if (deny) return deny;
    if (method === 'POST')
      return handleAdminCreatePosterDeployment(request, env, adminPosterListMatch[1]);
    if (method === 'GET') {
      const who = await reportPlanFor(request, env);
      const id = adminPosterListMatch[1];
      const res = await handleAdminListPosterDeployments(request, env, id, who.plan);
      if (!who.platform) return res;
      const ref = _withReference(res, reqId);
      _audit(ref.ref, 'READ_PAST_PLAN', _auditOutcome(res), 'event', id);
      return ref.res;
    }
  }

  // GET /api/v2/admin/events/:id/display-config — the TV card's current values.
  // Writes go through PUT /api/v2/admin/events/:id { settings } like the poster switch.
  const adminDisplayConfigMatch = pathname.match(
    /^\/api\/v2\/admin\/events\/([^/]+)\/display-config$/
  );
  if (adminDisplayConfigMatch && method === 'GET') {
    const reqId = crypto.randomUUID?.() ?? `req-${Date.now()}`;
    const deny = await requireAdmin(request, env, reqId);
    if (deny) return deny;
    return handleAdminDisplayConfig(request, env, adminDisplayConfigMatch[1]);
  }

  // POST /api/v2/admin/events/:id/short-links — the event's one short code and
  // its five short addresses (OSE-1684). Minted on first ask; the object-scope
  // guard above keeps it inside the caller's brands.
  const adminShortLinksMatch = pathname.match(/^\/api\/v2\/admin\/events\/([^/]+)\/short-links$/);
  if (adminShortLinksMatch && method === 'POST') {
    const reqId = crypto.randomUUID?.() ?? `req-${Date.now()}`;
    const deny = await requireAdmin(request, env, reqId);
    if (deny) return deny;
    return handleAdminEventCode(request, env, adminShortLinksMatch[1]);
  }

  // GET/PUT /api/v2/admin/events/:id/poster-codes — the poster's codes (OSE-1357 p2)
  const adminPosterCodesMatch = pathname.match(/^\/api\/v2\/admin\/events\/([^/]+)\/poster-codes$/);
  if (adminPosterCodesMatch && (method === 'GET' || method === 'PUT')) {
    const reqId = crypto.randomUUID?.() ?? `req-${Date.now()}`;
    const deny = await requireAdmin(request, env, reqId);
    if (deny) return deny;
    if (method === 'GET') return handleAdminGetPosterCodes(request, env, adminPosterCodesMatch[1]);
    const response = await handleAdminPutPosterCodes(request, env, adminPosterCodesMatch[1]);
    if (response.ok) {
      _audit(reqId, 'UPDATE_POSTER_CODES', 'success', 'event', adminPosterCodesMatch[1]);
    }
    return response;
  }

  // GET /api/v2/admin/events/:id/stats — dashboard aggregate counts (OSE-896)
  const adminEventStatsMatch = pathname.match(/^\/api\/v2\/admin\/events\/([^/]+)\/stats$/);
  if (adminEventStatsMatch && method === 'GET') {
    const reqId = crypto.randomUUID?.() ?? `req-${Date.now()}`;
    const deny = await requireAdmin(request, env, reqId);
    if (deny) return deny;
    return handleAdminEventStats(request, env, adminEventStatsMatch[1]);
  }

  // GET /api/v2/admin/events/:id/dashboard — OSE-1468 organizer / partner report.
  // guardAdminObjectScope (above) already 404s an event outside the caller's brands.
  const adminEventDashboardMatch = pathname.match(/^\/api\/v2\/admin\/events\/([^/]+)\/dashboard$/);
  if (adminEventDashboardMatch && method === 'GET') {
    const reqId = crypto.randomUUID?.() ?? `req-${Date.now()}`;
    const deny = await requireAdmin(request, env, reqId);
    if (deny) return deny;
    const who = await reportPlanFor(request, env);
    const id = adminEventDashboardMatch[1];
    const res = await handleEventDashboard(request, env, id, who.plan);
    if (!who.platform) return res;
    const ref = _withReference(res, reqId);
    _audit(ref.ref, 'READ_PAST_PLAN', _auditOutcome(res), 'event', id);
    return ref.res;
  }

  // GET /api/v2/admin/events/:id/pre-event-activity — the organizer's pre-event
  // window: poster short link + QR, and scans/taps/posters/places (counts only)
  const adminPreEventMatch = pathname.match(
    /^\/api\/v2\/admin\/events\/([^/]+)\/pre-event-activity$/
  );
  if (adminPreEventMatch && method === 'GET') {
    const reqId = crypto.randomUUID?.() ?? `req-${Date.now()}`;
    const deny = await requireAdmin(request, env, reqId);
    if (deny) return deny;
    const who = await reportPlanFor(request, env);
    const id = adminPreEventMatch[1];
    const res = await handleAdminPreEventActivity(request, env, id, who.plan);
    if (!who.platform) return res;
    const ref = _withReference(res, reqId);
    _audit(ref.ref, 'READ_PAST_PLAN', _auditOutcome(res), 'event', id);
    return ref.res;
  }

  // POST /api/v2/admin/poster-deployments/backfill-h3 (must match before /:id)
  if (pathname === '/api/v2/admin/poster-deployments/backfill-h3' && method === 'POST') {
    const reqId = crypto.randomUUID?.() ?? `req-${Date.now()}`;
    const deny = await requireAdmin(request, env, reqId);
    if (deny) return deny;
    const offPlatform = await _platformOnly(reqId);
    if (offPlatform) return offPlatform;
    return handleBackfillPosterH3(request, env);
  }

  // GET/PUT/DELETE /api/v2/admin/poster-deployments/:id
  const adminPosterDeploymentMatch = pathname.match(
    /^\/api\/v2\/admin\/poster-deployments\/([^/]+)$/
  );
  if (adminPosterDeploymentMatch) {
    const reqId = crypto.randomUUID?.() ?? `req-${Date.now()}`;
    const deny = await requireAdmin(request, env, reqId);
    if (deny) return deny;
    if (method === 'GET')
      return handleAdminGetPosterDeployment(request, env, adminPosterDeploymentMatch[1]);
    if (method === 'PUT')
      return handleAdminUpdatePosterDeployment(request, env, adminPosterDeploymentMatch[1]);
    if (method === 'DELETE')
      return handleAdminDeletePosterDeployment(request, env, adminPosterDeploymentMatch[1]);
  }

  // ── Admin form export (auth-gated) ─────────────────────────────────────────
  const adminExportMatch = pathname.match(/^\/api\/v2\/admin\/events\/([^/]+)\/forms\/export$/);
  if (adminExportMatch && method === 'GET') {
    const reqId = crypto.randomUUID?.() ?? `req-${Date.now()}`;
    const deny = await requireAdmin(request, env, reqId);
    if (deny) {
      _audit(reqId, 'EXPORT_FORMS', 'denied', 'forms-export', adminExportMatch[1]);
      return deny;
    }
    const res = await handleAdminExport(request, env, adminExportMatch[1]);
    const exportOutcome = res.status < 400 ? 'success' : 'failed';
    _audit(
      reqId,
      'EXPORT_FORMS',
      exportOutcome === 'success' ? 'success' : 'denied',
      'forms-export',
      adminExportMatch[1]
    );
    // OSE-594: log OER emission manifest for forms CSV export (invariant #17)
    ctx.waitUntil(
      logExportManifest(env, {
        export_type: 'UPLOAD_FILE',
        event_id: adminExportMatch[1],
        actor: extractAdminActor(request, env),
        request_id: reqId,
        outcome: exportOutcome,
      })
    );
    return res;
  }

  // ── Admin form endpoints (auth-gated) ──────────────────────────────────────
  const adminFormsMatch = pathname.match(
    /^\/api\/v2\/admin\/events\/([^/]+)\/forms\/(registrations|contacts|checkin-count|surveys|email-signups)$/
  );
  if (adminFormsMatch && method === 'GET') {
    const reqId = crypto.randomUUID?.() ?? `req-${Date.now()}`;
    const deny = await requireAdmin(request, env, reqId);
    if (deny) {
      _audit(reqId, 'READ_FORMS_DATA', 'denied', 'forms', adminFormsMatch[1]);
      return deny;
    }
    const [, eventId, formType] = adminFormsMatch;
    const formsActionMap: Record<string, string> = {
      registrations: 'READ_REGISTRATIONS',
      contacts: 'READ_REGISTRANT_CONTACTS',
      'checkin-count': 'READ_CHECKIN_COUNT',
      surveys: 'READ_SURVEYS',
      'email-signups': 'READ_EMAIL_SIGNUPS',
    };
    let formsRes: Response | undefined;
    switch (formType) {
      case 'registrations':
        formsRes = await handleAdminRegistrations(request, env, eventId);
        break;
      case 'contacts':
        formsRes = await handleAdminRegistrantContacts(request, env, eventId);
        break;
      case 'checkin-count':
        formsRes = await handleAdminCheckinCount(request, env, eventId);
        break;
      case 'surveys':
        formsRes = await handleAdminSurveys(request, env, eventId);
        break;
      case 'email-signups':
        formsRes = await handleAdminEmailSignupCount(request, env, eventId);
        break;
    }
    if (formsRes) {
      _audit(
        reqId,
        formsActionMap[formType] ?? 'READ_FORMS_DATA',
        formsRes.status < 400 ? 'success' : 'denied',
        'forms',
        eventId
      );
      return formsRes;
    }
  }

  // ── Feature Flag Admin routes (auth-gated) ─────────────────────────────────

  // Event-level flag overrides: PUT/DELETE /api/v2/admin/events/:id/flags/:key
  const eventFlagMatch = pathname.match(/^\/api\/v2\/admin\/events\/([^/]+)\/flags\/([^/]+)$/);
  if (eventFlagMatch && (method === 'PUT' || method === 'DELETE')) {
    const reqId = crypto.randomUUID?.() ?? `req-${Date.now()}`;
    const deny = await requireAdmin(request, env, reqId);
    const [, eventId, flagKey] = eventFlagMatch;
    if (deny) {
      _audit(
        reqId,
        method === 'PUT' ? 'SET_EVENT_FLAG' : 'REMOVE_EVENT_FLAG',
        'denied',
        'flag',
        `${eventId}/${flagKey}`
      );
      return deny;
    }
    if (method === 'PUT') {
      // Review 2026-11-04 (OSE-682): an event override is an entitlement write;
      // the handler applies the plan rule, in its own envelope (X-Request-Id).
      const response = await handleSetEventFlag(request, env, eventId, flagKey, reqId, {
        platform: await isPlatformActor(request, env),
      });
      const outcome = _auditOutcome(response);
      _audit(reqId, 'SET_EVENT_FLAG', outcome, 'flag', `${eventId}/${flagKey}`);
      return response;
    }
    const response = await handleRemoveEventFlag(env, eventId, flagKey, reqId);
    const outcome = _auditOutcome(response);
    _audit(reqId, 'REMOVE_EVENT_FLAG', outcome, 'flag', `${eventId}/${flagKey}`);
    return response;
  }

  if (pathname === '/api/v2/admin/flags' && method === 'GET') {
    const reqId = crypto.randomUUID?.() ?? `req-${Date.now()}`;
    const deny = await requireAdmin(request, env, reqId);
    if (deny) return deny;
    return handleListFlags(request, env, reqId);
  }

  if (pathname === '/api/v2/admin/flags/tiers' && method === 'GET') {
    const reqId = crypto.randomUUID?.() ?? `req-${Date.now()}`;
    const deny = await requireAdmin(request, env, reqId);
    if (deny) return deny;
    return handleListTiers(reqId);
  }

  if (pathname === '/api/v2/admin/flags/current-tier' && method === 'GET') {
    const reqId = crypto.randomUUID?.() ?? `req-${Date.now()}`;
    const deny = await requireAdmin(request, env, reqId);
    if (deny) return deny;
    return handleGetCurrentTier(env, reqId);
  }

  if (pathname === '/api/v2/admin/flags/resolve' && method === 'GET') {
    const reqId = crypto.randomUUID?.() ?? `req-${Date.now()}`;
    const deny = await requireAdmin(request, env, reqId);
    if (deny) return deny;
    return handleResolveFlags(request, env, reqId);
  }

  // PUT /api/v2/admin/flags/:key — toggle a global flag
  const flagKeyMatch = pathname.match(/^\/api\/v2\/admin\/flags\/([^/]+)$/);
  if (flagKeyMatch && method === 'PUT') {
    const reqId = crypto.randomUUID?.() ?? `req-${Date.now()}`;
    const deny = await requireAdmin(request, env, reqId);
    if (deny) {
      _audit(reqId, 'SET_FLAG', 'denied', 'flag', flagKeyMatch[1]);
      return deny;
    }
    // R-5 (OSE-850): a global flag is every brand's flag, so key actors only.
    const notKey = requireKeyActor(request, env);
    if (notKey) {
      _audit(reqId, 'SET_FLAG', 'denied', 'flag', flagKeyMatch[1]);
      return notKey;
    }
    const response = await handleSetFlag(request, env, flagKeyMatch[1], reqId);
    const outcome = _auditOutcome(response);
    _audit(reqId, 'SET_FLAG', outcome, 'flag', flagKeyMatch[1]);
    return response;
  }

  if (pathname === '/api/v2/admin/flags/apply-tier' && method === 'POST') {
    const reqId = crypto.randomUUID?.() ?? `req-${Date.now()}`;
    const deny = await requireAdmin(request, env, reqId);
    if (deny) {
      _audit(reqId, 'APPLY_TIER', 'denied', 'flag');
      return deny;
    }
    // R-5 (OSE-850): a tier applies across every brand, so key actors only.
    const notKey = requireKeyActor(request, env);
    if (notKey) {
      _audit(reqId, 'APPLY_TIER', 'denied', 'flag');
      return notKey;
    }
    const response = await handleApplyTier(request, env, reqId);
    const outcome = _auditOutcome(response);
    _audit(reqId, 'APPLY_TIER', outcome, 'flag');
    return response;
  }

  // POST /api/v2/admin/data-subject/erase — GDPR Art. 17 / CCPA erasure (OSE-203)
  if (pathname === '/api/v2/admin/data-subject/erase' && method === 'POST') {
    const reqId = crypto.randomUUID?.() ?? `req-${Date.now()}`;
    const deny = await requireAdmin(request, env, reqId);
    if (deny) {
      _audit(reqId, 'DATA_SUBJECT_ERASE', 'denied', 'data-subject');
      return deny;
    }
    const offPlatform = await _platformOnly(reqId);
    if (offPlatform) return offPlatform;
    const response = await handleDataSubjectErase(request, env);
    _audit(
      reqId,
      'DATA_SUBJECT_ERASE',
      response.status < 400 ? 'success' : 'denied',
      'data-subject'
    );
    return response;
  }

  // POST /api/v2/admin/data-subject/export — GDPR Art. 15 / Art. 20 access
  if (pathname === '/api/v2/admin/data-subject/export' && method === 'POST') {
    const reqId = crypto.randomUUID?.() ?? `req-${Date.now()}`;
    const deny = await requireAdmin(request, env, reqId);
    if (deny) {
      _audit(reqId, 'DATA_SUBJECT_EXPORT', 'denied', 'data-subject');
      return deny;
    }
    const offPlatform = await _platformOnly(reqId);
    if (offPlatform) return offPlatform;
    const response = await handleDataSubjectExport(request, env);
    _audit(
      reqId,
      'DATA_SUBJECT_EXPORT',
      response.status < 400 ? 'success' : 'denied',
      'data-subject'
    );
    return response;
  }

  // ── Admin audit log (OSE-212) ──────────────────────────────────────────────
  if (pathname === '/api/v2/admin/audit-log' && method === 'GET') {
    const reqId = crypto.randomUUID?.() ?? `req-${Date.now()}`;
    const deny = await requireAdmin(request, env, reqId);
    if (deny) return deny;
    // AUD-3 Phase B (OSE-1447): no `scope` is the platform view (platform scope
    // only); `scope=brand` is a brand owner's own rows with masked IPs.
    const auditScope = url.searchParams.get('scope');
    if (auditScope === null) {
      const offPlatform = await _platformOnly(reqId);
      if (offPlatform) return offPlatform;
      return handleListAuditLog(request, env, { kind: 'platform' }, reqId);
    }
    if (!(AUDIT_SCOPES as readonly string[]).includes(auditScope)) {
      return errorResponse('INVALID_SCOPE', 'scope must be one of: brand', 400, request);
    }
    const auditView = await resolveBrandAuditView(_actor, env);
    if (!auditView) {
      _audit(reqId, 'AUDIT_LOG_SCOPE_DENIED', 'denied', 'audit-log', auditScope);
      return Response.json({ ok: false, status: 404, error: 'Not found' }, { status: 404 });
    }
    return handleListAuditLog(request, env, auditView, reqId);
  }

  // ── Admin Logs + Settings screens (first slice) ────────────────────────────
  // The pages carry no rows: the Logs page reads the audit-log route above
  // (brand-scoped by the server), and Settings reads /api/v2/admin/settings,
  // which holds platform constants and the plan, never a tenant table.
  if (
    (pathname === '/api/v2/admin/screens/logs' || pathname === '/api/v2/admin/screens/settings') &&
    method === 'GET'
  ) {
    const deny = await requireAdmin(request, env, crypto.randomUUID?.() ?? `req-${Date.now()}`);
    if (deny) {
      return (request.headers.get('Accept') ?? '').includes('text/html')
        ? handleAdminSignInPage(env)
        : deny;
    }
    return pathname.endsWith('/logs') ? handleAdminLogsPage() : handleAdminSettingsPage();
  }

  if (pathname === '/api/v2/admin/settings' && method === 'GET') {
    const deny = await requireAdmin(request, env, crypto.randomUUID?.() ?? `req-${Date.now()}`);
    if (deny) return deny;
    // detectCurrentTier fails OPEN (an unreadable flag table reads as every flag
    // on, i.e. Enterprise). The page must never claim a plan it could not read,
    // so prove the flag table answers first, and refuse with a 503 if it does not.
    let tier;
    try {
      await listFlags(env.FORMS_DB, { scope: 'global' });
      tier = await detectCurrentTier(env.FORMS_DB);
    } catch {
      return errorResponse('DB_UNAVAILABLE', 'The plan could not be read right now.', 503, request);
    }
    return handleAdminSettings(tier, env as unknown as AdminSettingsEnv);
  }

  // ── Security: rate-limit visibility (OSE-SEC-1) ────────────────────────────
  // GET /api/v2/admin/security/rate-limit-stats
  // Returns the top-10 currently rate-limited buckets (active 60 s windows) from RATE_LIMIT_KV. The
  // `ip`/`top_ips` field names are the API contract; the values are HMAC bucket
  // ids under RATE_LIMIT_KEY_PEPPER (OSE-1447), never addresses.
  // Requires admin auth. Read-only — never modifies KV state.
  if (pathname === '/api/v2/admin/security/rate-limit-stats' && method === 'GET') {
    const reqId = crypto.randomUUID?.() ?? `req-${Date.now()}`;
    const deny = await requireAdmin(request, env, reqId);
    if (deny) return deny;
    const offPlatform = await _platformOnly(reqId);
    if (offPlatform) return offPlatform;
    return handleRateLimitStats(request, env);
  }

  // ── Admin subscribers list (OSE-207) ──────────────────────────────────────
  // PII surface: emails are returned to admins. Each access is audited via
  // logAdminAction so reads of subscriber PII are traceable. Pagination
  // mirrors the audit-log endpoint (created_at-descending cursor).
  if (pathname === '/api/v2/admin/subscribers' && method === 'GET') {
    const reqId = crypto.randomUUID?.() ?? `req-${Date.now()}`;
    const deny = await requireAdmin(request, env, reqId);
    if (deny) return deny;
    const offPlatform = await _platformOnly(reqId);
    if (offPlatform) return offPlatform;
    return handleListSubscribers(request, env, ctx, reqId);
  }

  // ── Admin geocoding (OSE-238) ───────────────────────────────────────────────
  // Translates a human-readable address into { lat, lng, formatted_address }
  // via Google Geocoding API. corridor_id resolution is currently a stub
  // returning null (Option C); BE-24b will fill it in once the corridor
  // geometry source-of-truth lands.
  if (pathname === '/api/v2/admin/geocode' && method === 'POST') {
    const deny = await requireAdmin(request, env, crypto.randomUUID?.() ?? `req-${Date.now()}`);
    if (deny) return deny;
    return handleAdminGeocode(request, env);
  }

  // POST /api/v2/vote/:eventId — one vote (OSE-2128, S4a of OSE-1193; OSE
  // ADR-040). Outside /api/v2/events*. The same kill switch as the read below:
  // with VOTING_ENABLED anything but "on", this block is skipped and the path
  // is the router's own 404. Only POST votes; GET and HEAD fall through to the
  // 404. The handler reads the pass from the body and no browser state; its
  // route limit is S4c's (OSE-2134).
  // POST /api/v2/vote/access: redeem an Access Pass (ADR-040 decision 13).
  // Before the vote route, whose pattern would read "access" as an event id.
  // Limited per caller at the default read limit with the edge layer: a person
  // redeems once a visit, a guesser is slowed, and 256-bit tokens are not
  // guessable anyway.
  if (pathname === '/api/v2/vote/access' && method === 'POST' && votingEnabled(env)) {
    if (await isPublicReadLimited(request, env, 'vote-access')) return publicReadLimitResponse();
    return handleAccessRedeem(request, env);
  }
  // The route limit (ADR-040 decision 5; red-team finding RT-RP-01: until now
  // the vote POST had none). 600 a minute per caller, above the edge layer: a
  // whole room behind one venue address votes on the same song inside a
  // minute. The address is a bucket key only, never stored or logged.
  const voteMatch = pathname.match(/^\/api\/v2\/vote\/([^/]+)$/);
  if (voteMatch && method === 'POST' && votingEnabled(env)) {
    return (await isPublicReadLimited(request, env, 'vote-cast', PUBLIC_PAGE_MAX))
      ? publicReadLimitResponse()
      : handleVote(request, env, voteMatch[1]);
  }
  // POST /api/v2/vote/:eventId/crowd: one Online Pick vote (decision 13). Its
  // own bucket, so a crowd flood never spends the room's.
  const crowdVoteMatch = pathname.match(/^\/api\/v2\/vote\/([^/]+)\/crowd$/);
  if (crowdVoteMatch && method === 'POST' && votingEnabled(env)) {
    if (await isPublicReadLimited(request, env, 'vote-crowd', PUBLIC_PAGE_MAX))
      return publicReadLimitResponse();
    return handleCrowdVote(request, env, crowdVoteMatch[1]);
  }

  // GET /api/v2/vote/:eventId/objects — what a voter can vote on now (OSE-2135,
  // S3c of OSE-1193; OSE ADR-040 decisions 5 and 7). Outside /api/v2/events*.
  // THE KILL SWITCH: with VOTING_ENABLED anything but "on", this block is
  // skipped and the request falls to the router's own 404 at the end, so the
  // path answers exactly as if voting did not exist. On, it is limited per
  // caller at 600 a minute (PUBLIC_PAGE_MAX), above the edge layer: a room of
  // phones behind one venue address opens the voter page at once, and 150
  // readers from one address in 20 s must all be served (the story's load bar).
  const voteObjectsMatch = pathname.match(/^\/api\/v2\/vote\/([^/]+)\/objects$/);
  if (voteObjectsMatch && method === 'GET' && votingEnabled(env)) {
    const id = voteObjectsMatch[1];
    return publicReadLimited(
      'vote-objects',
      (req, e: typeof env) => handleVoteObjects(req, e, id),
      PUBLIC_PAGE_MAX
    )(request, env);
  }

  // ── Public API ─────────────────────────────────────────────────────────────
  if (pathname === '/api/v2/events') {
    // OSE-1247 — rate limited, own bucket: hammering the map must not throttle
    // someone reading the list.
    return publicReadLimited('events-list', handleListEvents)(request, env);
  }

  // OSE-1242 — attendee map data. Cell-scoped; the endpoint refuses
  // coordinates outright so Invariant #1 holds by construction (§6.2b).
  // Must be matched BEFORE '/api/v2/events/:id', or 'map' is read as an id.
  //
  // OSE-1247 — rate limited. The `cell` parameter is an index over geography
  // and a metro is ~2,800 corridor cells, so unlimited this endpoint is a bulk
  // export of every event with coordinates. The limit is a speed bump on
  // enumeration, not an auth boundary; it fails open if KV is unavailable.
  if (pathname === '/api/v2/events/map') {
    return publicReadLimited('events-map', handleEventsMap)(request, env);
  }

  // OSE-2039 — the drawn map for a list of areas, for a reader outside OSE (the
  // OurWKRP showcase build). Cells only, resolution 7 only, a short list; no
  // database is read. Rate-limited like every public read: each request can
  // cost a street-tile read from R2.
  if (pathname === '/api/v2/map/areas' && (method === 'GET' || method === 'HEAD')) {
    return publicReadLimited('map-areas', handleMapAreas)(request, env);
  }

  // ── S-3.5.1: Admin mint endpoint ───────────────────────────────────────────
  // POST /api/v2/admin/events/:id/shared-report/mint-link
  // Admin-auth-gated. Generates a signed bearer token for a given role+depth.
  const mintLinkMatch = pathname.match(
    /^\/api\/v2\/admin\/events\/([^/]+)\/shared-report\/mint-link$/
  );
  if (mintLinkMatch && method === 'POST') {
    // OSE-576: rate limit mint by actor+eventId before paying auth cost
    if (env.RATE_LIMIT_KV) {
      const mintKey = `mint:${clientIp(request)}:${mintLinkMatch[1]}`;
      if (await checkRateLimit(env, mintKey, RATE_LIMIT_MINT_MAX)) {
        return rateLimitResponse();
      }
    }
    const reqId = crypto.randomUUID?.() ?? `req-${Date.now()}`;
    const authRes = await requireAdmin(request, env, reqId);
    if (authRes) {
      _audit(reqId, 'MINT_REPORT_LINK', 'denied', 'shared-report', mintLinkMatch[1]);
      return authRes;
    }
    const res = await handleAdminMintSharedReportLink(request, env, mintLinkMatch[1]);
    _audit(
      reqId,
      'MINT_REPORT_LINK',
      res.status < 400 ? 'success' : 'denied',
      'shared-report',
      mintLinkMatch[1]
    );
    return res;
  }

  // ── OSE-272 Session 5: SharedReport read API ──────────────────────────────
  // POST /api/v2/events/shared-reports/batch
  // Service-token-authenticated batch endpoint. Placed BEFORE the
  // single-event matcher to avoid `shared-reports` being interpreted as
  // an event id.
  if (pathname === '/api/v2/events/shared-reports/batch' && method === 'POST') {
    // OSE-576: rate limit by service token identity (Authorization header hash)
    if (env.RATE_LIMIT_KV) {
      const tokenId = request.headers.get('Authorization')?.slice(-16) ?? clientIp(request);
      const batchKey = `batch:${tokenId}`;
      if (await checkRateLimit(env, batchKey, RATE_LIMIT_BATCH_MAX)) {
        return rateLimitResponse();
      }
    }
    // OSE-682: the batch read follows each event's plan too (read once, fails closed).
    return handleBatchSharedReports(request, env, ctx, () => readReportPlan(env.FORMS_DB));
  }

  // GET /api/v2/family-report — OSE-2241. A parent company's family report by
  // its signed link (Authorization: Bearer). Limited per token, like the event
  // SharedReport read.
  if (pathname === '/api/v2/family-report' && method === 'GET') {
    return publicReadLimited(
      'family-report',
      handlePublicFamilyReport,
      RATE_LIMIT_MAX,
      familyReportBucketKey
    )(request, env);
  }

  // GET /api/v2/events/:id/shared-report
  // Signed-link-authenticated single-event SharedReport read.
  const sharedReportMatch = pathname.match(/^\/api\/v2\/events\/([^/]+)\/shared-report$/);
  if (sharedReportMatch && method === 'GET') {
    // OSE-1421: `poster_attribution` is a live join, so an unlimited poll lets a
    // link holder watch one poster's floored count tick. 60 per minute, keyed on
    // the signed-link token (address when there is none). The limit lives HERE
    // at the route, like the other public reads, so an unlimited report read is
    // visibly unlimited when you read this file.
    const id = sharedReportMatch[1];
    return publicReadLimited(
      'shared-report',
      // OSE-682: the plan caps depth. The lookup reads the plan flag (event
      // override, then global), runs only after the token checks out, and fails
      // closed: an unreadable forms database reads as Local, never as paid.
      (req, e: typeof env) =>
        handleGetSharedReport(req, e, id, ctx, () => isPaidReportEnabled(e.FORMS_DB, id)),
      RATE_LIMIT_MAX,
      sharedReportBucketKey
    )(request, env);
  }

  // /api/v2/events/:id
  const eventMatch = pathname.match(/^\/api\/v2\/events\/([^/]+)$/);
  if (eventMatch) {
    return handleGetEvent(request, env, eventMatch[1]);
  }

  // ── Public sponsor endpoints (no auth) ─────────────────────────────────────

  // GET /api/v2/events/:id/sponsors
  const eventSponsorsMatch = pathname.match(/^\/api\/v2\/events\/([^/]+)\/sponsors$/);
  if (eventSponsorsMatch && method === 'GET') {
    return handleGetSponsorsForEvent(request, env, eventSponsorsMatch[1]);
  }

  // GET /api/v2/events/:id/sponsor-bundle
  const sponsorBundleMatch = pathname.match(/^\/api\/v2\/events\/([^/]+)\/sponsor-bundle$/);
  if (sponsorBundleMatch && method === 'GET') {
    return handleGetSponsorBundle(request, env, sponsorBundleMatch[1]);
  }

  // GET /api/v2/events/:id/display-config — the TV's saved order, dwell and
  // league links/sheets. Public read, so rate-limited; a 304 is cheap but
  // still counts, and the TV only checks once a minute.
  const displayConfigMatch = pathname.match(/^\/api\/v2\/events\/([^/]+)\/display-config$/);
  if (displayConfigMatch && method === 'GET') {
    const id = displayConfigMatch[1];
    return publicReadLimited('display-config', (req, e: typeof env) =>
      handleDisplayConfig(req, e, id)
    )(request, env);
  }

  // GET /api/v2/events/:id/league-board — the TV's league card (OSE-528): next
  // matches by court, latest scores, brackets. Labels and scores only, never a
  // count of people. Public read, rate-limited; the TV checks every 30 seconds.
  const leagueBoardMatch = pathname.match(/^\/api\/v2\/events\/([^/]+)\/league-board$/);
  if (leagueBoardMatch && method === 'GET') {
    const id = leagueBoardMatch[1];
    return publicReadLimited('league-board', (req, e: typeof env) => handleLeagueBoard(req, e, id))(
      request,
      env
    );
  }

  // GET /api/v2/events/:id/poster-bundle
  const posterBundleMatch = pathname.match(/^\/api\/v2\/events\/([^/]+)\/poster-bundle$/);
  if (posterBundleMatch && method === 'GET') {
    return handleGetPosterBundle(request, env, posterBundleMatch[1]);
  }

  // POST /api/v2/events/:id/sponsors/:sid/impression
  // D3 (CCR 2026-09-14): per-IP rate-limited so a flood can't inflate a sponsor's
  // proof-layer numbers. The handler separately rejects any (event,sponsor) pair
  // that is not a resolved, brand-matched placement.
  //
  // OSE-1310: this route limit is the READ-sized 120/min allowance, which is a
  // backstop, not the control — 120 writes/min into a billing-adjacent table is
  // too generous to be one. The real filter (bot classification, replay dedup,
  // and a write-sized cadence ceiling) lives in lib/invalid-traffic.ts and runs
  // inside the handler, where it can see the beacon's surface/placement.
  const impressionMatch = pathname.match(
    /^\/api\/v2\/events\/([^/]+)\/sponsors\/([^/]+)\/impression$/
  );
  if (impressionMatch && method === 'POST') {
    return publicReadLimited('sponsor-impression', (req, e: typeof env) =>
      handleLogImpression(req, e, impressionMatch[1], impressionMatch[2])
    )(request, env);
  }

  // POST /api/v2/events/:id/sponsors/:sid/click
  const clickMatch = pathname.match(/^\/api\/v2\/events\/([^/]+)\/sponsors\/([^/]+)\/click$/);
  if (clickMatch && method === 'POST') {
    return publicReadLimited('sponsor-click', (req, e: typeof env) =>
      handleLogClick(req, e, clickMatch[1], clickMatch[2])
    )(request, env);
  }

  // POST /api/v2/sponsor/placements/:id/respond — sponsor accepts / declines a
  // placement from their own page. Authorized by the sponsor-home token in the
  // body (never admin); ownership proven in SQL inside the handler. Rate limit
  // lives HERE at the route (CCR-PR567 re-run item 9), like sponsor-impression/
  // -click above, so the limit is visible in the router rather than buried in
  // the handler — a respond route that is NOT limited is visibly not limited.
  const placementRespondMatch = pathname.match(
    /^\/api\/v2\/sponsor\/placements\/([^/]+)\/respond$/
  );
  if (placementRespondMatch && method === 'POST') {
    return publicReadLimited(
      'sponsor-respond',
      (req, e: typeof env) => handleSponsorPlacementRespond(req, e, placementRespondMatch[1]),
      60
    )(request, env);
  }

  // POST /api/v2/sponsor/requests — a sponsor asks to back an event from their
  // own page (sponsor discovery, lib/sponsor-discovery). Token in the body, the
  // brand from the signed claim; stored switched OFF until the organizer
  // approves (ADR-019). Rate-limited here, at the route, like respond above.
  if (pathname === '/api/v2/sponsor/requests' && method === 'POST') {
    return publicReadLimited('sponsor-request', handleSponsorRequestCreate, 30)(request, env);
  }

  // POST /api/v2/sponsors/draft — onboarding draft capture (invite-token auth, OSE-732).
  // Public route: authorized by a signed sponsor invite token (NOT admin bearer);
  // brand scope comes from the token claim. Placed before the /:id/logo matcher so
  // the literal 'draft' segment is never mistaken for a sponsor id.
  if (pathname === '/api/v2/sponsors/draft' && method === 'POST') {
    return handleCreateSponsorDraft(request, env);
  }

  // POST /api/v2/sponsors/draft/:draftToken/asset/:format — per-format asset
  // upload for an onboarding draft (invite-token auth, R2 sponsors/ namespace, OSE-733).
  const draftAssetMatch = pathname.match(/^\/api\/v2\/sponsors\/draft\/([^/]+)\/asset\/([^/]+)$/);
  if (draftAssetMatch && method === 'POST') {
    return handleSponsorAssetUpload(request, env, draftAssetMatch[1], draftAssetMatch[2]);
  }

  // GET /api/v2/sponsors/:id/asset/:format — always-200 per-format asset serve
  // (R2 | logo proxy | UEC monogram), extends the OSE-288 pipeline (OSE-735).
  const assetMatch = pathname.match(/^\/api\/v2\/sponsors\/([^/]+)\/asset\/([^/]+)$/);
  if (assetMatch && method === 'GET') {
    return handleSponsorAsset(request, env, assetMatch[1], assetMatch[2]);
  }

  // GET /api/v2/sponsors/:id/logo — proxy external logo through worker (OSE-288).
  // Retained as a back-compat alias with its unchanged OSE-288 contract.
  const logoMatch = pathname.match(/^\/api\/v2\/sponsors\/([^/]+)\/logo$/);
  if (logoMatch && method === 'GET') {
    return handleSponsorLogo(request, env, logoMatch[1]);
  }

  // GET /api/v2/uploads/*key — serve R2 file (OSE-200)
  const uploadServeMatch = pathname.match(/^\/api\/v2\/uploads\/(.+)$/);
  if (uploadServeMatch && method === 'GET') {
    return handleGetUploadedFile(request, env, uploadServeMatch[1]);
  }

  // ── Google Maps venue image proxy (OSE-217) ────────────────────────────────
  // GET /api/v2/maps/venue-image?event=<id>
  // Proxies Google Static Maps API server-side so the API key never reaches
  // the browser. Each cache miss is a billed Google load, so the route is
  // rate-limited, keyed by a public event (never free text) and edge-cached
  // (handlers/venue-image.ts).
  if (pathname === '/api/v2/maps/venue-image' && method === 'GET') {
    return publicReadLimited('venue-image', handleVenueImage)(request, env);
  }

  // ── Public: self-delete a registration (OSE-659) ───────────────────────────
  // DELETE on the register path — the attendee removes their own opt-in PII
  // before TTL, authenticated only by the registered email's hash (#1 — no new
  // identity surface). Writes only to FORMS_DB.
  const selfDeleteMatch = pathname.match(/^\/api\/v2\/events\/([^/]+)\/forms\/register$/);
  if (selfDeleteMatch && method === 'DELETE') {
    const limited = await formRouteLimit(request, env, selfDeleteMatch[1]);
    if (limited) return limited;
    return handleSelfDeleteRegistration(request, env, selfDeleteMatch[1]);
  }

  // ── Public form endpoints (no auth) ────────────────────────────────────────
  const publicFormsMatch = pathname.match(
    /^\/api\/v2\/events\/([^/]+)\/forms\/(register|checkin|survey|email-signup)$/
  );
  if (publicFormsMatch && method === 'POST') {
    const [, eventId, formType] = publicFormsMatch;

    // Rate limit (OSE-552, OSE-1509): edge layer, then the per-IP KV count.
    const limited = await formRouteLimit(request, env, eventId);
    if (limited) return limited;

    // Event lifecycle guard: reject submissions for non-active events.
    // Only blocks if the event row explicitly exists with a non-active status;
    // unknown event IDs pass through for backward compat with un-seeded test fixtures.
    // Hoisted to outer scope so phase gate below can access legal_clearance_tier.
    // The dates set when a registration expires (OSE-826): the day after the
    // event when that is later than 90 days from now.
    type FormEventRow = {
      status: string;
      legal_clearance_tier: number | null;
      start_date: string | null;
      end_date: string | null;
      starts_at: string | null;
      timezone: string | null;
      link_out: number | null;
    };
    let eventRow: FormEventRow | null = null;
    if (env.DB) {
      eventRow = await env.DB.prepare(
        `SELECT status, legal_clearance_tier, start_date, end_date, starts_at, timezone, ${linkOutSql()} AS link_out
           FROM events WHERE id = ?`
      )
        .bind(eventId)
        .first<FormEventRow>();
      // Link-out listing (owner 2026-11-28, lib/event-settings.ts): the host
      // takes sign-ups on its own site, so OurSharedEvents takes in nothing for
      // this event. Every form type is refused, before any flag or FORMS_DB read,
      // so an old poster code or a hand-made request cannot store an answer.
      if (eventRow && eventRow.link_out === 1) {
        return Response.json(
          {
            ok: false,
            status: 403,
            code: 'LINK_OUT_LISTING',
            error: "This event takes sign-ups on the host's own site",
          },
          { status: 403 }
        );
      }
      if (eventRow) {
        const { allowed, reason } = assertRenderable(parseEventState(eventRow.status), 'public');
        if (!allowed) {
          return Response.json(
            {
              ok: false,
              status: 410,
              code: 'EVENT_NOT_ACTIVE',
              error: reason ?? 'This event is not accepting submissions',
            },
            { status: 410 }
          );
        }
      }
    }

    // An event that is over takes no sign-ups (owner 2026-12-09). The register
    // page already sends the visitor to the event page; this refuses a saved or
    // hand-made request. Check-in keeps its own rules.
    if (formType === 'register' && eventRow && eventPhaseOf(eventRow) === 'post_event') {
      return Response.json(
        {
          ok: false,
          status: 410,
          code: 'EVENT_OVER',
          error: 'This event is over, so it is not taking sign-ups',
        },
        { status: 410 }
      );
    }

    // Feature flag check: is this form type enabled for this event?
    const flagKey = `forms.${formType}`;
    const enabled = await isFeatureEnabled(env.FORMS_DB, flagKey, eventId);
    if (!enabled) {
      return Response.json(
        {
          ok: false,
          status: 403,
          code: 'FORM_DISABLED',
          error: `${formType} is not enabled for this event`,
        },
        { status: 403 }
      );
    }

    // Regulatory phase gate (OSE-73 / ADMIN-2):
    // Only fires when the event row exists in DB — unknown event IDs pass through
    // for backward compat with un-seeded test fixtures.
    // survey + email-signup require Phase 2 (personal data collection).
    const FORM_PHASE_REQUIREMENTS: Partial<Record<string, number>> = {
      survey: 2,
      'email-signup': 2,
    };
    const requiredPhase = FORM_PHASE_REQUIREMENTS[formType];
    if (requiredPhase) {
      // Fail-closed (OSE-1270): a personal-data form (survey / email-signup) may be
      // submitted ONLY against an EXISTING, Phase-2-cleared event. A missing event
      // has no clearance, so it counts as Phase 0 and is blocked. The prior
      // `&& eventRow` guard let an unknown event id pass straight through — and
      // because form_surveys / email_signups carry no FK to events, the PII then
      // persisted against a phantom, never-cleared event (a covenant-floor breach:
      // PII collected outside a legally-cleared context). Non-phase forms
      // (register / checkin) keep the un-seeded-fixture pass-through above; only the
      // Phase-2 personal-data forms fail closed here. A missing event and an
      // uncleared event both return PHASE_REQUIRED (no existence disclosure).
      const actualPhase = eventRow ? (eventRow.legal_clearance_tier ?? 1) : 0;
      if (actualPhase < requiredPhase) {
        return Response.json(
          {
            ok: false,
            status: 403,
            code: 'PHASE_REQUIRED',
            error: `This form requires regulatory clearance Phase ${requiredPhase}`,
          },
          { status: 403 }
        );
      }
    }

    switch (formType) {
      case 'register':
        return handleFormRegistration(
          request,
          env,
          eventId,
          eventRow?.end_date ?? eventRow?.start_date ?? null
        );
      case 'checkin':
        return handleFormCheckin(request, env, eventId);
      case 'survey':
        return handleFormSurvey(request, env, eventId);
      case 'email-signup':
        return handleFormEmailSignup(request, env, eventId);
    }
  }

  // ── Public form pages (QR→form landing) ───────────────────────────────────
  // A trailing slash is a fat finger, not a different page (OSE-1754).
  const formPageMatch = pathname.match(/^\/forms\/([^/]+)\/?$/);
  if (formPageMatch && method === 'GET') {
    return limitedPage('form-page', pathname, undefined, (req, e: typeof env) =>
      handleFormPage(req, e, formPageMatch[1])
    )(request, env);
  }

  // ── Subscribe (email capture) ─────────────────────────────────────────────
  if (pathname === '/subscribe' || pathname === '/signup' || pathname === '/newsletter') {
    if (method === 'POST') return handleSubscribe(request, env);
    return Response.json(
      { ok: false, error: 'Method not allowed' },
      { status: 405, headers: { Allow: 'POST' } }
    );
  }

  // ── Landing page ──────────────────────────────────────────────────────────
  if (
    pathname === '/' ||
    pathname === '/home' ||
    pathname === '/welcome' ||
    pathname === '/landing' ||
    pathname === '/about' ||
    pathname === '/info'
  ) {
    // OSE-1986: limited per caller. Every request here reads the event list
    // from D1 and, with an archive loaded, the street tiles from R2 (threat
    // TL-100). One scope for the landing and its aliases; a refused reader gets
    // a page in their language, not the API's JSON.
    return publicPageLimited(
      'landing',
      (req, e: typeof env) => handleLandingPage(e, ctx, req),
      (req) => pageLimitResponse(req, undefined, '/')
    )(request, env);
  }

  // ── The attendee map's own address (owner, 2026-11-11; OSE-1990) ──────────
  // The landing page, opened on its map view. It makes the landing's reads, so
  // it is counted in the landing's scope: a second address is no second
  // allowance (OSE-1986).
  if (pathname === '/map') {
    return publicPageLimited(
      'landing',
      (req, e: typeof env) => handleLandingPage(e, ctx, req, undefined, { mapFirst: true }),
      (req) => pageLimitResponse(req, undefined, '/map')
    )(request, env);
  }

  // ── Landing "Use my location": a rough box in, the nearest zip out ────────
  // Owner 2026-10-10. POST only (the box travels in the body, never the
  // address); anything else is sent to the landing page. lib/landing-where.ts.
  if (pathname === '/near') {
    return publicReadLimited('near', handleNear)(request, env);
  }

  // ── Public event calendar download (OSE-1358) ─────────────────────────────
  const eventCalendarMatch = pathname.match(/^\/events\/([^/]+)\/calendar\.ics$/);
  if (eventCalendarMatch && method === 'GET') {
    // Rate-limited like every public read (OSE-2022). It had no limit before.
    return publicReadLimited('event-calendar', (req, e: typeof env) =>
      handleEventCalendar(req, e, eventCalendarMatch[1])
    )(request, env);
  }

  // ── A brand's calendar feed (OSE-2013) ────────────────────────────────────
  // The brand is read as typed: a segment that is not a brand id (an encoded
  // character included) is a 404 from the handler, the same as an unknown brand.
  const brandCalendarMatch = pathname.match(/^\/brands\/([^/]+)\/calendar\.ics$/);
  if (brandCalendarMatch && method === 'GET') {
    return publicReadLimited('brand-calendar', (req, e: typeof env) =>
      handleBrandCalendar(req, e, brandCalendarMatch[1], ctx)
    )(request, env);
  }

  // /events/<id>/tv and /events/<id>/poster are the addresses the platform
  // writes for an event's TV and poster; the pages read the id from the path.
  // /display?event= and /poster?event= keep working (printed and saved links).
  const eventScreenMatch = pathname.match(/^\/events\/([A-Za-z0-9_-]{1,128})\/(tv|poster)$/);
  if (eventScreenMatch && (method === 'GET' || method === 'HEAD')) {
    return eventScreenMatch[2] === 'tv'
      ? limitedPage('display-page', pathname, undefined, (_req, e: typeof env) =>
          handleDisplayPage(e)
        )(request, env)
      : limitedPage('poster-page', pathname, undefined, (req, e: typeof env) =>
          handlePosterPage(e, req)
        )(request, env);
  }
  // Its forms too: /events/<id>/register, /checkin, /survey and /updates (the
  // email signup). /forms/<id>?type= keeps answering for printed and saved links.
  const eventFormMatch = pathname.match(
    /^\/events\/([A-Za-z0-9_-]{1,128})\/(register|checkin|survey|updates)$/
  );
  if (eventFormMatch && (method === 'GET' || method === 'HEAD')) {
    return limitedPage('form-page', pathname, undefined, (req, e: typeof env) =>
      handleFormPage(req, e, eventFormMatch[1], 1, eventFormMatch[2] as EventFormScreen)
    )(request, env);
  }

  // ── The voter page (OSE-2129, OSE ADR-040) — /events/<id>/vote ────────────
  // The room's vote code lands here through /q with the pass in the fragment.
  // Matched before the event page's /events/<id>/<name>, which would otherwise
  // take "vote" as a name (canonical.ts keeps "vote" out of event names).
  // Rate-limited like the stall pages; past the limit, the house page. Not on
  // the language layer yet: under /es/ it is the ordinary 404.
  // GET /access: the Access Pass page (decision 13). No token reaches the server here.
  if (pathname === '/access' && method === 'GET') {
    if (await isPublicReadLimited(request, env, 'vote-access-page', PUBLIC_PAGE_MAX))
      return publicReadLimitResponse();
    return handleAccessPage();
  }
  // GET /events/:id/online-pick: the Online Pick's page (decision 13).
  const onlinePickMatch = pathname.match(/^\/events\/([^/]{1,200})\/online-pick$/);
  if (onlinePickMatch && method === 'GET') {
    if (await isPublicReadLimited(request, env, 'vote-page')) {
      return renderErrorPage(429, 'Too many requests', 'Give it a minute and try again.');
    }
    return handleVotePage(request, env, onlinePickMatch[1], 'crowd');
  }
  const votePageMatch = pathname.match(/^\/events\/([^/]{1,200})\/vote$/);
  if (votePageMatch && method === 'GET') {
    if (await isPublicReadLimited(request, env, 'vote-page')) {
      return renderErrorPage(429, 'Too many requests', 'Give it a minute and try again.');
    }
    return handleVotePage(request, env, votePageMatch[1]);
  }

  // ── A stall at a fair (OSE-1998, OSE ADR-034) — /events/<id>/booths/<number>
  // The public key is the number on the table card, read in any case. Every
  // segment that reaches here is answered by the handler, so a malformed id or
  // number gets the same 404 as an unknown stall. Rate-limited as a public read
  // here at the route; past the limit a person gets the house page, not JSON.
  // Not on the language layer: under /es/ it is the ordinary 404.
  const boothPageMatch = pathname.match(/^\/events\/([^/]{1,200})\/booths\/([^/]{1,200})$/);
  if (boothPageMatch && method === 'GET') {
    if (await isPublicReadLimited(request, env, 'booth-page')) {
      return renderErrorPage(429, 'Too many requests', 'Give it a minute and try again.');
    }
    return handleBoothPage(request, env, boothPageMatch[1], boothPageMatch[2]);
  }

  // ── The referee screen and its two calls (Part of OSE-2239) ──────────────
  // No account: the seat code in the JSON body is the key. One tight limit per
  // caller across the screen and both calls, so a code cannot be guessed.
  if (pathname === '/referee' && method === 'GET') {
    if (await isPublicReadLimited(request, env, 'referee-screen')) {
      return renderErrorPage(429, 'Too many requests', 'Give it a minute and try again.');
    }
    return handleRefereeScreen();
  }
  const refereeResultMatch = pathname.match(
    /^\/api\/v2\/referee\/fixtures\/([^/]{1,128})\/result$/
  );
  if (
    (pathname === '/api/v2/referee/matches' && method === 'POST') ||
    (refereeResultMatch && method === 'PUT')
  ) {
    if (await checkRateLimitAtomic(env, `referee:${clientIp(request)}`, RATE_LIMIT_REFEREE_MAX)) {
      return rateLimitResponse(RATE_LIMIT_REFEREE_MAX);
    }
    return refereeResultMatch
      ? handleRefereeResult(request, env, refereeResultMatch[1])
      : handleRefereeMatches(request, env);
  }

  // ── A league's schedule and standings (leagues phase 1, OSE-527) ─────────
  // Public, no cookie, rate-limited in its own scope; past the limit, the house
  // page. On the language layer since OSE-2257: `/es/competitions/<id>` above.
  const competitionPageMatch = pathname.match(/^\/competitions\/([^/]{1,200})$/);
  if (competitionPageMatch && method === 'GET') {
    if (await isPublicReadLimited(request, env, 'competition-page')) {
      return renderErrorPage(429, 'Too many requests', 'Give it a minute and try again.');
    }
    return handleCompetitionPage(request, env, competitionPageMatch[1]);
  }

  // ── A fair's stalls (OSE-1998, OSE ADR-034) — /events/<id>/booths ─────────
  // Matched before the event page's /events/<id>/<name>, which would otherwise
  // take "booths" as a name (canonical.ts keeps "booths" out of event names).
  // Rate-limited like the stall page, counted apart; past the limit, the same
  // house page. Not on the language layer: under /es/ it is the ordinary 404.
  const boothListMatch = pathname.match(/^\/events\/([^/]{1,200})\/booths$/);
  if (boothListMatch && method === 'GET') {
    if (await isPublicReadLimited(request, env, 'booth-list-page')) {
      return renderErrorPage(429, 'Too many requests', 'Give it a minute and try again.');
    }
    return handleBoothListPage(request, env, boothListMatch[1]);
  }

  // ── Public event landing page (OSE-243a) ──────────────────────────────────
  // /events/:id renders the 5W content + venue map + anonymity affordance.
  // Recipients land here from /s/:code shortlinks (OSE-240). Phase-aware
  // dispatch: pre_event = full render, event/post_event = minimal stub.
  // MUST appear before the generic /events match below or the more-specific
  // path is shadowed.
  // /events/<id>/<readable-name> (OSE-1684): the same page; the handler
  // forwards a name that is not the event's own to the right one.
  const eventNamedMatch = pathname.match(/^\/events\/([A-Za-z0-9_-]{1,128})\/([a-z0-9-]{1,100})$/);
  if (eventNamedMatch && method === 'GET') {
    return limitedPage('event-page', pathname, undefined, (req, e: typeof env) =>
      handlePublicEventPage(req, e, eventNamedMatch[1], eventNamedMatch[2])
    )(request, env);
  }
  if (pathname.startsWith('/events/') && method === 'GET') {
    const eventId = pathname.slice('/events/'.length);
    // Reject sub-paths like /events/:id/whatever — those don't exist yet.
    if (eventId && !eventId.includes('/')) {
      return limitedPage('event-page', pathname, undefined, (req, e: typeof env) =>
        handlePublicEventPage(req, e, eventId)
      )(request, env);
    }
  }

  // GET /sponsor?t=<token> — the sponsor's own page (token-gated, read-limited).
  if (pathname === '/sponsor' && method === 'GET') {
    return handleSponsorHomePage(request, env);
  }

  // Public sponsor card (0083): where a tap on a sponsor with no website lands.
  // Rate-limited inside the handler (it renders an HTML 429, not JSON).
  const sponsorCardMatch = pathname.match(/^\/sponsors\/([^/]+)$/);
  if (sponsorCardMatch && method === 'GET') {
    return handleSponsorCardPage(request, env, sponsorCardMatch[1]);
  }

  // ── Public pages ───────────────────────────────────────────────────────────
  // OSE-1520: /public was the same page as /events at a second address. One
  // address now; the query string (?when=, ?q=) rides along.
  // /schedule, /calendar, /agenda and /lineup were the same page at four more
  // addresses, indexable as duplicates; they join /public (technical-SEO audit).
  if (
    (pathname === '/public' ||
      pathname === '/schedule' ||
      pathname === '/calendar' ||
      pathname === '/agenda' ||
      pathname === '/lineup') &&
    (method === 'GET' || method === 'HEAD')
  ) {
    const target = new URL(request.url);
    target.pathname = '/events';
    return Response.redirect(target.toString(), 301);
  }
  // /event and /event/<rest> are the singular people type; they forward to the
  // plural, rest of the path and query string kept (/event/:id → /events/:id,
  // /event/:id/calendar.ics → its .ics). `/event/` alone is an unknown path.
  if (
    (pathname === '/event' || (pathname.startsWith('/event/') && pathname.length > 7)) &&
    (method === 'GET' || method === 'HEAD')
  ) {
    const target = new URL(request.url);
    target.pathname = '/events' + pathname.slice('/event'.length);
    return Response.redirect(target.toString(), 301);
  }
  if (pathname === '/events') {
    // OSE-1986: limited per caller, its own scope.
    return publicPageLimited(
      'events-page',
      (req, e: typeof env) => handlePublicPage(e, ctx, req),
      (req) => pageLimitResponse(req, undefined, '/events')
    )(request, env);
  }

  // ── Admin aliases ─────────────────────────────────────────────────────────
  // Same R-001 HTML-vs-JSON-aware auth pattern as /admin proper.
  if (pathname === '/manage' || pathname === '/dashboard' || pathname === '/create') {
    const deny = await requireAdmin(request, env, crypto.randomUUID?.() ?? `req-${Date.now()}`);
    if (deny) {
      const accept = request.headers.get('Accept') ?? '';
      if (method === 'GET' && accept.includes('text/html')) {
        return handleAdminSignInPage(env);
      }
      return deny;
    }
    return handleAdminPage(env);
  }

  // ── CEO Briefing (OSE-574 — SERVER-SIDE auth gate) ────────────────────────
  // The full confidential briefing (revenue model, IP portfolio, risk register,
  // OurWKRP entity, CEO handoff) is embedded directly in the served HTML, and
  // the embedded React PIN gate is a CLIENT-SIDE convenience only: both the PIN
  // and every section's content ship in the page payload, so an unauthenticated
  // GET could read the entire briefing straight from the HTML source. Prior code
  // served the page with no server check — a plain `curl /briefing` leaked it in
  // full. requireAdmin now runs BEFORE any HTML is produced: unauthenticated
  // requests receive the standard 401 JSON (or a CF Access 302 redirect when CF
  // Access fronts the route) and never see page content. The in-app PIN remains
  // as a secondary lock, not the sole gate.
  if (
    (pathname === '/briefing' || pathname === '/overview' || pathname === '/summary') &&
    method === 'GET'
  ) {
    const reqId = crypto.randomUUID?.() ?? `req-${Date.now()}`;
    const deny = await requireAdmin(request, env, reqId);
    if (deny) return deny;
    const offPlatform = await _platformOnly(reqId);
    if (offPlatform) return offPlatform;
    return handleBriefingPage();
  }

  // ── MVP surfaces (display, poster, shared report) ─────────────────────────
  if (
    pathname === '/display' ||
    pathname === '/tv' ||
    pathname === '/kiosk' ||
    pathname === '/screen'
  ) {
    return limitedPage('display-page', pathname, undefined, (_req, e: typeof env) =>
      handleDisplayPage(e)
    )(request, env);
  }

  if (
    pathname === '/poster' ||
    pathname === '/posters' ||
    pathname === '/flyers' ||
    pathname === '/tabletop' ||
    pathname === '/tent' ||
    pathname === '/signage'
  ) {
    // OSE-310: handler reads `request` to look up the format via
    // posterProductForPath() and attach data-poster-format to body.
    return limitedPage('poster-page', pathname, undefined, (req, e: typeof env) =>
      handlePosterPage(e, req)
    )(request, env);
  }

  // GET /family-report?token=… — OSE-2241. The page a corporate sponsor opens
  // from the parent company's link. Server-rendered, no script, never cached.
  if (pathname === '/family-report' && (method === 'GET' || method === 'HEAD')) {
    return publicReadLimited(
      'family-report-page',
      handleFamilyReportPage,
      RATE_LIMIT_MAX,
      familyReportBucketKey
    )(request, env);
  }

  if (
    pathname === '/sharedReport' ||
    pathname === '/report' ||
    pathname === '/analytics' ||
    pathname === '/reports' ||
    pathname === '/insights' ||
    pathname === '/stats'
  ) {
    // OSE-682 (PO, 2026-08-10): everyone gets a SharedReport. The page loads on
    // every plan; what it shows is decided once, at the read API, where a plan
    // without the paid report caps every viewer at Local (capDepthToPlan). This
    // used to refuse the whole page on Free (OSE-1206's 403), which left a Free
    // event with no report at all.
    return limitedPage('report-page', pathname, undefined, (_req, e: typeof env) =>
      handleSharedReportPage(e)
    )(request, env);
  }

  // ── Privacy policy (BE-10) ─────────────────────────────────────────────────
  if ((pathname === '/privacy' || pathname === '/privacy-policy') && method === 'GET') {
    return handlePrivacyPage(request, env);
  }

  // ── 404 ────────────────────────────────────────────────────────────────────
  return Response.json({ ok: false, status: 404, error: 'Not found' }, { status: 404 });
}

// ─── Rate-limit stats handler (OSE-SEC-1) ─────────────────────────────────────
//
// GET /api/v2/admin/security/rate-limit-stats
//
// Returns the top-10 currently rate-limited buckets: windows still active now
// (each RATE_LIMIT_WINDOW_MS, 60 s). There is no hourly rollup; for history, use
// Cloudflare Security → Events. A bucket counts when it has tripped its own
// stored limit (isBucketTripped: 10 mint, 30 batch, 60 default, 120 public reads).
//
// Response shape (field names are the contract; `ip` values are keyed bucket
// ids under RATE_LIMIT_KEY_PEPPER, OSE-1447, never addresses):
// {
//   ok: true,
//   generated_at: ISO string,
//   window: "60s (active rate-limit windows)",
//   rate_limit_max: number,           // the default limit
//   total_rate_limited_ips: number,
//   top_ips: [{ ip: string, count: number, limit: number, reset_at: ISO string }]
// }

async function handleRateLimitStats(request: Request, env: RouterEnv): Promise<Response> {
  const corsOriginHeader = corsOrigin(request);
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'Cache-Control': 'no-store',
    ...(corsOriginHeader ? { 'Access-Control-Allow-Origin': corsOriginHeader } : {}),
  };

  const now = Date.now();
  const tripped: Array<{ id: string; entry: RateLimitEntry }> = [];
  try {
    for await (const bucket of scanRateLimitBuckets(env.RATE_LIMIT_KV)) {
      if (isBucketTripped(bucket.entry)) tripped.push(bucket); // the scan yields live windows only
    }
  } catch (err) {
    return Response.json(
      {
        ok: false,
        status: 500,
        error: 'Failed to read rate-limit KV',
        detail: err instanceof Error ? err.message : String(err),
      },
      { status: 500, headers }
    );
  }

  tripped.sort((a, b) => b.entry.count - a.entry.count);
  return Response.json(
    {
      ok: true,
      generated_at: new Date(now).toISOString(),
      window: '60s (active rate-limit windows)',
      rate_limit_max: RATE_LIMIT_MAX,
      total_rate_limited_ips: tripped.length,
      top_ips: tripped.slice(0, 10).map(({ id, entry }) => ({
        ip: id,
        count: entry.count,
        limit: bucketLimit(entry),
        reset_at: new Date(entry.resetAt).toISOString(),
      })),
    },
    { status: 200, headers }
  );
}
