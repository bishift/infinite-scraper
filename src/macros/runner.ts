import path from 'path';
import fs from 'fs';
import { AppConfig, RunResult } from '../types/index.js';
import { loadMacro } from './store.js';
import { launchBrowser } from '../browser/launcher.js';
import { playSteps, Params, extractParamNames } from '../browser/player.js';

export interface RunOptions {
  name: string;
  config: AppConfig;
  params?: Params;
  headed?: boolean;
  stepDelay?: number;
}

// ─── Single run ────────────────────────────────────────────────────────────────

export async function runMacro(opts: RunOptions): Promise<RunResult> {
  const { name, config, params = {}, headed = false, stepDelay = 300 } = opts;

  const macro = loadMacro(name);
  if (!macro) {
    throw new Error(`Macro not found: "${name}". Use 'scraper list' to see available macros.`);
  }

  if (macro.steps.length === 0) {
    throw new Error(
      `Macro "${name}" is not implemented yet. Run 'scraper record ${name}' to record its steps.`,
    );
  }

  // Validate all required params are present
  const requiredParams = extractParamNames(macro.steps);
  const missing = requiredParams.filter((p) => !(p in params));
  if (missing.length > 0) {
    throw new Error(
      `Missing parameters for macro "${name}": ${missing.map((p) => `--param ${p}=<value>`).join(' ')}`,
    );
  }

  const runConfig = { ...config, headless: !headed };
  const startedAt = new Date().toISOString();

  console.log(`\n[runner] Running macro: "${name}"`);
  console.log(`[runner] Parameters: ${JSON.stringify(params)}`);

  const session = await launchBrowser({ config: runConfig });

  let data: Record<string, string> = {};
  let error: string | undefined;
  let success = false;

  try {
    data = await playSteps({
      page: session.page,
      steps: macro.steps,
      params,
      stepDelay,
    });
    success = true;
    console.log(`[runner] ✅ Macro "${name}" completed successfully.`);
    if (Object.keys(data).length > 0) {
      console.log('[runner] Extracted data:');
      for (const [k, v] of Object.entries(data)) {
        if (Array.isArray(v) || (typeof v === 'object' && v !== null)) {
          console.log(`  ${k}: ${JSON.stringify(v, null, 2).split('\n').join('\n  ')}`);
        } else {
          console.log(`  ${k}: ${v}`);
        }
      }
    }
  } catch (err) {
    error = err instanceof Error ? err.message : String(err);
    console.error(`[runner] ❌ Macro "${name}" failed: ${error}`);
  } finally {
    await session.close();
  }

  return {
    macro: name,
    params,
    startedAt,
    completedAt: new Date().toISOString(),
    success,
    data,
    error,
  };
}

// ─── Batch run from CSV ────────────────────────────────────────────────────────

export async function runMacroBatch(
  name: string,
  config: AppConfig,
  csvPath: string,
  opts: { headed?: boolean; stepDelay?: number } = {},
): Promise<RunResult[]> {
  const rows = parseCsv(csvPath);
  if (rows.length === 0) {
    throw new Error(`No rows found in CSV: ${csvPath}`);
  }

  console.log(`[batch] Running macro "${name}" for ${rows.length} rows from ${csvPath}`);

  const results: RunResult[] = [];
  for (let i = 0; i < rows.length; i++) {
    console.log(`\n[batch] Row ${i + 1}/${rows.length}`);
    const result = await runMacro({
      name,
      config,
      params: rows[i],
      headed: opts.headed,
      stepDelay: opts.stepDelay,
    });
    results.push(result);
  }

  // Save results file
  const outputDir = path.resolve(process.cwd(), config.outputDir ?? 'output');
  if (!fs.existsSync(outputDir)) fs.mkdirSync(outputDir, { recursive: true });

  const timestamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const outputPath = path.join(outputDir, `${name}-${timestamp}.json`);
  fs.writeFileSync(outputPath, JSON.stringify(results, null, 2), 'utf8');

  const succeeded = results.filter((r) => r.success).length;
  console.log(`\n[batch] ✅ ${succeeded}/${results.length} succeeded. Results saved: ${outputPath}`);

  return results;
}

// ─── Simple CSV parser (no external dependency) ───────────────────────────────

function parseCsv(csvPath: string): Record<string, string>[] {
  const content = fs.readFileSync(csvPath, 'utf8');
  const lines = content.split(/\r?\n/).filter((l) => l.trim());
  if (lines.length < 2) return [];

  const headers = lines[0].split(',').map((h) => h.trim().replace(/^"|"$/g, ''));

  return lines.slice(1).map((line) => {
    const values = line.split(',').map((v) => v.trim().replace(/^"|"$/g, ''));
    const row: Record<string, string> = {};
    headers.forEach((h, i) => {
      row[h] = values[i] ?? '';
    });
    return row;
  });
}
