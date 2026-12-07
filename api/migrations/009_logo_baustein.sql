-- Migration 009: Baustein "Logos"
--
-- Ein Bildpaar steht ueber die ganze Inhaltsbreite – fuer Fotos richtig,
-- fuer Logos viel zu gross: ein quadratisches Verbandslogo wird so zum
-- halbseitigen Plakat. Der neue Baustein zeigt bis zu zwei Bilder klein
-- nebeneinander, in gleicher Hoehe (siehe post-sections.css, .section-logos).
--
-- Nur die erlaubten Arten aendern sich, keine Daten. Bestehende Abschnitte
-- bleiben, wie sie sind.
--
-- Rechte: keine neuen. ALTER auf beiden Tabellen braucht nur, wer die
-- Migration einspielt (wie bei 005 und 006).

ALTER TABLE `post_sections`
  MODIFY COLUMN `kind`
      ENUM('text','heading','quote','image','gallery','table','document','link','map','logos')
      NOT NULL DEFAULT 'text';

ALTER TABLE `event_sections`
  MODIFY COLUMN `kind`
      ENUM('text','heading','quote','image','gallery','table','document','link','map','logos')
      NOT NULL DEFAULT 'text';
