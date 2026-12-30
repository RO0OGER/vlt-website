import type { AdminNewsletterSignup } from '../../../shared/admin-api';

/**
 * Baut aus Newsletter-Anmeldungen eine CSV-Datei, die Excel in der Schweiz
 * ohne Umweg richtig oeffnet:
 *
 *   * Semikolon als Trenner. Excel nimmt das Listentrennzeichen aus den
 *     Regionseinstellungen, und in der Schweiz ist das das Semikolon. Mit
 *     Komma landet alles in einer Spalte.
 *   * UTF-8 mit BOM. Ohne die drei Bytes am Anfang liest Excel die Datei als
 *     Windows-1252, und aus "Zürich" wird "ZÃ¼rich".
 *   * Jeder Wert in Anfuehrungszeichen, innere verdoppelt. So stoeren
 *     Semikolon und Anfuehrungszeichen in einem Namen nicht.
 *   * Ein Wert, der mit = + - @ oder einem Tabulator beginnt, bekommt ein
 *     Hochkomma davor. Sonst haelt Excel ihn fuer eine Formel – und ein
 *     "Vorname" wie =HYPERLINK(…) wuerde beim Oeffnen ausgefuehrt.
 */

const BOM = '﻿';
const SEP = ';';
const EOL = '\r\n';

const HEADER = ['E-Mail', 'Vorname', 'Nachname', 'Angemeldet am', 'Bestätigt am'];

/** Ein Wert als CSV-Feld, gegen Formeln geschuetzt. */
export function csvField(value: string): string {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return `"${safe.replace(/"/g, '""')}"`;
}

/** "2026-12-30 14:05:00" → "30.12.2026 14:05". Leer bleibt leer. */
export function csvDate(value: string | null): string {
  const m = value?.match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/);
  return m ? `${m[3]}.${m[2]}.${m[1]} ${m[4]}:${m[5]}` : '';
}

/** Der ganze Dateiinhalt, BOM eingeschlossen. */
export function newsletterCsv(rows: readonly AdminNewsletterSignup[]): string {
  const lines = [HEADER.map(csvField).join(SEP)];
  for (const row of rows) {
    lines.push(
      [row.email, row.vorname, row.nachname, csvDate(row.createdAt), csvDate(row.confirmedAt)]
        .map(csvField)
        .join(SEP),
    );
  }
  return BOM + lines.join(EOL) + EOL;
}

/** Dateiname mit dem heutigen Datum: newsletter-anmeldungen-2026-12-30.csv */
export function newsletterCsvName(today: string): string {
  return `newsletter-anmeldungen-${today}.csv`;
}
