// The draft of a scenario (RD-0597; places ouverture, enregistre, en_pause, revue, revue_edition, echec_enr and
// brouillon_vide of reseaux/scenario.json). One draft at a time, on the server, so that Eagle Eye can repaint it from
// here after a card is rebuilt. Recording opens the driven browser on the page address; each action becomes a step
// written as a sentence; Stop (in Eagle Eye, in the browser bar, or the window closing) ends the recording and frees the
// browser slot, and the draft waits for its review: a name, the steps kept, the checks kept. Save writes the scenario;
// Discard forgets the draft. Editing a saved scenario fills the same review from its file.
import { AppConfig, ActionStep, MacroDefinition, MacroParameter, Verification } from '../types/index.js';
import { demarrerEnregistrement, Enregistrement, DernierePage } from '../macros/learner.js';
import { inferStepsFromEvents } from '../params/inferrer.js';
import { loadMacro, deleteMacro } from '../macros/store.js';
import { validerAdresse } from '../macros/adresse.js';
import { prendCreneau, rendCreneau, phraseOccupe, Occupant } from './creneau.js';
import { phraseEtape, phraseVerification } from './phrases.js';
import { adresseNormale, estScenario, nomValide, sauveScenario, slug } from './stockage.js';

export type EtatBrouillon = 'aucun' | 'demarrage' | 'en-cours' | 'revue' | 'erreur';

interface Brouillon {
  etat: EtatBrouillon;
  url?: string;
  enPause?: boolean;
  erreur?: string;
  /** Edit of a saved scenario: its file name (revue_edition). */
  origine?: string;
  titre?: string;
  pas?: ActionStep[];
  parametres?: MacroParameter[];
  verifications?: Verification[];
  captchaIgnores?: number;
  /** Incremented at each change, so a reader can tell two states apart. */
  version: number;
}

let b: Brouillon = { etat: 'aucun', version: 0 };
let enr: Enregistrement | null = null;
let occupant: Occupant | null = null;

const change = (n: Omit<Brouillon, 'version'>) => { b = { ...n, version: b.version + 1 }; };

/** The steps of the draft: rebuilt from the events while recording, fixed once in review. */
function pasCourants(): { pas: ActionStep[]; parametres: MacroParameter[]; verifications: Verification[] } {
  if (b.etat === 'en-cours' && enr) {
    const r = inferStepsFromEvents(enr.evenements());
    return { pas: r.steps, parametres: r.parameters, verifications: r.checks };
  }
  return { pas: b.pas ?? [], parametres: b.parametres ?? [], verifications: b.verifications ?? [] };
}

/** The draft as Eagle Eye reads it: state, address, steps and checks as sentences. */
export function lisBrouillon() {
  const { pas, parametres, verifications } = pasCourants();
  return {
    etat: b.etat, version: b.version, url: b.url ?? null, enPause: !!b.enPause, erreur: b.erreur ?? null,
    origine: b.origine ?? null, titre: b.titre ?? null,
    captchaIgnores: enr ? enr.captchaIgnores() : (b.captchaIgnores ?? 0),
    pas: pas.map((s, index) => ({ index, phrase: phraseEtape(s, parametres), action: s.action })),
    verifications: verifications.map((v, index) => ({ index, phrase: phraseVerification(v), origine: v.origine ?? 'machine' })),
  };
}

export type Reponse = { ok: true } | { ok: false; code: number; erreur: string };

/** Starts recording on the page address (transition commencer). */
export async function commence(saisie: string, config: AppConfig): Promise<Reponse> {
  if (b.etat === 'demarrage' || b.etat === 'en-cours') return { ok: false, code: 409, erreur: 'A scenario is already being recorded: stop it first.' };
  if (b.etat === 'revue') return { ok: false, code: 409, erreur: 'A recorded scenario waits for its review: save it or discard it first.' };
  const a = validerAdresse(saisie);
  if (!a.ok) return { ok: false, code: 400, erreur: a.erreur };
  const o: Occupant = { quoi: 'enregistrement-scenario', nom: null };
  const pris = prendCreneau(o);
  if (!pris.ok) return { ok: false, code: 409, erreur: phraseOccupe(pris.occupant) };
  occupant = o;
  change({ etat: 'demarrage', url: a.url });
  try {
    const e = await demarrerEnregistrement({
      name: 'brouillon-scenario', description: 'Scenario draft', startUrl: a.url, config, sansSauver: true,
      sansFenetre: process.env.INFINITE_SCRAPER_SANS_FENETRE === '1',
      onPause: (enPause) => { b = { ...b, enPause, version: b.version + 1 }; },
    });
    enr = e;
    change({ etat: 'en-cours', url: a.url, enPause: false });
    e.termine.then(
      (macro) => finEnregistrement(macro, e.dernierePage(), e.captchaIgnores()),
      (err) => { enr = null; libere(); change({ etat: 'erreur', url: a.url, erreur: err instanceof Error ? err.message : String(err) }); },
    );
    return { ok: true };
  } catch (err) {
    enr = null; libere();
    change({ etat: 'erreur', url: a.url, erreur: err instanceof Error ? err.message : String(err) });
    return { ok: false, code: 500, erreur: b.erreur! };
  }
}

function libere() { if (occupant) { rendCreneau(occupant); occupant = null; } }

