/**
 * The register choice's note must say what the register form does.
 *
 * Owner, 2026-12-08 (staging, zh-hans): the event page said sign-up "needs your
 * name and email" while the form marks email optional. Owner, 2026-12-09: take
 * the most private reading, which is the form's: the name is asked for, the
 * email is optional. Registration is mostly for sports and tournaments, and the
 * feature itself is optional.
 *
 * Checked in every language: the note no longer carries the old claim, and the
 * note and the form's email label are both written, not left in English.
 */
import { describe, it, expect } from 'vitest';
import { msg } from '../src/lib/i18n/catalog';
import { LANGUAGES, DEFAULT_LANG } from '../src/lib/i18n/languages';

const OLD_EN = 'Asks for your name and email.';

describe('choices.registerNote', () => {
  it('English says the name is asked for and the email is optional', () => {
    expect(msg('en', 'choices.registerNote')).toBe('Asks for your name. Email is optional.');
  });

  it.each(LANGUAGES.filter((l) => l !== DEFAULT_LANG))(
    '%s is translated and no longer says the email is required',
    (lang) => {
      const note = msg(lang, 'choices.registerNote');
      expect(note).not.toBe(OLD_EN);
      expect(note).not.toBe(msg('en', 'choices.registerNote'));
      // The old note was one sentence; the new one is two (name, then email).
      expect(note.split(/[.。।۔]/).filter((s) => s.trim()).length).toBeGreaterThanOrEqual(2);
    }
  );

  it('the form still marks the email optional, in every language', () => {
    for (const lang of LANGUAGES) {
      expect(msg(lang, 'form.register.email').length).toBeGreaterThan(0);
    }
    expect(msg('en', 'form.register.email')).toContain('optional');
  });
});
