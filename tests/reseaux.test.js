// Chaque réseau de Petri de reseaux/ passe le vérificateur (copie figée du composant partagé) sans défaut.
// Sans node_modules : le vérificateur n'a aucune dépendance.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const dossier = path.join(__dirname, '..', 'reseaux');
const reseaux = fs.readdirSync(dossier).filter((f) => f.endsWith('.json'));

test('le dossier reseaux/ contient au moins les réseaux de la session et de la file', () => {
  for (const r of ['session.json', 'file.json']) assert.ok(reseaux.includes(r), `${r} absent`);
});

for (const r of reseaux) {
  test(`réseau ${r} : aucun défaut de forme ni de comportement`, () => {
    const s = spawnSync(process.execPath, [path.join(dossier, 'verifie.mjs'), path.join(dossier, r)], { encoding: 'utf8' });
    assert.strictEqual(s.status, 0, s.stdout + s.stderr);
  });
}
