// Serveur MCP d'Infinite Scrapper : un agent pilote une page en plusieurs étapes pendant qu'un humain regarde la
// fenêtre. Les outils de pilotage vivent dans outils-pilotage.ts ; ce fichier garde les outils de macros, de cartes
// enregistrées, de cache et de configuration (fonctions secondaires), la file des appels et le transport.
import '../navigateurs.js'; // en premier : pose l'emplacement des navigateurs avant le chargement de Playwright
import * as fs from 'fs';
import * as path from 'path';
import type { Tool } from '@modelcontextprotocol/sdk/types.js';
import { loadConfig } from '../config.js';
import { listPageMaps, loadPageMap, getPageMapPath } from '../browser/mapper.js';
import { extractParamNames } from '../browser/player.js';
import { saveMacro, loadMacro, listMacros, getMacroPath, syncMacrosMarkdown } from '../macros/store.js';
import { runMacro } from '../macros/runner.js';
import { withCache, cacheInfo, clearCache } from '../server/cache.js';
import { MacroDefinition, MacroParameter, ActionStep, PageMap } from '../types/index.js';
import { Pilote } from './pilote.js';
import { avecSignal } from './file.js';
import { traduisErreur } from './erreurs.js';
import { demarreProgression, ExtraAppel } from './progression.js';
import { OUTILS_PILOTAGE, NOMS_PILOTAGE, executePilotage, textResult, ToolResult } from './outils-pilotage.js';

export { Pilote };

// Le transport stdio réserve la sortie standard aux messages JSON-RPC : tous les journaux du moteur
// (player, runner, launcher…) partent sur la sortie d'erreur, sinon ils corrompraient le protocole.
for (const level of ['log', 'info', 'debug', 'warn'] as const) {
  console[level] = (...args: unknown[]) => console.error(...args);
}

// Outils qui ne touchent pas le navigateur piloté : ils passent hors file (reseaux/file.json, note). Les lectures de
// la session (agent_page_info, agent_list_tabs) restent dans la file : rangées dans l'ordre d'arrivée, elles attendent
// un agent_open arrivé juste avant elles, même si son ouverture n'a pas encore commencé (E3).
const HORS_FILE = new Set([
  'agent_list_sessions', 'agent_create_folder',
  'agent_list_macros', 'agent_get_macro', 'agent_save_macro', 'agent_run_macro', 'agent_run_macro_batch', 'agent_archive_macro',
  'agent_list_page_maps', 'agent_get_page_map', 'agent_cache_info', 'agent_clear_cache', 'agent_get_config',
]);

const pageMapSummary = (m: PageMap) => ({ slug: m.slug, url: m.url, title: m.title, capturedAt: m.capturedAt, elements: m.elements.length });

// Schéma commun des étapes de macro (vocabulaire du moteur src/browser/player.ts)
const STEP_ITEMS = { type: 'object', additionalProperties: true, properties: { action: { type: 'string' } }, required: ['action'] };
const STEP_VOCABULARY =
  'navigate, fill, click, clickByText, select, check, uncheck, press, waitForSelector, waitForNavigation, extract, ' +
  'extractTableRow, extractTable, clickTableRow, evaluateRows, screenshot, createFolder, writeText, download, downloadAll, ' +
  'goBack, forEachTableRow (avec pagination). Référence complète : docs/macros.md';

