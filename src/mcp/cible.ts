// La recherche de l'élément visé par un outil (E4, E5). Elle remplace l'ancien locate() qui, quand aucun cadre ne
// contenait le sélecteur, rendait un localisateur sur rien : Playwright attendait alors 30 s, et l'erreur ne disait
// rien de la page. Ici :
//  - on cherche dans tous les cadres, ou dans le cadre donné par l'argument commun `frame` ;
//  - on prend le premier élément VISIBLE, sauf si `includeHidden` est vrai (un `.first()` sans filtre prenait le
//    paragraphe vide et caché de Wikipédia) ;
//  - on attend au plus `timeoutMs` (défaut 5 000 ms) qu'un élément corresponde, par l'attente de Playwright (un
//    événement : l'élément paraît, ou le délai expire), puis on échoue avec un diagnostic ;
//  - on rend la description de ce qu'on a pris, pour que l'agent sache s'il s'est trompé.
import type { Frame, Locator, Page } from 'playwright';
import { ErreurOutil } from './erreurs.js';
import { CADRES_CAPTCHA, MARQUEURS_CAPTCHA } from './obstacles.js';

export const DELAI_CIBLE_MS = 5000;

export interface OptionsCible {
  /** Index du cadre (0 = principal), nom du cadre, ou partie de son URL. */
  frame?: string | number;
  includeHidden?: boolean;
  timeoutMs?: number;
}

export interface DescriptionCible {
  selecteur: string;
  /** Éléments qui correspondent dans le cadre retenu. */
  count: number;
  /** Dont visibles. */
  visibles: number;
  tag: string;
  texte: string;
  visible: boolean;
  cadre: string;
}

export interface Cible {
  locator: Locator;
  frame: Frame;
  cible: DescriptionCible;
}

export function nomDeCadre(page: Page, f: Frame): string {
  if (f === page.mainFrame()) return 'principal';
  return f.name() ? `${f.name()} (${f.url()})` : f.url();
}

/** Les cadres où chercher : tous, ou celui que désigne `frame`. */
export function cadres(page: Page, frame?: string | number): Frame[] {
  const tous = page.frames();
  if (frame === undefined || frame === null || frame === '') return tous;
  let trouve: Frame | undefined;
  if (typeof frame === 'number' || /^\d+$/.test(String(frame))) trouve = tous[Number(frame)];
  else trouve = tous.find((f) => f.name() === frame) ?? tous.find((f) => f.url().includes(String(frame)));
  if (!trouve) {
    throw new ErreurOutil(`Aucun cadre ne correspond à « ${frame} ».`, {
      cadres: tous.map((f, i) => ({ index: i, nom: f.name(), url: f.url() })),
    });
  }
  return [trouve];
}

/** Le sélecteur sans son dernier maillon (« #a .b > p » → « #a .b ») ; null s'il n'a qu'un maillon. */
export function selecteurRelache(selecteur: string): string | null {
  const s = selecteur.trim();
  if (s.includes('>>')) {
    const morceaux = s.split('>>');
    return morceaux.length > 1 ? morceaux.slice(0, -1).join('>>').trim() : null;
  }
  // coupe au dernier combinateur de premier niveau (espace, >, +, ~), hors crochets, parenthèses et guillemets
  let profondeur = 0;
  let guillemet: string | null = null;
  let coupe = -1;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (guillemet) { if (c === guillemet) guillemet = null; continue; }
    if (c === '"' || c === "'") { guillemet = c; continue; }
    if (c === '[' || c === '(') profondeur++;
    else if (c === ']' || c === ')') profondeur--;
    else if (profondeur === 0 && (c === ' ' || c === '>' || c === '+' || c === '~')) coupe = i;
  }
  if (coupe <= 0) return null;
  const reste = s.slice(0, coupe).replace(/[\s>+~]+$/, '').trim();
  return reste || null;
}

async function compte(l: Locator): Promise<number> {
  return l.count().catch(() => 0);
}

/** Décrit l'élément retenu : balise, début de texte, visibilité. */
export async function decrit(locator: Locator, selecteur: string, frame: Frame, page: Page, count: number, visibles: number): Promise<DescriptionCible> {
  const info = await locator.evaluate((e: Element) => {
    const el = e as HTMLElement;
    const texte = (el.innerText ?? el.textContent ?? '').replace(/\s+/g, ' ').trim()
      || (el.getAttribute('aria-label') ?? el.getAttribute('alt') ?? (el as HTMLInputElement).value ?? '');
    return { tag: el.tagName.toLowerCase(), texte: String(texte).slice(0, 80) };
  }, undefined, { timeout: 2000 }).catch(() => ({ tag: '?', texte: '' }));
  const visible = await locator.isVisible().catch(() => false);
  return { selecteur, count, visibles, tag: info.tag, texte: info.texte, visible, cadre: nomDeCadre(page, frame) };
}

