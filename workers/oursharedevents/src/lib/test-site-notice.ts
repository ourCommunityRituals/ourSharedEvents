/**
 * test-site-notice.ts: the "Testing purposes only." band on staging pages.
 *
 * The staging site carries real-world data (owner 2026-11-06: one staging site,
 * loaded from the fixed seed of real events and businesses), so every staging
 * HTML page says it is for testing and that its listings come from public
 * sources and are not an endorsement. The guard is exactly
 * `WORKER_ENV === 'staging'`: development, test and production never render it.
 *
 * `data-wizard-keep` keeps it shown while the admin setup wizard hides the other
 * direct children of <body> (admin.html, body.wizard-active).
 *
 * Colours come from the spine tokens only (no raw hex), which pages get from
 * `/ui.css` (@ocr/ui). The band sits on `--status-warn` and its text is
 * `--ground`: charcoal on amber in the dark theme (9.5:1) and creme on brown in
 * the light theme (5.1:1), both AA. The fallbacks are CSS keywords (not hex) for a
 * page that does not link `/ui.css`: it still shows a legible, bordered band.
 *
 * Stacking: the band is `position:relative` with z-index 9000: above the fixed
 * layers the templates use, and below the focused skip links (9999 at top:0 in
 * display.html and public.html), so a keyboard user still sees the skip link
 * over the band. It sits
 * in flow at the top of <body>, so it pushes content down and scrolls away with
 * the page. It is not sticky: a sticky band at top:0 would cover the sticky
 * toolbars that also sit at top:0 (the admin preview toolbar, the theme bar, the
 * briefing header). The z-index keeps a fixed layer from covering it while it is
 * in view, the TV display included (a flex column body with `min-height:100vh`).
 *
 * Language: the band speaks the page's language, read from the page's own
 * `<html lang>` (a Spanish event page says "Solo para pruebas."). A page with
 * no `lang`, or one the catalog does not have, gets English.
 *
 * Layout and clock (owner 2026-11-28): the text sits at the end side (right in
 * a left-to-right page) and the last line is the date and time, so a
 * screenshot of a staging page carries when it was taken. The server writes
 * the time in UTC; a small inline script then shows the visitor's own local
 * time, with its zone, from the browser clock, and keeps it current. Nothing
 * leaves the browser and no outside service is used: the time zone is never
 * sent to the server (AGENTS.md invariant 3, place not person).
 *
 * The script obeys the page's own Content-Security-Policy without reading the
 * header: it goes in just before `</body>` and carries the nonce of the page's
 * own scripts (`<script nonce>`). A page with no nonce'd script (a
 * `script-src 'none'` page, for one) gets no clock script and keeps the UTC
 * time.
 */

import { msg } from './i18n/catalog';
import { DEFAULT_LANG, INTL_LOCALE, isLang, type Lang } from './i18n/languages';

export const TEST_SITE_NOTICE_TESTID = 'test-site-notice';
export const TEST_SITE_NOTICE_TIME_TESTID = 'test-site-notice-time';

const STYLE =
  `.ose-test-notice{position:relative;z-index:9000;box-sizing:border-box;min-height:44px;width:100%;padding:.5rem 1rem;` +
  `display:flex;flex-direction:column;gap:.25rem;align-items:flex-end;justify-content:center;` +
  `background:var(--status-warn,Canvas);color:var(--ground,CanvasText);` +
  `border-bottom:2px solid var(--status-warn,CanvasText);text-align:end;` +
  `font:600 1rem/1.3 system-ui,-apple-system,sans-serif;overflow-wrap:anywhere}` +
  `.ose-test-notice p{margin:0}` +
  `.ose-test-notice time{font-variant-numeric:tabular-nums}`;

/** Date, time and zone, as the clock shows them (with seconds, for screenshots). */
const CLOCK_FORMAT: Intl.DateTimeFormatOptions = {
  year: 'numeric',
  month: 'short',
  day: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
  second: '2-digit',
  timeZoneName: 'short',
};

