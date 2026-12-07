/**
 * Neu-Migration der Beitraege: WordPress → CMS, mit Links und allen Bildern
 * ==========================================================================
 *
 * Die erste Migration (migrate-wp.mjs, August 2026) hat alle Links aus dem
 * Fliesstext weggelassen – der Text-Baustein konnte damals keine. Seit es
 * Links im Text gibt ([Wort](Adresse), siehe src/app/shared/inline-links.ts),
 * holt dieses Skript die Beitraege noch einmal und setzt sie in die heutigen
 * Bausteine um:
 *
 *   Absatz            → Text-Baustein, Links als [Wort](Adresse)
 *   Liste             → Text-Baustein, ein Punkt je Zeile ("• …")
 *   Zwischentitel     → Zwischentitel-Baustein
 *   Bilder            → Bildpaar-Bausteine, ein einzelnes als Bild-Baustein;
 *                       keine Obergrenze mehr pro Absatz
 *
 * Links werden umgeschrieben, damit sie nach dem Abschalten von WordPress
 * weiter funktionieren:
 *
 *   PDFs aus /wp-content/uploads/   → heruntergeladen nach public/medien/…,
 *                                     Link auf /medien/…
 *   Beitraege der alten Seite       → /beitraege/<name>
 *   Seiten der alten Seite          → die passende neue Seite (PAGE_MAP)
 *   alles andere (extern, mailto:)  → unveraendert
 *
 * Bilder, die schon als .webp in public/medien/ liegen, werden
 * wiederverwendet. Fehlende werden geladen, auf hoechstens 1600 px
 * verkleinert und als .webp abgelegt (wie optimize-media.mjs).
 *
 * Aufruf:
 *   node tools/remigrate-posts.mjs            SQL und Bericht erzeugen,
 *                                             fehlende Dateien laden
 *   node tools/remigrate-posts.mjs --probe    nur zaehlen, nichts schreiben
 *
 * Ergebnis:
 *   db/out/remigration.sql   in phpMyAdmin einspielen
 *   db/out/remigration.md    Bericht: was umgeschrieben wurde, was nicht ging
 *
 * Das SQL loescht ALLE Beitraege, die aus WordPress stammen
 * (legacy_wp_id gesetzt), und legt sie neu an. Beitraege, die im CMS
 * entstanden sind, bleiben unberuehrt – ebenso die in KEEP_SLUGS, auch
 * wenn es sie in WordPress gibt. Alles in einer Transaktion: geht eine
 * Zeile schief, bleibt die Datenbank, wie sie war.
 */

