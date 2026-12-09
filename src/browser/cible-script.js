// Naming a target by what the person sees (RD-0597, 9 December 2026). Injected in every frame before injected-script.js.
// The recorder used to name each target by a CSS path (div > div > div:nth-of-type(2) > ...), which breaks at the first
// change of layout. Like Playwright's codegen, a target is now named by its test id, its accessible role and name, its
// label, its placeholder or its text, in that order of preference; the CSS path stays in the step as a fallback.
//
//   window.__scraperCible__(el)      -> { par, role?, nom?, rang? }   par: testid | role | label | placeholder | text | css
//   window.__scraperNomValeur__(el)  -> the label of a value to extract: its own label, the term or header beside it,
//                                       or the nearest heading before it; null when nothing readable names it.
// The role and name follow a reduced version of the ARIA rules (html-aam, accname): enough for the common controls,
// and when two elements of the page share the same role and name, `rang` says which one (0-based, document order).
(function () {
  if (window.__scraperCible__) return;

  var norm = function (s) { return String(s || '').replace(/\s+/g, ' ').trim(); };
  var tag = function (el) { return el && el.tagName ? el.tagName.toLowerCase() : ''; };

  var TEXTUELS = ['', 'text', 'email', 'tel', 'url', 'password'];
  function roleDe(el) {
    var explicite = norm(el.getAttribute && el.getAttribute('role')).split(' ')[0];
    if (explicite) return explicite;
    var t = tag(el), type = norm(el.getAttribute && el.getAttribute('type')).toLowerCase();
    switch (t) {
      case 'a': case 'area': return el.hasAttribute('href') ? 'link' : null;
      case 'button': return 'button';
      case 'summary': return 'button';
      case 'select': return (el.multiple || el.size > 1) ? 'listbox' : 'combobox';
      case 'textarea': return 'textbox';
      case 'option': return 'option';
      case 'h1': case 'h2': case 'h3': case 'h4': case 'h5': case 'h6': return 'heading';
      case 'img': return el.getAttribute('alt') === '' ? null : 'img';
      case 'li': return 'listitem';
      case 'ul': case 'ol': return 'list';
      case 'nav': return 'navigation';
      case 'main': return 'main';
      case 'dialog': return 'dialog';
      case 'table': return 'table';
      case 'tr': return 'row';
      case 'td': return 'cell';
      case 'th': return 'columnheader';
      case 'input':
        if (['button', 'submit', 'reset', 'image'].indexOf(type) >= 0) return 'button';
        if (type === 'checkbox') return 'checkbox';
        if (type === 'radio') return 'radio';
        if (type === 'range') return 'slider';
        if (type === 'number') return 'spinbutton';
        if (type === 'search') return 'searchbox';
        if (TEXTUELS.indexOf(type) >= 0) return 'textbox';
        return null;
      default: return null;
    }
  }

  // roles whose name comes from their content (accname: "name from content")
  var NOM_DU_CONTENU = ['button', 'link', 'heading', 'checkbox', 'radio', 'option', 'tab', 'menuitem', 'menuitemcheckbox',
    'menuitemradio', 'cell', 'columnheader', 'rowheader', 'switch', 'treeitem', 'tooltip'];
  var CHAMP = ['input', 'select', 'textarea'];

  function texteVisible(el) {
    // the text as rendered, without the recorder's own toolbar
    var t = el.innerText !== undefined ? el.innerText : el.textContent;
    return norm(t);
  }
  function etiquetteDuChamp(el) {
    if (el.id) {
      var lab = document.querySelector('label[for="' + CSS.escape(el.id) + '"]');
      if (lab) { var a = norm(lab.textContent); if (a) return a; }
    }
    var enveloppe = el.closest && el.closest('label');
    if (enveloppe) {
      var copie = enveloppe.cloneNode(true);
      copie.querySelectorAll('input, select, textarea').forEach(function (n) { n.remove(); });
      var b = norm(copie.textContent); if (b) return b;
    }
    return '';
  }
  function nomDe(el, role) {
    var par = el.getAttribute('aria-labelledby');
    if (par) {
      var t = par.split(/\s+/).map(function (id) { var e = document.getElementById(id); return e ? norm(e.textContent) : ''; }).filter(Boolean).join(' ');
      if (t) return t;
    }
    var aria = norm(el.getAttribute('aria-label')); if (aria) return aria;
    var k = tag(el), type = norm(el.getAttribute('type')).toLowerCase();
    if (CHAMP.indexOf(k) >= 0) {
      if (k === 'input' && ['button', 'submit', 'reset'].indexOf(type) >= 0) return norm(el.value) || (type === 'submit' ? 'Submit' : type === 'reset' ? 'Reset' : '');
      if (k === 'input' && type === 'image') return norm(el.getAttribute('alt'));
      var lab = etiquetteDuChamp(el); if (lab) return lab;
      return norm(el.getAttribute('title')) || norm(el.getAttribute('placeholder'));
    }
    if (k === 'img' || k === 'area') return norm(el.getAttribute('alt')) || norm(el.getAttribute('title'));
    if (role && NOM_DU_CONTENU.indexOf(role) >= 0) {
      var txt = texteVisible(el);
      if (txt) return txt;
      var img = el.querySelector && el.querySelector('img[alt]');
      if (img && norm(img.getAttribute('alt'))) return norm(img.getAttribute('alt'));
    }
    return norm(el.getAttribute('title'));
  }

  function horsBarre(el) { return !(el.closest && el.closest('#__scraper_toolbar__, #__scraper_table_panel__')); }
  function tous() { return Array.prototype.filter.call(document.querySelectorAll('body *'), horsBarre); }

  // the element that names the action: a click on the <span> inside a button names the button
  function porteur(el) {
    var n = el, i = 0;
    while (n && n !== document.body && i < 6) {
      var r = roleDe(n);
      if (r && ['button', 'link', 'checkbox', 'radio', 'option', 'tab', 'menuitem', 'switch', 'textbox', 'combobox',
        'searchbox', 'listbox', 'slider', 'spinbutton', 'treeitem'].indexOf(r) >= 0) return n;
      n = n.parentElement; i++;
    }
    return el;
  }

  var LONG_MAX = 80;
  // the first text of at least three characters and at most 60 inside an element, in document order
  function premierTexteCourt(el) {
    var it = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (var n = it.nextNode(); n; n = it.nextNode()) {
      var s = norm(n.textContent);
      if (s.length >= 3 && s.length <= 60) return s;
    }
    return '';
  }
  function cible(el0) {
    if (!el0 || !el0.tagName) return { par: 'css' };
    var el = porteur(el0);
    var testid = el.getAttribute('data-testid');
    if (testid && document.querySelectorAll('[data-testid="' + CSS.escape(testid) + '"]').length === 1) return { par: 'testid', nom: testid };
    var role = roleDe(el), nom = role ? nomDe(el, role) : '';
    if (role && nom && nom.length <= LONG_MAX) {
      var memes = tous().filter(function (x) { return roleDe(x) === role && nomDe(x, role) === nom; });
      var c = { par: 'role', role: role, nom: nom };
      if (memes.length > 1) { var r = memes.indexOf(el); if (r >= 0) c.rang = r; }
      return c;
    }
    // a long name (a card: its title, then its details) is named by its first short text, matched as a part of the name
    if (role && nom && nom.length > LONG_MAX) {
      var debut = premierTexteCourt(el);
      if (debut) {
        var avecDebut = tous().filter(function (x) { return roleDe(x) === role && nomDe(x, role).toLowerCase().indexOf(debut.toLowerCase()) >= 0; });
        var cp = { par: 'role', role: role, nom: debut, partiel: true };
        if (avecDebut.length > 1) { var rp = avecDebut.indexOf(el); if (rp >= 0) cp.rang = rp; }
        return cp;
      }
    }
    var k = tag(el);
    if (CHAMP.indexOf(k) >= 0) {
      var lab = etiquetteDuChamp(el);
      if (lab && lab.length <= LONG_MAX) return { par: 'label', nom: lab };
      var ph = norm(el.getAttribute('placeholder'));
      if (ph && ph.length <= LONG_MAX) return { par: 'placeholder', nom: ph };
    }
    var txt = texteVisible(el0);
    if (txt && txt.length <= LONG_MAX && txt.indexOf('\n') < 0) {
      var avecTexte = tous().filter(function (x) { return x.children.length === 0 && norm(x.textContent) === txt; });
      var c2 = { par: 'text', nom: txt };
      if (avecTexte.length > 1) { var r2 = avecTexte.indexOf(el0); if (r2 >= 0) c2.rang = r2; }
      return c2;
    }
    return { par: 'css' };
  }

  // the name of a value read on the page: its own label, the <dt>/<th>/label-like element beside it, then the nearest
  // heading before it in the document
  var TITRES = 'h1, h2, h3, h4, h5, h6, [role="heading"]';
  function nomValeur(el) {
    if (!el || !el.tagName) return null;
    var aria = norm(el.getAttribute('aria-label')); if (aria) return aria;
    if (CHAMP.indexOf(tag(el)) >= 0) { var l = etiquetteDuChamp(el); if (l) return l; }
    // a table cell: its column header, with the row's first cell when it reads as a row name
    var td = el.closest && el.closest('td, th');
    if (td && tag(td) === 'td') {
      var ligne = td.parentElement, idx = Array.prototype.indexOf.call(ligne.children, td);
      var th = ligne.querySelector('th');
      if (th && norm(th.textContent)) return norm(th.textContent);
      var table = td.closest('table'), tete = table && (table.querySelector('thead tr') || table.querySelector('tr'));
      if (tete && tete !== ligne && tete.children[idx] && norm(tete.children[idx].textContent)) return norm(tete.children[idx].textContent);
    }
    var dd = el.closest && el.closest('dd');
    if (dd) { var dt = dd.previousElementSibling; while (dt && tag(dt) !== 'dt') dt = dt.previousElementSibling; if (dt && norm(dt.textContent)) return norm(dt.textContent); }
    // a "Label: value" pair, where the label is the previous sibling ending with a colon
    var prec = el.previousElementSibling;
    if (prec && /:\s*$/.test(norm(prec.textContent)) && norm(prec.textContent).length <= LONG_MAX) return norm(prec.textContent).replace(/\s*:\s*$/, '');
    if (el.matches && el.matches(TITRES)) return norm(el.textContent).slice(0, LONG_MAX) || null;
    // the nearest heading before the element, in document order
    var titres = Array.prototype.filter.call(document.querySelectorAll(TITRES), horsBarre);
    var avant = null;
    for (var i = 0; i < titres.length; i++) {
      var pos = titres[i].compareDocumentPosition(el);
      if (titres[i].contains(el)) { avant = titres[i]; break; }
      if (pos & Node.DOCUMENT_POSITION_FOLLOWING) avant = titres[i]; else break;
    }
    if (avant && norm(avant.textContent)) return norm(avant.textContent).slice(0, LONG_MAX);
    return null;
  }

  window.__scraperCible__ = cible;
  window.__scraperNomValeur__ = nomValeur;
  window.__scraperRole__ = roleDe;
})();
