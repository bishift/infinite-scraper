// Démarrage d'Infinite Scrapper, lancé par start.bat avec le Node.js trouvé.
// Vérifie la version de Node, installe les dépendances, compile et télécharge le Chromium de Playwright si besoin,
// lance le serveur, ouvre la page d'état.
// Écrit en JavaScript simple (sans syntaxe récente) pour pouvoir au moins expliquer le problème sur un Node trop ancien.
var fs = require('fs');
var path = require('path');
var http = require('http');
var spawn = require('child_process').spawn;
var spawnSync = require('child_process').spawnSync;
var outilNpm = require('./npm.js');

var RACINE = path.resolve(__dirname, '..');
var PORT = 4000;
var NODE_MINIMUM = 18;
var AIDE = path.join(RACINE, 'src', 'server', 'public', 'demarrage.html');

process.chdir(RACINE);

function ouvrir(adresse) {
  // AIS_SANS_OUVRIR : lancement automatisé (tests, service) : l'adresse est affichée, pas ouverte
  if (process.env.AIS_SANS_OUVRIR) { console.log('  Page : ' + adresse); return; }
  if (process.platform === 'win32') spawn('cmd', ['/c', 'start', '', adresse], { detached: true, stdio: 'ignore' }).unref();
  else spawn('xdg-open', [adresse], { detached: true, stdio: 'ignore' }).unref();
}

function arreter(message, ancre) {
  // Adresse file:/// : un chemin Windows suivi de #ancre ne s'ouvre pas de façon fiable avec « start »
  var adresse = 'file:///' + AIDE.replace(/\\/g, '/') + '#' + ancre;
  console.log('\n  ' + message);
  console.log('  Aide : ' + adresse + '\n');
  ouvrir(adresse);
  process.exit(1);
}

function npm(args, etape) {
  if (!outilNpm.cheminNpm()) arreter('npm est introuvable à côté de Node.js (' + path.dirname(process.execPath) + ').', 'dependances');
  console.log('  ' + etape + ' : npm ' + args.join(' '));
  // scripts/npm.js met le chemin de npm entre guillemets : C:\Program Files\nodejs\npm.cmd sans eux échoue
  var r = outilNpm.lancerNpm(args, { stdio: 'inherit' });
  return r.status === 0;
}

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

function repond(chemin, rappel) {
  var req = http.get({ host: 'localhost', port: PORT, path: chemin, timeout: 1500 }, function (res) { res.resume(); rappel(res.statusCode === 200); });
  req.on('error', function () { rappel(false); });
  req.on('timeout', function () { req.destroy(); });
}

// 1. Version de Node
var majeure = Number(process.versions.node.split('.')[0]);
if (majeure < NODE_MINIMUM) {
  arreter('Node.js ' + process.versions.node + ' est trop ancien : Infinite Scrapper demande Node.js ' + NODE_MINIMUM + ' au minimum (22 recommandé).', 'trop-ancien');
}

// 2. Dépendances : installées si un paquet de package.json manque, ou si package-lock.json a changé depuis l'installation
var pkg = JSON.parse(fs.readFileSync('package.json', 'utf8'));
var noms = Object.keys(Object.assign({}, pkg.dependencies, pkg.devDependencies));
var manquant = noms.some(function (n) { return !fs.existsSync(path.join('node_modules', n, 'package.json')); });
var verrou = path.join('node_modules', '.package-lock.json');
var perime = fs.existsSync(verrou) && fs.statSync('package-lock.json').mtimeMs > fs.statSync(verrou).mtimeMs;
if (manquant || perime) {
  if (!npm(['install'], 'Installation des dépendances')) arreter('npm install a échoué (accès au registre npm ?).', 'dependances');
}

// 3. Compilation si dist/ est absent ou plus ancien que src/
if (!fs.existsSync(path.join('dist', 'cli.js')) || plusRecent('src', '.ts') > plusRecent('dist', '.js')) {
  if (!npm(['run', 'build'], 'Compilation')) arreter('La compilation (npm run build) a échoué.', 'compilation');
}

// 4. Chromium de Playwright : npm install ne le télécharge pas. S'il manque, il est téléchargé ici ; en cas d'échec
// (réseau, proxy), le serveur démarre quand même et la page d'état explique le point bloquant et sa correction.
// Les navigateurs vivent dans <dépôt>/.navigateurs (sauf PLAYWRIGHT_BROWSERS_PATH déjà posée) : voir scripts/navigateurs.js.
// L'emplacement est posé avant tout chargement de Playwright, et hérité par le serveur lancé plus bas.
var navigateurs = require('./navigateurs.js');
var emplacement = navigateurs.poseEmplacement(RACINE);
console.log('  Navigateurs : ' + emplacement.dossier + (emplacement.origine === 'variable' ? ' (variable PLAYWRIGHT_BROWSERS_PATH)' : ''));
if (navigateurs.canalNavigateur(RACINE) === 'chromium') {
  var installation = navigateurs.installeSiManque(RACINE, function (m) { console.log('  ' + m); });
  if (installation.telecharge && !installation.present) console.log('  Le téléchargement de Chromium a échoué : la page d\'état dit comment le relancer.');
}

// 5. Serveur déjà lancé : ouvrir la page d'état ; sinon le lancer, attendre qu'il réponde, puis l'ouvrir
var ADRESSE = 'http://localhost:' + PORT + '/etat';
repond('/api/macros', function (dejaLance) {
  if (dejaLance) {
    console.log('  Infinite Scrapper tourne déjà : ' + ADRESSE);
    ouvrir(ADRESSE);
    return;
  }
  var serveur = spawn(process.execPath, ['dist/cli.js', 'serve', '--port', String(PORT)], { stdio: 'inherit' });
  serveur.on('exit', function (code) { process.exit(code || 0); });
  var essais = 0;
  (function attendre() {
    repond('/api/macros', function (ok) {
      if (ok) { ouvrir(ADRESSE); return; }
      if (++essais > 60) { console.log('  Le serveur ne répond pas sur le port ' + PORT + '.'); return; }
      setTimeout(attendre, 500);
    });
  })();
});
