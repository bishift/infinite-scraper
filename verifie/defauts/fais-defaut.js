// Fabrique le patch d'un défaut planté (pour « proprietes.mjs rouge <id> --defaut <patch> ») sans toucher durablement
// au code : applique un remplacement décrit dans un fichier JSON, prend « git diff » du fichier, puis remet le fichier
// tel qu'il était.
//   node verifie/defauts/fais-defaut.js verifie/defauts/<id>.json
// Le JSON : { "fichier": "src/...", "remplacements": [["texte cherché", "texte mis à la place"], ...], "patch": "verifie/defauts/<id>.patch" }
// Le texte cherché doit apparaître exactement une fois. Les fins de ligne CRLF du fichier sont gardées.
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const racine = path.resolve(__dirname, '..', '..');
const spec = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const fichiers = spec.fichiers || [{ fichier: spec.fichier, remplacements: spec.remplacements }];
const originaux = new Map();
// Le patch se prend contre l'état ACTUEL des fichiers (rouge plante le défaut sur l'arbre de travail, pas sur HEAD) :
// un index temporaire reçoit les fichiers tels qu'ils sont, puis « git diff » compare le fichier modifié à cet index.
const index = path.join(require('os').tmpdir(), `fais-defaut-${process.pid}.index`);
const env = { ...process.env, GIT_INDEX_FILE: index };
execFileSync('git', ['-C', racine, 'read-tree', 'HEAD'], { env });
execFileSync('git', ['-C', racine, 'add', '--', ...new Set(fichiers.map((f) => f.fichier))], { env });
try {
  for (const f of fichiers) {
    const chemin = path.join(racine, f.fichier);
    const avant = originaux.get(chemin) ?? fs.readFileSync(chemin, 'utf8');
    if (!originaux.has(chemin)) originaux.set(chemin, avant);
    const crlf = avant.includes('\r\n');
    let texte = fs.readFileSync(chemin, 'utf8');
    for (const [cherche, remplace] of f.remplacements) {
      const c = crlf ? cherche.replace(/\r?\n/g, '\r\n') : cherche;
      const r = crlf ? remplace.replace(/\r?\n/g, '\r\n') : remplace;
      const n = texte.split(c).length - 1;
      if (n !== 1) throw new Error(`${f.fichier} : « ${cherche.slice(0, 60)} » trouvé ${n} fois au lieu d'une`);
      texte = texte.replace(c, () => r);
    }
    fs.writeFileSync(chemin, texte);
  }
  const diff = execFileSync('git', ['-C', racine, 'diff', '--', ...new Set(fichiers.map((f) => f.fichier))], { encoding: 'utf8', env });
  if (!diff.trim()) throw new Error('le défaut ne change rien');
  fs.writeFileSync(path.join(racine, spec.patch), diff);
  console.log(`patch écrit : ${spec.patch}`);
} finally {
  for (const [chemin, texte] of originaux) fs.writeFileSync(chemin, texte);
  fs.rmSync(index, { force: true });
}
