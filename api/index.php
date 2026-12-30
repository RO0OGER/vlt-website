<?php
/**
 * Lese-API der vlt-Website.
 *
 * Ein einziger Einstiegspunkt: die .htaccess im selben Ordner leitet jede
 * Anfrage unterhalb von /api/ hierher, der Router unten verteilt sie auf die
 * passende Funktion.
 *
 * Grundsaetze:
 *   * Lesen geht nur mit GET. Geschrieben wird einzig unter /api/auth/
 *     (Anmeldung und Abmeldung pflegen die Tabelle user_tokens) und unter
 *     /api/newsletter (Anmeldungen in newsletter_signups, siehe
 *     newsletter.php). Alles andere bleibt lesend, der Datenbankbenutzer
 *     braucht darueber hinaus keine Schreibrechte.
 *   * Alle Werte aus der URL laufen ueber Prepared Statements. Nie wird ein
 *     Parameter in SQL hineinkopiert.
 *   * Fehler werden protokolliert, aber nie im Klartext ausgeliefert. Eine
 *     Fehlermeldung mit Tabellennamen darin ist eine Einladung.
 *
 * Antwortformat: immer JSON, immer utf8mb4.
 */

declare(strict_types=1);

// ── Grundeinstellungen ──────────────────────────────────────
$config = require __DIR__ . '/config.php';

// Fehler landen im Log, nicht in der Antwort.
ini_set('display_errors', '0');
error_reporting(E_ALL);

// Kommazahlen so ausgeben, wie sie gemeint sind. Ohne diese Zeile macht
// json_encode aus round(0.5628, 4) die Zahl 0.56279999999999996695… –
// technisch dasselbe, aber unnoetiger Ballast in jeder Antwort.
ini_set('serialize_precision', '-1');

header('Content-Type: application/json; charset=utf-8');
// Suchmaschinen sollen die Rohdaten nicht indexieren – die Seite selbst ja.
header('X-Robots-Tag: noindex');
header('X-Content-Type-Options: nosniff');

/**
 * Wie lange eine Antwort wiederverwendet werden darf.
 *
 * Eine Minute. Vorher waren es fuenf, und das war die falsche Abwaegung:
 * wer im CMS etwas veroeffentlicht, sieht auf der Seite minutenlang die
 * alte Fassung und haelt es fuer einen Fehler. Genau das ist passiert.
 *
 * Fuer den Server aendert sich wenig. Er schuetzt weiterhin vor dem Fall,
 * der zaehlt – viele Aufrufe kurz hintereinander, etwa wenn ein Beitrag
 * geteilt wird. Bei rund 60 Beitraegen und einem Verband dieser Groesse
 * kostet eine Abfrage je Minute nichts.
 *
 * Die Endpunkte des CMS und der Anmeldung setzen 0 und werden nie
 * zwischengespeichert; dort muss jede Antwort aktuell sein.
 */
const CACHE_SEKUNDEN = 60;

