import { Router, Request, Response } from 'express';
import { loadConfig } from '../../config.js';
import { cacheInfo, clearCache } from '../cache.js';

const router = Router();

// GET /api/cache — paramètres et contenu du cache (sans les données)
router.get('/', (_req: Request, res: Response) => {
  res.json(cacheInfo(loadConfig()));
});

// DELETE /api/cache — vide tout le cache
router.delete('/', (_req: Request, res: Response) => {
  res.json({ cleared: clearCache() });
});

// DELETE /api/cache/:name — vide le cache d'une macro
router.delete('/:name', (req: Request, res: Response) => {
  res.json({ cleared: clearCache(String(req.params.name)) });
});

export default router;
