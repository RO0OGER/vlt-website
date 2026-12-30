# Deploy auf cyon

Was auf dem Server von cyon eingerichtet und geändert werden muss, damit die
neue Website mit API, CMS und Newsletter-Anmeldung läuft. Teil A gilt für die
Testphase, Teil B für die Aufschaltung unter `verband-technologie.ch`.

> **Nie Passwörter, `ip_salt` oder andere Geheimnisse in dieses Dokument,
> ins Repository oder in einen Chat kopieren.** `api/config.php` steht in
> `.gitignore` und existiert nur auf dem Server.

## Was wo liegt

| Teil | Ort | Hinweis |
|---|---|---|
| Website (Angular) | Inhalt von `dist/vlt-website/` | Inklusive `.htaccess` für das SPA-Routing |
| API und CMS-Schnittstelle | `api/` auf dem Server | `api/.htaccess` verteilt alles an `api/index.php` |
| Zugangsdaten | `api/config.php` | Vorlage: `api/config.example.php` |
| Datenbank | MySQL `verbandi_redesign` | API-Benutzer: `verbandi_vlt_ro` |
| Bilder und Dokumente | `medien/` | Hochgeladenes liegt unter `medien/uploads/` |

Lokal gibt es kein PHP. Alles PHP wird erst auf cyon wirklich ausgeführt und
getestet.

---

## Teil A: Newsletter-Anmeldung einrichten (Testphase)

### 1. Datenbank sichern

phpMyAdmin → Datenbank `verbandi_redesign` → Reiter **Exportieren** → Datei
lokal aufbewahren.

### 2. Migration einspielen

phpMyAdmin → Reiter **SQL** → Inhalt von
`api/migrations/010_newsletter_anmeldungen.sql` einfügen → **OK**.

Danach erscheint links die Tabelle `newsletter_signups`.

Die `GRANT`-Zeilen im Kopf der Datei sind nur Kommentare. Rechte vergibt man
bei cyon nicht per SQL (der phpMyAdmin-Benutzer `cpses_…` darf das nicht),
sondern wie in Schritt 3.

### 3. Rechte des API-Benutzers prüfen

cyon-Kundenkonto → Datenbanken → bei **`verbandi_vlt_ro`** auf
**Rechte verwalten**. Angehakt sein müssen:

- [ ] SELECT
- [ ] INSERT
- [ ] UPDATE
- [ ] DELETE

Mehr braucht die API nicht. CREATE, DROP und ALTER bleiben aus.

### 4. `api/config.php` ergänzen

Auf dem Server in `api/config.php` vor `'debug'` einfügen:

```php
    // E-Mail
    'mail_from'      => 'noreply@verband-technologie.ch',
    'mail_from_name' => 'Verband Lehrende Technologie',

    // Adresse der NEUEN Seite, ohne Schraegstrich am Ende (siehe unten)
    'site_url' => 'https://ADRESSE-DER-NEUEN-SEITE',

    // Newsletter
    'newsletter_notify' => '',
    'ip_salt'           => 'ZUFALLSWERT',
```

**`site_url` in der Testphase:** Unter `verband-technologie.ch` läuft noch
WordPress. Steht hier die Hauptdomain, führt der Link in der
Bestätigungsmail auf die WordPress-Fehlerseite («Ups …»). Darum bis zur
Aufschaltung die Adresse eintragen, unter der die neue Seite gerade läuft,
also die Seite, auf der das Formular ausgefüllt wird.

**`ip_salt`:** einmal würfeln, z. B. lokal in PowerShell:

```
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

Den Wert nur in `config.php` eintragen. Fehlt er oder ist er kürzer als
32 Zeichen, nimmt die API keine Anmeldungen an.

**`newsletter_notify`:** leer bedeutet, dass bei einer neuen Anmeldung kein
Hinweis per Mail verschickt wird. Wer einen Hinweis möchte, trägt hier eine
Adresse ein.

### 5. Dateien hochladen

Per FTP auf den Server:

- [ ] `api/index.php`
- [ ] `api/admin.php`
- [ ] `api/mail.php` (neu)
- [ ] `api/formulare.php` (neu)
- [ ] `api/newsletter.php` (neu)
- [ ] Website: `npm run build`, dann den Inhalt von `dist/vlt-website/`

`api/config.php` dabei **nicht** überschreiben.

### 6. Testen

Kurzcheck: `https://…/api/` im Browser öffnen. In der Liste müssen
`POST /api/newsletter` und `POST /api/newsletter/confirm` stehen.

