# Les réseaux de Petri du serveur MCP

Chaque comportement à états du serveur MCP (session pilotée, file des appels, barre de contrôle, désignation d'un
élément, obstacles) se décrit d'abord ici, en réseau de Petri, avant que son code ne s'écrive (troisième règle d'or).
Le vérificateur est une copie figée du composant partagé `C:\Users\huefr\Claude\partage\reseaux` (`verifie.mjs` et
`deplie.mjs`, déclarés dans `partage.json` à la racine du dépôt). Il tourne sans `node_modules` :

    node reseaux/verifie.mjs reseaux/session.json

`tests/reseaux.test.js` passe chaque réseau de ce dossier au vérificateur et exige qu'il n'y trouve aucun défaut.

## Ce que chaque réseau a fait trouver

| Réseau | Code qui le suit | Ce qu'il a fait trouver |
|---|---|---|
| `session.json` | `src/mcp/session.ts` | Aucune transition « ouvrir » ne part de « la session s'ouvre » : un second `agent_open` attend la même promesse d'ouverture, d'où la promesse partagée (E3). Un appel arrivé pendant l'ouverture peut trouver, à son tour, la session perdue ou déjà fermée : sans les deux transitions qui le font échouer clairement, son jeton restait bloqué, c'est-à-dire un appel MCP sans réponse. « Session perdue » demandait deux sorties (rouvrir, oublier), sinon `agent_close` après une fermeture par l'humain était une impasse. |
| *(lot 3, aucun réseau nouveau)* | `src/mcp/action.ts`, `src/mcp/cible.ts` | L'enveloppe des actions (relevé avant, écoute pendant le geste, attente bornée de la navigation) reste dans la place « une action s'exécute » de `session.json` : elle n'ajoute aucun état durable, si bien que le réseau de la session n'a pas changé. Les références de `agent_snapshot` sont vidées sur deux événements (navigation du cadre principal, nouvel instantané), jamais sur un délai. |
| `barre.json` | `src/mcp/barre.ts`, `src/mcp/barre-script.js` | Deux familles de jetons indépendantes, ce que fait l'agent et l'affichage : « masquée pendant une action » n'est pas une place mais deux jetons, d'où la roue portée aussi par la poignée (septième règle d'or). « Échec » exige une sortie, et la seule qui le laisse lisible est l'action suivante : aucun minuteur ne l'efface. L'attente humaine se termine de trois façons et revient toujours à « action », parce que c'est la fin de l'outil, non le bouton, qui rend la barre au repos. |
| `designation.json` | `agent_pick_element` dans `src/mcp/outils-pilotage.ts` | Le cas laissé ouvert par le plan est tranché : une navigation pendant la désignation l'annule (`navigated: true`) au lieu de la réarmer en silence sur une page que l'agent n'a pas vue. Les cinq fins (clic, bouton « Annuler la désignation », annulation du client, délai, navigation) passent par une seule place puis un seul désarmement, qui est le `finally` de l'outil. |
| `obstacle.json` | `src/mcp/obstacles.ts`, `agent_wait_for_obstacle` | « Terminé » ne suffit pas à lever un obstacle : il déclenche une vérification, d'où la place « toujours là » quand l'humain s'est trompé ou qu'un second défi paraît ; sans elle, l'outil aurait rendu « levé » sur la seule parole du bouton. Un abandon, un délai ou une annulation ramènent à « détecté », pas à « aucun » : l'obstacle reste signalé à l'action suivante. Aucune transition ne lève un obstacle par un geste de la machine sur le défi. |
| `file.json` | `src/mcp/file.ts` | Après l'annulation de l'appel en tête, un second appel se retrouve derrière une place vide ; le vérificateur ne le signale pas parce qu'une sortie (sa propre annulation) existe encore, et c'est en retirant « avance » à la main qu'on voit l'appel jamais servi. Le code tient donc une chaîne de promesses sans places fixes. Un appel annulé pendant son exécution rend la main seulement à l'événement de sa fin, jamais avant, sinon deux appels se chevaucheraient. |
| `enregistrement.json` | `src/server/routes/enregistrement.ts`, tableau de bord (`src/server/public/index.html`) | « Nouvelle macro » : adresse, nom, ouverture, enregistrement, arrêt. Une transition de retour au repos alimentée par la fin et par l erreur était lue comme une jointure, donc jamais franchissable ; il faut une transition par sortie. « Adresse » a son annulation et « nom » son retour, geste de défaire de la règle d or 6. |
