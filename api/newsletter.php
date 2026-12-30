<?php
/**
 * Newsletter-Anmeldung (/api/newsletter).
 *
 * Die Anmeldungen landen in newsletter_signups (Migration 010). Wer Zugang
 * zu Swiss Newsletter hat, holt sie im CMS ab und traegt sie dort ein; die
 * Website braucht keinen Zugang zum Newsletter-Tool.
 *
 * Ablauf (Double-Opt-in):
 *   POST /api/newsletter          Formular. Speichert die Anmeldung und
 *                                 schickt eine Mail mit Bestaetigungslink.
 *   POST /api/newsletter/confirm  Der Code aus dem Link. Erst damit gilt die
 *                                 Anmeldung.
 *
 * Grundsaetze:
 *   * Niemand soll herausfinden koennen, wer angemeldet ist. Die Antwort auf
 *     eine Anmeldung ist darum immer dieselbe – fuer neue, unbestaetigte und
 *     bestaetigte Adressen, und auch dann, wenn ein Programm das unsichtbare
 *     Feld ausgefuellt hat. Was je nach Stand geschieht, erfaehrt nur, wer
 *     das Postfach liest:
 *       neu oder unbestaetigt   Bestaetigungsmail mit Link
 *       bestaetigt              Mail "Du bist bereits angemeldet"
 *       uebertragen             Bestaetigungsmail wie neu; nach dem
 *                               Bestaetigen wieder "Neu" im CMS, weil die
 *                               Person sich bei Swiss Newsletter abgemeldet
 *                               haben kann
 *     Hoechstens eine Mail alle paar Minuten je Adresse, egal welche.
 *   * Der Bestaetigungscode steht nur in der Mail. In der Datenbank liegt
 *     sein SHA-256; wer sie liest, kann damit nichts bestaetigen.
 *   * Bestaetigt wird mit POST, nicht schon beim Oeffnen des Links. Manche
 *     Mailprogramme und Virenscanner rufen Links vorab auf; das soll keine
 *     Anmeldung ausloesen. Die Seite /newsletter/bestaetigen schickt den
 *     Code erst beim Klick auf den Knopf.
 *   * Aufgeraeumt wird bei jedem Aufruf, ohne Cronjob (newsletterCleanup).
 *
 * Wird von index.php eingebunden, nie direkt aufgerufen.
 */

declare(strict_types=1);

require_once __DIR__ . '/formulare.php';

/** Wie lange der Link in der Bestaetigungsmail gilt. */
const NEWSLETTER_TOKEN_HOURS = 48;

/** Unbestaetigte Anmeldungen verschwinden so viele Tage nach der letzten Mail. */
const NEWSLETTER_UNCONFIRMED_DAYS = 7;

/** Uebertragene Anmeldungen verschwinden so viele Monate nach dem Uebertragen. */
const NEWSLETTER_TRANSFERRED_MONTHS = 3;

/** Hoechstens so viele Anmeldungen je ip_hash und Stunde. */
const NEWSLETTER_MAX_PER_HOUR = 5;

/**
 * Fruehestens nach so vielen Minuten geht an dieselbe unbestaetigte Adresse
 * eine weitere Mail. Sonst liesse sich ein fremdes Postfach mit
 * Bestaetigungsmails fluten – die Sperre je IP hilft dagegen wenig, weil
 * jede Wiederholung dieselbe Zeile trifft.
 */
const NEWSLETTER_RESEND_MINUTES = 5;

/** Laengster Vor- und Nachname; so breit sind die Spalten. */
const NEWSLETTER_NAME_MAX = 100;

/**
 * Antwort auf jede angenommene Anmeldung. Immer dieselbe, siehe oben.
 * 202: angenommen, aber erst die Bestaetigung macht sie gueltig.
 */
function newsletterAccepted(): void
{
    send(['data' => ['accepted' => true]], 202, 0);
}

/**
 * Raeumt alte Eintraege weg: unbestaetigte nach 7 Tagen, uebertragene nach
 * 3 Monaten. Laeuft bei jedem Aufruf der Newsletter-Schnittstelle und der
 * Liste im CMS; dank der Indizes kostet das bei dieser Tabellengroesse
 * nichts.
 *
 * Unbestaetigt zaehlt ab der letzten Mail, nicht ab der ersten Anmeldung:
 * wer am sechsten Tag eine neue Mail anfordert, soll deren Link auch
 * benutzen koennen.
 */
