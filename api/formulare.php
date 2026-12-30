<?php
/**
 * Gemeinsames fuer oeffentliche Formulare.
 *
 * Heute nutzt das nur die Newsletter-Anmeldung (newsletter.php). Kontakt
 * und Mutation sollen spaeter dieselben Bausteine verwenden: Felder lesen,
 * Programme am unsichtbaren Feld erkennen, die IP fuer die Sperre gegen
 * Massenanmeldungen hashen und Mails ueber mail.php verschicken.
 *
 * Wird von index.php eingebunden, nie direkt aufgerufen.
 */

declare(strict_types=1);

require_once __DIR__ . '/mail.php';

/**
 * Name des unsichtbaren Felds, das nur Programme ausfuellen.
 *
 * Ein gewoehnlich klingender Name, damit Programme ihn fuer echt halten –
 * aber keiner, den der Browser beim automatischen Ausfuellen erkennt (wie
 * "email", "address" oder "url"). Sonst traefe die Sperre echte Besucher.
 * Im Frontend muss das Feld genau so heissen.
 */
const HONEYPOT_FIELD = 'bemerkung';

/**
 * Dieselbe Grobpruefung wie EMAIL_RE im Frontend (newsletter.ts): etwas,
 * ein @, etwas, ein Punkt, mindestens zwei Zeichen. Hier steht sie noch
 * einmal, weil sich niemand auf den Browser verlassen kann.
 */
const FORM_EMAIL_RE = '/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/u';

/** Laengste Adresse; so breit sind die Spalten. */
const FORM_EMAIL_MAX = 190;

/**
 * Liest ein einzeiliges Textfeld aus einem Formular.
 *
 * Gibt den bereinigten Text zurueck ('' wenn leer) oder null, wenn das Feld
 * kein Text ist oder laenger als $max Zeichen. Zeilenumbrueche und
 * Steuerzeichen fallen weg: ein Name hat keine, und so kann der Wert auch
 * spaeter gefahrlos in eine Mail.
 */
function formLine(array $body, string $key, int $max): ?string
{
    $raw = $body[$key] ?? '';
    if (!is_string($raw)) {
        return null;
    }
    $value = headerValue($raw);
    return mb_strlen($value) > $max ? null : $value;
}

/**
 * Liest und prueft eine E-Mail-Adresse, klein geschrieben. Ungueltig: null.
 *
 * Zur Grobpruefung kommt mailAddress() aus mail.php dazu: eine Adresse, an
 * die sich keine Mail schicken laesst, nuetzt hier nichts.
 */
function formEmail(array $body, string $key = 'email'): ?string
{
    $email = formLine($body, $key, FORM_EMAIL_MAX);
    if ($email === null || preg_match(FORM_EMAIL_RE, $email) !== 1) {
        return null;
    }
    $email = mb_strtolower($email, 'UTF-8');
    return mailAddress($email);
}

/** Hat jemand das unsichtbare Feld ausgefuellt? Dann ist es ein Programm. */
function honeypotFilled(array $body): bool
{
    $value = $body[HONEYPOT_FIELD] ?? '';
    return !is_string($value) || trim($value) !== '';
}

/**
 * Hash der IP des Aufrufers, mit geheimem Salz aus config.php.
 *
 * Nur fuer die Sperre gegen Massenanmeldungen. Die IP selbst wird nie
 * gespeichert. REMOTE_ADDR und nicht X-Forwarded-For: den zweiten setzt
 * der Aufrufer selbst, und jede Anfrage kaeme mit einer neuen "IP".
 *
 * Fehlt das Salz oder steht noch der Platzhalter da, kommt null zurueck.
 * Ohne Salz liesse sich der Hash zurueckrechnen; dann lieber gar nicht
 * speichern und die Anfrage abweisen.
 */
function clientIpHash(array $config): ?string
{
    $salt = (string) ($config['ip_salt'] ?? '');
    if (strlen($salt) < 32 || str_starts_with($salt, 'HIER_')) {
        error_log('[formulare] ip_salt fehlt oder ist zu kurz (config.php).');
        return null;
    }
    $ip = (string) ($_SERVER['REMOTE_ADDR'] ?? '');
    return hash_hmac('sha256', $ip, $salt);
}
