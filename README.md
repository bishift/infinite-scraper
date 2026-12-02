# Infinite Scrapper

Infinite Scrapper pilote un navigateur Chromium (Playwright) pour lire des données dans des applications web
à partir de **macros** : des fichiers JSON (`data/macros/*.json`) qui
décrivent une suite d'actions (naviguer, saisir, cliquer, lire une cellule de tableau, boucler sur les lignes
d'un tableau...). Une macro peut être enregistrée en manipulant le navigateur, écrite à la main, puis rejouée
avec des paramètres :

* en ligne de commande (`scraper run ...`) ;
* par une **API HTTP** (`POST /api/macros/<nom>/run`), avec un cache des résultats ; c'est par ce biais que
  **DB Reader** appelle les macros `get-caisse-info-all-rangs` et `get-garanties-all-rangs` ;
* par un **serveur MCP** qui donne à un agent d'IA tout ce qu'Infinite Scrapper sait faire : piloter le navigateur, lire les pages,
  écrire et exécuter des macros (voir plus bas).

La référence complète du format des macros est dans [docs/macros.md](docs/macros.md). Le fichier
[macros.md](macros.md) à la racine est l'inventaire des macros, **régénéré automatiquement** à chaque
enregistrement de macro (`record`, outil MCP `agent_save_macro`) et par `init` (ne pas y écrire de documentation).

## Sommaire

