// Les outils de pilotage du navigateur (lot 3 : E4, E5, E6, E9, E10, E16). Chaque outil d'action passe par
// trouve() (premier élément visible, échec rapide avec diagnostic) et par agit() (l'état qui résulte du geste).
import * as fs from 'fs';
import * as path from 'path';
import type { Tool } from '@modelcontextprotocol/sdk/types.js';
import type { Frame, Page } from 'playwright';
import { saveSession, listSessions } from '../browser/launcher.js';
import { mapPage } from '../browser/mapper.js';
import { playSteps } from '../browser/player.js';
import { ActionStep } from '../types/index.js';
import { Pilote } from './pilote.js';
import { trouve, cadres, Cible, nomDeCadre, DELAI_CIBLE_MS, MESSAGE_CAPTCHA } from './cible.js';
import { MARQUEURS_CAPTCHA } from './obstacles.js';
import { candidatsDeLElement, recupere } from './ressources.js';
import { texteObstacle } from './pilote.js';
import { agit, PolitiqueDialogue } from './action.js';
import { instantane } from './instantane.js';
import { STYLE_CAPTURE, interceptePar } from './barre.js';
import { avecSignal } from './file.js';
import { ErreurOutil } from './erreurs.js';

type Content = { type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string };
export type ToolResult = { content: Content[]; isError?: boolean };

export function textResult(data: unknown): ToolResult {
  return { content: [{ type: 'text', text: typeof data === 'string' ? data : JSON.stringify(data, null, 2) }] };
}

const DELAI_GESTE_MS = 10000;

// ── Les arguments communs de la cible ────────────────────────────────────────────────────────────────────────────
const CIBLE = {
  selector: { type: 'string', description: 'Sélecteur Playwright : CSS (traverse le shadow DOM ouvert), text=…, role=…[name="…"], >> nth=N, :visible.' },
  ref: { type: 'number', description: 'Numéro [ref=N] du dernier agent_snapshot, à la place de selector (vaut jusqu\'à la navigation suivante).' },
  frame: { type: ['string', 'number'], description: 'Cadre où chercher : index (0 = principal), nom, ou partie de son URL. Défaut : tous les cadres.' },
  includeHidden: { type: 'boolean', description: 'true : viser aussi un élément caché (défaut : le premier élément VISIBLE).' },
  timeoutMs: { type: 'number', description: `Délai pour trouver l'élément (défaut ${DELAI_CIBLE_MS} ms), puis pour le geste (défaut ${DELAI_GESTE_MS} ms).` },
};
const RESULTAT_ACTION = 'Rend { ok, cible: { selecteur, count, visibles, tag, texte, visible, cadre }, url, titre, navigation, nouveauxOnglets: [{ index, url }], dialogues, telechargements }.';
const CHOIX = 'Plusieurs éléments correspondent : le premier visible est pris, et la cible rendue dit combien correspondaient. Aucun : échec en timeoutMs avec un diagnostic.';

const vide = { type: 'object' as const, properties: {} };

