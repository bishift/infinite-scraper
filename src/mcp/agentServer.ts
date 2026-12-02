// Serveur MCP d'Infinite Scrapper : donne à un agent IA tout ce qu'Infinite Scrapper sait faire, en autonomie.
// - Piloter un navigateur en direct : ouvrir, naviguer, lire la page, cliquer, saisir, attendre, onglets, captures…
// - Écrire, relire, exécuter et archiver des macros (même moteur que la ligne de commande et l'API HTTP).
// - Consulter la connaissance des écrans (cartes de pages), les sessions, le cache et la configuration.
// Réutilise launcher / mapper / player / store / runner / cache sans les modifier.
import '../navigateurs.js'; // en premier : pose l'emplacement des navigateurs avant le chargement de Playwright
import * as fs from 'fs';
import * as path from 'path';
import type { Tool } from '@modelcontextprotocol/sdk/types.js';
import type { Page, Locator } from 'playwright';
import { loadConfig } from '../config.js';
import { saveSession, listSessions } from '../browser/launcher.js';
import { SessionPilotee } from './session.js';
import { FileAppels, avecSignal } from './file.js';
import { traduisErreur } from './erreurs.js';
import { demarreProgression, ExtraAppel } from './progression.js';
import { mapPage, listPageMaps, loadPageMap, getPageMapPath } from '../browser/mapper.js';
import { playSteps, extractParamNames } from '../browser/player.js';
import { saveMacro, loadMacro, listMacros, getMacroPath, syncMacrosMarkdown } from '../macros/store.js';
import { runMacro } from '../macros/runner.js';
import { withCache, cacheInfo, clearCache } from '../server/cache.js';
import { MacroDefinition, MacroParameter, ActionStep, PageMap } from '../types/index.js';

// Le transport stdio réserve la sortie standard aux messages JSON-RPC : tous les journaux du moteur
// (player, runner, launcher…) partent sur la sortie d'erreur, sinon ils corrompraient le protocole.
for (const level of ['log', 'info', 'debug', 'warn'] as const) {
  console[level] = (...args: unknown[]) => console.error(...args);
}

const PICKER_SCRIPT = fs.readFileSync(path.join(__dirname, 'agent-picker-script.js'), 'utf8');

/**
 * L'état d'un serveur MCP : sa session pilotée (reseaux/session.json) et sa file d'appels (reseaux/file.json).
 * Un objet par serveur, pour que les tests créent des serveurs indépendants.
 */
export class Pilote {
  readonly session = new SessionPilotee();
  readonly file = new FileAppels();
  pendingPick: ((info: unknown) => void) | null = null;

  constructor() {
    this.session.prepare(async (context) => {
      await context.exposeBinding('__agentPickResult__', (source, info: unknown) => {
        const inFrame = source.frame !== source.page.mainFrame();
        this.pendingPick?.(inFrame ? { ...(info as object), frameUrl: source.frame.url() } : info);
        this.pendingPick = null;
      });
      await context.addInitScript(PICKER_SCRIPT);
    });
  }
}

// Outils qui ne touchent pas le navigateur piloté : ils passent hors file (reseaux/file.json, note). Les lectures de
// la session (agent_page_info, agent_list_tabs) restent dans la file : rangées dans l'ordre d'arrivée, elles attendent
// un agent_open arrivé juste avant elles, même si son ouverture n'a pas encore commencé (E3).
const HORS_FILE = new Set([
  'agent_list_sessions', 'agent_create_folder',
  'agent_list_macros', 'agent_get_macro', 'agent_save_macro', 'agent_run_macro', 'agent_run_macro_batch', 'agent_archive_macro',
  'agent_list_page_maps', 'agent_get_page_map', 'agent_cache_info', 'agent_clear_cache', 'agent_get_config',
]);

async function evalInAllFrames(page: Page, fn: (arg: string | null) => unknown, arg: string | null): Promise<number> {
  // A frame that never finishes loading would block evaluate() forever, so cap each one.
  const results = await Promise.all(
    page.frames().map((f) =>
      Promise.race([
        f.evaluate(fn, arg).then((r) => r === true).catch(() => false),
        new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 2000)),
      ]),
    ),
  );
  return results.filter(Boolean).length;
}

// Page locators don't pierce iframes, so fall back to the first frame containing the selector.
async function locate(page: Page, selector: string): Promise<Locator> {
  for (const frame of page.frames()) {
    const loc = frame.locator(selector).first();
    if ((await loc.count().catch(() => 0)) > 0) return loc;
  }
  return page.locator(selector).first();
}

async function frameWithSelector(page: Page, selector: string) {
  for (const frame of page.frames()) {
    const count = await frame.locator(selector).count().catch(() => 0);
    if (count > 0) return frame;
  }
  return page.mainFrame();
}

