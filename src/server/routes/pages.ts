import { Router, Request, Response } from 'express';
import path from 'path';
import fs from 'fs';
import { readJson } from '../../config.js';
import { PageMap } from '../../types/index.js';

const router = Router();

const PAGES_DIR = path.resolve(process.cwd(), 'data', 'pages');

// GET /api/pages — list all mapped pages
router.get('/', (_req: Request, res: Response) => {
  if (!fs.existsSync(PAGES_DIR)) {
    res.json({ pages: [] });
    return;
  }
  const pages = fs
    .readdirSync(PAGES_DIR)
    .filter((f) => f.endsWith('.json'))
    .map((f) => {
      const p = readJson<PageMap | null>(path.join(PAGES_DIR, f), null);
      if (!p) return null;
      return {
        slug: p.slug,
        url: p.url,
        title: p.title,
        capturedAt: p.capturedAt,
        elementCount: p.elements.length,
      };
    })
    .filter(Boolean);

  res.json({ pages });
});

// GET /api/pages/:slug — get full page map
router.get('/:slug', (req: Request, res: Response) => {
  const filePath = path.join(PAGES_DIR, `${String(req.params.slug)}.json`);
  const pageMap = readJson<PageMap | null>(filePath, null);
  if (!pageMap) {
    res.status(404).json({ error: `Page map not found: ${req.params.slug}` });
    return;
  }
  res.json({ pageMap });
});

export default router;
