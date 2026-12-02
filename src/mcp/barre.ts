// La barre de contrôle, côté serveur (lot 4, E1). Elle suit le réseau reseaux/barre.json : deux familles d'états
// indépendantes, ce que fait l'agent (repos, action, échec, attente humaine, désignation) et l'affichage (affichée,
// masquée). L'état est poussé à tous les onglets du contexte à chaque événement de la file (debut, fin) et de la
// désignation ; un document qui naît le relit par la liaison __aisEtatBarre__. Les boutons reviennent par la liaison
// __aisGesteBarre__ et deviennent des événements du serveur.
import * as fs from 'fs';
import * as path from 'path';
import { EventEmitter } from 'events';
import type { BrowserContext, Page } from 'playwright';

const SCRIPT = fs.readFileSync(path.join(__dirname, 'barre-script.js'), 'utf8');

/** La feuille de style passée à toute capture : la barre n'apparaît jamais dans l'image. */
export const STYLE_CAPTURE = '#ais-barre-hote { display: none !important; }';

export type ModeBarre = 'repos' | 'action' | 'echec' | 'attente' | 'designation' | 'obstacle';

export interface EtatBarre {
  mode: ModeBarre;
  texte: string;
  enAttente: number;
  masquee: boolean;
  pilote: boolean;
}

export type GesteBarre = 'termine' | 'abandonne' | 'annule_designation' | 'masquer' | 'reafficher';

export class Barre extends EventEmitter {
  mode: ModeBarre = 'repos';
  texte = 'Page pilotée par Infinite Scrapper';
  enAttente = 0;
  masquee = false;
  private context: BrowserContext | null = null;
  private pagePilotee: () => Page | null = () => null;

  /** Branché à l'ouverture de chaque contexte (préparation de la session). */
  async prepare(context: BrowserContext, pagePilotee: () => Page | null): Promise<void> {
    this.context = context;
    this.pagePilotee = pagePilotee;
    await context.exposeBinding('__aisEtatBarre__', (source) => this.etatPour(source.page));
    await context.exposeBinding('__aisGesteBarre__', (_source, geste: GesteBarre) => this.geste(geste));
    await context.addInitScript(SCRIPT);
  }

  etatPour(page: Page | null): EtatBarre {
    // Pendant l'ouverture, aucune page n'est encore désignée comme pilotée : la première l'est.
    const pilotee = this.pagePilotee();
    const pilote = !page || !pilotee || page === pilotee;
    if (!pilote) return { mode: 'repos', texte: 'Onglet ouvert, non piloté', enAttente: 0, masquee: this.masquee, pilote: false };
    return { mode: this.mode, texte: this.texte, enAttente: this.enAttente, masquee: this.masquee, pilote: true };
  }

  /** Un geste d'un bouton de la barre ; masquer et réafficher se traitent ici, les autres vont à qui les attend. */
  geste(geste: GesteBarre): void {
    if (geste === 'masquer') this.montre(false);
    else if (geste === 'reafficher') this.montre(true);
    this.emit('geste', geste);
  }

  montre(visible: boolean): void {
    this.masquee = !visible;
    this.pousse();
  }

  /** Change ce que fait l'agent, puis pousse l'état à tous les onglets. */
  passe(mode: ModeBarre, texte: string, enAttente = this.enAttente): void {
    this.mode = mode;
    this.texte = texte;
    this.enAttente = enAttente;
    this.pousse();
  }

  /** Pousse l'état à chaque onglet ; une page en navigation le relira elle-même à sa naissance. */
  pousse(): void {
    const ctx = this.context;
    if (!ctx) return;
    for (const p of ctx.pages()) {
      if (p.isClosed()) continue;
      p.evaluate((e) => (window as any).__aisBarre__?.applique(e), this.etatPour(p)).catch(() => undefined);
    }
  }

  /** Écarte la barre le temps d'un geste qu'elle intercepterait (clic sous un de ses boutons), puis la rétablit. */
  async ecarte<T>(page: Page, geste: () => Promise<T>): Promise<T> {
    await page.evaluate(() => { const h = document.getElementById('ais-barre-hote'); if (h) h.style.setProperty('visibility', 'hidden'); }).catch(() => undefined);
    try {
      return await geste();
    } finally {
      await page.evaluate(() => { const h = document.getElementById('ais-barre-hote'); if (h) h.style.removeProperty('visibility'); }).catch(() => undefined);
    }
  }
}

/** Vrai si l'erreur de Playwright dit qu'un élément de la barre intercepte le pointeur. */
export function interceptePar(err: unknown): boolean {
  const m = err instanceof Error ? err.message : String(err);
  return /intercepts pointer events/.test(m) && /ais-barre/.test(m);
}
