// Le cycle complet du registre pour un lot de propriétés décrites dans un fichier JSON (un tableau) :
// ajoute (si la ligne manque), rouge sur verifie/defauts/<id>.patch, lance, puis synchronise avec la note « lu ».
//   node verifie/defauts/inscris.js verifie/lignes/<lot>.json [id …]
// Chaque entrée : { id, genre, propriete, couvre, commande, niveau, lu } ; « lu » dit ce qui a été relu du code.
// S'arrête au premier refus, avec le message de proprietes.mjs.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const racine = path.resolve(__dirname, '..', '..');
const outil = path.join(os.homedir(), '.claude', 'proprietes', 'proprietes.mjs');
const [fichier, ...choisis] = process.argv.slice(2);
const lot = JSON.parse(fs.readFileSync(fichier, 'utf8'));
const registre = fs.readFileSync(path.join(racine, 'verifie', 'registre.tsv'), 'utf8');

function lance(args) {
  const r = spawnSync(process.execPath, [outil, ...args], { cwd: racine, encoding: 'utf8' });
  const sortie = (r.stdout + r.stderr).trim();
  console.log(sortie.split(/\r?\n/).slice(-3).join('\n'));
  if (r.status !== 0) process.exit(r.status || 1);
}

for (const ligne of lot) {
  if (choisis.length && !choisis.includes(ligne.id)) continue;
  const tmp = path.join(os.tmpdir(), `ligne-${ligne.id}.json`);
  const { lu, ...champs } = ligne;
  if (!registre.split(/\r?\n/).some((l) => l.startsWith(ligne.id + '\t'))) {
    fs.writeFileSync(tmp, JSON.stringify(champs));
    lance(['ajoute', tmp]);
  }
  lance(['rouge', ligne.id, '--defaut', path.join('verifie', 'defauts', `${ligne.id}.patch`)]);
  lance(['lance', ligne.id]);
  fs.writeFileSync(tmp, lu || '');
  lance(['synchronise', ligne.id, '--note-fichier', tmp]);
}