// Same header-driven row extraction as the 'extractTable' macro step (src/browser/player.ts), reused as-is.
async function extractTable(page: Page, tableSelector: string): Promise<Record<string, string>[]> {
  const frame = await frameWithSelector(page, tableSelector);
  const rows = await frame.evaluate(
    ({ tableSelector }) => {
      const table = document.querySelector(tableSelector) as HTMLTableElement | null;
      if (!table) return null;
      const headerRow = table.querySelector('thead > tr') || table.querySelector('tr');
      if (!headerRow) return null;
      const headerCells = Array.from(headerRow.querySelectorAll('th, td'));
      const headers = headerCells.map((th) => (th.textContent ?? '').trim().replace(/\s+/g, ' '));
      const toKey = (text: string) =>
        (text || '')
          .toLowerCase()
          .replace(/[:\*\#\/\\\(\)\[\]\{\}'"!?@&%+=<>]/g, ' ')
          .trim()
          .replace(/\s+/g, '_')
          .replace(/[^a-z0-9_]/g, '')
          .replace(/_+/g, '_')
          .replace(/^_+|_+$/g, '') || 'field';
      const allRows = Array.from(table.querySelectorAll('tbody > tr, tr')).filter((r) => r !== headerRow);
      return allRows.map((row) => {
        const cells = Array.from(row.querySelectorAll('td, th'));
        const obj: Record<string, string> = {};
        headers.forEach((h, idx) => {
          if (h) obj[toKey(h)] = (cells[idx]?.textContent ?? '').trim();
        });
        return obj;
      });
    },
    { tableSelector },
  );
  if (!rows) throw new Error(`extractTable: table not found "${tableSelector}"`);
  return rows;
}

/** Texte visible de la page, cadre par cadre (un cadre lent est ignoré au bout de 3 s). */
async function readPageText(page: Page): Promise<{ frame: string; text: string }[]> {
  const out = await Promise.all(
    page.frames().map((f) =>
      Promise.race([
        f.evaluate(() => (document.body ? document.body.innerText : '')).catch(() => ''),
        new Promise<string>((resolve) => setTimeout(() => resolve(''), 3000)),
      ]).then((text) => ({ frame: f === page.mainFrame() ? 'principal' : f.url(), text: String(text).trim() })),
    ),
  );
  return out.filter((f) => f.text);
}

function truncate(text: string, maxChars: number): { text: string; truncated: boolean } {
  return text.length > maxChars ? { text: text.slice(0, maxChars), truncated: true } : { text, truncated: false };
}

async function tabsInfo(pilote: Pilote): Promise<{ index: number; url: string; title: string; active: boolean }[]> {
  const s = await pilote.session.attends();
  const pages = s.context.pages().filter((p) => !p.isClosed());
  const active = await pilote.session.page();
  return Promise.all(
    pages.map(async (p, index) => ({ index, url: p.url(), title: await p.title().catch(() => ''), active: p === active })),
  );
}

const pageMapSummary = (m: PageMap) => ({
  slug: m.slug, url: m.url, title: m.title, capturedAt: m.capturedAt, elements: m.elements.length,
});

type Content = { type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string };
type ToolResult = { content: Content[]; isError?: boolean };

function textResult(data: unknown): ToolResult {
  return {
    content: [{ type: 'text', text: typeof data === 'string' ? data : JSON.stringify(data, null, 2) }],
  };
}

// Schéma commun des étapes de macro (vocabulaire du moteur src/browser/player.ts)
const STEP_ITEMS = {
  type: 'object',
  additionalProperties: true,
  properties: { action: { type: 'string' } },
  required: ['action'],
};
const STEP_VOCABULARY =
  'navigate, fill, click, clickByText, select, check, uncheck, press, waitForSelector, waitForNavigation, extract, ' +
  'extractTableRow, extractTable, clickTableRow, evaluateRows, screenshot, createFolder, writeText, download, downloadAll, ' +
  'goBack, forEachTableRow (avec pagination). Référence complète : docs/macros.md';

// Every "array" schema below MUST declare "items" — MCP clients reject array schemas without it.
export const TOOLS: Tool[] = [
  // ── Navigateur piloté ─────────────────────────────────────────────────────
  {
    name: 'agent_open',
    description: "Ouvre un navigateur piloté (visible) et navigue vers l'URL donnée. Réutilise une session déjà ouverte si elle existe. Les cookies de la session nommée sont rechargés (sessions/<nom>.json).",
    inputSchema: {
      type: 'object',
      properties: {
        url: { type: 'string', description: 'URL à ouvrir' },
        sessionName: { type: 'string', description: "Nom de session pour isoler les cookies (défaut: 'agent')" },
      },
      required: ['url'],
    },
  },
  {
    name: 'agent_navigate',
    description: "Navigue vers une nouvelle URL dans l'onglet piloté.",
    inputSchema: { type: 'object', properties: { url: { type: 'string' } }, required: ['url'] },
  },
  {
    name: 'agent_go_back',
    description: "Revient à la page précédente de l'onglet piloté.",
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'agent_reload',
    description: "Recharge la page de l'onglet piloté.",
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'agent_page_info',
    description: "Décrit la page pilotée : URL, titre, cadres (iframes) et onglets ouverts. Premier réflexe pour savoir où l'on est.",
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'agent_read_text',
    description: "Lit le texte visible de la page (tous les cadres) ou d'un élément. Permet de comprendre une page sans capture d'écran.",
    inputSchema: {
      type: 'object',
      properties: {
        selector: { type: 'string', description: "Élément à lire (optionnel : sinon toute la page, cadre par cadre)" },
        maxChars: { type: 'number', description: 'Longueur maximale renvoyée (défaut 20000)' },
      },
    },
  },
  {
    name: 'agent_map',
    description: 'Capture et retourne la liste des éléments interactifs de la page courante (sélecteur, libellé, type) ; la carte est aussi enregistrée dans data/pages/.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'agent_pick_element',
    description: "Invite l'utilisateur à cliquer sur un élément de la page et retourne ses informations d'identification (sélecteur, label, colonne de tableau, etc.).",
    inputSchema: {
      type: 'object',
      properties: {
        prompt: { type: 'string', description: "Message affiché à l'utilisateur" },
        timeoutMs: { type: 'number', description: 'Délai max en ms (défaut 120000)' },
      },
    },
  },
  {
    name: 'agent_click',
    description: 'Clique sur un élément désigné par un sélecteur CSS (cherche aussi dans les iframes).',
    inputSchema: { type: 'object', properties: { selector: { type: 'string' } }, required: ['selector'] },
  },
  {
    name: 'agent_hover',
    description: 'Survole un élément (menus déroulants, infobulles).',
    inputSchema: { type: 'object', properties: { selector: { type: 'string' } }, required: ['selector'] },
  },
  {
    name: 'agent_fill',
    description: 'Remplit un champ texte avec la valeur donnée.',
    inputSchema: {
      type: 'object',
      properties: { selector: { type: 'string' }, value: { type: 'string' } },
      required: ['selector', 'value'],
    },
  },
  {
    name: 'agent_select',
    description: 'Sélectionne une valeur dans un élément <select>.',
    inputSchema: {
      type: 'object',
      properties: { selector: { type: 'string' }, value: { type: 'string' } },
      required: ['selector', 'value'],
    },
  },
  {
    name: 'agent_check',
    description: 'Coche ou décoche une case ou un bouton radio.',
    inputSchema: {
      type: 'object',
      properties: {
        selector: { type: 'string' },
        checked: { type: 'boolean', description: 'true pour cocher (défaut), false pour décocher' },
      },
      required: ['selector'],
    },
  },
  {
    name: 'agent_press',
    description: "Appuie sur une touche (ex. Enter, Tab, Escape, Control+A), dans un élément ou sur la page.",
    inputSchema: {
      type: 'object',
      properties: {
        key: { type: 'string', description: 'Touche ou combinaison au format Playwright' },
        selector: { type: 'string', description: 'Élément qui reçoit la touche (optionnel)' },
      },
      required: ['key'],
    },
  },
  {
    name: 'agent_wait_for',
    description: "Attend qu'un élément atteigne un état, qu'un texte apparaisse, ou la fin du chargement de la page.",
    inputSchema: {
      type: 'object',
      properties: {
        selector: { type: 'string', description: 'Élément attendu' },
        state: { type: 'string', enum: ['visible', 'hidden', 'attached', 'detached'], description: "État attendu (défaut visible)" },
        text: { type: 'string', description: 'Texte attendu dans la page (si pas de sélecteur)' },
        timeoutMs: { type: 'number', description: 'Délai max en ms (défaut 15000)' },
      },
    },
  },
  {
    name: 'agent_extract',
    description: "Extrait le texte (ou un attribut) d'un élément, ou de tous les éléments correspondants.",
    inputSchema: {
      type: 'object',
      properties: {
        selector: { type: 'string' },
        attribute: { type: 'string', description: "Attribut à lire (ex. href, value) au lieu du texte" },
        all: { type: 'boolean', description: 'true : tous les éléments correspondants (dans le premier cadre qui en contient)' },
      },
      required: ['selector'],
    },
  },
  {
    name: 'agent_extract_table',
    description: "Extrait les lignes d'un tableau HTML (en-têtes → clés, cellules → valeurs), même dans un cadre imbriqué.",
    inputSchema: { type: 'object', properties: { tableSelector: { type: 'string' } }, required: ['tableSelector'] },
  },
  {
    name: 'agent_screenshot',
    description: "Capture la page (ou un élément), la renvoie comme image pour que l'agent la voie, et l'enregistre sur le disque.",
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Chemin de destination (défaut output/agent-<horodatage>.png)' },
        selector: { type: 'string', description: 'Élément à capturer (optionnel)' },
        fullPage: { type: 'boolean', description: 'Page entière, au-delà de la zone visible (défaut false)' },
      },
    },
  },
  {
    name: 'agent_list_tabs',
    description: 'Liste les onglets ouverts (popups compris) et indique celui qui est piloté.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'agent_switch_tab',
    description: "Pilote un autre onglet (index donné par agent_list_tabs).",
    inputSchema: { type: 'object', properties: { index: { type: 'number' } }, required: ['index'] },
  },
  {
    name: 'agent_download',
    description: "Clique sur un élément déclenchant un téléchargement et enregistre le fichier à l'emplacement donné.",
    inputSchema: {
      type: 'object',
      properties: {
        selector: { type: 'string' },
        destination: { type: 'string', description: 'Chemin de fichier de destination (le dossier parent est créé si besoin)' },
        timeoutMs: { type: 'number', description: 'Délai max en ms (défaut 15000)' },
      },
      required: ['selector', 'destination'],
    },
  },
  {
    name: 'agent_create_folder',
    description: 'Crée un répertoire (et ses parents) sur le disque local.',
    inputSchema: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] },
  },
  {
    name: 'agent_run_steps',
    description:
      `Exécute une séquence d'étapes de macro (même moteur et vocabulaire que agent_save_macro : ${STEP_VOCABULARY}) ` +
      "directement sur l'onglet piloté, et renvoie l'objet `results` accumulé. " +
      "Pour toute action non couverte par les outils unitaires, ou pour enchaîner des actions et des boucles sans allers-retours.",
    inputSchema: {
      type: 'object',
      properties: {
        steps: { type: 'array', description: 'Séquence de steps (même format que agent_save_macro.steps)', items: STEP_ITEMS },
        params: {
          type: 'object',
          description: 'Valeurs pour les tokens {{param}} référencés dans les steps (optionnel)',
          additionalProperties: { type: 'string' },
        },
        stepDelay: { type: 'number', description: 'Délai en ms entre deux steps (défaut 300)' },
      },
      required: ['steps'],
    },
  },
  {
    name: 'agent_save_session',
    description: "Enregistre les cookies de la session pilotée (sessions/<nom>.json) pour les réutiliser (connexion déjà faite) par agent_open, la ligne de commande ou l'API.",
    inputSchema: {
      type: 'object',
      properties: { name: { type: 'string', description: "Nom de la session (défaut : celui de la session ouverte)" } },
    },
  },
  {
    name: 'agent_list_sessions',
    description: 'Liste les sessions enregistrées (sessions/*.json).',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'agent_close',
    description: 'Ferme le navigateur piloté (ses cookies sont enregistrés dans sa session).',
    inputSchema: { type: 'object', properties: {} },
  },

  // ── Macros ────────────────────────────────────────────────────────────────
  {
    name: 'agent_list_macros',
    description: 'Liste les macros enregistrées (nom, description, statut, nombre de paramètres et d’étapes).',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'agent_get_macro',
    description: "Renvoie la définition complète d'une macro (paramètres, étapes) et les paramètres que ses étapes exigent.",
    inputSchema: { type: 'object', properties: { name: { type: 'string' } }, required: ['name'] },
  },
  {
    name: 'agent_save_macro',
    description: `Enregistre une macro (séquence d'étapes) dans data/macros/<name>.json, exécutable ensuite sans intervention du modèle (agent_run_macro, \`scraper run <name>\`, API HTTP). Vocabulaire : ${STEP_VOCABULARY}.`,
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Identifiant de la macro (kebab-case ; préfixe get- pour une lecture, mise en cache par l’API)' },
        description: { type: 'string' },
        parameters: {
          type: 'array',
          description: 'Paramètres nommés attendus par la macro',
          items: {
            type: 'object',
            properties: {
              name: { type: 'string' },
              label: { type: 'string' },
              type: { type: 'string', enum: ['string', 'number', 'date'] },
              example: { type: 'string' },
            },
            required: ['name', 'label', 'type'],
          },
        },
        steps: { type: 'array', description: "Séquence d'étapes", items: STEP_ITEMS },
      },
      required: ['name', 'description', 'steps'],
    },
  },
  {
    name: 'agent_run_macro',
    description: "Exécute une macro enregistrée dans un navigateur à part (sans toucher à l'onglet piloté), comme la ligne de commande ou l'API, et renvoie son résultat. Les macros get-* passent par le cache.",
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string' },
        params: { type: 'object', description: 'Valeurs des paramètres', additionalProperties: { type: 'string' } },
        headed: { type: 'boolean', description: 'Navigateur visible (défaut false)' },
        useCache: { type: 'boolean', description: 'false : relire sans cache (défaut true)' },
        stepDelay: { type: 'number', description: 'Délai en ms entre deux steps (défaut 300)' },
      },
      required: ['name'],
    },
  },
  {
    name: 'agent_run_macro_batch',
    description: 'Exécute une macro pour chaque jeu de paramètres, l’un après l’autre ; renvoie les résultats et les erreurs par ligne.',
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string' },
        rows: { type: 'array', description: 'Un objet de paramètres par exécution', items: { type: 'object', additionalProperties: { type: 'string' } } },
        headed: { type: 'boolean', description: 'Navigateur visible (défaut false)' },
        useCache: { type: 'boolean', description: 'false : relire sans cache (défaut true)' },
      },
      required: ['name', 'rows'],
    },
  },
  {
    name: 'agent_archive_macro',
    description: "Retire une macro du jeu actif en la déplaçant dans archive/macros/ (jamais supprimée) ; macros.md est régénéré.",
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string' },
        reason: { type: 'string', description: 'Raison, notée dans archive/README.md' },
      },
      required: ['name', 'reason'],
    },
  },

  // ── Connaissance des écrans, cache, configuration ───────────────────────────
  {
    name: 'agent_list_page_maps',
    description: 'Liste les cartes de pages enregistrées (data/pages/) : écrans recensés par agent_map ou la commande map, avec leur URL, titre et nombre d’éléments.',
    inputSchema: {
      type: 'object',
      properties: { filter: { type: 'string', description: "Texte à chercher dans l'URL ou le titre (optionnel)" } },
    },
  },
  {
    name: 'agent_get_page_map',
    description: "Renvoie une carte de page enregistrée (éléments interactifs, sélecteurs) sans ouvrir de navigateur, par son slug ou son URL.",
    inputSchema: {
      type: 'object',
      properties: { slug: { type: 'string' }, url: { type: 'string' } },
    },
  },
  {
    name: 'agent_cache_info',
    description: "État du cache des résultats de macros de ce serveur MCP (réglages, entrées en vigueur). Le serveur HTTP d'Infinite Scrapper a son propre cache.",
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'agent_clear_cache',
    description: 'Vide le cache des résultats de macros de ce serveur MCP, entièrement ou pour une macro.',
    inputSchema: { type: 'object', properties: { name: { type: 'string', description: 'Macro (optionnel)' } } },
  },
  {
    name: 'agent_get_config',
    description: 'Configuration en vigueur (config.json du dossier de lancement).',
    inputSchema: { type: 'object', properties: {} },
  },
];

