import readline from 'readline';
import { AppConfig, MacroDefinition, RawRecordedEvent } from '../types/index.js';
import { launchBrowser } from '../browser/launcher.js';
import { inferStepsFromEvents } from '../params/inferrer.js';
import { loadMacro, saveMacro } from './store.js';
import { creerFiltrePause } from './pause.js';
import type { Page } from 'playwright';
import { CADRES_CAPTCHA } from '../mcp/obstacles.js';

export interface LearnOptions {
  name: string;
  description?: string;
  config: AppConfig;
  startUrl?: string;
  /** Appelé à chaque action enregistrée, avec le nombre d'actions enregistrées jusque-là. */
  onEvent?: (event: RawRecordedEvent, total: number) => void;
  /** Appelé quand la pause change (depuis la barre du navigateur) : vrai = en pause. */
  onPause?: (enPause: boolean) => void;
  /** (RD-0597) A scenario's draft: the steps are kept for review, nothing is written at the end. */
  sansSauver?: boolean;
  /** (RD-0597) Benches only: the recording browser runs without a window (INFINITE_SCRAPER_SANS_FENETRE=1). */
  sansFenetre?: boolean;
}

/** (RD-0597) What the last page showed when the recording stopped: the machine proposes checks from it. */
export interface DernierePage { url: string; titre: string; titrePrincipal: string | null }

/** Enregistrement en cours : arreter() le termine ; termine donne la macro enregistrée (null si aucune action). */
export interface Enregistrement {
  arreter: () => void;
  /** Pendant une pause, aucune action n'entre dans la macro (résolution d'un CAPTCHA, par exemple). */
  pause: () => void;
  reprendre: () => void;
  enPause: () => boolean;
  termine: Promise<MacroDefinition | null>;
  /** (RD-0597) The events kept so far (the draft is rebuilt from them on every read). */
  evenements: () => RawRecordedEvent[];
  /** (RD-0597) Actions done inside a CAPTCHA frame: never recorded, counted so the person is told. */
  captchaIgnores: () => number;
  /** (RD-0597) Read just before the browser closes; null before the end or if the page was already gone. */
  dernierePage: () => DernierePage | null;
}

/** (RD-0597) An event from a CAPTCHA frame (reCAPTCHA grid, hCaptcha, Turnstile): a challenge is never recorded. */
export function vientDUnCaptcha(event: RawRecordedEvent): boolean {
  return CADRES_CAPTCHA.some(([re]) => re.test(event.url || ''));
}

/** Nom de macro accepté : il devient le nom du fichier data/macros/<nom>.json. */
export const NOM_MACRO = /^[a-z0-9][a-z0-9-]*$/;

// ─── Enregistrement (commun à la CLI et au tableau de bord) ───────────────────

/**
 * Ouvre un navigateur visible avec la barre d'enregistrement. L'enregistrement se termine par arreter(), par le
 * bouton Stop de la barre ou par la fermeture du navigateur ; les actions sont alors converties en étapes et
 * paramètres, puis la macro est écrite. Sans aucune action, rien n'est écrit (une macro existante reste intacte).
 */