import { access, mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import sharp from 'sharp';

const WP = 'https://verband-technologie.ch';
const ROOT = new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
const MEDIA_DIR = join(ROOT, 'public', 'medien');
const ORIGINALS = join(ROOT, 'media-original');
const OUT_DIR = join(ROOT, 'db', 'out');
const PROBE = process.argv.includes('--probe');

/** Hoechstbreite und Qualitaet neuer Bilder – wie optimize-media.mjs. */
const MAX_WIDTH = 1600;
const QUALITY = 80;

/**
 * Beitraege, die im CMS bleiben, wie sie sind, obwohl es sie auch in
 * WordPress gibt. Sie werden weder geloescht noch neu angelegt.
 */
const KEEP_SLUGS = ['ki-berufsbildung-und-die-zukunft-des-lernens-vlt-vernetzungsanlass-in-olten'];

/**
 * Korrekturen, die in WordPress nie gemacht wurden (Rueckmeldungen vom
 * Dezember 2026). Hier statt von Hand im CMS, damit sie eine erneute
 * Migration ueberstehen.
 */
const TITLE_FIXES = {
  'rueckblick-mitgliederversammlung-2026': 'Rückblick Mitgliederversammlung 2026',
};
const TEXT_FIXES = [
  ['LinkeIn', 'LinkedIn'],
  ['gemdelt', 'gemeldet'],
  [
    'ausgerichtet werden und die Auswertungsmöglichkeiten optimiert werden',
    'ausgerichtet und die Auswertungsmöglichkeiten optimiert werden',
  ],
];
const fixText = (text) => TEXT_FIXES.reduce((t, [wrong, right]) => t.split(wrong).join(right), text);

/** Beitraege, deren erste Bilder Logos sind: sie kommen in einen Baustein "Logos". */
const LOGO_POSTS = ['qv-impressionen'];

/**
 * Seiten der alten Website → Seite der neuen. Gilt fuer den Pfad ohne
 * Abfrageteil. Was hier fehlt und kein Beitrag ist, wird kein Link (der
 * Text bleibt stehen) und landet im Bericht.
 */
const PAGE_MAP = {
  '/verband-organisiert/verbandsanlaesse/': '/events',
  '/veranstaltungen/anlaesse-ika-verband/': '/events',
  '/about/vorstand/': '/vorstand',
  '/verband-organisiert/bildergalerien/bildergalerie_single/': '/galerie',
  '/verband-organisiert/bildergalerien/': '/galerie',
  '/im-beruf/stellen/': '/stellen',
};

/** Hosts der alten Website, auch unter frueheren Namen. */
const OWN_HOST = /^https?:\/\/(www\.)?(verband-technologie\.ch|verband-ika\.ch|ika-verband\.ch|verbandi\.cyon\.link)/i;

// ── WordPress abfragen ──────────────────────────────────────

/** Holt JSON; vor der Antwort stehen manchmal <style>-Bloecke eines Plugins. */
async function wpFetchAll(resource) {
  const out = [];
  for (let page = 1; ; page++) {
    const res = await fetch(`${WP}/wp-json/wp/v2/${resource}${resource.includes('?') ? '&' : '?'}per_page=100&page=${page}`);
    if (!res.ok) break;
    const text = await res.text();
    const start = text.indexOf('[{"');
    const batch = start < 0 ? [] : JSON.parse(text.slice(start));
    out.push(...batch);
    const pages = Number(res.headers.get('x-wp-totalpages') ?? 1);
    if (page >= pages || batch.length === 0) break;
  }
  return out;
}

// ── Text ────────────────────────────────────────────────────

const ENTITIES = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ',
  auml: 'ä', ouml: 'ö', uuml: 'ü', Auml: 'Ä', Ouml: 'Ö', Uuml: 'Ü',
  szlig: 'ß', eacute: 'é', egrave: 'è', agrave: 'à', ndash: '–', mdash: '—',
  hellip: '…', laquo: '«', raquo: '»', bdquo: '„', ldquo: '“', rdquo: '”',
  sbquo: '‚', lsquo: '‘', rsquo: '’', bull: '•', deg: '°', euro: '€',
  shy: '', zwj: '', middot: '·',
};

function decodeEntities(s) {
  return s
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&([a-z]+);/gi, (m, name) => (name in ENTITIES ? ENTITIES[name] : m));
}