async function dispatch(pilote: Pilote, toolName: string, args: Record<string, any>, signal?: AbortSignal): Promise<ToolResult> {
  const currentPage = () => pilote.session.page();
  switch (toolName) {
    // ── Navigateur piloté ─────────────────────────────────────────────────────
    case 'agent_open': {
      const { nomIgnore } = await pilote.session.ouvre(args.sessionName);
      const p = await (await currentPage());
      await p.goto(args.url, { waitUntil: 'domcontentloaded', timeout: 30000 });
      return textResult({
        ok: true, url: p.url(), session: pilote.session.nom,
        ...(nomIgnore ? { avertissement: `Une session est déjà ouverte sous le nom « ${pilote.session.nom} » : le nom « ${nomIgnore} » est ignoré. agent_close puis agent_open pour changer de session.` } : {}),
      });
    }

    case 'agent_navigate': {
      const p = (await currentPage());
      await p.goto(args.url, { waitUntil: 'domcontentloaded', timeout: 30000 });
      return textResult({ ok: true, url: p.url() });
    }

    case 'agent_go_back': {
      const p = (await currentPage());
      await p.goBack({ waitUntil: 'domcontentloaded', timeout: 30000 });
      return textResult({ ok: true, url: p.url() });
    }

    case 'agent_reload': {
      const p = (await currentPage());
      await p.reload({ waitUntil: 'domcontentloaded', timeout: 30000 });
      return textResult({ ok: true, url: p.url() });
    }

    case 'agent_page_info': {
      const p = (await currentPage());
      return textResult({
        url: p.url(),
        title: await p.title().catch(() => ''),
        frames: p.frames().filter((f) => f !== p.mainFrame()).map((f) => ({ name: f.name(), url: f.url() })),
        tabs: await tabsInfo(pilote),
      });
    }

    case 'agent_read_text': {
      const p = (await currentPage());
      const maxChars = args.maxChars ?? 20000;
      if (args.selector) {
        const text = await (await locate(p, args.selector)).innerText({ timeout: 10000 });
        return textResult(truncate(text.trim(), maxChars));
      }
      const frames = await readPageText(p);
      const all = frames.map((f) => `── cadre ${f.frame} ──\n${f.text}`).join('\n\n');
      return textResult({ url: p.url(), ...truncate(all, maxChars) });
    }

    case 'agent_map': {
      const p = (await currentPage());
      return textResult(await mapPage(p, p.url()));
    }

    case 'agent_pick_element': {
      const p = (await currentPage());
      const timeoutMs = args.timeoutMs ?? 50000;
      const resultPromise = new Promise<unknown>((resolve) => {
        pilote.pendingPick = resolve;
      });
      const armedFrames = await evalInAllFrames(
        p,
        (promptText) => {
          const arm = (window as any).__agentArmPicker__;
          if (!arm) return false;
          arm(promptText);
          return true;
        },
        args.prompt ?? null,
      );
      if (armedFrames === 0) {
        pilote.pendingPick = null;
        return textResult({ error: 'Picker not present in any frame', frames: p.frames().map((f) => f.url()) });
      }
      const timeoutPromise = new Promise<unknown>((resolve) => setTimeout(() => resolve({ timedOut: true }), timeoutMs));
      const result = await avecSignal(Promise.race([resultPromise, timeoutPromise]), signal).finally(() => { pilote.pendingPick = null; });
      pilote.pendingPick = null;
      await evalInAllFrames(p, () => (window as any).__agentDisarmPicker__?.(), null);
      return textResult({ armedFrames, ...(result as object) });
    }

    case 'agent_click': {
      await (await locate((await currentPage()), args.selector)).click();
      return textResult({ ok: true });
    }

    case 'agent_hover': {
      await (await locate((await currentPage()), args.selector)).hover();
      return textResult({ ok: true });
    }

    case 'agent_fill': {
      await (await locate((await currentPage()), args.selector)).fill(args.value);
      return textResult({ ok: true });
    }

    case 'agent_select': {
      const selected = await (await locate((await currentPage()), args.selector)).selectOption(args.value);
      return textResult({ ok: true, selected });
    }

    case 'agent_check': {
      await (await locate((await currentPage()), args.selector)).setChecked(args.checked !== false);
      return textResult({ ok: true, checked: args.checked !== false });
    }

    case 'agent_press': {
      const p = (await currentPage());
      if (args.selector) await (await locate(p, args.selector)).press(args.key);
      else await p.keyboard.press(args.key);
      return textResult({ ok: true });
    }

    case 'agent_wait_for': {
      const p = (await currentPage());
      const timeout = args.timeoutMs ?? 15000;
      if (args.selector) {
        const frame = await frameWithSelector(p, args.selector);
        await avecSignal(frame.locator(args.selector).first().waitFor({ state: args.state ?? 'visible', timeout }), signal);
      } else if (args.text) {
        await p.getByText(args.text).first().waitFor({ state: 'visible', timeout });
      } else {
        await p.waitForLoadState('networkidle', { timeout });
      }
      return textResult({ ok: true, url: p.url() });
    }

    case 'agent_extract': {
      const p = (await currentPage());
      if (args.all) {
        const frame = await frameWithSelector(p, args.selector);
        const loc = frame.locator(args.selector);
        const values = args.attribute
          ? await loc.evaluateAll((els, a) => els.map((e) => e.getAttribute(a as string)), args.attribute)
          : (await loc.allTextContents()).map((t) => t.trim());
        return textResult({ count: values.length, values });
      }
      const loc = await locate(p, args.selector);
      if (args.attribute) return textResult({ value: await loc.getAttribute(args.attribute, { timeout: 10000 }) });
      const text = await loc.textContent({ timeout: 10000 });
      return textResult({ text: text?.trim() ?? '' });
    }

    case 'agent_extract_table': {
      return textResult({ rows: await extractTable((await currentPage()), args.tableSelector) });
    }

    case 'agent_screenshot': {
      const p = (await currentPage());
      const filePath = path.resolve(args.path || path.join('output', `agent-${Date.now()}.png`));
      fs.mkdirSync(path.dirname(filePath), { recursive: true });
      const buffer = args.selector
        ? await (await locate(p, args.selector)).screenshot({ path: filePath })
        : await p.screenshot({ path: filePath, fullPage: args.fullPage === true });
      return {
        content: [
          { type: 'image', data: buffer.toString('base64'), mimeType: 'image/png' },
          { type: 'text', text: JSON.stringify({ path: filePath }) },
        ],
      };
    }

    case 'agent_list_tabs': {
      return textResult(await tabsInfo(pilote));
    }

    case 'agent_switch_tab': {
      const s = (await pilote.session.attends());
      const pages = s.context.pages().filter((p) => !p.isClosed());
      const target = pages[args.index];
      if (!target) throw new Error(`Onglet ${args.index} introuvable (${pages.length} onglet(s) ouvert(s)).`);
      pilote.session.choisisPage(target);
      await target.bringToFront().catch(() => { });
      return textResult({ ok: true, index: args.index, url: target.url() });
    }

    case 'agent_download': {
      const p = (await currentPage());
      const destination = path.resolve(args.destination);
      fs.mkdirSync(path.dirname(destination), { recursive: true });
      const [download] = await Promise.all([
        p.waitForEvent('download', { timeout: args.timeoutMs ?? 15000 }),
        (await locate(p, args.selector)).click(),
      ]);
      await download.saveAs(destination);
      return textResult({ ok: true, path: destination });
    }

    case 'agent_create_folder': {
      fs.mkdirSync(path.resolve(args.path), { recursive: true });
      return textResult({ ok: true, path: path.resolve(args.path) });
    }

    case 'agent_run_steps': {
      const results = await playSteps({
        page: (await currentPage()),
        steps: args.steps as ActionStep[],
        params: (args.params ?? {}) as Record<string, string>,
        stepDelay: args.stepDelay ?? 300,
      });
      return textResult({ ok: true, results });
    }

    case 'agent_save_session': {
      const s = (await pilote.session.attends());
      const name = args.name || pilote.session.nom || 'agent';
      await saveSession(s.context, name);
      return textResult({ ok: true, session: name, path: path.resolve('sessions', `${name}.json`) });
    }

    case 'agent_list_sessions': {
      return textResult(listSessions());
    }

    case 'agent_close': {
      const { ferme, etait } = await pilote.session.ferme();
      return textResult({ ok: true, ferme, etaitOuverte: etait === 'ouverte', ...(etait === 'perdue' ? { note: 'La session était déjà perdue (fenêtre fermée) : rien à enregistrer.' } : {}) });
    }

    // ── Macros ────────────────────────────────────────────────────────────────
    case 'agent_list_macros': {
      return textResult(listMacros());
    }

    case 'agent_get_macro': {
      const macro = loadMacro(args.name);
      if (!macro) throw new Error(`Macro introuvable : ${args.name}`);
      return textResult({ macro, requiredParams: extractParamNames(macro.steps) });
    }

    case 'agent_save_macro': {
      const existing = loadMacro(args.name);
      const now = new Date().toISOString();
      const macro: MacroDefinition = {
        name: args.name,
        description: args.description,
        createdAt: existing?.createdAt ?? now,
        updatedAt: now,
        parameters: (args.parameters ?? []) as MacroParameter[],
        steps: args.steps as ActionStep[],
      };
      saveMacro(macro);
      return textResult({ ok: true, name: macro.name, requiredParams: extractParamNames(macro.steps) });
    }

    case 'agent_run_macro': {
      const config = loadConfig();
      const params = (args.params ?? {}) as Record<string, string>;
      const { result, status } = await withCache(args.name, params, config, args.useCache === false, () =>
        runMacro({ name: args.name, config, params, headed: args.headed === true, stepDelay: args.stepDelay ?? 300 }));
      return { ...textResult({ cache: status, result }), isError: !result.success };
    }

    case 'agent_run_macro_batch': {
      const config = loadConfig();
      const rows = (args.rows ?? []) as Record<string, string>[];
      if (!Array.isArray(rows) || rows.length === 0) throw new Error('rows doit contenir au moins un jeu de paramètres.');
      const results = [];
      const errors = [];
      for (let i = 0; i < rows.length; i++) {
        try {
          const { result } = await withCache(args.name, rows[i], config, args.useCache === false, () =>
            runMacro({ name: args.name, config, params: rows[i], headed: args.headed === true }));
          results.push(result);
        } catch (err) {
          errors.push({ row: i, error: (err as Error).message });
        }
      }
      return textResult({ total: rows.length, succeeded: results.filter((r) => r.success).length, results, errors });
    }

    case 'agent_archive_macro': {
      const source = getMacroPath(args.name);
      if (!fs.existsSync(source)) throw new Error(`Macro introuvable : ${args.name}`);
      const dir = path.resolve(process.cwd(), 'archive', 'macros');
      fs.mkdirSync(dir, { recursive: true });
      let target = path.join(dir, `${args.name}.json`);
      if (fs.existsSync(target)) target = path.join(dir, `${args.name}-${new Date().toISOString().slice(0, 10)}-${Date.now()}.json`);
      fs.renameSync(source, target);
      const readme = path.resolve(process.cwd(), 'archive', 'README.md');
      const line = `| \`macros/${path.basename(target)}\` | ${String(args.reason).replace(/\|/g, '/')} (archivée par l'agent le ${new Date().toISOString().slice(0, 10)}) |\n`;
      fs.appendFileSync(readme, (fs.existsSync(readme) ? '' : '# Archive\n\n| Fichier | Contenu |\n|---|---|\n') + line, 'utf8');
      syncMacrosMarkdown();
      return textResult({ ok: true, archivedTo: target });
    }

    // ── Connaissance des écrans, cache, configuration ───────────────────────────
    case 'agent_list_page_maps': {
      const filter = String(args.filter ?? '').toLowerCase();
      const maps = listPageMaps()
        .filter((m) => !filter || m.url.toLowerCase().includes(filter) || (m.title || '').toLowerCase().includes(filter))
        .map(pageMapSummary);
      return textResult({ count: maps.length, maps });
    }

    case 'agent_get_page_map': {
      let map: PageMap | null = null;
      if (args.slug) {
        const file = getPageMapPath(args.slug);
        map = fs.existsSync(file) ? (JSON.parse(fs.readFileSync(file, 'utf8')) as PageMap) : null;
      } else if (args.url) {
        map = loadPageMap(args.url);
      } else {
        throw new Error('Indiquer slug ou url.');
      }
      if (!map) throw new Error('Carte de page introuvable (voir agent_list_page_maps).');
      return textResult(map);
    }

    case 'agent_cache_info': {
      return textResult(cacheInfo(loadConfig()));
    }

    case 'agent_clear_cache': {
      return textResult({ ok: true, removed: clearCache(args.name) });
    }

    case 'agent_get_config': {
      return textResult(loadConfig());
    }

    default:
      throw new Error(`Unknown tool: ${toolName}`);
  }
}