export async function demarrerEnregistrement(opts: LearnOptions): Promise<Enregistrement> {
  const { name, config, startUrl } = opts;
  if (!NOM_MACRO.test(name)) throw new Error(`Nom de macro invalide : « ${name} » (lettres minuscules, chiffres et tirets)`);
  const description = opts.description || loadMacro(name)?.description || `Macro: ${name}`;

  const evenements: RawRecordedEvent[] = [];
  let captcha = 0;
  let derniere: DernierePage | null = null;
  const filtre = creerFiltrePause();
  let arreter!: () => void;
  const arret = new Promise<void>((resolve) => { arreter = resolve; });

  const session = await launchBrowser({
    config: { ...config, headless: opts.sansFenetre === true },
    record: true,
    recorderOptions: {
      etat: () => ({ enPause: filtre.enPause() }),
      onEvent: (event) => {
        if (event.type === 'stop') { arreter(); return; }
        if (event.type === 'pause') { filtre.basculer(); opts.onPause?.(filtre.enPause()); return; }
        if (event.type === 'etat') return;
        if (!filtre.accepte(event)) return;
        if (event.type !== 'navigate' && vientDUnCaptcha(event)) { captcha++; return; }
        evenements.push(event);
        opts.onEvent?.(event, evenements.length);
      },
    },
  });
  session.page.on('close', () => arreter());
  session.browser.on('disconnected', () => arreter());

  const depart = startUrl || config.baseUrl;
  if (depart) {
    try {
      await session.page.goto(depart, { waitUntil: 'domcontentloaded' });
    } catch (err) {
      console.warn(`[learn] ${depart} : ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  const termine = (async (): Promise<MacroDefinition | null> => {
    await arret;
    // Laisse arriver les saisies encore en attente (debounce du script injecté)
    await new Promise((r) => setTimeout(r, 600));
    derniere = await lisDernierePage(session.page);
    const { steps, parameters, checks } = inferStepsFromEvents(evenements);
    let macro: MacroDefinition | null = null;
    if (steps.length > 0) {
      const existing = loadMacro(name);
      const now = new Date().toISOString();
      macro = { name, description, createdAt: existing?.createdAt ?? now, updatedAt: now, parameters, steps };
      if (checks.length > 0) macro.checks = checks;
      if (!opts.sansSauver) saveMacro(macro);
    }
    await session.close().catch(() => undefined);
    return macro;
  })();

  /** Met en pause ou reprend ; la barre du navigateur se remet à jour dans tous les cadres de la page. */
  const regler = (enPause: boolean) => {
    if (enPause) filtre.pause(); else filtre.reprendre();
    opts.onPause?.(enPause);
    for (const cadre of session.page.frames()) {
      void cadre.evaluate((p) => (window as any).__scraperMajPause__?.(p), enPause).catch(() => undefined);
    }
  };
  return {
    arreter, termine, pause: () => regler(true), reprendre: () => regler(false), enPause: filtre.enPause,
    evenements: () => evenements.slice(), captchaIgnores: () => captcha, dernierePage: () => derniere,
  };
}

/** (RD-0597) The address, title and main heading of the page when the recording stops; null if it is already closed. */
async function lisDernierePage(page: Page): Promise<DernierePage | null> {
  if (page.isClosed()) return null;
  try {
    const titrePrincipal = await page.evaluate(() => {
      const h = document.querySelector('h1') || document.querySelector('[role="heading"][aria-level="1"]');
      const t = h ? (h.textContent || '').replace(/\s+/g, ' ').trim() : '';
      return t || null;
    });
    return { url: page.url(), titre: await page.title(), titrePrincipal };
  } catch { return null; }
}

// ─── Commande record ──────────────────────────────────────────────────────────

export async function learnMacro(opts: LearnOptions): Promise<void> {
  console.log('\n[learn] ─────────────────────────────────────────────────');
  console.log(`[learn] Recording macro: "${opts.name}"`);
  console.log('[learn] A browser window will open. Perform the actions you want to record.');
  console.log('[learn]');
  console.log('[learn] To capture a READ-ONLY value (e.g. a displayed date):');
  console.log('[learn]   → Click the "🎯 Capture value" button (bottom-right of the browser)');
  console.log('[learn]   → Then click the element that shows the value you want to extract');
  console.log('[learn]   → It will be saved as an extract step (result key from element label)');
  console.log('[learn]');
  console.log('[learn] When done, click ⏹ Stop in the browser toolbar, or press ENTER here.');
  console.log('[learn] ─────────────────────────────────────────────────\n');

  const enregistrement = await demarrerEnregistrement({
    ...opts,
    onEvent: (event) => {
      let display: string;
      if (event.type === 'navigate') {
        display = `  → navigate: ${event.url}`;
      } else if (event.type === 'extract') {
        display = `  → 🎯 extract: "${event.label ?? event.selector}" (will become result key)`;
      } else {
        display = `  → ${event.type}: ${event.label ?? event.selector}${event.value ? ` = "${event.value}"` : ''}`;
      }
      console.log(display);
    },
  });

  // Fin : ENTRÉE dans le terminal, ou bouton Stop / fermeture du navigateur
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  rl.question('\n[learn] Press ENTER (or click ⏹ Stop in the browser) when done...\n', () => enregistrement.arreter());
  const macro = await enregistrement.termine;
  rl.close();

  if (!macro) {
    console.log('\n[learn] No action recorded: nothing saved.');
    return;
  }
  console.log(`[learn] Found ${macro.steps.length} steps and ${macro.parameters.length} parameters:`);
  for (const p of macro.parameters) {
    console.log(`  {{${p.name}}} — "${p.label}" (${p.type}, example: "${p.example}")`);
  }
  console.log(`\n[learn] ✅ Macro saved: data/macros/${macro.name}.json`);
  console.log(`[learn] Run with: scraper run ${macro.name}${macro.parameters.map((p) => ` --param ${p.name}=${p.example ?? 'value'}`).join('')}`);
}