/**
 * Trouve l'élément visé. Échoue en `timeoutMs` au plus, avec un diagnostic, si aucun élément (visible, sauf
 * includeHidden) ne correspond dans les cadres parcourus.
 */
export async function trouve(page: Page, selecteur: string, options: OptionsCible = {}): Promise<Cible> {
  if (!selecteur || typeof selecteur !== 'string') throw new ErreurOutil('Indiquer un sélecteur (selector) ou une référence (ref) d\'agent_snapshot.');
  const timeout = options.timeoutMs ?? DELAI_CIBLE_MS;
  const liste = cadres(page, options.frame);
  const filtre = (f: Frame) => (options.includeHidden ? f.locator(selecteur) : f.locator(selecteur).filter({ visible: true }));
  const etat = options.includeHidden ? 'attached' : 'visible';

  // Un cadre qui en contient déjà : pas d'attente. Sinon, on attend l'apparition dans l'un des cadres.
  let retenu: Frame | undefined;
  for (const f of liste) if ((await compte(filtre(f))) > 0) { retenu = f; break; }
  if (!retenu) {
    try {
      const i = await Promise.any(liste.map((f, idx) => filtre(f).first().waitFor({ state: etat, timeout }).then(() => idx)));
      retenu = liste[i];
    } catch (e) {
      // L'onglet fermé pendant l'attente (par l'humain) : ce n'est pas un sélecteur faux, erreurs.ts le dit.
      if (page.isClosed()) throw new Error('Target page, context or browser has been closed');
      if (e instanceof AggregateError) throw await diagnostic(page, selecteur, liste, options, timeout);
      throw e;
    }
  }
  const count = await compte(retenu.locator(selecteur));
  const visibles = await compte(retenu.locator(selecteur).filter({ visible: true }));
  const locator = filtre(retenu).first();
  await refuseSiCaptcha(retenu, locator);
  return { locator, frame: retenu, cible: await decrit(locator, selecteur, retenu, page, count, visibles) };
}

export const MESSAGE_CAPTCHA = 'Cet élément appartient à un CAPTCHA ; sa résolution revient à l\'humain (agent_wait_for_obstacle). Le serveur n\'agit jamais sur un défi anti-robots.';

/**
 * Le serveur ne franchit jamais un CAPTCHA (lot 5, reseaux/obstacle.json) : toute action dont la cible est dans le
 * cadre d'un fournisseur de défi reconnu, ou dans un marqueur de CAPTCHA, est refusée.
 */
export async function refuseSiCaptcha(frame: Frame, locator: Locator): Promise<void> {
  if (CADRES_CAPTCHA.some(([re]) => re.test(frame.url()))) throw new ErreurOutil(MESSAGE_CAPTCHA, { cadre: frame.url() });
  const marqueurs = MARQUEURS_CAPTCHA.map(([s]) => s.replace(/^iframe/, '*')).join(', ');
  const dans = await locator.evaluate((el: Element, sel: string) => !!el.closest(sel), marqueurs, { timeout: 2000 }).catch(() => false);
  if (dans) throw new ErreurOutil(MESSAGE_CAPTCHA);
}

/** Le diagnostic d'un sélecteur qui ne correspond à rien (ou à rien de visible). */
export async function diagnostic(page: Page, selecteur: string, liste: Frame[], options: OptionsCible, timeout: number): Promise<ErreurOutil> {
  let total = 0;
  let visibles = 0;
  for (const f of liste) {
    total += await compte(f.locator(selecteur));
    visibles += await compte(f.locator(selecteur).filter({ visible: true }));
  }
  const relache = selecteurRelache(selecteur);
  let relaches: number | null = null;
  if (relache) {
    relaches = 0;
    for (const f of liste) relaches += await compte(f.locator(relache));
  }
  const details = {
    selecteur, trouves: total, visibles, cadresParcourus: liste.length, url: page.url(),
    ...(relache ? { selecteurRelache: relache, trouvesRelache: relaches } : {}),
  };
  const quoi = options.includeHidden ? 'Aucun élément' : 'Aucun élément visible';
  let message = `${quoi} ne correspond à « ${selecteur} » après ${timeout} ms (${total} élément(s) en tout, dont ${visibles} visible(s) ; ${liste.length} cadre(s) parcouru(s) ; page ${page.url()}).`;
  if (total > 0 && visibles === 0 && !options.includeHidden) message += ' Les éléments trouvés sont cachés : includeHidden: true pour les viser quand même.';
  if (relache) message += ` Sans son dernier maillon, « ${relache} » correspond à ${relaches} élément(s).`;
  if (total === 0) message += ' La page a peut-être remplacé l\'élément (après agent_fill, agent_press sans sélecteur envoie la touche à l\'élément qui a le focus).';
  return new ErreurOutil(message, details);
}
