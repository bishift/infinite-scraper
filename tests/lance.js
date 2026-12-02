// Lance des tests (node --test <fichiers>) après avoir préparé le dépôt où il se trouve :
//  - dist/ recompilé si src/ est plus récent ;
//  - dans un arbre de travail jetable sans node_modules (celui où « proprietes.mjs rouge » plante un défaut), un lien
//    (jonction) vers les node_modules d'un autre arbre du même dépôt, retiré à la fin ; et les navigateurs de cet autre
//    arbre (PLAYWRIGHT_BROWSERS_PATH), pour que les tests à navigateur s'y lancent aussi.
// La source se règle par la variable AIS_MODULES (dossier qui contient node_modules) ; sinon le premier arbre de
// « git worktree list » qui a node_modules/playwright.
//   node tests/lance.js tests/navigateurs.test.js tests/lanceur-mcp.test.js
// C'est la commande des propriétés du registre verifie/registre.tsv qui demandent des dépendances.
const fs = require('fs');
const path = require('path');
const { spawnSync, execFileSync } = require('child_process');

const racine = path.resolve(__dirname, '..');
const aModules = (d) => fs.existsSync(path.join(d, 'node_modules', 'playwright', 'package.json'));

const aNavigateurs = (d) => fs.existsSync(path.join(d, '.navigateurs'));

function autresArbres() {
  let liste = '';
  try { liste = execFileSync('git', ['-C', racine, 'worktree', 'list', '--porcelain'], { encoding: 'utf8' }); } catch { return []; }
  return liste.split(/\r?\n/).filter((l) => l.startsWith('worktree ')).map((l) => path.resolve(l.slice(9))).filter((d) => d !== racine);
}

let jonction = null;
if (!aModules(racine)) {
  const arbres = autresArbres();
  // De préférence un arbre qui a aussi ses navigateurs, pour que les tests à navigateur tournent dans l'arbre jetable.
  const source = (process.env.AIS_MODULES && aModules(process.env.AIS_MODULES) && process.env.AIS_MODULES)
    || arbres.find((d) => aModules(d) && aNavigateurs(d)) || arbres.find(aModules);
  if (!source) { console.error('[lance] node_modules absent ici et dans les autres arbres du dépôt : npm install d\'abord.'); process.exit(2); }
  jonction = path.join(racine, 'node_modules');
  fs.symlinkSync(path.join(source, 'node_modules'), jonction, 'junction');
  const navigateurs = [source, ...arbres].find(aNavigateurs);
  if (!process.env.PLAYWRIGHT_BROWSERS_PATH && !aNavigateurs(racine) && navigateurs) {
    process.env.PLAYWRIGHT_BROWSERS_PATH = path.join(navigateurs, '.navigateurs');
  }
}

let code = 1;
try {
  const navigateurs = require('../scripts/navigateurs.js');
  const compile = navigateurs.compilationPerimee(racine) ? require('../scripts/compile.js').compile(racine) : 0;
  if (compile !== 0) {
    console.error('[lance] la compilation a échoué');
    code = compile;
  } else {
    const r = spawnSync(process.execPath, ['--test', '--test-concurrency=1', ...process.argv.slice(2)], { cwd: racine, stdio: 'inherit', env: process.env });
    code = r.status === null ? 1 : r.status;
  }
} finally {
  // Une jonction se retire comme un lien : seul le lien part, jamais les fichiers de l'autre arbre.
  if (jonction) fs.unlinkSync(jonction);
}
process.exit(code);
