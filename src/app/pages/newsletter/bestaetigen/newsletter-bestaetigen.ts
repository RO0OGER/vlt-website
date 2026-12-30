import { Component, inject, signal } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';

import { NewsletterApi, newsletterErrorText } from '../../../shared/newsletter-api';

/** Form des Codes aus der Mail: 64 Hex-Zeichen, wie die API ihn erzeugt. */
const CODE_RE = /^[0-9a-f]{64}$/;

/**
 * Bestaetigung der Newsletter-Anmeldung: /newsletter/bestaetigen?code=…
 *
 * Die Seite schickt den Code erst ab, wenn jemand auf den Knopf klickt.
 * Manche Mailprogramme und Virenscanner oeffnen Links in Mails vorab, um
 * sie zu pruefen. Wuerde schon das Oeffnen bestaetigen, waere jede so
 * gepruefte Adresse angemeldet – auch eine, die jemand Fremdes eingetragen
 * hat. Ein Klick verlangt einen Menschen.
 */
@Component({
  selector: 'app-newsletter-bestaetigen',
  standalone: true,
  imports: [RouterLink],
  templateUrl: './newsletter-bestaetigen.html',
  styleUrl: '../newsletter.css',
})
export class NewsletterBestaetigen {
  private readonly api = inject(NewsletterApi);

  /** Der Code aus dem Link, klein geschrieben. Leer, wenn er fehlt oder nicht passt. */
  readonly code: string;

  readonly loading = signal(false);
  readonly done = signal(false);
  readonly error = signal('');

  constructor() {
    const raw = inject(ActivatedRoute).snapshot.queryParamMap.get('code') ?? '';
    const code = raw.trim().toLowerCase();
    this.code = CODE_RE.test(code) ? code : '';
  }

  confirm(): void {
    if (this.loading() || this.done() || this.code === '') return;

    this.error.set('');
    this.loading.set(true);

    this.api.confirm(this.code).subscribe({
      next: () => {
        this.loading.set(false);
        this.done.set(true);
      },
      error: (err) => {
        this.loading.set(false);
        this.error.set(
          newsletterErrorText(
            err,
            'Die Bestätigung hat nicht geklappt. Bitte versuche es später nochmals.',
          ),
        );
      },
    });
  }
}
