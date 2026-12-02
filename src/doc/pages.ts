/**
 * Pages HTML de la documentation en ligne d'Infinite Scrapper (/doc) et cadre commun (barre du haut, menu, fil d'Ariane, bas de
 * page), aussi utilisé par la page d'état de l'installation (/etat). Charte : public/doc/charte.css.
 */
import fs from 'fs';
import path from 'path';
import { rendreMarkdown, EntreeSommaire } from './markdown.js';
import { PageAvecRubrique, PUBLICS, Public, parPublic, page, pageDeSource, toutes, voisines } from './registre.js';

export const RACINE = process.cwd();
export const DEPOT = 'https://git.ra1.intra.groupama.fr/prestast/outils/prestast-infinite-scraper';

const echapper = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// ─── Cadre commun ─────────────────────────────────────────────────────────────

export function barreDuHaut(courant: { slug?: string; lien?: 'tableau' | 'etat' } = {}): string {
  const blocs = parPublic().map((p) => `
                    <section class="docmenu-public public-${p.cle}">
                        <div class="docmenu-public-tete"><i class="fa-solid fa-${p.icone}" aria-hidden="true"></i><b>${p.titre}</b><span>${p.detail}</span></div>
                        <div class="docmenu-grille" style="--colonnes: ${p.rubriques.length}">
                            ${p.rubriques.map((r) => `<div class="docmenu-col">
                                <div class="docmenu-rub"><i class="fa-solid fa-${r.icone}" aria-hidden="true"></i>${r.titre}</div>
                                ${r.pages.map((pg) => `<a class="docmenu-item${pg.slug === courant.slug ? ' is-current' : ''}" href="/doc/${pg.slug}" title="${echapper(pg.resume)}"${pg.slug === courant.slug ? ' aria-current="page"' : ''}><i class="fa-solid fa-${pg.icone}" aria-hidden="true"></i><span>${pg.titre}</span></a>`).join('')}
                            </div>`).join('')}
                        </div>
                    </section>`).join('');
  return `
<header class="topbar">
    <div class="topbar-inner">
        <a href="/" class="wordmark"><span class="wordmark-mark" aria-hidden="true"><i></i><i></i><i></i><i></i></span>Infinite Scrapper</a>
        <nav class="docmenu" aria-label="Documentation">
            <details id="docmenu">
                <summary class="docmenu-btn"><i class="fa-solid fa-book-open" aria-hidden="true"></i>Documentation<i class="fa-solid fa-chevron-down docmenu-chev" aria-hidden="true"></i></summary>
                <div class="docmenu-panel">${blocs}
                    <a class="docmenu-tout" href="/doc"><i class="fa-solid fa-th-large" aria-hidden="true"></i>Plan de la documentation</a>
                </div>
            </details>
        </nav>
        <nav class="topbar-liens" aria-label="Outils">
            <a href="/etat"${courant.lien === 'etat' ? ' class="is-current"' : ''}><i class="fa-solid fa-stethoscope" aria-hidden="true"></i>État de l’installation</a>
            <a href="/"${courant.lien === 'tableau' ? ' class="is-current"' : ''}><i class="fa-solid fa-play-circle" aria-hidden="true"></i>Tableau de bord</a>
        </nav>
    </div>
</header>
<script>
    (() => {
        const d = document.getElementById('docmenu');
        document.addEventListener('click', e => { if (d.open && !d.contains(e.target)) d.open = false; });
        document.addEventListener('keydown', e => { if (e.key === 'Escape' && d.open) { d.open = false; d.querySelector('summary').focus(); } });
    })();
</script>`;
}

/** Tableau de bord (public/index.html) avec la barre du haut commune à la place de son marqueur. */
export function pageTableau(): string {
  const html = fs.readFileSync(path.join(RACINE, 'src', 'server', 'public', 'index.html'), 'utf8');
  return html.replace('<!-- barre du haut -->', barreDuHaut({ lien: 'tableau' }));
}

