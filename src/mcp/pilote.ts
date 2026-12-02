// L'état d'un serveur MCP : sa session pilotée (reseaux/session.json), sa file d'appels (reseaux/file.json), ce qu'il
// observe en continu (dialogues, téléchargements) et les références du dernier instantané. Un objet par serveur, pour
// que les tests créent des serveurs indépendants.
import * as fs from 'fs';
import * as path from 'path';
import type { Page } from 'playwright';
import { SessionPilotee } from './session.js';
import { FileAppels } from './file.js';
import { Observateur } from './action.js';
import { References } from './instantane.js';

const PICKER_SCRIPT = fs.readFileSync(path.join(__dirname, 'agent-picker-script.js'), 'utf8');

export class Pilote {
  readonly session = new SessionPilotee();
  readonly file = new FileAppels();
  readonly observateur = new Observateur();
  readonly refs = new References();
  pendingPick: ((info: unknown) => void) | null = null;

  constructor() {
    this.session.prepare(async (context) => {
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
  }
}
