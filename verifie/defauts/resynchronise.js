// Relance puis resynchronise des propriétés périmées par un changement relu, avec la note de ce qui a été relu.
//   node verifie/defauts/resynchronise.js verifie/lignes/<fichier>.json
// Le JSON : { "<id>": "ce qui a été relu du changement", ... }. S'arrête au premier échec.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const racine = path.resolve(__dirname, '..', '..');
const outil = path.join(os.homedir(), '.claude', 'proprietes', 'proprietes.mjs');
const notes = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
for (const [id, note] of Object.entries(notes)) {
  for (const args of [['lance', id], ['synchronise', id, '--note-fichier', path.join(os.tmpdir(), `note-${id}.txt`)]]) {
    if (args[0] === 'synchronise') fs.writeFileSync(args[3], note);
    const r = spawnSync(process.execPath, [outil, ...args], { cwd: racine, encoding: 'utf8' });
    console.log((r.stdout + r.stderr).trim().split(/\r?\n/).slice(-3).join('\n'));
    if (r.status !== 0) process.exit(r.status || 1);
  }
}
