// La compilation du projet : tsc, puis la copie dans dist/ des fichiers de src/ que tsc ne copie pas (scripts injectés
// dans les pages, textes lus au démarrage). Sert à « npm run build », au lanceur du serveur MCP et aux tests.
// tsc est lancé par Node directement (node_modules/typescript/bin/tsc), sans passer par npm ni par le shell.
var fs = require('fs');
var path = require('path');
var spawnSync = require('child_process').spawnSync;

var RACINE = path.resolve(__dirname, '..');

/** Les fichiers de src/ à copier tels quels dans dist/ : tout ce qui n'est pas du TypeScript, hors src/server/public. */
function fichiersACopier(racine) {
  var src = path.join(racine, 'src');
  var trouves = [];
  (function parcourir(dossier) {
    fs.readdirSync(dossier, { withFileTypes: true }).forEach(function (e) {
      var p = path.join(dossier, e.name);
      if (e.isDirectory()) { if (p !== path.join(src, 'server', 'public')) parcourir(p); return; }
      if (/\.(js|md)$/.test(e.name)) trouves.push(path.relative(src, p));
    });
  })(src);
  return trouves;
}

/**
 * Compile. stdio par défaut : la sortie de tsc va sur la sortie d'erreur, pour ne jamais rien écrire sur la sortie
 * standard (le lanceur MCP y réserve la place à JSON-RPC). Rend le code de sortie de tsc.
 */
function compile(racine, options) {
  racine = racine || RACINE;
  options = options || {};
  var tsc = path.join(racine, 'node_modules', 'typescript', 'bin', 'tsc');
  var r = spawnSync(process.execPath, [tsc, '-p', racine], { cwd: racine, stdio: options.stdio || ['ignore', 2, 2] });
  if (r.status !== 0) return r.status === null ? 1 : r.status;
  fichiersACopier(racine).forEach(function (rel) {
    var cible = path.join(racine, 'dist', rel);
    fs.mkdirSync(path.dirname(cible), { recursive: true });
    fs.copyFileSync(path.join(racine, 'src', rel), cible);
  });
  return 0;
}

module.exports = { compile: compile, fichiersACopier: fichiersACopier };

if (require.main === module) process.exit(compile(RACINE, { stdio: 'inherit' }));
