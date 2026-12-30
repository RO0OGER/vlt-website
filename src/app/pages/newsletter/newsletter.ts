import { Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';

import { NewsletterApi, newsletterErrorText } from '../../shared/newsletter-api';

/**
 * Grobpruefung einer E-Mail-Adresse: etwas, ein @, etwas, ein Punkt, etwas.
 * Genauer geht es im Browser nicht sinnvoll – ob die Adresse wirklich
 * existiert, weiss erst der Server beim Versand. Der Check faengt aber
 * Tippfehler ab, bevor jemand vergeblich auf Post wartet.
 *
 * Dieselbe Pruefung steht als FORM_EMAIL_RE in api/formulare.php.
 */
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

@Component({
  selector: 'app-newsletter',
  standalone: true,
  imports: [FormsModule],
  templateUrl: './newsletter.html',
  styleUrl: './newsletter.css',
})
export class Newsletter {
  private readonly api = inject(NewsletterApi);

  email = '';
  vorname = '';
  nachname = '';
  /**
   * Das unsichtbare Feld. Menschen sehen es nicht und lassen es leer;
   * Programme fuellen jedes Feld aus, das sie finden.
   */
  bemerkung = '';

  /** Laeuft eine Anmeldung? Sperrt das Formular gegen Doppelklicks. */
  readonly loading = signal(false);
  /** Anmeldung ist angekommen – dann zeigt die Seite den Hinweis auf die Mail. */
  readonly done = signal(false);
  readonly error = signal('');
  /** Erst nach dem ersten Absenden meckern, nicht schon beim Tippen. */
  readonly submitted = signal(false);

  get emailOk(): boolean {
    return EMAIL_RE.test(this.email.trim());
  }

  get valid(): boolean {
    return this.emailOk && !!this.vorname.trim() && !!this.nachname.trim();
  }

  submit(): void {
    if (this.loading() || this.done()) return;
    this.submitted.set(true);

    if (!this.valid) {
      this.error.set('Bitte fülle alle Pflichtfelder korrekt aus.');
      return;
    }

    this.error.set('');
    this.loading.set(true);

    this.api
      .signup({
        email: this.email.trim(),
        vorname: this.vorname.trim(),
        nachname: this.nachname.trim(),
        bemerkung: this.bemerkung,
      })
      .subscribe({
        next: () => {
          this.loading.set(false);
          this.done.set(true);
        },
        error: (err) => {
          this.loading.set(false);
          this.error.set(
            newsletterErrorText(err, 'Die Anmeldung hat nicht geklappt. Bitte versuche es später nochmals.'),
          );
        },
      });
  }

  /** Zurueck zum leeren Formular, um jemand zweiten anzumelden. */
  reset(): void {
    this.email = '';
    this.vorname = '';
    this.nachname = '';
    this.bemerkung = '';
    this.done.set(false);
    this.submitted.set(false);
    this.error.set('');
  }
}
