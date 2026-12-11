/**
 * Deeper Dive: the one way a page tucks away an explanation (owner,
 * 2026-11-27). An outlined arrow button labelled "Deeper Dive" opens a small
 * window with a short paragraph. What would make a phone screen busy sits behind
 * it instead. The outline uses the accent, so a user who needs the words to act
 * can see there is more to read.
 *
 * Only for what helps, never for what a user must know to act: a must-know
 * stays on the screen (owner, 2026-11-27).
 *
 * Native <details>, so it needs no script, opens and closes on a tap, Enter or
 * Space, and tells a screen reader it is expanded or collapsed. The button keeps
 * the 48 px tap height of every .btn. Colours come from /ui.css only.
 * `topic` names what it explains for a screen reader; `text` is escaped here.
 */
import { escapeHtml as esc } from './html-escape';

export function deeperDive(
  topic: string,
  text: string,
  testId?: string,
  /** The button's word in the page's language (OSE-2257); English by default. */
  label = 'Deeper Dive'
): string {
  const id = testId ? ` data-testid="${esc(testId)}"` : '';
  return `<details class="deeper-dive"><summary class="btn btn-outline" aria-label="${esc(label)}: ${esc(topic)}">${esc(label)} ›</summary><p class="detail-card-sub"${id}>${esc(text)}</p></details>`;
}

/**
 * A Deeper Dive that holds markup, not a paragraph: for a small control that
 * would crowd the screen if it were always in view (the /events code box, owner
 * 2026-12-11). Same button, same native <details>, closed by default. `bodyHtml`
 * is trusted markup built by the caller; `topic` and `label` are escaped here.
 */
export function deeperDiveBox(topic: string, bodyHtml: string, label = 'Deeper Dive'): string {
  return `<details class="deeper-dive"><summary class="btn btn-outline" aria-label="${esc(label)}: ${esc(topic)}">${esc(label)} ›</summary><div>${bodyHtml}</div></details>`;
}
