/**
 * Links im Fliesstext.
 *
 * Ein Text-Baustein bleibt reiner Text – kein HTML, das jemand im CMS
 * eintippen und damit die Seite veraendern koennte. Links stehen darin in
 * der Schreibweise, die man aus vielen Programmen kennt:
 *
 *   Mehr dazu im [Merkblatt](https://www.skkab.ch/merkblatt.pdf).
 *
 * Die Website macht daraus ein anklickbares Wort; dargestellt wird es mit
 * normalen Angular-Bindungen, nie als HTML. Erlaubt sind nur Adressen, die
 * mit https://, http://, mailto: oder "/" (eine Seite dieses Auftritts)
 * beginnen. Alles andere bleibt als Text stehen, wie es geschrieben wurde –
 * so kann auch ein "javascript:" nie zum Link werden.
 *
 * Der Link-Baustein bleibt daneben bestehen: er ist fuer einen Verweis, der
 * fuer sich allein steht.
 */

/** Ein Stueck eines Absatzes: Text, oder ein Link mit seinem Text. */
export interface TextPart {
  text: string;
  /** Ziel, wenn das Stueck ein Link ist; sonst leer. */
  href: string;
  /** Fuehrt der Link weg von dieser Seite? Dann in einem neuen Fenster. */
  external: boolean;
}

/** [Linktext](Adresse) – der Linktext ohne eckige Klammern, die Adresse ohne Leerzeichen. */
const LINK = /\[([^\]\n]+)\]\(([^)\s]+)\)/g;

/** Darf diese Adresse ein Link werden? */
export function isAllowedLinkTarget(href: string): boolean {
  return /^(https?:\/\/[^\s]+|mailto:[^\s]+|\/[^\s]*)$/i.test(href) && !href.startsWith('//');
}

/**
 * Ergaenzt eine Adresse, wie Menschen sie eintippen: "www.ehb.swiss" wird
 * zu "https://www.ehb.swiss", "name@schule.ch" zu "mailto:name@schule.ch".
 */
export function normalizeLinkTarget(raw: string): string {
  const value = raw.trim();
  if (value === '') return '';
  if (/^[^\s@/]+@[^\s@/]+\.[^\s@/]+$/.test(value)) return `mailto:${value}`;
  if (/^www\./i.test(value)) return `https://${value}`;
  return value;
}

/** Zerlegt einen Absatz in Text und Links. */
export function parseInlineLinks(text: string): TextPart[] {
  const parts: TextPart[] = [];
  let last = 0;

  for (const match of text.matchAll(LINK)) {
    const [whole, label, href] = match;
    const start = match.index ?? 0;
    // Nicht erlaubte Adressen bleiben einfach Teil des Textes.
    if (!isAllowedLinkTarget(href)) continue;

    if (start > last) {
      parts.push({ text: text.slice(last, start), href: '', external: false });
    }
    parts.push({ text: label, href, external: !href.startsWith('/') && !href.startsWith('mailto:') });
    last = start + whole.length;
  }

  if (last < text.length) {
    parts.push({ text: text.slice(last), href: '', external: false });
  }
  return parts;
}

/** Der Absatz ohne Link-Schreibweise: nur der lesbare Text. */
export function stripInlineLinks(text: string): string {
  return parseInlineLinks(text)
    .map((part) => part.text)
    .join('');
}

/**
 * Schreibt einen Link fuer den Text-Baustein. Eckige Klammern im Linktext
 * wuerden die Schreibweise sprengen und werden darum zu runden.
 */
export function formatInlineLink(label: string, href: string): string {
  const safeLabel = label.replace(/\[/g, '(').replace(/\]/g, ')').replace(/\s+/g, ' ').trim();
  return `[${safeLabel}](${href})`;
}