/** Gibt Daten als JSON aus und beendet die Anfrage. */
function send(array $data, int $status = 200, int $cacheSeconds = CACHE_SEKUNDEN): void
{
    http_response_code($status);
    if ($status === 200 && $cacheSeconds > 0) {
        header('Cache-Control: public, max-age=' . $cacheSeconds);
    } else {
        header('Cache-Control: no-store');
    }
    echo json_encode($data, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    exit;
}

/** Beendet die Anfrage mit einer Fehlermeldung ohne interne Details. */
function fail(int $status, string $message): void
{
    send(['error' => $message], $status, 0);
}

// ── Datenbankverbindung ─────────────────────────────────────
try {
    $dsn = sprintf(
        'mysql:host=%s;dbname=%s;charset=%s',
        $config['host'],
        $config['database'],
        $config['charset']
    );
    $db = new PDO($dsn, $config['user'], $config['password'], [
        PDO::ATTR_ERRMODE            => PDO::ERRMODE_EXCEPTION,
        PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
        // Echte Prepared Statements statt der Emulation: die Werte gehen
        // getrennt vom SQL an den Server und koennen ihn nicht veraendern.
        PDO::ATTR_EMULATE_PREPARES   => false,
    ]);
} catch (Throwable $e) {
    error_log('[api] Verbindungsfehler: ' . $e->getMessage());
    fail(503, 'Datenbank nicht erreichbar.');
}

// ── Hilfsfunktionen ─────────────────────────────────────────

/**
 * Die Tabellen je Typ (Migration 008). Beitraege und Events sind getrennte
 * Eintraege mit eigenen Tabellen; gemeinsam ist nur, wie ihr Inhalt aus
 * Bausteinen besteht. Darum dieselben Funktionen, aber je eigene Tabellen.
 *
 * Alle Namen hier sind feste Zeichenketten im Code. Sie werden in SQL
 * eingesetzt und duerfen darum nie aus einer Anfrage stammen.
 *
 * 'columns' sind die Spalten, die beim Speichern geschrieben werden –
 * ausser slug, das aus dem Titel entsteht.
 */
const CONTENT_TABLES = [
    'post'  => [
        'main'       => 'posts',
        'sections'   => 'post_sections',
        'images'     => 'post_section_images',
        'documents'  => 'post_section_documents',
        'categories' => 'post_categories',
        'owner'      => 'post_id',
        'columns'    => [
            'title', 'excerpt', 'published_at', 'author', 'read_minutes',
            'cover_id', 'category_id', 'status',
        ],
    ],
    'event' => [
        'main'       => 'events',
        'sections'   => 'event_sections',
        'images'     => 'event_section_images',
        'documents'  => 'event_section_documents',
        'categories' => 'event_categories',
        'owner'      => 'event_id',
        'columns'    => [
            'title', 'kicker', 'excerpt', 'event_date', 'event_start', 'event_end',
            'location', 'street', 'city', 'prices', 'registration_url', 'audience',
            'admission', 'members_only', 'cover_id', 'category_id', 'status',
        ],
    ],
];

/**
 * Baut aus einer media-Zeile das Bildobjekt, das das Frontend erwartet.
 * Fehlt das Bild, kommt null zurueck – die Komponenten zeigen dann ihre
 * Platzhalterflaeche.
 */
function mediaObject(?array $row, string $base): ?array
{
    if ($row === null || ($row['path'] ?? null) === null) {
        return null;
    }
    $ratio = null;
    if (!empty($row['width']) && !empty($row['height'])) {
        $ratio = round((float) $row['height'] / (float) $row['width'], 4);
    }
    return [
        'src'   => $base . ltrim((string) $row['path'], '/'),
        'alt'   => (string) $row['alt'],
        'ratio' => $ratio,
    ];
}

/**
 * Baut aus einer Zeile mit Dateiangaben den Dokumenteintrag fuer das
 * Frontend: Beschriftung, Adresse zum Herunterladen, Typ und Groesse.
 *
 * Dieselbe Form fuer die Dokumente einer Seite (page_documents) und die
 * eines Dokument-Bausteins (post_section_documents) – im Frontend ist beides
 * dieselbe Download-Zeile.
 */
function documentObject(array $row, string $base): array
{
    return [
        'label' => (string) $row['label'],
        'href'  => $base . ltrim((string) $row['path'], '/'),
        'mime'  => (string) $row['mime'],
        'bytes' => $row['bytes'] === null ? null : (int) $row['bytes'],
    ];
}

/**
 * Liest die Tabelle eines Tabellen-Bausteins aus post_sections.data.
 *
 * Geschrieben wird die Spalte nur von der Schreib-API, die Zeilen und
 * Spalten vorher prueft. Gelesen wird sie trotzdem misstrauisch: in der
 * Spalte kann auch etwas von Hand stehen, und ein unbrauchbarer Wert soll
 * den Abschnitt leer lassen statt die ganze Antwort zu verderben.
 */
function tableObject(?string $json): ?array
{
    if ($json === null || $json === '') {
        return null;
    }

    $data = json_decode($json, true);
    if (!is_array($data) || !isset($data['rows']) || !is_array($data['rows'])) {
        return null;
    }

    $rows = [];
    foreach ($data['rows'] as $row) {
        if (!is_array($row)) {
            continue;
        }
        $rows[] = array_map(static fn ($cell) => is_scalar($cell) ? (string) $cell : '', array_values($row));
    }
    if ($rows === []) {
        return null;
    }

    return ['head' => !empty($data['head']), 'rows' => $rows];
}

/**
 * Liest den Standort eines Karten-Bausteins aus post_sections.data.
 *
 * Misstrauisch wie tableObject(): fehlt etwas oder liegt es ausserhalb der
 * Karte, kommt null zurueck, und der Abschnitt zeigt keine Karte statt einer
 * irgendwo im Meer.
 *
 * @return array{lat: float, lng: float, zoom: int}|null
 */
function locationObject(?string $json): ?array
{
    if ($json === null || $json === '') {
        return null;
    }

    $data = json_decode($json, true);
    if (!is_array($data) || !is_numeric($data['lat'] ?? null) || !is_numeric($data['lng'] ?? null)) {
        return null;
    }

    $lat = (float) $data['lat'];
    $lng = (float) $data['lng'];
    if ($lat < -85 || $lat > 85 || $lng < -180 || $lng > 180) {
        return null;
    }

    $zoom = is_numeric($data['zoom'] ?? null) ? (int) $data['zoom'] : 16;

    return ['lat' => $lat, 'lng' => $lng, 'zoom' => max(3, min(19, $zoom))];
}

/** Uhrzeit aus einer TIME-Spalte ("17:30:00") in der Form HH:MM, sonst null. */
function clockTime(?string $time): ?string
{
    return $time === null || $time === '' ? null : substr($time, 0, 5);
}

/**
 * Liest die Preisstufen eines Events aus posts.prices.
 *
 * Misstrauisch wie tableObject(): was nicht aus Bezeichnung und Betrag
 * besteht, faellt weg, statt die Seite zu stoeren.
 *
 * @return array<int, array{label: string, value: string}>
 */
function pricesObject(?string $json): array
{
    $data = $json === null || $json === '' ? null : json_decode($json, true);
    if (!is_array($data)) {
        return [];
    }

    $prices = [];
    foreach ($data as $entry) {
        if (is_array($entry) && is_string($entry['label'] ?? null) && is_string($entry['value'] ?? null)) {
            $prices[] = ['label' => $entry['label'], 'value' => $entry['value']];
        }
    }
    return $prices;
}

/**
 * Die Angaben eines Events (Migration 006 und 008) in der Form, die
 * Frontend und CMS gleichermassen lesen. Bei Beitraegen ist alles leer.
 *
 * Der Plan (eine Karte) gehoert nicht mehr dazu: wer hinfahren will, bekommt
 * die Adresse und den Link "Route planen".
 */
function eventObject(array $row): array
{
    return [
        'eventStart'      => clockTime($row['event_start'] ?? null),
        'eventEnd'        => clockTime($row['event_end'] ?? null),
        'location'        => $row['location'] ?? null,
        'kicker'          => $row['kicker'] ?? null,
        'street'          => $row['street'] ?? null,
        'city'            => $row['city'] ?? null,
        'prices'          => pricesObject($row['prices'] ?? null),
        'registrationUrl' => $row['registration_url'] ?? null,
        'audience'        => $row['audience'] ?? null,
        'admission'       => $row['admission'] ?? null,
        'membersOnly'     => (bool) ($row['members_only'] ?? false),
    ];
}

/** Liest einen Ganzzahl-Parameter mit Unter- und Obergrenze. */
function intParam(string $name, int $default, int $min, int $max): int
{
    $raw = $_GET[$name] ?? null;
    if ($raw === null || !is_string($raw) || !ctype_digit($raw)) {
        return $default;
    }
    return max($min, min($max, (int) $raw));
}

/**
 * Prueft einen Slug aus der URL. Erlaubt sind Kleinbuchstaben, Ziffern und
 * Bindestriche – alles andere kann kein gueltiger Slug sein und wird
 * abgewiesen, bevor es die Datenbank sieht.
 */
function validSlug(string $slug): bool
{
    return $slug !== '' && strlen($slug) <= 200 && preg_match('/^[a-z0-9-]+$/', $slug) === 1;
}

// ── Endpunkte ───────────────────────────────────────────────

/** GET /api/categories – alle Kategorien mit Anzahl veroeffentlichter Beitraege. */
function listCategories(PDO $db): void
{
    // Ein Beitrag kann mehreren Kategorien angehoeren: einer Hauptkategorie
    // (posts.category_id) und weiteren ueber post_categories. Beide zaehlen,
    // sonst zeigt die Filterleiste zu kleine Zahlen. Events zaehlen nicht –
    // die Zahl steht neben der Filterleiste der Beitraege.
    $rows = $db->query(
        'SELECT c.id, c.slug, c.name,
                (SELECT COUNT(DISTINCT p.id)
                   FROM posts p
                   LEFT JOIN post_categories pc ON pc.post_id = p.id
                  WHERE p.status = "published"
                    AND (p.category_id = c.id OR pc.category_id = c.id)
                ) AS post_count
           FROM categories c
          ORDER BY c.sort, c.name'
    )->fetchAll();

    $data = [];
    foreach ($rows as $row) {
        $data[] = [
            'id'        => (int) $row['id'],
            'slug'      => $row['slug'],
            'name'      => $row['name'],
            'postCount' => (int) $row['post_count'],
        ];
    }
    send(['data' => $data]);
}

/** GET /api/posts – Uebersicht, seitenweise, optional nach Kategorie gefiltert. */
function listPosts(PDO $db, string $base): void
{
    $page    = intParam('page', 1, 1, 1000);
    // Bis 100: die Beitragsuebersicht laedt alle Beitraege auf einmal und
    // filtert im Browser, damit Suche und Kategorien ohne Wartezeit reagieren.
    $perPage = intParam('per_page', 12, 1, 100);
    $offset  = ($page - 1) * $perPage;

    $category = $_GET['category'] ?? null;
    $filter   = '';
    $params   = [];
    if (is_string($category) && $category !== '') {
        if (!validSlug($category)) {
            fail(400, 'Ungültige Kategorie.');
        }
        /*
         * Ein Beitrag gehoert zu seiner Hauptkategorie (posts.category_id)
         * und zu weiteren ueber post_categories. Gefiltert wird ueber beide.
         *
         * Vorher zaehlte nur die Hauptkategorie – und damit fand die
         * Filterleiste unter "Verband" einen Beitrag, waehrend die Zahl
         * daneben 24 versprach. Die Zahl kam naemlich schon immer aus beiden
         * Quellen (siehe listCategories), die Auswahl aber nur aus einer.
         *
         * Zwei Platzhalter fuer denselben Wert: bei echten Prepared
         * Statements (EMULATE_PREPARES = false) darf ein benannter
         * Platzhalter nur einmal vorkommen.
         */
        $filter = ' AND (c.slug = :category
                         OR EXISTS (SELECT 1
                                      FROM post_categories pc
                                      JOIN categories c2 ON c2.id = pc.category_id
                                     WHERE pc.post_id = p.id
                                       AND c2.slug = :category_extra))';
        $params[':category']       = $category;
        $params[':category_extra'] = $category;
    }

    // Gesamtzahl zuerst – das Frontend braucht sie fuer die Blaetterleiste.
    $countSql = 'SELECT COUNT(*) FROM posts p
                   LEFT JOIN categories c ON c.id = p.category_id
                  WHERE p.status = "published"' . $filter;
    $stmt = $db->prepare($countSql);
    $stmt->execute($params);
    $total = (int) $stmt->fetchColumn();

    $sql = 'SELECT p.id, p.slug, p.title, p.excerpt, p.published_at, p.read_minutes,
                   c.name AS category, c.slug AS category_slug,
                   m.path, m.alt, m.width, m.height
              FROM posts p
              LEFT JOIN categories c ON c.id = p.category_id
              LEFT JOIN media m      ON m.id = p.cover_id
             WHERE p.status = "published"' . $filter . '
             ORDER BY p.published_at DESC, p.id DESC
             LIMIT :limit OFFSET :offset';

    $stmt = $db->prepare($sql);
    foreach ($params as $key => $value) {
        $stmt->bindValue($key, $value);
    }
    // LIMIT und OFFSET muessen als Zahl gebunden werden, sonst setzt PDO
    // Anfuehrungszeichen und MySQL lehnt die Abfrage ab.
    $stmt->bindValue(':limit', $perPage, PDO::PARAM_INT);
    $stmt->bindValue(':offset', $offset, PDO::PARAM_INT);
    $stmt->execute();

    $rows = $stmt->fetchAll();

    /*
     * Die weiteren Kategorien aller Beitraege dieser Seite in einer einzigen
     * Abfrage – nicht eine je Beitrag. Die Uebersicht filtert im Browser und
     * braucht dafuer zu jedem Beitrag die vollstaendige Liste; ohne sie
     * koennte sie nur nach der Hauptkategorie filtern.
     */
    $extra = [];
    if ($rows !== []) {
        $ids          = array_column($rows, 'id');
        $placeholders = implode(',', array_fill(0, count($ids), '?'));
        $stmt         = $db->prepare(
            'SELECT pc.post_id, c.name
               FROM post_categories pc
               JOIN categories c ON c.id = pc.category_id
              WHERE pc.post_id IN (' . $placeholders . ')
              ORDER BY c.sort, c.name'
        );
        $stmt->execute($ids);
        foreach ($stmt->fetchAll() as $row) {
            $extra[(int) $row['post_id']][] = $row['name'];
        }
    }

    $data = [];
    foreach ($rows as $row) {
        // Hauptkategorie zuerst, danach die weiteren – ohne Dubletten und
        // ohne Leerstellen, damit die Filterleiste sie direkt uebernehmen kann.
        $categories = array_values(array_unique(array_filter(
            array_merge([$row['category']], $extra[(int) $row['id']] ?? []),
            static fn ($name) => is_string($name) && $name !== ''
        )));

        $data[] = [
            'id'           => (int) $row['id'],
            'slug'         => $row['slug'],
            'title'        => $row['title'],
            'excerpt'      => $row['excerpt'],
            'date'         => $row['published_at'],
            'category'     => $row['category'],
            'categorySlug' => $row['category_slug'],
            'categories'   => $categories,
            'readMinutes'  => $row['read_minutes'] === null ? null : (int) $row['read_minutes'],
            'cover'        => mediaObject($row, $base),
        ];
    }

    send([
        'data' => $data,
        'meta' => [
            'page'    => $page,
            'perPage' => $perPage,
            'total'   => $total,
            'pages'   => (int) ceil($total / $perPage),
        ],
    ]);
}