export function cadre(titre: string, corps: string, styleEnPlus = ''): string {
  return `<!DOCTYPE html>
<html lang="fr">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>${echapper(titre)} | Infinite Scrapper</title>
    <link rel="stylesheet" href="/vendor/font-awesome-6.0.0-beta3/css/all.min.css">
    <link rel="stylesheet" href="/doc/charte.css">${styleEnPlus ? `\n    <style>${styleEnPlus}</style>` : ''}
</head>
<body>${corps}
</body>
</html>`;
}

function filDAriane(p: PageAvecRubrique): string {
  const pub = p.public === 'utilisation' ? ['user', 'Utilisation'] : ['code', 'Technique'];
  return `<nav class="doc-fil" aria-label="Fil d'Ariane">
    <span class="doc-public public-${p.public}"><i class="fa-solid fa-${pub[0]}" aria-hidden="true"></i>${pub[1]}</span>
    <a href="/doc"><i class="fa-solid fa-book-open" aria-hidden="true"></i> Documentation</a>
    <i class="fa-solid fa-chevron-right sep" aria-hidden="true"></i><span>${p.rubrique}</span>
    <i class="fa-solid fa-chevron-right sep" aria-hidden="true"></i><span class="ici" aria-current="page">${p.titre}</span>
</nav>`;
}

function piedDePage(slug: string): string {
  const [prec, suiv] = voisines(slug);
  return `<nav class="doc-pied" aria-label="Autres pages de la documentation">
    ${prec ? `<a class="prec" href="/doc/${prec.slug}"><small><i class="fa-solid fa-arrow-left" aria-hidden="true"></i> Précédente</small><b>${prec.titre}</b></a>` : '<span></span>'}
    <a class="tout" href="/doc"><i class="fa-solid fa-book-open" aria-hidden="true"></i>Toute la documentation</a>
    ${suiv ? `<a class="suiv" href="/doc/${suiv.slug}"><small>Suivante <i class="fa-solid fa-arrow-right" aria-hidden="true"></i></small><b>${suiv.titre}</b></a>` : '<span></span>'}
</nav>`;
}

function entetePage(p: PageAvecRubrique, lede = ''): string {
  return `<header class="page-head"><div>
        <div class="page-kicker">${p.rubrique}</div>
        <h1 class="page-title">${p.titre}</h1>${lede ? `\n        <p class="lede">${lede}</p>` : ''}
    </div></header>`;
}

// ─── Documents Markdown rendus ────────────────────────────────────────────────

/** Lien d'un document : fichier .md → sa page ; autre fichier du dépôt → GitLab ; ancre et adresse inchangées. */
function resolveur(source: string) {
  return (cible: string): string => {
    if (/^[a-z]+:/i.test(cible) || cible.startsWith('#') || cible.startsWith('/')) return cible;
    const [chemin, ancre] = cible.split('#');
    const rel = path.posix.normalize(path.posix.join(path.posix.dirname(source), chemin));
    const p = pageDeSource(rel);
    if (p) return `/doc/${p.slug}${ancre ? '#' + ancre : ''}`;
    return `${DEPOT}/-/blob/main/${rel}${ancre ? '#' + ancre : ''}`;
  };
}

export function rendrePage(p: PageAvecRubrique) {
  const texte = fs.readFileSync(path.join(RACINE, p.source!), 'utf8');
  return rendreMarkdown(texte, resolveur(p.source!), p.sections);
}

