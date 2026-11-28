/**
 * The landing area's filters folded behind one "Filters" chip on a phone (the
 * attendee-map grade of 2026-11-17: on a phone the map started about two
 * screens down, under the view, window, type and online chips). Used by
 * landing-area.ts.
 *
 * Under FILTERS_FOLD_PX the window, type and Where groups are hidden until the
 * Filters chip is pressed. The chip is the label of a checkbox that sits with
 * the area's radios, so the fold is CSS only, like the filters themselves, and
 * nothing about it is stored. From FILTERS_FOLD_PX up the groups always show
 * and the chip does not.
 *
 * A module of its own for the same reason as map-zoom-style.ts: the ADR-008
 * design check gives each source file one 400-char inline style budget. No
 * colour is set here; the chip's look is the shared filter chip's.
 *
 * On a phone the hidden radios shrink to 1 px. They are never pressed (their
 * labels are, and the radios take no pointer), but at their default 13 px a
 * radio whose label is folded away read as a small touch target in the phone
 * audit (mobile-workability.spec.ts, PR checks of 2026-11-17).
 *
 * The type radios are left out of the fold: their labels are the icon slider,
 * which is always on screen (OSE-2207), so the radios keep their focus.
 *
 * A control whose label is not on screen is not in the tab order either (WCAG
 * 2.4.7 Focus Visible, 4.1.2; the map's accessibility audit of 2026-11-18): the
 * checkbox comes before the folded groups' radios, so while the chip is not
 * pressed those radios take no focus, and from FILTERS_FOLD_PX up, where the chip
 * is hidden, the checkbox is too. A radio that takes no display still works the
 * rules that read its :checked state.
 */

/** Screen width, in px, from which the filters always show. */
export const FILTERS_FOLD_PX = 600;

/** The checkbox the Filters chip labels. */
export const FILTERS_TOGGLE_ID = 'filters-open';

/**
 * The checkbox itself. It must come before the folded groups (and the chip's
 * row) as their sibling, since every fold rule is a `~` rule. `open` starts it
 * pressed: /events opens it when a filter is already set, so the chosen chip and
 * Clear stay in sight after a chip's link reloads the page.
 */
export function filtersToggle(open = false): string {
  return `<input type="checkbox" id="${FILTERS_TOGGLE_ID}" class="toggle-radio"${open ? ' checked' : ''} />`;
}

/**
 * The Filters chip: one shared filter chip (`.disc-chip`) labelling the
 * checkbox. The home page puts it beside List and Map; /events (owner
 * 2026-11-28) puts it under the search box. `text` is already translated.
 */
export function filtersChip(text: string): string {
  return `<div class="disc-chips area-filters-btn"><label class="disc-chip" for="${FILTERS_TOGGLE_ID}" data-testid="area-filters-btn">${text}</label></div>`;
}

export const AREA_FILTERS_STYLE =
  '<style>@media(max-width:599.98px){.toggle-radio{width:1px;height:1px;margin:0}#filters-open:not(:checked)~.toggle-radio:not([name=type]),#filters-open:not(:checked)~.area-filters{display:none}}@media(min-width:600px){.area-filters-btn,#filters-open{display:none}}</style>';