/**
 * GET /api/posts/{slug} – ein Beitrag mit Abschnitten und Bildern.
 * GET /api/events/{slug} – ein Event, gleich aufgebaut, mit seinen Angaben.
 *
 * Beide aus ihren eigenen Tabellen (CONTENT_TABLES); nur der Aufbau aus
 * Bausteinen ist derselbe.
 */
function showPost(PDO $db, string $slug, string $base, string $type = 'post'): void
{
    // Tabellennamen aus CONTENT_TABLES – feste Zeichenketten, nie aus der Anfrage.
    $t = CONTENT_TABLES[$type];

    $stmt = $db->prepare(
        'SELECT p.*,
                c.name AS category, c.slug AS category_slug,
                m.path, m.alt, m.width, m.height
           FROM ' . $t['main'] . ' p
           LEFT JOIN categories c ON c.id = p.category_id
           LEFT JOIN media m      ON m.id = p.cover_id
          WHERE p.slug = :slug AND p.status = "published"
          LIMIT 1'
    );
    $stmt->execute([':slug' => $slug]);
    $post = $stmt->fetch();
    if ($post === false) {
        fail(404, $type === 'event' ? 'Event nicht gefunden.' : 'Beitrag nicht gefunden.');
    }
    $postId = (int) $post['id'];

    // Weitere Kategorien neben der Hauptkategorie.
    $stmt = $db->prepare(
        'SELECT c.name FROM ' . $t['categories'] . ' pc
           JOIN categories c ON c.id = pc.category_id
          WHERE pc.' . $t['owner'] . ' = :id
          ORDER BY c.sort, c.name'
    );
    $stmt->execute([':id' => $postId]);
    $categories = $stmt->fetchAll(PDO::FETCH_COLUMN);

    // Abschnitte, ihre Bilder und ihre Dokumente in drei Abfragen statt in
    // zwei pro Abschnitt.
    $stmt = $db->prepare(
        'SELECT id, kind, text, url, data FROM ' . $t['sections'] . '
          WHERE ' . $t['owner'] . ' = :id ORDER BY position, id'
    );
    $stmt->execute([':id' => $postId]);
    $sections = $stmt->fetchAll();

    $images    = [];
    $documents = [];
    if ($sections !== []) {
        $ids          = array_column($sections, 'id');
        $placeholders = implode(',', array_fill(0, count($ids), '?'));
        $stmt         = $db->prepare(
            'SELECT ssi.section_id, m.path, m.alt, m.width, m.height
               FROM ' . $t['images'] . ' ssi
               JOIN media m ON m.id = ssi.media_id
              WHERE ssi.section_id IN (' . $placeholders . ')
              ORDER BY ssi.position'
        );
        $stmt->execute($ids);
        foreach ($stmt->fetchAll() as $row) {
            $images[(int) $row['section_id']][] = mediaObject($row, $base);
        }

        $stmt = $db->prepare(
            'SELECT sd.section_id, sd.label, m.path, m.mime, m.bytes
               FROM ' . $t['documents'] . ' sd
               JOIN media m ON m.id = sd.media_id
              WHERE sd.section_id IN (' . $placeholders . ')
              ORDER BY sd.position, sd.id'
        );
        $stmt->execute($ids);
        foreach ($stmt->fetchAll() as $row) {
            $documents[(int) $row['section_id']][] = documentObject($row, $base);
        }
    }

    $sectionData = [];
    foreach ($sections as $section) {
        $id = (int) $section['id'];
        $sectionData[] = [
            // Art des Bausteins: text, heading, quote, image, gallery, logos,
            // table, document, link, map. Beitraege aus der Migration haben
            // durchgehend "text".
            'kind'      => $section['kind'],
            'text'      => $section['text'],
            'images'    => $images[$id] ?? [],
            // Nur beim Link-Baustein gesetzt, nur bei der Tabelle gefuellt,
            // nur beim Dokument-Baustein nicht leer, nur bei der Karte ein
            // Standort. Die Felder stehen trotzdem immer da, damit das
            // Frontend nicht pruefen muss, ob die Antwort sie schon kennt.
            'url'       => $section['url'],
            'table'     => $section['kind'] === 'table' ? tableObject($section['data']) : null,
            'documents' => $documents[$id] ?? [],
            'location'  => $section['kind'] === 'map' ? locationObject($section['data']) : null,
        ];
    }

    send([
        'data' => [
            'id'           => $postId,
            'slug'         => $post['slug'],
            'title'        => $post['title'],
            'excerpt'      => $post['excerpt'],
            // Bei Events leer – sie haben statt Datum und Autor ihre eigenen
            // Angaben, siehe eventObject() unten. Umgekehrt bei Beitraegen.
            'date'         => $post['published_at'] ?? null,
            'eventDate'    => $post['event_date'] ?? null,
            'author'       => $post['author'] ?? null,
            'category'     => $post['category'],
            'categorySlug' => $post['category_slug'],
            'categories'   => $categories,
            'readMinutes'  => isset($post['read_minutes']) ? (int) $post['read_minutes'] : null,
            'cover'        => mediaObject($post, $base),
            'sections'     => $sectionData,
        ] + eventObject($post),
    ]);
}