// Every "array" schema below MUST declare "items" — MCP clients reject array schemas without it.
const OUTILS_MACROS: Tool[] = [
  { name: 'agent_list_macros', description: 'Macros : liste les macros enregistrées (nom, description, statut, nombre de paramètres et d’étapes).', inputSchema: { type: 'object', properties: {} } },
  { name: 'agent_get_macro', description: "Macros : renvoie la définition complète d'une macro (paramètres, étapes) et les paramètres que ses étapes exigent.", inputSchema: { type: 'object', properties: { name: { type: 'string' } }, required: ['name'] } },
  {
    name: 'agent_save_macro',
    description: `Macros : enregistre une macro (séquence d'étapes) dans data/macros/<name>.json, exécutable ensuite sans intervention du modèle (agent_run_macro, \`scraper run <name>\`, API HTTP). Vocabulaire : ${STEP_VOCABULARY}.`,
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Identifiant de la macro (kebab-case)' },
        description: { type: 'string' },
        parameters: {
          type: 'array', description: 'Paramètres nommés attendus par la macro',
          items: { type: 'object', properties: { name: { type: 'string' }, label: { type: 'string' }, type: { type: 'string', enum: ['string', 'number', 'date'] }, example: { type: 'string' } }, required: ['name', 'label', 'type'] },
        },
        steps: { type: 'array', description: "Séquence d'étapes", items: STEP_ITEMS },
      },
      required: ['name', 'description', 'steps'],
    },
  },
  {
    name: 'agent_run_macro',
    description: "Macros : exécute une macro enregistrée dans un AUTRE navigateur (sans fenêtre par défaut), sans toucher à l'onglet piloté, et renvoie son résultat. Les macros que config.json met en cache passent par le cache.",
    inputSchema: { type: 'object', properties: { name: { type: 'string' }, params: { type: 'object', description: 'Valeurs des paramètres', additionalProperties: { type: 'string' } }, headed: { type: 'boolean', description: 'Navigateur visible (défaut false)' }, useCache: { type: 'boolean', description: 'false : relire sans cache (défaut true)' }, stepDelay: { type: 'number', description: 'Délai en ms entre deux steps (défaut 300)' } }, required: ['name'] },
  },
  {
    name: 'agent_run_macro_batch',
    description: 'Macros : exécute une macro pour chaque jeu de paramètres, l’un après l’autre, dans un autre navigateur ; renvoie les résultats et les erreurs par ligne.',
    inputSchema: { type: 'object', properties: { name: { type: 'string' }, rows: { type: 'array', description: 'Un objet de paramètres par exécution', items: { type: 'object', additionalProperties: { type: 'string' } } }, headed: { type: 'boolean' }, useCache: { type: 'boolean' } }, required: ['name', 'rows'] },
  },
  { name: 'agent_archive_macro', description: "Macros : retire une macro du jeu actif en la déplaçant dans archive/macros/ (jamais supprimée) ; macros.md est régénéré.", inputSchema: { type: 'object', properties: { name: { type: 'string' }, reason: { type: 'string', description: 'Raison, notée dans archive/README.md' } }, required: ['name', 'reason'] } },
  { name: 'agent_list_page_maps', description: 'Cartes enregistrées : liste les cartes de pages de data/pages/ (écrans recensés par agent_map ou la commande map).', inputSchema: { type: 'object', properties: { filter: { type: 'string', description: "Texte à chercher dans l'URL ou le titre (optionnel)" } } } },
  { name: 'agent_get_page_map', description: "Cartes enregistrées : renvoie une carte de page enregistrée, sans ouvrir de navigateur, par son slug ou son URL.", inputSchema: { type: 'object', properties: { slug: { type: 'string' }, url: { type: 'string' } } } },
  { name: 'agent_cache_info', description: "Cache : état du cache des résultats de macros de ce serveur MCP.", inputSchema: { type: 'object', properties: {} } },
  { name: 'agent_clear_cache', description: 'Cache : vide le cache des résultats de macros, entièrement ou pour une macro.', inputSchema: { type: 'object', properties: { name: { type: 'string', description: 'Macro (optionnel)' } } } },
  { name: 'agent_get_config', description: 'Configuration en vigueur (config.json à la racine du dépôt).', inputSchema: { type: 'object', properties: {} } },
];

// Les annotations MCP de chaque outil, pour qu'un client distingue une lecture d'une action et demande confirmation à
// bon escient. readOnlyHint : ne change ni la page ni le disque (hors cartes et journaux) ; destructiveHint : peut
// défaire ou écraser quelque chose ; openWorldHint : parle au web.
const LECTURES = new Set([
  'agent_page_info', 'agent_snapshot', 'agent_read_text', 'agent_map', 'agent_extract', 'agent_extract_table', 'agent_list_tabs',
  'agent_wait_for', 'agent_wait_for_url', 'agent_list_sessions', 'agent_list_macros', 'agent_get_macro', 'agent_list_page_maps',
  'agent_get_page_map', 'agent_cache_info', 'agent_get_config',
]);
const DESTRUCTIFS = new Set(['agent_close', 'agent_close_tab', 'agent_save_macro', 'agent_archive_macro', 'agent_clear_cache', 'agent_evaluate', 'agent_run_steps', 'agent_save_session']);
const IDEMPOTENTS = new Set([...LECTURES, 'agent_bar', 'agent_dialog_policy', 'agent_create_folder', 'agent_switch_tab', 'agent_save_session', 'agent_navigate', 'agent_reload']);
const HORS_WEB = new Set(['agent_list_sessions', 'agent_create_folder', 'agent_save_session', 'agent_close', 'agent_bar', 'agent_dialog_policy',
  'agent_list_macros', 'agent_get_macro', 'agent_save_macro', 'agent_archive_macro', 'agent_list_page_maps', 'agent_get_page_map', 'agent_cache_info', 'agent_clear_cache', 'agent_get_config']);

function annote(o: Tool): Tool {
  return {
    ...o,
    annotations: {
      readOnlyHint: LECTURES.has(o.name),
      destructiveHint: DESTRUCTIFS.has(o.name),
      idempotentHint: IDEMPOTENTS.has(o.name),
      openWorldHint: !HORS_WEB.has(o.name),
    },
  };
}

export const TOOLS: Tool[] = [...OUTILS_PILOTAGE, ...OUTILS_MACROS].map(annote);

