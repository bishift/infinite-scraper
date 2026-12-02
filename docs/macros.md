# Macros : référence du format

Format des fichiers `data/macros/<nom>.json` et comportement de chaque action, d'après `src/types/index.ts` (types)
et `src/browser/player.ts` (moteur de rejeu). Pour créer une macro, l'enregistrer suffit
([Enregistrer une macro](#enregistrer-une-macro)) ; cette référence sert à la relire ou à la retoucher. Retour au
[README](../README.md).

## Sommaire

1. [Structure d'un fichier](#structure-dun-fichier)
2. [Paramètres, jetons et résultats](#paramètres-jetons-et-résultats)
3. [Déroulement d'une exécution](#déroulement-dune-exécution)
4. [Actions](#actions)
5. [Tableaux](#tableaux)
6. [Exemple : `get-caisse-info-all-rangs`](#exemple--get-caisse-info-all-rangs)
7. [Enregistrer, retoucher, tester](#enregistrer-retoucher-tester)

## Structure d'un fichier

```json
{
  "name": "get-history",
  "description": "Texte libre affiché dans macros.md, le tableau de bord et Swagger",
  "createdAt": "2026-09-09T12:32:04.468Z",
  "updatedAt": "2026-09-09T12:33:40.569Z",
  "parameters": [
    { "name": "n_contrat_individuel", "label": "N° contrat individuel", "type": "string", "example": "O0000004" }
  ],
  "steps": [ { "action": "navigate", "url": "https://..." } ]
}
```

| Champ | Rôle |
|-------|------|
| `name` | Identifiant ; c'est le nom du fichier (`data/macros/<name>.json`) qui sert à charger la macro : les garder identiques. |
| `description` | Description libre. |
| `createdAt`, `updatedAt` | Dates ISO, informatives (`updatedAt` apparaît dans `macros.md`). |
| `parameters` | `name` (snake_case), `label`, `type` (`string`, `number` ou `date`), `example` facultatif. Utilisés par Swagger, `show`, `macros.md` et le tableau de bord. |
| `steps` | Étapes exécutées dans l'ordre. Sans étape, la macro a le statut `unimplemented` et refuse de s'exécuter. |

Les fichiers sont lus en UTF-8 (un BOM est ignoré) et réécrits de façon atomique. Une macro au JSON invalide est
ignorée sans message : elle disparaît de la liste.

## Paramètres, jetons et résultats

* Un jeton `{{nom}}` est remplacé par la valeur du paramètre `nom`, ou par un résultat texte déjà extrait par une
  étape précédente (`resultKey`) ; en cas de conflit, le paramètre l'emporte.
* Les jetons ne sont substitués que dans les champs marqués **(J)** dans [Actions](#actions) et dans
  `match[].value` ; ailleurs (sélecteur, `clickByText.text`, script), ils restent tels quels.
* Paramètres exigés : tous les jetons des étapes (boucles comprises), sauf ceux produits par un `resultKey`. C'est
  cette liste qui fait foi, pas `parameters` : un paramètre déclaré mais inutilisé n'est pas exigé, un jeton non
  déclaré l'est. Un jeton sans valeur fait échouer l'étape (`Missing parameter: "<nom>"`). Les paramètres en trop
  sont acceptés, mais entrent dans la clé du cache HTTP.
* Les étapes de lecture remplissent `RunResult.data` : une valeur texte par `resultKey` (`extract`, `extractFields`,
  `extractTableRow`, `extractTableCell`) ; un tableau d'objets sous `resultKey` (`extractTable`) ou sous
  `resultsKey`, avec un **s** (`evaluateRows`, `forEachTableRow`, qui fusionnent leurs entrées). Une clé réutilisée
  écrase la valeur précédente.

## Déroulement d'une exécution

`runMacro` (`src/macros/runner.ts`) vérifie les paramètres, ouvre un navigateur (invisible, sauf `--headed` ou
`"headed": true`) avec la session `sessions/<sessionName>.json`, puis `playSteps` exécute les étapes :

* **Attente** : après une action qui change la page (`navigate`, `click`, `clickByText`, `clickTableRow`, `press`,
  `check`, `uncheck`, `goBack`), jusqu'à 5 s que le réseau reste 500 ms sans requête, puis 150 ms ; après les autres,
  pause de `stepDelay` ms (300 par défaut, `--delay` en ligne de commande). Les étapes d'une boucle s'enchaînent sans pause.
* **`navigate` après une action qui change la page : non rejoué.** Le moteur attend 3 s au plus d'être sur la même
  origine et le même chemin, puis continue. À l'enregistrement, ces navigations résultent d'un clic et portent des
  jetons de session périmés. Un `navigate` voulu doit donc être la première étape, ou suivre une action qui ne
  change pas la page.
* Un clic ou une touche suivi de `waitForNavigation` : les deux sont combinés.
* **Cible** : avant `fill`, `click`, `select`, `check`, `uncheck`, `press`, `download`, `extractFields` et les
  actions de tableau, le moteur attend jusqu'à 10 s la cible dans la page principale, puis tente l'action même sans
  l'avoir vue (elle peut être dans une iframe). Elle est cherchée dans la première frame qui la contient, sauf pour
  `clickByText`, `waitForSelector`, `download` et le clic de `press` (page principale seulement).
* **Échec** : une étape en échec arrête la macro (`success: false`, `data` vide, message dans `error`), sauf si elle
  porte `optional: true`. Une action inconnue n'est qu'un avertissement dans les journaux.
* À la fin, la session est resauvegardée et le navigateur fermé.

Champs communs à toutes les étapes : `action` (obligatoire), `description` (commentaire), `optional`. Le champ
`label` de plusieurs actions ne sert qu'aux journaux ; il peut être `null` ou absent.

## Actions

Champs obligatoires en gras ; **(J)** : jetons `{{...}}` substitués.

| Action | Champs | Comportement |
|--------|--------|--------------|
| `navigate` | **`url`** (J) | Charge l'URL : attente du réseau (30 s), à défaut de `DOMContentLoaded`. |
| `goBack` | | Retour arrière (une erreur est ignorée). Termine le corps d'une boucle qui quitte la liste. |
| `waitForNavigation` | | Attend `domcontentloaded` ; combiné avec le clic ou la touche qui précède. |
| `waitForSelector` | **`selector`** | Attend la présence (pas la visibilité) de l'élément, 15 s, page principale. |
| `fill` | **`selector`**, **`value`** (J), `label` | Donne le focus, affecte la valeur sans frappe clavier puis déclenche `input` et `change` : fiable avec les champs gérés par un framework. |
| `click` | **`selector`**, `label` | Clic sur le premier élément trouvé. |
| `clickByText` | **`text`**, `containerSelector` | Premier élément au texte exact, à défaut qui le contient (exact dans un conteneur). Page principale. Pour les menus au sélecteur instable. |
| `select` | **`selector`**, **`value`** (J), `label` | Choisit l'option d'un `<select>` par valeur ou libellé. |
| `check`, `uncheck` | **`selector`**, `label` | Case à cocher ou bouton radio. |
| `press` | **`selector`**, **`key`**, `label` | Touche (`Enter`, `Tab`, `Escape`…) sur l'élément. |
| `extract` | **`selector`**, **`resultKey`**, `label` | Texte de l'élément (10 s). Pour la valeur d'un champ de saisie : `extractFields` avec `read: "value"`. |
| `extractFields` | **`fields`** : `[{ selector, resultKey, read, optional }]` | Plusieurs lectures en un passage, dans la frame du premier champ obligatoire. `read` : `text` (défaut), `value`, `label` (texte du `<label>` de l'élément, par exemple d'un bouton radio coché, `input:checked`). Champ facultatif absent : pas de clé ; champ obligatoire absent : échec. |
| `screenshot` | **`path`** (J) | Capture de la zone visible ; le dossier doit exister. |
| `extractTable` | **`tableSelector`**, **`resultKey`** | Un objet par ligne, clés = en-têtes en snake_case ASCII, lettres accentuées retirées (« Numéro » donne `numro`, « Date d'effet » `date_d_effet`). Une ligne « Aucune donnée » de DataTables est renvoyée comme les autres. |
| `extractTableRow` | **`tableSelector`**, **`match`**, **`extract`** : `[{ column, resultKey }]` | Colonnes de la première ligne qui remplit `match` (colonne absente : `""`) ; aucune ligne : échec. |
| `extractTableCell` | **`tableSelector`**, **`column`**, **`rowIndex`**, **`resultKey`**, `valueMap` | Cellule de la ligne `rowIndex` (à partir de 0, ligne « Aucune donnée » exclue) ; ligne absente : `""`. `valueMap` traduit la valeur lue (`{ "lue": "renvoyée" }`). |
| `clickTableRow` | **`tableSelector`**, **`match`**, `clickColumn` | Clic sur la ligne qui remplit `match`, ou sur sa cellule `clickColumn` ; 10 essais à 500 ms, puis repli sur un clic JavaScript. |
| `forEachTableRow` | voir [ci-dessous](#foreachtablerow) | Boucle sur les lignes d'un tableau, avec pagination. |
| `evaluateRows` | **`script`**, **`resultsKey`**, **`mergeKey`**, `frameSelector` | Exécute `(<script>)()` dans la page, ou dans la frame qui contient `frameSelector`. Le script renvoie un tableau d'objets, fusionnés par `mergeKey` dans `resultsKey`. Il accède au DOM et aux variables de l'application ; un `throw` fait échouer l'étape. Guillemets et barres obliques inverses échappés (chaîne JSON). |
| `createFolder` | **`path`** (J) | Crée le dossier et ses parents (chemin relatif à la racine du dépôt). |
| `writeText` | **`path`** (J), **`content`** (J) | Écrit le fichier en UTF-8 ; dossier parent créé, fichier écrasé. |
| `download` | **`selector`**, **`destination`** (J), `timeoutMs`, `label` | Clic qui déclenche un téléchargement (page principale) ; 15 s par défaut. |
| `downloadAll` | **`selector`**, **`destinationFolder`** (J), `timeoutMs` | Télécharge chaque lien trouvé, de 0 à N, sous son nom proposé. |

### `forEachTableRow`

Champs : **`tableSelector`**, **`match`** (vide : toutes les lignes), **`steps`** (corps de boucle),
**`resultsKey`**, `dedupeColumn` (colonne qui identifie une ligne, fortement conseillée), `clickColumn`,
`captureColumns` (`[{ column, resultKey }]`, lues avant le clic), `readyWhen` (`{ selector, requireSelectors }`),
`pagination` (`{ nextButtonSelector, maxPages }`, 50 pages par défaut).

À chaque tour, le tableau est relu et la première ligne qui remplit `match`, pas encore traitée (valeur de
`dedupeColumn`), est cliquée. Ensuite :

* avec `readyWhen` : attente, jusqu'à 10 s, que le texte de `readyWhen.selector` égale la valeur `dedupeColumn` de
  la ligne cliquée et que chaque `requireSelectors` soit présent ; sinon, attente de stabilité habituelle ;
* le corps s'exécute, ses résultats repartant de zéro à chaque tour ;
* l'entrée produite (`dedupeColumn`, `captureColumns`, résultats du corps) est fusionnée dans l'entrée de même
  valeur déjà présente (créée par exemple par un `evaluateRows`), sinon ajoutée ;
* plus de ligne éligible : page suivante si `pagination`, sinon fin de la boucle.

Sans `dedupeColumn`, rien n'empêche de retraiter la même ligne. Si le corps quitte la liste, il se termine par
`goBack`. Une erreur dans le corps arrête toute la macro. Exemple (projet `prestast-servicenow-incidents`) : pour
chaque incident sans affectation, sur 20 pages au plus, écrire sa description et télécharger ses pièces jointes :

```json
{
  "action": "forEachTableRow",
  "tableSelector": "#incident_table",
  "match": [ { "column": "Affecté à", "operator": "empty" } ],
  "dedupeColumn": "Numéro",
  "clickColumn": "Numéro",
  "resultsKey": "tickets_traites",
  "pagination": { "nextButtonSelector": "...button:nth-of-type(3)", "maxPages": 20 },
  "steps": [
    { "action": "extract", "selector": "...", "resultKey": "numro" },
    { "action": "extract", "selector": "#incident\\.description", "resultKey": "description" },
    { "action": "writeText", "path": "output/{{numro}}/{{numro}}.txt", "content": "{{description}}" },
    { "action": "downloadAll", "selector": "a[aria-label^=\"Télécharger \"]", "destinationFolder": "output/{{numro}}", "optional": true },
    { "action": "goBack" }
  ]
}
```

## Tableaux

**Choix d'une ligne (`match`)**, pour `clickTableRow`, `extractTableRow` et `forEachTableRow` : tous les critères
doivent être remplis.

```json
{ "column": "<en-tête exact>", "operator": "equals", "value": "{{rang}}" }
```

| `operator` | Condition sur le texte de la cellule (`value` : jetons substitués) |
|------------|--------------------------------------------------------------------|
| `equals` (défaut), `notEquals`, `contains` | égal à, différent de, contient `value` |
| `empty`, `notEmpty` | vide, non vide (`value` ignoré) |

Une colonne inconnue rend le critère faux, sans message particulier.

**Lecture** : l'en-tête est la première ligne de `thead`, à défaut la première ligne du tableau ; `column` doit en
reprendre le texte exactement (casse et accents compris, espaces réduits). Les autres lignes sont les données, une
cellule étant repérée par sa position : une cellule fusionnée (`colspan`) décale les colonnes. Le tableau est
cherché dans la première frame qui contient `tableSelector`.

## Exemple : `get-caisse-info-all-rangs`

Informations sécurité sociale de **tous les rangs** d'un contrat individuel AI, en un appel : c'est la macro
qu'appelle DB Reader. Paramètre : `n_contrat_individuel`. Résultat : `data.assures`, une entrée par rang, avec
`Rang`, `nom_prenom`, `date_effet`, `date_radiation` (tableau des assurés), `numro`, `clero`, `regimero_display`,
`caissero`, `centrero`, `catsoc_display` (données RO), `qualite_ro` (type de la période RO la plus récente) et
`date_fin_effet_precedente` (fin d'effet de la période précédente, `""` s'il n'y en a qu'une).

1. `navigate` vers l'écran « Consultation contrat individuel » (`Go.do?id=ACCO03STD`), `fill` du numéro de contrat,
   `click` sur la recherche.
2. `click` sur la 5e entrée du menu du contrat, qui ouvre l'écran des assurés (`#TableAssures`). Sélecteur
   positionnel : fragile si AI change sa mise en page.
3. `evaluateRows` : lit le tableau des assurés et, dans le code de la fonction AI `selectRang`, les données RO de
   chaque rang (catégorie sociale traduite par la table AI `tab_javascript_u0045`). Tous les rangs sont lus sans
   cliquer sur chaque assuré, mais la lecture dépend de la forme du code généré par AI.
4. `clickByText` « Informations RO », `waitForSelector` sur `#ListeAssures`, puis `forEachTableRow` rang par rang
   (`readyWhen`, sans `goBack` : liste et détail sont sur le même écran) : deux `extractTableCell` sur
   `#ListeInfoRO`, fusionnés dans l'entrée du rang.

DB Reader embarque une copie de cette macro (`dbreader/config/macros/`) et un test qui compare ses étapes à celles
d'Infinite Scrapper : toute modification ici doit y être recopiée.

## Enregistrer, retoucher, tester

### Convention de nommage

Préfixer par `get-` les macros de **lecture seule** : elles entrent alors dans le cache HTTP par défaut
(`cache.include = ["get-*"]`). Ne pas utiliser ce préfixe pour une macro qui saisit, valide ou télécharge.

### Enregistrer une macro

Depuis le tableau de bord : **Enregistrer une macro**, un nom (lettres minuscules, chiffres et tirets), au
besoin une description et l'adresse de départ, puis **Commencer**. Ou en ligne de commande :

```bash
node dist/cli.js record ma-macro -d "Ce que fait la macro" [-u <url de départ>]
```

Un navigateur visible s'ouvre sur l'adresse de départ (à défaut `baseUrl`), avec une barre d'outils injectée :

* les saisies, choix de liste, cases, clics et touche Entrée dans un champ sont enregistrés ; chaque valeur saisie
  devient un paramètre `{{nom}}` dont le nom est dérivé du libellé du champ, et la valeur tapée sert d'exemple ;
* **🎯 Capture value**, puis clic sur un élément : ajoute une étape `extract` ;
* **📋 Table** : lecture d'une ligne (`extractTableRow`), clic sur une ligne (`clickTableRow`) ou capture du
  tableau entier (`extractTable`) ;
* **⏹ Stop** (ou **Terminer** dans le tableau de bord, ENTRÉE dans le terminal, fermeture du navigateur) : termine et
  enregistre `data/macros/ma-macro.json`. Sans aucune action enregistrée, rien n'est écrit.

Un clic dont le sélecteur est positionnel (`nth-of-type`) sur un élément au texte court est enregistré en
`clickByText`. Les navigations consécutives à un clic sur la même origine ne sont pas enregistrées. Les actions
`forEachTableRow`, `evaluateRows`, `extractFields`, `extractTableCell`, `waitForSelector`, les fichiers et
`optional` ne sont pas produits par l'enregistreur : ils s'ajoutent à la main (ou via l'outil MCP
`agent_save_macro`).

### Retoucher à la main

Partir de la macro enregistrée et garder `name` identique au nom du fichier. Préférer les sélecteurs stables
(`#id`, `[name=...]`) et `clickByText` aux chemins `nth-of-type` : la carte d'un écran
(`node dist/cli.js map <url> --headed`, ou l'outil MCP `agent_map`) en donne les sélecteurs et libellés. Ajouter un
`waitForSelector` avant de lire un écran chargé dynamiquement, `readyWhen` dans les boucles maître/détail,
`optional: true` sur les étapes dont l'échec est acceptable, et déclarer chaque jeton dans `parameters` (avec un
`example`). `macros.md` n'est régénéré qu'à l'enregistrement d'une macro et par `node dist/cli.js init`.

### Tester

```bash
node dist/cli.js show ma-macro                                  # étapes et paramètres
node dist/cli.js run ma-macro -p cle=valeur --headed --delay 800  # voir le navigateur, au ralenti
node dist/cli.js run ma-macro -p cle=valeur                       # mode invisible, comme l'API
```

Les journaux `[play] Step i/n: <action>` situent l'étape en échec. Serveur lancé, la macro s'essaie aussi depuis
Swagger UI (`/api/docs`), ou par l'outil MCP `agent_run_steps` sur un navigateur déjà positionné. Aucune macro n'a
de test automatisé : on la valide en la rejouant sur des contrats de référence (B0000003 et X0000002 pour
`get-caisse-info-all-rangs`).