/**
 * GET /api/events – alle veroeffentlichten Events, das naechste zuerst.
 *
 * Ohne Blaettern und ohne Trennung in kommende und vergangene: das
 * entscheidet die Seite mit dem heutigen Datum des Besuchers. Die Antwort
 * wird eine Minute zwischengespeichert, und ein Event, das um Mitternacht
 * in die Vergangenheit rutscht, soll nicht an der Uhr des Servers haengen.
 */
function listEvents(PDO $db, string $base): void
{
    $rows = $db->query(
        'SELECT p.id, p.slug, p.title, p.excerpt, p.event_date, p.event_start, p.event_end,
                p.location, p.kicker, p.city, p.members_only,
                c.name AS category,
                m.path, m.alt, m.width, m.height
           FROM events p
           LEFT JOIN categories c ON c.id = p.category_id
           LEFT JOIN media m      ON m.id = p.cover_id
          WHERE p.status = "published"
          ORDER BY p.event_date, p.id'
    )->fetchAll();

    $data = [];
    foreach ($rows as $row) {
        $data[] = [
            'id'          => (int) $row['id'],
            'slug'        => $row['slug'],
            'title'       => $row['title'],
            'excerpt'     => $row['excerpt'],
            'eventDate'   => $row['event_date'],
            'eventStart'  => clockTime($row['event_start']),
            'eventEnd'    => clockTime($row['event_end']),
            'location'    => $row['location'],
            'kicker'      => $row['kicker'],
            'city'        => $row['city'],
            'membersOnly' => (bool) $row['members_only'],
            'category'    => $row['category'],
            'cover'       => mediaObject($row, $base),
        ];
    }
    send(['data' => $data]);
}

