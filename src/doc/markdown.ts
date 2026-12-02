/**
 * Rendu HTML du Markdown des documents d'Infinite Scrapper (README.md, docs/*.md), sans dépendance.
 *
 * Sous-ensemble employé dans le projet : titres #…####, paragraphes, listes à puces et numérotées (imbriquées par
 * indentation), tableaux, blocs de code ```, citations >, `code`, **gras**, *italique*, [liens](…).
 * Les ancres des titres sont calculées comme sur GitLab/GitHub (minuscules, ponctuation retirée, espaces → tirets),
 * pour que les liens #… déjà écrits dans les documents restent valides.
 */

export interface EntreeSommaire {
  niveau: number;
  ancre: string;
  texte: string;
}

export interface Rendu {
  titre: string;
  html: string;
  sommaire: EntreeSommaire[];
}

/** Résout un lien du document (fichier relatif, ancre) en adresse de la documentation en ligne. */
export type ResolveurLien = (cible: string) => string;

export function ancreDe(texte: string, dejaPrises?: Map<string, number>): string {
  // Comme GitLab/GitHub : pas de trim après le retrait de la ponctuation (« jetons `{{...}}` » → « jetons- »)
  const base = texte
    .trim()
    .toLowerCase()
    .replace(/`/g, '')
    .replace(/[^\p{L}\p{N}\s_-]/gu, '')
    .replace(/\s/g, '-');
  if (!dejaPrises) return base;
  const n = dejaPrises.get(base) ?? 0;
  dejaPrises.set(base, n + 1);
  return n === 0 ? base : `${base}-${n}`;
}

const echapper = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Long code inline : peut passer à la ligne ; sinon insécable (voir charte.css). */
const CODE_LONG = 32;

export function enLigne(texte: string, resoudre: ResolveurLien): string {
  const codes: string[] = [];
  let t = texte.replace(/`([^`]+)`/g, (_m, c: string) => {
    codes.push(`<code${c.length > CODE_LONG ? ' class="long"' : ''}>${echapper(c)}</code>`);
    return `\u0000${codes.length - 1}\u0000`;
  });
  t = echapper(t);
  t = t.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_m, libelle: string, cible: string) => `<a href="${resoudre(cible)}">${libelle}</a>`);
  t = t.replace(/(^|[\s(])(https?:\/\/[^\s<)]+)/g, (_m, avant: string, url: string) => `${avant}<a href="${url}">${url}</a>`);
  t = t.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  t = t.replace(/(^|[^\w*])\*([^*\s][^*]*?)\*(?![\w*])/g, '$1<em>$2</em>');
  t = t.replace(/(?<=\s)-&gt;(?=\s)/g, '→');
  return t.replace(/\u0000(\d+)\u0000/g, (_m, i: string) => codes[Number(i)]);
}

function cellules(ligne: string): string[] {
  return ligne.trim().replace(/^\|/, '').replace(/\|$/, '').split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, '|'));
}

