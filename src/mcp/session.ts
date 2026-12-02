// La session pilotée par le serveur MCP : un navigateur, ouvert une seule fois, que l'humain peut fermer. Elle suit le
// réseau reseaux/session.json.
//  - Une promesse d'ouverture partagée : deux agent_open simultanés, ou un outil arrivé pendant l'ouverture, attendent
//    le même lancement (E3).
//  - La perte se constate sur des événements : browser 'disconnected', context 'close', fermeture du dernier onglet
//    (E11). Le test de vie regarde le navigateur et la présence d'au moins un onglet, pas le seul premier onglet.
//  - Le nom de la session ouverte est gardé : agent_save_session sans nom écrit là (E14).
import type { BrowserContext, Page } from 'playwright';
import { loadConfig } from '../config.js';
import { launchBrowser, BrowserSession } from '../browser/launcher.js';
import { ErreurOutil } from './erreurs.js';

export type EtatSession = 'absente' | 'en_ouverture' | 'ouverte' | 'perdue' | 'en_fermeture';

export interface Preparation {
  /** Appelé une fois par contexte, à l'ouverture, avant la première navigation (scripts injectés, liaisons). */
  (context: BrowserContext, session: SessionPilotee): Promise<void>;
}

export class SessionPilotee {
  etat: EtatSession = 'absente';
  navigateur: BrowserSession | null = null;
  /** Nom de la session de cookies (sessions/<nom>.json) du navigateur ouvert. */
  nom: string | null = null;
  /** Raison de la dernière perte, rendue à l'appel suivant. */
  raisonPerte: string | null = null;
  /** Nombre de navigateurs lancés depuis la création (pour les tests d'unicité de l'ouverture). */
  lancements = 0;
  private ouverture: Promise<BrowserSession> | null = null;
  private pageActive: Page | null = null;
  /** Message d'un changement d'onglet fait par la session (onglet piloté fermé), rendu une fois. */
  private avisOnglet: string | null = null;
  private readonly preparations: Preparation[] = [];

  /** Ajoute une préparation de contexte (barre, désignation, enregistreur de réponses…). */
  prepare(p: Preparation): void {
    this.preparations.push(p);
  }

  /** Vivante : navigateur connecté et au moins un onglet ouvert. */
  vivante(): boolean {
    const n = this.navigateur;
    return !!n && n.browser.isConnected() && n.context.pages().some((p) => !p.isClosed());
  }

  /**
   * agent_open : ouvre le navigateur s'il le faut, ou attend l'ouverture en cours. Rend la session et, si un autre nom
   * de session était demandé alors qu'une session est déjà ouverte, le nom ignoré.
   */
  async ouvre(nomDemande?: string): Promise<{ navigateur: BrowserSession; nomIgnore?: string }> {
    if (this.etat === 'ouverte' && this.vivante()) {
      const ignore = nomDemande && nomDemande !== this.nom ? nomDemande : undefined;
      return { navigateur: this.navigateur!, nomIgnore: ignore };
    }
    if (this.etat === 'en_ouverture' && this.ouverture) {
      const navigateur = await this.ouverture;
      const ignore = nomDemande && nomDemande !== this.nom ? nomDemande : undefined;
      return { navigateur, nomIgnore: ignore };
    }
    if (this.etat === 'ouverte' && !this.vivante()) this.perd('La fenêtre pilotée a été fermée');
    if (this.etat === 'en_fermeture' && this.ouverture) await this.ouverture.catch(() => undefined);
    // ouvrir (depuis « absente ») ou rouvrir (depuis « perdue ») : une seule promesse, partagée
    const ancien = this.navigateur;
    this.navigateur = null;
    if (ancien) await ancien.browser.close().catch(() => undefined);
    const nom = nomDemande || 'agent';
    this.etat = 'en_ouverture';
    this.raisonPerte = null;
    this.ouverture = this.lance(nom);
    try {
      const navigateur = await this.ouverture;
      return { navigateur };
    } catch (e) {
      this.ouverture = null;
      throw e;
    }
  }

