// Lance npm, celui qui accompagne le Node.js en cours d'exécution, quel que soit le dossier où il est installé.
// Utilisé par scripts/demarrage.js (start.bat), scripts/mcp-agent-start.js et la page d'état (src/server/etat.ts).
//
// Pourquoi ce module existe : sous Windows, npm est un fichier npm.cmd, que Node.js ne lance plus sans passer par
// cmd.exe (option shell: true) depuis les versions d'avril 2024. Or, avec shell: true, Node.js colle le programme et
// ses arguments sans guillemets ; un chemin qui contient une espace, comme celui de l'installation standard
// (C:\Program Files\nodejs\npm.cmd), est alors coupé en deux, et cmd répond « 'C:\Program' n'est pas reconnu ».
// Le chemin est donc mis entre guillemets ici, en un seul endroit, et tests/npm.test.js vérifie ce cas.
//
// Écrit en JavaScript simple (sans syntaxe récente) : demarrage.js le charge avant d'avoir vérifié la version de Node.
'use strict';
var fs = require('fs');
var path = require('path');
var spawnSync = require('child_process').spawnSync;

var NOM_NPM = process.platform === 'win32' ? 'npm.cmd' : 'npm';

/** Chemin de npm dans le dossier de Node.js (par défaut celui de process.execPath), ou null s'il n'y est pas. */
function cheminNpm(dossierNode) {
  var npm = path.join(dossierNode || path.dirname(process.execPath), NOM_NPM);
  return fs.existsSync(npm) ? npm : null;
}

/**
 * Ligne de commande donnée au shell : le programme, entre guillemets s'il s'agit d'un chemin, puis les arguments.
 * Les arguments sont des mots fixes (install, run, build, --version) : un argument qui contient une espace ou un
 * caractère spécial du shell est refusé, parce qu'il serait coupé ou interprété sans qu'on le voie.
 */
function ligneNpm(npm, args) {
  args.forEach(function (a) {
    if (!a || /[\s"'&|<>^%!;`$()]/.test(a)) throw new Error('Argument de npm refusé (vide, espace ou caractère spécial du shell) : ' + JSON.stringify(a));
  });
  var programme = /[\\/]/.test(npm) ? '"' + npm + '"' : npm;
  return [programme].concat(args).join(' ');
}

/**
 * Lance npm avec ces arguments et attend sa fin. Les options sont celles de spawnSync (stdio, encoding, timeout,
 * cwd…). npm est cherché dans le dossier de Node.js, sinon dans le PATH. Renvoie le résultat de spawnSync.
 */
function lancerNpm(args, options, dossierNode) {
  var npm = cheminNpm(dossierNode) || 'npm';
  var opts = Object.assign({}, options || {}, { shell: true });
  // Une seule chaîne et aucun tableau d'arguments : Node.js 24 avertit (DEP0190) quand shell: true reçoit des arguments
  return spawnSync(ligneNpm(npm, args), opts);
}

module.exports = { cheminNpm: cheminNpm, ligneNpm: ligneNpm, lancerNpm: lancerNpm };
