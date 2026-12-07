/**
 * The numbered list under the landing's map, kept on the page and not shown
 * (owner, 2026-11-21: "if the list is required to populate the page keep, but
 * do not display on the page").
 *
 * The page needs it: the "Near me" distance (lib/area-tabs-script.ts) learns
 * which area each event card is in from its rows, and "Show where I am"
 * (lib/map-pan-script.ts) writes each area's distance on them. It is also the
 * map in words for a screen reader, so it stays in the page and is read out.
 *
 * Hidden the accessible way: no box on screen, still read by a screen reader.
 * Its links can take keyboard focus, so the list shows itself while one of them
 * has focus (WCAG 2.4.7: a focused control is never off screen), and hides
 * again when focus leaves it. No colour is set here.
 *
 * A module of its own for the same reason as map-zoom-style.ts: the ADR-008
 * design check gives each source file one 400-char inline style budget.
 */
export const MAP_LIST_HIDDEN_CLASS = 'amap-quiet';

export const MAP_LIST_STYLE = `<style>.${MAP_LIST_HIDDEN_CLASS}:not(:focus-within){position:absolute;width:1px;height:1px;margin:-1px;padding:0;overflow:hidden;clip-path:inset(50%);white-space:nowrap;border:0}</style>`;

/**
 * Wide screens (owner, 2026-12-07: "the list should not be listed on the home
 * page"). A map whose hexagons are links only from 480, 640 or 760 px (links
 * 1, 2, 3 in attendee-map.ts) shows its list below that width, a phone's way
 * in, and hides it from there up, where every hexagon can be tapped or clicked.
 * Hidden the same accessible way as above. One rule is sent, for the map's step.
 */
export const MAP_LIST_WIDE_CLASS = 'amap-q';
const WIDE_FROM_PX = [480, 640, 760] as const;

export function mapListWideStyle(step: 1 | 2 | 3): string {
  return `<style>@media(min-width:${WIDE_FROM_PX[step - 1]}px){.${MAP_LIST_WIDE_CLASS}${step}:not(:focus-within){position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}}</style>`;
}