/**
 * Bildplatz der Startseite, wie ihn site_images fuehrt (Migration 007).
 * Fest im Code: der Name kommt nie aus einer Anfrage.
 */
const HOME_HERO_SLOT = 'home_hero';

/**
 * GET /api/home – was die Startseite ausser Beitraegen und Events braucht.
 *
 * Heute nur das Titelbild. Fehlt es (oder die Tabelle, solange Migration 007
 * nicht eingespielt ist), kommt null, und die Startseite zeigt ihre
 * Platzhalterflaeche – sie soll an einem Bild nie scheitern.
 */
function showHome(PDO $db, string $base): void
{
    $hero = null;
    try {
        $stmt = $db->prepare(
            'SELECT m.path, m.alt, m.width, m.height
               FROM site_images si
               JOIN media m ON m.id = si.media_id
              WHERE si.slot = :slot
              LIMIT 1'
        );
        $stmt->execute([':slot' => HOME_HERO_SLOT]);
        $row  = $stmt->fetch();
        $hero = $row === false ? null : mediaObject($row, $base);
    } catch (PDOException $e) {
        error_log('[api] Titelbild der Startseite: ' . $e->getMessage());
    }

    send(['data' => ['heroImage' => $hero]]);
}

/** GET /api/pages/{slug} – eine statische Seite samt verlinkter Dokumente. */
function showPage(PDO $db, string $slug, string $base): void
{
    $stmt = $db->prepare(
        'SELECT id, slug, title, body_html, updated_at
           FROM pages WHERE slug = :slug AND status = "published" LIMIT 1'
    );
    $stmt->execute([':slug' => $slug]);
    $page = $stmt->fetch();
    if ($page === false) {
        fail(404, 'Seite nicht gefunden.');
    }

    $stmt = $db->prepare(
        'SELECT pd.label, m.path, m.mime, m.bytes
           FROM page_documents pd
           JOIN media m ON m.id = pd.media_id
          WHERE pd.page_id = :id
          ORDER BY pd.position, pd.id'
    );
    $stmt->execute([':id' => (int) $page['id']]);

    $documents = [];
    foreach ($stmt->fetchAll() as $row) {
        $documents[] = documentObject($row, $base);
    }

    send([
        'data' => [
            'slug'      => $page['slug'],
            'title'     => $page['title'],
            'body'      => $page['body_html'],
            'updatedAt' => $page['updated_at'],
            'documents' => $documents,
        ],
    ]);
}

/** GET /api/albums – Uebersicht der Bildergalerien. */
function listAlbums(PDO $db, string $base): void
{
    $rows = $db->query(
        'SELECT a.id, a.slug, a.title, a.excerpt, a.event_date, a.location,
                c.name AS category,
                m.path, m.alt, m.width, m.height,
                (SELECT COUNT(*) FROM album_images ai WHERE ai.album_id = a.id) AS image_count
           FROM albums a
           LEFT JOIN categories c ON c.id = a.category_id
           LEFT JOIN media m      ON m.id = a.cover_id
          WHERE a.status = "published"
          ORDER BY a.event_date DESC, a.id DESC'
    )->fetchAll();

    $data = [];
    foreach ($rows as $row) {
        $data[] = [
            'id'         => (int) $row['id'],
            'slug'       => $row['slug'],
            'title'      => $row['title'],
            'excerpt'    => $row['excerpt'],
            'date'       => $row['event_date'],
            'location'   => $row['location'],
            'category'   => $row['category'],
            'imageCount' => (int) $row['image_count'],
            'cover'      => mediaObject($row, $base),
        ];
    }
    send(['data' => $data]);
}

/** GET /api/albums/{slug} – ein Album mit allen Bildern. */
function showAlbum(PDO $db, string $slug, string $base): void
{
    $stmt = $db->prepare(
        'SELECT a.id, a.slug, a.title, a.excerpt, a.event_date, a.location,
                c.name AS category
           FROM albums a
           LEFT JOIN categories c ON c.id = a.category_id
          WHERE a.slug = :slug AND a.status = "published"
          LIMIT 1'
    );
    $stmt->execute([':slug' => $slug]);
    $album = $stmt->fetch();
    if ($album === false) {
        fail(404, 'Album nicht gefunden.');
    }

    $stmt = $db->prepare(
        'SELECT m.path, m.alt, m.width, m.height
           FROM album_images ai
           JOIN media m ON m.id = ai.media_id
          WHERE ai.album_id = :id
          ORDER BY ai.position'
    );
    $stmt->execute([':id' => (int) $album['id']]);

    $images = [];
    foreach ($stmt->fetchAll() as $row) {
        $images[] = mediaObject($row, $base);
    }

    send([
        'data' => [
            'id'       => (int) $album['id'],
            'slug'     => $album['slug'],
            'title'    => $album['title'],
            'excerpt'  => $album['excerpt'],
            'date'     => $album['event_date'],
            'location' => $album['location'],
            'category' => $album['category'],
            'images'   => $images,
        ],
    ]);
}

