/**
 * The code box (older and disabled users, 10 Dec 2026).
 *
 * A person holding a six-character event code types it here. It is a plain GET
 * form: no script, a label you can see (not a placeholder), a hint under it, a
 * 48 px field and button, 16 px text. It sends the typed text to the events
 * list as `?code=`, which only forwards to `/e/<code>` (handlePublicPage), so
 * the per-caller guess limit and the one 404 page apply exactly as for a
 * typed address. Nothing is stored and nothing is checked here.
 */
import { msg } from './i18n/catalog';
import { DEFAULT_LANG, type Lang } from './i18n/languages';
import { withLangPrefix } from './i18n/path-prefix';

/** Longest text taken from the field: a code with spaces or dashes still fits. */
export const CODE_BOX_MAX = 12;

const STYLE = `<style>
    .code-box { display: flex; flex-wrap: wrap; gap: .5rem; align-items: center; margin: 1rem 0; text-align: start; max-width: 520px; }
    .code-box-label { flex: 1 1 100%; font-size: 1rem; font-weight: 600; color: var(--text); }
    .code-box-input { flex: 1 1 10rem; min-height: 48px; font-size: 1.125rem; letter-spacing: .12em; text-transform: uppercase; padding: 0 .75rem; color: var(--text); background: var(--surface); border: 1px solid var(--border); border-radius: 6px; }
    .code-box-go { min-height: 48px; padding: 0 1.25rem; font-size: 1rem; font-weight: 600; color: var(--on-accent); background: var(--accent); border: 0; border-radius: 6px; cursor: pointer; }
    .code-box-hint { flex: 1 1 100%; margin: 0; font-size: 1rem; color: var(--text-muted); }
    .code-box-input:focus-visible, .code-box-go:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  </style>`;

export function renderCodeBox(lang: Lang = DEFAULT_LANG): string {
  return `${STYLE}
  <form class="code-box" method="get" action="${withLangPrefix(lang, '/events')}" data-testid="code-box">
    <label class="code-box-label" for="code-box-input">${msg(lang, 'code.label')}</label>
    <input id="code-box-input" class="code-box-input" type="text" name="code" maxlength="${CODE_BOX_MAX}" autocomplete="off" autocapitalize="characters" spellcheck="false" aria-describedby="code-box-hint" data-testid="code-box-input" />
    <button type="submit" class="code-box-go" data-testid="code-box-go">${msg(lang, 'code.go')}</button>
    <p id="code-box-hint" class="code-box-hint">${msg(lang, 'code.hint')}</p>
  </form>`;
}
