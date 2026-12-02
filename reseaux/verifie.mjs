// Vérifie un réseau de Petri décrit en JSON (la forme de VoiceClaude/reseaux, reprise par audio-lab, Calage, WNeyeN) :
//   node verifie.mjs <réseau>.json
// 1. la forme : tout arc relie une place et une transition, jamais deux du même genre, jamais un nœud inconnu ; une
//    place qui déclare garder son jeton en donne la raison ;
// 2. le comportement, en explorant tous les marquages atteignables depuis les jetons de départ :
//    - une transition jamais franchissable (morte),
//    - une place jamais marquée (inatteignable),
//    - un marquage où plus rien n'est franchissable (impasse),
//    - une place qui porte plus d'un jeton (un état compté deux fois),
//    - une place sans transition de sortie (on y entre, on n'en sort plus),
//    - un jeton bloqué : une place qui a une sortie mais qui, depuis un marquage atteignable, ne se vide plus jamais,
//      alors que d'autres transitions se franchissent encore. C'est le défaut de la première version de stave.json
//      (Couche réflexe, 30 octobre 2026), qu'aucune impasse ne montrait parce que les demandes des agents tournaient à
//      côté. La machine le cherche par les composantes fortement connexes du graphe des marquages : depuis une
//      composante, une place peut encore se vider si l'un de ses marquages la laisse vide ou si une composante qu'elle
//      atteint le peut. Une impasse est déjà dite plus haut, donc elle ne compte pas ici.
// Une place qui garde son jeton par conception le déclare dans le réseau, avec sa raison :
//   {"id": "…", "nom": "…", "garde_son_jeton": "pourquoi le jeton y reste"}
// Elle n'est alors dite ni bloquée ni sans sortie, mais admise, avec sa raison écrite dans la sortie. Une déclaration
// sans raison est un défaut de forme ; une déclaration démentie (le jeton en sort toujours) est un défaut de comportement.
// Sort en échec (code 1) au premier défaut de forme ; les défauts de comportement sont listés, code 1 aussi.
// Le raccourci « depuis chacune de ces places » (version 5, sa réponse R3 du 22 novembre 2026) : une transition écrite
// une fois avec `"depuis_chacune": [places]` est d'abord dépliée en une transition par place (deplie.mjs), puis le
// réseau plat est vérifié comme tout autre ; la sémantique reste celle d'un réseau de Petri. Un raccourci mal écrit est
// un défaut de forme.
// Composant partagé (Claude/partage/reseaux) : une copie figée dans chaque projet, déclarée dans son partage.json.
import { readFileSync } from 'node:fs';
import { deplie, ditRaccourcis } from './deplie.mjs';

const ecrit = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const plat = deplie(ecrit);
if (plat.fautes.length) { console.log('✗ forme (raccourcis) :\n  ' + plat.fautes.join('\n  ')); process.exit(1); }
if (plat.raccourcis.length) console.log(`✓ raccourcis dépliés : ${ditRaccourcis(plat.raccourcis)} ; ${ecrit.transitions.length} transitions écrites, ${plat.reseau.transitions.length} dans le réseau plat vérifié ci-dessous`);
const r = plat.reseau;
const kind = {};
for (const p of r.places) kind[p.id] = 'p';
for (const t of r.transitions) { if (kind[t.id]) { console.log(`✗ ${t.id} : place et transition à la fois`); process.exit(1); } kind[t.id] = 't'; }
const bad = [];
for (const [a, b] of r.arcs) {
  if (!kind[a] || !kind[b]) bad.push(`${a} → ${b} : nœud inconnu`);
  else if (kind[a] === kind[b]) bad.push(`${a} → ${b} : ${kind[a] === 'p' ? 'deux places' : 'deux transitions'}`);
}
for (const p of r.places) if ('garde_son_jeton' in p && !(typeof p.garde_son_jeton === 'string' && p.garde_son_jeton.trim()))
  bad.push(`${p.id} : garde_son_jeton sans sa raison (une phrase qui dit pourquoi le jeton y reste)`);
