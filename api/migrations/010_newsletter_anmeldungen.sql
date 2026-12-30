-- Migration 010: Newsletter-Anmeldungen
--
-- Bisher zeigte /newsletter nach dem Absenden "Danke", speicherte aber
-- nichts. Ab hier landen die Anmeldungen in der eigenen Datenbank. Wer
-- Zugang zu Swiss Newsletter hat, holt sie im CMS als Excel-Datei ab,
-- traegt sie dort ein und markiert sie als uebertragen. Die Website selbst
-- braucht keinen Zugang zum Newsletter-Tool.
--
-- Ablauf einer Anmeldung (Double-Opt-in):
--
--   1. Formular abgeschickt: Zeile mit token_hash, confirmed_at leer.
--      Die Bestaetigungsmail geht raus, mail_sent_at haelt fest, wann.
--   2. Link in der Mail geklickt: confirmed_at gesetzt, token_hash geloescht.
--   3. Im CMS uebertragen: transferred_at gesetzt.
--
-- Spalten:
--
--   email           eindeutig und klein geschrieben; die API schreibt sie
--                   so, ein zweites Mal dieselbe Adresse gibt es nicht
--   token_hash      SHA-256 (hex) des Bestaetigungscodes. Der Code selbst
--                   steht nur in der Mail – wer die Datenbank liest, kann
--                   damit keine Anmeldung bestaetigen.
--   mail_sent_at    wann die letzte Bestaetigungsmail ging. Der Code gilt
--                   48 Stunden ab hier; dieselbe Spalte bremst wiederholte
--                   Mails an dieselbe Adresse.
--   confirmed_at    leer = noch nicht bestaetigt
--   transferred_at  leer = noch nicht zu Swiss Newsletter uebertragen
--   ip_hash         SHA-256 der IP mit geheimem Salz aus config.php. Nur fuer
--                   die Sperre gegen Massenanmeldungen; die IP selbst wird
--                   nie gespeichert.
--
-- Aufgeraeumt wird von der API selbst, ohne Cronjob: unbestaetigte Eintraege
-- nach 7 Tagen, uebertragene nach 3 Monaten.
--
-- Nur eine neue Tabelle, keine bestehenden Daten. Eine Sicherung vorher
-- schadet trotzdem nie (phpMyAdmin, Reiter Exportieren).
--
-- Rechte des API-Benutzers:
--
--   GRANT SELECT, INSERT, UPDATE, DELETE ON `newsletter_signups` TO 'db_user'@'localhost';

CREATE TABLE `newsletter_signups`
(
  `id`             INT UNSIGNED NOT NULL AUTO_INCREMENT,
  `email`          VARCHAR(190) NOT NULL,
  `vorname`        VARCHAR(100) NOT NULL,
  `nachname`       VARCHAR(100) NOT NULL,
  `token_hash`     CHAR(64)     DEFAULT NULL,
  `mail_sent_at`   DATETIME     DEFAULT NULL,
  `created_at`     DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `confirmed_at`   DATETIME     DEFAULT NULL,
  `transferred_at` DATETIME     DEFAULT NULL,
  `ip_hash`        CHAR(64)     DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_newsletter_email` (`email`),
  UNIQUE KEY `uk_newsletter_token` (`token_hash`),
  -- Fuer die Sperre: Anmeldungen je ip_hash in der letzten Stunde.
  KEY `k_newsletter_ip` (`ip_hash`, `mail_sent_at`),
  -- Fuer das Aufraeumen und den Filter im CMS.
  KEY `k_newsletter_state` (`confirmed_at`, `transferred_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