function newsletterCleanup(PDO $db): void
{
    $db->exec(
        'DELETE FROM newsletter_signups
          WHERE confirmed_at IS NULL
            AND COALESCE(mail_sent_at, created_at) < NOW() - INTERVAL ' . NEWSLETTER_UNCONFIRMED_DAYS . ' DAY'
    );
    $db->exec(
        'DELETE FROM newsletter_signups
          WHERE transferred_at IS NOT NULL
            AND transferred_at < NOW() - INTERVAL ' . NEWSLETTER_TRANSFERRED_MONTHS . ' MONTH'
    );
}

/** Text der Bestaetigungsmail. Du-Form wie die oeffentliche Seite. */
function newsletterConfirmText(string $vorname, string $link): string
{
    return 'Hallo ' . headerValue($vorname) . "\n"
        . "\n"
        . "Du hast dich auf verband-technologie.ch für den Newsletter des vlt angemeldet.\n"
        . "Bitte bestätige deine Anmeldung über diesen Link:\n"
        . "\n"
        . $link . "\n"
        . "\n"
        . 'Der Link ist ' . NEWSLETTER_TOKEN_HOURS . " Stunden gültig. Auf der Seite klickst du noch auf\n"
        . "«Anmeldung bestätigen», dann bist du dabei.\n"
        . "\n"
        . "Hast du dich nicht selbst angemeldet? Dann kannst du diese E-Mail einfach\n"
        . "löschen. Ohne Bestätigung bekommst du keinen Newsletter, und wir löschen\n"
        . 'deine Angaben nach ' . NEWSLETTER_UNCONFIRMED_DAYS . " Tagen.\n"
        . "\n"
        . "Freundliche Grüsse\n"
        . "Verband Lehrende Technologie im kaufmännischen Umfeld (vlt)\n";
}

/** Text der Mail an eine Adresse, die schon bestaetigt angemeldet ist. */
function newsletterAlreadyText(string $vorname): string
{
    return 'Hallo ' . headerValue($vorname) . "\n"
        . "\n"
        . "Auf verband-technologie.ch wurde diese Adresse nochmals für den Newsletter\n"
        . "des vlt angemeldet. Du bist bereits angemeldet und musst nichts tun.\n"
        . "\n"
        . "Warst du das nicht? Dann kannst du diese E-Mail einfach löschen, es ändert\n"
        . "sich nichts.\n"
        . "\n"
        . "Freundliche Grüsse\n"
        . "Verband Lehrende Technologie im kaufmännischen Umfeld (vlt)\n";
}

/** Schickt den Hinweis "schon angemeldet". */
function newsletterSendAlready(array $config, string $email, string $vorname): bool
{
    return sendMail(
        $config,
        $email,
        'Du bist bereits für den Newsletter angemeldet',
        newsletterAlreadyText($vorname)
    );
}

/**
 * Wuerfelt einen Bestaetigungscode und verschickt ihn.
 *
 * Schreibt zuerst den Hash und die Zeit in die Zeile und schickt dann die
 * Mail. Scheitert der Versand, wird mail_sent_at wieder geleert: der Code
 * gilt dann nicht, und ein neuer Versuch ist sofort moeglich.
 */
function newsletterSendCode(PDO $db, array $config, int $id, string $email, string $vorname): bool
{
    $code = bin2hex(random_bytes(32));

    $stmt = $db->prepare(
        'UPDATE newsletter_signups
            SET token_hash = :hash, mail_sent_at = NOW()
          WHERE id = :id'
    );
    $stmt->execute([':hash' => hash('sha256', $code), ':id' => $id]);

    $site = rtrim((string) ($config['site_url'] ?? ''), '/');
    $link = $site . '/newsletter/bestaetigen?code=' . $code;

    $ok = $site !== '' && sendMail(
        $config,
        $email,
        'Bitte bestätige deine Newsletter-Anmeldung',
        newsletterConfirmText($vorname, $link)
    );

    if (!$ok) {
        $stmt = $db->prepare(
            'UPDATE newsletter_signups SET token_hash = NULL, mail_sent_at = NULL WHERE id = :id'
        );
        $stmt->execute([':id' => $id]);
    }
    return $ok;
}

