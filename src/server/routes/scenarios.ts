// The scenarios of a page (RD-0597), read and driven by Eagle Eye. The states are those of reseaux/scenario.json.
//   GET    /api/scenarios?page=<address>          the scenarios of a page: name, steps, last check and its date
//   GET    /api/scenarios/activite                the draft and the play in progress (Eagle Eye follows them)
//   POST   /api/scenarios/enregistrement          { url } open the driven browser on the page and record
//   POST   /api/scenarios/enregistrement/arret    Stop: the draft goes to review
//   POST   /api/scenarios/enregistrement/pause    and /reprise
//   DELETE /api/scenarios/enregistrement          Discard the draft in review (or forget a failure)
//   POST   /api/scenarios                         { titre, garder?, verifications? } save the draft in review
//   GET    /api/scenarios/:nom                    the steps as sentences, the checks, the results
//   POST   /api/scenarios/:nom/edition            the saved scenario comes back in review
//   POST   /api/scenarios/:nom/montre             show it in the driven browser
//   POST   /api/scenarios/:nom/verifie            check it without a window
//   POST   /api/scenarios/jeu/arret               Stop the play
//   DELETE /api/scenarios/:nom                    delete (to the bin); POST /api/scenarios/:nom/restaure undoes it
//   GET    /api/scenarios/:nom/images/:fichier    the pictures of a failure
import fs from 'fs';
import path from 'path';
import { Router, Request, Response } from 'express';
import { loadConfig } from '../../config.js';
import { listePourPage, detail, supprime, restaure, dossierImages } from '../../scenarios/stockage.js';
import * as brouillon from '../../scenarios/brouillon.js';
import * as jeu from '../../scenarios/jeu.js';
import { occupantDuCreneau } from '../../scenarios/creneau.js';

const router = Router();
type R = { ok: true } | { ok: false; code: number; erreur: string };
const rend = (res: Response, r: R, corps: () => unknown) => {
  if (r.ok) res.json(corps()); else res.status(r.code).json({ error: r.erreur });
};
const activite = () => ({ brouillon: brouillon.lisBrouillon(), jeu: jeu.lisJeu(), creneau: occupantDuCreneau() });

router.get('/', (req: Request, res: Response) => {
  const page = String(req.query.page ?? '').trim();
  if (!page) { res.status(400).json({ error: 'Give the page address: /api/scenarios?page=<address>' }); return; }
  res.json({ page, scenarios: listePourPage(page), ...activite() });
});

router.get('/activite', (_req: Request, res: Response) => { res.json(activite()); });

router.post('/enregistrement', async (req: Request, res: Response) => {
  const r = await brouillon.commence(String(req.body?.url ?? ''), loadConfig());
  if (r.ok) res.status(202).json(activite()); else res.status(r.code).json({ error: r.erreur, ...activite() });
});
router.post('/enregistrement/arret', (_req, res) => rend(res, brouillon.arrete(), activite));
router.post('/enregistrement/pause', (_req, res) => rend(res, brouillon.pause(true), activite));
router.post('/enregistrement/reprise', (_req, res) => rend(res, brouillon.pause(false), activite));
router.delete('/enregistrement', (_req, res) => rend(res, brouillon.abandonne(), activite));

router.post('/', (req: Request, res: Response) => {
  const r = brouillon.sauve(req.body ?? {});
  if (r.ok) res.status(201).json({ nom: r.nom, ...activite() }); else res.status(r.code).json({ error: r.erreur });
});

router.post('/jeu/arret', (_req, res) => rend(res, jeu.arrete(), activite));

router.get('/:nom', (req: Request, res: Response) => {
  const d = detail(String(req.params.nom));
  if (!d) { res.status(404).json({ error: `No scenario named "${req.params.nom}".` }); return; }
  res.json({ scenario: d });
});
router.post('/:nom/edition', (req, res) => rend(res, brouillon.edite(String(req.params.nom)), activite));
router.post('/:nom/montre', (req, res) => {
  const r = jeu.joue(String(req.params.nom), 'montre', loadConfig());
  if (r.ok) res.status(202).json(activite()); else res.status(r.code).json({ error: r.erreur });
});
router.post('/:nom/verifie', (req, res) => {
  const r = jeu.joue(String(req.params.nom), 'verifie', loadConfig(), { params: req.body?.params });
  if (r.ok) res.status(202).json(activite()); else res.status(r.code).json({ error: r.erreur });
});
router.delete('/:nom', (req, res) => {
  if (!supprime(String(req.params.nom))) { res.status(404).json({ error: `No scenario named "${req.params.nom}".` }); return; }
  res.json({ supprime: req.params.nom });
});
router.post('/:nom/restaure', (req, res) => {
  const r = restaure(String(req.params.nom));
  if (r.ok) res.json({ restaure: req.params.nom }); else res.status(r.code).json({ error: r.erreur });
});
router.get('/:nom/images/:fichier', (req, res) => {
  const f = String(req.params.fichier);
  if (!/^[\w.-]+\.png$/.test(f)) { res.status(400).json({ error: 'Bad picture name' }); return; }
  const p = path.join(dossierImages(String(req.params.nom)), f);
  if (!fs.existsSync(p)) { res.status(404).json({ error: 'No such picture' }); return; }
  res.type('png').sendFile(p);
});

export default router;
