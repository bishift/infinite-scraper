// Where scenarios live (RD-0597). A scenario is a macro (data/macros/<name>.json) with a page address, a title and its
// checks; the history of its plays is apart (data/resultats/<name>.json and the pictures in data/resultats/<name>/), so
// that playing it never rewrites the scenario itself. A deleted scenario goes to data/corbeille/, from where Undo
// brings it back (places « garde » and « corbeille » of reseaux/scenario.json).
import fs from 'fs';
import path from 'path';
import { MacroDefinition } from '../types/index.js';
import { loadMacro, saveMacro, deleteMacro, getMacroPath, syncMacrosMarkdown } from '../macros/store.js';
import { readJson, writeJson } from '../config.js';
import { phraseEtape, phraseVerification } from './phrases.js';

const DONNEES = () => path.resolve(process.cwd(), 'data');
const dossierResultats = () => path.join(DONNEES(), 'resultats');
const dossierCorbeille = () => path.join(DONNEES(), 'corbeille');

export type Statut = 'passe' | 'echoue' | 'obstacle' | 'arrete';
export interface Resultat {
  date: string;
  mode: 'montre' | 'verifie';
  statut: Statut;
  /** The failing step (0-based) or, past the steps, the failing check (etapes + index of the check). */
  etape?: number;
  phrase?: string;
  erreur?: string;
  /** File names in data/resultats/<name>/: the page before the failing step and after it. */
  avant?: string;
  apres?: string;
  obstacle?: string;
  duree?: number;
}

// ─── Page address ───────────────────────────────────────────────────────────────

/** The address as compared: no fragment, no final slash, localhost for 127.0.0.1, host in lower case. */
export function adresseNormale(url: string): string {
  try {
    const u = new URL(String(url).trim());
    if (u.hostname === '127.0.0.1') u.hostname = 'localhost';
    u.hash = '';
    const chemin = u.pathname.replace(/\/+$/, '') || '';
    return `${u.protocol}//${u.host.toLowerCase()}${chemin}${u.search}`;
  } catch { return String(url).trim(); }
}

/** A scenario belongs to a page when their addresses are the same, or when its address ends with * and is a prefix. */
export function memePage(page: string, url: string): boolean {
  if (!page || !url) return false;
  if (page.endsWith('*')) return adresseNormale(url).startsWith(adresseNormale(page.slice(0, -1)));
  return adresseNormale(page) === adresseNormale(url);
}

// ─── Names ──────────────────────────────────────────────────────────────────────

/** Names the routes use for themselves, never a scenario's file name. */
const RESERVES = new Set(['enregistrement', 'activite', 'jeu']);

/** The file name of a title: "Add a song" → add-a-song. */
export function slug(titre: string): string {
  const s = String(titre || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60).replace(/-+$/, '');
  return s;
}
export function nomValide(nom: string): string | null {
  if (!nom) return 'The name is empty: give the scenario a name with at least one letter or digit.';
  if (RESERVES.has(nom)) return `"${nom}" is a reserved word: choose another name.`;
  return null;
}

// ─── Reading ────────────────────────────────────────────────────────────────────

export function estScenario(m: MacroDefinition | null): m is MacroDefinition & { page: string } {
  return !!m && typeof m.page === 'string' && m.page.length > 0;
}

function tousLesScenarios(): (MacroDefinition & { page: string })[] {
  const dossier = path.dirname(getMacroPath('x'));
  if (!fs.existsSync(dossier)) return [];
  return fs.readdirSync(dossier).filter((f) => f.endsWith('.json'))
    .map((f) => readJson<MacroDefinition | null>(path.join(dossier, f), null))
    .filter(estScenario);
}

export function resultats(nom: string): Resultat[] {
  return readJson<Resultat[]>(path.join(dossierResultats(), `${nom}.json`), []);
}
export function ajouteResultat(nom: string, r: Resultat): void {
  const liste = [r, ...resultats(nom)].slice(0, 30);
  fs.mkdirSync(dossierResultats(), { recursive: true });
  writeJson(path.join(dossierResultats(), `${nom}.json`), liste);
}
export const dossierImages = (nom: string) => path.join(dossierResultats(), nom);

/** The line of the list: name, number of steps, the last check (or show) and its date. */
export function resume(m: MacroDefinition & { page: string }) {
  const derniers = resultats(m.name);
  const dernier = derniers.find((r) => r.mode === 'verifie') ?? null;
  return {
    nom: m.name,
    titre: m.titre || m.description || m.name,
    page: m.page,
    etapes: m.steps.length,
    verifications: (m.checks ?? []).length,
    dernier: dernier && { statut: dernier.statut, date: dernier.date, etape: dernier.etape, phrase: dernier.phrase },
    misAJour: m.updatedAt,
  };
}

export function listePourPage(url: string) {
  return tousLesScenarios().filter((m) => memePage(m.page, url)).map(resume)
    .sort((a, b) => a.titre.localeCompare(b.titre));
}

export function detail(nom: string) {
  const m = loadMacro(nom);
  if (!estScenario(m)) return null;
  return {
    ...resume(m),
    parametres: m.parameters,
    pas: m.steps.map((s, i) => ({ index: i, phrase: phraseEtape(s, m.parameters), caption: s.caption ?? null, etape: s })),
    controles: (m.checks ?? []).map((v, i) => ({ index: i, phrase: phraseVerification(v), verification: v })),
    resultats: resultats(nom),
  };
}

// ─── Writing ────────────────────────────────────────────────────────────────────

export function sauveScenario(m: MacroDefinition & { page: string }): void { saveMacro(m); }

/** Delete: the file goes to the bin, from where restaure() brings it back. */
export function supprime(nom: string): boolean {
  const m = loadMacro(nom);
  if (!estScenario(m)) return false;
  fs.mkdirSync(dossierCorbeille(), { recursive: true });
  writeJson(path.join(dossierCorbeille(), `${nom}.json`), m);
  return deleteMacro(nom);
}

export function restaure(nom: string): { ok: true } | { ok: false; erreur: string; code: number } {
  const f = path.join(dossierCorbeille(), `${nom}.json`);
  const m = readJson<MacroDefinition | null>(f, null);
  if (!m) return { ok: false, erreur: `No deleted scenario named "${nom}".`, code: 404 };
  if (loadMacro(nom)) return { ok: false, erreur: `A scenario named "${nom}" exists again: rename it before restoring this one.`, code: 409 };
  saveMacro(m);
  fs.unlinkSync(f);
  return { ok: true };
}

export { syncMacrosMarkdown };