/** Ancre absente de la page : la page du même document qui présente cette section, sinon le document entier. */
function ancresHorsPage(p: PageAvecRubrique, html: string): string {
  const ids = new Set([...html.matchAll(/id="([^"]+)"/g)].map((m) => m[1]));
  const ailleurs = new Map<string, string>();
  for (const autre of toutes().filter((x) => x.source === p.source && x.slug !== p.slug)) {
    for (const m of rendrePage(autre).html.matchAll(/id="([^"]+)"/g)) if (!ailleurs.has(m[1]) || autre.sections) ailleurs.set(m[1], autre.slug);
  }
  return html.replace(/href="#([^"]+)"/g, (tout, a: string) => {
    const decode = decodeURIComponent(a);
    if (ids.has(decode)) return `href="#${decode}"`;
    return ailleurs.has(decode) ? `href="/doc/${ailleurs.get(decode)}#${decode}"` : tout;
  });
}

interface Noeud { ancre: string; texte: string; enfants: Noeud[] }

function arbre(sommaire: EntreeSommaire[]): Noeud[] {
  const racine: Noeud[] = [];
  const pile: [number, Noeud[]][] = [];
  for (const e of sommaire) {
    const n: Noeud = { ancre: e.ancre, texte: e.texte, enfants: [] };
    while (pile.length && pile[pile.length - 1][0] >= e.niveau) pile.pop();
    (pile.length ? pile[pile.length - 1][1] : racine).push(n);
    pile.push([e.niveau, n.enfants]);
  }
  return racine;
}

function branche(noeuds: Noeud[], profondeur: number): string {
  return `<ul class="som-niveau som-p${profondeur}">${noeuds.map((n) => `
    <li class="som-entree${n.enfants.length ? ' a-enfants' : ''}" data-ancre="${n.ancre}">
        <div class="som-ligne">${n.enfants.length
          ? `<button type="button" class="som-pli" aria-expanded="true" aria-label="Replier « ${echapper(n.texte)} »"><i class="fa-solid fa-chevron-down" aria-hidden="true"></i></button>`
          : '<span class="som-pli-vide"></span>'}<a href="#${n.ancre}">${echapper(n.texte)}</a></div>
        ${n.enfants.length ? branche(n.enfants, profondeur + 1) : ''}
    </li>`).join('')}</ul>`;
}

/** Comportement du sommaire (mêmes règles que DB Reader) : replis mémorisés par page, section lue suivie. */
const SCRIPT_SOMMAIRE = `<script>
(() => {
    const som = document.querySelector('.sommaire');
    if (!som) return;
    const cle = 'sommaire-replis:' + location.pathname;
    const lire = () => { try { return JSON.parse(localStorage.getItem(cle) || '[]'); } catch (e) { return []; } };
    const ecrire = v => { try { localStorage.setItem(cle, JSON.stringify(v)); } catch (e) {} };
    const chapitres = [...som.querySelectorAll('li.a-enfants')];
    const plier = (li, replie) => {
        li.classList.toggle('replie', replie);
        const b = li.querySelector(':scope > .som-ligne > .som-pli');
        b.setAttribute('aria-expanded', String(!replie));
        b.setAttribute('aria-label', (replie ? 'Déplier' : 'Replier') + ' « ' + li.querySelector(':scope > .som-ligne > a').textContent + ' »');
    };
    const memoriser = () => ecrire(chapitres.filter(li => li.classList.contains('replie')).map(li => li.dataset.ancre));
    const majTout = () => {
        const tous = chapitres.length && chapitres.every(li => li.classList.contains('replie'));
        const b = som.querySelector('.som-tout');
        b.dataset.action = tous ? 'deplier' : 'replier';
        b.querySelector('span').textContent = tous ? 'Tout déplier' : 'Tout replier';
        b.querySelector('i').className = 'fa-solid ' + (tous ? 'fa-expand-alt' : 'fa-compress-alt');
        b.hidden = !chapitres.length;
    };
    lire().forEach(a => { const li = chapitres.find(c => c.dataset.ancre === a); if (li) plier(li, true); });
    majTout();
    som.addEventListener('click', e => {
        const pli = e.target.closest('.som-pli');
        if (pli) { const li = pli.closest('li'); plier(li, !li.classList.contains('replie')); memoriser(); majTout(); return; }
        const tout = e.target.closest('.som-tout');
        if (tout) { const r = tout.dataset.action === 'replier'; chapitres.forEach(li => plier(li, r)); memoriser(); majTout(); }
    });
    const entrees = [...som.querySelectorAll('li[data-ancre]')];
    const titres = entrees.map(li => document.getElementById(li.dataset.ancre)).filter(Boolean);
    let courant = null;
    const suivre = () => {
        let actif = titres[0];
        for (const t of titres) { if (t.getBoundingClientRect().top <= 90) actif = t; else break; }
        if (!actif || actif.id === courant) return;
        courant = actif.id;
        som.querySelectorAll('.est-lu, .contient-lu').forEach(x => x.classList.remove('est-lu', 'contient-lu'));
        const li = entrees.find(x => x.dataset.ancre === courant);
        li.classList.add('est-lu');
        for (let p = li.parentElement.closest('li'); p; p = p.parentElement.closest('li')) p.classList.add('contient-lu');
        const visible = som.querySelector('li.contient-lu.replie') || li;
        const lien = visible.querySelector(':scope > .som-ligne');
        const haut = lien.getBoundingClientRect().top - som.getBoundingClientRect().top + som.scrollTop;
        if (haut < som.scrollTop + 40 || haut + lien.offsetHeight > som.scrollTop + som.clientHeight - 20) som.scrollTop = haut - som.clientHeight / 3;
    };
    let attente = false;
    addEventListener('scroll', () => { if (!attente) { attente = true; setTimeout(() => { attente = false; suivre(); }, 60); } }, { passive: true });
    suivre();
})();
</script>`;