/** Les instructions données aux clients MCP au démarrage, relues dans src/mcp/instructions.md (copié dans dist/). */
export const INSTRUCTIONS = fs.readFileSync(path.join(__dirname, 'instructions.md'), 'utf8');
const RACINE_DEPOT = path.resolve(__dirname, '..', '..');
const RESSOURCES = [
  { uri: 'infinite-scraper://guide', name: 'guide', title: 'Guide du serveur MCP', description: 'Les instructions du serveur : parcours type, sélecteurs, humain, obstacles.', mimeType: 'text/markdown', lis: () => INSTRUCTIONS },
  { uri: 'infinite-scraper://docs/macros', name: 'docs-macros', title: 'Référence des macros', description: 'Format des macros et de chaque étape (docs/macros.md), pour agent_save_macro et agent_run_steps.', mimeType: 'text/markdown', lis: () => fs.readFileSync(path.join(RACINE_DEPOT, 'docs', 'macros.md'), 'utf8') },
];

async function dispatch(pilote: Pilote, toolName: string, args: Record<string, any>, signal?: AbortSignal): Promise<ToolResult> {
  if (NOMS_PILOTAGE.has(toolName)) return executePilotage(pilote, toolName, args, signal);
  switch (toolName) {
    case 'agent_list_macros': return textResult(listMacros());
    case 'agent_get_macro': {
      const macro = loadMacro(args.name);
      if (!macro) throw new Error(`Macro introuvable : ${args.name}`);
      return textResult({ macro, requiredParams: extractParamNames(macro.steps) });
    }
    case 'agent_save_macro': {
      const existing = loadMacro(args.name);
      const now = new Date().toISOString();
      const macro: MacroDefinition = {
        name: args.name, description: args.description, createdAt: existing?.createdAt ?? now, updatedAt: now,
        parameters: (args.parameters ?? []) as MacroParameter[], steps: args.steps as ActionStep[],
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
          const { result } = await withCache(args.name, rows[i], config, args.useCache === false, () => runMacro({ name: args.name, config, params: rows[i], headed: args.headed === true }));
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
    case 'agent_list_page_maps': {
      const filter = String(args.filter ?? '').toLowerCase();
      const maps = listPageMaps().filter((m) => !filter || m.url.toLowerCase().includes(filter) || (m.title || '').toLowerCase().includes(filter)).map(pageMapSummary);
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
    case 'agent_cache_info': return textResult(cacheInfo(loadConfig()));
    case 'agent_clear_cache': return textResult({ ok: true, removed: clearCache(args.name) });
    case 'agent_get_config': return textResult(loadConfig());
    default:
      throw new Error(`Outil inconnu : ${toolName}`);
  }
}

/** Le serveur MCP, sans transport (les tests le branchent sur un transport en mémoire). */
export function creeServeur() {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { Server } = require('@modelcontextprotocol/sdk/server/index.js');
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { CallToolRequestSchema, ListToolsRequestSchema, ListResourcesRequestSchema, ReadResourceRequestSchema } = require('@modelcontextprotocol/sdk/types.js');

  const pilote = new Pilote();
  // Le nom du serveur reste celui que les clients existants connaissent (point ouvert, voir le README) ; la version suit
  // package.json.
  const version = JSON.parse(fs.readFileSync(path.join(RACINE_DEPOT, 'package.json'), 'utf8')).version as string;
  const server = new Server(
    { name: 'prestast-infinite-scraper-agent', title: 'Infinite Scrapper', version },
    { capabilities: { tools: {}, resources: {} }, instructions: INSTRUCTIONS },
  );

  server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: TOOLS }));
  server.setRequestHandler(ListResourcesRequestSchema, async () => ({
    resources: RESSOURCES.map(({ uri, name, title, description, mimeType }) => ({ uri, name, title, description, mimeType })),
  }));
  server.setRequestHandler(ReadResourceRequestSchema, async (request: any) => {
    const r = RESSOURCES.find((x) => x.uri === request.params.uri);
    if (!r) throw new Error(`Ressource inconnue : ${request.params.uri}`);
    return { contents: [{ uri: r.uri, mimeType: r.mimeType, text: r.lis() }] };
  });

  server.setRequestHandler(CallToolRequestSchema, async (request: any, extra: ExtraAppel) => {
    const { name, arguments: args } = request.params;
    const arrete = demarreProgression(extra, () => {
      const e = pilote.file.etat();
      return e.enCours ? `${e.enCours} en cours${e.enAttente ? `, ${e.enAttente} appel(s) en attente` : ''}` : `${name} en attente`;
    });
    try {
      if (HORS_FILE.has(name)) return await avecSignal(dispatch(pilote, name, args ?? {}, extra?.signal), extra?.signal);
      const a = args ?? {};
      const cible = a.selector ?? (a.ref !== undefined ? `ref ${a.ref}` : a.url ?? a.text ?? a.key ?? '');
      const libelle = `${name.replace(/^agent_/, '')}${cible ? ` · ${String(cible).slice(0, 80)}` : ''}`;
      return await pilote.file.execute(name, extra?.signal, (signal) => dispatch(pilote, name, a, signal), libelle);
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
