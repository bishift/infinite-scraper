// La barre de contrôle d'Infinite Scrapper, injectée dans le cadre principal de chaque document des onglets pilotés
// (context.addInitScript). Elle suit le réseau reseaux/barre.json.
//  - L'hôte #ais-barre-hote est accroché à document.documentElement (pas à body) avec une racine de shadow DOM FERMÉE :
//    la barre échappe aux styles de la page, à body.innerText, aux sélecteurs de l'agent et à agent_map.
//  - L'hôte a pointer-events: none ; seuls ses boutons acceptent le pointeur, si bien qu'elle ne bloque pas les clics
//    de l'agent sur ce qu'elle recouvre.
//  - À chaque document, elle relit l'état courant par la liaison __aisEtatBarre__ (survie aux navigations, sans
//    minuterie) ; ensuite le serveur pousse chaque changement par window.__aisBarre__.applique(etat).
//  - Les boutons renvoient leur geste au serveur par la liaison __aisGesteBarre__ ; aucun n'agit sur la page.
//  - L'animation dure de l'événement de début de l'action jusqu'à son événement de fin ou d'échec, jamais sur un délai.
(function () {
  if (window.top !== window) return; // cadre principal seulement
  if (window.__aisBarre__) return;

  var hote = document.createElement('ais-barre');
  hote.id = 'ais-barre-hote';
  hote.setAttribute('style', 'all: initial; position: fixed; top: 0; left: 50%; transform: translateX(-50%); z-index: 2147483647; pointer-events: none; display: block;');
  var racine = hote.attachShadow({ mode: 'closed' });
  racine.innerHTML = [
    '<style>',
    ':host { all: initial; }',
    '.barre { pointer-events: none; display: flex; align-items: center; gap: 6px; height: 28px; padding: 0 6px 0 8px; margin-top: 2px;',
    '  font: 12px/1 system-ui, sans-serif; color: #f5f7fa; background: rgba(26, 38, 64, .92); border-radius: 0 0 8px 8px;',
    '  box-shadow: 0 2px 6px rgba(0,0,0,.35); white-space: nowrap; max-width: 70vw; }',
    '.barre[data-mode="action"] { background: rgba(23, 92, 211, .94); }',
    '.barre[data-mode="echec"] { background: rgba(180, 35, 24, .94); }',
    '.barre[data-mode="attente"], .barre[data-mode="designation"], .barre[data-mode="obstacle"] { background: rgba(181, 71, 8, .95); }',
    '.icone { width: 14px; height: 14px; flex: none; }',
    '.texte { overflow: hidden; text-overflow: ellipsis; max-width: 48vw; }',
    '.file { opacity: .85; }',
    '.roue { width: 12px; height: 12px; border: 2px solid rgba(255,255,255,.35); border-top-color: #fff; border-radius: 50%; flex: none; display: none; animation: tourne .8s linear infinite; }',
    '[data-anime="1"] .roue { display: inline-block; }',
    '@keyframes tourne { to { transform: rotate(360deg); } }',
    '@media (prefers-reduced-motion: reduce) { .roue { animation: none; border-top-color: rgba(255,255,255,.35); border-color: #fff; } }',
    'button { pointer-events: auto; display: inline-flex; align-items: center; gap: 4px; height: 22px; padding: 0 8px; border: 0; border-radius: 5px;',
    '  font: 12px/1 system-ui, sans-serif; color: #10213d; background: #e8eefc; cursor: pointer; }',
    'button:hover { background: #fff; }',
    'button.principal { background: #12b76a; color: #fff; }',
    'button.discret { background: transparent; color: #f5f7fa; padding: 0 4px; }',
    'button[hidden] { display: none; }',
    '.poignee { pointer-events: auto; display: none; width: 24px; height: 24px; border-radius: 0 0 6px 6px; border: 0; padding: 0; margin-top: 0;',
    '  background: rgba(26, 38, 64, .85); color: #fff; cursor: pointer; align-items: center; justify-content: center; position: relative; }',
    '.poignee .roue { position: absolute; inset: 4px; width: auto; height: auto; }',
    '[data-masquee="1"] .barre { display: none; }',
    '[data-masquee="1"] .poignee { display: inline-flex; }',
    '</style>',
    '<div class="cadre" data-masquee="0" data-anime="0">',
    '  <div class="barre" data-mode="repos" role="status" aria-live="polite">',
    '    <svg class="icone" viewBox="0 0 16 16" aria-hidden="true"><path fill="currentColor" d="M8 1a7 7 0 1 0 0 14A7 7 0 0 0 8 1zm0 2.2a1.3 1.3 0 1 1 0 2.6 1.3 1.3 0 0 1 0-2.6zM6.6 7h2.6v5.6H6.6V7z"/></svg>',
    '    <span class="roue" aria-hidden="true"></span>',
    '    <span class="texte">Page pilotée par Infinite Scrapper</span>',
    '    <span class="file"></span>',
    '    <button type="button" class="principal" data-geste="termine" title="Signaler que la tâche demandée est faite" aria-label="Terminé" hidden>✓ Terminé</button>',
    '    <button type="button" data-geste="abandonne" title="Abandonner la tâche demandée" aria-label="Abandonner" hidden>✕ Abandonner</button>',
    '    <button type="button" data-geste="annule_designation" title="Annuler la désignation d\'un élément" aria-label="Annuler la désignation" hidden>✕ Annuler la désignation</button>',
    '    <button type="button" class="discret" data-geste="masquer" title="Masquer la barre (une poignée reste pour la réafficher)" aria-label="Masquer la barre">▴</button>',
    '  </div>',
    '  <button type="button" class="poignee" data-geste="reafficher" title="Réafficher la barre" aria-label="Réafficher la barre"><span class="roue" aria-hidden="true"></span>▾</button>',
    '</div>',
  ].join('\n');

  var cadre = racine.querySelector('.cadre');
  var barre = racine.querySelector('.barre');
  var texte = racine.querySelector('.texte');
  var file = racine.querySelector('.file');
  var boutons = {};
  Array.prototype.forEach.call(racine.querySelectorAll('button[data-geste]'), function (b) {
    boutons[b.getAttribute('data-geste')] = b;
    b.addEventListener('click', function (e) {
      e.preventDefault();
      e.stopPropagation();
      if (window.__aisGesteBarre__) window.__aisGesteBarre__(b.getAttribute('data-geste'));
    });
  });

  var dernier = null;
  function applique(etat) {
    if (!etat) return;
    dernier = etat;
    var mode = etat.mode || 'repos';
    barre.setAttribute('data-mode', mode);
    cadre.setAttribute('data-masquee', etat.masquee ? '1' : '0');
    cadre.setAttribute('data-anime', mode === 'action' || mode === 'attente' || mode === 'designation' ? '1' : '0');
    texte.textContent = etat.texte || (etat.pilote === false ? 'Onglet ouvert, non piloté' : 'Page pilotée par Infinite Scrapper');
    texte.title = texte.textContent;
    file.textContent = etat.enAttente ? '· ' + etat.enAttente + ' action(s) en attente' : '';
    // Un obstacle détecté (CAPTCHA, défi) : l'humain le résout dans la page puis peut cliquer « Terminé ».
    boutons.termine.hidden = mode !== 'attente' && mode !== 'obstacle';
    boutons.abandonne.hidden = mode !== 'attente';
    boutons.annule_designation.hidden = mode !== 'designation';
  }

  function accroche() {
    var html = document.documentElement;
    if (!html) return false;
    if (hote.parentNode !== html) html.appendChild(hote);
    return true;
  }
  // L'hôte se raccroche si la page vide <html> (événement du MutationObserver, jamais un délai).
  function surveille() {
    new MutationObserver(function () { if (hote.parentNode !== document.documentElement) accroche(); })
      .observe(document.documentElement, { childList: true });
  }
  if (accroche()) surveille();
  else new MutationObserver(function (m, o) { if (accroche()) { o.disconnect(); surveille(); } }).observe(document, { childList: true });

  window.__aisBarre__ = { applique: applique, etat: function () { return dernier; } };
  if (window.__aisEtatBarre__) window.__aisEtatBarre__().then(applique, function () { /* serveur parti : la barre garde son texte */ });
})();
