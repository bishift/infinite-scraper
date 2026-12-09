// Show and check a scenario (RD-0597; places joue_montre, joue_verifie and fini of reseaux/scenario.json).
//  - Show plays the scenario in a visible driven browser, step by step: before each step, its sentence appears at the
//    bottom of the page and the target is outlined, then the step runs.
//  - Check replays it without a window, takes a picture of the page before each step, and records passed or failed;
//    a failure keeps the failing step, its sentence, the error, and the page before and after it.
// A CAPTCHA or an anti-robot challenge ends the play with « obstacle »: it is never bypassed, the person takes over.
// Every play ends on an event (last step, failing step, obstacle, Stop), never on a delay (golden rule 4).
import fs from 'fs';
import path from 'path';
import type { Page } from 'playwright';
import { AppConfig, ActionStep, MacroDefinition, Verification } from '../types/index.js';
import { launchBrowser, BrowserSession } from '../browser/launcher.js';
import { playSteps, ArretDemande, EchecEtape, localise, Params } from '../browser/player.js';
import { loadMacro } from '../macros/store.js';
import { classe, releve } from '../mcp/obstacles.js';
import { prendCreneau, rendCreneau, phraseOccupe, Occupant } from './creneau.js';
import { phraseEtape, phraseVerification } from './phrases.js';
import { ajouteResultat, dossierImages, estScenario, Resultat } from './stockage.js';

export type Mode = 'montre' | 'verifie';

interface Jeu {
  etat: 'aucun' | 'en-cours' | 'fini';
  nom?: string;
  mode?: Mode;
  etape?: number;
  total?: number;
  phrase?: string;
  resultat?: Resultat;
  version: number;
}
let jeu: Jeu = { etat: 'aucun', version: 0 };
let arret = false;
const pose = (j: Omit<Jeu, 'version'>) => { jeu = { ...j, version: jeu.version + 1 }; };

export const lisJeu = () => ({ ...jeu });

/** A challenge met during a play: the play ends and the person takes over. */
export class ObstacleRencontre extends Error {
  constructor(public quoi: string) { super(`The page shows ${quoi}: the scenario stops here and hands over to you (a challenge is never bypassed).`); }
}

/** The steps as played: a scenario whose first step does not open a page starts by opening its page address. */
export function pasJoues(m: MacroDefinition & { page: string }): ActionStep[] {
  return m.steps[0]?.action === 'navigate' ? m.steps : [{ action: 'navigate', url: m.page } as ActionStep, ...m.steps];
}

/** The values typed at recording, as parameters; a password has none, so the scenario cannot be played alone. */
export function parametresParDefaut(m: MacroDefinition): { params: Params; manquants: string[] } {
  const params: Params = {};
  const manquants: string[] = [];
  for (const p of m.parameters) {
    if (p.example !== undefined && p.example !== '') params[p.name] = p.example; else manquants.push(p.label || p.name);
  }
  return { params, manquants };
}

export type Reponse = { ok: true } | { ok: false; code: number; erreur: string };

/** Starts a show or a check; the answer comes at once, the progress is read by lisJeu(). */
export function joue(nom: string, mode: Mode, config: AppConfig, opts: { params?: Params } = {}): Reponse {
  const m = loadMacro(nom);
  if (!estScenario(m)) return { ok: false, code: 404, erreur: `No scenario named "${nom}".` };
  const o: Occupant = { quoi: mode, nom: m.titre ?? nom };
  const pris = prendCreneau(o);
  if (!pris.ok) return { ok: false, code: 409, erreur: phraseOccupe(pris.occupant) };
  arret = false;
  const pas = pasJoues(m);
  const total = pas.length + (m.checks ?? []).length;
  pose({ etat: 'en-cours', nom, mode, etape: 0, total, phrase: phraseEtape(pas[0], m.parameters) });
  // (transitions fin_montre, fin_verifie) the result is written, the browser closed and the slot freed before the play
  // says it ended: a new play asked on that event is never refused (found by tests/scenarios.test.js)
  void deroule(m, mode, config, pas, opts.params)
    .catch((err): Resultat => ({ date: new Date().toISOString(), mode, statut: 'echoue', erreur: err instanceof Error ? err.message : String(err) }))
    .then((resultat) => { rendCreneau(o); pose({ etat: 'fini', nom, mode, total, resultat }); });
  return { ok: true };
}