export const OUTILS_PILOTAGE: Tool[] = [
  {
    name: 'agent_open',
    description: "Ouvre le navigateur piloté (fenêtre visible, qu'un humain regarde) et navigue vers l'URL. Premier outil à appeler. Réutilise la session ouverte ; un autre sessionName est alors signalé (avertissement), pas appliqué. Les cookies de sessions/<nom>.json sont rechargés. Rend { ok, url, session }.",
    inputSchema: { type: 'object', properties: { url: { type: 'string', description: 'URL à ouvrir' }, sessionName: { type: 'string', description: "Nom de session pour isoler les cookies (défaut : 'agent')" } }, required: ['url'] },
  },
  { name: 'agent_navigate', description: "Navigue vers une URL dans l'onglet piloté (attend domcontentloaded, 30 s au plus). " + RESULTAT_ACTION, inputSchema: { type: 'object', properties: { url: { type: 'string' } }, required: ['url'] } },
  { name: 'agent_go_back', description: "Revient à la page précédente de l'onglet piloté. " + RESULTAT_ACTION, inputSchema: vide },
  { name: 'agent_reload', description: "Recharge la page de l'onglet piloté. " + RESULTAT_ACTION, inputSchema: vide },
  { name: 'agent_page_info', description: "Décrit la page pilotée : URL, titre, cadres (avec leur index, pour l'argument frame) et onglets. Rend { url, title, frames, tabs }.", inputSchema: vide },
  {
    name: 'agent_snapshot',
    description: "Instantané d'accessibilité de la page (tous les cadres, shadow DOM ouvert compris) : rôles, noms et textes en arbre YAML, chaque élément interactif numéroté [ref=N]. Premier choix pour comprendre une page et viser un élément : passer ref: N aux outils d'action. Les numéros valent jusqu'à la navigation suivante ou au prochain instantané.",
    inputSchema: { type: 'object', properties: { selector: { type: 'string', description: "Restreint l'instantané à un élément (optionnel)" }, maxChars: { type: 'number', description: 'Longueur maximale (défaut 30000)' } } },
  },
  {
    name: 'agent_read_text',
    description: "Lit le texte visible de la page (tous les cadres) ou d'un élément. Avec un sélecteur : premier élément visible, et la cible lue est rendue. " + CHOIX,
    inputSchema: { type: 'object', properties: { ...CIBLE, maxChars: { type: 'number', description: 'Longueur maximale (défaut 20000)' } } },
  },
  {
    name: 'agent_map',
    description: "Liste les éléments interactifs de la page telle qu'elle est maintenant (tous les cadres, shadow DOM ouvert compris, sans cache) avec un sélecteur CSS pour chacun ; la carte est aussi enregistrée dans data/pages/. agent_snapshot est en général plus lisible.",
    inputSchema: vide,
  },
  {
    name: 'agent_pick_element',
    description: "Demande à l'humain de cliquer sur un élément de la page et rend ses informations (sélecteur, libellé, colonne de tableau…). Attend son clic au plus timeoutMs (défaut 50000, sous le délai de 60 s des clients ; la progression est envoyée).",
    inputSchema: { type: 'object', properties: { prompt: { type: 'string', description: "Message affiché à l'humain" }, timeoutMs: { type: 'number', description: 'Délai max en ms (défaut 50000)' } } },
  },
  {
    name: 'agent_wait_for_user',
    description: "Demande une action à l'humain qui regarde la fenêtre (se connecter, double authentification, CAPTCHA…) : le message s'affiche dans la barre de contrôle avec les boutons « Terminé » et « Abandonner », et l'outil attend l'un des deux, au plus timeoutMs (défaut 50000, sous le délai de 60 s des clients ; la progression est envoyée). Rend { termine } ou { abandonne }, ou { enAttente } si le délai expire (rappeler l'outil pour attendre encore).",
    inputSchema: { type: 'object', properties: { message: { type: 'string', description: 'Ce que l\'humain doit faire, en une phrase' }, timeoutMs: { type: 'number' } }, required: ['message'] },
  },
  {
    name: 'agent_wait_for_obstacle',
    description: "Attend que l'humain résolve l'obstacle signalé (CAPTCHA, page de défi) : la barre l'y invite, et l'outil attend un événement (le marqueur du défi disparaît, la page navigue, ou l'humain clique « Terminé » ou « Abandonner »), puis refait une détection. Le serveur ne résout jamais un CAPTCHA lui-même. Rend { etat: leve | toujours_la | abandonne | en_attente }. Délai : timeoutMs (défaut 50000).",
    inputSchema: { type: 'object', properties: { timeoutMs: { type: 'number' } } },
  },
  {
    name: 'agent_save_resource',
    description: "Enregistre le fichier ORIGINAL d'une image (ou d'une autre ressource) : par url, ou par un élément (selector ou ref : lien vers un fichier, currentSrc, plus grande entrée de srcset, src, dans cet ordre). Essaie la réponse déjà reçue par le navigateur, une requête avec les cookies et le référent, fetch dans la page, puis un onglet d'arrière-plan ; contrôle le type par les premiers octets et refuse un corps HTML. Rend { chemin (absolu), url, moyen, statut, type, taille, sha256, essais }, plus l'image si elle pèse moins de 1 Mo.",
    inputSchema: { type: 'object', properties: { ...CIBLE, url: { type: 'string' }, destination: { type: 'string', description: 'Chemin du fichier (défaut output/ressources/<nom d\'origine>)' }, anyType: { type: 'boolean', description: 'true : accepter un type que les premiers octets ne reconnaissent pas (jamais du HTML)' } } },
  },
  {
    name: 'agent_bar',
    description: "Masque (visible: false) ou réaffiche (visible: true) la barre de contrôle qui montre à l'humain que la page est pilotée et l'action en cours. À n'utiliser QUE sur demande expresse de l'humain : la barre est affichée par défaut, une poignée reste visible quand elle est masquée, et chaque action rappelle barre: \"masquee\" tant qu'elle l'est. Les captures ne la montrent jamais.",
    inputSchema: { type: 'object', properties: { visible: { type: 'boolean' } }, required: ['visible'] },
  },
  {
    name: 'agent_click',
    description: "Clique sur un élément (selector, ref, role et name, ou text) ou à des coordonnées x, y de la fenêtre (seul recours pour un shadow DOM fermé ou un canvas). " + CHOIX + ' ' + RESULTAT_ACTION,
    inputSchema: { type: 'object', properties: { ...CIBLE, role: { type: 'string', description: 'Rôle ARIA (button, link…) ; avec name' }, name: { type: 'string', description: 'Nom accessible, avec role' }, text: { type: 'string', description: 'Texte visible de l\'élément' }, x: { type: 'number' }, y: { type: 'number' }, button: { type: 'string', enum: ['left', 'right', 'middle'] }, clickCount: { type: 'number' } } },
  },
  { name: 'agent_hover', description: 'Survole un élément (menus déroulants, infobulles). ' + CHOIX + ' ' + RESULTAT_ACTION, inputSchema: { type: 'object', properties: { ...CIBLE } } },
  { name: 'agent_fill', description: "Remplace le contenu d'un champ par la valeur donnée, d'un coup. Pour un champ qui réagit à chaque touche (recherche à suggestions, éditeur riche), agent_type. " + CHOIX + ' ' + RESULTAT_ACTION, inputSchema: { type: 'object', properties: { ...CIBLE, value: { type: 'string' } }, required: ['value'] } },
  { name: 'agent_type', description: "Tape un texte touche par touche, dans l'élément visé ou, sans cible, dans l'élément qui a le focus. " + RESULTAT_ACTION, inputSchema: { type: 'object', properties: { ...CIBLE, text: { type: 'string' }, delayMs: { type: 'number', description: 'Pause entre deux touches (défaut 30)' } }, required: ['text'] } },
  { name: 'agent_select', description: 'Sélectionne une valeur (ou un libellé) dans un <select>. ' + CHOIX + ' ' + RESULTAT_ACTION, inputSchema: { type: 'object', properties: { ...CIBLE, value: { type: 'string' } }, required: ['value'] } },
  { name: 'agent_check', description: 'Coche ou décoche une case ou un bouton radio. ' + CHOIX + ' ' + RESULTAT_ACTION, inputSchema: { type: 'object', properties: { ...CIBLE, checked: { type: 'boolean', description: 'true pour cocher (défaut), false pour décocher' } } } },
  {
    name: 'agent_press',
    description: "Appuie sur une touche (Enter, Tab, Escape, Control+A…). SANS sélecteur, la touche va à l'élément qui a le focus : c'est la bonne forme juste après agent_fill, car certaines pages remplacent le champ pendant la saisie. " + RESULTAT_ACTION,
    inputSchema: { type: 'object', properties: { ...CIBLE, key: { type: 'string', description: 'Touche ou combinaison au format Playwright' } }, required: ['key'] },
  },
  {
    name: 'agent_scroll',
    description: "Fait défiler : la page ou un conteneur (selector) de dy pixels (défaut : une hauteur d'écran), jusqu'à un élément (toElement), ou jusqu'à ce que `count` nouveaux éléments de `untilSelector` apparaissent (chargement infini). La fin vient de l'apparition des éléments, ou de la hauteur qui ne change plus après un défilement. Rend { ajoutes, total, finAtteinte } en plus du résultat d'action.",
    inputSchema: { type: 'object', properties: { ...CIBLE, dy: { type: 'number' }, toElement: { type: 'string', description: 'Sélecteur de l\'élément à amener à l\'écran' }, untilSelector: { type: 'string' }, count: { type: 'number', description: 'Nombre de nouveaux éléments attendus (avec untilSelector)' } } },
  },
  { name: 'agent_upload', description: "Téléverse des fichiers (chemins absolus) dans un champ <input type=file> (caché ou non). " + RESULTAT_ACTION, inputSchema: { type: 'object', properties: { ...CIBLE, files: { type: 'array', items: { type: 'string' }, description: 'Chemins des fichiers' } }, required: ['files'] } },
  {
    name: 'agent_wait_for',
    description: "Attend qu'un élément atteigne un état (visible par défaut : premier élément visible, tous les cadres), qu'un texte apparaisse (tous les cadres), ou, sans argument, l'événement load de la page. Délai : timeoutMs (défaut 15000). Rend ce qui a été attendu.",
    inputSchema: { type: 'object', properties: { ...CIBLE, state: { type: 'string', enum: ['visible', 'hidden', 'attached', 'detached'] }, text: { type: 'string', description: 'Texte attendu (si pas de sélecteur)' } } },
  },
  { name: 'agent_wait_for_url', description: "Attend que l'URL de l'onglet piloté contienne un texte (ou corresponde à /expression/). Délai : timeoutMs (défaut 15000).", inputSchema: { type: 'object', properties: { url: { type: 'string' }, timeoutMs: { type: 'number' } }, required: ['url'] } },
  {
    name: 'agent_extract',
    description: "Extrait le texte, un attribut (attribute : valeur écrite dans la page, par exemple href=\"/relatif\") ou une propriété DOM (property : valeur calculée, par exemple href résolu en URL absolue, currentSrc, value) d'un élément, ou de tous (all). Un résultat vide rend le diagnostic du sélecteur.",
    inputSchema: { type: 'object', properties: { ...CIBLE, attribute: { type: 'string' }, property: { type: 'string' }, all: { type: 'boolean', description: 'true : tous les éléments correspondants, du cadre qui en a le plus' } } },
  },
  { name: 'agent_extract_table', description: "Extrait les lignes d'un tableau HTML (en-têtes → clés, cellules → valeurs), dans tous les cadres.", inputSchema: { type: 'object', properties: { tableSelector: { type: 'string' }, frame: CIBLE.frame }, required: ['tableSelector'] } },
  { name: 'agent_evaluate', description: "Évalue une expression JavaScript courte dans la page (cadre principal, ou frame) et rend son résultat sérialisé en JSON, tronqué à maxChars (défaut 20000).", inputSchema: { type: 'object', properties: { expression: { type: 'string' }, frame: CIBLE.frame, maxChars: { type: 'number' } }, required: ['expression'] } },
  {
    name: 'agent_screenshot',
    description: "Capture la page (ou un élément : premier visible), la renvoie comme image et l'enregistre (chemin absolu rendu). Une capture est une image recompressée à la résolution de l'écran, jamais le fichier d'origine d'une image de la page.",
    inputSchema: { type: 'object', properties: { ...CIBLE, path: { type: 'string', description: 'Chemin de destination (défaut output/agent-<horodatage>.png)' }, fullPage: { type: 'boolean' } } },
  },
  { name: 'agent_list_tabs', description: 'Liste les onglets ouverts (fenêtres surgissantes comprises) et indique celui qui est piloté.', inputSchema: vide },
  { name: 'agent_switch_tab', description: "Pilote un autre onglet (index donné par agent_list_tabs ou par nouveauxOnglets d'une action).", inputSchema: { type: 'object', properties: { index: { type: 'number' } }, required: ['index'] } },
  { name: 'agent_new_tab', description: "Ouvre un nouvel onglet (à l'URL donnée s'il y en a une) et le pilote.", inputSchema: { type: 'object', properties: { url: { type: 'string' } } } },
  { name: 'agent_close_tab', description: "Ferme un onglet (défaut : l'onglet piloté) ; un onglet restant est alors piloté. Le dernier onglet ne se ferme pas ainsi (agent_close).", inputSchema: { type: 'object', properties: { index: { type: 'number' } } } },
  {
    name: 'agent_download',
    description: "Clique sur un élément qui déclenche un téléchargement et enregistre le fichier à l'emplacement donné (chemin absolu rendu). Pour le fichier d'une image affichée, qui ne déclenche pas de téléchargement, voir agent_save_resource.",
    inputSchema: { type: 'object', properties: { ...CIBLE, destination: { type: 'string', description: 'Chemin de destination (dossier parent créé si besoin)' } }, required: ['destination'] },
  },
  {
    name: 'agent_dialog_policy',
    description: "Règle la réponse aux dialogues alert/confirm/prompt : refuser (défaut), accepter, ou laisser (l'humain répond dans la fenêtre). Chaque action dit les dialogues apparus et la réponse donnée. Rend aussi le journal des dialogues.",
    inputSchema: { type: 'object', properties: { policy: { type: 'string', enum: ['refuser', 'accepter', 'laisser'] } } },
  },
  { name: 'agent_create_folder', description: 'Crée un répertoire (et ses parents) sur le disque local ; rend son chemin absolu.', inputSchema: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] } },
  {
    name: 'agent_run_steps',
    description: "Exécute une séquence d'étapes de macro (vocabulaire de agent_save_macro) directement sur l'onglet piloté, et renvoie l'objet results accumulé.",
    inputSchema: { type: 'object', properties: { steps: { type: 'array', description: 'Séquence de steps', items: { type: 'object', additionalProperties: true, properties: { action: { type: 'string' } }, required: ['action'] } }, params: { type: 'object', additionalProperties: { type: 'string' } }, stepDelay: { type: 'number' } }, required: ['steps'] },
  },
  { name: 'agent_save_session', description: "Enregistre les cookies de la session pilotée (sessions/<nom>.json), par défaut sous le nom de la session ouverte, pour les retrouver au prochain agent_open.", inputSchema: { type: 'object', properties: { name: { type: 'string', description: 'Nom (défaut : celui de la session ouverte)' } } } },
  { name: 'agent_list_sessions', description: 'Liste les sessions de cookies enregistrées (sessions/*.json).', inputSchema: vide },
  { name: 'agent_close', description: 'Ferme le navigateur piloté (ses cookies sont enregistrés dans sa session).', inputSchema: vide },
];

