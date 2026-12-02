// Le raccourci « depuis chacune de ces places », écrit une seule fois dans le fichier d'un réseau, et son dépliage en
// réseau plat (sa réponse R3 du 22 novembre 2026, demande RD-0116 : « le raccourci peut s'écrire aussi dans le fichier
// du réseau, et un script le déplie en réseau plat avant verifie.mjs, de sorte que la sémantique reste celle d'un
// réseau de Petri »).
//
//   deplie(r) → { reseau, raccourcis, fautes }
//   node reseaux/deplie.mjs <réseau>.json        écrit le réseau plat (JSON) sur la sortie, ou ses fautes et le code 1
//
// La forme du raccourci. Une transition qui part de n'importe laquelle de plusieurs places, vers le même endroit
// (quitter un document depuis chacun de ses états, arrêter depuis n'importe quel état), s'écrit une fois :
//   {"id": "quitter", "nom": "il quitte le document", "depuis_chacune": ["pret", "lit", "pause"]}
// et ses arcs ordinaires (["quitter", "sans_doc"], une lecture…) valent pour chaque copie. Une entrée de la liste peut
// aussi être un objet, quand une copie a son nom ou son détail propre :
//   {"place": "lit", "nom": "il quitte le document pendant la lecture : la voix se tait", "detail": "…"}
// Le dépliage fait une transition par place, d'identifiant `<id>_<place>` (la forme « verbe_place » que le dessin en
// parties réunit d'office en groupe, sa réponse R2), qui prend le jeton de cette place puis fait ce que la transition
// écrite fait. Ce qui en sort est un réseau de Petri ordinaire : verifie.mjs le vérifie, et la page le dessine, sans
// rien savoir du raccourci. Chaque transition dépliée garde `raccourci` (l'identifiant écrit dans le fichier) et
// `depuis` (sa place).
//
// Rien ne se tait (cinquième règle d'or) : un raccourci mal écrit n'est jamais déplié à moitié en silence. Une liste
// vide, une place inconnue, une place écrite deux fois, une place que la transition prend déjà par un arc, ou un
// identifiant déplié qui existe déjà sont des fautes de forme, que verifie.mjs dit et que la page écrit en rouge.
// Un réseau sans raccourci ressort tel quel (le même objet), si bien que rien ne change pour les réseaux existants.
// Module pur, sans dépendance, chargé tel quel par la page (index.html) comme par node : les modules de node ne sont
// importés que lorsqu'il est lancé en ligne de commande.
// Composant partagé (Claude/partage/reseaux) : une copie figée dans chaque projet.

export const CLE = 'depuis_chacune';

export function deplie(r) {
  const transitions = (r && r.transitions) || [];
  if (![...transitions, ...((r && r.places) || [])].some(x => x && CLE in x)) return { reseau: r, raccourcis: [], fautes: [] };
  const fautes = [], raccourcis = [];
  const places = new Map((r.places || []).map(p => [p.id, p]));
  for (const p of r.places || []) if (CLE in p) fautes.push(`${p.id} : « ${CLE} » ne s'écrit que sur une transition, et cette place le porte`);
  const pris = new Set([...(r.places || []), ...transitions].map(x => x.id));
  const arcs = r.arcs || [];
  const sortes = new Map();                        // identifiant écrit → ses copies, dans l'ordre de la liste
  const nouvelles = [];
  for (const t of transitions) {
    if (!(CLE in t)) { nouvelles.push(t); continue; }
    const liste = t[CLE];
    if (!Array.isArray(liste) || !liste.length) { fautes.push(`${t.id} : « ${CLE} » doit être une liste d'au moins une place`); continue; }
    const vues = new Set(), copies = [];
    for (const e of liste) {
      const place = typeof e === 'string' ? e : e && typeof e === 'object' ? e.place : undefined;
      if (typeof place !== 'string' || !place) { fautes.push(`${t.id} : une entrée de « ${CLE} » n'a pas de place (${JSON.stringify(e)})`); continue; }
      if (!places.has(place)) { fautes.push(`${t.id} : « ${CLE} » nomme ${place}, qui n'est pas une place du réseau`); continue; }
      if (vues.has(place)) { fautes.push(`${t.id} : « ${CLE} » nomme ${place} deux fois`); continue; }
      vues.add(place);
      if (arcs.some(([a, b]) => a === place && b === t.id)) { fautes.push(`${t.id} : ${place} est à la fois dans « ${CLE} » et dans un arc vers la transition (son jeton serait pris deux fois)`); continue; }
      const id = `${t.id}_${place}`;
      if (pris.has(id)) { fautes.push(`${t.id} : la copie dépliée depuis ${place} s'appellerait ${id}, qui existe déjà dans le réseau`); continue; }
      pris.add(id);
      const { [CLE]: _, ...reste } = t;
      const nomPlace = places.get(place).nom || place;
      const copie = { ...reste, id, nom: (e.nom) || `${t.nom || t.id} (depuis ${nomPlace})`, raccourci: t.id, depuis: place };
      if (typeof e === 'object' && 'detail' in e) copie.detail = e.detail;
      copies.push(copie);
    }
    sortes.set(t.id, copies);
    raccourcis.push({ id: t.id, nom: t.nom || t.id, depuis: copies.map(c => c.depuis) });
    nouvelles.push(...copies);
  }
  const plats = arcs.flatMap(([a, b]) => {
    const ca = sortes.get(a), cb = sortes.get(b);
    if (ca) return ca.map(c => [c.id, b]);
    if (cb) return cb.map(c => [a, c.id]);
    return [[a, b]];
  });
  for (const [id, copies] of sortes) for (const c of copies) plats.push([c.depuis, c.id]);
  if (fautes.length) return { reseau: null, raccourcis, fautes };
  return { reseau: { ...r, transitions: nouvelles, arcs: plats }, raccourcis, fautes };
}

// ce que la vérification et la page disent d'un raccourci déplié, en une ligne
export const ditRaccourcis = R => R.map(x => `« ${x.nom} » ${x.depuis.length > 1 ? `depuis chacune de ${x.depuis.length} places` : 'depuis une seule place'}`).join(', ');

if (typeof process !== 'undefined' && process.argv && process.argv[1] &&
    (await import('node:url')).fileURLToPath(import.meta.url) === process.argv[1]) {
  const { readFileSync } = await import('node:fs');
  const f = process.argv[2];
  if (!f) { console.log('usage : node reseaux/deplie.mjs <réseau>.json   (écrit le réseau plat sur la sortie)'); process.exit(2); }
  const d = deplie(JSON.parse(readFileSync(f, 'utf8')));
  if (d.fautes.length) { console.log('✗ raccourcis :\n  ' + d.fautes.join('\n  ')); process.exit(1); }
  process.stdout.write(JSON.stringify(d.reseau, null, 1) + '\n');
}
