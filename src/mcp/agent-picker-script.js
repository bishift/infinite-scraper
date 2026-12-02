
(function () {
  if (window.__agentPickerAttached__) return;
  window.__agentPickerAttached__ = true;

  // ── CSS Selector generation (duplicated from injected-script.js by design — least-impact principle) ──
  // Un élément dans une ombre ouverte : sélecteur de son hôte, un espace, puis son sélecteur dans la racine (le CSS de
  // Playwright traverse la frontière). L'unicité est vérifiée par le serveur, qui ajoute >> nth=k au besoin.
  function buildSelector(el) {
    var racine = el && el.getRootNode ? el.getRootNode() : null;
    if (racine && racine instanceof ShadowRoot) return buildSelector(racine.host) + ' ' + selecteurDansRacine(el);
    return selecteurDansRacine(el);
  }
  function selecteurDansRacine(el) {
    if (!el || el === document.body) return 'body';

    if (el.id) return '#' + CSS.escape(el.id);

    for (const attr of ['data-testid', 'data-id', 'data-cy', 'data-qa']) {
      const val = el.getAttribute(attr);
      if (val) return el.tagName.toLowerCase() + '[' + attr + '="' + CSS.escape(val) + '"]';
    }

    if (el.name) return el.tagName.toLowerCase() + '[name="' + CSS.escape(el.name) + '"]';

    const ariaLabel = el.getAttribute('aria-label');
    if (ariaLabel) return el.tagName.toLowerCase() + '[aria-label="' + CSS.escape(ariaLabel) + '"]';

    const parts = [];
    let node = el;
    while (node && node !== document.body) {
      const tag = node.tagName.toLowerCase();
      const idx = Array.from(node.parentNode ? node.parentNode.children : [])
        .filter(c => c.tagName === node.tagName)
        .indexOf(node);
      parts.unshift(idx > 0 ? tag + ':nth-of-type(' + (idx + 1) + ')' : tag);
      node = node.parentElement;
    }
    return parts.length ? parts.join(' > ') : el.tagName.toLowerCase();
  }

  function getLabel(el) {
    // aria-labelledby et label[for] se cherchent dans la racine de l'élément (document ou ombre)
    const racine = el.getRootNode ? el.getRootNode() : document;
    const labelledBy = el.getAttribute('aria-labelledby');
    if (labelledBy) {
      const text = labelledBy.split(' ')
        .map(id => { const e = racine.getElementById ? racine.getElementById(id) : null; return e ? e.textContent.trim() : ''; })
        .filter(Boolean)
        .join(' ');
      if (text) return text;
    }

    const ariaLabel = el.getAttribute('aria-label');
    if (ariaLabel && ariaLabel.trim()) return ariaLabel.trim();

    if (el.id) {
      const label = racine.querySelector ? racine.querySelector('label[for="' + CSS.escape(el.id) + '"]') : null;
      if (label) {
        const text = label.textContent.trim();
        if (text) return text;
      }
    }

    const wrapping = el.closest('label');
    if (wrapping) {
      const clone = wrapping.cloneNode(true);
      clone.querySelectorAll('input, textarea, select').forEach(n => n.remove());
      const text = clone.textContent.trim();
      if (text) return text;
    }

    const title = el.getAttribute('title');
    if (title && title.trim()) return title.trim();

    const placeholder = el.getAttribute('placeholder');
    if (placeholder && placeholder.trim()) return placeholder.trim();

    return null;
  }

  function getColumnHeader(td) {
    const row = td.parentElement;
    if (!row) return null;
    const cells = Array.from(row.querySelectorAll(':scope > td, :scope > th'));
    const colIdx = cells.indexOf(td);
    if (colIdx < 0) return null;
    const table = td.closest('table');
    if (!table) return null;
    const headerRow = table.querySelector('thead > tr') || table.querySelector('tr');
    if (!headerRow) return null;
    const headers = Array.from(headerRow.querySelectorAll('th, td'));
    const header = headers[colIdx];
    if (!header) return null;
    return (header.textContent || '').trim().replace(/\s+/g, ' ') || null;
  }

  function describeElement(el) {
    const tag = el.tagName.toLowerCase();
    const td = el.closest('td, th');
    const table = el.closest('table');
    return {
      selector: buildSelector(el),
      label: getLabel(el),
      tag,
      inputType: tag === 'input' ? (el.type || null) : null,
      name: el.getAttribute('name'),
      id: el.id || null,
      text: (el.textContent || '').trim().slice(0, 200),
      tableSelector: table ? buildSelector(table) : null,
      columnHeader: td ? getColumnHeader(td) : null,
      href: tag === 'a' ? el.getAttribute('href') : null,
    };
  }

  // ── Crosshair cursor while armed ───────────────────────────────────────────
  // Le message de l'agent et le bouton « Annuler la désignation » sont dans la barre de contrôle (barre-script.js) :
  // le badge bleu d'autrefois a disparu.
  function showBanner() {
    document.documentElement.style.cursor = 'crosshair';
  }
  function removeBanner() {
    document.documentElement.style.cursor = '';
  }

  // ── Hover highlight ────────────────────────────────────────────────────────
  let hoveredEl = null;
  let prevOutline = '';
  function onMouseOver(e) {
    if (!armed) return;
    if (hoveredEl) hoveredEl.style.outline = prevOutline;
    hoveredEl = e.target;
    prevOutline = hoveredEl.style.outline;
    hoveredEl.style.outline = '2px solid #1a73e8';
  }

  let armed = false;
  function swallow(e) {
    if (!armed) return;
    if (e.button !== undefined && e.button !== 0) return; // only the primary (left) button triggers/blocks a pick
    e.preventDefault();
    e.stopImmediatePropagation();
  }
  // Many SPAs act on pointerdown, so capture there and block the rest of the sequence.
  function onPick(e) {
    if (!armed) return;
    if (e.button !== undefined && e.button !== 0) return; // right/middle click passes through untouched
    swallow(e);
    // composedPath()[0] is the real element even inside shadow DOM.
    const target = (e.composedPath && e.composedPath()[0]) || e.target;
    let info;
    try {
      info = describeElement(target.nodeType === 1 ? target : target.parentElement);
    } catch (err) {
      info = { error: String(err), tag: target && target.tagName ? target.tagName.toLowerCase() : null };
    }
    if (info) info.clic = { x: e.clientX, y: e.clientY };
    if (hoveredEl) { hoveredEl.style.outline = prevOutline; hoveredEl = null; }
    // Keep blocking the trailing mouseup/click of this same gesture.
    setTimeout(disarm, 300);
    if (window.__agentPickResult__) window.__agentPickResult__(info);
  }

  function arm(promptText) {
    armed = true;
    showBanner(promptText);
  }
  function disarm() {
    armed = false;
    removeBanner();
  }
  function onKeyDown(e) {
    if (!armed || e.key !== 'Escape') return;
    disarm();
    if (window.__agentPickResult__) window.__agentPickResult__({ cancelled: true });
  }

  window.__agentArmPicker__ = arm;
  window.__agentDisarmPicker__ = disarm;

  window.addEventListener('mouseover', onMouseOver, true);
  window.addEventListener('pointerdown', onPick, true);
  window.addEventListener('keydown', onKeyDown, true);
  ['mousedown', 'pointerup', 'mouseup', 'click'].forEach((t) => window.addEventListener(t, swallow, true));
})();
