import { Routes } from '@angular/router';
import { authGuard, loginGuard, passwordGuard } from './shared/auth.guard';

/**
 * Statische Routen des Verbands-Auftritts.
 *
 * Alle Seiten werden lazy geladen (loadComponent). Das hält das initiale
 * Bundle klein und ist die Grundlage, um spaeter CMS-Inhalte zu ergaenzen:
 * Sobald ein CMS angebunden wird, kann hier z. B. eine dynamische Route wie
 *   { path: ':slug', loadComponent: () => import('./pages/cms-page/cms-page') }
 * ergaenzt werden, die den Inhalt anhand des Slugs vom CMS laedt. Bis dahin
 * bleiben es feste, ausprogrammierte Seiten.
 */
export const routes: Routes = [
  {
    path: '',
    pathMatch: 'full',
    loadComponent: () => import('./pages/home/home').then((m) => m.Home),
    title: 'Home – Verband',
  },
  {
    path: 'ueber-uns',
    loadComponent: () => import('./pages/about/about').then((m) => m.About),
    title: 'Über uns – Verband',
  },
  {
    path: 'beitraege',
    loadComponent: () =>
      import('./pages/beitraege/beitraege').then((m) => m.Beitraege),
    title: 'News – Verband',
  },
  {
    /*
     * Detailseite eines Beitrags, adressiert ueber den Slug statt einer
     * Nummer: /beitraege/rueckblick-pensionierten-treffen. Das ist dieselbe
     * Adresse wie in WordPress, dadurch bleiben alte Links und Google-Treffer
     * mit einer einfachen Weiterleitung gueltig.
     */
    path: 'beitraege/:slug',
    loadComponent: () =>
      import('./pages/beitraege/beitrag-detail/beitrag-detail').then(
        (m) => m.BeitragDetailPage,
      ),
    // Vorlaeufiger Titel. Den echten setzt die Komponente, sobald der
    // Beitrag geladen ist – vorher ist er schlicht noch nicht bekannt.
    title: 'Beitrag – Verband',
  },
  {
    path: 'vorstand',
    loadComponent: () =>
      import('./pages/vorstand/vorstand').then((m) => m.Vorstand),
    title: 'Unser Vorstand – Verband',
  },
  {
    path: 'galerie',
    loadComponent: () =>
      import('./pages/galerie/galerie').then((m) => m.Galerie),
    title: 'Bildergalerien – Verband',
  },
  {
    path: 'kontakt',
    loadComponent: () =>
      import('./pages/contact/contact').then((m) => m.Contact),
    title: 'Kontakt – Verband',
  },
  {
    path: 'verlag-kooperation',
    loadComponent: () =>
      import('./pages/verlag-kooperation/verlag-kooperation').then((m) => m.VerlangKooperation),
    title: 'Kooperation mit Verlagen – Verband',
  },
  {
    path: 'kv-bildungsnetzwerk',
    loadComponent: () =>
      import('./pages/kv-bildungsnetzwerk/kv-bildungsnetzwerk').then((m) => m.KvBildungsnetzwerk),
    title: 'KV-Bildungsnetzwerk – Verband',
  },
  // Die Seite hiess frueher «SAB»; Lesezeichen und Links sollen weiter ankommen.
  { path: 'sab', redirectTo: 'kv-bildungsnetzwerk', pathMatch: 'full' },
  // Die BiVo-Seiten sind weggefallen; die Links zur Grundbildung stehen
  // jetzt beim KV-Bildungsnetzwerk. Alte Lesezeichen kommen dort an.
  { path: 'bivo-2023', redirectTo: 'kv-bildungsnetzwerk', pathMatch: 'full' },
  { path: 'bivo-2022', redirectTo: 'kv-bildungsnetzwerk', pathMatch: 'full' },
  // Die Seite ist weggefallen, der Text steht als Beitrag von 2017 im Archiv.
  {
    path: 'corporate-wording',
    redirectTo: 'beitraege/corporate-wording-findet-einzug-im-ika-lehrerverband',
    pathMatch: 'full',
  },
  {
    path: 'ausbildung',
    loadComponent: () =>
      import('./pages/ausbildung/ausbildung').then((m) => m.Ausbildung),
    title: 'Ausbildung – Verband',
  },
  {
    path: 'stellen',
    loadComponent: () =>
      import('./pages/stellen/stellen').then((m) => m.Stellen),
    title: 'Stellen – Verband',
  },
  {
    path: 'teilnehmerkosten',
    loadComponent: () =>
      import('./pages/teilnehmerkosten/teilnehmerkosten').then((m) => m.Teilnehmerkosten),
    title: 'Teilnehmerkosten – Verband',
  },
  {
    path: 'impressum',
    loadComponent: () =>
      import('./pages/impressum/impressum').then((m) => m.Impressum),
    title: 'Impressum – Verband',
  },
  // ── Admin-Bereich ──────────────────────────────────────────
  {
    path: 'admin',
    children: [
      {
        path: 'login',
        loadComponent: () =>
          import('./pages/admin/login/login').then((m) => m.Login),
        title: 'Admin Login – Verband',
        canActivate: [loginGuard],
      },
      {
        /*
         * Ausserhalb der Admin-Huelle und mit eigenem Waechter: solange das
         * verteilte Startpasswort gilt, weist die API alles unter /api/admin/
         * ab. Eine Seitenleiste, deren Verweise alle hierher zurueckfuehren,
         * waere nur verwirrend.
         */
        path: 'passwort',
        loadComponent: () =>
          import('./pages/admin/passwort/passwort').then((m) => m.Passwort),
        title: 'Passwort – VLT Admin',
        canActivate: [passwordGuard],
      },
      {
        path: '',
        loadComponent: () =>
          import('./pages/admin/shell/admin-shell').then((m) => m.AdminShell),
        canActivate: [authGuard],
        children: [
          { path: '', pathMatch: 'full', redirectTo: 'dashboard' },
          {
            path: 'dashboard',
            loadComponent: () =>
              import('./pages/admin/dashboard/dashboard').then((m) => m.Dashboard),
            title: 'Dashboard – VLT Admin',
          },
          {
            // Titelbild der Startseite – austauschbar, ohne Code anzufassen.
            path: 'startseite',
            loadComponent: () =>
              import('./pages/admin/startseite/startseite-admin').then((m) => m.StartseiteAdmin),
            title: 'Startseite – VLT Admin',
          },
          {
            path: 'beitraege',
            loadComponent: () =>
              import('./pages/admin/beitraege/beitraege-admin').then((m) => m.BeitraegeAdmin),
            title: 'Beiträge – VLT Admin',
          },
          {
            /*
             * "neu" und eine Nummer teilen sich dieselbe Route: der Editor
             * arbeitet in beiden Faellen gleich, nur ohne Nummer legt er
             * beim ersten Speichern an statt zu aendern. Eine eigene Route
             * fuer das Anlegen waere dieselbe Komponente mit demselben
             * Zustand – nur an zwei Stellen gepflegt.
             */
            path: 'beitraege/:id',
            loadComponent: () =>
              import('./pages/admin/beitraege/editor/beitrag-editor').then((m) => m.BeitragEditor),
            title: 'Beitrag bearbeiten – VLT Admin',
          },
          {
            /*
             * Events teilen Liste und Editor mit den Beitraegen: dieselben
             * Bausteine, dieselbe Arbeit. Was anders ist (Datum, Ort, Preise,
             * Anmeldung …), schalten die Komponenten ueber `type`.
             */
            path: 'events',
            loadComponent: () =>
              import('./pages/admin/beitraege/beitraege-admin').then((m) => m.BeitraegeAdmin),
            data: { type: 'event' },
            title: 'Events – VLT Admin',
          },
          {
            path: 'events/:id',
            loadComponent: () =>
              import('./pages/admin/beitraege/editor/beitrag-editor').then((m) => m.BeitragEditor),
            data: { type: 'event' },
            title: 'Event bearbeiten – VLT Admin',
          },
          {
            path: 'galerie',
            loadComponent: () =>
              import('./pages/admin/galerie/galerie-admin').then((m) => m.GalerieAdmin),
            title: 'Bildergalerien – VLT Admin',
          },
          {
            // "neu" und eine Nummer teilen sich die Route, wie beim Beitrag.
            path: 'galerie/:id',
            loadComponent: () =>
              import('./pages/admin/galerie/editor/album-editor').then((m) => m.AlbumEditor),
            title: 'Album bearbeiten – VLT Admin',
          },
          {
            path: 'kategorien',
            loadComponent: () =>
              import('./pages/admin/kategorien/kategorien').then((m) => m.Kategorien),
            title: 'Kategorien – VLT Admin',
          },
          {
            // Anmeldungen aus /newsletter, zum Uebertragen in Swiss Newsletter.
            path: 'newsletter',
            loadComponent: () =>
              import('./pages/admin/newsletter/newsletter-admin').then((m) => m.NewsletterAdmin),
            title: 'Newsletter-Anmeldungen – VLT Admin',
          },
          {
            path: 'benutzer',
            loadComponent: () =>
              import('./pages/admin/benutzer/benutzer').then((m) => m.Benutzer),
            title: 'Zugänge – VLT Admin',
          },
        ],
      },
    ],
  },
  {
    path: 'newsletter',
    loadComponent: () =>
      import('./pages/newsletter/newsletter').then((m) => m.Newsletter),
    title: 'Newsletter-Anmeldung – Verband',
  },
  {
    // Ziel des Links in der Bestaetigungsmail (api/newsletter.php).
    path: 'newsletter/bestaetigen',
    loadComponent: () =>
      import('./pages/newsletter/bestaetigen/newsletter-bestaetigen').then(
        (m) => m.NewsletterBestaetigen,
      ),
    title: 'Newsletter bestätigen – Verband',
  },
  {
    /*
     * Mutation: Austritt oder Wechsel der Mitgliedschaft. Die Seite hiess
     * frueher Austrittserklaerung; die Komponente behaelt ihren Namen, die
     * alte Adresse leitet weiter.
     */
    path: 'mutation',
    loadComponent: () =>
      import('./pages/austrittserklaerung/austrittserklaerung').then(
        (m) => m.Austrittserklaerung,
      ),
    title: 'Mutation – Verband',
  },
  {
    path: 'austrittserklaerung',
    redirectTo: 'mutation',
  },
  {
    path: 'beitrittserklaerung',
    loadComponent: () =>
      import('./pages/beitrittserklaerung/beitrittserklaerung').then(
        (m) => m.Beitrittserklaerung,
      ),
    title: 'Beitrittserklärung – Verband',
  },
  {
    path: 'events',
    loadComponent: () => import('./pages/events/events').then((m) => m.Events),
    title: 'Verbandsanlässe – Verband',
  },
  {
    /*
     * Ein Verbandsanlass. Im CMS ist er ein Beitrag mit Zusatzangaben, auf
     * der Seite hat er eine eigene Detailseite: Datum, Preise und Anmeldung
     * stehen dort neben dem Inhalt, nicht darin.
     */
    path: 'events/:slug',
    loadComponent: () =>
      import('./pages/events/event-detail/event-detail').then((m) => m.EventDetail),
    title: 'Verbandsanlass – Verband',
  },
  {
    // Die alte Adresse der eingebetteten guidle-Liste. Lesezeichen und
    // Links von aussen sollen weiter ankommen.
    path: 'verbandsanlaesse',
    redirectTo: 'events',
  },
  {
    path: '**',
    loadComponent: () =>
      import('./pages/not-found/not-found').then((m) => m.NotFound),
    title: 'Seite nicht gefunden – Verband',
  },
];
