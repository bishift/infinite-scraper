// Verrous de la documentation en ligne (/doc) et de la page d'état. Lancement : npm test (compile, puis node --test).
// Tourne sur le code compilé (dist/), sans serveur ni navigateur ni réseau.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const registre = require('../dist/doc/registre.js');
const pages = require('../dist/doc/pages.js');
const etat = require('../dist/server/etat.js');

const SLUGS = registre.toutes().map((p) => p.slug);
const EXCLUS = new Set(['node_modules', 'dist', 'output', 'tmp', 'sessions', '.git', '.claude', 'data']);

function documentsMarkdown(dossier = '.', out = []) {
  for (const e of fs.readdirSync(dossier, { withFileTypes: true })) {
    if (EXCLUS.has(e.name)) continue;
    const p = path.posix.join(dossier, e.name);
    if (e.isDirectory()) documentsMarkdown(p, out);
    else if (e.name.endsWith('.md')) out.push(p.replace(/^\.\//, ''));
  }
  return out;
}

test('registre cohérent', () => {
  assert.strictEqual(new Set(SLUGS).size, SLUGS.length, 'slug en double');
  for (const r of registre.RUBRIQUES) assert.ok(registre.PUBLICS[r.public], `rubrique ${r.id} : public inconnu`);
  for (const p of registre.toutes()) {
    assert.ok(p.titre && p.resume && p.icone, `${p.slug} : titre, résumé ou icône manquant`);
    if (p.sorte === 'source') {
      assert.ok(fs.existsSync(p.source), `${p.slug} : source ${p.source} absente`);
      assert.doesNotThrow(() => pages.rendrePage(p), `${p.slug} : section introuvable`);
    }
  }
});

test('chaque document Markdown du dépôt est présenté par une page', () => {
  const presentes = new Set(registre.toutes().map((p) => p.source).filter(Boolean));
  const orphelins = documentsMarkdown().filter((d) => !presentes.has(d));
  assert.deepStrictEqual(orphelins, [], `documents sans page : ${orphelins.join(', ')}`);
});

test('chaque page mène à toutes les autres par le menu', () => {
  for (const html of [pages.pagePlan(), ...SLUGS.map((s) => pages.pageDoc(s))]) {
    const manquants = SLUGS.filter((s) => !html.includes(`href="/doc/${s}"`));
    assert.deepStrictEqual(manquants, []);
    assert.ok(html.includes('href="/doc"'), 'lien vers le plan absent');
  }
});

test('liens internes : page et ancre existent', () => {
  const rendus = new Map([['/doc', pages.pagePlan()], ...SLUGS.map((s) => [`/doc/${s}`, pages.pageDoc(s)])]);
  const casses = [];
  for (const [adresse, html] of rendus) {
    const corps = html.split('<main')[1];
    for (const [, h] of corps.matchAll(/href="(\/doc[^"]*|#[^"]+)"/g)) {
      const [chemin, ancre] = (h.startsWith('#') ? adresse + h : h).split('#');
      const cible = rendus.get(chemin.replace(/\/$/, ''));
      if (!cible) casses.push(`${adresse} → ${h} : page absente`);
      else if (ancre && !cible.includes(`id="${ancre}"`)) casses.push(`${adresse} → ${h} : ancre absente`);
    }
  }
  assert.deepStrictEqual(casses, []);
});

test('aucun Markdown brut dans les pages rendues', () => {
  for (const s of SLUGS) {
    const corps = pages.pageDoc(s).split('<article')[1] || '';
    assert.ok(!/^\s*(#{2,}\s|\|---)/m.test(corps.replace(/<pre[\s\S]*?<\/pre>/g, '')), `${s} : Markdown non rendu`);
  }
});

test('page d\'état : chaque vérification affichée, bilan selon le pire niveau', () => {
  const verifs = [
    { id: 'a', titre: 'Premier point', niveau: 'ok', constat: 'en place' },
    { id: 'b', titre: 'Deuxième point', niveau: 'bloquant', constat: 'absent', correction: 'installer' },
  ];
  const html = etat.pageEtat(verifs);
  assert.ok(html.includes('Premier point') && html.includes('Deuxième point') && html.includes('installer'));
  assert.ok(html.includes('class="bilan bloquant"'));
});

test('tableau de bord : barre du haut commune, menu Documentation complet, charte locale', () => {
  const html = pages.pageTableau();
  assert.ok(!html.includes('<!-- barre du haut -->'), 'marqueur de la barre du haut non remplacé');
  assert.ok(html.includes('class="topbar"') && html.includes('href="/etat"'));
  assert.deepStrictEqual(SLUGS.filter((s) => !html.includes(`href="/doc/${s}"`)), []);
  assert.ok(html.includes('href="/doc/charte.css"'));
  // RD-0870: the one module allowed from outside is the shared tooltip module of the local 4321 server.
  const BULLES = 'http://localhost:4321/dossiers/Couche%20reflexe/app/bulles.js"';
  assert.ok(!/https?:\/\/[^"]+\.(css|js)"/.test(html.split(BULLES).join('"')), 'ressource externe');
});
