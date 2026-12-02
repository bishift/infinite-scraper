// Régénère src/server/public/doc/charte.css et la copie locale de Font Awesome à partir de DB Reader, pour que les
// pages d'Infinite Scrapper (tableau de bord, état de l'installation, documentation) aient la même charte.
// Lancement : node scripts/charte.js [dossier de DB Reader]   (par défaut : ../dbreader, à côté de ce dépôt)
'use strict';
const fs = require('fs');
const path = require('path');

const RACINE = path.resolve(__dirname, '..');
const DBR = path.resolve(process.argv[2] || path.join(RACINE, '..', 'dbreader'));
const CIBLE = path.join(RACINE, 'src', 'server', 'public', 'doc', 'charte.css');
const FA = 'font-awesome-6.0.0-beta3';

// Règles reprises de templates/css/style.css, choisies par le début de leur sélecteur
const PREFIXES = [
  ':root', 'html', 'body', '::-webkit-scrollbar',
  '.topbar', '.wordmark', '.docmenu', '.public-',          // barre du haut et menu Documentation
  '.page', '.btn', '.link',                                // mise en page, boutons, liens
  '.section', '.card', '.empty', '.data-table',            // sections de résultats et tableaux
  '.pill', '.tag-pill', '.overlay', '.modal',              // pastilles et fenêtres
];
// … sauf celles propres aux écrans de DB Reader (recherche, surlignages de lignes, familles de tables, radiation)
const EXCLUS = [
  '.btn-search', '.btn.bg-green-600', '.btn-unavailable', '.btn.is-pending', '.section[data-family',
  '.data-table tr.bg-', '.data-table tr.gar-', '.data-table tr.ro-', '.data-table tr.is-flash', '.pill--radiation',
];
const ANIMATIONS = ['pill-wait', 'btn-progress', 'role-fix-spin'];

/** Découpe une feuille de style en blocs de premier niveau : { texte, tete } (commentaires qui précèdent inclus). */
function blocs(css) {
  const out = [];
  let i = 0;
  let debut = 0;
  while (i < css.length) {
    if (css.startsWith('/*', i)) { i = css.indexOf('*/', i + 2) + 2; continue; }
    if (css[i] === '{') {
      const accolade = i;
      let prof = 0;
      for (; i < css.length; i++) {
        if (css.startsWith('/*', i)) { i = css.indexOf('*/', i + 2) + 1; continue; }
        if (css[i] === '{') prof++;
        else if (css[i] === '}' && --prof === 0) break;
      }
      i++;
      const texte = css.slice(debut, i);
      const tete = css.slice(debut, accolade).replace(/\/\*[\s\S]*?\*\//g, '').trim();
      out.push({ texte: texte.replace(/^\n+/, ''), tete, corps: css.slice(accolade + 1, i - 1) });
      debut = i;
      continue;
    }
    i++;
  }
  return out;
}

const garde = (selecteur) => PREFIXES.some((p) => selecteur.startsWith(p)) && !EXCLUS.some((p) => selecteur.startsWith(p));

function filtrer(css) {
  const gardes = [];
  for (const b of blocs(css)) {
    if (b.tete.startsWith('@keyframes')) {
      if (ANIMATIONS.includes(b.tete.split(/\s+/)[1])) gardes.push(b.texte);
    } else if (b.tete.startsWith('@supports')) {
      gardes.push(b.texte);
    } else if (b.tete.startsWith('@media')) {
      const interieur = blocs(b.corps).filter((r) => r.tete.split(',').some((s) => garde(s.trim())));
      if (interieur.length) gardes.push(`${b.tete} {\n  ${interieur.map((r) => r.texte.trim()).join('\n  ')}\n}`);
    } else if (b.tete.split(',').some((s) => garde(s.trim()))) {
      gardes.push(b.texte);
    }
  }
  return gardes.join('\n');
}

const lire = (rel) => fs.readFileSync(path.join(DBR, rel), 'utf8').replace(/\r\n/g, '\n');
if (!fs.existsSync(path.join(DBR, 'templates', 'css', 'style.css'))) {
  console.error(`DB Reader introuvable dans ${DBR} : passer son dossier en argument.`);
  process.exit(1);
}
const style = filtrer(lire('templates/css/style.css'));
const doc = lire('templates/css/doc.css');
const source = /\{% include 'css\/doc.css' %\}\n([\s\S]*?)<\/style>/.exec(lire('templates/doc_source.html'))[1];

const css = `/* =============================================================================
   charte.css — pages d'Infinite Scrapper (tableau de bord, état de l'installation, documentation)
   Reprise de la charte de DB Reader (templates/css/style.css, doc.css et doc_source.html).
   Ne pas modifier ici : changer DB Reader, puis lancer node scripts/charte.js.
   ============================================================================= */
*, *::before, *::after { box-sizing: border-box; }
body { margin: 0; }
a { color: var(--accent); }

${style}

${doc}
${source}
/* --- Propre à Infinite Scrapper ---------------------------------------------- */
/* Liens de la barre du haut (DB Reader y a son champ de recherche) */
.topbar-liens { margin-left: auto; display: flex; gap: 4px; }
.topbar-liens a { display: inline-flex; align-items: center; gap: 7px; height: 34px; padding: 0 12px; border-radius: var(--r-control);
  color: #fff; font-size: 13.5px; font-weight: 600; text-decoration: none; }
.topbar-liens a:hover, .topbar-liens a.is-current { background: rgba(255, 255, 255, .14); }
/* Fond des fenêtres (DB Reader le positionne avec Tailwind) */
.overlay { position: fixed; inset: 0; display: none; align-items: center; justify-content: center; }
.overlay.open { display: flex; }
`;
fs.mkdirSync(path.dirname(CIBLE), { recursive: true });
fs.writeFileSync(CIBLE, css);
console.log(`charte.css : ${css.split('\n').length} lignes`);

const faSource = path.join(DBR, 'assets', 'vendor', FA);
const faCible = path.join(RACINE, 'src', 'server', 'public', 'vendor', FA);
fs.rmSync(faCible, { recursive: true, force: true });
fs.cpSync(faSource, faCible, { recursive: true });
console.log(`Font Awesome copié dans ${path.relative(RACINE, faCible)}`);
