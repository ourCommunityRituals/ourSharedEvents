/**
 * The code box: a person holding a six-character code can type it, on the page
 * that says a code matched nothing and on the events list (older and disabled
 * users, 10 Dec 2026). Before this the wrong-code page said "type them again"
 * and had no place to type.
 *
 * A plain GET form: no script, a visible label (not a placeholder), a hint, a
 * 48 px field and button, and the same words in every language. It sends the
 * typed text to /events?code=, which only forwards to /e/<code>, so the
 * per-caller guess limit and the same 404 apply (lib/event-code, event-code.ts).
 */
import { describe, it, expect } from 'vitest';
import { JSDOM } from 'jsdom';
import { renderCodeBox } from '../src/lib/event-code-box';
import { deeperDiveBox } from '../src/lib/deeper-dive';
import { LANGUAGES } from '../src/lib/i18n/languages';
import { msg } from '../src/lib/i18n/catalog';

const dom = (html: string) => new JSDOM(`<!doctype html><body>${html}`).window.document;

describe('renderCodeBox', () => {
  it('is a plain GET form to the events list with one code field and a submit button', () => {
    const d = dom(renderCodeBox('en'));
    const form = d.querySelector('form[data-testid="code-box"]')!;
    expect(form.getAttribute('method')).toBe('get');
    expect(form.getAttribute('action')).toBe('/events');
    const input = form.querySelector('input[name="code"]')!;
    expect(input.getAttribute('type')).toBe('text');
    expect(form.querySelector('button[type="submit"]')).not.toBeNull();
    expect(form.querySelectorAll('script').length).toBe(0);
  });

  it('has a visible label tied to the field, and a hint the field points at', () => {
    const d = dom(renderCodeBox('en'));
    const input = d.querySelector('input[name="code"]')!;
    const label = d.querySelector(`label[for="${input.id}"]`)!;
    expect(label.textContent!.trim()).toBe(msg('en', 'code.label'));
    expect(label.className).not.toContain('sr-only');
    const hint = d.getElementById(input.getAttribute('aria-describedby')!)!;
    expect(hint.textContent!.trim()).toBe(msg('en', 'code.hint'));
  });

  it('asks for no autofill, no capital-letter guess work and no spell-check', () => {
    const input = dom(renderCodeBox('en')).querySelector('input[name="code"]')!;
    expect(input.getAttribute('autocomplete')).toBe('off');
    expect(input.getAttribute('autocapitalize')).toBe('characters');
    expect(input.getAttribute('spellcheck')).toBe('false');
    expect(Number(input.getAttribute('maxlength'))).toBeGreaterThanOrEqual(6);
  });

  it('carries no stylesheet of its own: only the hub classes (design check)', () => {
    const html = renderCodeBox('en');
    expect(html).not.toContain('<style');
    expect(html).not.toMatch(/style="/);
    const d = dom(html);
    expect(d.querySelector('input[name="code"]')!.className).toContain('input');
    expect(d.querySelector('button')!.className).toContain('btn btn-primary');
    expect(d.querySelector('.form-hint')).not.toBeNull();
  });

  it('goes to the list in the page language', () => {
    const d = dom(renderCodeBox('es'));
    expect(d.querySelector('form')!.getAttribute('action')).toBe('/es/events');
  });

  it.each(LANGUAGES)('has its own words in %s', (lang) => {
    for (const key of ['code.label', 'code.hint', 'code.go'] as const) {
      expect(msg(lang, key).length, `${lang} ${key}`).toBeGreaterThan(0);
    }
    if (lang !== 'en') {
      expect(msg(lang, 'code.label'), `${lang} label is not English`).not.toBe(
        msg('en', 'code.label')
      );
    }
  });
});

describe('deeperDiveBox: a Deeper Dive that holds markup', () => {
  test('is a closed native details, names its topic, escapes it, and keeps the body as markup', () => {
    const html = deeperDiveBox(
      'Code <b>"x"</b>',
      '<form data-testid="inner"></form>',
      'Más a fondo'
    );
    const d = new JSDOM(html).window.document;
    const det = d.querySelector('details.deeper-dive')!;
    expect(det.hasAttribute('open')).toBe(false);
    expect(d.querySelector('summary')!.getAttribute('aria-label')).toBe(
      'Más a fondo: Code <b>"x"</b>'
    );
    expect(d.querySelectorAll('b')).toHaveLength(0);
    expect(det.querySelector('[data-testid="inner"]')).not.toBeNull();
  });
});