if (bad.length) { console.log('✗ forme :\n  ' + bad.join('\n  ')); process.exit(1); }
console.log(`✓ forme : ${r.places.length} places, ${r.transitions.length} transitions, ${r.arcs.length} arcs, chacun d'une place à une transition ou l'inverse`);

const P = r.places.map(p => p.id);
const pre = {}, post = {};
for (const t of r.transitions) { pre[t.id] = {}; post[t.id] = {}; }
for (const [a, b] of r.arcs) {
  if (kind[a] === 'p') pre[b][a] = (pre[b][a] || 0) + 1; else post[a][b] = (post[a][b] || 0) + 1;
}
const start = Object.fromEntries(P.map(p => [p, (r.places.find(x => x.id === p).jeton || 0)]));
const key = m => P.map(p => m[p]).join(',');
const enabled = m => r.transitions.filter(t => Object.entries(pre[t.id]).every(([p, n]) => m[p] >= n)).map(t => t.id);
const fire = (m, t) => { const n = { ...m }; for (const [p, k] of Object.entries(pre[t])) n[p] -= k; for (const [p, k] of Object.entries(post[t])) n[p] += k; return n; };

// le graphe des marquages : marks[i] dans l'ordre de leur découverte, en largeur (donc par le plus court chemin depuis
// le départ) ; succ[i] ses arcs [j, transition] ; parent[i] l'arc qui l'a découvert.
const index = new Map([[key(start), 0]]), marks = [start], succ = [], parent = [null];
const fired = new Set(), marked = new Set(), stuck = [], over = new Set();
const LIMIT = 20000;
let head = 0;
while (head < marks.length && marks.length < LIMIT) {
  const i = head++, m = marks[i];
  for (const p of P) { if (m[p] > 0) marked.add(p); if (m[p] > 1) over.add(p); }
  const en = enabled(m);
  if (!en.length) stuck.push(m);
  succ[i] = [];
  for (const t of en) {
    fired.add(t);
    const n = fire(m, t), k = key(n);
    let j = index.get(k);
    if (j === undefined) { j = marks.length; index.set(k, j); marks.push(n); parent.push([i, t]); }
    succ[i].push([j, t]);
  }
}
const complet = head === marks.length;

// les composantes fortement connexes (Tarjan, sans récursion, parce qu'un réseau peut avoir des milliers de marquages).
// Tarjan les numérote des puits vers la source : une composante n'atteint que des composantes de numéro plus petit.
const comp = new Array(marks.length).fill(-1);
let nc = 0;
if (complet) {
  const idx = new Array(marks.length).fill(-1), low = [], pile = [];
  let c = 0;
  for (let s = 0; s < marks.length; s++) {
    if (idx[s] !== -1) continue;
    idx[s] = low[s] = c++; pile.push(s);
    const appel = [[s, 0]];
    while (appel.length) {
      const haut = appel[appel.length - 1], v = haut[0];
      if (haut[1] < succ[v].length) {
        const w = succ[v][haut[1]++][0];
        if (idx[w] === -1) { idx[w] = low[w] = c++; pile.push(w); appel.push([w, 0]); }
        else if (comp[w] === -1) low[v] = Math.min(low[v], idx[w]);
      } else {
        appel.pop();
        if (appel.length) { const u = appel[appel.length - 1][0]; low[u] = Math.min(low[u], low[v]); }
        if (low[v] === idx[v]) { let w; do { w = pile.pop(); comp[w] = nc; } while (w !== v); nc++; }
      }
    }
  }
}
// sevide(impasseVide)[c][k] : depuis la composante c, la place P[k] peut encore se vider. Avec impasseVide, une
// impasse compte comme vidée, parce qu'elle est déjà dite ; sans, elle garde ses jetons, comme dans la réalité.
const membres = Array.from({ length: nc }, () => []);
marks.forEach((_, i) => { if (comp[i] !== -1) membres[comp[i]].push(i); });
const sevide = impasseVide => {
  const v = Array.from({ length: nc }, () => new Uint8Array(P.length));
  for (let c = 0; c < nc; c++) for (const i of membres[c]) {
    if (impasseVide && !succ[i].length) v[c].fill(1);
    P.forEach((p, k) => { if (!marks[i][p]) v[c][k] = 1; });
    for (const [j] of succ[i]) if (comp[j] !== c) for (let k = 0; k < P.length; k++) v[c][k] |= v[comp[j]][k];
  }
  return v;
};
// le premier marquage découvert d'où le jeton de P[k] ne sort plus, ou -1
const piege = (v, k) => marks.findIndex((m, i) => m[P[k]] > 0 && !v[comp[i]][k]);

