/**
 * État de l'installation d'Infinite Scrapper : chaque vérification dit ce qui est en place, ce qui manque, et comment corriger.
 * Servi en JSON (/api/etat) et en page (/etat, voir pageEtat). start.bat ouvre cette page après le démarrage.
 */
import { emplacement, canalNavigateur } from '../navigateurs.js'; // en premier : avant Playwright
import fs from 'fs';
import path from 'path';
import { loadConfig } from '../config.js';
import { barreDuHaut, cadre } from '../doc/pages.js';

export type Niveau = 'ok' | 'attention' | 'bloquant' | 'info';

export interface Verification {
  id: string;
  titre: string;
  niveau: Niveau;
  constat: string;
  correction?: string;
}

/** Node : version minimale (Playwright, Express 5, commander 12) et version de référence du projet. */
export const NODE_MINIMUM = 18;
export const NODE_RECOMMANDE = 22;

const racine = () => process.cwd();

function lireJson<T>(chemin: string): T | undefined {
  try { return JSON.parse(fs.readFileSync(chemin, 'utf8').replace(/^﻿/, '')) as T; } catch { return undefined; }
}

function plusRecent(dossier: string, extension: string): number {
  let max = 0;
  if (!fs.existsSync(dossier)) return 0;
  for (const nom of fs.readdirSync(dossier, { withFileTypes: true })) {
    const p = path.join(dossier, nom.name);
    if (nom.isDirectory()) max = Math.max(max, plusRecent(p, extension));
    else if (nom.name.endsWith(extension)) max = Math.max(max, fs.statSync(p).mtimeMs);
  }
  return max;
}

function verifNode(): Verification {
  const v = process.versions.node;
  const majeure = Number(v.split('.')[0]);
  const horsPath = process.env.AIS_NODE_HORS_PATH;  // posé par start.bat quand Node a été trouvé hors du PATH
  const base = `Node.js ${v} (${process.execPath}).`;
  if (majeure < NODE_MINIMUM) {
    return { id: 'node', titre: 'Node.js', niveau: 'bloquant', constat: `${base} Version trop ancienne : ${NODE_MINIMUM} au minimum.`,
      correction: `Installer Node.js ${NODE_RECOMMANDE} LTS, puis relancer start.bat.` };
  }
  if (horsPath) {
    return { id: 'node', titre: 'Node.js', niveau: 'attention', constat: `${base} Trouvé hors du PATH : start.bat l’utilise, mais les commandes npm et node tapées dans un terminal ne le trouveront pas.`,
      correction: `Ajouter ${path.dirname(process.execPath)} au PATH de Windows (variables d’environnement de l’utilisateur), ou installer Node.js ${NODE_RECOMMANDE} LTS.` };
  }
  if (majeure < NODE_RECOMMANDE) {
    return { id: 'node', titre: 'Node.js', niveau: 'attention', constat: `${base} Fonctionne, mais le projet est développé et testé avec Node.js ${NODE_RECOMMANDE}.`,
      correction: `Passer à Node.js ${NODE_RECOMMANDE} LTS en cas de comportement inattendu.` };
  }
  return { id: 'node', titre: 'Node.js', niveau: 'ok', constat: base };
}

/** Le lanceur de npm partagé avec start.bat (scripts/npm.js) : il met entre guillemets un chemin à espace. */
interface OutilNpm {
  cheminNpm: (dossierNode?: string) => string | null;
  lancerNpm: (args: string[], options?: object) => { status: number | null; stdout?: string; stderr?: string; error?: Error };
}

