import { Component, ElementRef, computed, effect, inject, signal, viewChild } from '@angular/core';

import {
  AdminApi,
  AdminNewsletterSignup,
  NewsletterStatus,
  apiErrorText,
} from '../../../shared/admin-api';
import { formatDateLong, todayIso } from '../../../shared/dates';
import { newsletterCsv, newsletterCsvName } from './newsletter-csv';

/**
 * Ansicht der Liste. "Neu" sind die bestaetigten, noch nicht uebertragenen
 * Anmeldungen – das, was als Naechstes zu Swiss Newsletter muss.
 */
type Filter = 'new' | 'unconfirmed' | 'transferred' | 'all';

/** Welcher Status zu einer Ansicht gehoert; "Alle" hat keinen. */
function statusOf(filter: Exclude<Filter, 'all'>): NewsletterStatus {
  switch (filter) {
    case 'new':
      return 'confirmed';
    case 'unconfirmed':
      return 'unconfirmed';
    case 'transferred':
      return 'transferred';
  }
}

/**
 * Newsletter-Anmeldungen aus dem Formular auf /newsletter.
 *
 * Die Website hat keinen Zugang zu Swiss Newsletter. Wer dort Zugang hat,
 * laedt hier die neuen Anmeldungen als Excel-Datei herunter, traegt sie in
 * Swiss Newsletter ein und markiert sie danach als uebertragen. Uebertragene
 * verschwinden nach drei Monaten von selbst, unbestaetigte nach sieben
 * Tagen (api/newsletter.php).
 */
@Component({
  selector: 'app-admin-newsletter',
  standalone: true,
  templateUrl: './newsletter-admin.html',
  styleUrl: './newsletter-admin.css',
})
export class NewsletterAdmin {
  private readonly api = inject(AdminApi);

  readonly signups = signal<AdminNewsletterSignup[]>([]);
  readonly loading = signal(true);
  readonly error = signal('');
  readonly notice = signal('');

  readonly filter = signal<Filter>('new');

  /** Ausgewaehlte Eintraege fuer "Als übertragen markieren". Nur bestaetigte. */
  readonly selected = signal<ReadonlySet<number>>(new Set());
  readonly transferring = signal(false);

  /** Eintrag, dessen Loeschung bestaetigt werden soll. */
  readonly confirming = signal<AdminNewsletterSignup | null>(null);
  readonly deleting = signal(false);

  readonly counts = computed(() => {
    const list = this.signups();
    const count = (status: NewsletterStatus) => list.filter((s) => s.status === status).length;
    return {
      new: count('confirmed'),
      unconfirmed: count('unconfirmed'),
      transferred: count('transferred'),
      all: list.length,
    };
  });

  readonly visible = computed(() => {
    const filter = this.filter();
    const list = this.signups();
    if (filter === 'all') return list;
    const status = statusOf(filter);
    return list.filter((s) => s.status === status);
  });

  /** Sichtbare Eintraege, die sich als uebertragen markieren lassen. */
  readonly selectable = computed(() => this.visible().filter((s) => s.status === 'confirmed'));

  readonly allSelected = computed(() => {
    const ids = this.selectable();
    const selected = this.selected();
    return ids.length > 0 && ids.every((s) => selected.has(s.id));
  });

  private readonly panel = viewChild<ElementRef<HTMLElement>>('panel');

  constructor() {
    this.load();
    effect(() => this.panel()?.nativeElement.focus());
  }

  load(): void {
    this.loading.set(true);
    this.error.set('');

    this.api.newsletterSignups().subscribe({
      next: (list) => {
        this.signups.set(list);
        // Auswahl nur behalten, soweit es die Eintraege noch gibt und sie
        // noch zu markieren sind.
        const open = new Set(list.filter((s) => s.status === 'confirmed').map((s) => s.id));
        this.selected.update((sel) => new Set([...sel].filter((id) => open.has(id))));
        this.loading.set(false);
      },
      error: (err) => {
        this.error.set(apiErrorText(err, 'Die Anmeldungen liessen sich nicht laden.'));
        this.loading.set(false);
      },
    });
  }

