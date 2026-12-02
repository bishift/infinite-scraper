Infinite Scrapper pilote un vrai navigateur, dans une fenêtre visible qu'un humain regarde pendant que l'agent agit. Une barre de contrôle en haut de la page lui montre chaque action en cours ; elle n'apparaît jamais dans les captures ni dans ce que lisent les outils.

Parcours type d'une interaction en plusieurs étapes :
1. agent_open { url } ouvre la fenêtre (ou réutilise celle qui est ouverte).
2. agent_snapshot donne l'arbre d'accessibilité de la page (tous les cadres, shadow DOM ouvert compris), chaque élément interactif numéroté [ref=N].
3. Agir par ref (de préférence) ou par selector : agent_click, agent_fill, agent_type, agent_press, agent_select, agent_check, agent_scroll, agent_upload. Chaque action rend l'état qui en résulte : url, titre, navigation, nouveauxOnglets (index pour agent_switch_tab), dialogues et leur réponse, téléchargements, obstacle.
4. Lire : agent_read_text, agent_extract (attribute = valeur écrite dans la page ; property = valeur calculée, href absolu), agent_extract_table, agent_screenshot.
5. Après une navigation, reprendre agent_snapshot : les numéros ref ne valent plus.

Sélecteurs acceptés : CSS de Playwright (qui traverse le shadow DOM ouvert), text=…, role=button[name="…"], >> nth=N, :visible. Quand plusieurs éléments correspondent, le premier VISIBLE est pris (includeHidden: true pour viser un élément caché) et le résultat dit combien correspondaient (cible). Quand aucun ne correspond, l'outil échoue en timeoutMs (5 s par défaut pour trouver, 10 s pour le geste) avec un diagnostic. L'argument frame vise un cadre (index, nom ou partie d'URL). Un shadow DOM fermé ou un canvas ne s'atteint que par agent_click { x, y }.

Après agent_fill, appuyer sur Entrée par agent_press { key: "Enter" } SANS sélecteur : la touche va à l'élément qui a le focus, et certaines pages remplacent le champ pendant la saisie.

L'humain est là :
- agent_wait_for_user { message } lui demande une action (connexion, double authentification) et attend « Terminé » ou « Abandonner » dans la barre ;
- agent_pick_element lui fait désigner un élément d'un clic ;
- un CAPTCHA ou une page de défi anti-robots est signalé (champ obstacle) ; le serveur refuse toute action sur un CAPTCHA, et sa résolution revient à l'humain : appeler agent_wait_for_obstacle. Ne jamais chercher à le contourner.
- une bannière de cookies est signalée avec le sélecteur de son bouton de refus : choisir le refus, sauf demande contraire.

Fichier d'origine d'une image : agent_save_resource { url } ou { selector | ref } enregistre les octets servis (jamais une capture recompressée) et dit comment ils ont été obtenus.

agent_bar ne sert QUE si l'humain demande de masquer la barre.

Les attentes longues envoient des notifications de progression ; leurs délais par défaut restent sous 60 s (agent_pick_element, agent_wait_for_user, agent_wait_for_obstacle : 50 s). Un appel à la fois s'exécute sur la page, dans l'ordre d'arrivée.

Fonctions secondaires : les outils dont la description commence par « Macros : » écrivent et rejouent des macros (agent_run_macro ouvre un AUTRE navigateur, sans fenêtre). La référence des étapes est la ressource infinite-scraper://docs/macros.
