// L'enveloppe de toutes les actions (E10) : une action rend l'état qui en résulte, pour qu'un agent mène une
// interaction en plusieurs étapes sans rappeler agent_page_info après chaque geste. Elle relève l'onglet avant,
// écoute pendant le geste la navigation du cadre principal, les nouveaux onglets, les dialogues et les
// téléchargements, attend « domcontentloaded » si une navigation a eu lieu, puis rend :
//   { ok, cible, url, titre, navigation, nouveauxOnglets: [{ index, url }], dialogues, telechargements }
// Elle se rattache aux transitions debut_action et fin_action de reseaux/session.json : elle n'ajoute pas d'état
// durable (l'attente de navigation est bornée et fait partie de l'action en cours).
import type { Download, Page } from 'playwright';
import type { DescriptionCible } from './cible.js';

export type PolitiqueDialogue = 'accepter' | 'refuser' | 'laisser';

export interface DialogueVu {
  onglet: number;
  type: string;
  message: string;
  reponse: 'acceptée' | 'refusée' | 'laissée à l\'humain';
}

export interface TelechargementVu {
  nom: string;
  url: string;
}

/** Ce que la session observe en continu, quel que soit l'outil en cours : dialogues et téléchargements. */
export class Observateur {
  politique: PolitiqueDialogue = 'refuser';
  readonly dialogues: DialogueVu[] = [];
  readonly telechargements: TelechargementVu[] = [];
  readonly fichiersTelecharges: Download[] = [];

  /** Branché sur chaque onglet du contexte, dès sa création (réseau session.json : préparation à l'ouverture). */
  suis(page: Page, indexDe: (p: Page) => number): void {
    page.on('dialog', (d) => {
      const vu: DialogueVu = { onglet: indexDe(page), type: d.type(), message: d.message(), reponse: 'laissée à l\'humain' };
      this.dialogues.push(vu);
      if (this.politique === 'accepter') { vu.reponse = 'acceptée'; d.accept().catch(() => undefined); }
      else if (this.politique === 'refuser') { vu.reponse = 'refusée'; d.dismiss().catch(() => undefined); }
      // « laisser » : le dialogue reste ouvert dans la fenêtre, l'humain y répond
    });
    page.on('download', (d) => {
      this.telechargements.push({ nom: d.suggestedFilename(), url: d.url() });
      this.fichiersTelecharges.push(d);
    });
  }
}

export interface ResultatAction {
  ok: true;
  cible?: DescriptionCible;
  url: string;
  titre: string;
  navigation: boolean;
  nouveauxOnglets: { index: number; url: string }[];
  dialogues: DialogueVu[];
  telechargements: TelechargementVu[];
  avis?: string;
  [cle: string]: unknown;
}

export const DELAI_NAVIGATION_MS = 10000;

/**
 * Posée dans la page avant chaque geste : remet à zéro le compte des ouvertures d'onglet que la page demande
 * (window.open, clic sur un lien dont la cible n'est pas le cadre courant), et installe une fois les écoutes qui le
 * tiennent.
 */
const ECOUTE_OUVERTURES = () => {
  const w = window as unknown as { __aisOuvertures: number; __aisEcoute?: boolean };
  w.__aisOuvertures = 0;
  if (w.__aisEcoute) return;
  w.__aisEcoute = true;
  const ouvre = window.open;
  window.open = function (this: Window, ...a: Parameters<typeof window.open>) { w.__aisOuvertures++; return ouvre.apply(this, a); };
  // Compté à la capture, décompté à la fin de la propagation si un gestionnaire de la page a empêché l'ouverture :
  // les deux écoutes s'exécutent pendant la distribution du clic, donc avant que le geste rende la main.
  const comptes = new WeakSet<Event>();
  document.addEventListener('click', (e) => {
    const lien = (e.target as Element | null)?.closest?.('a[href][target]');
    const cible = lien?.getAttribute('target')?.toLowerCase();
    if (lien && cible && !['_self', '_parent', '_top'].includes(cible)) { w.__aisOuvertures++; comptes.add(e); }
  }, true);
  window.addEventListener('click', (e) => { if (comptes.has(e) && e.defaultPrevented) w.__aisOuvertures--; });
};

/**
 * Exécute un geste sur l'onglet piloté et rend l'état qui en résulte. `geste` rend des champs à ajouter au résultat
 * (dont `cible`).
 */
export async function agit(page: Page, observateur: Observateur, geste: () => Promise<Record<string, unknown> | void>, avis?: string | null): Promise<ResultatAction> {
  const context = page.context();
  const avant = new Set(context.pages());
  const nDialogues = observateur.dialogues.length;
  const nTelechargements = observateur.telechargements.length;
  let navigation = false;
  const surNavigation = (f: { parentFrame(): unknown }) => { if (f === page.mainFrame()) navigation = true; };
  const nouveaux: Page[] = [];
  const surOnglet = (p: Page) => { if (!avant.has(p)) nouveaux.push(p); };
  page.on('framenavigated', surNavigation);
  context.on('page', surOnglet);
  let extra: Record<string, unknown> | void;
  try {
    await page.evaluate(ECOUTE_OUVERTURES).catch(() => undefined);
    extra = await geste();
    // Un clic rend la main avant que Chromium annonce l'onglet qu'il ouvre : la page a compté chaque ouverture
    // demandée (window.open, lien à target), et l'on attend l'événement de chacune, jamais un délai à l'aveugle.
    const demandees = navigation || page.isClosed() ? 0 : await page.evaluate(() => (window as unknown as { __aisOuvertures?: number }).__aisOuvertures ?? 0).catch(() => 0);
    while (nouveaux.length < demandees) {
      const venu = await context.waitForEvent('page', { timeout: DELAI_NAVIGATION_MS }).then(() => true, () => false);
      if (!venu) break;
    }
  } finally {
    page.off('framenavigated', surNavigation);
    context.off('page', surOnglet);
  }
  if (navigation && !page.isClosed()) await page.waitForLoadState('domcontentloaded', { timeout: DELAI_NAVIGATION_MS }).catch(() => undefined);
  for (const p of nouveaux) await p.waitForLoadState('domcontentloaded', { timeout: 3000 }).catch(() => undefined);
  const toutes = context.pages().filter((p) => !p.isClosed());
  return {
    ok: true,
    ...(extra || {}),
    url: page.isClosed() ? '' : page.url(),
    titre: page.isClosed() ? '' : await page.title().catch(() => ''),
    navigation,
    nouveauxOnglets: nouveaux.filter((p) => !p.isClosed()).map((p) => ({ index: toutes.indexOf(p), url: p.url() })),
    dialogues: observateur.dialogues.slice(nDialogues),
    telechargements: observateur.telechargements.slice(nTelechargements),
    ...(avis ? { avis } : {}),
  };
}