| # | Schritt | Erwartet |
|---|---|---|
| 1 | Auf `/newsletter` mit eigener Testadresse anmelden | «Fast geschafft: Wir haben dir eine E-Mail geschickt …» |
| 2 | Postfach prüfen, auch den Spam-Ordner | Mail von noreply@verband-technologie.ch, Umlaute korrekt |
| 3 | CMS → Newsletter-Anmeldungen → «Unbestätigt» | Testadresse steht da |
| 4 | Link in der Mail öffnen, noch nicht klicken | Seite der **neuen** Website mit Knopf «Anmeldung bestätigen» |
| 5 | Knopf klicken | «Geschafft, du bist dabei!» |
| 6 | Denselben Link nochmals öffnen und klicken | «Dieser Link ist ungültig, abgelaufen oder wurde schon verwendet …» |
| 7 | CMS → «Neu» | Testadresse ist «Bestätigt» |
| 8 | Mind. 5 Minuten warten, dieselbe Adresse nochmals anmelden | Gleiche Meldung wie bei 1. Mail «Du bist bereits für den Newsletter angemeldet», kein Link |
| 9 | CMS → «Als Excel-Datei herunterladen», in Excel öffnen | Spalten getrennt, Umlaute korrekt |
| 10 | «Als übertragen markieren» | Eintrag wandert zu «Übertragen» |
| 11 | Mind. 5 Minuten warten, dieselbe Adresse nochmals anmelden | Wieder eine Bestätigungsmail mit Link. Im CMS bleibt der Eintrag vorerst «Übertragen» |
| 12 | Link öffnen und bestätigen | Eintrag steht im CMS wieder unter «Neu» |
| 13 | «Löschen» | Eintrag ist weg |

An dieselbe Adresse geht höchstens alle 5 Minuten eine Mail. Wer schneller
nochmals anmeldet, sieht dieselbe Meldung, bekommt aber keine Mail.

Optional: In Gmail bei der Mail «Original anzeigen». Bei SPF und DKIM sollte
«PASS» stehen, sonst landen die Mails bei vielen Empfängern im Spam.

### Fehlermeldungen

| Meldung auf der Seite | Ursache |
|---|---|
| «Die Anmeldung ist gerade nicht möglich» | `ip_salt` fehlt oder ist zu kurz |
| «Die Bestätigungsmail liess sich gerade nicht senden» | `mail_from` oder `site_url` fehlt, oder cyon hat den Versand abgelehnt |
| «Interner Fehler» | Tabelle fehlt oder ein Recht fehlt. Details im PHP-Fehlerprotokoll (Zeilen mit `[api]`, `[mail]`, `[formulare]`) |
| WordPress-Seite «Ups …» nach Klick auf den Link | `site_url` zeigt noch auf die Hauptdomain |

---

## Teil B: Aufschaltung unter verband-technologie.ch

Was beim Umstellen von WordPress auf die neue Website zusätzlich zu tun ist:

- [ ] **`site_url` umstellen:** in `api/config.php` auf
      `'site_url' => 'https://verband-technologie.ch',`
- [ ] Danach eine Testanmeldung machen und prüfen, dass der Link in der Mail
      auf `https://verband-technologie.ch/newsletter/bestaetigen?code=…`
      zeigt und die neue Seite öffnet.
- [ ] Bestätigungslinks, die vor der Umstellung verschickt wurden, zeigen
      noch auf die alte Testadresse. Wer so einen Link nicht mehr öffnen
      kann, meldet sich einfach nochmals an.
- [ ] Prüfen, dass die `.htaccess` aus `dist/vlt-website/` im Hauptordner
      liegt und nicht die von WordPress. Sonst ergibt der direkte Aufruf von
      `/newsletter/bestaetigen` einen 404.
- [ ] Mit `'debug' => false` in `config.php` (Standard).
- [ ] Testeinträge im CMS unter Newsletter-Anmeldungen löschen.
- [ ] Datenschutzerklärung: Abschnitt zum Newsletter ergänzen, sobald der
      Vorstand den Text freigegeben hat.

---

## Rechte und Geheimnisse

- Das Datenbankpasswort von `verbandi_vlt_ro` gehört nur in
  `api/config.php` auf dem Server. Wurde es irgendwo sonst sichtbar (Chat,
  Mail, Screenshot), im cyon-Kundenkonto ändern und in `config.php`
  nachtragen.
- `ip_salt` nie ändern, ohne zu wissen warum: die Sperre gegen
  Massenanmeldungen beginnt danach von vorn, sonst passiert nichts.