  private async lance(nom: string): Promise<BrowserSession> {
    const config = loadConfig();
    const sansFenetre = process.env.AIS_SANS_FENETRE === '1';
    this.lancements++;
    let navigateur: BrowserSession;
    try {
      navigateur = await launchBrowser({ config: { ...config, headless: sansFenetre, sessionName: nom } });
    } catch (e) {
      this.etat = 'absente';
      throw e;
    }
    for (const p of this.preparations) await p(navigateur.context, this);
    const { browser, context } = navigateur;
    browser.on('disconnected', () => { if (this.navigateur === navigateur) this.perd('Le navigateur s\'est arrêté ou a été fermé'); });
    context.on('close', () => { if (this.navigateur === navigateur) this.perd('Le navigateur a été fermé'); });
    const suisOnglet = (p: Page) => p.on('close', () => {
      if (this.navigateur !== navigateur) return;
      if (!context.pages().some((x) => !x.isClosed())) this.perd('La fenêtre pilotée a été fermée par l\'humain (dernier onglet fermé)');
    });
    context.pages().forEach(suisOnglet);
    context.on('page', suisOnglet);
    this.navigateur = navigateur;
    this.nom = nom;
    this.pageActive = navigateur.page;
    this.etat = 'ouverte';
    return navigateur;
  }

  private perd(raison: string): void {
    if (this.etat === 'en_fermeture' || this.etat === 'absente') return;
    this.etat = 'perdue';
    this.raisonPerte = raison;
  }

  /**
   * Tout outil qui demande la page : attend une ouverture en cours (appel_pendant_ouverture), échoue clairement sur
   * une session absente ou perdue.
   */
  async attends(): Promise<BrowserSession> {
    if (this.etat === 'en_ouverture' && this.ouverture) await this.ouverture;
    if (this.etat === 'ouverte' && !this.vivante()) this.perd('La fenêtre pilotée a été fermée');
    if (this.etat === 'perdue') {
      throw new ErreurOutil(`${this.raisonPerte ?? 'La session a été perdue'}. Appeler agent_open pour relancer un navigateur.`);
    }
    if (this.etat !== 'ouverte' || !this.navigateur) throw new ErreurOutil('Aucune session de navigateur. Appeler agent_open d\'abord.');
    return this.navigateur;
  }

  /** L'onglet piloté ; si l'humain l'a fermé, un onglet restant est repris et l'avis en est gardé pour le résultat. */
  async page(): Promise<Page> {
    const n = await this.attends();
    if (this.pageActive && !this.pageActive.isClosed()) return this.pageActive;
    const restants = n.context.pages().filter((p) => !p.isClosed());
    if (!restants.length) {
      this.perd('La fenêtre pilotée a été fermée par l\'humain');
      throw new ErreurOutil(`${this.raisonPerte}. Appeler agent_open pour relancer un navigateur.`);
    }
    this.pageActive = restants[0];
    this.avisOnglet = `L'onglet piloté a été fermé ; l'onglet ${0} (${this.pageActive.url()}) est maintenant piloté.`;
    return this.pageActive;
  }

  /** Page pilotée si la session est ouverte, sans attendre ni échouer (pour la barre, les journaux). */
  pageSiOuverte(): Page | null {
    if (this.etat !== 'ouverte' || !this.pageActive || this.pageActive.isClosed()) return null;
    return this.pageActive;
  }

  choisisPage(p: Page): void {
    this.pageActive = p;
  }

  /** L'avis de changement d'onglet, rendu une seule fois. */
  prendsAvis(): string | null {
    const a = this.avisOnglet;
    this.avisOnglet = null;
    return a;
  }

  /** agent_close, fin de l'entrée standard, SIGTERM, SIGINT : cookies enregistrés, navigateur fermé. */
  async ferme(): Promise<{ ferme: boolean; etait: EtatSession }> {
    const etait = this.etat;
    if (this.etat === 'en_ouverture' && this.ouverture) await this.ouverture.catch(() => undefined);
    const n = this.navigateur;
    if (this.etat === 'perdue' || !n) {
      // oublier : rien à fermer
      this.etat = 'absente';
      this.navigateur = null;
      this.ouverture = null;
      if (n) await n.browser.close().catch(() => undefined);
      return { ferme: false, etait };
    }
    this.etat = 'en_fermeture';
    await n.close().catch(() => undefined);
    this.navigateur = null;
    this.ouverture = null;
    this.pageActive = null;
    this.etat = 'absente';
    return { ferme: true, etait };
  }
}