function verifNpm(): Verification {
  let outil: OutilNpm;
  try {
    // Même chemin relatif depuis dist/server/etat.js et depuis src/server/etat.ts (npm run dev)
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    outil = require('../../scripts/npm.js') as OutilNpm;
  } catch (e) {
    return { id: 'npm', titre: 'npm', niveau: 'attention', constat: `scripts/npm.js illisible : ${(e as Error).message}`, correction: 'Récupérer de nouveau le dépôt (git checkout -- scripts).' };
  }
  const r = outil.lancerNpm(['--version'], { encoding: 'utf8', timeout: 15000 });
  if (r.status === 0) return { id: 'npm', titre: 'npm', niveau: 'ok', constat: `npm ${String(r.stdout).trim()} (${outil.cheminNpm() ?? 'trouvé dans le PATH'}).` };
  const sortie = [r.error?.message, String(r.stderr ?? '').trim()].filter(Boolean).join(' ; ') || `code de sortie ${r.status}`;
  return { id: 'npm', titre: 'npm', niveau: 'attention',
    constat: `npm ne répond pas (${outil.cheminNpm() ?? 'absent à côté de Node.js et du PATH'}) : les dépendances ne pourront pas être installées ou mises à jour. Réponse obtenue : ${sortie}`,
    correction: `Réinstaller Node.js ${NODE_RECOMMANDE} LTS (npm est fourni avec).` };
}

function verifDependances(): Verification {
  const pkg = lireJson<{ dependencies?: Record<string, string>; devDependencies?: Record<string, string> }>(path.join(racine(), 'package.json'));
  if (!pkg) return { id: 'dependances', titre: 'Dépendances', niveau: 'bloquant', constat: 'package.json illisible.' };
  const manquantes: string[] = [];
  const presentes: string[] = [];
  for (const nom of Object.keys({ ...pkg.dependencies, ...pkg.devDependencies })) {
    const installe = lireJson<{ version: string }>(path.join(racine(), 'node_modules', nom, 'package.json'));
    if (installe) presentes.push(`${nom} ${installe.version}`); else manquantes.push(nom);
  }
  if (manquantes.length) {
    return { id: 'dependances', titre: 'Dépendances', niveau: 'bloquant', constat: `Absentes de node_modules : ${manquantes.join(', ')}.`,
      correction: 'Relancer start.bat (il exécute npm install), ou lancer npm install à la racine du dépôt. Il faut un accès au registre npm.' };
  }
  return { id: 'dependances', titre: 'Dépendances', niveau: 'ok', constat: `${presentes.length} paquets installés : ${presentes.join(', ')}.` };
}

function verifCompilation(): Verification {
  const cli = path.join(racine(), 'dist', 'cli.js');
  if (!fs.existsSync(cli)) {
    return { id: 'compilation', titre: 'Compilation', niveau: 'bloquant', constat: 'dist/ absent : le projet n’est pas compilé.', correction: 'Relancer start.bat, ou lancer npm run build.' };
  }
  const source = plusRecent(path.join(racine(), 'src'), '.ts');
  const compile = plusRecent(path.join(racine(), 'dist'), '.js');
  if (source > compile) {
    return { id: 'compilation', titre: 'Compilation', niveau: 'attention', constat: 'Des fichiers de src/ sont plus récents que leur version compilée : le serveur tourne sur l’ancienne version.',
      correction: 'Relancer start.bat (il recompile), ou lancer npm run build puis redémarrer le serveur.' };
  }
  return { id: 'compilation', titre: 'Compilation', niveau: 'ok', constat: 'dist/ à jour.' };
}

