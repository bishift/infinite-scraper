/**
 * Registre unique de la documentation en ligne d'Infinite Scrapper (/doc) : publics, rubriques, pages.
 *
 * Même organisation que les documentations des autres outils de l'espace de travail : deux publics distingués par une couleur, des rubriques,
 * et des pages qui sont soit écrites en HTML (sorte « gabarit »), soit des documents Markdown du dépôt rendus en
 * ligne, en entier ou par sections (sorte « source »). Une information n'est écrite qu'à un endroit : les pages
 * « source » reprennent le README et docs/*.md, sans copie.
 */

export type Public = 'utilisation' | 'technique';

export interface PageDoc {
  slug: string;
  sorte: 'gabarit' | 'source';
  titre: string;
  resume: string;
  icone: string;
  source?: string;          // fichier Markdown, relatif à la racine du dépôt
  sections?: string[];      // titres de sections à extraire (sinon le document entier)
}

export interface Rubrique {
  id: string;
  public: Public;
  titre: string;
  icone: string;
  pages: PageDoc[];
}

export const PUBLICS: Record<Public, { titre: string; detail: string; icone: string }> = {
  utilisation: { titre: 'Utiliser Infinite Scrapper', detail: 'installer, enregistrer et rejouer des macros', icone: 'user' },
  technique: { titre: 'Intégrer, développer, auditer', detail: 'serveur MCP, README, format des macros, réseaux', icone: 'code' },
};

export const RUBRIQUES: Rubrique[] = [
  {
    id: 'demarrer', public: 'utilisation', titre: 'Démarrer', icone: 'compass',
    pages: [
      { slug: 'vue-ensemble', sorte: 'gabarit', titre: 'Vue d’ensemble', icone: 'map',
        resume: 'Ce qu’est Infinite Scrapper, à quoi il sert, et par où commencer.' },
      { slug: 'installation', sorte: 'source', source: 'README.md', sections: ['Prérequis', 'Installation'],
        titre: 'Installation', icone: 'download', resume: 'Prérequis, start.bat et page d’état.' },
    ],
  },
  {
    id: 'macros', public: 'utilisation', titre: 'Macros', icone: 'list-ol',
    pages: [
      { slug: 'enregistrer', sorte: 'source', source: 'docs/macros.md', sections: ['Enregistrer une macro', 'Tester', 'Convention de nommage'],
        titre: 'Enregistrer une macro', icone: 'circle', resume: 'Enregistrer une navigation dans le navigateur, puis la rejouer pour la vérifier.' },
      { slug: 'inventaire', sorte: 'source', source: 'macros.md',
        titre: 'Inventaire des macros', icone: 'clipboard-list', resume: 'Les macros du dépôt et leurs paramètres (liste régénérée automatiquement).' },
    ],
  },
  {
    id: 'aide', public: 'utilisation', titre: 'Aide', icone: 'life-ring',
    pages: [
      { slug: 'depannage', sorte: 'source', source: 'README.md', sections: ['Dépannage'],
        titre: 'Dépannage', icone: 'wrench', resume: 'Symptômes fréquents et leur solution.' },
    ],
  },
  {
    id: 'integrer', public: 'technique', titre: 'Intégrer', icone: 'plug',
    pages: [
      { slug: 'serveur-mcp', sorte: 'source', source: 'README.md', sections: ['Le serveur MCP'],
        titre: 'Le serveur MCP', icone: 'robot', resume: 'Un agent pilote une page en plusieurs étapes pendant qu’un humain regarde : installation, barre de contrôle, outils, obstacles.' },
      { slug: 'autres-projets', sorte: 'source', source: 'README.md', sections: ['Utiliser Infinite Scrapper comme moteur d\'un autre projet'],
        titre: 'Moteur d’un autre projet', icone: 'link', resume: 'Garder ses macros dans un autre projet et lancer le moteur depuis son dossier.' },
    ],
  },
  {
    id: 'reference', public: 'technique', titre: 'Référence', icone: 'book',
    pages: [
      { slug: 'readme', sorte: 'source', source: 'README.md',
        titre: 'README du projet', icone: 'file-alt', resume: 'Ligne de commande, configuration, API HTTP, serveur MCP, architecture.' },
      { slug: 'format-macros', sorte: 'source', source: 'docs/macros.md',
        titre: 'Format des macros', icone: 'code', resume: 'Chaque action et ses options, pour retoucher une macro enregistrée.' },
      { slug: 'contribuer', sorte: 'source', source: 'docs/documentation.md',
        titre: 'Faire évoluer la documentation', icone: 'pen-nib', resume: 'Organisation de cette documentation, ajout d’une page, verrous.' },
      { slug: 'instructions-mcp', sorte: 'source', source: 'src/mcp/instructions.md',
        titre: 'Instructions du serveur MCP', icone: 'comment-dots', resume: 'Le texte que le serveur MCP donne aux agents au démarrage : parcours type, sélecteurs, humain, obstacles.' },
      { slug: 'reseaux', sorte: 'source', source: 'reseaux/README.md',
        titre: 'Réseaux de Petri du serveur MCP', icone: 'project-diagram', resume: 'Les états de la session, de la file des appels, de la barre et des obstacles, et ce que chaque réseau a fait trouver.' },
      { slug: 'archives', sorte: 'source', source: 'archive/README.md',
        titre: 'Archives', icone: 'archive', resume: 'Macros et fichiers retirés du projet, et pourquoi.' },
    ],
  },
];

export interface PageAvecRubrique extends PageDoc {
  rubrique: string;
  public: Public;
}

export function toutes(): PageAvecRubrique[] {
  return RUBRIQUES.flatMap((r) => r.pages.map((p) => ({ ...p, rubrique: r.titre, public: r.public })));
}

export function page(slug: string): PageAvecRubrique | undefined {
  return toutes().find((p) => p.slug === slug);
}

export function voisines(slug: string): [PageAvecRubrique | undefined, PageAvecRubrique | undefined] {
  const pages = toutes();
  const i = pages.findIndex((p) => p.slug === slug);
  return [i > 0 ? pages[i - 1] : undefined, i >= 0 && i + 1 < pages.length ? pages[i + 1] : undefined];
}

/** Page qui présente ce document en entier (pour les liens vers un fichier), ou undefined. */
export function pageDeSource(rel: string): PageAvecRubrique | undefined {
  return toutes().find((p) => p.source === rel && !p.sections);
}

export function parPublic(): { cle: Public; titre: string; detail: string; icone: string; rubriques: Rubrique[] }[] {
  return (Object.keys(PUBLICS) as Public[]).map((cle) => ({ cle, ...PUBLICS[cle], rubriques: RUBRIQUES.filter((r) => r.public === cle) }));
}
