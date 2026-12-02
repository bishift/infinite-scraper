import { Router, Request, Response } from 'express';
import { listMacros, loadMacro } from '../../macros/store.js';
import { runMacro } from '../../macros/runner.js';
import { loadConfig } from '../../config.js';
import { withCache, bypassRequested } from '../cache.js';

const router = Router();

// GET /api/macros — list all macros
router.get('/', (_req: Request, res: Response) => {
  const macros = listMacros();
  res.json({ macros });
});

// GET /api/macros/:name — get macro details
router.get('/:name', (req: Request, res: Response) => {
  const name = String(req.params.name);
  const macro = loadMacro(name);
  if (!macro) {
    res.status(404).json({ error: `Macro not found: ${name}` });
    return;
  }
  res.json({ macro });
});

// POST /api/macros/:name/run — run a macro
// Body: { params: { key: "value", ... }, headed?: boolean }
// Query: ?cache=false (ou ?nocache) pour ignorer le cache (cf. ../cache.ts) ; en-tête X-Cache
router.post('/:name/run', async (req: Request, res: Response) => {
  const config = loadConfig();
  const name = String(req.params.name);
  const params: Record<string, string> = req.body?.params ?? {};
  const headed = req.body?.headed === true;
  const bypass = bypassRequested(req.query as Record<string, unknown>);

  try {
    const { result, status } = await withCache(name, params, config, bypass, () =>
      runMacro({ name, config, params, headed }));
    res.set('X-Cache', status);
    res.status(result.success ? 200 : 500).json({ result });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

// POST /api/macros/:name/run/batch — batch run
// Body: { rows: [ { key: "value" }, ... ], headed?: boolean }
router.post('/:name/run/batch', async (req: Request, res: Response) => {
  const config = loadConfig();
  const name = String(req.params.name);
  const rows: Record<string, string>[] = req.body?.rows ?? [];
  const headed = req.body?.headed === true;
  const bypass = bypassRequested(req.query as Record<string, unknown>);

  if (!Array.isArray(rows) || rows.length === 0) {
    res.status(400).json({ error: 'Body must contain a non-empty "rows" array.' });
    return;
  }

  const results = [];
  const errors = [];

  for (let i = 0; i < rows.length; i++) {
    try {
      const { result } = await withCache(name, rows[i], config, bypass, () =>
        runMacro({ name, config, params: rows[i], headed }));
      results.push(result);
    } catch (err) {
      errors.push({ row: i, error: err instanceof Error ? err.message : String(err) });
    }
  }

  res.json({ total: rows.length, succeeded: results.filter((r) => r.success).length, results, errors });
});

export default router;
