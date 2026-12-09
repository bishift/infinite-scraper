import '../navigateurs.js'; // en premier : point d'entrée possible (node dist/server/app.js), avant Playwright
import express from 'express';
import cors from 'cors';
import path from 'path';
import swaggerUi from 'swagger-ui-express';
import macrosRouter from './routes/macros.js';
import pagesRouter from './routes/pages.js';
import cacheRouter from './routes/cache.js';
import enregistrementRouter from './routes/enregistrement.js';
import scenariosRouter from './routes/scenarios.js';
import { buildOpenApiSpec } from './openapi.js';
import { pageEtat, verifierInstallation } from './etat.js';
import { pageDoc, pagePlan, pageTableau } from '../doc/pages.js';

export function startServer(port: number = 4000): void {
  const app = express();

  // ── CORS middleware: allow all origins ──
  app.use(cors({ exposedHeaders: ['X-Cache'] }));

  app.use(express.json());

  // Public dir: always resolve from project root (src/server/public → dist-agnostic)
  const publicDir = path.resolve(process.cwd(), 'src', 'server', 'public');
  // Tableau de bord : index.html reçoit la barre du haut commune aux pages (d'où index: false ci-dessous)
  const tableau = (_req: express.Request, res: express.Response) => { res.type('html').send(pageTableau()); };
  app.get(['/', '/index.html'], tableau);
  // redirect: false : /doc est une page (documentation), pas le dossier public/doc (charte.css)
  app.use(express.static(publicDir, { redirect: false, index: false }));

  // ── État de l'installation et documentation en ligne ──
  app.get('/api/etat', async (_req, res) => { res.json(await verifierInstallation()); });
  app.get('/etat', async (_req, res) => { res.type('html').send(pageEtat(await verifierInstallation())); });
  app.get(['/doc', '/doc/'], (_req, res) => { res.type('html').send(pagePlan()); });
  app.get('/doc/:slug', (req, res) => {
    const html = pageDoc(req.params.slug);
    if (html) res.type('html').send(html);
    else res.status(404).type('html').send(pagePlan());
  });

  // ── OpenAPI spec (built dynamically from macro files) ──
  const baseUrl = `http://localhost:${port}`;
  app.get('/api/openapi.json', (_req, res) => {
    res.json(buildOpenApiSpec(baseUrl));
  });

  // ── Swagger UI ──
  app.use('/api/docs', swaggerUi.serve, (req: express.Request, res: express.Response, next: express.NextFunction) => {
    const spec = buildOpenApiSpec(`${req.protocol}://${req.get('host') ?? `localhost:${port}`}`);
    swaggerUi.setup(spec, {
      customSiteTitle: 'Scraper API Docs',
      swaggerOptions: { defaultModelsExpandDepth: -1 },
    })(req, res, next);
  });

  // API routes
  app.use('/api/macros', macrosRouter);
  app.use('/api/pages', pagesRouter);
  app.use('/api/cache', cacheRouter);
  app.use('/api/enregistrement', enregistrementRouter);
  app.use('/api/scenarios', scenariosRouter);   // (RD-0597) the scenarios of a page, for Eagle Eye

  // Toute autre adresse : tableau de bord
  app.get('/{*path}', tableau);

  // Express 5 passe l'erreur d'écoute (port occupé…) à ce rappel : sans ce contrôle, le serveur s'annoncerait puis s'arrêterait
  app.listen(port, (err?: Error) => {
    if (err) {
      const occupe = (err as NodeJS.ErrnoException).code === 'EADDRINUSE';
      console.error(occupe
        ? `\n[server] Port ${port} déjà utilisé : Infinite Scrapper tourne sans doute déjà (http://localhost:${port}/etat).\n`
        : `\n[server] Démarrage impossible : ${err.message}\n`);
      process.exit(1);
    }
    console.log(`\n[server] ✅ Dashboard running at http://localhost:${port}`);
    console.log(`[server] État de l'installation : http://localhost:${port}/etat`);
    console.log(`[server] Documentation :          http://localhost:${port}/doc`);
    console.log(`[server] API available at http://localhost:${port}/api`);
    console.log(`[server] Swagger UI at   http://localhost:${port}/api/docs`);
    console.log(`[server] OpenAPI spec at  http://localhost:${port}/api/openapi.json`);
    console.log('[server] Press Ctrl+C to stop.\n');
  });
}

// Fichier lancé directement (node dist/server/app.js) : démarre le serveur, comme la commande serve
if (require.main === module) startServer();