/** POST /api/newsletter – Anmeldung entgegennehmen. */
function newsletterSignup(PDO $db, array $config): void
{
    newsletterCleanup($db);

    $body = jsonBody();

    // Ein Programm hat das unsichtbare Feld ausgefuellt: so tun, als ob.
    // Eine Fehlermeldung wuerde ihm verraten, woran es gescheitert ist.
    if (honeypotFilled($body)) {
        newsletterAccepted();
    }

    $email    = formEmail($body);
    $vorname  = formLine($body, 'vorname', NEWSLETTER_NAME_MAX);
    $nachname = formLine($body, 'nachname', NEWSLETTER_NAME_MAX);

    if ($email === null) {
        fail(422, 'Bitte gib eine gültige E-Mail-Adresse an.');
    }
    if ($vorname === null || $vorname === '' || $nachname === null || $nachname === '') {
        fail(422, 'Bitte gib deinen Vor- und Nachnamen an (je höchstens ' . NEWSLETTER_NAME_MAX . ' Zeichen).');
    }

    $ipHash = clientIpHash($config);
    if ($ipHash === null) {
        fail(503, 'Die Anmeldung ist gerade nicht möglich. Bitte versuche es später nochmals.');
    }

    // Sperre gegen Massenanmeldungen: jede verschickte Mail zaehlt, auch
    // eine wiederholte an eine schon bekannte Adresse.
    $stmt = $db->prepare(
        'SELECT COUNT(*) FROM newsletter_signups
          WHERE ip_hash = :ip AND mail_sent_at > NOW() - INTERVAL 1 HOUR'
    );
    $stmt->execute([':ip' => $ipHash]);
    if ((int) $stmt->fetchColumn() >= NEWSLETTER_MAX_PER_HOUR) {
        header('Retry-After: 3600');
        fail(429, 'Von hier kamen gerade sehr viele Anmeldungen. Bitte versuche es in einer Stunde nochmals.');
    }

    $stmt = $db->prepare(
        'SELECT id, vorname, confirmed_at, transferred_at,
                (mail_sent_at IS NOT NULL
                 AND mail_sent_at > NOW() - INTERVAL ' . NEWSLETTER_RESEND_MINUTES . ' MINUTE) AS recent
           FROM newsletter_signups WHERE email = :email LIMIT 1'
    );
    $stmt->execute([':email' => $email]);
    $row = $stmt->fetch();

    if ($row === false) {
        try {
            $stmt = $db->prepare(
                'INSERT INTO newsletter_signups (email, vorname, nachname, ip_hash)
                 VALUES (:email, :vorname, :nachname, :ip)'
            );
            $stmt->execute([
                ':email'    => $email,
                ':vorname'  => $vorname,
                ':nachname' => $nachname,
                ':ip'       => $ipHash,
            ]);
        } catch (PDOException $e) {
            // Zwei Anmeldungen mit derselben Adresse im selben Augenblick:
            // die andere war schneller und hat die Mail schon ausgeloest.
            if ($e->getCode() === '23000') {
                newsletterAccepted();
            }
            throw $e;
        }
        $id = (int) $db->lastInsertId();
    } elseif ((bool) $row['recent']) {
        // Eben erst eine Mail an diese Adresse geschickt, gleich welche:
        // keine zweite, dieselbe Antwort.
        newsletterAccepted();
    } elseif ($row['transferred_at'] !== null) {
        /*
         * Schon zu Swiss Newsletter uebertragen. Ob die Person dort noch
         * eingetragen ist, weiss die Website nicht: abgemeldet wird nur
         * bei Swiss Newsletter. Wer sich hier wieder anmeldet, wird darum
         * behandelt wie neu – Bestaetigungsmail, und nach dem Bestaetigen
         * steht der Eintrag im CMS wieder unter "Neu" (newsletterConfirm).
         *
         * Bis dahin bleibt er "uebertragen", und die Namen bleiben die
         * alten. Wer fremde Adressen eintippt, soll an bestehenden
         * Eintraegen nichts veraendern koennen.
         */
        $id   = (int) $row['id'];
        $stmt = $db->prepare('UPDATE newsletter_signups SET ip_hash = :ip WHERE id = :id');
        $stmt->execute([':ip' => $ipHash, ':id' => $id]);
    } elseif ($row['confirmed_at'] !== null) {
        /*
         * Bestaetigt, aber noch nicht uebertragen. Auf der Seite dieselbe
         * Antwort wie immer; die Person erfaehrt per Mail, dass sie nichts
         * tun muss. So weiss es nur, wer das Postfach liest – und niemand
         * wartet vergeblich auf eine Bestaetigungsmail.
         */
        $id   = (int) $row['id'];
        $stmt = $db->prepare(
            'UPDATE newsletter_signups SET ip_hash = :ip, mail_sent_at = NOW() WHERE id = :id'
        );
        $stmt->execute([':ip' => $ipHash, ':id' => $id]);

        if (!newsletterSendAlready($config, $email, (string) $row['vorname'])) {
            fail(503, 'Die E-Mail liess sich gerade nicht senden. Bitte versuche es später nochmals.');
        }
        newsletterAccepted();
    } else {
        // Unbestaetigt: Namen nachfuehren, neuer Code, Mail nochmals.
        $id   = (int) $row['id'];
        $stmt = $db->prepare(
            'UPDATE newsletter_signups
                SET vorname = :vorname, nachname = :nachname, ip_hash = :ip
              WHERE id = :id'
        );
        $stmt->execute([
            ':vorname'  => $vorname,
            ':nachname' => $nachname,
            ':ip'       => $ipHash,
            ':id'       => $id,
        ]);
    }

    if (!newsletterSendCode($db, $config, $id, $email, $vorname)) {
        // Wortgleich mit der Meldung beim Hinweis "schon angemeldet" oben,
        // sonst verriete der Wortlaut, welcher Fall vorlag.
        fail(503, 'Die E-Mail liess sich gerade nicht senden. Bitte versuche es später nochmals.');
    }

    newsletterAccepted();
}