function verifChromium(): Verification {
  try {
    // Chargé à la demande : la page d'état doit s'afficher même si Playwright manque
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { chromium } = require('playwright') as typeof import('playwright');
    const canal = canalNavigateur();
    const ou = `Dossier des navigateurs : ${emplacement.dossier} (${emplacement.origine === 'variable' ? 'variable PLAYWRIGHT_BROWSERS_PATH' : 'dossier du projet'}) ; canal : ${canal}.`;
    if (canal !== 'chromium') return { id: 'chromium', titre: 'Navigateur', niveau: 'ok', constat: `${ou} Le canal ${canal} utilise le navigateur installé sur le poste, sans téléchargement.` };
    const exe = chromium.executablePath();
    // Avec le canal « chromium », le mode sans fenêtre (macros, agent_run_macro) lance le même Chromium complet :
    // la présence de cet exécutable couvre les deux modes.
    if (fs.existsSync(exe)) return { id: 'chromium', titre: 'Chromium de Playwright', niveau: 'ok', constat: `${exe}. ${ou} Il sert avec et sans fenêtre.` };
    return { id: 'chromium', titre: 'Chromium de Playwright', niveau: 'bloquant', constat: `Navigateur absent (${exe}) : aucune macro ne peut s’exécuter. ${ou}`,
      correction: 'Relancer start.bat (il le télécharge s’il manque), ou lancer node node_modules/playwright/cli.js install chromium --no-shell à la racine du dépôt (téléchargement d’environ 150 Mo, accès à Internet nécessaire). Recours sans téléchargement : AIS_CANAL=msedge.' };
  } catch (e) {
    return { id: 'chromium', titre: 'Chromium de Playwright', niveau: 'bloquant', constat: `Playwright illisible : ${(e as Error).message}`, correction: 'Réinstaller les dépendances (npm install).' };
  }
}

function verifDossier(): Verification {
  const ok = fs.existsSync(path.join(racine(), 'data', 'macros')) && fs.existsSync(path.join(racine(), 'package.json'));
  return ok
    ? { id: 'dossier', titre: 'Dossier de lancement', niveau: 'ok', constat: racine() }
    : { id: 'dossier', titre: 'Dossier de lancement', niveau: 'bloquant', constat: `${racine()} n’est pas la racine du dépôt : config.json, data/ et sessions/ y sont introuvables.`,
        correction: 'Lancer Infinite Scrapper depuis la racine du dépôt (start.bat s’y place tout seul).' };
}

function verifConfig(): Verification {
  const chemin = path.join(racine(), 'config.json');
  if (!fs.existsSync(chemin)) return { id: 'config', titre: 'config.json', niveau: 'attention', constat: 'Absent : valeurs par défaut (baseUrl http://localhost:3000).', correction: 'Lancer node dist/cli.js init --url <adresse du site>.' };
  if (!lireJson(chemin)) return { id: 'config', titre: 'config.json', niveau: 'bloquant', constat: 'Illisible (JSON invalide) : valeurs par défaut utilisées.', correction: 'Corriger le fichier.' };
  const c = loadConfig();
  return { id: 'config', titre: 'config.json', niveau: 'ok', constat: `baseUrl ${c.baseUrl}, session « ${c.sessionName} ».` };
}

function verifMacros(): Verification {
  const dossier = path.join(racine(), 'data', 'macros');
  const fichiers = fs.existsSync(dossier) ? fs.readdirSync(dossier).filter((f) => f.endsWith('.json')) : [];
  const vides = fichiers.filter((f) => !(lireJson<{ steps?: unknown[] }>(path.join(dossier, f))?.steps?.length));
  return { id: 'macros', titre: 'Macros', niveau: fichiers.length ? (vides.length ? 'attention' : 'ok') : 'attention',
    constat: `${fichiers.length} macro${fichiers.length > 1 ? 's' : ''} dans data/macros${vides.length ? `, dont sans étapes : ${vides.join(', ')}` : ''}.`,
    correction: vides.length ? 'Terminer l’enregistrement (scraper record <nom>) ou archiver ces macros.' : undefined };
}

function verifSession(): Verification {
  const nom = loadConfig().sessionName;
  const ok = fs.existsSync(path.join(racine(), 'sessions', `${nom}.json`));
  return { id: 'session', titre: 'Session de navigateur', niveau: 'info',
    constat: ok ? `Session « ${nom} » enregistrée : ses cookies sont repris à chaque exécution.` : `Pas encore de session « ${nom} » : elle sera créée à la première exécution (connexion par le SSO Windows).` };
}

const TITRE_SITE = 'Site de départ (baseUrl)';

