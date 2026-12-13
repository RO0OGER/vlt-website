import { Component } from '@angular/core';

/** Ein Vorstandsmitglied. Struktur wie eine API sie spaeter liefern wuerde. */
interface BoardMember {
  name: string;
  /** Rolle im Verband, z. B. "Co-Präsidium". Leer, wenn keine gepflegt ist. */
  role?: string;
  /** Funktion an der Schule, z. B. "Fachvorstand HKBE". */
  schoolFunction: string;
  /** Schule mit Name und, falls vorhanden, Adresse der Website. */
  school: { name: string; url?: string };
  email: string;
  /** Portraitbild im public-Ordner. Fehlt es, zeigt die Karte die Initialen. */
  photo?: string;
}

@Component({
  selector: 'app-vorstand',
  imports: [],
  templateUrl: './vorstand.html',
  styleUrl: './vorstand.css',
})
export class Vorstand {
  /** Dokument der Statuten – Adresse und Meta wie im public-Ordner abgelegt. */
  readonly statutes = {
    href: '/vorstand/20230318_Statuten_Verband-Lehrende-IKA_v1.pdf',
    version: '18. März 2023',
    size: '196,75 kB',
  };

  readonly members: BoardMember[] = [
    {
      name: 'Yvonne Widmer',
      role: 'Co-Präsidium, Kasse',
      schoolFunction: 'Fachschaftsleiterin HKBE',
      school: { name: 'BWD Bern', url: 'https://bwdbern.ch/' },
      email: 'kasse@verband-ika.ch',
      photo: '/vorstand/yvonne-widmer.webp',
    },
    {
      name: 'Valentin Hasler',
      role: 'Co-Präsidium',
      schoolFunction: 'Fachvorstand HKBE',
      school: { name: 'Bildungszentrum Wirtschaft Weinfelden', url: 'https://www.bzww.ch/' },
      email: 'webmaster@verband-ika.ch',
      photo: '/vorstand/valentin-hasler.webp',
    },
    {
      name: 'Carola Haueter',
      role: 'Newsletter, Website',
      schoolFunction: 'Lehrerin HKBE',
      school: { name: 'Handelsschule KV Aarau', url: 'https://www.hkvaarau.ch/' },
      email: 'carola.haueter@businessinstitute.ch',
      photo: '/vorstand/carola-haueter.webp',
    },
    {
      name: 'Cornelia Knöpfel',
      schoolFunction: 'VLT-Lehrperson',
      school: { name: 'Berufsbildungszentrum Herisau', url: 'https://www.berufsschule.ch/' },
      email: 'cornelia.knoepfel@berufsschule.ch',
      photo: '/vorstand/Cornelia-Knöpfel.jpeg',
    },
    {
      name: 'Anita Schuler',
      role: 'Webseite, Redaktionelles',
      schoolFunction: 'HKBE-Lehrperson, Leiterin CoP KV',
      school: { name: 'DLH Sek II Zürich' },
      email: 'anita.schuler@dlh.zh.ch',
      photo: '/vorstand/anita-schuler.webp',
    },
  ];

  /** Initialen als Fallback, falls kein Portrait gepflegt ist. */
  initials(name: string): string {
    return name
      .split(' ')
      .map((part) => part.charAt(0))
      .join('')
      .slice(0, 2)
      .toUpperCase();
  }
}
