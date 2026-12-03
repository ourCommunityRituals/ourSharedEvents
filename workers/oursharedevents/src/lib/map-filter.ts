import { escapeHtml } from './html-escape.js';

/** Per-event classes, not their union: all selected filters must match one event. */
export function mapFilterEvents(classes: readonly (readonly string[])[]): string {
  const combinations = new Set<string>();
  for (const event of classes) {
    const groups = [
      event.filter((c) => c.startsWith('when-')),
      event.filter((c) => c.startsWith('cat-')),
      event.filter((c) => c.startsWith('format-')),
      event.filter((c) => c.startsWith('modality-')),
      event.filter((c) => c === 'daylight'),
    ];
    let tokens = groups[0]!.map((c) => [c]);
    for (const group of groups.slice(1)) {
      tokens = [...tokens, ...tokens.flatMap((token) => group.map((c) => [...token, c]))];
    }
    for (const token of tokens) if (token.length > 1) combinations.add(token.join('|'));
  }
  return ` data-amap-combos="${escapeHtml([...combinations].join(' '))}"`;
}

/** Rules for each possible selection, in the order the radio groups appear. */
export function mapFilterRules(groups: readonly (readonly string[])[]): string {
  let choices = groups[0]!.map((c) => [c]);
  for (const group of groups.slice(1)) {
    choices = [...choices, ...choices.flatMap((choice) => group.map((c) => [...choice, c]))];
  }
  return choices
    .filter((choice) => choice.length > 1)
    .map((choice) => {
      const selected = choice.map((c) => `input[data-map-filter="${c}"]:checked`).join(' ~ ');
      return `${selected} ~ .area [data-amap-combos]:not([data-amap-combos~="${choice.join('|')}"]){display:none}`;
    })
    .join('\n');
}