  setFilter(filter: Filter): void {
    this.filter.set(filter);
    this.notice.set('');
  }

  // ── Auswahl ────────────────────────────────────────────────

  isSelected(id: number): boolean {
    return this.selected().has(id);
  }

  toggle(id: number): void {
    this.selected.update((sel) => {
      const next = new Set(sel);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  toggleAll(): void {
    const ids = this.selectable().map((s) => s.id);
    if (this.allSelected()) {
      this.selected.update((sel) => new Set([...sel].filter((id) => !ids.includes(id))));
    } else {
      this.selected.update((sel) => new Set([...sel, ...ids]));
    }
  }

  // ── Übertragen ─────────────────────────────────────────────

  markSelected(): void {
    this.markTransferred([...this.selected()]);
  }

  markTransferred(ids: number[]): void {
    if (ids.length === 0 || this.transferring()) return;

    this.error.set('');
    this.notice.set('');
    this.transferring.set(true);

    this.api.markNewsletterTransferred(ids).subscribe({
      next: ({ updated }) => {
        this.transferring.set(false);
        this.notice.set(
          updated === 1
            ? '1 Anmeldung als übertragen markiert.'
            : `${updated} Anmeldungen als übertragen markiert.`,
        );
        this.load();
      },
      error: (err) => {
        this.transferring.set(false);
        this.error.set(apiErrorText(err, 'Das Markieren hat nicht geklappt.'));
      },
    });
  }

  // ── Herunterladen ──────────────────────────────────────────

  /**
   * Laedt die Eintraege der aktuellen Ansicht als CSV herunter – in der
   * Vorgabe "Neu" also genau die, die zu Swiss Newsletter muessen.
   *
   * Im Browser gebaut statt von der API geliefert: ein Download-Link kann
   * das Token nicht mittragen, und die Daten sind ohnehin schon geladen.
   */
  download(): void {
    const rows = this.visible();
    if (rows.length === 0) return;

    const blob = new Blob([newsletterCsv(rows)], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = newsletterCsvName(todayIso());
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);

    if (this.filter() === 'new') {
      this.notice.set(
        'Datei heruntergeladen. Sobald die Adressen in Swiss Newsletter eingetragen sind, ' +
          'markieren Sie sie hier als übertragen.',
      );
    }
  }

  // ── Löschen ────────────────────────────────────────────────

  askDelete(signup: AdminNewsletterSignup): void {
    this.error.set('');
    this.confirming.set(signup);
  }

  cancelDelete(): void {
    this.confirming.set(null);
  }

  onConfirmKeydown(event: KeyboardEvent): void {
    if (event.key === 'Escape' && !this.deleting()) {
      this.cancelDelete();
    }
  }

  confirmDelete(): void {
    const signup = this.confirming();
    if (!signup || this.deleting()) return;

    this.deleting.set(true);
    this.api.removeNewsletterSignup(signup.id).subscribe({
      next: () => {
        this.deleting.set(false);
        this.confirming.set(null);
        this.signups.update((list) => list.filter((s) => s.id !== signup.id));
        this.selected.update((sel) => new Set([...sel].filter((id) => id !== signup.id)));
      },
      error: (err) => {
        this.deleting.set(false);
        this.confirming.set(null);
        this.error.set(apiErrorText(err, 'Die Anmeldung liess sich nicht löschen.'));
      },
    });
  }

  // ── Anzeige ────────────────────────────────────────────────

  dateLabel(value: string | null): string {
    return value ? formatDateLong(value.slice(0, 10)) : '';
  }

  statusLabel(status: NewsletterStatus): string {
    switch (status) {
      case 'confirmed':
        return 'Bestätigt';
      case 'unconfirmed':
        return 'Unbestätigt';
      case 'transferred':
        return 'Übertragen';
    }
  }
}
