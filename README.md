# Infinite Scrapper

Infinite Scrapper est un **serveur MCP** qui permet à un agent d'IA de piloter une page web en plusieurs étapes,
dans un vrai navigateur (Chromium, par Playwright), pendant qu'un humain regarde la fenêtre. L'agent ouvre une page,
la lit sous forme d'arbre d'accessibilité, clique, saisit, fait défiler, ouvre des onglets, enregistre le fichier
original d'une image ; chaque action lui dit ce qu'elle a provoqué. L'humain voit en permanence, en haut de la page,
une barre qui dit que la page est pilotée et quelle action est en cours ; il peut y répondre quand l'agent a besoin
de lui (connexion, CAPTCHA, désignation d'un élément).

Les fonctions d'origine restent disponibles comme **fonctions secondaires** : des macros (suites d'actions en JSON,
`data/macros/*.json`) qu'on enregistre et rejoue en ligne de commande, par une API HTTP avec un cache, ou par le
serveur MCP lui-même ; un tableau de bord et une documentation en ligne.

> **Point ouvert : le nom du serveur MCP.** Le serveur s'annonce encore sous le nom
> `prestast-infinite-scraper-agent`, et le paquet npm s'appelle encore `prestast-infinite-scraper`. Les renommer
> obligerait à mettre à jour la configuration de chaque client MCP existant (application Claude, VS Code) : c'est
> laissé à une décision explicite. Les lignes de configuration ci-dessous utilisent donc le nom actuel.

## Sommaire

