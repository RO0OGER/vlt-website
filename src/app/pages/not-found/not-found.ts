import { Component, inject, signal } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';

import { ContentApi } from '../../shared/content-api';

/** Gueltiger Beitragsname: wie validSlug() in api/index.php. */
const SLUG = /^[a-z0-9-]{1,200}$/;

/**
 * Seite nicht gefunden – mit einem Rettungsversuch fuer alte Adressen.
 *
 * WordPress fuehrte Beitraege direkt unter /<name>/, hier stehen sie unter
 * /beitraege/<name>. Ohne Umweg liefe jeder alte Link ins Leere: Lesezeichen,
 * Suchmaschinen und vor allem die Links in bereits verschickten Newslettern.
 * Besteht die Adresse aus genau einem Teil und gibt es einen Beitrag mit
 * diesem Namen, geht es dorthin weiter; sonst bleibt die Meldung stehen.
 */
@Component({
  selector: 'app-not-found',
  imports: [RouterLink],
  templateUrl: './not-found.html',
})
export class NotFound {
  private readonly api = inject(ContentApi);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);

  /** Laeuft die Suche nach einem passenden Beitrag noch? */
  readonly checking = signal(false);

  constructor() {
    // Die Teile, die die Auffangroute geschluckt hat. Nur ein einziger Teil
    // kann eine alte Beitragsadresse sein; /about/vorstand etwa nicht.
    const segments = this.route.snapshot.url;
    const slug = segments.length === 1 ? segments[0].path : '';
    if (!SLUG.test(slug)) return;

    this.checking.set(true);
    this.api.post(slug).subscribe({
      next: () => {
        void this.router.navigate(['/beitraege', slug], { replaceUrl: true });
      },
      error: () => this.checking.set(false),
    });
  }
}