export const NOMS_PILOTAGE = new Set(OUTILS_PILOTAGE.map((o) => o.name));

// ── Les aides ─────────────────────────────────────────────────────────────────────────────────────────────────────

/** Résout la cible d'un outil : ref du dernier instantané, role et name, text, ou selector. */
async function vise(pilote: Pilote, page: Page, args: Record<string, any>, defaut: { includeHidden?: boolean } = {}): Promise<Cible> {
  let selecteur: string | undefined = args.selector;
  let frame = args.frame;
  if (args.ref !== undefined && args.ref !== null) {
    const r = pilote.refs.resous(page, args.ref);
    selecteur = r.selecteur;
    frame = r.frame;
  } else if (!selecteur && args.role) {
    selecteur = args.name ? `role=${args.role}[name="${String(args.name).replace(/"/g, '\\"')}"]` : `role=${args.role}`;
  } else if (!selecteur && args.text) {
    selecteur = `text=${args.text}`;
  }
  return trouve(page, selecteur as string, { frame, includeHidden: args.includeHidden ?? defaut.includeHidden, timeoutMs: args.timeoutMs });
}

const aUneCible = (args: Record<string, any>) => !!(args.selector || args.ref !== undefined || args.role || args.text);

function tronque(texte: string, max: number): { text: string; truncated: boolean } {
  return texte.length > max ? { text: texte.slice(0, max), truncated: true } : { text: texte, truncated: false };
}