/** Kurzer Hinweis an newsletter_notify, falls in config.php eingetragen. */
function newsletterNotify(array $config, string $email, string $vorname, string $nachname): void
{
    $to = trim((string) ($config['newsletter_notify'] ?? ''));
    if ($to === '') {
        return;
    }

    $text = "Neue bestätigte Anmeldung für den Newsletter:\n"
        . "\n"
        . 'Name:   ' . headerValue($vorname . ' ' . $nachname) . "\n"
        . 'E-Mail: ' . headerValue($email) . "\n"
        . "\n"
        . "Die Anmeldung steht im CMS unter Newsletter-Anmeldungen.\n";

    // Scheitert der Hinweis, ist die Anmeldung trotzdem gueltig. Der Grund
    // steht im Log; der Besucher hat damit nichts zu tun.
    sendMail($config, $to, 'Neue Newsletter-Anmeldung', $text);
}

/** POST /api/newsletter/confirm – Anmeldung mit dem Code aus der Mail bestaetigen. */
function newsletterConfirm(PDO $db, array $config): void
{
    newsletterCleanup($db);

    $body = jsonBody();
    $code = is_string($body['code'] ?? null) ? strtolower(trim($body['code'])) : '';

    // Eine Meldung fuer alles, was nicht klappt: falsch, abgelaufen oder
    // schon benutzt. Einzelheiten helfen nur dem, der Codes durchprobiert.
    $invalid = 'Dieser Link ist ungültig, abgelaufen oder wurde schon verwendet. '
        . 'Melde dich einfach nochmals an.';

    // Die Form steht fest (64 Hex-Zeichen aus bin2hex). Was nicht passt,
    // geht gar nicht erst an die Datenbank.
    if (preg_match('/^[0-9a-f]{64}$/', $code) !== 1) {
        fail(400, $invalid);
    }

    $stmt = $db->prepare(
        'SELECT id, email, vorname, nachname
           FROM newsletter_signups
          WHERE token_hash = :hash
            AND mail_sent_at > NOW() - INTERVAL ' . NEWSLETTER_TOKEN_HOURS . ' HOUR
          LIMIT 1'
    );
    // Kein "confirmed_at IS NULL": auch eine schon uebertragene Adresse kann
    // einen Code haben, wenn sie sich wieder angemeldet hat. Einen Code gibt
    // es ohnehin nur, solange eine Bestaetigung aussteht.
    $stmt->execute([':hash' => hash('sha256', $code)]);
    $row = $stmt->fetch();

    if ($row === false) {
        fail(400, $invalid);
    }

    // token_hash in der Bedingung: wird derselbe Link zweimal gleichzeitig
    // geklickt, bestaetigt nur der erste, und der Hinweis geht einmal.
    //
    // transferred_at wird geleert: wer sich nach dem Uebertragen wieder
    // angemeldet hat, steht damit im CMS wieder unter "Neu" und wird
    // nochmals zu Swiss Newsletter uebertragen.
    $stmt = $db->prepare(
        'UPDATE newsletter_signups
            SET confirmed_at = NOW(), transferred_at = NULL, token_hash = NULL
          WHERE id = :id AND token_hash = :hash'
    );
    $stmt->execute([':id' => (int) $row['id'], ':hash' => hash('sha256', $code)]);

    if ($stmt->rowCount() === 1) {
        newsletterNotify($config, (string) $row['email'], (string) $row['vorname'], (string) $row['nachname']);
    }

    send(['data' => ['confirmed' => true]], 200, 0);
}

/** Verteilt /api/newsletter und /api/newsletter/confirm. */
function handleNewsletter(PDO $db, array $config, string $method, ?string $action): void
{
    switch ($action) {
        case null:
            $method === 'POST' ? newsletterSignup($db, $config) : methodNotAllowed('POST');
            break;
        case 'confirm':
            $method === 'POST' ? newsletterConfirm($db, $config) : methodNotAllowed('POST');
            break;
        default:
            fail(404, 'Nicht gefunden.');
    }
}
