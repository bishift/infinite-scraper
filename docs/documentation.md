# Faire évoluer la documentation

La documentation d'Infinite Scrapper se lit sur le serveur, à l'adresse `/doc` (menu **Documentation** de la barre du haut). Elle
suit l'organisation et la charte des autres outils de l'espace de travail : deux publics distingués par une couleur (**Utiliser Infinite Scrapper**
en vert d'eau, **Intégrer, développer, auditer** en indigo), un plan, un fil d'Ariane, un sommaire repliable qui suit
la lecture.

## Une seule source

Les pages reprennent le `README.md` (par sections) et les fichiers de `docs/` : une information n'est écrite qu'à un
endroit. Pour changer une page, on change le document source ; la page suit au prochain affichage.

## Fichiers

| Fichier | Rôle |
|---------|------|
| `src/doc/registre.ts` | Registre : publics, rubriques, pages (titre, résumé, icône, source et sections). Le menu, le plan et la navigation en sont tirés. |
| `src/doc/markdown.ts` | Rendu du Markdown, sans dépendance ; ancres calculées comme sur GitLab. |
| `src/doc/pages.ts` | Mise en page : barre du haut, menu, fil d'Ariane, sommaire, bas de page ; plan et vue d'ensemble. |
| `src/server/public/doc/charte.css` | Charte graphique reprise d'un projet voisin par `scripts/charte.js`, commune au tableau de bord, à la page d'état et à la documentation. Ne pas la modifier ici : la changer à sa source, puis relancer `node scripts/charte.js`. |
| `src/server/etat.ts` | Page d'état de l'installation (`/etat`), qui partage le même cadre. |
| `tests/doc.test.js` | Verrous de la documentation (`npm test`). |

## Ajouter une page

1. Écrire le contenu dans un document Markdown du dépôt (`docs/<nom>.md`, ou une section du README).
2. Le déclarer dans `src/doc/registre.ts`, dans la rubrique qui convient : `slug`, `titre`, `resume`, `icone`
   (Font Awesome), `source`, et `sections` pour ne reprendre qu'une partie d'un document.
3. Lancer `npm test`.

## Markdown pris en charge

Titres `##` à `######`, paragraphes, listes à puces et numérotées (imbriquées par l'indentation), tableaux, blocs
de code entre ` ``` `, citations `>`, `code`, `**gras**`, `*italique*` et liens. Un lien vers un fichier `.md` mène
à sa page ; vers un autre fichier du dépôt, à GitLab ; une ancre absente de la page, à la page qui présente cette
section.

## Verrous

`npm test` compile le projet puis échoue si :

* une page du registre est incohérente (source absente, section introuvable, titre ou résumé vide) ;
* un document Markdown du dépôt n'est présenté par aucune page ;
* une page ne mène pas à toutes les autres par le menu ;
* un lien interne mène à une page ou à une ancre absente.
