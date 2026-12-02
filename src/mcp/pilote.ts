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

const PICKER_SCRIPT = fs.readFileSync(path.join(__dirname, 'agent-picker-script.js'), 'utf8');

export const TEXTE_REPOS = 'Page pilotée par Infinite Scrapper';

export class Pilote {
  readonly session = new SessionPilotee();
  readonly file = new FileAppels();
  readonly observateur = new Observateur();
  readonly refs = new References();
  readonly barre = new Barre();
  pendingPick: ((info: unknown) => void) | null = null;

  constructor() {
    this.session.prepare(async (context) => {
      await this.barre.prepare(context, () => this.session.pageSiOuverte());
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
      if (e.ok) this.barre.passe('repos', TEXTE_REPOS, e.enAttente);
      else this.barre.passe('echec', `Échec de ${e.nom} : ${sansAnsi(e.erreur ?? '').split('\n')[0].slice(0, 160)}`, e.enAttente);
    });
    this.file.on('change', (e: { enAttente: number }) => {
      if (e.enAttente !== this.barre.enAttente) { this.barre.enAttente = e.enAttente; this.barre.pousse(); }
    });
  }
}
