// Le code et la documentation ne décrivent plus l'usage initial (lot 6, E17 et E18) : aucun fichier suivi par git,
// hors de archive/, ne nomme l'application d'entreprise, ses macros, son SSO ou les projets voisins de cet usage.
// Sans node_modules ni navigateur.
//
// Exceptions écrites, chacune avec sa raison :
//  - « prestast » dans le nom du serveur MCP et du paquet npm : point ouvert, les renommer casserait la configuration
//    des clients MCP existants (décision de l'agent principal du 2 décembre 2026, rappelée dans le README) ;
//  - « DB Reader » et « dbreader » dans la charte graphique : scripts/charte.js recopie la charte d'un projet voisin
//    et la feuille produite dit d'où elle vient ;
//  - ce fichier lui-même, qui doit nommer ce qu'il cherche ;
//  - le registre verifie/ (preuves recopiées, défauts plantés qui nomment exprès ce que ce test doit voir).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const racine = path.join(__dirname, '..');
const MOTS = /\bDB ?Reader\b|\bdbreader\b|\bPrestaST\b|\bprestast\b|\bKeycloak\b|\bServiceNow\b|\bAdhérent\b|\bget-caisse|\bget-garanties|\bKerberos\b|\bSSO Windows\b|\bécrans AI\b/i;
const EXCEPTIONS = [
  { fichier: /^(package\.json|package-lock\.json|\.vscode\/mcp\.json|src\/mcp\/agentServer\.ts|README\.md)$/, mot: /prestast-infinite-scraper(-agent)?/i },
  { fichier: /^(scripts\/charte\.js|src\/server\/public\/doc\/charte\.css)$/, mot: /DB ?Reader|dbreader/i },
  { fichier: /^tests\/usage-initial\.test\.js$/, mot: /.*/ },
  // le registre des propriétés : ses preuves recopient des sorties anciennes, et ses défauts plantés nomment exprès
  // ce que ce test doit voir
  { fichier: /^verifie\//, mot: /.*/ },
];

test('usage-initial-retire : aucun fichier suivi hors de archive/ ne nomme l application d entreprise, DB Reader ou Keycloak', () => {
  const fichiers = execFileSync('git', ['-C', racine, 'ls-files'], { encoding: 'utf8' }).split(/\r?\n/).filter((f) => f && !f.startsWith('archive/') && !f.includes('/vendor/'));
  const fautes = [];
  for (const f of fichiers) {
    const p = path.join(racine, f);
    if (!fs.existsSync(p) || fs.statSync(p).size > 2_000_000) continue;
    const texte = fs.readFileSync(p, 'utf8');
    texte.split(/\r?\n/).forEach((ligne, i) => {
      const m = MOTS.exec(ligne);
      if (!m) return;
      // admis si, une fois retirés les mots que l'exception autorise dans ce fichier, la ligne ne nomme plus rien
      const admis = EXCEPTIONS.some((e) => e.fichier.test(f) && !MOTS.exec(ligne.replace(new RegExp(e.mot.source, 'gi'), '')));
      if (!admis) fautes.push(`${f}:${i + 1} « ${m[0]} »`);
    });
  }
  assert.deepStrictEqual(fautes, []);
});
