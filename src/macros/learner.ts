import readline from 'readline';
import { AppConfig, MacroDefinition, RawRecordedEvent } from '../types/index.js';
import { launchBrowser } from '../browser/launcher.js';
import { inferStepsFromEvents } from '../params/inferrer.js';
import { loadMacro, saveMacro } from './store.js';
import { creerFiltrePause } from './pause.js';

export interface LearnOptions {
  name: string;
  description?: string;
  config: AppConfig;
  startUrl?: string;
  /** Appelé à chaque action enregistrée, avec le nombre d'actions enregistrées jusque-là. */
  onEvent?: (event: RawRecordedEvent, total: number) => void;
  /** Appelé quand la pause change (depuis la barre du navigateur) : vrai = en pause. */
  onPause?: (enPause: boolean) => void;
}

/** Enregistrement en cours : arreter() le termine ; termine donne la macro enregistrée (null si aucune action). */
export interface Enregistrement {
  arreter: () => void;
  /** Pendant une pause, aucune action n'entre dans la macro (résolution d'un CAPTCHA, par exemple). */
  pause: () => void;
  reprendre: () => void;
  enPause: () => boolean;
  termine: Promise<MacroDefinition | null>;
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
  const filtre = creerFiltrePause();
  let arreter!: () => void;
  const arret = new Promise<void>((resolve) => { arreter = resolve; });

  const session = await launchBrowser({
    config: { ...config, headless: false },
    record: true,
    recorderOptions: {
      etat: () => ({ enPause: filtre.enPause() }),
      onEvent: (event) => {
        if (event.type === 'stop') { arreter(); return; }
        if (event.type === 'pause') { filtre.basculer(); opts.onPause?.(filtre.enPause()); return; }
        if (event.type === 'etat') return;
        if (!filtre.accepte(event)) return;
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
    const { steps, parameters } = inferStepsFromEvents(evenements);
    let macro: MacroDefinition | null = null;
    if (steps.length > 0) {
      const existing = loadMacro(name);
      const now = new Date().toISOString();
      macro = { name, description, createdAt: existing?.createdAt ?? now, updatedAt: now, parameters, steps };
      saveMacro(macro);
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
  return { arreter, termine, pause: () => regler(true), reprendre: () => regler(false), enPause: filtre.enPause };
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
