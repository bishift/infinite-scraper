// RD-0581 : pause de l'enregistrement (résoudre un CAPTCHA sans que les gestes entrent dans la macro).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const http = require('http');
const express = require('express');

const { creerFiltrePause } = require('../dist/macros/pause.js');
const routeEnregistrement = require('../dist/server/routes/enregistrement.js').default;

const racine = path.join(__dirname, '..');
const evt = (type, selector = '#x') => ({ type, url: 'http://localhost/', tag: 'button', id: null, name: null, selector, value: null, label: null, timestamp: 0 });

test('les actions faites pendant une pause ne sont pas enregistrées, celles d\'avant et d\'après le sont', () => {
  const f = creerFiltrePause();
  const macro = [];
  const recoit = (e) => { if (f.accepte(e)) macro.push(e.selector); };
  recoit(evt('click', '#avant'));
  f.pause();
  recoit(evt('click', '#image-captcha-1'));
  recoit(evt('click', '#image-captcha-2'));
  recoit(evt('navigate', '#apres-captcha'));
  assert.strictEqual(f.enPause(), true);
  f.reprendre();
  recoit(evt('click', '#apres'));
  assert.deepStrictEqual(macro, ['#avant', '#apres']);
  assert.strictEqual(f.ignorees(), 3);
});

test('le même geste met en pause et reprend, et « stop » passe même en pause', () => {
  const f = creerFiltrePause();
  assert.strictEqual(f.basculer(), true);
  assert.strictEqual(f.accepte(evt('stop')), true);
  assert.strictEqual(f.basculer(), false);
  assert.strictEqual(f.enPause(), false);
});

function appelle(port, chemin) {
  return new Promise((resolve, reject) => {
    const req = http.request({ port, host: '127.0.0.1', method: 'POST', path: chemin }, (res) => {
      let t = ''; res.on('data', (d) => (t += d)); res.on('end', () => resolve({ status: res.statusCode, json: JSON.parse(t) }));
    });
    req.on('error', reject); req.end();
  });
}

test('pause et reprise sans enregistrement en cours répondent 409 (rien à suspendre)', async () => {
  const app = express(); app.use(express.json()); app.use('/api/enregistrement', routeEnregistrement);
  const serveur = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  try {
    const port = serveur.address().port;
    assert.strictEqual((await appelle(port, '/api/enregistrement/pause')).status, 409);
    assert.strictEqual((await appelle(port, '/api/enregistrement/reprise')).status, 409);
  } finally { serveur.close(); }
});

test('le tableau de bord et la barre du navigateur offrent Pause et Reprendre, avec leur infobulle', () => {
  const page = fs.readFileSync(path.join(racine, 'src/server/public/index.html'), 'utf8');
  assert.match(page, /id="rec-pause"/);
  assert.match(page, /Reprendre l\\'enregistrement/);
  assert.match(page, /Rien de ce qui est fait dans le navigateur n'est enregistré/);
  const barre = fs.readFileSync(path.join(racine, 'src/browser/injected-script.js'), 'utf8');
  assert.match(barre, /nothing is recorded/);
  assert.match(barre, /Resume recording/);
});