export function pageSource(p: PageAvecRubrique): string {
  const rendu = rendrePage(p);
  const html = ancresHorsPage(p, rendu.html);
  const avecSommaire = rendu.sommaire.length >= 3;
  const sommaire = avecSommaire ? `<nav class="doc-card sommaire" aria-label="Sommaire de la page">
                <div class="som-tete"><b>Sommaire</b>
                    <button type="button" class="som-tout" data-action="replier" title="Replier ou déplier tous les chapitres"><i class="fa-solid fa-compress-alt" aria-hidden="true"></i><span>Tout replier</span></button></div>
                ${branche(arbre(rendu.sommaire), 1)}
            </nav>` : '';
  const corps = `${barreDuHaut({ slug: p.slug })}
<main class="doc">
    ${filDAriane(p)}
    ${entetePage(p)}
    <div class="doc-source${avecSommaire ? '' : ' sans-sommaire'}">
        ${sommaire}
        <article class="doc-card doc-contenu">${html}</article>
    </div>
    ${piedDePage(p.slug)}
</main>
${SCRIPT_SOMMAIRE}`;
  return cadre(p.titre, corps);
}

// ─── Plan et pages écrites ───────────────────────────────────────────────────

export function pagePlan(): string {
  const blocs = parPublic().map((pub) => `
    <section class="plan-public public-${pub.cle}">
        <div class="plan-public-tete"><h2>${pub.titre}</h2><span>${pub.detail}</span></div>
        ${pub.rubriques.map((r) => `
        <h3 class="rubrique"><i class="fa-solid fa-${r.icone}" aria-hidden="true"></i>${r.titre}</h3>
        <div class="pages">${r.pages.map((pg) => `
            <a class="doc-card page-carte" href="/doc/${pg.slug}">
                <div class="page-carte-tete"><i class="fa-solid fa-${pg.icone}" aria-hidden="true"></i><div><b>${pg.titre}</b><div class="detail">/doc/${pg.slug}</div></div></div>
                <p>${pg.resume}</p>
            </a>`).join('')}
        </div>`).join('')}
    </section>`).join('');
  const style = `.pages { display: grid; grid-template-columns: repeat(auto-fill, minmax(300px, 1fr)); gap: 12px; }
      .page-carte { display: flex; flex-direction: column; gap: 8px; padding: 14px 16px; text-decoration: none; color: var(--text); }
      a.page-carte:hover { border-color: var(--accent); }
      .page-carte-tete { display: flex; gap: 10px; align-items: flex-start; }
      .page-carte-tete > i { flex-shrink: 0; width: 30px; height: 30px; border-radius: 8px; display: grid; place-items: center; font-size: 14px; }
      .page-carte b { font-size: 14px; }
      .page-carte .detail { font-size: 11.5px; color: var(--text-3); }
      .page-carte p { margin: 0; font-size: 13px; color: var(--text-2); }`;
  return cadre('Documentation', `${barreDuHaut()}
<main class="doc">
    <header class="page-head"><div>
        <div class="page-kicker">PrestaST Infinite Scrapper</div>
        <h1 class="page-title">Plan de la documentation</h1>
        <p class="lede">Pour débuter : <a href="/doc/vue-ensemble">Vue d’ensemble</a>, puis <a href="/etat">État de l’installation</a>.</p>
    </div></header>${blocs}
</main>`, style);
}

