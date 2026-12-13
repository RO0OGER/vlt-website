import { Component } from '@angular/core';
import { RouterLink } from '@angular/router';

/**
 * Impressum in der ueblichen Schweizer Standardfassung.
 *
 * Bewusst statisch: Der Vorstand ergaenzt Adresse und Verantwortliche
 * einmalig, danach aendert sich hier kaum etwas.
 */
@Component({
  selector: 'app-impressum',
  imports: [RouterLink],
  templateUrl: './impressum.html',
  styleUrl: './impressum.css',
})
export class Impressum {}