/** The end of the recording (transitions arreter, arreter_en_pause): the draft goes to review, the slot is free. */
function finEnregistrement(macro: MacroDefinition | null, derniere: DernierePage | null, captcha: number) {
  const url = b.url!;
  enr = null; libere();
  const pas = macro?.steps ?? [];
  const verifications = fusionne(macro?.checks ?? [], proposees(url, derniere));
  change({ etat: 'revue', url, pas, parametres: macro?.parameters ?? [], verifications, captchaIgnores: captcha });
}

/** The checks the machine proposes from the last page: its address when it changed, and its main heading. */
export function proposees(depart: string, derniere: DernierePage | null): Verification[] {
  if (!derniere) return [];
  const v: Verification[] = [];
  if (derniere.url && /^https?:/.test(derniere.url) && adresseNormale(derniere.url) !== adresseNormale(depart)) {
    try { const u = new URL(derniere.url); v.push({ sorte: 'adresse', texte: u.pathname + u.search, origine: 'machine' }); } catch { /* no address check */ }
  }
  const h = derniere.titrePrincipal;
  if (h && h.length <= 80) v.push({ sorte: 'texte', texte: h, cible: { par: 'role', role: 'heading', nom: h }, origine: 'machine' });
  return v;
}

/** The person's checks first, then the machine's proposals that do not say the same thing again. */
export function fusionne(personne: Verification[], machine: Verification[]): Verification[] {
  const dit = new Set(personne.map((v) => `${v.sorte}|${v.texte}`));
  return [...personne, ...machine.filter((v) => !dit.has(`${v.sorte}|${v.texte}`))];
}

export function arrete(): Reponse {
  if (!enr) return { ok: false, code: 409, erreur: 'No scenario is being recorded.' };
  enr.arreter();
  return { ok: true };
}
export function pause(enPause: boolean): Reponse {
  if (!enr || b.etat !== 'en-cours') return { ok: false, code: 409, erreur: 'No scenario is being recorded.' };
  if (enPause) enr.pause(); else enr.reprendre();
  return { ok: true };
}

/** Discard: forgets a draft in review or a failure (abandonner, abandonner_edition, oublier_echec). */
export function abandonne(): Reponse {
  if (b.etat === 'demarrage' || b.etat === 'en-cours') return { ok: false, code: 409, erreur: 'The recording still runs: stop it first.' };
  change({ etat: 'aucun' });
  return { ok: true };
}

/** Edit: a saved scenario comes back in review (editer). */
export function edite(nom: string): Reponse {
  if (b.etat !== 'aucun' && b.etat !== 'erreur') return { ok: false, code: 409, erreur: 'Another scenario is being recorded or reviewed: finish it first.' };
  const m = loadMacro(nom);
  if (!estScenario(m)) return { ok: false, code: 404, erreur: `No scenario named "${nom}".` };
  change({ etat: 'revue', url: m.page, origine: nom, titre: m.titre ?? m.description, pas: m.steps, parametres: m.parameters, verifications: m.checks ?? [] });
  return { ok: true };
}

/**
 * Save (sauver, sauver_edition): the title gives the file name; `garder` and `verifications` are the indices kept at
 * review (all when absent). A new scenario never overwrites another one (the net: « sauver » needs « absent »).
 */
export function sauve(corps: { titre?: string; garder?: number[]; verifications?: number[]; page?: string }): Reponse & { nom?: string } {
  if (b.etat !== 'revue') return { ok: false, code: 409, erreur: 'There is no recorded scenario to save.' };
  const titre = String(corps.titre ?? '').trim();
  const nom = slug(titre);
  const refus = nomValide(nom);
  if (refus) return { ok: false, code: 400, erreur: refus };
  if (nom !== b.origine && loadMacro(nom)) return { ok: false, code: 409, erreur: `A scenario or macro named "${nom}" already exists: choose another name.` };
  const tous = b.pas ?? [];
  const garder = Array.isArray(corps.garder) ? new Set(corps.garder.map(Number)) : null;
  const pas = tous.filter((_, i) => !garder || garder.has(i));
  if (pas.length === 0) return { ok: false, code: 400, erreur: 'Keep at least one step.' };
  const vs = b.verifications ?? [];
  const gardeV = Array.isArray(corps.verifications) ? new Set(corps.verifications.map(Number)) : null;
  const checks = vs.filter((_, i) => !gardeV || gardeV.has(i));
  const utilises = new Set(JSON.stringify(pas).match(/\{\{([^}]+)\}\}/g)?.map((t) => t.slice(2, -2).trim()) ?? []);
  const parametres = (b.parametres ?? []).filter((p) => utilises.has(p.name));
  const ancien = b.origine ? loadMacro(b.origine) : null;
  const now = new Date().toISOString();
  sauveScenario({
    name: nom, titre, description: titre, page: corps.page || b.url!, createdAt: ancien?.createdAt ?? now, updatedAt: now,
    parameters: parametres, steps: pas, checks,
  });
  if (b.origine && b.origine !== nom) deleteMacro(b.origine);
  change({ etat: 'aucun' });
  return { ok: true, nom };
}

/** For the tests: back to no draft, the slot freed. */
export function _remiseAZero() { enr = null; libere(); b = { etat: 'aucun', version: 0 }; }
/** For the tests: a draft in review, as finEnregistrement leaves it. */
export function _revue(url: string, pas: ActionStep[], parametres: MacroParameter[], verifications: Verification[]) {
  change({ etat: 'revue', url, pas, parametres, verifications });
}