export function pageVueEnsemble(p: PageAvecRubrique): string {
  const style = `.etapes { margin: 0; padding-left: 22px; font-size: 14px; line-height: 1.7; }
      .usages { display: grid; grid-template-columns: repeat(auto-fill, minmax(260px, 1fr)); gap: 10px; }
      .usage { padding: 12px 14px; font-size: 13.5px; line-height: 1.5; }
      .usage b { display: flex; gap: 8px; align-items: center; margin-bottom: 4px; }
      .usage b i { color: var(--accent); }
      .usage p { margin: 0; color: var(--text-2); }`;
  return cadre(p.titre, `${barreDuHaut({ slug: p.slug })}
<main class="doc">
    ${filDAriane(p)}
    ${entetePage(p, 'Infinite Scrapper enregistre ce que vous faites dans un navigateur, sur n’importe quelle application web : ouvrir un écran, saisir un numéro, cliquer, lire une valeur ou un tableau. Cet enregistrement, une <b>macro</b>, se rejoue ensuite seul, avec d’autres valeurs.')}

    <h2>À quoi sert Infinite Scrapper</h2>
    <div class="usages">
        <div class="doc-card usage"><b><i class="fa-solid fa-circle" aria-hidden="true"></i>Enregistrer</b><p>Faire la navigation une fois, à la main : Infinite Scrapper la retient. <a href="/doc/enregistrer">Enregistrer une macro</a></p></div>
        <div class="doc-card usage"><b><i class="fa-solid fa-play-circle" aria-hidden="true"></i>Rejouer</b><p>Depuis le <a href="/">tableau de bord</a>, la ligne de commande, ou par l’API pour un autre outil.</p></div>
        <div class="doc-card usage"><b><i class="fa-solid fa-link" aria-hidden="true"></i>Alimenter DB Reader</b><p>DB Reader rejoue lui-même ses copies des macros : Infinite Scrapper n’a pas besoin de tourner pour cela. <a href="/doc/db-reader">DB Reader et autres projets</a></p></div>
    </div>

    <h2>Par où commencer</h2>
    <ol class="etapes">
        <li>Lancer <code>start.bat</code> à la racine du dépôt : il prépare tout, démarre Infinite Scrapper et ouvre la page <a href="/etat">État de l’installation</a>.</li>
        <li>Corriger ce que cette page signale en orange ou en rouge ; chaque ligne dit comment.</li>
        <li><a href="/doc/enregistrer">Enregistrer une macro</a>, puis la rejouer depuis le <a href="/">tableau de bord</a>.</li>
    </ol>
    ${piedDePage(p.slug)}
</main>`, style);
}

export function pageDoc(slug: string): string | undefined {
  const p = page(slug);
  if (!p) return undefined;
  if (p.slug === 'vue-ensemble') return pageVueEnsemble(p);
  return pageSource(p);
}

export { PUBLICS };
export type { Public };
