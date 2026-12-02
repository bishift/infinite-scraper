// Un petit serveur http pour les tests : il sert tests/pages/*.html sur un port libre de 127.0.0.1, et des routes
// écrites par le test (statut, en-têtes, corps, délai, ou une fonction qui reçoit la requête). Aucun réseau extérieur.
const http = require('http');
const fs = require('fs');
const path = require('path');

const DOSSIER = path.join(__dirname, '..', 'pages');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.svg': 'image/svg+xml' };

/** Démarre le serveur ; rend { url(chemin), route(chemin, reponse), requetes, ferme() }. */
async function serveurDePages() {
  const routes = new Map();
  const requetes = [];
  const serveur = http.createServer((req, res) => {
    const chemin = decodeURIComponent(req.url.split('?')[0]);
    requetes.push({ chemin, url: req.url, en_tetes: req.headers });
    const r = routes.get(chemin);
    const envoie = (rep) => {
      res.writeHead(rep.statut || 200, rep.entetes || { 'content-type': 'text/html; charset=utf-8' });
      res.end(rep.corps === undefined ? '' : rep.corps);
    };
    if (r) {
      const rep = typeof r === 'function' ? r(req) : r;
      if (rep && rep.delaiMs) setTimeout(() => envoie(rep), rep.delaiMs);
      else envoie(rep);
      return;
    }
    const fichier = path.join(DOSSIER, path.normalize(chemin).replace(/^([/\\])+/, ''));
    if (!fichier.startsWith(DOSSIER) || !fs.existsSync(fichier) || fs.statSync(fichier).isDirectory()) {
      res.writeHead(404, { 'content-type': 'text/plain' });
      res.end('introuvable');
      return;
    }
    res.writeHead(200, { 'content-type': TYPES[path.extname(fichier)] || 'application/octet-stream' });
    fs.createReadStream(fichier).pipe(res);
  });
  await new Promise((r) => serveur.listen(0, '127.0.0.1', r));
  const port = serveur.address().port;
  return {
    port,
    url: (chemin) => `http://127.0.0.1:${port}${chemin.startsWith('/') ? '' : '/'}${chemin}`,
    route: (chemin, reponse) => routes.set(chemin, reponse),
    requetes,
    ferme: () => new Promise((r) => { serveur.closeAllConnections?.(); serveur.close(() => r()); }),
  };
}

module.exports = { serveurDePages };