/** Rend un document Markdown ; `sections` : titres (sans #) des sections à garder, dans l'ordre donné. */
export function rendreMarkdown(source: string, resoudre: ResolveurLien, sections?: string[]): Rendu {
  let lignes = source.replace(/\r\n/g, '\n').split('\n');
  const code = dansCode(lignes);
  const h1 = lignes.findIndex((l, k) => !code[k] && /^# /.test(l));
  const titreDoc = h1 >= 0 ? lignes[h1].replace(/^# /, '').trim() : '';
  if (sections && sections.length) {
    lignes = extraireSections(lignes, sections);
    if (sections.length === 1) lignes = lignes.slice(1);  // titre de la section = titre de la page : pas de répétition
  }
  else if (h1 >= 0) lignes = lignes.filter((_l, k) => k !== h1);  // le titre du document est celui de la page
  lignes = sansSommaireEcrit(lignes);

  const out: string[] = [];
  const sommaire: EntreeSommaire[] = [];
  const ancres = new Map<string, number>();
  let para: string[] = [];
  const pile: { type: 'ul' | 'ol'; retrait: number }[] = [];

  const fermerPara = () => {
    if (para.length) out.push(`<p>${enLigne(para.join(' '), resoudre)}</p>`);
    para = [];
  };
  const fermerListes = (jusqua = 0) => {
    while (pile.length > jusqua) out.push(`</li></${pile.pop()!.type}>`);
  };

  for (let i = 0; i < lignes.length; i++) {
    const ligne = lignes[i];
    const s = ligne.trim();

    if (s.startsWith('```')) {
      fermerPara(); fermerListes();
      const corps: string[] = [];
      for (i++; i < lignes.length && !lignes[i].trim().startsWith('```'); i++) corps.push(lignes[i]);
      out.push(`<pre class="doc-code"><code>${echapper(corps.join('\n'))}</code></pre>`);
      continue;
    }
    if (!s) { fermerPara(); if (pile.length && !/^\s*([*-]|\d+\.)\s/.test(lignes[i + 1] ?? '') && !/^\s{2,}\S/.test(lignes[i + 1] ?? '')) fermerListes(); continue; }

    const titre = /^(#{2,6})\s+(.+)$/.exec(s);
    if (titre) {
      fermerPara(); fermerListes();
      const niveau = titre[1].length;
      const texte = titre[2].trim();
      const ancre = ancreDe(texte, ancres);
      sommaire.push({ niveau, ancre, texte: texte.replace(/`/g, '') });
      out.push(`<h${niveau} id="${ancre}">${enLigne(texte, resoudre)}</h${niveau}>`);
      continue;
    }
    if (s.startsWith('|') && (lignes[i + 1] ?? '').trim().match(/^\|?\s*:?-{3,}/)) {
      fermerPara(); fermerListes();
      const entete = cellules(s);
      const rangs: string[][] = [];
      for (i += 2; i < lignes.length && lignes[i].trim().startsWith('|'); i++) rangs.push(cellules(lignes[i]));
      i--;
      out.push('<div class="doc-tab"><table><thead><tr>' + entete.map((c) => `<th>${enLigne(c, resoudre)}</th>`).join('')
        + '</tr></thead><tbody>' + rangs.map((r) => '<tr>' + r.map((c) => `<td>${enLigne(c, resoudre)}</td>`).join('') + '</tr>').join('')
        + '</tbody></table></div>');
      continue;
    }
    if (s.startsWith('>')) {
      fermerPara(); fermerListes();
      const corps: string[] = [];
      for (; i < lignes.length && lignes[i].trim().startsWith('>'); i++) corps.push(lignes[i].trim().replace(/^>\s?/, ''));
      i--;
      out.push(`<blockquote>${enLigne(corps.join(' '), resoudre)}</blockquote>`);
      continue;
    }
    const puce = /^(\s*)([*-]|\d+\.)\s+(.*)$/.exec(ligne);
    if (puce) {
      fermerPara();
      const retrait = puce[1].length;
      const type = /\d/.test(puce[2]) ? 'ol' : 'ul';
      while (pile.length && pile[pile.length - 1].retrait > retrait) out.push(`</li></${pile.pop()!.type}>`);
      if (!pile.length || pile[pile.length - 1].retrait < retrait) {
        out.push(`<${type}><li>`);
        pile.push({ type, retrait });
      } else {
        out.push('</li><li>');
      }
      out.push(enLigne(puce[3], resoudre));
      continue;
    }
    if (pile.length && /^\s+\S/.test(ligne)) { out.push(' ' + enLigne(s, resoudre)); continue; }  // suite d'un élément
    fermerListes();
    para.push(s);
  }
  fermerPara(); fermerListes();
  return { titre: titreDoc, html: out.join('\n'), sommaire };
}

/** Lignes des sections demandées (titre compris, ramené au niveau 2, sous-titres décalés d'autant). */
function extraireSections(lignes: string[], titres: string[]): string[] {
  const code = dansCode(lignes);
  const estTitre = (k: number) => !code[k] && /^#{1,6}\s/.test(lignes[k]);
  const out: string[] = [];
  for (const titre of titres) {
    const debut = lignes.findIndex((l, k) => estTitre(k) && l.replace(/^#+\s+/, '').trim() === titre);
    if (debut < 0) throw new Error(`section introuvable : ${titre}`);
    const niveau = /^#+/.exec(lignes[debut])![0].length;
    let fin = lignes.length;
    for (let k = debut + 1; k < lignes.length; k++) {
      if (estTitre(k) && /^#+/.exec(lignes[k])![0].length <= niveau) { fin = k; break; }
    }
    const ecart = niveau - 2;
    for (let k = debut; k < fin; k++) {
      const m = estTitre(k) ? /^(#+)(\s.+)$/.exec(lignes[k]) : null;
      out.push(m ? '#'.repeat(Math.max(2, m[1].length - ecart)) + m[2] : lignes[k]);
    }
    out.push('');
  }
  return out;
}

/** Section « Sommaire » écrite dans le document (utile sur GitLab) : retirée, le sommaire latéral la remplace. */
function sansSommaireEcrit(lignes: string[]): string[] {
  const code = dansCode(lignes);
  const debut = lignes.findIndex((l, k) => !code[k] && /^#{2,6}\s+Sommaire\s*$/.test(l));
  if (debut < 0) return lignes;
  const niveau = /^#+/.exec(lignes[debut])![0].length;
  let fin = debut + 1;
  while (fin < lignes.length && !(!code[fin] && /^(#+)\s/.test(lignes[fin]) && /^#+/.exec(lignes[fin])![0].length <= niveau)) fin++;
  return [...lignes.slice(0, debut), ...lignes.slice(fin)];
}

/** Pour chaque ligne : fait-elle partie d'un bloc de code ``` (balises comprises) ? */
function dansCode(lignes: string[]): boolean[] {
  let dedans = false;
  return lignes.map((l) => {
    if (l.trim().startsWith('```')) { dedans = !dedans; return true; }
    return dedans;
  });
}
