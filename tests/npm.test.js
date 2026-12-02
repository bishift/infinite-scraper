// Verrou de l'appel de npm (scripts/npm.js), dont dépendent start.bat, le serveur MCP et la page d'état.
// Un faux npm est posé dans un dossier dont le nom contient une espace, comme C:\Program Files\nodejs : sans les
// guillemets, cmd.exe (ou sh) coupe le chemin et npm ne se lance pas. Ni réseau, ni dépendance, ni compilation.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { cheminNpm, ligneNpm, lancerNpm } = require('../scripts/npm.js');

function dossierAvecFauxNpm() {
  const dossier = fs.mkdtempSync(path.join(os.tmpdir(), 'npm essai '));
  if (process.platform === 'win32') {
    fs.writeFileSync(path.join(dossier, 'npm.cmd'), '@echo off\r\necho npm-factice %*\r\n');
  } else {
    fs.writeFileSync(path.join(dossier, 'npm'), '#!/bin/sh\necho "npm-factice $*"\n', { mode: 0o755 });
  }
  return dossier;
}

test('npm se lance depuis un dossier dont le chemin contient une espace', (t) => {
  const dossier = dossierAvecFauxNpm();
  t.after(() => fs.rmSync(dossier, { recursive: true, force: true }));
  assert.ok(cheminNpm(dossier).startsWith(dossier), 'le faux npm doit être trouvé dans son dossier');
  const r = lancerNpm(['--version'], { encoding: 'utf8' }, dossier);
  assert.strictEqual(r.status, 0, `npm n'a pas pu être lancé : ${(r.stderr || '').trim()}`);
  assert.match(r.stdout, /npm-factice --version/);
});

test('sans npm à côté de Node.js, cheminNpm le dit (null) au lieu d inventer un chemin', (t) => {
  const vide = fs.mkdtempSync(path.join(os.tmpdir(), 'sans npm '));
  t.after(() => fs.rmSync(vide, { recursive: true, force: true }));
  assert.strictEqual(cheminNpm(vide), null);
});

// La classe du défaut, pas seulement son cas : un appel de npm écrit ailleurs (spawn avec shell: true, ou le nom npm.cmd)
// retrouverait le chemin sans guillemets. Tout appel de npm passe donc par scripts/npm.js.
test('un seul lanceur de npm : aucun autre fichier de scripts/ ou src/ ne passe par le shell ni ne nomme npm.cmd', () => {
  const racine = path.join(__dirname, '..');
  const lanceur = path.join(racine, 'scripts', 'npm.js');
  const fautifs = [];
  function parcourir(dossier) {
    for (const e of fs.readdirSync(dossier, { withFileTypes: true })) {
      const p = path.join(dossier, e.name);
      if (e.isDirectory()) { if (e.name !== 'vendor') parcourir(p); continue; }
      if (!/\.(js|ts)$/.test(e.name) || p === lanceur) continue;
      fs.readFileSync(p, 'utf8').split(/\r?\n/).forEach((ligne, i) => {
        if (/shell\s*:\s*true|npm\.cmd['"`]/.test(ligne)) fautifs.push(`${path.relative(racine, p)}:${i + 1} ${ligne.trim()}`);
      });
    }
  }
  parcourir(path.join(racine, 'scripts'));
  parcourir(path.join(racine, 'src'));
  assert.deepStrictEqual(fautifs, [], 'npm (ou un programme) lancé par le shell hors de scripts/npm.js');
});

test('un argument qui serait coupé ou interprété par le shell est refusé', () => {
  assert.throws(() => ligneNpm('npm', ['run', 'build && del x']), /refusé/);
  assert.throws(() => ligneNpm('npm', ['']), /refusé/);
  assert.strictEqual(ligneNpm('C:\\Program Files\\nodejs\\npm.cmd', ['run', 'build']), '"C:\\Program Files\\nodejs\\npm.cmd" run build');
  assert.strictEqual(ligneNpm('npm', ['install']), 'npm install');
});