/** Leerraum ordnen: Zeilenumbrueche bleiben (aus <br>), sonst ein Leerzeichen. */
function tidy(s) {
  return s
    .replace(/[ \t\r\f\v ]+/g, ' ')
    .split('\n')
    .map((line) => line.trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** Reiner Text ohne jede Auszeichnung. */
function plainText(html) {
  // Umbrueche im Quelltext sind Formatierung, keine Zeilenumbrueche – nur
  // <br> ist einer.
  return tidy(
    decodeEntities(
      html
        .replace(/\s*\n\s*/g, ' ')
        .replace(/<br\s*\/?>/gi, '\n')
        .replace(/<[^>]+>/g, ' '),
    ),
  );
}

/** Adresse fuer die Link-Schreibweise: ohne Leerzeichen und runde Klammern. */
function safeHref(href) {
  return href.replace(/ /g, '%20').replace(/\(/g, '%28').replace(/\)/g, '%29');
}

/**
 * Text mit Links: <a href="…">Wort</a> wird zu [Wort](Adresse), sofern die
 * Adresse umgeschrieben werden kann. Sonst bleibt nur das Wort.
 */
function textWithLinks(html, ctx) {
  const withLinks = html.replace(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi, (_, rawHref, inner) => {
    // In WordPress wurde vereinzelt ein Link in Markdown eingefuegt: Text
    // und Adresse lauten dann "X](X)" bzw. "X%5d(X)". Nur das X behalten.
    const label = plainText(inner).replace(/\n/g, ' ').replace(/\]\(.*$/, '');
    if (!label) return '';
    const cleanHref = decodeEntities(rawHref).replace(/(%5d|\])\(.*$/i, '');
    const href = ctx.mapLink(cleanHref, label);
    if (!href) return label;
    const safeLabel = label.replace(/\[/g, '(').replace(/\]/g, ')');
    // Platzhalter, damit die Klammern das Entfernen der Tags ueberstehen.
    return `\u0001${safeLabel}\u0002${safeHref(href)}\u0003`;
  });
  return plainText(withLinks)
    .replace(/\u0001/g, '[')
    .replace(/\u0002/g, '](')
    .replace(/\u0003/g, ')');
}

// ── Bausteine ───────────────────────────────────────────────

/**
 * Zerlegt den Beitrag in Bausteine, in der Reihenfolge des HTML.
 *
 * Bilder sammeln sich, bis wieder Text kommt; dann werden sie paarweise
 * abgelegt. So bleibt der Wechsel aus Text und Bildern erhalten, ohne dass
 * ein Bild verloren geht.
 */
function buildBlocks(html, ctx) {
  const blocks = [];
  let pending = [];

  const flushImages = () => {
    for (let i = 0; i < pending.length; i += 2) {
      const pair = pending.slice(i, i + 2);
      blocks.push({ kind: pair.length === 2 ? 'gallery' : 'image', text: '', images: pair });
    }
    pending = [];
  };
  const addImage = (tag) => {
    const src = /\bsrc=["']([^"']+)["']/i.exec(tag)?.[1];
    if (!src) return;
    const url = normalizeImageUrl(src);
    if (pending.some((img) => img.url === url)) return;
    pending.push({ url, alt: decodeEntities(/\balt=["']([^"']*)["']/i.exec(tag)?.[1] ?? '') });
  };
  const addText = (kind, text) => {
    if (!text) return;
    flushImages();
    blocks.push({ kind, text, images: [] });
  };

  const TOKEN =
    /<img\b[^>]*>|<(h[1-6])\b[^>]*>([\s\S]*?)<\/\1>|<(ul|ol)\b[^>]*>([\s\S]*?)<\/\3>|<p\b[^>]*>([\s\S]*?)<\/p>/gi;

  for (const m of html.matchAll(TOKEN)) {
    const [whole, heading, headingInner, list, listInner, para] = m;
    if (whole.toLowerCase().startsWith('<img')) {
      addImage(whole);
    } else if (heading) {
      addText('heading', plainText(headingInner).replace(/\n/g, ' '));
      // Im alten Editor stecken Bilder manchmal in einem Zwischentitel.
      for (const img of headingInner.match(/<img\b[^>]*>/gi) ?? []) addImage(img);
    } else if (list) {
      const items = [...listInner.matchAll(/<li\b[^>]*>([\s\S]*?)<\/li>/gi)]
        .map((li) => textWithLinks(li[1], ctx).replace(/\n/g, ' '))
        .filter(Boolean);
      addText('text', items.map((item) => `• ${item}`).join('\n'));
      for (const img of listInner.match(/<img\b[^>]*>/gi) ?? []) addImage(img);
    } else if (para !== undefined) {
      // Ein Absatz kann Bilder enthalten (alter Editor): Text und Bilder in
      // ihrer Reihenfolge uebernehmen.
      for (const piece of para.split(/(<img\b[^>]*>)/i)) {
        if (/^<img\b/i.test(piece)) addImage(piece);
        else addText('text', textWithLinks(piece, ctx));
      }
    }
  }
  flushImages();
  return blocks;
}

// ── Bilder und Dateien ──────────────────────────────────────

/** CDN-Adresse und Groessenzusatz entfernen: die Originaldatei. */
function normalizeImageUrl(src) {
  let url = decodeEntities(src);
  const cdn = /^https?:\/\/i[0-9]\.wp\.com\/(.+)$/.exec(url);
  if (cdn) url = 'https://' + cdn[1];
  url = url.split('?')[0].replace(/^http:/, 'https:');
  return url.replace(/-\d+x\d+(\.[a-z0-9]+)$/i, '$1');
}

/** 2024/11/bild.jpg aus …/wp-content/uploads/2024/11/bild.jpg */
function uploadPath(url) {
  return /\/wp-content\/uploads\/(.+)$/.exec(url)?.[1] ?? null;
}

async function exists(path) {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

/** Holt eine Datei; prueft den Typ, weil fehlende Dateien als HTML mit 200 kommen. */
async function fetchFile(urls, accept) {
  for (const url of urls) {
    try {
      const res = await fetch(url, { redirect: 'follow' });
      if (!res.ok) continue;
      if (!accept.test(res.headers.get('content-type') ?? '')) continue;
      return Buffer.from(await res.arrayBuffer());
    } catch {
      // naechste Adresse
    }
  }
  return null;
}

/** Alle Schreibweisen einer Datei der alten Seite, unter den frueheren Namen. */
function candidateUrls(path) {
  return [
    `${WP}/wp-content/uploads/${path}`,
    `https://verband-ika.ch/wp-content/uploads/${path}`,
  ];
}

const mediaRows = new Map(); // path -> { path, alt, mime, width, height, bytes, legacy }
const report = { missingImages: [], newImages: [], pdfs: [], missingPdfs: [], unmapped: [], deadLinks: [] };

/**
 * Bild fuer die Datenbank bereitstellen: vorhandenes .webp verwenden, sonst
 * laden, verkleinern und ablegen. Liefert den Pfad fuer media.path.
 */
async function provideImage(url, alt) {
  const original = uploadPath(url);
  if (!original) {
    report.missingImages.push(url);
    return null;
  }
  const isGif = /\.gif$/i.test(original);
  const target = isGif ? original : original.replace(/\.(jpe?g|png|webp)$/i, '.webp');
  const file = join(MEDIA_DIR, target);

  if (!(await exists(file))) {
    if (PROBE) {
      report.newImages.push(target);
    } else {
      const data = await fetchFile(candidateUrls(original), /^image\//i);
      if (!data) {
        report.missingImages.push(url);
        return null;
      }
      await mkdir(dirname(file), { recursive: true });
      if (isGif) {
        await writeFile(file, data);
      } else {
        await sharp(data).rotate().resize({ width: MAX_WIDTH, withoutEnlargement: true }).webp({ quality: QUALITY }).toFile(file);
        // Das Original aufbewahren, ausserhalb des Build-Ordners.
        const keep = join(ORIGINALS, original);
        await mkdir(dirname(keep), { recursive: true });
        await writeFile(keep, data);
      }
      report.newImages.push(target);
    }
  }

  if (!mediaRows.has(target)) {
    let width = null;
    let height = null;
    let bytes = null;
    if (await exists(file)) {
      const meta = await sharp(file).metadata();
      width = meta.width ?? null;
      height = meta.height ?? null;
      bytes = meta.size ?? null;
    }
    mediaRows.set(target, {
      path: target,
      alt,
      mime: isGif ? 'image/gif' : 'image/webp',
      width,
      height,
      bytes,
      legacy: url,
    });
  } else if (alt && !mediaRows.get(target).alt) {
    mediaRows.get(target).alt = alt;
  }
  return target;
}

/** Dateiname ohne Umlaute und Leerzeichen – sicher fuer FTP und Apache. */
function safeFileName(name) {
  return decodeURIComponent(name)
    .replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue')
    .replace(/Ä/g, 'Ae').replace(/Ö/g, 'Oe').replace(/Ü/g, 'Ue').replace(/ß/g, 'ss')
    .replace(/[^A-Za-z0-9._-]+/g, '-');
}

/** PDF der alten Seite nach public/medien/ holen. Liefert /medien/… oder null. */
const pdfCache = new Map();
async function providePdf(url) {
  const original = uploadPath(url);
  if (!original) return null;
  if (pdfCache.has(original)) return pdfCache.get(original);

  const dir = original.split('/').slice(0, -1).join('/');
  const target = `${dir}/${safeFileName(original.split('/').pop())}`;
  const file = join(MEDIA_DIR, target);
  let result = `/medien/${target}`;

  if (!(await exists(file)) && !PROBE) {
    const data = await fetchFile(candidateUrls(original), /^application\/(pdf|octet-stream)/i);
    if (data) {
      await mkdir(dirname(file), { recursive: true });
      await writeFile(file, data);
    } else {
      report.missingPdfs.push(url);
      result = null;
    }
  }
  if (result) report.pdfs.push(`${url} → ${result}`);
  pdfCache.set(original, result);
  return result;
}

// ── Links ───────────────────────────────────────────────────

/**
 * Schreibt einen Link der alten Seite auf die neue um. Liefert die neue
 * Adresse, oder null wenn kein Link entstehen soll.
 */
function makeLinkMapper(postSlugs, pending) {
  return (href, label) => {
    href = href.trim();
    if (/^mailto:/i.test(href)) return href;

    // Bild statt Seite: das Bild liegt ohnehin im Beitrag.
    if (/\/wp-content\/uploads\/.+\.(jpe?g|png|gif|webp)$/i.test(href)) {
      return null;
    }
    if (/\.pdf(\?|$)/i.test(href) && OWN_HOST.test(href)) {
      // PDFs der alten Seite: Platzhalter, wird nach dem Laden ersetzt.
      const key = `\u0004pdf${pending.length}\u0004`;
      pending.push({ key, href });
      return key;
    }
    if (OWN_HOST.test(href) || href.startsWith('/')) {
      const path = href.replace(OWN_HOST, '').split(/[?#]/)[0] || '/';
      const normalized = path.endsWith('/') ? path : `${path}/`;
      if (PAGE_MAP[normalized]) return PAGE_MAP[normalized];
      const slug = normalized.replace(/^\/|\/$/g, '');
      if (postSlugs.has(slug)) return `/beitraege/${postSlugs.get(slug)}`;
      report.unmapped.push(`${label} → ${href}`);
      return null;
    }
    if (/^https?:\/\//i.test(href)) return href;
    report.unmapped.push(`${label} → ${href}`);
    return null;
  };
}

// ── SQL ─────────────────────────────────────────────────────

function quote(s) {
  return "'" + String(s)
    .replace(/\\/g, '\\\\')
    .replace(/'/g, "\\'")
    .replace(/\n/g, '\\n')
    .replace(/\r/g, '')
    .replace(/\x00/g, '') + "'";
}
const sql = (v) => (v === null || v === undefined || v === '' ? 'NULL' : typeof v === 'number' ? String(v) : quote(v));
const str = (v) => quote(v ?? '');
const mediaId = (path) => (path ? `(SELECT id FROM media WHERE path = ${sql(path)})` : 'NULL');
const categoryId = (slug) => (slug ? `(SELECT id FROM categories WHERE slug = ${sql(slug)})` : 'NULL');

function slugify(s) {
  return decodeEntities(s)
    .toLowerCase()
    .replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 190);
}

// ── Hauptlauf ───────────────────────────────────────────────

async function main() {
  console.log('Kategorien, Medien-Metadaten und Beitraege holen …');
  const categories = await wpFetchAll('categories');
  const catById = new Map(categories.map((c) => [c.id, { slug: c.slug, name: decodeEntities(c.name) }]));
  const wpMedia = await wpFetchAll('media?_fields=id,source_url,alt_text');
  const wpPosts = (await wpFetchAll('posts')).filter((p) => p.status === 'publish');
  console.log(`  ${categories.length} Kategorien, ${wpMedia.length} Medien, ${wpPosts.length} Beitraege`);

  // Alte Adresse (WordPress-Slug) → neuer Slug. Bei Slugs mit Unterstrich
  // hat schon die erste Migration den Titel genommen; das bleibt so, damit
  // bestehende Adressen gleich bleiben.
  const slugFor = (p) => (/^[a-z0-9-]+$/.test(p.slug) ? p.slug : slugify(p.title.rendered));
  const postSlugs = new Map(wpPosts.map((p) => [p.slug, slugFor(p)]));

  const posts = [];
  for (const p of wpPosts) {
    const slug = slugFor(p);
    if (KEEP_SLUGS.includes(slug)) continue;

    const title = TITLE_FIXES[slug] ?? decodeEntities(p.title.rendered).trim();
    const pendingPdfs = [];
    const ctx = { mapLink: makeLinkMapper(postSlugs, pendingPdfs) };
    const blocks = buildBlocks(p.content.rendered, ctx);

    // PDFs laden und Platzhalter durch die neue Adresse ersetzen; ging das
    // Laden nicht, bleibt nur das Wort stehen.
    for (const { key, href } of pendingPdfs) {
      const local = await providePdf(href);
      for (const block of blocks) {
        block.text = local
          ? block.text.replace(key, local)
          : block.text.replace(new RegExp(`\\[([^\\]]*)\\]\\(${key}\\)`), '$1');
      }
    }

    for (const block of blocks) {
      const paths = [];
      for (const img of block.images) {
        const path = await provideImage(img.url, img.alt);
        if (path) paths.push(path);
      }
      block.paths = paths;
    }
    // Bausteine, deren Bilder alle fehlen, fallen weg.
    const kept = blocks.filter((b) => b.text || b.paths.length);
    for (const block of kept) block.text = fixText(block.text);
    if (LOGO_POSTS.includes(slug)) {
      const first = kept.find((b) => b.paths.length && (b.kind === 'image' || b.kind === 'gallery'));
      if (first) first.kind = 'logos';
    }

    let coverPath = null;
    if (p.featured_media) {
      const fm = wpMedia.find((m) => m.id === p.featured_media);
      if (fm) coverPath = await provideImage(normalizeImageUrl(fm.source_url), decodeEntities(fm.alt_text || ''));
    }
    coverPath ??= kept.flatMap((b) => b.paths)[0] ?? null;

    const plain = kept.map((b) => b.text).join(' ');
    posts.push({
      legacyId: p.id,
      slug,
      title,
      excerpt: fixText(plainText(p.excerpt?.rendered ?? '').replace(/\s*\[\s*…\s*\]\s*$/, ' …').slice(0, 600)),
      date: p.date.slice(0, 10),
      readMinutes: Math.max(1, Math.round(plain.split(/\s+/).filter(Boolean).length / 200)),
      coverPath,
      category: catById.get(p.categories?.[0])?.slug ?? null,
      extraCategories: (p.categories ?? []).slice(1).map((id) => catById.get(id)?.slug).filter(Boolean),
      blocks: kept,
    });
    process.stdout.write('.');
  }
  console.log(`\n  ${posts.length} Beitraege aufbereitet`);
  // Zum Vergleichen mit dem bisherigen Stand: DUMP=datei.json
  if (process.env.DUMP) {
    await writeFile(process.env.DUMP, JSON.stringify(posts.map((p) => ({ slug: p.slug, imgs: p.blocks.flatMap((b) => b.paths) }))));
  }

  // Externe Links pruefen – nur fuer den Bericht, nichts wird entfernt.
  const external = new Set();
  for (const p of posts) {
    for (const b of p.blocks) {
      for (const m of b.text.matchAll(/\]\((https?:\/\/[^)]+)\)/g)) external.add(m[1]);
    }
  }
  await Promise.all(
    [...external].map(async (url) => {
      try {
        const res = await fetch(url, { method: 'GET', redirect: 'follow', signal: AbortSignal.timeout(10000) });
        if (res.status >= 400) report.deadLinks.push(`${res.status}  ${url}`);
      } catch {
        report.deadLinks.push(`nicht erreichbar  ${url}`);
      }
    }),
  );

  // ── SQL ───────────────────────────────────────────────────
  const keepList = KEEP_SLUGS.map(sql).join(', ');
  const out = [];
  out.push('-- Neu-Migration der Beitraege aus WordPress, erzeugt von tools/remigrate-posts.mjs');
  out.push(`-- am ${new Date().toISOString()}`);
  out.push('--');
  out.push('-- Loescht alle Beitraege mit legacy_wp_id (aus WordPress uebernommen) und legt');
  out.push('-- sie neu an: mit Links im Text und allen Bildern. Beitraege, die im CMS');
  out.push(`-- entstanden sind, bleiben; ebenso: ${KEEP_SLUGS.join(', ')}.`);
  out.push('-- Alles in einer Transaktion: bricht der Import ab, aendert sich nichts.');
  out.push('');
  out.push('SET NAMES utf8mb4;');
  out.push('START TRANSACTION;');
  out.push('');
  out.push('-- Kategorien (bestehende bleiben, fehlende kommen dazu)');
  let sort = 10;
  for (const c of catById.values()) {
    out.push(`INSERT INTO categories (slug, name, sort) VALUES (${str(c.slug)}, ${str(c.name)}, ${sort}) ON DUPLICATE KEY UPDATE name = name;`);
    sort += 10;
  }
  out.push('');
  out.push('-- Medien (bestehende Zeilen bleiben unveraendert)');
  for (const m of mediaRows.values()) {
    out.push(
      `INSERT INTO media (path, alt, mime, width, height, bytes, legacy_url) VALUES (${str(m.path)}, ${str(m.alt)}, ` +
        `${str(m.mime)}, ${sql(m.width)}, ${sql(m.height)}, ${sql(m.bytes)}, ${sql(m.legacy.slice(0, 255))}) ` +
        `ON DUPLICATE KEY UPDATE width = COALESCE(width, VALUES(width)), height = COALESCE(height, VALUES(height));`,
    );
  }
  out.push('');
  out.push('-- Alte Uebernahme entfernen (Abschnitte, Bilder und Kategorien gehen mit)');
  out.push(`DELETE FROM posts WHERE legacy_wp_id IS NOT NULL AND slug NOT IN (${keepList});`);
  out.push('');

  for (const p of posts) {
    out.push(`-- ${p.date}  ${p.title}`);
    out.push(
      `INSERT INTO posts (slug, title, excerpt, published_at, read_minutes, cover_id, category_id, status, legacy_wp_id) VALUES (` +
        `${str(p.slug)}, ${str(p.title)}, ${str(p.excerpt)}, ${sql(p.date)}, ${p.readMinutes}, ${mediaId(p.coverPath)}, ` +
        `${categoryId(p.category)}, 'published', ${p.legacyId});`,
    );
    out.push('SET @post = LAST_INSERT_ID();');
    for (const slug of p.extraCategories) {
      out.push(`INSERT IGNORE INTO post_categories (post_id, category_id) VALUES (@post, ${categoryId(slug)});`);
    }
    p.blocks.forEach((b, i) => {
      out.push(`INSERT INTO post_sections (post_id, position, kind, text) VALUES (@post, ${i}, ${str(b.kind)}, ${str(b.text)});`);
      if (b.paths.length) {
        out.push('SET @section = LAST_INSERT_ID();');
        b.paths.forEach((path, j) => {
          out.push(`INSERT IGNORE INTO post_section_images (section_id, media_id, position) VALUES (@section, ${mediaId(path)}, ${j});`);
        });
      }
    });
    out.push('');
  }
  out.push('COMMIT;');

  // ── Bericht ───────────────────────────────────────────────
  const links = posts.flatMap((p) => p.blocks.flatMap((b) => [...b.text.matchAll(/\]\(([^)]+)\)/g)].map((m) => m[1])));
  const images = posts.reduce((n, p) => n + p.blocks.reduce((k, b) => k + b.paths.length, 0), 0);
  const md = [
    '# Neu-Migration der Beiträge',
    '',
    `Erzeugt am ${new Date().toLocaleString('de-CH')}${PROBE ? ' (Probelauf, nichts geladen)' : ''}`,
    '',
    '## Übernommen',
    '',
    `- ${posts.length} Beiträge (nicht neu angelegt: ${KEEP_SLUGS.join(', ')})`,
    `- ${posts.reduce((n, p) => n + p.blocks.length, 0)} Bausteine`,
    `- ${images} Bilder in Bausteinen, davon ${report.newImages.length} neu geladen`,
    `- ${links.length} Links im Text (${links.filter((l) => l.startsWith('/medien/')).length} PDFs lokal, ` +
      `${links.filter((l) => l.startsWith('/') && !l.startsWith('/medien/')).length} auf eigene Seiten, ` +
      `${links.filter((l) => l.startsWith('mailto:')).length} E-Mail, ` +
      `${links.filter((l) => /^https?:/.test(l)).length} extern)`,
    '',
  ];
  const section = (title, intro, list) => {
    if (!list.length) return;
    md.push(`## ${title}`, '', intro, '', ...list.map((x) => `- ${x}`), '');
  };
  section('Neu geladene Bilder', 'Liegen jetzt in public/medien/ und kommen mit dem nächsten Deploy auf den Server.', report.newImages);
  section('PDFs', 'Von der alten Seite nach public/medien/ geholt; der Link zeigt auf die neue Adresse.', report.pdfs);
  section('Bilder, die nicht geladen werden konnten', 'Fehlen im Beitrag.', report.missingImages);
  section('PDFs, die nicht geladen werden konnten', 'Im Text steht nur noch das Wort, ohne Link.', report.missingPdfs);
  section('Links ohne neues Ziel', 'Zeigten auf Seiten der alten Website, die es nicht mehr gibt (z. B. den Mitgliederbereich). Im Text steht nur noch das Wort.', report.unmapped);
  section('Externe Links, die nicht mehr antworten', 'Stehen trotzdem im Text – bitte im CMS prüfen und bei Bedarf entfernen.', report.deadLinks.sort());

  if (!PROBE) {
    await mkdir(OUT_DIR, { recursive: true });
    await writeFile(join(OUT_DIR, 'remigration.sql'), out.join('\n'), 'utf8');
    await writeFile(join(OUT_DIR, 'remigration.md'), md.join('\n'), 'utf8');
  }
  console.log(md.slice(0, 14).join('\n'));
  if (!PROBE) console.log('\nSQL:     db/out/remigration.sql\nBericht: db/out/remigration.md');
}

main().catch((err) => {
  console.error('\nAbgebrochen:', err);
  process.exitCode = 1;
});