/** Stop: the play ends before its next step (transition fin_montre or fin_verifie, result « arrete »). */
export function arrete(): Reponse {
  if (jeu.etat !== 'en-cours') return { ok: false, code: 409, erreur: 'No scenario is being played.' };
  arret = true;
  return { ok: true };
}

async function deroule(m: MacroDefinition & { page: string }, mode: Mode, config: AppConfig, pas: ActionStep[], donnes?: Params): Promise<Resultat> {
  const debut = Date.now();
  const date = new Date().toISOString();
  const stamp = date.replace(/[:.]/g, '-');
  const { params: parDefaut, manquants } = parametresParDefaut(m);
  const params = { ...parDefaut, ...(donnes ?? {}) };
  const total = pas.length + (m.checks ?? []).length;
  let session: BrowserSession | null = null;
  let avant: Buffer | null = null;
  let resultat: Resultat | null = null;
  const fin = (r: Omit<Resultat, 'date' | 'mode' | 'duree'>) => {
    resultat = { date, mode, duree: Date.now() - debut, ...r };
    ajouteResultat(m.name, resultat);
  };
  const image = (quoi: 'avant' | 'apres', octets: Buffer | null): string | undefined => {
    if (!octets) return undefined;
    const dossier = dossierImages(m.name);
    fs.mkdirSync(dossier, { recursive: true });
    const f = `${stamp}-${quoi}.png`;
    fs.writeFileSync(path.join(dossier, f), octets);
    return f;
  };
  const photo = async (page: Page) => page.screenshot({ type: 'png' }).catch(() => null);

  const absents = manquants.filter((x) => !(x in params));
  if (absents.length > 0) {
    fin({ statut: 'arrete', erreur: `This scenario needs a value nobody recorded (${absents.join(', ')}): a password is never kept.` });
    return resultat!;
  }
  try {
    // a show is visible; INFINITE_SCRAPER_SANS_FENETRE=1 (benches only) plays it without a window
    session = await launchBrowser({ config: { ...config, headless: mode === 'verifie' || process.env.INFINITE_SCRAPER_SANS_FENETRE === '1' } });
    const page = session.page;
    const suit = (i: number) => pose({ etat: 'en-cours', nom: m.name, mode, etape: i, total, phrase: i < pas.length ? phraseEtape(pas[i], m.parameters) : phraseVerification((m.checks ?? [])[i - pas.length]) });
    await playSteps({
      page, steps: pas, params, stepDelay: mode === 'montre' ? 900 : 150, navigationRapide: true,
      arretDemande: () => arret,
      avantEtape: async (i, step) => {
        suit(i);
        if (i > 0) avant = await photo(page);
        if (mode === 'montre') await legende(page, i, total, phraseEtape(step, m.parameters), step);
      },
      apresEtape: async () => {
        const o = classe(await releve(page, null));
        if (o && (o.sorte === 'captcha' || o.sorte === 'defi')) throw new ObstacleRencontre(o.fournisseur ? `a ${o.fournisseur} challenge` : o.sorte === 'captcha' ? 'a CAPTCHA' : 'an anti-robot challenge');
      },
    });
    // what must be true at the end
    const checks = m.checks ?? [];
    for (let k = 0; k < checks.length; k++) {
      if (arret) throw new ArretDemande(pas.length + k);
      suit(pas.length + k);
      avant = await photo(page);
      if (mode === 'montre') await legende(page, pas.length + k, total, phraseVerification(checks[k]), null);
      try { await verifie(page, checks[k]); }
      catch (err) { throw new EchecEtape(pas.length + k, err instanceof Error ? err : new Error(String(err))); }
    }
    if (mode === 'montre') await legende(page, total, total, 'Done: every step passed.', null);
    fin({ statut: 'passe' });
  } catch (err) {
    const page = session?.page;
    const apres = page && !page.isClosed() ? await photo(page) : null;
    if (err instanceof ArretDemande) {
      fin({ statut: 'arrete', etape: err.etape, phrase: phraseDe(m, pas, err.etape), erreur: 'Stopped by the person.' });
    } else if (err instanceof EchecEtape) {
      const obstacle = err.cause instanceof ObstacleRencontre;
      fin({
        statut: obstacle ? 'obstacle' : 'echoue', etape: err.etape, phrase: phraseDe(m, pas, err.etape),
        erreur: err.cause.message.split('\n')[0], avant: image('avant', avant), apres: image('apres', apres),
        obstacle: obstacle ? (err.cause as ObstacleRencontre).quoi : undefined,
      });
    } else {
      fin({ statut: 'echoue', erreur: err instanceof Error ? err.message.split('\n')[0] : String(err) });
    }
  } finally {
    if (session) {
      // a shown scenario lets the person read its last caption before the window closes
      if (mode === 'montre' && (resultat as Resultat | null)?.statut === 'passe') await session.page.waitForTimeout(1500).catch(() => undefined);
      await session.close().catch(() => undefined);
    }
  }
  return resultat!;
}