/** The server's time for the band: UTC, because the server never learns the visitor's zone. */
export function utcStamp(lang: Lang, now: Date): string {
  try {
    return new Intl.DateTimeFormat(INTL_LOCALE[lang], { ...CLOCK_FORMAT, timeZone: 'UTC' }).format(
      now
    );
  } catch {
    return `${now.toISOString().slice(0, 19).replace('T', ' ')} UTC`;
  }
}

/**
 * The browser side: shows the visitor's local date, time and zone in the band
 * and refreshes it every second. Reads only the browser clock; sends nothing.
 * The locale is a fixed value from INTL_LOCALE, never request input.
 */
export function clockScript(lang: Lang): string {
  const opts = JSON.stringify(CLOCK_FORMAT);
  return (
    `(function(){var f;try{f=new Intl.DateTimeFormat(${JSON.stringify(INTL_LOCALE[lang])},${opts})}catch(e){return}` +
    `function t(){var n=new Date(),s=f.format(n),i=n.toISOString();` +
    `document.querySelectorAll('[data-testid="${TEST_SITE_NOTICE_TIME_TESTID}"]').forEach(function(e){e.textContent=s;e.setAttribute('datetime',i)})}` +
    `t();setInterval(t,1000)})();`
  );
}

/** A nonce as a CSP nonce may be spelled (base64 or base64url); anything else is not copied. */
const NONCE_RE = /^[A-Za-z0-9+/_=-]{8,200}$/;

/** The clock script tag, carrying the page's own script nonce. */
export function clockScriptTag(lang: Lang, nonce: string): string {
  return `<script nonce="${nonce}">${clockScript(lang)}</script>`;
}

export function testSiteNoticeMarkup(lang: Lang = DEFAULT_LANG, opts: { now?: Date } = {}): string {
  const now = opts.now ?? new Date();
  const detail = `<p>${msg(lang, 'testSite.listings')}</p>`;
  const time =
    `<p><time data-testid="${TEST_SITE_NOTICE_TIME_TESTID}" datetime="${now.toISOString()}">` +
    `${utcStamp(lang, now)}</time></p>`;
  return (
    `<style>${STYLE}</style>` +
    `<div class="ose-test-notice" role="note" data-testid="${TEST_SITE_NOTICE_TESTID}" data-wizard-keep>` +
    `<p><strong>${msg(lang, 'testSite.headline')}</strong></p>${detail}${time}</div>`
  );
}

/**
 * Prepend the notice to every staging HTML page. Any other environment, and any
 * non-HTML response, comes back untouched (same object). A page with no
 * `<body>` is passed through by HTMLRewriter unchanged.
 *
 * A response that names a Content-Encoding (anything but `identity`) also comes
 * back untouched: its body may already be encoded bytes (`encodeBody: 'manual'`),
 * and HTMLRewriter would parse those as text and could corrupt them. No handler
 * sets the header today; the Worker's own pages leave encoding to the runtime.
 * Streamed bodies are fine: HTMLRewriter finds `<body>` across chunk boundaries.
 * `<html>` opens before `<body>`, so its `lang` is known when the band goes in.
 */
export function injectTestSiteNotice(res: Response, env: { WORKER_ENV?: string }): Response {
  if (env.WORKER_ENV !== 'staging') return res;
  const type = res.headers.get('content-type') || '';
  if (!type.toLowerCase().startsWith('text/html')) return res;
  const encoding = (res.headers.get('content-encoding') || '').trim().toLowerCase();
  if (encoding !== '' && encoding !== 'identity') return res;
  let lang: Lang = DEFAULT_LANG;
  let nonce: string | null = null;
  return new HTMLRewriter()
    .on('html', {
      element(el) {
        const tag = (el.getAttribute('lang') || '').trim().toLowerCase();
        if (isLang(tag)) lang = tag;
      },
    })
    .on('script[nonce]', {
      element(el) {
        const n = (el.getAttribute('nonce') || '').trim();
        if (!nonce && NONCE_RE.test(n)) nonce = n;
      },
    })
    .on('body', {
      element(el) {
        el.prepend(testSiteNoticeMarkup(lang), { html: true });
        el.onEndTag((end) => {
          if (nonce) end.before(clockScriptTag(lang, nonce), { html: true });
        });
      },
    })
    .transform(res);
}
