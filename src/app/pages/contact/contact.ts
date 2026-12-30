import { Component, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';

/**
 * Grobpruefung einer E-Mail-Adresse: etwas, ein @, etwas, ein Punkt, etwas.
 * Faengt Tippfehler ab – sonst schreibt jemand eine Anfrage und die Antwort
 * kommt nie an.
 */
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

@Component({
  selector: 'app-contact',
  standalone: true,
  imports: [FormsModule],
  templateUrl: './contact.html',
  styleUrl: './contact.css',
})
export class Contact {
  name = '';
  email = '';
  /* Freiwillig, hilft dem Verband aber beim Sortieren der Anfragen. */
  betreff = '';
  nachricht = '';

  readonly loading = signal(false);
  readonly done = signal(false);
  readonly error = signal('');
  /** Erst nach dem ersten Absenden meckern, nicht schon beim Tippen. */
  readonly submitted = signal(false);

  get emailOk(): boolean {
    return EMAIL_RE.test(this.email.trim());
  }

  get valid(): boolean {
    // Die Nachricht ist Pflicht: ohne sie ist das Formular sinnlos.
    return !!(this.name.trim() && this.emailOk && this.nachricht.trim());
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

    /*
     * Wie bei den anderen Formularen: die API hat dafuer noch keinen
     * Endpunkt (siehe api/index.php). Die Seite bestaetigt den Versand
     * vorerst nur im Browser, verschickt wird noch nichts.
     */
    this.loading.set(false);
    this.done.set(true);
  }

  /** Zurueck zum leeren Formular fuer eine zweite Anfrage. */
  reset(): void {
    this.name = '';
    this.email = '';
    this.betreff = '';
    this.nachricht = '';
    this.done.set(false);
    this.submitted.set(false);
    this.error.set('');
  }
}