1. [Prérequis](#prérequis)
2. [Installation](#installation)
3. [Scripts npm](#scripts-npm)
4. [Ligne de commande](#ligne-de-commande-scraper)
5. [Lancement du serveur HTTP et port](#lancement-du-serveur-http-et-port)
6. [Configuration](#configuration)
7. [API HTTP](#api-http)
8. [Cache des résultats](#cache-des-résultats)
9. [Serveur MCP](#serveur-mcp)
10. [Lien avec DB Reader](#lien-avec-db-reader)
11. [Utiliser Infinite Scrapper comme moteur d'un autre projet](#utiliser-infinite-scrapper-comme-moteur-dun-autre-projet)
12. [Architecture](#architecture)
13. [Dépannage](#dépannage)

## Prérequis

* **Node.js 18 au minimum, 22 LTS recommandé** (version de développement et de test), avec npm. `start.bat` le
  trouve même hors du PATH : dossiers d'installation habituels, nvm, version fournie avec IntelliJ.
* **Chromium de Playwright** : le lanceur appelle `chromium.launch()` sans canal, il faut donc le navigateur
  téléchargé par Playwright (`npx playwright install chromium`, environ 150 Mo). `npm install` ne le télécharge pas,
  mais `start.bat` le fait s'il manque ; la page d'état le signale si ce téléchargement a échoué.
* Un accès réseau aux applications ciblées. L'authentification repose sur le SSO de la session Windows
  (Kerberos) et/ou sur une session de navigateur sauvegardée (voir [Sessions](#sessions-de-navigateur)).

## Installation

Cloner le dépôt, puis lancer **`start.bat`** à sa racine. Il :

1. trouve Node.js et vérifie sa version ;
2. installe les dépendances (`npm install`) si un paquet manque ou si `package-lock.json` a changé ;
3. compile (`npm run build`) si `dist/` est absent ou plus ancien que `src/` ;
4. télécharge le Chromium de Playwright s'il manque (en cas d'échec, le serveur démarre quand même et la page
   d'état l'explique) ;
5. lance le serveur sur le port 4000, ou constate qu'il tourne déjà ;
6. ouvre la page **État de l'installation** (`http://localhost:4000/etat`).

npm est lancé depuis le dossier du Node.js trouvé, par `scripts/npm.js`, qui met son chemin entre guillemets :
l'installation standard de Node.js (`C:\Program Files\nodejs`) contient une espace, que `cmd.exe` couperait sinon.

La page d'état vérifie Node.js, npm, les dépendances, la compilation, le Chromium de Playwright, `config.json`, les
macros, la session de navigateur, l'accès au site de départ (`baseUrl`, s'il est réglé) et la synchronisation des macros copiées dans DB Reader. Chaque
point à corriger y est expliqué. Si le démarrage s'arrête avant (Node.js absent ou trop ancien, installation ou
compilation en échec), `start.bat` ouvre une page d'aide (`src/server/public/demarrage.html`).

Installation à la main, sans `start.bat`, depuis la racine du dépôt :

```bash
npm install
npx playwright install chromium
npm run build
node dist/cli.js serve
```

`npm run build` compile `src/` vers `dist/` (`tsc`), puis le script `postbuild` recopie dans `dist/` les scripts
injectés dans les pages (`src/browser/injected-script.js`, `src/mcp/agent-picker-script.js`), que `tsc` ne copie pas.

Pour initialiser un nouveau projet vide (dossiers `data/pages`, `data/macros`, `sessions`, `output` et
`config.json`) :

```bash
node dist/cli.js init --url <adresse du site>
```

**Toutes les commandes doivent être lancées depuis la racine du dépôt** : `config.json`, `data/`, `sessions/`,
`output/` et les fichiers statiques du tableau de bord sont résolus à partir du répertoire courant
(`process.cwd()`). `start.bat` s'y place de lui-même.

## Scripts npm

| Script | Commande | Rôle |
|--------|----------|------|
| `build` | `tsc` (+ `postbuild`) | Compile vers `dist/` et copie les scripts injectés. |
| `dev` | `ts-node src/cli.ts` | CLI sans compilation : `npm run dev -- run <macro> --param k=v`. |
| `start`, `serve` | `node scripts/demarrage.js` | Comme `start.bat` : installe, compile et télécharge Chromium si besoin, lance le serveur, ouvre la page d'état. |
| `test` | `npm run build && node --test …` | Compile, puis lance les tests de `tests/` (documentation, page d'état, appel de npm). |
| `typecheck` | `tsc --noEmit` | Vérification de types seule. |
| `mcp:agent` | `node scripts/mcp-agent-start.js` | Compile puis lance le serveur MCP sur stdio (voir [Serveur MCP](#serveur-mcp)). |

## Ligne de commande (`scraper`)

Le binaire déclaré est `scraper` (`dist/cli.js`). Sans installation globale : `node dist/cli.js <commande>`,
ou `npm run dev -- <commande>` (sans compilation).

| Commande | Rôle |
|----------|------|
| `init [--url <url>]` | Crée les dossiers de travail et `config.json`, régénère `macros.md`. |
| `config show` | Affiche la configuration. |
| `config set <clé> <valeur>` | Modifie une clé de premier niveau (`baseUrl`, `headless`, `sessionName`, `outputDir`, `serverPort`). La clé `cache` ne se règle pas ainsi : éditer `config.json`. |
| `record <nom> [-d <description>] [-u <url>]` | Ouvre un navigateur visible et enregistre une macro (voir [docs/macros.md](docs/macros.md#enregistrer-une-macro)). |
| `run <nom> [-p clé=valeur]... [--headed] [--delay <ms>]` | Rejoue une macro et affiche les données extraites en JSON. Code de sortie 1 en cas d'échec. |
| `run <nom> --batch <fichier.csv>` | Une exécution par ligne du CSV (en-têtes = noms de paramètres) ; résultats écrits dans `output/<nom>-<horodatage>.json`. Le parseur CSV est minimal : séparateur virgule, pas de virgule dans les valeurs. |
| `map [url] [--headed]` | Recense les éléments interactifs d'une page et l'enregistre dans `data/pages/`. |
| `list` | Liste les macros et leur statut. |
| `show <nom>` | Affiche les paramètres et les étapes d'une macro. |
| `session list` | Liste les sessions sauvegardées. |
| `session save [nom]` | Ouvre un navigateur, attend ENTRÉE après connexion manuelle, sauvegarde la session. |
| `serve [--port <n>]` | Démarre l'API HTTP et le tableau de bord (port 4000 par défaut). |

Exemple :

```bash
node dist/cli.js run get-caisse-info-all-rangs -p n_contrat_individuel=X0000002
node dist/cli.js run get-caisse-info-all-rangs -p n_contrat_individuel=X0000002 --headed --delay 500
```

## Lancement du serveur HTTP et port

```bash
start.bat                       # démarrage complet, ouvre la page d'état (port 4000)
npm start                       # idem, de même que npm run serve
node dist/cli.js serve --port 4001   # serveur seul, projet déjà compilé
npm run dev -- serve            # serveur seul, sans compilation (ts-node)
```

* Port : **4000 par défaut**, modifiable uniquement par `--port`. La clé `serverPort` de `config.json` existe
  mais **n'est lue nulle part** dans le code.
* Le serveur écoute sur toutes les interfaces (appel `app.listen(port)` sans adresse) et autorise **toutes les
  origines CORS** (`cors()`, en-tête `X-Cache` exposé), ce qui permet au navigateur de DB Reader de l'appeler
  directement.
* Adresses utiles une fois lancé :
  * `http://localhost:4000/etat` : état de l'installation ;
  * `http://localhost:4000/doc` : documentation (ce README et `docs/`, rendus en ligne) ;
  * `http://localhost:4000/` : tableau de bord (liste des macros avec bouton d'exécution, onglet « Page Maps ») ;
  * `http://localhost:4000/api/docs` : Swagger UI, qui documente chaque macro comme un point d'entrée testable ;
  * `http://localhost:4000/api/openapi.json` : spécification OpenAPI 3.0.3 générée à partir des macros.

## Configuration

### `config.json`

Lu à chaque requête et à chaque commande (pas de redémarrage nécessaire, sauf pour le port). Toutes les clés
sont facultatives ; valeurs par défaut issues de `src/config.ts` :

| Clé | Défaut | Usage réel dans le code |
|-----|--------|-------------------------|
| `baseUrl` | `http://localhost:3000` | URL de départ de `record` et de `map` sans argument. Les macros contiennent leurs propres URL absolues. |
| `headless` | `false` | En pratique sans effet : `run` et l'API forcent `headless = !headed` (donc invisible par défaut), `record` et le MCP forcent un navigateur visible, `map` suit `--headed`. |
| `sessionName` | `default` | Nom du fichier de session `sessions/<nom>.json` restauré et resauvegardé à chaque exécution. |
| `outputDir` | `./output` | Dossier des résultats de `run --batch`. |
| `serverPort` | `4000` | Non utilisé (voir ci-dessus). |
| `cache.enabled` | `true` | Active le cache des résultats de l'API. |
| `cache.ttlSeconds` | `900` | Durée de vie d'un résultat en cache (15 min). |
| `cache.include` | `["get-*"]` | Macros concernées ; un `*` final vaut préfixe, sinon égalité stricte. |

Configuration actuelle du dépôt (aucun site de départ réglé, donc `baseUrl` prend sa valeur par défaut) :

```json
{
  "headless": false,
  "sessionName": "default",
  "outputDir": "./output",
  "serverPort": 4000
}
```

Un `config.json` illisible est ignoré (avertissement `[config] Failed to parse config.json, using defaults.`).

### Variables d'environnement

**Aucune.** Le code ne lit aucune variable d'environnement (`process.env` n'apparaît pas dans `src/`).

### Fichiers et dossiers de données

| Chemin | Contenu | Suivi par git |
|--------|---------|---------------|
| `data/macros/<nom>.json` | Définition des macros. | oui |
| `data/pages/<slug>.json` | Cartes de pages : éléments interactifs (sélecteur, libellé, type) des écrans recensés. | non (`.gitignore`) |
| `macros.md` | Inventaire régénéré des macros. | oui |
| `sessions/<nom>.json` | État du navigateur (cookies, stockage local) au format Playwright `storageState`. | non (`.gitignore`) |
| `output/` | Résultats de lots, fichiers écrits ou téléchargés par les macros. | non |
| `dist/` | Code compilé. | non |

### Sessions de navigateur

À chaque lancement, si `sessions/<sessionName>.json` existe, il est restauré dans le contexte du navigateur ; à
la fermeture, l'état est réécrit dans ce même fichier. `session save` permet de créer la session après une
connexion manuelle. Le serveur MCP utilise par défaut une session distincte nommée `agent`.

### Cartes de pages (`data/pages`)

Une carte de page recense les éléments interactifs d'un écran (`input`, `select`, `button`, liens, rôles ARIA...)
avec leur sélecteur et leur libellé : elle aide à écrire ou retoucher une macro. Ni l'enregistrement ni l'exécution
ne s'en servent. Elle est produite à la demande, par la commande `map` ou l'outil MCP `agent_map`, et écrite dans
`data/pages/<slug>.json`, le slug étant dérivé de l'hôte, du chemin et des 40 premiers caractères de la requête :
le même écran, visité pour un autre contrat, réécrit donc le même fichier. Une carte de moins de 5 minutes n'est
pas recalculée. Ces captures sont propres à chaque poste (non versionnées) ; on les consulte par l'API `/api/pages`
et l'onglet « Pages recensées » du tableau de bord.

Les cartes sont versionnées : le nom de la personne que portent certains titres d'écrans AI (« Adhérent : Madame
NOM PRÉNOM ») est remplacé par « (masqué) » avant l'enregistrement (`maskPersonInTitle`, `src/browser/mapper.ts`).

## API HTTP

Toutes les réponses sont en JSON. Base : `http://localhost:4000`.

### Macros

| Méthode et route | Réponse |
|------------------|---------|
| `GET /api/macros` | `{ "macros": [ { name, description, status, parameterCount, stepCount, updatedAt } ] }`, trié par nom. `status` vaut `implemented` si la macro a au moins une étape. |
| `GET /api/macros/:name` | `{ "macro": <définition complète> }`, ou 404 `{ "error": "Macro not found: <nom>" }`. N'ouvre pas de navigateur : DB Reader s'en sert pour sonder le service. |
| `POST /api/macros/:name/run` | Exécute la macro (voir ci-dessous). |
| `POST /api/macros/:name/run/batch` | Exécute la macro pour plusieurs jeux de paramètres. |
| `POST /api/enregistrement` | Corps `{ nom, description?, url? }` : ouvre un navigateur visible sur le poste du serveur et enregistre une macro (un enregistrement à la fois : 409 sinon ; nom invalide : 400). Répond 202 avec l'état. |
| `GET /api/enregistrement` | État : `{ etat (aucun, demarrage, en-cours, termine, erreur), nom, actions, macro?: { etapes, parametres }, erreur? }`. `macro` vaut `null` si aucune action n'a été enregistrée (rien n'est écrit). |
| `POST /api/enregistrement/arret` | Termine l'enregistrement en cours, comme le bouton Stop de la barre. |

**Exécution** : `POST /api/macros/:name/run`

* Corps : `{ "params": { "<paramètre>": "<valeur>", ... }, "headed": false }`. `headed: true` affiche le
  navigateur.
* Paramètre d'URL facultatif : `?cache=false` (ou `0`, `off`, `no`, ou simplement `?nocache`) pour forcer
  l'exécution réelle.
* Chaque exécution **lance un nouveau navigateur**, rejoue la macro puis le ferme (en resauvegardant la session).
  Il n'y a pas de file d'attente : des appels différents simultanés lancent chacun leur navigateur.
* Codes de retour :
  * **200** `{ "result": RunResult }` avec `result.success = true` ;
  * **500** `{ "result": RunResult }` avec `success = false` et la cause dans `result.error` ; `data` est alors
    vide (aucun résultat partiel) ;
  * **400** `{ "error": "..." }` : macro introuvable, macro sans étape, ou paramètre manquant
    (`Missing parameters for macro "<nom>": --param <p>=<value>`). Ces contrôles ont lieu avant l'ouverture du
    navigateur.
* En-tête de réponse **`X-Cache`** : `HIT`, `MISS`, `BYPASS` ou `OFF` (voir [Cache](#cache-des-résultats)).

Structure `RunResult` :

```json
{
  "macro": "get-caisse-info-all-rangs",
  "params": { "n_contrat_individuel": "X0000002" },
  "startedAt": "2026-11-16T09:00:00.000Z",
  "completedAt": "2026-11-16T09:00:10.000Z",
  "success": true,
  "data": { "assures": [ { "Rang": "1", "...": "..." } ] },
  "error": "présent seulement en cas d'échec",
  "cache": { "hit": true, "storedAt": "...", "expiresAt": "...", "ageSeconds": 42 }
}
```

`cache` vaut `{ "hit": false }` pour un résultat fraîchement calculé ; il est absent quand la macro n'est pas
concernée par le cache (statut `OFF`).

Exemple :

```bash
curl -s -X POST "http://localhost:4000/api/macros/get-caisse-info-all-rangs/run" \
  -H "Content-Type: application/json" \
  -d '{"params":{"n_contrat_individuel":"X0000002"}}' -i
```

**Lot** : `POST /api/macros/:name/run/batch`

* Corps : `{ "rows": [ { "<paramètre>": "<valeur>" }, ... ], "headed": false }` ; `rows` doit être un tableau
  non vide, sinon 400.
* Les lignes sont exécutées **l'une après l'autre**, chacune passant par le cache ; `?cache=false` s'applique à
  toutes.
* Réponse 200 : `{ "total", "succeeded", "results": [RunResult], "errors": [ { "row", "error" } ] }` (`errors`
  recense les lignes rejetées en 400, par exemple faute de paramètre). Pas d'en-tête `X-Cache`.

### Cartes de pages

| Méthode et route | Réponse |
|------------------|---------|
| `GET /api/pages` | `{ "pages": [ { slug, url, title, capturedAt, elementCount } ] }` |
| `GET /api/pages/:slug` | `{ "pageMap": { url, slug, title, capturedAt, elements: [...] } }`, ou 404. |

### Cache

| Méthode et route | Réponse |
|------------------|---------|
| `GET /api/cache` | `{ "settings": {enabled, ttlSeconds, include}, "size", "entries": [ { macro, params, storedAt, expiresAt } ] }` (sans les données ; entrées expirées purgées au passage). |
| `DELETE /api/cache` | Vide tout le cache : `{ "cleared": <nombre> }`. |
| `DELETE /api/cache/:name` | Vide le cache d'une macro : `{ "cleared": <nombre> }`. |

### Documentation et tableau de bord

| Route | Contenu |
|-------|---------|
| `GET /api/openapi.json` | Spécification OpenAPI générée à chaque appel ; chaque macro y a sa route `run` avec le schéma exact de ses paramètres. |
| `/api/docs` | Swagger UI. |
| `GET /api/etat` | État de l'installation : liste de vérifications `{ id, titre, niveau (ok, attention, bloquant, info), constat, correction? }`. |
| `/etat` | Page de l'état de l'installation. |
| `/doc`, `/doc/<page>` | Documentation en ligne (voir [docs/documentation.md](docs/documentation.md)). |
| `/` et toute autre route | Tableau de bord (`src/server/public/index.html`, avec la barre du haut des autres pages). |

## Cache des résultats

Implémenté dans `src/server/cache.ts`, il concerne l'API HTTP et les outils `agent_run_macro*` du serveur MCP (chacun son cache en mémoire), pas la CLI.

* **Portée** : macros dont le nom correspond à `cache.include` (par défaut `get-*`, les macros de lecture). Une
  macro qui agit (saisie, téléchargement) n'est pas mise en cache par défaut.
* **Clé** : nom de la macro + paramètres triés par nom, valeurs nettoyées des espaces (`trim`). Le drapeau
  `headed` n'entre pas dans la clé.
* **Contenu** : seuls les résultats **réussis** sont mémorisés, **en mémoire** (perdus au redémarrage), pendant
  `ttlSeconds` (900 s par défaut).
* **Contournement** : `?cache=false|0|off|no` ou `?nocache` exécute réellement la macro **et remplace** l'entrée
  par le nouveau résultat s'il réussit.
* **Appels simultanés** : deux requêtes identiques arrivées en même temps ne déclenchent qu'une exécution, la
  seconde attend le résultat de la première (y compris en mode contournement).
* **En-tête `X-Cache`** : `HIT` (servi depuis le cache), `MISS` (exécuté puis mémorisé si réussi), `BYPASS`
  (exécution forcée), `OFF` (macro hors périmètre ou cache désactivé).
* **Désactivation** : `"cache": { "enabled": false }` dans `config.json`, pris en compte à la requête suivante.

## Serveur MCP

Le serveur MCP (`src/mcp/agentServer.ts`, nom `prestast-infinite-scraper-agent`, transport **stdio**) donne à un agent
d'IA (Copilot, Claude…) tout ce qu'Infinite Scrapper sait faire, pour qu'il travaille en autonomie : piloter un navigateur visible
en direct, lire et comprendre les pages, enregistrer et exécuter des macros, consulter la connaissance des écrans.

**Lancement** : `node scripts/mcp-agent-start.js` (ou `npm run mcp:agent`) compile le projet sans rien écrire sur la
sortie standard, puis lance `dist/mcp/agentServer.js`. `.vscode/mcp.json` le déclare pour VS Code (commande `node`
directe : la bannière de `npm run` passerait sur la sortie standard). La sortie standard est réservée au protocole :
le serveur renvoie tous les journaux du moteur (player, runner, launcher) sur la sortie d'erreur.

Comme la ligne de commande, le serveur lit `config.json`, `data/` et `sessions/` dans son dossier de lancement : un
autre projet peut l'utiliser comme moteur (voir [Utiliser Infinite Scrapper comme moteur d'un autre projet](#utiliser-infinite-scrapper-comme-moteur-dun-autre-projet)).

### Navigateur piloté (onglet en direct)

| Outil | Arguments | Effet |
|-------|-----------|-------|
| `agent_open` | `url`, `sessionName?` (défaut `agent`) | Ouvre (ou réutilise) un navigateur visible, cookies de la session rechargés, et navigue. |
| `agent_navigate` | `url` | Navigue dans l'onglet piloté. |
| `agent_go_back`, `agent_reload` | | Page précédente ; rechargement. |
| `agent_page_info` | | URL, titre, cadres (iframes) et onglets ouverts. |
| `agent_read_text` | `selector?`, `maxChars?` (20000) | Texte visible de la page, cadre par cadre, ou d'un élément. |
| `agent_map` | | Éléments interactifs de la page (sélecteur, libellé, type) ; carte aussi enregistrée dans `data/pages/`. |
| `agent_pick_element` | `prompt?`, `timeoutMs?` (120000) | Demande à l'utilisateur de cliquer un élément ; renvoie sélecteur, libellé, colonne de tableau, etc. |
| `agent_click`, `agent_hover` | `selector` | Clic ; survol (menus, infobulles). Cherchent aussi dans les iframes. |
| `agent_fill` | `selector`, `value` | Saisie (`fill` de Playwright). |
| `agent_select` | `selector`, `value` | Choix dans un `<select>`. |
| `agent_check` | `selector`, `checked?` (true) | Coche ou décoche. |
| `agent_press` | `key`, `selector?` | Touche ou combinaison (`Enter`, `Tab`, `Control+A`…), dans un élément ou sur la page. |
| `agent_wait_for` | `selector?` + `state?`, ou `text?` ; `timeoutMs?` (15000) | Attend un élément, un texte, ou la fin du chargement. |
| `agent_extract` | `selector`, `attribute?`, `all?` | Texte ou attribut d'un élément, ou de tous les éléments correspondants. |
| `agent_extract_table` | `tableSelector` | Lignes d'un tableau (même logique que l'étape `extractTable`). |
| `agent_screenshot` | `path?`, `selector?`, `fullPage?` | Capture renvoyée comme **image** à l'agent, et enregistrée (défaut `output/agent-<horodatage>.png`). |
| `agent_list_tabs`, `agent_switch_tab` | `index` | Onglets ouverts (popups compris) ; changer d'onglet piloté. |
| `agent_download` | `selector`, `destination`, `timeoutMs?` (15000) | Déclenche et enregistre un téléchargement. |
| `agent_create_folder` | `path` | Crée un dossier. |
| `agent_run_steps` | `steps`, `params?`, `stepDelay?` | Exécute des étapes de macro (moteur `player.ts`) sur l'onglet piloté, renvoie les résultats. |
| `agent_save_session`, `agent_list_sessions` | `name?` | Enregistre les cookies (connexion faite) dans `sessions/<nom>.json` ; liste les sessions. |
| `agent_close` | | Ferme le navigateur (cookies enregistrés dans sa session). |

### Macros

| Outil | Arguments | Effet |
|-------|-----------|-------|
| `agent_list_macros` | | Macros enregistrées (nom, description, statut, paramètres, étapes). |
| `agent_get_macro` | `name` | Définition complète et paramètres exigés par ses étapes. |
| `agent_save_macro` | `name`, `description`, `parameters?`, `steps` | Écrit `data/macros/<name>.json` (et régénère `macros.md`). |
| `agent_run_macro` | `name`, `params?`, `headed?`, `useCache?` (true), `stepDelay?` | Exécute une macro dans un navigateur à part, comme la CLI ou l'API ; les macros `get-*` passent par le cache. |
| `agent_run_macro_batch` | `name`, `rows`, `headed?`, `useCache?` | Une exécution par jeu de paramètres ; résultats et erreurs par ligne. |
| `agent_archive_macro` | `name`, `reason` | Déplace la macro dans `archive/macros/` (jamais supprimée), note la raison dans `archive/README.md`, régénère `macros.md`. |

### Connaissance des écrans, cache, configuration

| Outil | Arguments | Effet |
|-------|-----------|-------|
| `agent_list_page_maps` | `filter?` | Cartes de pages enregistrées (écrans recensés par `agent_map` ou la commande `map`). |
| `agent_get_page_map` | `slug` ou `url` | Une carte de page, sans ouvrir de navigateur. |
| `agent_cache_info`, `agent_clear_cache` | `name?` | Cache des résultats de ce serveur MCP (distinct de celui du serveur HTTP). |
| `agent_get_config` | | `config.json` en vigueur. |

Les erreurs sont renvoyées comme résultat `{ "error": "..." }` marqué en erreur (`isError`), pas comme erreur de
protocole. Testé de bout en bout le 18/11/2026 avec un client MCP sur une page locale : tous les outils, sauf
`agent_pick_element` (clic humain requis).

## Lien avec DB Reader

DB Reader (`C:\Data\TOOLS\dbreader`) utilise la macro **`get-caisse-info-all-rangs`** pour sa « Vérification des
données SS/AI », et la macro **`get-garanties-all-rangs`** pour sa « Vérification des garanties/AI » (écran
« Produits/Garanties » : pour chaque rang, toutes les lignes de la couverture, toutes pages comprises, dans
`result.data.assures[].garanties`). Les deux s'appellent de la même façon. D'après le code de DB Reader :

* Section `[scraper]` de `config/config.ini` : `source = embedded` (défaut) ou `ais`, et
  `ais_url = http://localhost:4000`.
* En mode `ais`, le **navigateur** de l'utilisateur appelle directement Infinite Scrapper (d'où le CORS ouvert) : sondage
  `GET /api/macros/get-caisse-info-all-rangs`, puis
  `POST /api/macros/get-caisse-info-all-rangs/run` avec `{"params":{"n_contrat_individuel":"<contrat>"}}`, et
  `?cache=false` pour une relecture forcée. Il exploite `result.data.assures` et distingue 400
  (`error`) de 500 (`result.error`).
* En mode `embedded`, DB Reader rejoue lui-même une **copie** du JSON de la macro (`config/macros/`) avec un
  lecteur Python (`scraper/player.py`) de même sémantique que `src/browser/player.ts`, et expose les mêmes
  routes. Un test de DB Reader vérifie que les étapes de sa copie sont identiques à celles d'Infinite Scrapper quand les deux
  dépôts sont côte à côte. **Toute modification de ces macros, ou de la sémantique d'une action qu'elles utilisent,
  doit donc être reportée dans DB Reader.**

## Utiliser Infinite Scrapper comme moteur d'un autre projet

Infinite Scrapper lit `data/macros/`, `data/pages/`, `config.json` et `sessions/` dans le **dossier d'où il est lancé**
(`process.cwd()`). Un autre projet peut donc garder ses propres macros, cartes de pages et réglages, et lancer le
moteur depuis son dossier : `node <chemin d'Infinite Scrapper>\dist\cli.js run <macro> --param ...`. C'est le cas de
`prestast-servicenow-incidents` (incidents ServiceNow non affectés), extrait d'Infinite Scrapper le 17/11/2026 : Infinite Scrapper ne garde que
les macros de lecture d'AI.

## Architecture

```
src/
  cli.ts                  CLI commander : init, config, record, run, map, list, show, session, serve
  config.ts               Lecture de config.json, écriture JSON atomique
  types/index.ts          Types : configuration, étapes de macro, macros, RunResult
  browser/
    launcher.ts           Lancement de Chromium, restauration/sauvegarde de session
    player.ts             Moteur de rejeu des étapes (cœur d'Infinite Scrapper)
    recorder.ts           Branche le script d'enregistrement sur toutes les frames
    injected-script.js    Barre d'enregistrement injectée dans les pages (capture, tableau, arrêt)
    mapper.ts             Cartes de pages (data/pages)
  params/inferrer.ts      Transforme les événements enregistrés en étapes et paramètres {{...}}
  macros/
    store.ts              Lecture/écriture de data/macros, régénération de macros.md
    runner.ts             Exécution d'une macro (validation, navigateur, résultat) et lots CSV
    learner.ts            Session d'enregistrement (record)
  server/
    app.ts                Express : CORS, statique, OpenAPI, Swagger, routes
    cache.ts              Cache des résultats
    openapi.ts            Génération de la spécification OpenAPI
    routes/               macros.ts, pages.ts, cache.ts, enregistrement.ts
    public/index.html     Tableau de bord
  mcp/
    agentServer.ts        Serveur MCP (outils agent_*)
    agent-picker-script.js Sélecteur d'élément injecté pour agent_pick_element
```

Chaîne d'une exécution par l'API : `routes/macros.ts` → `cache.withCache` → `runner.runMacro` (chargement de la
macro, contrôle des paramètres, `launcher.launchBrowser`) → `player.playSteps` → `RunResult`.

## Dépannage

| Symptôme | Cause probable et solution |
|----------|----------------------------|
| DB Reader indique que le service est injoignable | Serveur non lancé, mauvais port (`ais_url`), ou lancé hors de la racine du dépôt. Tester `GET /api/macros/get-caisse-info-all-rangs`. |
| 400 `Missing parameters for macro ...` | Un jeton `{{...}}` de la macro n'a pas de valeur dans `params`. Les noms attendus sont ceux des jetons, pas seulement ceux déclarés dans `parameters`. |
| 400 `Macro not found` / `is not implemented yet` | Fichier absent de `data/macros/`, ou macro sans étapes. |
| 500 avec `result.error` du type `Timeout ...` ou `no matching row found` | Écran modifié, lent ou sélecteur devenu faux. Rejouer avec `--headed` (CLI) ou `"headed": true` (API) pour voir le navigateur ; comparer avec la carte de page dans `data/pages/`. |
| Le résultat ne reflète pas une modification récente dans l'application | Résultat servi depuis le cache (`X-Cache: HIT`). Appeler avec `?cache=false` ou `DELETE /api/cache/<macro>`. |
| Page de connexion au lieu de l'application | Ticket Kerberos absent ou session expirée. Se reconnecter via `session save`, ou supprimer `sessions/<nom>.json`. Les invites d'authentification HTTP (`Negotiate`) sont annulées pour afficher le formulaire Keycloak (`src/browser/launcher.ts`). |
| Macro modifiée mais DB Reader se comporte comme avant | DB Reader en mode `embedded` utilise sa propre copie de la macro : la recopier dans `dbreader/config/macros/`. |
| `config set cache ...` refusé | Seules les clés de premier niveau sont acceptées ; éditer `config.json`. |