function phraseDe(m: MacroDefinition, pas: ActionStep[], i: number): string | undefined {
  if (i < pas.length) return phraseEtape(pas[i], m.parameters);
  const v = (m.checks ?? [])[i - pas.length];
  return v ? phraseVerification(v) : undefined;
}

/** A check at the end: the address ends as expected, or the text is shown (in its target when it has one). */
export async function verifie(page: Page, v: Verification): Promise<void> {
  const norm = (s: string) => s.replace(/\s+/g, ' ').trim();
  if (v.sorte === 'adresse') {
    const u = new URL(page.url());
    if (!(u.pathname + u.search).endsWith(v.texte) && !page.url().endsWith(v.texte)) throw new Error(`The address is ${u.pathname}${u.search}, not ${v.texte}`);
    return;
  }
  if (v.cible || v.selector) {
    try {
      const loc = await localise(page, { cible: v.cible, selector: v.selector }, 5000);
      const t = norm((await loc.textContent({ timeout: 3000 })) ?? '');
      if (t.includes(norm(v.texte))) return;
    } catch { /* fall through to the whole page */ }
  }
  const n = await page.getByText(v.texte, { exact: false }).count().catch(() => 0);
  if (n === 0) throw new Error(`"${v.texte}" is not shown on the page`);
}

/** The caption of a shown step: its sentence at the bottom of the page, and its target outlined. */
async function legende(page: Page, i: number, n: number, phrase: string, step: ActionStep | null) {
  await page.evaluate(({ texte, rang }) => {
    let el = document.getElementById('__scenario_legende__');
    if (!el) {
      el = document.createElement('div');
      el.id = '__scenario_legende__';
      el.setAttribute('role', 'status');
      el.style.cssText = 'position:fixed;left:50%;bottom:24px;transform:translateX(-50%);z-index:2147483647;max-width:80vw;'
        + 'background:#14213d;color:#fff;border:2px solid #5ab0ff;border-radius:12px;padding:10px 18px;'
        + 'font:600 16px/1.4 system-ui,sans-serif;box-shadow:0 6px 30px rgba(0,0,0,.45);pointer-events:none';
      document.documentElement.appendChild(el);
    }
    el.textContent = `${rang}  ${texte}`;
  }, { texte: phrase, rang: i < n ? `Step ${i + 1} of ${n}:` : '' }).catch(() => undefined);
  const s = step as any;
  if (s && (s.cible || s.selector) && s.action !== 'navigate') {
    try {
      const loc = await localise(page, s, 3000);
      await loc.scrollIntoViewIfNeeded({ timeout: 2000 }).catch(() => undefined);
      await loc.evaluate((el: HTMLElement) => { el.style.outline = '3px solid #f59e0b'; el.style.outlineOffset = '2px'; });
    } catch { /* the step itself will say the target is missing */ }
  }
  await page.waitForTimeout(700);
}

/** For the tests: back to no play. */
export function _remiseAZero() { jeu = { etat: 'aucun', version: 0 }; arret = false; }
