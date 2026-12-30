import type { AdminNewsletterSignup } from '../../../shared/admin-api';
import { csvDate, csvField, newsletterCsv, newsletterCsvName } from './newsletter-csv';

const row = (over: Partial<AdminNewsletterSignup> = {}): AdminNewsletterSignup => ({
  id: 1,
  email: 'anna@beispiel.ch',
  vorname: 'Anna',
  nachname: 'Müller',
  createdAt: '2026-12-30 14:05:00',
  confirmedAt: '2026-12-30 14:20:00',
  transferredAt: null,
  status: 'confirmed',
  ...over,
});

describe('CSV der Newsletter-Anmeldungen', () => {
  it('beginnt mit BOM und trennt mit Semikolon', () => {
    const csv = newsletterCsv([row()]);
    expect(csv.charCodeAt(0)).toBe(0xfeff);
    const lines = csv.slice(1).split('\r\n');
    expect(lines[0]).toBe('"E-Mail";"Vorname";"Nachname";"Angemeldet am";"Bestätigt am"');
    expect(lines[1]).toBe('"anna@beispiel.ch";"Anna";"Müller";"30.12.2026 14:05";"30.12.2026 14:20"');
  });

  it('verdoppelt Anfuehrungszeichen und laesst Semikolons im Feld', () => {
    expect(csvField('Hans "Hansi"; Meier')).toBe('"Hans ""Hansi""; Meier"');
  });

  it('entschaerft Werte, die Excel fuer Formeln hielte', () => {
    expect(csvField('=HYPERLINK("x")')).toBe(`"'=HYPERLINK(""x"")"`);
    expect(csvField('+41')).toBe(`"'+41"`);
    expect(csvField('-1')).toBe(`"'-1"`);
    expect(csvField('@SUM(A1)')).toBe(`"'@SUM(A1)"`);
    expect(csvField('Anna')).toBe('"Anna"');
  });

  it('formatiert Daten schweizerisch und laesst fehlende leer', () => {
    expect(csvDate('2027-03-01 08:30:59')).toBe('01.03.2027 08:30');
    expect(csvDate(null)).toBe('');
  });

  it('nennt die Datei nach dem Tag', () => {
    expect(newsletterCsvName('2026-12-30')).toBe('newsletter-anmeldungen-2026-12-30.csv');
  });
});