async function verifSite(): Promise<Verification> {
  // Seul un site réglé dans config.json est interrogé : la valeur par défaut n'est qu'un point de départ, pas un site
  const regle = lireJson<{ baseUrl?: string }>(path.join(racine(), 'config.json'))?.baseUrl;
  if (!regle) {
    return { id: 'site', titre: TITRE_SITE, niveau: 'info', constat: `Aucun site réglé dans config.json : record et map sans adresse partent de ${loadConfig().baseUrl}.`,
      correction: 'Pour en régler un : node dist/cli.js config set baseUrl <adresse du site>.' };
  }
  const controle = new AbortController();
  const minuterie = setTimeout(() => controle.abort(), 5000);
  try {
    const r = await fetch(regle, { redirect: 'manual', signal: controle.signal });
    return { id: 'site', titre: TITRE_SITE, niveau: 'ok', constat: `${regle} répond (HTTP ${r.status}).` };
  } catch (e) {
    const cause = (e as { cause?: { code?: string; message?: string } }).cause;
    const code = cause?.code ?? '';
    // Certificat inconnu de Node : le serveur a bien répondu, et Chromium (qui exécute les macros) utilise le magasin
    // de certificats de Windows, où ce certificat peut être reconnu
    if (/CERT|SELF_SIGNED|UNABLE_TO_VERIFY|UNABLE_TO_GET_ISSUER/.test(code)) {
      return { id: 'site', titre: TITRE_SITE, niveau: 'ok', constat: `${regle} répond (certificat que Node ne reconnaît pas ; Chromium, qui exécute les macros, utilise celui de Windows).` };
    }
    const detail = (e as Error).name === 'AbortError' ? 'pas de réponse en 5 s' : [code, cause?.message ?? (e as Error).message].filter(Boolean).join(' : ');
    return { id: 'site', titre: TITRE_SITE, niveau: 'attention', constat: `${regle} ne répond pas (${detail}).`,
      correction: 'Vérifier le réseau et l’adresse baseUrl de config.json.' };
  } finally {
    clearTimeout(minuterie);
  }
}

function verifDbReader(): Verification {
  const dbr = path.join(racine(), '..', 'dbreader', 'config', 'macros');
  if (!fs.existsSync(dbr)) return { id: 'dbreader', titre: 'Macros de DB Reader', niveau: 'info', constat: 'DB Reader absent à côté d’Infinite Scrapper : pas de comparaison.' };
  const differentes: string[] = [];
  const communes = fs.readdirSync(dbr).filter((f) => f.endsWith('.json'));
  for (const f of communes) {
    const ici = path.join(racine(), 'data', 'macros', f);
    if (!fs.existsSync(ici) || fs.readFileSync(ici, 'utf8').replace(/\r\n/g, '\n') !== fs.readFileSync(path.join(dbr, f), 'utf8').replace(/\r\n/g, '\n')) differentes.push(f);
  }
  return differentes.length
    ? { id: 'dbreader', titre: 'Macros de DB Reader', niveau: 'attention', constat: `Copies différentes dans DB Reader : ${differentes.join(', ')}.`,
        correction: 'Recopier le fichier d’Infinite Scrapper dans dbreader/config/macros/ (DB Reader rejoue sa propre copie).' }
    : { id: 'dbreader', titre: 'Macros de DB Reader', niveau: 'ok', constat: `${communes.length} macros identiques dans DB Reader.` };
}

export async function verifierInstallation(): Promise<Verification[]> {
  return [verifNode(), verifNpm(), verifDependances(), verifCompilation(), verifChromium(), verifDossier(), verifConfig(),
    verifMacros(), verifSession(), await verifSite(), verifDbReader()];
}