const label = id => (r.places.find(x => x.id === id) || r.transitions.find(x => x.id === id)).nom;
const say = m => P.filter(p => m[p]).map(p => label(p) + (m[p] > 1 ? ' ×' + m[p] : '')).join(' + ');
const chemin = i => { const ts = []; for (; parent[i]; i = parent[i][0]) ts.unshift(label(parent[i][1])); return ts.length ? 'atteint par : ' + ts.join(' → ') : 'dès le départ'; };
const encore = i => {
  const vus = new Set([i]), file = [i], ts = new Set();
  while (file.length) for (const [j, t] of succ[file.pop()]) { ts.add(t); if (!vus.has(j)) { vus.add(j); file.push(j); } }
  return [...ts].map(label);
};
const garde = Object.fromEntries(r.places.filter(p => p.garde_son_jeton).map(p => [p.id, p.garde_son_jeton.trim()]));
const noExit = P.filter(p => !garde[p] && !r.arcs.some(([a]) => a === p));
const bloques = new Map(), dementis = [];
if (complet) {
  const vivant = sevide(true), strict = sevide(false);
  P.forEach((p, k) => {
    if (garde[p]) { if (marked.has(p) && piege(strict, k) === -1) dementis.push(p); return; }
    if (noExit.includes(p)) return;
    const i = piege(vivant, k);
    if (i !== -1) bloques.set(i, [...(bloques.get(i) || []), p]);
  });
}

const faults = [];
const dead = r.transitions.map(t => t.id).filter(t => !fired.has(t));
if (dead.length) faults.push('transitions jamais franchissables : ' + dead.map(label).join(', '));
const never = P.filter(p => !marked.has(p));
if (never.length) faults.push('places jamais marquées : ' + never.map(label).join(', '));
if (stuck.length) faults.push('impasses (plus rien ne se passe) : ' + stuck.map(say).join(' | '));
if (over.size) faults.push('places à plus d\'un jeton : ' + [...over].map(label).join(', '));
if (noExit.length) faults.push('places sans sortie : ' + noExit.map(label).join(', '));
if (bloques.size) faults.push('jetons bloqués (la place a une sortie, mais ne se vide plus, alors que d\'autres transitions se franchissent encore) :' +
  [...bloques].map(([i, ps]) => { const ts = encore(i); return `\n    · ${ps.map(label).join(', ')}\n      depuis : ${say(marks[i])}\n      ${chemin(i)}\n      ce qui se franchit encore : ${ts.slice(0, 8).join(', ')}${ts.length > 8 ? `, … (${ts.length} en tout)` : ''}`; }).join(''));
if (dementis.length) faults.push('places déclarées garder leur jeton, qui en sortent pourtant toujours (retirer « garde_son_jeton ») : ' + dementis.map(label).join(', '));
if (!complet) faults.push(`exploration arrêtée à ${LIMIT} marquages : le réseau n'est peut-être pas borné, et les jetons bloqués ne sont pas cherchés`);

console.log(`  ${marks.length} marquages atteignables depuis : ${say(start)}`);
for (const m of marks) console.log('    · ' + say(m));
for (const p of P) if (garde[p] && !dementis.includes(p)) console.log(`  · admis par le réseau : ${label(p)} garde son jeton — ${garde[p]}`);
if (faults.length) { console.log('✗ comportement :\n  ' + faults.join('\n  ')); process.exit(1); }
console.log('✓ comportement : toute transition est franchissable, toute place atteinte, aucune impasse, aucun jeton bloqué, jamais deux jetons sur une place');