/** GET /api/board – der Vorstand in gepflegter Reihenfolge. */
function listBoard(PDO $db, string $base): void
{
    $rows = $db->query(
        'SELECT b.id, b.name, b.role, b.ika_function, b.school_name, b.school_url, b.email,
                m.path, m.alt, m.width, m.height
           FROM board_members b
           LEFT JOIN media m ON m.id = b.photo_id
          WHERE b.active = 1
          ORDER BY b.sort, b.name'
    )->fetchAll();

    $data = [];
    foreach ($rows as $row) {
        $data[] = [
            'id'          => (int) $row['id'],
            'name'        => $row['name'],
            'role'        => $row['role'],
            'ikaFunction' => $row['ika_function'],
            'school'      => ['name' => $row['school_name'], 'url' => $row['school_url']],
            'email'       => $row['email'],
            'photo'       => mediaObject($row, $base),
        ];
    }
    send(['data' => $data]);
}

/** GET /api/links – die Linksammlung, nach Rubriken gruppiert. */
function listLinks(PDO $db): void
{
    $rows = $db->query(
        'SELECT g.id AS group_id, g.name AS group_name,
                l.id, l.title, l.url, l.description
           FROM link_groups g
           LEFT JOIN links l ON l.group_id = g.id
          ORDER BY g.sort, g.name, l.sort, l.id'
    )->fetchAll();

    $groups = [];
    foreach ($rows as $row) {
        $gid = (int) $row['group_id'];
        if (!isset($groups[$gid])) {
            $groups[$gid] = ['name' => $row['group_name'], 'links' => []];
        }
        if ($row['id'] !== null) {
            $groups[$gid]['links'][] = [
                'title'       => $row['title'],
                'url'         => $row['url'],
                'description' => $row['description'],
            ];
        }
    }
    send(['data' => array_values($groups)]);
}

// ── Anmeldung ───────────────────────────────────────────────

/**
 * Liest den JSON-Rumpf einer Anfrage. Fehlt er oder ist er kaputt, kommt ein
 * leeres Array zurueck – die einzelnen Felder werden danach ohnehin geprueft.
 */
function jsonBody(): array
{
    $raw = file_get_contents('php://input');
    if ($raw === false || $raw === '') {
        return [];
    }
    $data = json_decode($raw, true);
    return is_array($data) ? $data : [];
}

/**
 * Holt das Anmelde-Token aus der Anfrage.
 *
 * Gesucht wird zuerst X-Auth-Token. Der Grund: laeuft PHP als CGI, behaelt
 * Apache den Authorization-Header fuer sich und reicht ihn nicht an PHP
 * weiter. Ein eigener Header kommt dagegen immer an – ohne dass an der
 * .htaccess etwas geaendert werden muss. Authorization wird trotzdem noch
 * gelesen, falls das Hosting ihn eines Tages doch durchreicht.
 */
function bearerToken(): ?string
{
    $quellen = [
        $_SERVER['HTTP_X_AUTH_TOKEN'] ?? null,
        $_SERVER['HTTP_AUTHORIZATION'] ?? null,
        $_SERVER['REDIRECT_HTTP_AUTHORIZATION'] ?? null,
    ];

    foreach ($quellen as $wert) {
        if (!is_string($wert)) {
            continue;
        }
        // Ein vorangestelltes "Bearer " ist erlaubt, aber nicht noetig.
        $token = strtolower(trim((string) preg_replace('/^Bearer\s+/i', '', trim($wert))));

        // Die Form des Tokens steht fest (64 Hex-Zeichen aus bin2hex). Was
        // nicht passt, geht gar nicht erst an die Datenbank.
        if (preg_match('/^[0-9a-f]{64}$/', $token) === 1) {
            return $token;
        }
    }

    return null;
}

/** Liefert den angemeldeten Benutzer zum mitgeschickten Token oder null. */
function currentUser(PDO $db): ?array
{
    $token = bearerToken();
    if ($token === null) {
        return null;
    }

    // NOW() statt einer Zeit aus PHP: so entscheidet nur eine Uhr darueber,
    // wann ein Token ablaeuft.
    $stmt = $db->prepare(
        'SELECT u.id, u.email, u.must_change_password
           FROM user_tokens t
           JOIN users u ON u.id = t.user_id
          WHERE t.token = :token AND t.expires_at > NOW()
          LIMIT 1'
    );
    $stmt->execute([':token' => $token]);
    $row = $stmt->fetch();

    return $row === false ? null : $row;
}

