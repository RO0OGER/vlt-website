import { Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';

import { ContentApi } from '../../shared/content-api';
import { PostCard, toPostCard } from '../../shared/post-view';

/** Beschriftung des Knopfes, der alle Kategorien zeigt. */
const ALL_CATEGORIES = 'Alle';

@Component({
  selector: 'app-beitraege',
  imports: [RouterLink],
  templateUrl: './beitraege.html',
  styleUrl: './beitraege.css',
})
export class Beitraege {
  private readonly api = inject(ContentApi);

  readonly allCategories = ALL_CATEGORIES;

  readonly posts = signal<PostCard[]>([]);
  readonly loading = signal(true);
  readonly failed = signal(false);

  readonly query = signal('');
  readonly category = signal(ALL_CATEGORIES);

  constructor() {
    /*
     * Alle Beitraege auf einmal holen und im Browser filtern. Bei rund
     * 60 Beitraegen ist das eine Anfrage statt einer je Tastendruck, und
     * Suche wie Kategoriewechsel reagieren ohne Wartezeit.
     */
    this.api.posts({ perPage: 100 }).subscribe({
      next: (res) => {
        // Die API liefert schon nach Datum absteigend. Hier wird trotzdem
        // sortiert, damit die Reihenfolge nicht an einer Antwort haengt:
        // neuster Beitrag zuerst, bei gleichem Datum der zuletzt angelegte
        // (stabile Sortierung behaelt die Reihenfolge der API).
        const cards = res.items.map(toPostCard);
        cards.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
        this.posts.set(cards);
        this.loading.set(false);
      },
      error: () => {
        this.failed.set(true);
        this.loading.set(false);
      },
    });
  }

  /**
   * Kategorien aus den geladenen Beitraegen, nicht fest im Template.
   *
   * Aus allen Kategorien je Beitrag, nicht nur aus der Hauptkategorie:
   * sonst fehlten in der Leiste genau die Rubriken, die nirgends
   * Hauptkategorie sind – "Verband" etwa gehoert zu 24 Beitraegen, ist aber
   * nur bei einem einzigen die Hauptkategorie.
   */
  readonly categories = computed(() => [
    ALL_CATEGORIES,
    ...[...new Set(this.posts().flatMap((p) => p.cats))].sort((a, b) => a.localeCompare(b, 'de')),
  ]);

  readonly filtered = computed<PostCard[]>(() => {
    const q = this.query().trim().toLowerCase();
    const cat = this.category();
    return this.posts().filter(
      (p) =>
        // Ein Beitrag zaehlt zu jeder seiner Kategorien, nicht nur zur
        // Hauptkategorie.
        (cat === ALL_CATEGORIES || p.cats.includes(cat)) &&
        (q === '' ||
          p.title.toLowerCase().includes(q) ||
          p.excerpt.toLowerCase().includes(q)),
    );
  });

  /** "1 Beitrag" statt "1 Beiträge". */
  readonly countLabel = computed(() => {
    const n = this.filtered().length;
    return `${n} ${n === 1 ? 'Beitrag' : 'Beiträge'} gefunden`;
  });

  onSearch(value: string): void {
    this.query.set(value);
  }
}
