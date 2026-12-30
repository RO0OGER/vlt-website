<?php
/**
 * E-Mail-Versand der API.
 *
 * Eine einzige Funktion, sendMail(), fuer alle Formulare: heute die
 * Newsletter-Anmeldung, spaeter Kontakt und Mutation. Versendet wird mit
 * mail() von PHP ueber den Mailserver von cyon, als reiner Text.
 *
 * Grundsaetze:
 *   * Absender ist immer mail_from aus config.php, eine Adresse der eigenen
 *     Domain. Mit einer fremden Adresse im From landet die Mail bei den
 *     grossen Anbietern im Spam (SPF, DMARC) – und sie waere eine
 *     Faelschung. Wer antworten koennen soll, kommt ins Reply-To.
 *   * Kein Wert aus einem Formular kommt ungeprueft in eine Kopfzeile. Ein
 *     Zeilenumbruch in einer Kopfzeile beginnt eine neue – so schmuggelt man
 *     ein "Bcc: tausend Adressen" in eine harmlose Bestaetigungsmail.
 *     headerValue() entfernt darum alle Zeilenumbrueche und Steuerzeichen,
 *     und Adressen muessen filter_var bestehen.
 *   * Betreff und Name im From werden nach RFC 2047 kodiert, der Text als
 *     quoted-printable. So kommen Umlaute heil an, egal was der Mailserver
 *     unterwegs mit 8-Bit-Zeichen anstellt.
 *
 * Diese Datei wird von index.php eingebunden und nie direkt aufgerufen; die
 * .htaccess leitet ohnehin alles an index.php.
 */

declare(strict_types=1);

/**
 * Macht aus einem Wert eine einzeilige Angabe ohne Steuerzeichen.
 *
 * Fuer alles, was in eine Kopfzeile kommt, und fuer Werte aus Formularen,
 * die im Text einer Mail auf einer eigenen Zeile stehen sollen.
 */
function headerValue(string $value): string
{
    // \R trifft jede Art Zeilenumbruch, auch die aus Unicode.
    $value = (string) preg_replace('/\R/u', ' ', $value);
    $value = (string) preg_replace('/[\x00-\x1F\x7F]/u', '', $value);
    return trim($value);
}

/**
 * Prueft eine Adresse fuer eine Kopfzeile. Ungueltig heisst: null.
 *
 * Zusaetzlich zu filter_var kein Komma, kein Semikolon und keine spitzen
 * Klammern – mehrere Empfaenger in einem Feld gibt es hier nicht.
 */
function mailAddress(string $value): ?string
{
    $value = headerValue($value);
    if ($value === '' || preg_match('/[,;<>"]/', $value) === 1) {
        return null;
    }
    return filter_var($value, FILTER_VALIDATE_EMAIL) === false ? null : $value;
}

/** Kodiert einen Text fuer eine Kopfzeile (RFC 2047), falls er nicht reines ASCII ist. */
function encodeHeader(string $value): string
{
    $value = headerValue($value);
    if (preg_match('/[^\x20-\x7E]/', $value) !== 1) {
        return $value;
    }
    return mb_encode_mimeheader($value, 'UTF-8', 'B', "\r\n");
}

/**
 * Verschickt eine Mail als reinen Text.
 *
 * $config ist config.php. mail_from ist Pflicht, mail_from_name optional.
 * Gibt false zurueck, wenn etwas fehlt oder mail() scheitert; der Grund
 * steht im Server-Log. Die Aufrufer entscheiden, ob das den Besucher
 * ueberhaupt etwas angeht.
 */
function sendMail(array $config, string $to, string $subject, string $body, ?string $replyTo = null): bool
{
    $from = mailAddress((string) ($config['mail_from'] ?? ''));
    if ($from === null) {
        error_log('[mail] mail_from fehlt oder ist ungueltig (config.php).');
        return false;
    }

    $recipient = mailAddress($to);
    if ($recipient === null) {
        error_log('[mail] Ungueltige Empfaengeradresse.');
        return false;
    }

    $fromName = (string) ($config['mail_from_name'] ?? '');
    // Anfuehrungszeichen und Backslash wuerden das From-Feld aufbrechen.
    $fromName = str_replace(['"', '\\'], '', headerValue($fromName));
    $fromLine = $fromName === '' ? $from : encodeHeader($fromName) . ' <' . $from . '>';

    $headers = [
        'From'                      => $fromLine,
        'MIME-Version'              => '1.0',
        'Content-Type'              => 'text/plain; charset=UTF-8',
        'Content-Transfer-Encoding' => 'quoted-printable',
        // Hinweis an Abwesenheitsnotizen, nicht zurueckzuschreiben.
        'Auto-Submitted'            => 'auto-generated',
    ];

    if ($replyTo !== null) {
        $reply = mailAddress($replyTo);
        if ($reply !== null) {
            $headers['Reply-To'] = $reply;
        }
    }

    // Einheitliche Zeilenenden, dann quoted-printable: Zeilen bleiben unter
    // 76 Zeichen, Umlaute werden zu =C3=A4 und kommen ueberall an.
    $text = (string) preg_replace('/\R/u', "\r\n", $body);

    /*
     * -f setzt den Absender auf dem Umschlag (Return-Path). Ohne ihn traegt
     * cyon den Systembenutzer des Hostings ein, und Unzustellbares kommt nie
     * zurueck. $from ist oben geprueft; PHP maskiert den Wert zusaetzlich.
     */
    $ok = mail(
        $recipient,
        encodeHeader($subject),
        quoted_printable_encode($text),
        $headers,
        '-f' . $from
    );

    if (!$ok) {
        error_log('[mail] mail() hat den Versand abgelehnt.');
    }
    return $ok;
}
