// RD-0581 : « Nouvelle macro » demande d'abord l'adresse (WNeyeN par défaut), la valide, puis enregistre comme d'habitude.
// Tourne sur dist/ ; la route est montée sur un port libre, et aucune requête n'ouvre de navigateur (les refus tombent avant).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const http = require('http');
const express = require('express');

const { validerAdresse } = require('../dist/macros/adresse.js');
const routeEnregistrement = require('../dist/server/routes/enregistrement.js').default;

const racine = path.join(__dirname, '..');

test('une adresse http(s) bien formée est acceptée, sans schéma elle est lue comme http://', () => {
  assert.deepStrictEqual(validerAdresse('http://localhost:4329/app/'), { ok: true, url: 'http://localhost:4329/app/' });
  assert.deepStrictEqual(validerAdresse('  localhost:4329/app/ '), { ok: true, url: 'http://localhost:4329/app/' });
  assert.strictEqual(validerAdresse('https://exemple.org').ok, true);
});

test('une adresse vide, mal formée ou d\'un autre protocole est refusée avec un message', () => {
  for (const mauvaise of ['', '   ', 'http://', 'ftp://exemple.org', 'javascript://x', 'file:///c:/x']) {
    const r = validerAdresse(mauvaise);
    assert.strictEqual(r.ok, false, mauvaise);
    assert.ok(r.erreur.length > 0, mauvaise);
  }
});

test('le défaut est WNeyeN : config.json et la valeur par défaut visent http://localhost:4329/app/', () => {
  const cfg = JSON.parse(fs.readFileSync(path.join(racine, 'config.json'), 'utf8'));
  assert.strictEqual(cfg.baseUrl, 'http://localhost:4329/app/');
  const vide = require('node:child_process').spawnSync(process.execPath,
    ['-e', "console.log(require('./dist/config.js').DEFAULT_CONFIG.baseUrl)"], { cwd: racine, encoding: 'utf8', env: { ...process.env, AIS_URL_APP: '' } });
  assert.strictEqual(vide.stdout.trim(), 'http://localhost:4329/app/');
  const reglee = require('node:child_process').spawnSync(process.execPath,
    ['-e', "console.log(require('./dist/config.js').DEFAULT_CONFIG.baseUrl)"], { cwd: racine, encoding: 'utf8', env: { ...process.env, AIS_URL_APP: 'http://localhost:9/x/' } });
  assert.strictEqual(reglee.stdout.trim(), 'http://localhost:9/x/');
});

function appelle(port, methode, chemin, corps) {
  return new Promise((resolve, reject) => {
    const donnees = corps ? JSON.stringify(corps) : null;
    const req = http.request({ port, host: '127.0.0.1', method: methode, path: chemin,
      headers: donnees ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(donnees) } : {} }, (res) => {
      let texte = ''; res.on('data', (d) => (texte += d)); res.on('end', () => resolve({ status: res.statusCode, json: JSON.parse(texte) }));
    });
    req.on('error', reject); if (donnees) req.write(donnees); req.end();
  });
}

test('la route propose l\'adresse par défaut et refuse une adresse invalide avant d\'ouvrir un navigateur', async () => {
  const app = express(); app.use(express.json()); app.use('/api/enregistrement', routeEnregistrement);
  const serveur = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  try {
    const port = serveur.address().port;
    const etat = await appelle(port, 'GET', '/api/enregistrement');
    assert.strictEqual(etat.status, 200);
    assert.strictEqual(etat.json.urlParDefaut, JSON.parse(fs.readFileSync(path.join(racine, 'config.json'), 'utf8')).baseUrl);
    const refus = await appelle(port, 'POST', '/api/enregistrement', { nom: 'essai', url: 'ftp://exemple.org' });
    assert.strictEqual(refus.status, 400);
    assert.match(refus.json.error, /http/);
    const apres = await appelle(port, 'GET', '/api/enregistrement');
    assert.strictEqual(apres.json.etat, 'aucun', 'un refus ne lance aucun enregistrement');
  } finally { serveur.close(); }
});

test('le tableau de bord a le bouton « Nouvelle macro » (icône, infobulle), l\'étape adresse et « Arrêter l\'enregistrement »', () => {
  const html = fs.readFileSync(path.join(racine, 'src', 'server', 'public', 'index.html'), 'utf8');
  assert.match(html, /<button[^>]*id="btn-nouvelle"[^>]*title="[^"]+"[^>]*>\s*<i class="fa-solid[^"]*"[^>]*><\/i>Nouvelle macro/);
  assert.match(html, /function afficherAdresse\(/);
  assert.match(html, /function validerAdresseSaisie\(/);
  assert.match(html, /Arrêter l'enregistrement<\/button>/);
  assert.match(html, /url: adresseValidee/, 'l\'adresse validée est celle qui part au serveur');
});
