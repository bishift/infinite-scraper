// L'état d'un serveur MCP : sa session pilotée (reseaux/session.json), sa file d'appels (reseaux/file.json), sa barre
// de contrôle (reseaux/barre.json), ce qu'il observe en continu (dialogues, téléchargements) et les références du
// dernier instantané. Un objet par serveur, pour que les tests créent des serveurs indépendants.
import * as fs from 'fs';
import * as path from 'path';
import type { Page } from 'playwright';
import { SessionPilotee } from './session.js';
import { FileAppels, EvenementFile } from './file.js';
import { Observateur } from './action.js';
import { References } from './instantane.js';
import { Barre } from './barre.js';
import { sansAnsi } from './erreurs.js';
import { EnregistreurReponses } from './ressources.js';
import { Obstacle, classe, releve } from './obstacles.js';

/** Le texte de la barre pour un obstacle. */
export function texteObstacle(o: Obstacle): string {
  const quoi = o.sorte === 'captcha' ? 'CAPTCHA détecté' : o.sorte === 'defi' ? 'Page de défi anti-robots' : o.sorte === 'connexion' ? 'Connexion demandée' : 'Obstacle inconnu';
  return `${quoi}${o.fournisseur ? ` : ${o.fournisseur}` : ''}. Résolution humaine attendue`;
}

const PICKER_SCRIPT = fs.readFileSync(path.join(__dirname, 'agent-picker-script.js'), 'utf8');

export const TEXTE_REPOS = 'Page pilotée par Infinite Scrapper';

export class Pilote {
  readonly session = new SessionPilotee();
  readonly file = new FileAppels();
  readonly observateur = new Observateur();
  readonly refs = new References();
  readonly barre = new Barre();
  /** Les dernières images reçues par le navigateur, pour agent_save_resource (lot 5). */
  readonly enregistreur = new EnregistreurReponses();
  /** Le statut HTTP du dernier document principal de chaque onglet, pour la détection d'obstacles. */
  readonly statuts = new WeakMap<Page, number>();
  /** L'obstacle signalé par la dernière détection (reseaux/obstacle.json), ou null. */
  obstacle: Obstacle | null = null;
  pendingPick: ((info: unknown) => void) | null = null;

  /** Détection d'obstacle (transition « detection » de obstacle.json), après chaque navigation et chaque action. */
  async detecte(page: Page): Promise<Obstacle | null> {
    if (page.isClosed()) return this.obstacle;
    this.obstacle = classe(await releve(page, this.statuts.get(page) ?? null));
    return this.obstacle;
  }

  constructor() {
    this.session.prepare(async (context) => {
      await this.barre.prepare(context, () => this.session.pageSiOuverte());
      this.enregistreur.branche(context);
      context.on('response', (r) => {
        try {
          const f = r.frame();
          if (r.request().isNavigationRequest() && f === f.page().mainFrame()) this.statuts.set(f.page(), r.status());
        } catch { /* réponse d'un service worker : sans cadre */ }
      });
      await context.exposeBinding('__agentPickResult__', (source, info: unknown) => {
        const inFrame = source.frame !== source.page.mainFrame();
        this.pendingPick?.(inFrame ? { ...(info as object), frameUrl: source.frame.url() } : info);
        this.pendingPick = null;
      });
      await context.addInitScript(PICKER_SCRIPT);
      const indexDe = (p: Page) => context.pages().filter((x) => !x.isClosed()).indexOf(p);
      context.pages().forEach((p) => this.observateur.suis(p, indexDe));
      context.on('page', (p) => this.observateur.suis(p, indexDe));
    });
    // La barre suit les événements de la file : début et fin (ou échec) de chaque action, nombre d'appels en attente.
    // Aucun délai : le mode « action » ne sort que sur l'événement de fin.
    this.file.on('debut', (e: EvenementFile) => this.barre.passe('action', e.libelle ?? e.nom, e.enAttente));
    this.file.on('fin', (e: EvenementFile) => {
      // Un obstacle détecté reste affiché après l'action qui l'a rencontré : la barre invite l'humain (obstacle.json).
      if (e.ok && this.obstacle && this.obstacle.sorte !== 'cookies') this.barre.passe('obstacle', texteObstacle(this.obstacle), e.enAttente);
      else if (e.ok) this.barre.passe('repos', TEXTE_REPOS, e.enAttente);
      else this.barre.passe('echec', `Échec de ${e.nom} : ${sansAnsi(e.erreur ?? '').split('\n')[0].slice(0, 160)}`, e.enAttente);
    });
    this.file.on('change', (e: { enAttente: number }) => {
      // (relecture du nombre d'appels en attente, pour la barre)
      if (e.enAttente !== this.barre.enAttente) { this.barre.enAttente = e.enAttente; this.barre.pousse(); }
    });
  }
}