1. [Le serveur MCP](#le-serveur-mcp)
2. [Prérequis](#prérequis)
3. [Installation](#installation)
4. [Fonctions secondaires](#fonctions-secondaires)
5. [Scripts npm](#scripts-npm)
6. [Ligne de commande](#ligne-de-commande-scraper)
7. [Lancement du serveur HTTP et port](#lancement-du-serveur-http-et-port)
8. [Configuration](#configuration)
9. [API HTTP](#api-http)
10. [Cache des résultats](#cache-des-résultats)
11. [Utiliser Infinite Scrapper comme moteur d'un autre projet](#utiliser-infinite-scrapper-comme-moteur-dun-autre-projet)
12. [Architecture](#architecture)
13. [Dépannage](#dépannage)

## Le serveur MCP

### Ce qu'il fait

Un agent mène une interaction en plusieurs étapes sur une même page, comme le ferait une personne : il ouvre la page,
la regarde, agit, regarde ce que son geste a provoqué, et recommence. Le serveur garde **une seule fenêtre pilotée**,
qu'un humain peut regarder et utiliser : il voit chaque action dans la barre de contrôle, il peut fermer un onglet ou
la fenêtre (l'agent en est averti au lieu de rester bloqué), et il répond quand l'agent le lui demande.

Le serveur donne ses **instructions** aux clients MCP au démarrage (champ `instructions`, texte de
`src/mcp/instructions.md`) ; elles sont aussi publiées comme ressource `infinite-scraper://guide`, et la référence des
étapes de macros comme ressource `infinite-scraper://docs/macros`.

### Installation pour un client MCP

Le serveur se lance par `node <dépôt>/scripts/mcp-agent-start.js`, quel que soit le dossier courant du client. Ce
lanceur se place à la racine du dépôt, compile seulement si `src/` est plus récent que `dist/`, télécharge Chromium
s'il manque, puis charge le serveur dans le même processus. Sa sortie standard ne porte que du JSON-RPC ; tout le
reste va sur la sortie d'erreur. Il faut d'abord avoir fait `npm install` une fois à la racine du dépôt.

**Application Claude** (fichier de configuration des serveurs MCP) :

```json
{
  "mcpServers": {
    "prestast-infinite-scraper-agent": {
      "command": "node",
      "args": ["C:\\chemin\\vers\\infinite-scraper\\scripts\\mcp-agent-start.js"]
    }
  }
}
```

**VS Code** : `.vscode/mcp.json` le déclare déjà pour ce dépôt (commande `node scripts/mcp-agent-start.js`).

**Terminal** : `npm run mcp:agent` (ou `node scripts/mcp-agent-start.js`), pour un client qui parle JSON-RPC sur
l'entrée standard.

### Où vivent les navigateurs

Les navigateurs de Playwright sont rangés **dans le dépôt**, dans `.navigateurs/` (ignoré par git), et non dans
`%LOCALAPPDATA%\ms-playwright`. La raison : l'application Claude est un paquet MSIX, et Windows redirige ses
écritures dans `%LOCALAPPDATA%` vers `AppData\Local\Packages\Claude_…\LocalCache` ; le Chromium que Playwright y range
ne démarre pas (« configuration côte-à-côte incorrecte »).

| Réglage | Effet |
|---|---|
| `PLAYWRIGHT_BROWSERS_PATH` (variable) | Si elle est posée, elle est respectée ; sinon le projet la pose sur `<dépôt>/.navigateurs` avant tout chargement de Playwright (`scripts/navigateurs.js`). |
| `navigateurs.dossier` (`config.json`) | Autre dossier du projet pour les navigateurs, relatif au dépôt. |
| `navigateurs.canal` (`config.json`) ou `AIS_CANAL` (variable) | `chromium` par défaut ; `msedge` utilise le Microsoft Edge du poste, sans téléchargement (recours quand Chromium ne démarre pas) ; `chrome` utilise Google Chrome. |
| `AIS_SANS_FENETRE=1` (variable) | Ouvre le navigateur du serveur MCP sans fenêtre (tests automatiques). Par défaut la fenêtre est visible. |
| `AIS_SANS_TELECHARGEMENT=1` (variable) | Le lanceur MCP ne télécharge pas Chromium s'il manque (poste hors ligne) ; `agent_open` dit alors ce qui manque. |

Avec le canal `chromium`, Playwright lance le Chromium complet même sans fenêtre : un seul téléchargement suffit
(`node node_modules/playwright/cli.js install chromium --no-shell`, environ 150 Mo). Si le lancement échoue, le
message rendu à l'agent cite l'exécutable, le dossier, la cause probable et la correction.

### La barre de contrôle

Chaque page du navigateur piloté porte en haut, au centre, une barre d'une ligne. Elle est faite pour l'humain qui
regarde : l'agent ne la voit pas (elle vit dans un shadow DOM fermé, hors de `body`), et elle n'apparaît jamais dans
les captures d'écran. Elle laisse passer les clics vers la page, sauf sur ses boutons.

| Ce qu'elle montre | Quand |
|---|---|
| « Page pilotée par Infinite Scrapper » | Au repos. Un onglet ouvert mais non piloté dit « Onglet ouvert, non piloté ». |
| Le nom de l'action et sa cible, une roue qui tourne, le nombre d'actions en attente | Pendant une action, depuis son début jusqu'à sa fin ou son échec. |
| Le message d'échec, sur fond rouge | Après un échec, jusqu'à l'action suivante. |
| Le message de l'agent, les boutons « Terminé » et « Abandonner » | Quand l'agent attend l'humain (`agent_wait_for_user`, `agent_wait_for_obstacle`). |
| Le message de l'agent et le bouton « Annuler la désignation » | Pendant `agent_pick_element`. |
| « CAPTCHA détecté : … Résolution humaine attendue » | Quand une détection a trouvé un obstacle. |

Le bouton ▴ masque la barre ; une poignée de 24 pixels reste en haut et la réaffiche (elle porte aussi la roue
pendant une action). L'agent ne masque la barre (`agent_bar`) que sur demande expresse de l'humain.

### Parcours type

1. `agent_open { url }` ouvre la fenêtre.
2. `agent_snapshot` rend l'arbre d'accessibilité de la page, chaque élément interactif numéroté `[ref=N]`.
3. L'agent agit par `ref` (ou par `selector`) : `agent_click`, `agent_fill`, `agent_type`, `agent_press`,
   `agent_scroll`… Chaque résultat dit l'URL et le titre après le geste, la navigation, les nouveaux onglets (avec
   leur index), les dialogues et la réponse donnée, les téléchargements, et l'obstacle éventuel.
4. Après une navigation, il reprend `agent_snapshot` : les numéros ne valent plus.
5. Quand il a besoin de l'humain, il appelle `agent_wait_for_user { message }` ; devant un CAPTCHA,
   `agent_wait_for_obstacle`.

### Les outils de pilotage

Tous les outils d'action acceptent les arguments communs `selector` (CSS de Playwright, qui traverse le shadow DOM
ouvert, `text=…`, `role=…[name="…"]`, `>> nth=N`), `ref` (numéro du dernier `agent_snapshot`), `frame` (index, nom ou
partie d'URL d'un cadre), `includeHidden` et `timeoutMs`. Quand plusieurs éléments correspondent, le **premier
visible** est pris, et le résultat le décrit (`cible` : nombre d'éléments, dont visibles, balise, début de texte,
cadre). Quand aucun ne correspond, l'outil échoue en `timeoutMs` (5 s par défaut) avec un diagnostic.

| Outil | Effet |
|---|---|
| `agent_open`, `agent_navigate`, `agent_go_back`, `agent_reload` | Ouvrir, naviguer. |
| `agent_snapshot` | Arbre d'accessibilité de tous les cadres, éléments interactifs numérotés. |
| `agent_read_text`, `agent_extract`, `agent_extract_table`, `agent_evaluate` | Lire. `agent_extract` : `attribute` rend la valeur écrite dans la page, `property` la valeur calculée (par exemple un `href` résolu en URL absolue). |
| `agent_map` | Éléments interactifs avec un sélecteur CSS chacun (tous les cadres, shadow DOM ouvert), sans cache. |
| `agent_click` (aussi par `x`/`y`, `role` et `name`, ou `text`), `agent_hover`, `agent_fill`, `agent_type`, `agent_press`, `agent_select`, `agent_check`, `agent_upload` | Agir. Sans sélecteur, `agent_press` envoie la touche à l'élément qui a le focus : c'est la bonne forme juste après `agent_fill`. |
| `agent_scroll` | Défiler la page ou un conteneur, jusqu'à un élément, ou jusqu'à ce que N nouveaux éléments apparaissent (chargement infini). |
| `agent_wait_for`, `agent_wait_for_url` | Attendre un élément, un texte, l'événement `load`, ou une URL. |
| `agent_screenshot` | Capture (sans la barre) ; ce n'est jamais le fichier d'origine d'une image. |
| `agent_save_resource` | Fichier original d'une image ou d'une ressource, par URL ou par élément, avec le moyen qui a réussi, le type, la taille, l'empreinte sha256 et la liste de tous les essais. |
| `agent_download` | Déclenche et enregistre un téléchargement. |
| `agent_list_tabs`, `agent_switch_tab`, `agent_new_tab`, `agent_close_tab` | Onglets. |
| `agent_dialog_policy` | Réponse aux dialogues `alert`/`confirm`/`prompt` : refuser (défaut), accepter, ou laisser l'humain répondre. |
| `agent_pick_element` | L'humain désigne un élément d'un clic ; rend un sélecteur vérifié unique (à travers les ombres ouvertes) et les coordonnées du clic. |
| `agent_wait_for_user`, `agent_wait_for_obstacle` | Attendre l'humain. |
| `agent_bar` | Masquer ou réafficher la barre, sur demande de l'humain. |
| `agent_save_session`, `agent_list_sessions`, `agent_close`, `agent_create_folder`, `agent_run_steps` | Cookies de la session, fermeture, dossier, étapes de macro sur l'onglet piloté. |

Les chemins rendus (captures, téléchargements, sessions, ressources) sont absolus. Les erreurs sont rendues comme
résultat `{ "error": "…" }` marqué en erreur, sans codes de couleur, avec la première ligne de Playwright et son
dernier état.

### Obstacles : CAPTCHA, défis, cookies

Le serveur ne franchit **jamais** un CAPTCHA. Après chaque navigation et chaque action, il cherche les cadres et
marqueurs des fournisseurs connus (reCAPTCHA, hCaptcha, Cloudflare Turnstile, DataDome, Arkose Labs, PerimeterX), les
titres de pages de défi (« Just a moment… »), les textes de défi (« Prove your humanity ») et les statuts 403 ou 429.
La liste sert à nommer le fournisseur, jamais à décider seule : un 403 ou un 429 sans marqueur connu est signalé
comme obstacle « inconnu », avec un extrait de la page. Tout outil d'action qui vise un élément d'un CAPTCHA est
refusé ; `agent_wait_for_obstacle` attend que l'humain le résolve (disparition du marqueur, navigation, ou
« Terminé »), puis vérifie. Une bannière de cookies est signalée avec le sélecteur de son bouton de refus.

### Cas limites

| Cas | Comportement |
|---|---|
| Un outil arrive pendant `agent_open`, ou deux `agent_open` arrivent ensemble | Un seul navigateur ; les appels attendent l'ouverture. |
| Deux appels simultanés | Exécutés l'un après l'autre, dans l'ordre d'arrivée ; la barre montre le nombre d'appels en attente. |
| L'humain ferme l'onglet piloté ou la fenêtre | L'action en cours le dit ; l'appel suivant pilote un onglet restant, ou `agent_open` relance un navigateur. |
| Le client annule un appel | Un appel en attente n'est jamais exécuté ; un appel en cours rend la main. |
| Attente de l'humain de plus de 60 s | Les délais par défaut restent sous 60 s et la progression est envoyée ; l'outil se rappelle pour attendre encore. |
| Le client MCP se déconnecte | Fin de l'entrée standard, SIGTERM ou SIGINT : cookies enregistrés, navigateur fermé. |
| Élément dans un shadow DOM fermé ou un canvas | Atteint par `agent_click { x, y }` ou désigné par l'humain. |

Les comportements à états (session, file des appels, barre, désignation, obstacles) sont décrits en réseaux de Petri
dans `reseaux/`, vérifiés par `node reseaux/verifie.mjs reseaux/<réseau>.json` ; `reseaux/README.md` dit ce que chacun a
fait trouver. Les garanties vérifiées sont au registre `verifie/proprietes/`, un fichier `<id>.tsv` par propriété
(`node ~/.claude/proprietes/proprietes.mjs etat` les liste).

## Prérequis

* **Node.js 18 au minimum, 22 LTS recommandé**, avec npm. `start.bat` le trouve même hors du PATH : dossiers
  d'installation habituels, nvm, version fournie avec IntelliJ.
* **Chromium de Playwright**, rangé dans `<dépôt>/.navigateurs` (voir [Où vivent les navigateurs](#où-vivent-les-navigateurs)).
  `npm install` ne le télécharge pas, mais `start.bat` et le lanceur du serveur MCP le font s'il manque. Recours sans
  téléchargement : `AIS_CANAL=msedge`.
* Un accès réseau aux sites visés. Une connexion déjà faite se garde dans une session de navigateur (voir
  [Sessions](#sessions-de-navigateur)).

## Installation

Cloner le dépôt, puis lancer **`start.bat`** à sa racine. Il :

1. trouve Node.js et vérifie sa version ;
2. installe les dépendances (`npm install`) si un paquet manque ou si `package-lock.json` a changé ;
3. compile (`npm run build`) si `dist/` est absent ou plus ancien que `src/` ;
4. télécharge le Chromium de Playwright dans `.navigateurs/` s'il manque (en cas d'échec, le serveur démarre quand
   même et la page d'état l'explique) ;
5. lance le serveur HTTP sur le port 4000, ou constate qu'il tourne déjà ;
6. ouvre la page **État de l'installation** (`http://localhost:4000/etat`).

npm est lancé depuis le dossier du Node.js trouvé, par `scripts/npm.js`, qui met son chemin entre guillemets :
l'installation standard de Node.js (`C:\Program Files\nodejs`) contient une espace, que `cmd.exe` couperait sinon.

La page d'état vérifie Node.js, npm, les dépendances, la compilation, le navigateur (dossier, origine, canal),
`config.json`, les macros, la session de navigateur et l'accès au site de départ (`baseUrl`, s'il est réglé). Chaque
point à corriger y est expliqué. Si le démarrage s'arrête avant (Node.js absent ou trop ancien, installation ou
compilation en échec), `start.bat` ouvre une page d'aide (`src/server/public/demarrage.html`).

Installation à la main, sans `start.bat`, depuis la racine du dépôt :

```bash
npm install
npm run build
node node_modules/playwright/cli.js install chromium --no-shell
node dist/cli.js serve
```

La dernière commande pose d'elle-même `PLAYWRIGHT_BROWSERS_PATH` ; pour la commande d'installation lancée à la main,
il faut la poser sur `<dépôt>/.navigateurs` (ou laisser `start.bat` ou le lanceur MCP télécharger).

`npm run build` lance `scripts/compile.js` : `tsc`, puis la copie dans `dist/` des fichiers de `src/` que `tsc` ne
copie pas (scripts injectés dans les pages, instructions du serveur MCP).

Pour initialiser un nouveau projet vide (dossiers `data/pages`, `data/macros`, `sessions`, `output` et
`config.json`) :

```bash
node dist/cli.js init --url <adresse du site>
```

La ligne de commande et le serveur HTTP résolvent `config.json`, `data/`, `sessions/` et `output/` à partir du
répertoire courant (`process.cwd()`) : les lancer depuis la racine du dépôt (`start.bat` et le lanceur MCP s'y placent
d'eux-mêmes).

## Fonctions secondaires

Les macros, l'API HTTP, le tableau de bord et la documentation en ligne viennent de l'usage d'origine d'Infinite
Scrapper : lire des données dans des applications web par des suites d'actions rejouées. Ils restent disponibles et
documentés ci-dessous. La référence complète du format des macros est dans [docs/macros.md](docs/macros.md) ; le
fichier [macros.md](macros.md) à la racine est l'inventaire des macros, **régénéré automatiquement** à chaque
enregistrement de macro (`record`, outil MCP `agent_save_macro`) et par `init`.

Dans le serveur MCP, les outils de macros portent le préfixe « Macros : » dans leur description : `agent_list_macros`,
`agent_get_macro`, `agent_save_macro`, `agent_run_macro` (qui ouvre un **autre** navigateur, sans fenêtre par
défaut), `agent_run_macro_batch`, `agent_archive_macro` ; ainsi que les cartes enregistrées (`agent_list_page_maps`,
`agent_get_page_map`), le cache (`agent_cache_info`, `agent_clear_cache`) et la configuration (`agent_get_config`).

## Scripts npm

| Script | Commande | Rôle |
|--------|----------|------|
| `build` | `node scripts/compile.js` | Compile vers `dist/` et copie les scripts injectés et les instructions. |
| `dev` | `ts-node src/cli.ts` | CLI sans compilation : `npm run dev -- run <macro> --param k=v`. |
| `start`, `serve` | `node scripts/demarrage.js` | Comme `start.bat` : installe, compile et télécharge Chromium si besoin, lance le serveur, ouvre la page d'état. |
| `test` | `node tests/lance.js` | Compile si besoin, puis lance tous les tests de `tests/` (les tests à navigateur l'ouvrent sans fenêtre, sur des pages locales). |
| `typecheck` | `tsc --noEmit` | Vérification de types seule. |
| `mcp:agent` | `node scripts/mcp-agent-start.js` | Lance le serveur MCP sur stdio (voir [Le serveur MCP](#le-serveur-mcp)). |

## Ligne de commande (`scraper`)

Le binaire déclaré est `scraper` (`dist/cli.js`). Sans installation globale : `node dist/cli.js <commande>`,
ou `npm run dev -- <commande>` (sans compilation).

| Commande | Rôle |
|----------|------|
| `init [--url <url>]` | Crée les dossiers de travail et `config.json`, régénère `macros.md`. |
| `config show` | Affiche la configuration. |
| `config set <clé> <valeur>` | Modifie une clé de premier niveau (`baseUrl`, `headless`, `sessionName`, `outputDir`, `serverPort`). Les clés `cache` et `navigateurs` ne se règlent pas ainsi : éditer `config.json`. |
| `record <nom> [-d <description>] [-u <url>]` | Ouvre un navigateur visible et enregistre une macro (voir [docs/macros.md](docs/macros.md#enregistrer-une-macro)). |
| `run <nom> [-p clé=valeur]... [--headed] [--delay <ms>]` | Rejoue une macro et affiche les données extraites en JSON. Code de sortie 1 en cas d'échec. |
| `run <nom> --batch <fichier.csv>` | Une exécution par ligne du CSV (en-têtes = noms de paramètres) ; résultats écrits dans `output/<nom>-<horodatage>.json`. Le parseur CSV est minimal : séparateur virgule, pas de virgule dans les valeurs. |
| `map [url] [--headed]` | Recense les éléments interactifs d'une page et l'enregistre dans `data/pages/`. |
| `list` | Liste les macros et leur statut. |
| `show <nom>` | Affiche les paramètres et les étapes d'une macro. |
| `session list` | Liste les sessions sauvegardées. |
| `session save [nom]` | Ouvre un navigateur, attend ENTRÉE après connexion manuelle, sauvegarde la session. |
| `serve [--port <n>]` | Démarre l'API HTTP et le tableau de bord (port 4000 par défaut). |

Exemple, pour une macro `lire-fiche` qui attend le paramètre `reference` :

```bash
node dist/cli.js run lire-fiche -p reference=A0001
node dist/cli.js run lire-fiche -p reference=A0001 --headed --delay 500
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
  origines CORS** (`cors()`, en-tête `X-Cache` exposé), ce qui permet à une page web d'un autre projet de l'appeler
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
| `baseUrl` | `http://localhost:4329/app/` (WNeyeN ; variable `AIS_URL_APP`) | URL de départ de `record` et de `map` sans argument. Les macros contiennent leurs propres URL absolues. |
| `headless` | `false` | En pratique sans effet : `run` et l'API forcent `headless = !headed` (donc invisible par défaut), `record` et le MCP forcent un navigateur visible, `map` suit `--headed`. |
| `sessionName` | `default` | Nom du fichier de session `sessions/<nom>.json` restauré et resauvegardé à chaque exécution. |
| `outputDir` | `./output` | Dossier des résultats de `run --batch`. |
| `serverPort` | `4000` | Non utilisé (voir ci-dessus). |
| `cache.enabled` | `true` | Active le cache des résultats de l'API. |
| `cache.ttlSeconds` | `900` | Durée de vie d'un résultat en cache (15 min). |
| `cache.include` | `["get-*"]` | Macros concernées ; un `*` final vaut préfixe, sinon égalité stricte. Convention facultative : les macros de lecture se nomment `get-…`. |
| `navigateurs.dossier` | `.navigateurs` | Dossier des navigateurs de Playwright, relatif au dépôt. |
| `navigateurs.canal` | `chromium` | Canal du navigateur : `chromium`, `msedge` ou `chrome`. |

Un `config.json` illisible est ignoré (avertissement `[config] Failed to parse config.json, using defaults.`).

### Variables d'environnement

| Variable | Effet |
|---|---|
| `PLAYWRIGHT_BROWSERS_PATH` | Dossier des navigateurs ; posé sur `<dépôt>/.navigateurs` par le projet s'il est absent. |
| `AIS_CANAL` | Canal du navigateur (remplace `navigateurs.canal`). |
| `AIS_SANS_FENETRE` | `1` : navigateur du serveur MCP sans fenêtre (tests). |
| `AIS_SANS_TELECHARGEMENT` | `1` : le lanceur MCP ne télécharge pas Chromium. |
| `AIS_SANS_OUVRIR` | `1` : `start.bat` affiche les adresses au lieu de les ouvrir. |
| `AIS_NODE_HORS_PATH` | Posée par `start.bat` quand Node.js a été trouvé hors du PATH (page d'état). |

### Fichiers et dossiers de données

| Chemin | Contenu | Suivi par git |
|--------|---------|---------------|
| `data/macros/<nom>.json` | Définition des macros. | oui |
| `data/pages/<slug>.json` | Cartes de pages : éléments interactifs (sélecteur, libellé, type) des écrans recensés. | non (`.gitignore`) |
| `macros.md` | Inventaire régénéré des macros. | oui |
| `sessions/<nom>.json` | État du navigateur (cookies, stockage local) au format Playwright `storageState`. | non (`.gitignore`) |
| `output/` | Résultats de lots, captures, ressources enregistrées, fichiers téléchargés. | non |
| `.navigateurs/` | Navigateurs de Playwright. | non |
| `dist/` | Code compilé. | non |

### Sessions de navigateur

À chaque lancement, si `sessions/<sessionName>.json` existe, il est restauré dans le contexte du navigateur ; à
la fermeture, l'état est réécrit dans ce même fichier. `session save` permet de créer la session après une
connexion manuelle. Le serveur MCP utilise par défaut une session distincte nommée `agent` ;
`agent_save_session` sans nom écrit dans la session ouverte.

### Cartes de pages (`data/pages`)

Une carte de page recense les éléments interactifs d'un écran (`input`, `select`, `button`, liens, rôles ARIA...)
avec leur sélecteur et leur libellé, dans tous les cadres et dans les shadow DOM ouverts. Elle est produite à la
demande, par la commande `map` ou l'outil MCP `agent_map`, et écrite dans `data/pages/<slug>.json`, le slug étant
dérivé de l'hôte, du chemin et des 40 premiers caractères de la requête. La commande `map` réutilise une carte de
moins de 5 minutes ; l'outil MCP décrit toujours la page telle qu'elle est. Ces captures sont propres à chaque poste
(non versionnées) ; on les consulte par l'API `/api/pages` et l'onglet « Pages recensées » du tableau de bord.

## API HTTP

Toutes les réponses sont en JSON. Base : `http://localhost:4000`.

### Macros

| Méthode et route | Réponse |
|------------------|---------|
| `GET /api/macros` | `{ "macros": [ { name, description, status, parameterCount, stepCount, updatedAt } ] }`, trié par nom. `status` vaut `implemented` si la macro a au moins une étape. |
| `GET /api/macros/:name` | `{ "macro": <définition complète> }`, ou 404 `{ "error": "Macro not found: <nom>" }`. N'ouvre pas de navigateur : un client peut s'en servir pour sonder le service. |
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
  "macro": "lire-fiche",
  "params": { "reference": "A0001" },
  "startedAt": "2026-11-16T09:00:00.000Z",
  "completedAt": "2026-11-16T09:00:10.000Z",
  "success": true,
  "data": { "lignes": [ { "Colonne": "valeur" } ] },
  "error": "présent seulement en cas d'échec",
  "cache": { "hit": true, "storedAt": "...", "expiresAt": "...", "ageSeconds": 42 }
}
```

`cache` vaut `{ "hit": false }` pour un résultat fraîchement calculé ; il est absent quand la macro n'est pas
concernée par le cache (statut `OFF`).

Exemple :

```bash
curl -s -X POST "http://localhost:4000/api/macros/lire-fiche/run" \
  -H "Content-Type: application/json" \
  -d '{"params":{"reference":"A0001"}}' -i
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

* **Portée** : macros dont le nom correspond à `cache.include` (par défaut `get-*`, convention facultative pour les
  macros de lecture). Une macro qui agit (saisie, téléchargement) n'est pas mise en cache par défaut.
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

## Utiliser Infinite Scrapper comme moteur d'un autre projet

La ligne de commande lit `data/macros/`, `data/pages/`, `config.json` et `sessions/` dans le **dossier d'où elle est
lancée** (`process.cwd()`). Un autre projet peut donc garder ses propres macros, cartes de pages et réglages, et lancer
le moteur depuis son dossier : `node <chemin d'Infinite Scrapper>\dist\cli.js run <macro> --param ...`. Le serveur
MCP, lui, se place toujours à la racine de son dépôt.

## Architecture

```
src/
  navigateurs.ts          Pose l'emplacement des navigateurs avant Playwright (premier import des points d'entrée)
  cli.ts                  CLI commander : init, config, record, run, map, list, show, session, serve
  config.ts               Lecture de config.json, écriture JSON atomique
  types/index.ts          Types : configuration, étapes de macro, macros, RunResult
  browser/
    launcher.ts           Seul lancement de navigateur (canal, message d'échec), session restaurée et sauvegardée
    player.ts             Moteur de rejeu des étapes de macro
    recorder.ts           Branche le script d'enregistrement sur toutes les frames
    injected-script.js    Barre d'enregistrement injectée dans les pages (capture, tableau, arrêt)
    mapper.ts             Cartes de pages (data/pages), cadres et shadow DOM ouvert
  params/inferrer.ts      Transforme les événements enregistrés en étapes et paramètres {{...}}
  macros/
    store.ts              Lecture/écriture de data/macros, régénération de macros.md
    runner.ts             Exécution d'une macro (validation, navigateur, résultat) et lots CSV
    learner.ts            Session d'enregistrement (record)
  server/
    app.ts                Express : CORS, statique, OpenAPI, Swagger, routes
    cache.ts              Cache des résultats
    etat.ts               Page d'état de l'installation
    routes/               macros.ts, pages.ts, cache.ts, enregistrement.ts
    public/index.html     Tableau de bord
  mcp/
    agentServer.ts        Serveur MCP : outils de macros, file des appels, instructions, ressources, transport
    instructions.md       Instructions données aux clients MCP au démarrage
    outils-pilotage.ts    Outils de pilotage (agent_*)
    pilote.ts             État d'un serveur : session, file, barre, observateurs, références, obstacles
    session.ts            Session pilotée (reseaux/session.json)
    file.ts               File des appels (reseaux/file.json)
    cible.ts              Recherche de l'élément visé, diagnostic, refus des CAPTCHA
    action.ts             Enveloppe des actions : ce que chaque geste a provoqué
    instantane.ts         agent_snapshot et ses références
    barre.ts, barre-script.js  Barre de contrôle (reseaux/barre.json)
    agent-picker-script.js Désignation d'un élément (reseaux/designation.json)
    obstacles.ts          Détection des CAPTCHA, défis, bannières (reseaux/obstacle.json)
    ressources.ts         agent_save_resource : fichier original d'une image
    erreurs.ts            Messages d'erreur sans codes ANSI
    progression.ts        Notifications de progression
scripts/
  mcp-agent-start.js      Lanceur du serveur MCP
  navigateurs.js          Emplacement, canal et téléchargement des navigateurs
  compile.js              Compilation (tsc et copie des fichiers non TypeScript)
reseaux/                  Réseaux de Petri des comportements à états, et leur vérificateur
verifie/                  Registre des propriétés vérifiées
```

Chaîne d'une exécution de macro par l'API : `routes/macros.ts` → `cache.withCache` → `runner.runMacro` (chargement de
la macro, contrôle des paramètres, `launcher.launchBrowser`) → `player.playSteps` → `RunResult`.

## Dépannage

| Symptôme | Cause probable et solution |
|----------|----------------------------|
| `agent_open` : « Le navigateur (canal « chromium ») ne démarre pas » | Lire la cause donnée dans le message. Navigateur absent : relancer le serveur MCP ou `start.bat`, qui le téléchargent. Lancé depuis l'application Claude avec un Chromium sous `AppData\Local` : retirer `PLAYWRIGHT_BROWSERS_PATH` pour laisser le projet utiliser `.navigateurs`, ou passer `AIS_CANAL=msedge`. |
| Un outil échoue avec « Aucun élément visible ne correspond » | Le diagnostic donne le nombre d'éléments trouvés et cachés, et le compte du sélecteur sans son dernier maillon. Reprendre `agent_snapshot` et viser par `ref`. |
| `agent_press` échoue après `agent_fill` | La page a remplacé le champ : appeler `agent_press` sans sélecteur. |
| Obstacle signalé (CAPTCHA, défi) | Le résoudre dans la fenêtre, ou laisser l'agent appeler `agent_wait_for_obstacle` ; personne ne le franchit automatiquement. |
| Le client MCP abandonne une attente au bout de 60 s | Rappeler l'outil d'attente : il reprend sur l'état courant. |
| 400 `Missing parameters for macro ...` | Un jeton `{{...}}` de la macro n'a pas de valeur dans `params`. Les noms attendus sont ceux des jetons, pas seulement ceux déclarés dans `parameters`. |
| 400 `Macro not found` / `is not implemented yet` | Fichier absent de `data/macros/`, ou macro sans étapes. |
| 500 avec `result.error` du type `Timeout ...` ou `no matching row found` | Écran modifié, lent ou sélecteur devenu faux. Rejouer avec `--headed` (CLI) ou `"headed": true` (API) pour voir le navigateur ; comparer avec la carte de page dans `data/pages/`. |
| Le résultat ne reflète pas une modification récente | Résultat servi depuis le cache (`X-Cache: HIT`). Appeler avec `?cache=false` ou `DELETE /api/cache/<macro>`. |
| Page de connexion au lieu du site | Session expirée. Se reconnecter dans la fenêtre puis `agent_save_session`, ou `session save` ; ou supprimer `sessions/<nom>.json`. |
| `config set cache ...` refusé | Seules les clés de premier niveau sont acceptées ; éditer `config.json`. |
