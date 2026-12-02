// L'emplacement des navigateurs de Playwright, et leur téléchargement s'ils manquent. Sans dépendance (CommonJS, comme
// scripts/npm.js), pour servir à start.bat (par scripts/demarrage.js), au lanceur du serveur MCP et au code compilé.
//
// Pourquoi un dossier dans le dépôt : lancé depuis l'application Claude (paquet MSIX), Windows redirige les écritures
// dans %LOCALAPPDATA% vers AppData\Local\Packages\Claude_...\LocalCache, et le Chromium que Playwright y range échoue
// avec « configuration côte-à-côte incorrecte ». Un dossier hors de AppData\Local (<dépôt>\.navigateurs, ignoré par
// git) n'est pas redirigé. PLAYWRIGHT_BROWSERS_PATH=0 n'est pas retenu : il range les navigateurs dans node_modules,
// que chaque npm ci efface.
//
// Playwright lit PLAYWRIGHT_BROWSERS_PATH au chargement de son registre : poseEmplacement() doit donc être appelé
// avant tout require('playwright'). src/navigateurs.ts le fait pour le code compilé ; chaque point d'entrée l'importe
// en premier.
var fs = require('fs');
var path = require('path');
var spawnSync = require('child_process').spawnSync;

var RACINE = path.resolve(__dirname, '..');

function litConfig(racine) {
  try {
    var brut = fs.readFileSync(path.join(racine, 'config.json'), 'utf8').replace(/^﻿/, '');
    return JSON.parse(brut) || {};
  } catch (e) {
    return {};
  }
}

/** Le dossier des navigateurs du projet : config.json (navigateurs.dossier, relatif au dépôt), sinon <dépôt>/.navigateurs. */
function dossierNavigateurs(racine) {
  racine = racine || RACINE;
  var config = litConfig(racine);
  var choisi = config.navigateurs && typeof config.navigateurs.dossier === 'string' && config.navigateurs.dossier.trim();
  return path.resolve(racine, choisi || '.navigateurs');
}

/**
 * Pose PLAYWRIGHT_BROWSERS_PATH sur le dossier du projet si la variable est absente, et rend { dossier, origine } :
 * origine vaut « variable » quand l'utilisateur l'avait déjà posée (elle est respectée), « projet » sinon.
 */
function poseEmplacement(racine, env) {
  env = env || process.env;
  var deja = env.PLAYWRIGHT_BROWSERS_PATH;
  if (deja && String(deja).trim()) return { dossier: deja, origine: 'variable' };
  var dossier = dossierNavigateurs(racine);
  env.PLAYWRIGHT_BROWSERS_PATH = dossier;
  return { dossier: dossier, origine: 'projet' };
}

/** Le canal du navigateur : AIS_CANAL, sinon config.json (navigateurs.canal), sinon « chromium ». */
function canalNavigateur(racine, env) {
  env = env || process.env;
  if (env.AIS_CANAL && String(env.AIS_CANAL).trim()) return String(env.AIS_CANAL).trim();
  var config = litConfig(racine || RACINE);
  var canal = config.navigateurs && typeof config.navigateurs.canal === 'string' && config.navigateurs.canal.trim();
  return canal || 'chromium';
}

/**
 * Télécharge Chromium s'il manque. Toute la sortie du téléchargement part sur la sortie d'erreur (stdio 2), pour ne
 * jamais corrompre JSON-RPC quand le serveur MCP est lancé. Rend { present, telecharge, executable, code }.
 * Avec le canal « chromium », Playwright 1.58 lance aussi le mode sans fenêtre avec le Chromium complet : le
 * navigateur « headless shell » n'est donc pas téléchargé (--no-shell).
 */
function installeSiManque(racine, journal) {
  racine = racine || RACINE;
  journal = journal || function (m) { process.stderr.write(m + '\n'); };
  // Contrôle rapide d'abord : charger Playwright coûte plusieurs secondes, et le lanceur MCP doit répondre vite.
  if (chromiumPresent(racine)) return { present: true, telecharge: false, executable: null, code: 0 };
  var executable = null;
  try { executable = require(path.join(racine, 'node_modules', 'playwright')).chromium.executablePath(); } catch (e) { executable = null; }
  if (!executable) return { present: false, telecharge: false, executable: null, code: null };
  if (fs.existsSync(executable)) return { present: true, telecharge: false, executable: executable, code: 0 };
  journal('[navigateurs] Chromium absent (' + executable + ') : téléchargement dans ' + process.env.PLAYWRIGHT_BROWSERS_PATH + ' (environ 150 Mo).');
  var r = spawnSync(process.execPath, [path.join(racine, 'node_modules', 'playwright', 'cli.js'), 'install', 'chromium', '--no-shell'],
    { stdio: ['ignore', 2, 2], cwd: racine, env: process.env });
  return { present: fs.existsSync(executable), telecharge: true, executable: executable, code: r.status };
}

/**
 * Vrai si le dossier chromium-<révision> attendu par la version installée de Playwright existe dans le dossier des
 * navigateurs, sans charger Playwright (lecture de playwright-core/browsers.json). Faux en cas de doute.
 */
function chromiumPresent(racine) {
  try {
    var liste = JSON.parse(fs.readFileSync(path.join(racine || RACINE, 'node_modules', 'playwright-core', 'browsers.json'), 'utf8'));
    var chromium = liste.browsers.filter(function (b) { return b.name === 'chromium'; })[0];
    var dossier = process.env.PLAYWRIGHT_BROWSERS_PATH;
    return !!(chromium && dossier && fs.existsSync(path.join(dossier, 'chromium-' + chromium.revision, 'INSTALLATION_COMPLETE')));
  } catch (e) {
    return false;
  }
}

/** Le plus récent fichier d'extension donnée sous un dossier (0 s'il n'existe pas). */
function plusRecent(dossier, extension) {
  var max = 0;
  if (!fs.existsSync(dossier)) return 0;
  fs.readdirSync(dossier).forEach(function (nom) {
    var p = path.join(dossier, nom);
    var s = fs.statSync(p);
    if (s.isDirectory()) max = Math.max(max, plusRecent(p, extension));
    else if (nom.slice(-extension.length) === extension) max = Math.max(max, s.mtimeMs);
  });
  return max;
}

/** Vrai si dist/ manque ou si un fichier de src/ est plus récent que le plus récent fichier compilé. */
function compilationPerimee(racine) {
  racine = racine || RACINE;
  if (!fs.existsSync(path.join(racine, 'dist', 'mcp', 'agentServer.js')) || !fs.existsSync(path.join(racine, 'dist', 'cli.js'))) return true;
  var source = Math.max(plusRecent(path.join(racine, 'src'), '.ts'), plusRecent(path.join(racine, 'src'), '.js'), plusRecent(path.join(racine, 'src'), '.md'));
  return source > plusRecent(path.join(racine, 'dist'), '.js');
}

module.exports = {
  RACINE: RACINE,
  dossierNavigateurs: dossierNavigateurs,
  poseEmplacement: poseEmplacement,
  canalNavigateur: canalNavigateur,
  installeSiManque: installeSiManque,
  chromiumPresent: chromiumPresent,
  plusRecent: plusRecent,
  compilationPerimee: compilationPerimee,
};
