/**
 * The code box (older and disabled users, 10 Dec 2026).
 *
 * A person holding a six-character event code types it here. It is a plain GET
 * form: no script, a label you can see (not a placeholder), a hint under it,
 * and the hub's own field and button classes (`.input` is 44 px with 16 px
 * text; this file carries no stylesheet, the design check forbids one). It sends the typed text to the events
 * list as `?code=`, which only forwards to `/e/<code>` (handlePublicPage), so
 * the per-caller guess limit and the one 404 page apply exactly as for a
 * typed address. Nothing is stored and nothing is checked here.
 *
 * Owner, 2026-12-11: nobody wants to type a code; QR codes and short links are
 * how people reach an event. So on the public /events list the box is not shown
 * up front: it sits inside a closed Deeper Dive (lib/event-discovery). On the
 * wrong-code page it stays in the open, for a person whose code did not work.
 */
import { msg } from './i18n/catalog';
import { DEFAULT_LANG, type Lang } from './i18n/languages';
import { withLangPrefix } from './i18n/path-prefix';

/** Longest text taken from the field: a code with spaces or dashes still fits. */
export const CODE_BOX_MAX = 12;

export function renderCodeBox(lang: Lang = DEFAULT_LANG): string {
  return `
  <form class="form-field" method="get" action="${withLangPrefix(lang, '/events')}" data-testid="code-box">
    <label for="code-box-input">${msg(lang, 'code.label')}</label>
    <input id="code-box-input" class="input" type="text" name="code" maxlength="${CODE_BOX_MAX}" autocomplete="off" autocapitalize="characters" spellcheck="false" aria-describedby="code-box-hint" data-testid="code-box-input" />
    <p id="code-box-hint" class="form-hint">${msg(lang, 'code.hint')}</p>
    <button type="submit" class="btn btn-primary" data-testid="code-box-go">${msg(lang, 'code.go')}</button>
  </form>`;
}