/** POST /api/auth/login – prueft die Zugangsdaten und gibt ein Token aus. */
function login(PDO $db): void
{
    $body        = jsonBody();
    $emailRaw    = $body['email'] ?? null;
    $passwordRaw = $body['password'] ?? null;

    $email    = is_string($emailRaw) ? trim($emailRaw) : '';
    $password = is_string($passwordRaw) ? $passwordRaw : '';

    if ($email === '' || $password === '') {
        fail(400, 'E-Mail und Passwort sind nötig.');
    }

    $stmt = $db->prepare(
        'SELECT id, password_hash, must_change_password
           FROM users WHERE email = :email LIMIT 1'
    );
    $stmt->execute([':email' => $email]);
    $user = $stmt->fetch();

    // Auch ohne Treffer wird ein Hash geprueft. Sonst antwortet die API auf
    // unbekannte Adressen messbar schneller und verraet so, welche existieren.
    $hash = $user === false
        ? '$2y$12$usesomesillystringfor10123456789012345678901234567890'
        : (string) $user['password_hash'];
    $ok = password_verify($password, $hash);

    if ($user === false || !$ok) {
        // Eine gemeinsame Meldung fuer beide Faelle: welcher der beiden Werte
        // falsch war, geht niemanden etwas an.
        fail(401, 'E-Mail oder Passwort ist falsch.');
    }

    $token   = bin2hex(random_bytes(32));
    $expires = (string) $db->query('SELECT DATE_ADD(NOW(), INTERVAL 8 HOUR)')->fetchColumn();

    // Abgelaufene Tokens raeumen wir bei dieser Gelegenheit gleich mit weg.
    $db->exec('DELETE FROM user_tokens WHERE expires_at < NOW()');

    // Pro Benutzer bleibt genau ein Token gueltig, wie in Migration 002 notiert.
    $stmt = $db->prepare('DELETE FROM user_tokens WHERE user_id = :uid');
    $stmt->execute([':uid' => $user['id']]);

    $stmt = $db->prepare(
        'INSERT INTO user_tokens (user_id, token, expires_at)
         VALUES (:uid, :token, :expires)'
    );
    $stmt->execute([
        ':uid'     => $user['id'],
        ':token'   => $token,
        ':expires' => $expires,
    ]);

    send(['data' => [
        'token'     => $token,
        'expiresAt' => $expires,
        // Steht hier true, laesst die API bis zur Passwortaenderung nichts
        // anderes zu. Das Frontend schickt den Benutzer darum gleich weiter.
        'mustChangePassword' => (bool) $user['must_change_password'],
    ]], 200, 0);
}

/** GET /api/auth/me – bestaetigt, dass das Token noch gilt. */
function showMe(PDO $db): void
{
    $user = currentUser($db);
    if ($user === null) {
        fail(401, 'Nicht angemeldet.');
    }
    send(['data' => [
        'email'              => $user['email'],
        'mustChangePassword' => (bool) $user['must_change_password'],
    ]], 200, 0);
}

/**
 * Kosten des bcrypt-Hashes.
 *
 * Hoehere Kosten heissen langsamer zu raten, aber auch langsamer beim
 * Anmelden. 12 ist der uebliche Kompromiss – und derselbe Wert, den
 * tools/admin-hash.mjs benutzt. Beide muessen uebereinstimmen, sonst haetten
 * von Hand angelegte und im CMS angelegte Zugaenge unterschiedlich starke
 * Hashes.
 */
const PASSWORT_KOSTEN = 12;

/**
 * Kuerzestes erlaubtes Passwort.
 *
 * Laenge schlaegt Sonderzeichen: ein langes Passwort aus Kleinbuchstaben ist
 * schwerer zu raten als ein kurzes mit Zahl und Ausrufezeichen. Darum eine
 * Mindestlaenge und sonst keine Vorschriften.
 */
const PASSWORT_MIN = 12;

/**
 * Laengstes erlaubtes Passwort.
 *
 * bcrypt rechnet nur mit den ersten 72 Bytes und wirft den Rest still weg.
 * Wer ein 90 Zeichen langes Passwort setzt, saehe es angenommen – und koennte
 * sich spaeter mit den ersten 72 Zeichen anmelden. Lieber hier abweisen.
 */
const PASSWORT_MAX = 72;

/**
 * POST /api/auth/password – eigenes Passwort aendern.
 *
 * Verlangt das aktuelle Passwort, auch beim erzwungenen ersten Wechsel: ein
 * Token allein soll nicht genuegen, um ein Passwort zu setzen. Wer ein fremdes
 * Notebook offen vorfindet, kaeme sonst dauerhaft hinein.
 */
function changePassword(PDO $db): void
{
    $user = currentUser($db);
    if ($user === null) {
        fail(401, 'Nicht angemeldet.');
    }

    $body    = jsonBody();
    $current = is_string($body['currentPassword'] ?? null) ? $body['currentPassword'] : '';
    $next    = is_string($body['newPassword'] ?? null) ? $body['newPassword'] : '';

    if ($current === '' || $next === '') {
        fail(400, 'Aktuelles und neues Passwort sind nötig.');
    }

    $stmt = $db->prepare('SELECT password_hash FROM users WHERE id = :id LIMIT 1');
    $stmt->execute([':id' => $user['id']]);
    $hash = $stmt->fetchColumn();

    if ($hash === false || !password_verify($current, (string) $hash)) {
        fail(401, 'Das aktuelle Passwort stimmt nicht.');
    }

    // strlen zaehlt Bytes, nicht Zeichen – und auf Bytes kommt es bei der
    // 72er-Grenze von bcrypt an.
    if (mb_strlen($next) < PASSWORT_MIN) {
        fail(422, 'Das neue Passwort braucht mindestens ' . PASSWORT_MIN . ' Zeichen.');
    }
    if (strlen($next) > PASSWORT_MAX) {
        fail(422, 'Das neue Passwort ist zu lang.');
    }
    if ($next === $current) {
        fail(422, 'Das neue Passwort muss sich vom bisherigen unterscheiden.');
    }

    $stmt = $db->prepare(
        'UPDATE users
            SET password_hash = :hash, must_change_password = 0
          WHERE id = :id'
    );
    $stmt->execute([
        ':hash' => password_hash($next, PASSWORD_BCRYPT, ['cost' => PASSWORT_KOSTEN]),
        ':id'   => $user['id'],
    ]);

    /*
     * Alle bisherigen Tokens verfallen und es gibt ein frisches.
     *
     * Wer sein Passwort aendert, tut das oft gerade deshalb, weil jemand
     * anderes es kennen koennte. Dann muessen dessen offene Sitzungen enden.
     * Das neue Token geht an den, der die Aenderung vorgenommen hat – er
     * bleibt angemeldet und muss sich nicht neu anmelden.
     */
    $stmt = $db->prepare('DELETE FROM user_tokens WHERE user_id = :uid');
    $stmt->execute([':uid' => $user['id']]);

    $token   = bin2hex(random_bytes(32));
    $expires = (string) $db->query('SELECT DATE_ADD(NOW(), INTERVAL 8 HOUR)')->fetchColumn();

    $stmt = $db->prepare(
        'INSERT INTO user_tokens (user_id, token, expires_at) VALUES (:uid, :token, :expires)'
    );
    $stmt->execute([':uid' => $user['id'], ':token' => $token, ':expires' => $expires]);

    send(['data' => ['token' => $token, 'expiresAt' => $expires]], 200, 0);
}