/** Le serveur MCP, sans transport (les tests le branchent sur un transport en mémoire). */
export function creeServeur() {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { Server } = require('@modelcontextprotocol/sdk/server/index.js');
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { CallToolRequestSchema, ListToolsRequestSchema } = require('@modelcontextprotocol/sdk/types.js');

  const pilote = new Pilote();
  const server = new Server(
    { name: 'prestast-infinite-scraper-agent', version: '1.1.0' },
    { capabilities: { tools: {} } },
  );

  server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: TOOLS }));

  server.setRequestHandler(CallToolRequestSchema, async (request: any, extra: ExtraAppel) => {
    const { name, arguments: args } = request.params;
    const arrete = demarreProgression(extra, () => {
      const e = pilote.file.etat();
      return e.enCours ? `${e.enCours} en cours${e.enAttente ? `, ${e.enAttente} appel(s) en attente` : ''}` : `${name} en attente`;
    });
    try {
      if (HORS_FILE.has(name)) return await avecSignal(dispatch(pilote, name, args ?? {}, extra?.signal), extra?.signal);
      return await pilote.file.execute(name, extra?.signal, (signal) => dispatch(pilote, name, args ?? {}, signal));
    } catch (err) {
      const { message, details } = traduisErreur(err, pilote.session.etat === 'perdue' ? pilote.session.raisonPerte : null);
      return { ...textResult({ error: message, ...(details ? { details } : {}) }), isError: true };
    } finally {
      arrete();
    }
  });
  return Object.assign(server, { pilote });
}

/** Branche le serveur sur l'entrée et la sortie standard (lancement par un client MCP), avec sa fin propre. */
export async function demarre(): Promise<void> {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { StdioServerTransport } = require('@modelcontextprotocol/sdk/server/stdio.js');
  const serveur = creeServeur();
  await serveur.connect(new StdioServerTransport());
  // client_parti (reseaux/session.json) : fin de l'entrée standard, SIGTERM, SIGINT. Cookies enregistrés, navigateur
  // fermé, puis sortie : aucun Chromium orphelin.
  let fini = false;
  const finPropre = async (pourquoi: string) => {
    if (fini) return;
    fini = true;
    console.error(`[agentServer] ${pourquoi} : fermeture du navigateur`);
    await serveur.pilote.session.ferme().catch(() => undefined);
    process.exit(0);
  };
  process.stdin.on('end', () => void finPropre('fin de l\'entrée standard'));
  process.stdin.on('close', () => void finPropre('entrée standard fermée'));
  process.on('SIGTERM', () => void finPropre('SIGTERM'));
  process.on('SIGINT', () => void finPropre('SIGINT'));
}

if (require.main === module) {
  demarre().catch((err) => {
    console.error('[agentServer] Fatal error:', err);
    process.exit(1);
  });
}