const ICONES: Record<Niveau, string> = { ok: 'check-circle', attention: 'exclamation-triangle', bloquant: 'times-circle', info: 'info-circle' };
const LIBELLES: Record<Niveau, string> = { ok: 'En place', attention: 'À corriger', bloquant: 'Bloquant', info: 'Information' };
const echapper = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export function pageEtat(verifs: Verification[]): string {
  const bloquants = verifs.filter((v) => v.niveau === 'bloquant').length;
  const attentions = verifs.filter((v) => v.niveau === 'attention').length;
  const bilan = bloquants
    ? { niveau: 'bloquant', texte: `${bloquants} point${bloquants > 1 ? 's' : ''} bloquant${bloquants > 1 ? 's' : ''} : Infinite Scrapper ne peut pas exécuter de macro tant qu’ils ne sont pas corrigés.` }
    : attentions
      ? { niveau: 'attention', texte: `Infinite Scrapper fonctionne. ${attentions} point${attentions > 1 ? 's' : ''} à corriger.` }
      : { niveau: 'ok', texte: 'Tout est en place : Infinite Scrapper est prêt.' };
  const lignes = verifs.map((v) => `
        <tr class="niveau-${v.niveau}">
            <td class="etat"><span class="badge-etat ${v.niveau}"><i class="fa-solid fa-${ICONES[v.niveau]}" aria-hidden="true"></i>${LIBELLES[v.niveau]}</span></td>
            <th scope="row">${v.titre}</th>
            <td>${echapper(v.constat)}${v.correction ? `<div class="correction"><i class="fa-solid fa-wrench" aria-hidden="true"></i>${echapper(v.correction)}</div>` : ''}</td>
        </tr>`).join('');
  const style = `.bilan { display: flex; gap: 12px; align-items: center; padding: 14px 18px; border-radius: var(--r-card); font-size: 15px; font-weight: 600; margin: 0 0 18px; }
      .bilan.ok { background: var(--ok-tint); color: var(--ok); } .bilan.attention { background: var(--warn-tint); color: #6b4200; } .bilan.bloquant { background: var(--danger-tint); color: var(--danger); }
      .bilan i { font-size: 20px; }
      table.etat { width: 100%; border-collapse: collapse; font-size: 13.5px; }
      table.etat th, table.etat td { text-align: left; padding: 11px 14px; border-bottom: 1px solid var(--hairline); vertical-align: top; line-height: 1.5; }
      table.etat tr:last-child > * { border-bottom: 0; }
      table.etat th { width: 22%; font-weight: 600; }
      table.etat td.etat { width: 130px; white-space: nowrap; }
      .badge-etat { display: inline-flex; gap: 6px; align-items: center; padding: 2px 10px; border-radius: 99px; font-size: 12px; font-weight: 700; }
      .badge-etat.ok { background: var(--ok-tint); color: var(--ok); } .badge-etat.attention { background: var(--warn-tint); color: var(--warn); }
      .badge-etat.bloquant { background: var(--danger-tint); color: var(--danger); } .badge-etat.info { background: var(--surface-2); color: var(--text-2); }
      .correction { display: flex; gap: 8px; margin-top: 6px; padding: 6px 10px; border-radius: 6px; background: var(--surface-2); color: var(--text); font-size: 13px; }
      .correction i { color: var(--text-3); margin-top: 3px; }
      .actions-etat { display: flex; gap: 8px; margin-top: 16px; }`;
  return cadre('État de l’installation', `${barreDuHaut({ lien: 'etat' })}
<main class="doc">
    <header class="page-head"><div>
        <div class="page-kicker">PrestaST Infinite Scrapper</div>
        <h1 class="page-title">État de l’installation</h1>
        <p class="lede">Ce qu’il faut pour qu’Infinite Scrapper fonctionne sur ce poste, vérifié à l’instant. Démarrage et prérequis : <a href="/doc/installation">Installation et lancement</a>.</p>
    </div></header>
    <p class="bilan ${bilan.niveau}"><i class="fa-solid fa-${ICONES[bilan.niveau as Niveau]}" aria-hidden="true"></i>${bilan.texte}</p>
    <div class="doc-card"><table class="etat"><tbody>${lignes}</tbody></table></div>
    <div class="actions-etat">
        <a class="btn btn-secondary" href="/etat"><i class="fa-solid fa-redo" aria-hidden="true"></i>Vérifier de nouveau</a>
        <a class="btn btn-primary" href="/"><i class="fa-solid fa-play-circle" aria-hidden="true"></i>Tableau de bord</a>
    </div>
</main>`, style);
}
