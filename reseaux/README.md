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
| `file.json` | `src/mcp/file.ts` | Après l'annulation de l'appel en tête, un second appel se retrouve derrière une place vide ; le vérificateur ne le signale pas parce qu'une sortie (sa propre annulation) existe encore, et c'est en retirant « avance » à la main qu'on voit l'appel jamais servi. Le code tient donc une chaîne de promesses sans places fixes. Un appel annulé pendant son exécution rend la main seulement à l'événement de sa fin, jamais avant, sinon deux appels se chevaucheraient. |