/** POST /api/auth/logout – macht das Token ungueltig. */
function logout(PDO $db): void
{
    $token = bearerToken();
    if ($token !== null) {
        $stmt = $db->prepare('DELETE FROM user_tokens WHERE token = :token');
        $stmt->execute([':token' => $token]);
    }
    // Auch ohne gueltiges Token ist das Ergebnis dasselbe: der Client ist
    // abgemeldet. Ein Fehler waere hier nur laestig.
    send(['data' => ['loggedOut' => true]], 200, 0);
}

/** Beendet die Anfrage, wenn der Pfad diese Methode nicht kennt. */
function methodNotAllowed(string $allowed): void
{
    header('Allow: ' . $allowed);
    fail(405, 'Methode nicht erlaubt.');
}

/** Verteilt die Pfade unterhalb von /api/auth/. */
function handleAuth(PDO $db, string $method, ?string $action): void
{
    switch ($action) {
        case 'login':
            $method === 'POST' ? login($db) : methodNotAllowed('POST');
            break;
        case 'logout':
            $method === 'POST' ? logout($db) : methodNotAllowed('POST');
            break;
        case 'me':
            $method === 'GET' ? showMe($db) : methodNotAllowed('GET');
            break;
        case 'password':
            $method === 'POST' ? changePassword($db) : methodNotAllowed('POST');
            break;
        default:
            fail(404, 'Nicht gefunden.');
    }
}

// ── Router ──────────────────────────────────────────────────

$method = $_SERVER['REQUEST_METHOD'] ?? 'GET';

// Gelesen wird mit GET, angemeldet (CMS und Newsletter) mit POST. PUT und
// DELETE gibt es einzig im angemeldeten Bereich unter /api/admin/ – der
// Router unten laesst sie nirgends sonst durch.
if (!in_array($method, ['GET', 'POST', 'PUT', 'DELETE'], true)) {
    header('Allow: GET, POST, PUT, DELETE');
    fail(405, 'Diese Methode wird nicht unterstützt.');
}

// Pfad hinter /api/ ermitteln, Query-String abschneiden.
$path = parse_url($_SERVER['REQUEST_URI'] ?? '/', PHP_URL_PATH) ?? '/';
$path = preg_replace('#^.*/api/?#', '', $path) ?? '';
$parts = array_values(array_filter(explode('/', trim($path, '/')), 'strlen'));

$base = $config['media_base'];

try {
    $resource = $parts[0] ?? '';
    $item     = $parts[1] ?? null;

    /*
     * Der CMS-Bereich liegt eine Ebene tiefer (/api/admin/posts/12) und
     * arbeitet mit Nummern statt Slugs. Deshalb zweigt er ab, bevor die
     * Slug- und Laengenpruefung der Leserouten greift. Die Anmeldung prueft
     * handleAdmin() als Allererstes.
     */
    if ($resource === 'admin') {
        if (count($parts) > 3) {
            fail(404, 'Nicht gefunden.');
        }
        require __DIR__ . '/admin.php';
        handleAdmin($db, $config, $method, $item ?? '', $parts[2] ?? null);
        exit;
    }

    // Ein Slug in der URL wird geprueft, bevor irgendeine Abfrage laeuft.
    if ($item !== null && !validSlug($item)) {
        fail(404, 'Nicht gefunden.');
    }
    if (count($parts) > 2) {
        fail(404, 'Nicht gefunden.');
    }

    // Ausserhalb von Anmeldung, Newsletter und CMS bleibt es beim reinen Lesen.
    if (!in_array($resource, ['auth', 'newsletter'], true) && $method !== 'GET') {
        methodNotAllowed('GET');
    }

    switch ($resource) {
        case 'auth':
            handleAuth($db, $method, $item);
            break;
        case 'newsletter':
            // Erst hier eingebunden, wie admin.php: die Lese-API laeuft
            // auch dann weiter, wenn mit dieser Datei etwas nicht stimmt.
            require_once __DIR__ . '/newsletter.php';
            handleNewsletter($db, $config, $method, $item);
            break;
        case 'posts':
            $item === null ? listPosts($db, $base) : showPost($db, $item, $base);
            break;
        case 'events':
            $item === null ? listEvents($db, $base) : showPost($db, $item, $base, 'event');
            break;
        case 'categories':
            listCategories($db);
            break;
        case 'pages':
            if ($item === null) {
                fail(404, 'Nicht gefunden.');
            }
            showPage($db, $item, $base);
            break;
        case 'albums':
            $item === null ? listAlbums($db, $base) : showAlbum($db, $item, $base);
            break;
        case 'board':
            listBoard($db, $base);
            break;
        case 'links':
            listLinks($db);
            break;
        case 'home':
            if ($item !== null) {
                fail(404, 'Nicht gefunden.');
            }
            showHome($db, $base);
            break;
        case '':
            // Kleine Selbstauskunft, damit man beim Aufruf von /api/ sieht,
            // dass die Schnittstelle laeuft.
            send([
                'data' => [
                    'name'      => 'vlt-Website API',
                    'endpoints' => [
                        '/api/posts', '/api/posts/{slug}', '/api/events', '/api/events/{slug}',
                        '/api/categories',
                        '/api/pages/{slug}', '/api/albums', '/api/albums/{slug}',
                        '/api/board', '/api/links', '/api/home',
                        'POST /api/newsletter', 'POST /api/newsletter/confirm',
                    ],
                ],
            ]);
            break;
        default:
            fail(404, 'Nicht gefunden.');
    }
} catch (Throwable $e) {
    // Der genaue Fehler geht ins Server-Log, der Client bekommt nur, dass
    // etwas schiefging – ohne Tabellennamen, Pfade oder SQL.
    error_log('[api] ' . $e->getMessage());
    fail(500, 'Interner Fehler.');
}
