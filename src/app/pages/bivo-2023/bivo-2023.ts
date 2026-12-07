import { Component } from '@angular/core';

interface ExternalLink {
  title: string;
  subtitle: string;
  url: string;
}

@Component({
  selector: 'app-bivo-2023',
  standalone: true,
  templateUrl: './bivo-2023.html',
  styleUrl: './bivo-2023.css',
})
export class Bivo2023 {
  readonly links: ExternalLink[] = [
    {
      title: 'SKKAB',
      subtitle: 'Schweizerische Konferenz der kaufmännischen Ausbildungs- und Prüfungsbranchen',
      url: 'https://www.skkab.ch',
    },
    {
      title: 'Konvink',
      subtitle: 'Plattform zur kaufmännischen Grundbildung',
      url: 'https://www.konvink.ch',
    },
  ];
}