async function lisCadres(page: Page): Promise<{ frame: string; text: string }[]> {
  const out = await Promise.all(page.frames().map((f) => Promise.race([
    f.evaluate(() => (document.body ? document.body.innerText : '')).catch(() => ''),
    new Promise<string>((r) => setTimeout(() => r(''), 3000)),
  ]).then((text) => ({ frame: nomDeCadre(page, f), text: String(text).trim() }))));
  return out.filter((f) => f.text);
}

async function onglets(pilote: Pilote) {
  const s = await pilote.session.attends();
  const pages = s.context.pages().filter((p) => !p.isClosed());
  const active = await pilote.session.page();
  return Promise.all(pages.map(async (p, index) => ({ index, url: p.url(), title: await p.title().catch(() => ''), active: p === active })));
}

async function extraisTableau(frame: Frame, tableSelector: string): Promise<Record<string, string>[] | null> {
  return frame.evaluate((sel) => {
    const table = document.querySelector(sel) as HTMLTableElement | null;
    if (!table) return null;
    const headerRow = table.querySelector('thead > tr') || table.querySelector('tr');
    if (!headerRow) return null;
    const headers = Array.from(headerRow.querySelectorAll('th, td')).map((th) => (th.textContent ?? '').trim().replace(/\s+/g, ' '));
    const toKey = (t: string) => (t || '').toLowerCase().replace(/[:*#/\\()[\]{}'"!?@&%+=<>]/g, ' ').trim().replace(/\s+/g, '_').replace(/[^a-z0-9_]/g, '').replace(/_+/g, '_').replace(/^_+|_+$/g, '') || 'field';
    return Array.from(table.querySelectorAll('tbody > tr, tr')).filter((r) => r !== headerRow).map((row) => {
      const cells = Array.from(row.querySelectorAll('td, th'));
      const obj: Record<string, string> = {};
      headers.forEach((h, i) => { if (h) obj[toKey(h)] = (cells[i]?.textContent ?? '').trim(); });
      return obj;
    });
  }, tableSelector);
}

async function evalDansTousLesCadres(page: Page, fn: (arg: string | null) => unknown, arg: string | null): Promise<number> {
  const r = await Promise.all(page.frames().map((f) => Promise.race([
    f.evaluate(fn, arg).then((x) => x === true).catch(() => false),
    new Promise<boolean>((res) => setTimeout(() => res(false), 2000)),
  ])));
  return r.filter(Boolean).length;
}

/**
 * Vérifie que le sélecteur d'un élément désigné le retrouve seul dans son cadre ; sinon, choisit parmi les éléments
 * qui correspondent celui qui contient le point cliqué et ajoute >> nth=k.
 */
async function rendsUnique(page: Page, r: Record<string, any>): Promise<Record<string, unknown>> {
  const frame = (r.frameUrl && page.frames().find((f) => f.url() === r.frameUrl)) || page.mainFrame();
  const loc = frame.locator(r.selector);
  const n = await loc.count().catch(() => 0);
  if (n === 1) return { unique: true };
  if (n > 1 && r.clic) {
    for (let k = 0; k < n; k++) {
      const b = await loc.nth(k).boundingBox().catch(() => null);
      if (b && r.clic.x >= b.x && r.clic.x <= b.x + b.width && r.clic.y >= b.y && r.clic.y <= b.y + b.height) {
        return { selector: `${r.selector} >> nth=${k}`, selecteurSansRang: r.selector, unique: true, correspondances: n };
      }
    }
  }
  return { unique: false, correspondances: n, note: n === 0 ? 'Le sélecteur ne retrouve pas l\'élément (ombre fermée ?) : utiliser les coordonnées du clic (agent_click x, y).' : 'Plusieurs éléments correspondent et aucun ne contient le point cliqué.' };
}

// ── Le défilement ─────────────────────────────────────────────────────────────────────────────────────────────────
async function defile(page: Page, pilote: Pilote, args: Record<string, any>): Promise<Record<string, unknown>> {
  const timeout = args.timeoutMs ?? 30000;
  if (args.toElement) {
    const c = await trouve(page, args.toElement, { frame: args.frame, includeHidden: args.includeHidden, timeoutMs: args.timeoutMs });
    await c.locator.scrollIntoViewIfNeeded({ timeout: DELAI_GESTE_MS });
    return { cible: c.cible };
  }
  const conteneur = aUneCible(args) ? await vise(pilote, page, args) : null;
  const unPas = async () => {
    if (conteneur) {
      return conteneur.locator.evaluate((el: Element, dy: number | null) => {
        const h = el.scrollHeight; el.scrollBy(0, dy ?? el.clientHeight); return h;
      }, args.untilSelector ? 1e9 : (args.dy ?? null));
    }
    return page.evaluate((dy: number | null) => {
      const s = document.scrollingElement || document.documentElement; const h = s.scrollHeight;
      window.scrollBy(0, dy ?? window.innerHeight); return h;
    }, args.untilSelector ? 1e9 : (args.dy ?? null));
  };
  if (!args.untilSelector) {
    await unPas();
    return conteneur ? { cible: conteneur.cible } : {};
  }
  const voulu = args.count ?? 10;
  const compte = () => page.locator(args.untilSelector).count();
  const depart = await compte();
  const fin = Date.now() + timeout;
  let finAtteinte = false;
  for (let i = 0; i < 200; i++) {
    if ((await compte()) >= depart + voulu) break;
    const hauteur = await unPas();
    // L'événement attendu : de nouveaux éléments, ou une hauteur qui change ; s'il ne vient pas, la liste est finie.
    const reste = Math.max(0, fin - Date.now());
    if (!reste) break;
    const venu = await page.waitForFunction(({ sel, cible, h, cont }) => {
      const s = cont ? (document.querySelector(cont) as Element | null) : (document.scrollingElement || document.documentElement);
      return document.querySelectorAll(sel).length >= cible || (!!s && s.scrollHeight !== h);
    }, { sel: args.untilSelector, cible: depart + voulu, h: hauteur, cont: conteneur ? args.selector ?? null : null }, { timeout: Math.min(reste, 4000) }).then(() => true, () => false);
    if (!venu) { finAtteinte = true; break; }
    // Deux images dessinées avant le pas suivant : un observateur d'intersection de la page doit voir le bas de la
    // liste sortir de la zone visible, sinon le prochain défilement ne lui fait franchir aucun seuil et la liste
    // cesse de grandir. L'attente porte sur un événement (l'image dessinée), pas sur un délai.
    // Un onglet caché ne dessine rien : il n'y a alors pas d'image à attendre.
    await page.evaluate(() => new Promise<void>((r) => { if (document.hidden) r(); else requestAnimationFrame(() => requestAnimationFrame(() => r())); })).catch(() => undefined);
  }
  const total = await compte();
  return { ajoutes: total - depart, total, finAtteinte, ...(conteneur ? { cible: conteneur.cible } : {}) };
}

// ── Le dispatch ───────────────────────────────────────────────────────────────────────────────────────────────────
export async function executePilotage(pilote: Pilote, nom: string, args: Record<string, any>, signal?: AbortSignal): Promise<ToolResult> {
  const session = pilote.session;
  const page = () => session.page();
  // Tant que la barre est masquée, chaque action le rappelle (la barre est affichée par défaut).
  const etatBarre = () => (pilote.barre.masquee ? { barre: 'masquee' } : {});
  // Après chaque navigation et chaque action, une détection d'obstacle (reseaux/obstacle.json, transition detection).
  const obstacle = async (p: Page) => { const o = await pilote.detecte(p).catch(() => null); return o ? { obstacle: o } : {}; };
  const action = async (geste: (p: Page) => Promise<Record<string, unknown> | void>) => {
    const p = await page();
    const r = await agit(p, pilote.observateur, () => geste(p), session.prendsAvis());
    return textResult({ ...r, ...(await obstacle(p)), ...etatBarre() });
  };
  const delai = (args.timeoutMs as number | undefined) ?? DELAI_GESTE_MS;

  switch (nom) {
    case 'agent_open': {
      const { nomIgnore } = await session.ouvre(args.sessionName);
      const p = await page();
      const r = await agit(p, pilote.observateur, async () => { await p.goto(args.url, { waitUntil: 'domcontentloaded', timeout: 30000 }); });
      return textResult({
        ...r, session: session.nom, ...(await obstacle(p)), ...etatBarre(),
        ...(nomIgnore ? { avertissement: `Une session est déjà ouverte sous le nom « ${session.nom} » : le nom « ${nomIgnore} » est ignoré. agent_close puis agent_open pour changer de session.` } : {}),
      });
    }
    case 'agent_navigate': return action(async (p) => { await p.goto(args.url, { waitUntil: 'domcontentloaded', timeout: 30000 }); });
    case 'agent_go_back': return action(async (p) => { await p.goBack({ waitUntil: 'domcontentloaded', timeout: 30000 }); });
    case 'agent_reload': return action(async (p) => { await p.reload({ waitUntil: 'domcontentloaded', timeout: 30000 }); });

    case 'agent_page_info': {
      const p = await page();
      return textResult({
        url: p.url(), title: await p.title().catch(() => ''),
        frames: p.frames().map((f, index) => ({ index, name: f.name(), url: f.url(), principal: f === p.mainFrame() })),
        tabs: await onglets(pilote),
      });
    }

    case 'agent_snapshot': {
      const p = await page();
      const r = await instantane(p, { selecteur: args.selector, maxChars: args.maxChars });
      pilote.refs.remplace(p, r.refs);
      return textResult(`url: ${p.url()}\nreferences: ${r.refs.length}${r.tronque ? ' (texte tronqué)' : ''}\n\n${r.texte}`);
    }

    case 'agent_read_text': {
      const p = await page();
      const max = args.maxChars ?? 20000;
      if (aUneCible(args)) {
        const c = await vise(pilote, p, args);
        const texte = await c.locator.innerText({ timeout: delai });
        return textResult({ ...tronque(texte.trim(), max), cible: c.cible });
      }
      const tout = (await lisCadres(p)).map((f) => `── cadre ${f.frame} ──\n${f.text}`).join('\n\n');
      return textResult({ url: p.url(), ...tronque(tout, max) });
    }

    case 'agent_map': {
      const p = await page();
      return textResult(await mapPage(p, p.url(), { sansCache: true }));
    }

    case 'agent_pick_element': {
      const p = await page();
      const timeoutMs = args.timeoutMs ?? 50000;
      const resultat = new Promise<unknown>((resolve) => { pilote.pendingPick = resolve; });
      const armes = await evalDansTousLesCadres(p, (texte) => {
        const arm = (window as any).__agentArmPicker__;
        if (!arm) return false;
        arm(texte);
        return true;
      }, args.prompt ?? null);
      if (armes === 0) {
        pilote.pendingPick = null;
        throw new ErreurOutil('Le script de désignation n\'est présent dans aucun cadre (page en cours de chargement ?).', { cadres: p.frames().map((f) => f.url()) });
      }
      // reseaux/designation.json : cinq fins (clic, annuler dans la barre, annulation du client, délai, navigation),
      // toutes suivies du même désarmement.
      pilote.barre.passe('designation', args.prompt || 'Cliquer sur un élément de la page pour le désigner');
      let minuteur: NodeJS.Timeout | undefined;
      let surGeste: ((g: string) => void) | undefined;
      let surNavigation: ((f: unknown) => void) | undefined;
      const delaiAtteint = new Promise<unknown>((r) => { minuteur = setTimeout(() => r({ timedOut: true }), timeoutMs); });
      const annule = new Promise<unknown>((r) => { surGeste = (g) => { if (g === 'annule_designation') r({ cancelled: true, par: 'barre' }); }; pilote.barre.on('geste', surGeste); });
      const navigue = new Promise<unknown>((r) => { surNavigation = (f) => { if (f === p.mainFrame()) r({ cancelled: true, navigated: true, url: p.url() }); }; p.on('framenavigated', surNavigation); });
      try {
        const r = (await avecSignal(Promise.race([resultat, delaiAtteint, annule, navigue]), signal)) as Record<string, any>;
        if (r && typeof r.selector === 'string' && !r.cancelled) Object.assign(r, await rendsUnique(p, r));
        return textResult({ armedFrames: armes, ...r });
      } finally {
        clearTimeout(minuteur);
        if (surGeste) pilote.barre.off('geste', surGeste);
        if (surNavigation) p.off('framenavigated', surNavigation);
        pilote.pendingPick = null;
        await evalDansTousLesCadres(p, () => (window as any).__agentDisarmPicker__?.(), null);
      }
    }

    case 'agent_wait_for_obstacle': {
      // reseaux/obstacle.json : attendre un ÉVÉNEMENT (marqueur disparu, observé par mutation ; navigation ;
      // « Terminé » ou « Abandonner » dans la barre), puis refaire une détection. Jamais de relecture périodique ;
      // le délai de l'outil rend la main en laissant l'obstacle signalé.
      const p = await page();
      const avant = await pilote.detecte(p);
      if (!avant || avant.sorte === 'cookies') return textResult({ ok: true, etat: 'leve', obstacle: avant, url: p.url() });
      const timeoutMs = args.timeoutMs ?? 50000;
      pilote.barre.passe('attente', `${texteObstacle(avant)} : le résoudre dans la page, puis cliquer « Terminé »`);
      const marqueurs = MARQUEURS_CAPTCHA.map(([s]) => s).join(', ');
      let minuteur: NodeJS.Timeout | undefined;
      let surGeste: ((g: string) => void) | undefined;
      let surNavigation: ((f: unknown) => void) | undefined;
      // Un MutationObserver injecté : il répond à l'événement « le marqueur a disparu », sans relecture périodique.
      // Une navigation détruit le document et rejette cette attente ; l'événement de navigation prend alors le relais.
      const disparu = p.evaluate((sel) => new Promise<boolean>((resolve) => {
        const leve = () => !document.querySelector(sel) && !/prove your humanity|vérifiez que vous êtes|are you a robot|just a moment/i.test(`${document.body ? document.body.innerText : ''} ${document.title}`);
        if (leve()) { resolve(true); return; }
        const mo = new MutationObserver(() => { if (leve()) { mo.disconnect(); resolve(true); } });
        mo.observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
      }), marqueurs).then(() => 'marqueur_disparu', () => new Promise<string>(() => undefined));
      const geste = new Promise<string>((r) => { surGeste = (g) => { if (g === 'termine' || g === 'abandonne') r(g); }; pilote.barre.on('geste', surGeste); });
      const navigue = new Promise<string>((r) => { surNavigation = (f) => { if (f === p.mainFrame()) r('navigation'); }; p.on('framenavigated', surNavigation); });
      const delai = new Promise<string>((r) => { minuteur = setTimeout(() => r('delai'), timeoutMs); });
      try {
        const evenement = await avecSignal(Promise.race([disparu, geste, navigue, delai]), signal);
        if (evenement === 'abandonne') return textResult({ ok: true, etat: 'abandonne', obstacle: avant, url: p.url() });
        if (evenement === 'delai') return textResult({ ok: true, etat: 'en_attente', obstacle: avant, note: `Aucun événement en ${timeoutMs} ms : rappeler agent_wait_for_obstacle pour attendre encore.`, url: p.url() });
        if (evenement === 'navigation') await p.waitForLoadState('domcontentloaded', { timeout: 10000 }).catch(() => undefined);
        const apres = await pilote.detecte(p);
        const leve = !apres || apres.sorte === 'cookies';
        return textResult({ ok: true, etat: leve ? 'leve' : 'toujours_la', evenement, obstacle: leve ? null : apres, url: p.url(), titre: await p.title().catch(() => '') });
      } finally {
        clearTimeout(minuteur);
        if (surGeste) pilote.barre.off('geste', surGeste);
        if (surNavigation) p.off('framenavigated', surNavigation);
      }
    }

    case 'agent_save_resource': {
      const p = await page();
      let candidats: string[];
      let cible;
      if (args.url) {
        candidats = [new URL(String(args.url), p.url()).href];
      } else {
        const c = await vise(pilote, p, args, { includeHidden: true });
        cible = c.cible;
        candidats = await candidatsDeLElement(p, c.locator);
        if (!candidats.length) throw new ErreurOutil('L\'élément visé ne porte aucune URL de fichier (ni lien vers un fichier, ni currentSrc, ni srcset, ni src).', { cible });
      }
      const r = await avecSignal(recupere(p, pilote.enregistreur, candidats, args.destination, args.anyType === true), signal);
      const contenu: Content[] = [{ type: 'text', text: JSON.stringify({ ok: true, chemin: r.chemin, url: r.url, moyen: r.moyen, statut: r.statut, type: r.type, taille: r.taille, sha256: r.sha256, essais: r.essais, ...(cible ? { cible } : {}) }, null, 2) }];
      if (r.type.startsWith('image/') && r.type !== 'image/svg+xml' && r.taille < 1024 * 1024) contenu.unshift({ type: 'image', data: r.corps.toString('base64'), mimeType: r.type });
      return { content: contenu };
    }

    case 'agent_bar': {
      pilote.barre.montre(args.visible !== false);
      return textResult({ ok: true, barre: pilote.barre.masquee ? 'masquee' : 'affichee', note: pilote.barre.masquee ? 'Une poignée reste en haut de la page pour la réafficher ; agent_bar visible: true la réaffiche aussi.' : undefined });
    }

    case 'agent_wait_for_user': {
      await page();
      const timeoutMs = args.timeoutMs ?? 50000;
      pilote.barre.passe('attente', String(args.message || 'Action humaine attendue'));
      let minuteur: NodeJS.Timeout | undefined;
      let surGeste: ((g: string) => void) | undefined;
      const geste = new Promise<Record<string, unknown>>((r) => {
        surGeste = (g) => { if (g === 'termine') r({ termine: true }); else if (g === 'abandonne') r({ abandonne: true }); };
        pilote.barre.on('geste', surGeste);
      });
      const delaiAtteint = new Promise<Record<string, unknown>>((r) => { minuteur = setTimeout(() => r({ enAttente: true, note: `Aucune réponse en ${timeoutMs} ms : rappeler agent_wait_for_user pour continuer d'attendre.` }), timeoutMs); });
      try {
        const r = await avecSignal(Promise.race([geste, delaiAtteint]), signal);
        const p = await page();
        return textResult({ ok: true, ...r, url: p.url(), titre: await p.title().catch(() => '') });
      } finally {
        clearTimeout(minuteur);
        if (surGeste) pilote.barre.off('geste', surGeste);
      }
    }

    case 'agent_click': {
      if (typeof args.x === 'number' && typeof args.y === 'number') {
        return action(async (p) => {
          // un clic par coordonnées sur un CAPTCHA est refusé comme un clic par sélecteur
          const sel = MARQUEURS_CAPTCHA.map(([s]) => s).join(', ');
          const surDefi = await p.evaluate(({ x, y, sel }) => { const e = document.elementFromPoint(x, y); return !!e && (!!e.closest(sel) || (e.tagName === 'IFRAME' && /recaptcha|hcaptcha|challenges\.cloudflare|captcha-delivery|arkoselabs/.test((e as HTMLIFrameElement).src))); }, { x: args.x, y: args.y, sel }).catch(() => false);
          if (surDefi) throw new ErreurOutil(MESSAGE_CAPTCHA);
          await p.mouse.click(args.x, args.y, { button: args.button, clickCount: args.clickCount });
          return { coordonnees: { x: args.x, y: args.y } };
        });
      }
      return action(async (p) => {
        const c = await vise(pilote, p, args);
        const clique = () => c.locator.click({ timeout: delai, button: args.button, clickCount: args.clickCount });
        try {
          await clique();
        } catch (e) {
          // ecartee_pour_clic (reseaux/barre.json) : un bouton de la barre recouvre la cible ; la barre s'efface le
          // temps d'un second essai, puis revient à la fin de ce geste.
          if (!interceptePar(e)) throw e;
          await pilote.barre.ecarte(p, clique);
          return { cible: c.cible, barreEcartee: true };
        }
        return { cible: c.cible };
      });
    }
    case 'agent_hover': return action(async (p) => { const c = await vise(pilote, p, args); await c.locator.hover({ timeout: delai }); return { cible: c.cible }; });
    case 'agent_fill': return action(async (p) => { const c = await vise(pilote, p, args); await c.locator.fill(String(args.value), { timeout: delai }); return { cible: c.cible }; });
    case 'agent_type': return action(async (p) => {
      if (aUneCible(args)) {
        const c = await vise(pilote, p, args);
        await c.locator.pressSequentially(String(args.text), { delay: args.delayMs ?? 30, timeout: Math.max(delai, String(args.text).length * ((args.delayMs ?? 30) + 50)) });
        return { cible: c.cible };
      }
      await p.keyboard.type(String(args.text), { delay: args.delayMs ?? 30 });
      return { focus: true };
    });
    case 'agent_select': return action(async (p) => { const c = await vise(pilote, p, args); const selected = await c.locator.selectOption(String(args.value), { timeout: delai }); return { cible: c.cible, selected }; });
    case 'agent_check': return action(async (p) => { const c = await vise(pilote, p, args); await c.locator.setChecked(args.checked !== false, { timeout: delai }); return { cible: c.cible, checked: args.checked !== false }; });
    case 'agent_press': return action(async (p) => {
      if (aUneCible(args)) { const c = await vise(pilote, p, args); await c.locator.press(String(args.key), { timeout: delai }); return { cible: c.cible }; }
      await p.keyboard.press(String(args.key));
      return { focus: true };
    });
    case 'agent_scroll': return action((p) => defile(p, pilote, args));
    case 'agent_upload': return action(async (p) => {
      const fichiers = (args.files as string[]).map((f) => path.resolve(f));
      const absents = fichiers.filter((f) => !fs.existsSync(f));
      if (absents.length) throw new ErreurOutil(`Fichier(s) introuvable(s) : ${absents.join(', ')}`);
      const c = await vise(pilote, p, args, { includeHidden: true });
      await c.locator.setInputFiles(fichiers, { timeout: delai });
      return { cible: c.cible, fichiers };
    });

    case 'agent_wait_for': {
      const p = await page();
      const timeout = args.timeoutMs ?? 15000;
      if (aUneCible(args)) {
        const etat = args.state ?? 'visible';
        if (etat === 'visible' || etat === 'attached') {
          const c = await avecSignal(vise(pilote, p, { ...args, timeoutMs: timeout, includeHidden: etat === 'attached' ? true : args.includeHidden }), signal);
          return textResult({ ok: true, attendu: `élément ${etat}`, cible: c.cible, url: p.url() });
        }
        const sel = args.selector as string;
        const liste = cadres(p, args.frame);
        await avecSignal(Promise.all(liste.map((f) => (etat === 'hidden' ? f.locator(sel).filter({ visible: true }) : f.locator(sel)).first().waitFor({ state: 'detached', timeout }))), signal);
        return textResult({ ok: true, attendu: `élément ${etat}`, url: p.url() });
      }
      if (args.text) {
        const liste = cadres(p, args.frame);
        try {
          await avecSignal(Promise.any(liste.map((f) => f.getByText(String(args.text)).filter({ visible: true }).first().waitFor({ state: 'visible', timeout }))), signal);
        } catch (e) {
          if (e instanceof AggregateError) throw new ErreurOutil(`Le texte « ${args.text} » n'est apparu dans aucun des ${liste.length} cadre(s) en ${timeout} ms (page ${p.url()}).`);
          throw e;
        }
        return textResult({ ok: true, attendu: 'texte visible', url: p.url() });
      }
      await avecSignal(p.waitForLoadState('load', { timeout }), signal);
      return textResult({ ok: true, attendu: 'événement load de la page', url: p.url() });
    }

    case 'agent_wait_for_url': {
      const p = await page();
      const motif = String(args.url);
      const re = /^\/.*\/[a-z]*$/.test(motif) ? new RegExp(motif.slice(1, motif.lastIndexOf('/')), motif.slice(motif.lastIndexOf('/') + 1)) : null;
      await avecSignal(p.waitForURL((u) => (re ? re.test(u.href) : u.href.includes(motif)), { timeout: args.timeoutMs ?? 15000, waitUntil: 'commit' }), signal);
      return textResult({ ok: true, url: p.url(), titre: await p.title().catch(() => '') });
    }

    case 'agent_extract': {
      const p = await page();
      if (args.attribute && args.property) throw new ErreurOutil('Indiquer attribute (valeur écrite dans la page) ou property (valeur calculée), pas les deux.');
      if (args.all) {
        // le cadre qui en a le plus ; si aucun n'en a, trouve() rend le diagnostic après timeoutMs
        let meilleur: Frame | null = null;
        let max = 0;
        const sel = args.ref !== undefined ? pilote.refs.resous(p, args.ref).selecteur : args.selector;
        for (const f of cadres(p, args.frame)) {
          const n = await f.locator(sel).count().catch(() => 0);
          if (n > max) { max = n; meilleur = f; }
        }
        if (!meilleur) meilleur = (await vise(pilote, p, { ...args, includeHidden: true })).frame;
        const loc = meilleur.locator(sel);
        const values = args.attribute
          ? await loc.evaluateAll((els, a) => els.map((e) => e.getAttribute(a as string)), args.attribute)
          : args.property
            ? await loc.evaluateAll((els, a) => els.map((e) => { const v = (e as any)[a as string]; return v === undefined || v === null ? null : typeof v === 'object' ? String(v) : v; }), args.property)
            : (await loc.allInnerTexts().catch(() => loc.allTextContents())).map((t) => t.trim());
        return textResult({ count: values.length, cadre: nomDeCadre(p, meilleur), values });
      }
      const c = await vise(pilote, p, args);
      if (args.attribute) return textResult({ value: await c.locator.getAttribute(args.attribute, { timeout: delai }), lu: 'attribut', cible: c.cible });
      if (args.property) {
        const value = await c.locator.evaluate((e, a) => { const v = (e as any)[a as string]; return v === undefined || v === null ? null : typeof v === 'object' ? String(v) : v; }, args.property, { timeout: delai });
        return textResult({ value, lu: 'propriété', cible: c.cible });
      }
      const text = await c.locator.innerText({ timeout: delai });
      return textResult({ text: text.trim(), cible: c.cible });
    }

    case 'agent_extract_table': {
      const p = await page();
      for (const f of cadres(p, args.frame)) {
        const rows = await extraisTableau(f, args.tableSelector).catch(() => null);
        if (rows) return textResult({ rows, cadre: nomDeCadre(p, f) });
      }
      throw new ErreurOutil(`Aucun tableau ne correspond à « ${args.tableSelector} » dans les cadres de ${p.url()}.`);
    }

    case 'agent_evaluate': {
      const p = await page();
      const f = cadres(p, args.frame)[0];
      const valeur = await avecSignal(f.evaluate(String(args.expression)), signal);
      let texte: string;
      try { texte = JSON.stringify(valeur) ?? 'undefined'; } catch { texte = String(valeur); }
      return textResult({ ...tronque(texte, args.maxChars ?? 20000), cadre: nomDeCadre(p, f) });
    }

    case 'agent_screenshot': {
      const p = await page();
      const fichier = path.resolve(args.path || path.join('output', `agent-${Date.now()}.png`));
      fs.mkdirSync(path.dirname(fichier), { recursive: true });
      let cible;
      let image: Buffer;
      if (aUneCible(args)) {
        const c = await vise(pilote, p, args);
        cible = c.cible;
        image = await c.locator.screenshot({ path: fichier, timeout: delai, style: STYLE_CAPTURE });
      } else {
        image = await p.screenshot({ path: fichier, fullPage: args.fullPage === true, style: STYLE_CAPTURE });
      }
      return {
        content: [
          { type: 'image', data: image.toString('base64'), mimeType: 'image/png' },
          { type: 'text', text: JSON.stringify({ path: fichier, ...(cible ? { cible } : {}), note: 'Capture recompressée à la résolution de l\'écran, pas le fichier d\'origine.' }) },
        ],
      };
    }

    case 'agent_list_tabs': return textResult(await onglets(pilote));
    case 'agent_switch_tab': {
      const s = await session.attends();
      const pages = s.context.pages().filter((p) => !p.isClosed());
      const cible = pages[args.index];
      if (!cible) throw new ErreurOutil(`Onglet ${args.index} introuvable (${pages.length} onglet(s) ouvert(s)).`);
      session.choisisPage(cible);
      await cible.bringToFront().catch(() => undefined);
      return textResult({ ok: true, index: args.index, url: cible.url(), titre: await cible.title().catch(() => '') });
    }
    case 'agent_new_tab': {
      const s = await session.attends();
      const p = await s.context.newPage();
      session.choisisPage(p);
      if (args.url) await p.goto(args.url, { waitUntil: 'domcontentloaded', timeout: 30000 });
      const pages = s.context.pages().filter((x) => !x.isClosed());
      return textResult({ ok: true, index: pages.indexOf(p), url: p.url() });
    }
    case 'agent_close_tab': {
      const s = await session.attends();
      const pages = s.context.pages().filter((x) => !x.isClosed());
      const actuelle = await page();
      const cible = args.index === undefined ? actuelle : pages[args.index];
      if (!cible) throw new ErreurOutil(`Onglet ${args.index} introuvable (${pages.length} onglet(s) ouvert(s)).`);
      if (pages.length === 1) throw new ErreurOutil('C\'est le dernier onglet : agent_close ferme le navigateur.');
      await cible.close();
      const restants = s.context.pages().filter((x) => !x.isClosed());
      if (cible === actuelle) session.choisisPage(restants[0]);
      const pilotee = await page();
      return textResult({ ok: true, ferme: args.index ?? pages.indexOf(cible), pilote: { index: restants.indexOf(pilotee), url: pilotee.url() } });
    }

    case 'agent_download': {
      const destination = path.resolve(args.destination);
      fs.mkdirSync(path.dirname(destination), { recursive: true });
      const p = await page();
      const c = await vise(pilote, p, args);
      const [telechargement] = await Promise.all([p.waitForEvent('download', { timeout: args.timeoutMs ?? 15000 }), c.locator.click({ timeout: delai })]);
      await telechargement.saveAs(destination);
      return textResult({ ok: true, path: destination, nom: telechargement.suggestedFilename(), url: telechargement.url(), cible: c.cible });
    }

    case 'agent_dialog_policy': {
      if (args.policy) pilote.observateur.politique = args.policy as PolitiqueDialogue;
      return textResult({ ok: true, politique: pilote.observateur.politique, dialogues: pilote.observateur.dialogues.slice(-20) });
    }

    case 'agent_create_folder': {
      const dossier = path.resolve(args.path);
      fs.mkdirSync(dossier, { recursive: true });
      return textResult({ ok: true, path: dossier });
    }

    case 'agent_run_steps': {
      const results = await playSteps({ page: await page(), steps: args.steps as ActionStep[], params: (args.params ?? {}) as Record<string, string>, stepDelay: args.stepDelay ?? 300 });
      return textResult({ ok: true, results });
    }

    case 'agent_save_session': {
      const s = await session.attends();
      const name = args.name || session.nom || 'agent';
      await saveSession(s.context, name);
      return textResult({ ok: true, session: name, path: path.resolve('sessions', `${name}.json`) });
    }
    case 'agent_list_sessions': return textResult(listSessions());
    case 'agent_close': {
      const { ferme, etait } = await session.ferme();
      return textResult({ ok: true, ferme, etaitOuverte: etait === 'ouverte', ...(etait === 'perdue' ? { note: 'La session était déjà perdue (fenêtre fermée) : rien à enregistrer.' } : {}) });
    }
    default:
      throw new Error(`Outil de pilotage inconnu : ${nom}`);
  }
}
