import { TestBed } from '@angular/core/testing';

import {
  formatInlineLink,
  isAllowedLinkTarget,
  normalizeLinkTarget,
  parseInlineLinks,
  stripInlineLinks,
} from './inline-links';
import { PostSections } from './post-sections/post-sections';
import { textSection } from './post-view';

describe('Links im Fliesstext', () => {
  it('zerlegt einen Absatz in Text und Links', () => {
    const parts = parseInlineLinks('Siehe [Merkblatt](https://skkab.ch/a.pdf) und [Vorstand](/vorstand).');
    expect(parts.map((p) => p.text)).toEqual(['Siehe ', 'Merkblatt', ' und ', 'Vorstand', '.']);
    expect(parts[1]).toEqual({ text: 'Merkblatt', href: 'https://skkab.ch/a.pdf', external: true });
    expect(parts[3]).toEqual({ text: 'Vorstand', href: '/vorstand', external: false });
  });

  it('macht aus gefaehrlichen Adressen keinen Link', () => {
    for (const href of ['javascript:alert(1)', '//evil.example', 'data:text/html,x', 'ftp://x']) {
      const text = `Klick [hier](${href})`;
      expect(parseInlineLinks(text).every((p) => p.href === '')).withContext(href).toBeTrue();
      expect(isAllowedLinkTarget(href)).withContext(href).toBeFalse();
    }
  });

  it('erlaubt E-Mail-Adressen und oeffnet sie nicht in einem neuen Fenster', () => {
    const [, mail] = parseInlineLinks('Schreib an [uns](mailto:info@verband.ch)');
    expect(mail.href).toBe('mailto:info@verband.ch');
    expect(mail.external).toBeFalse();
  });

  it('ergaenzt eingetippte Adressen', () => {
    expect(normalizeLinkTarget('www.ehb.swiss')).toBe('https://www.ehb.swiss');
    expect(normalizeLinkTarget(' name@schule.ch ')).toBe('mailto:name@schule.ch');
    expect(normalizeLinkTarget('/events')).toBe('/events');
  });

  it('schreibt Links ohne eckige Klammern im Linktext', () => {
    expect(formatInlineLink('Info [neu]', 'https://a.ch')).toBe('[Info (neu)](https://a.ch)');
  });

  it('liefert den lesbaren Text ohne Schreibweise', () => {
    expect(stripInlineLinks('Das [Merkblatt](https://a.ch) lesen')).toBe('Das Merkblatt lesen');
  });

  it('zeigt Links auf der Seite als anklickbare Woerter', () => {
    TestBed.configureTestingModule({ imports: [PostSections] });
    const fixture = TestBed.createComponent(PostSections);
    const section = { ...textSection(''), text: 'x', parts: parseInlineLinks('Zum [Merkblatt](https://a.ch/m.pdf), bitte.') };
    fixture.componentRef.setInput('sections', [section]);
    fixture.detectChanges();

    const p: HTMLElement = fixture.nativeElement.querySelector('.section-text');
    const a: HTMLAnchorElement = p.querySelector('a')!;
    expect(p.textContent).toBe('Zum Merkblatt, bitte.');
    expect(a.getAttribute('href')).toBe('https://a.ch/m.pdf');
    expect(a.getAttribute('target')).toBe('_blank');
    expect(a.getAttribute('rel')).toBe('noopener');
  });
});
