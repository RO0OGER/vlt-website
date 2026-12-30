import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';

/**
 * Newsletter-Anmeldung unter /api/newsletter.
 *
 * Eigener Service statt einer Erweiterung von ContentApi: ContentApi liest
 * nur und darf zwischengespeichert werden, hier wird geschrieben. Ein
 * Token braucht es nicht – die Anmeldung ist oeffentlich, die API schuetzt
 * sich selbst (unsichtbares Feld, Sperre je IP, Bestaetigung per Mail).
 */

const API = '/api/newsletter';

/**
 * Name des unsichtbaren Felds, das nur Programme ausfuellen. Muss
 * HONEYPOT_FIELD in api/formulare.php entsprechen.
 */
export const HONEYPOT_FIELD = 'bemerkung';

export interface NewsletterSignup {
  email: string;
  vorname: string;
  nachname: string;
  /** Das unsichtbare Feld. Bei Menschen leer. */
  [HONEYPOT_FIELD]: string;
}

/**
 * Die Meldung, die die API mitgibt, sonst der Ersatztext. Die API formuliert
 * ihre Meldungen fuer Besucher (Du-Form, ohne Technik), sie kann man so
 * zeigen.
 *
 * Bewusst nicht apiErrorText aus admin-api.ts: die oeffentliche Seite soll
 * nichts aus dem CMS laden.
 */
export function newsletterErrorText(error: unknown, fallback: string): string {
  const message = (error as { error?: { error?: unknown } } | null)?.error?.error;
  return typeof message === 'string' && message !== '' ? message : fallback;
}

@Injectable({ providedIn: 'root' })
export class NewsletterApi {
  private readonly http = inject(HttpClient);

  /**
   * Meldet an. Die Antwort ist immer dieselbe, ob die Adresse neu ist oder
   * schon bekannt – darum gibt es hier nichts auszuwerten.
   */
  signup(payload: NewsletterSignup): Observable<unknown> {
    return this.http.post(API, payload);
  }

  /** Bestaetigt die Anmeldung mit dem Code aus der Mail. */
  confirm(code: string): Observable<unknown> {
    return this.http.post(`${API}/confirm`, { code });
  }
}
