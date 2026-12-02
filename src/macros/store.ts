import path from 'path';
import fs from 'fs';
import { MacroDefinition, MacroStatus, MacroSummary } from '../types/index.js';
import { readJson, writeJson } from '../config.js';

const MACROS_DIR = path.resolve(process.cwd(), 'data', 'macros');
const MACROS_MD = path.resolve(process.cwd(), 'macros.md');

// ─── Macro storage ─────────────────────────────────────────────────────────────

export function getMacroPath(name: string): string {
  return path.join(MACROS_DIR, `${name}.json`);
}

export function macroExists(name: string): boolean {
  return fs.existsSync(getMacroPath(name));
}

export function loadMacro(name: string): MacroDefinition | null {
  return readJson<MacroDefinition | null>(getMacroPath(name), null);
}

export function saveMacro(macro: MacroDefinition): void {
  if (!fs.existsSync(MACROS_DIR)) {
    fs.mkdirSync(MACROS_DIR, { recursive: true });
  }
  writeJson(getMacroPath(macro.name), macro);
  syncMacrosMarkdown();
}

export function deleteMacro(name: string): boolean {
  const p = getMacroPath(name);
  if (!fs.existsSync(p)) return false;
  fs.unlinkSync(p);
  syncMacrosMarkdown();
  return true;
}

export function listMacros(): MacroSummary[] {
  if (!fs.existsSync(MACROS_DIR)) return [];
  return fs
    .readdirSync(MACROS_DIR)
    .filter((f) => f.endsWith('.json'))
    .map((f) => {
      const macro = readJson<MacroDefinition | null>(path.join(MACROS_DIR, f), null);
      if (!macro) return null;
      return toSummary(macro);
    })
    .filter((m): m is MacroSummary => m !== null)
    .sort((a, b) => a.name.localeCompare(b.name));
}

export function getMacroStatus(name: string): MacroStatus {
  const macro = loadMacro(name);
  if (!macro) return 'unimplemented';
  return macro.steps.length > 0 ? 'implemented' : 'unimplemented';
}

function toSummary(macro: MacroDefinition): MacroSummary {
  return {
    name: macro.name,
    description: macro.description,
    status: macro.steps.length > 0 ? 'implemented' : 'unimplemented',
    parameterCount: macro.parameters.length,
    stepCount: macro.steps.length,
    updatedAt: macro.updatedAt,
  };
}

// ─── macros.md sync ────────────────────────────────────────────────────────────

export function syncMacrosMarkdown(): void {
  const macros = listMacros();

  const lines: string[] = [
    '# Macros',
    '',
    '> Auto-generated from data/macros/*.json — do not edit; change the macro "description" instead.',
    '> To implement an unimplemented macro, run: `scraper record <name>`',
    '',
    '| Name | Description | Status | Parameters | Steps | Updated |',
    '|------|-------------|--------|------------|-------|---------|',
  ];

  for (const m of macros) {
    const status = m.status === 'implemented' ? '✅ implemented' : '⬜ unimplemented';
    const updated = m.updatedAt ? m.updatedAt.split('T')[0] : '-';
    lines.push(
      `| \`${m.name}\` | ${m.description} | ${status} | ${m.parameterCount} | ${m.stepCount} | ${updated} |`,
    );
  }

  if (macros.length === 0) {
    lines.push('| — | No macros defined yet. | — | — | — | — |');
  }

  lines.push('');
  lines.push('## Usage');
  lines.push('');
  lines.push('```bash');
  lines.push('# Record a new macro');
  lines.push('scraper record <name>');
  lines.push('');
  lines.push('# Run a macro');
  lines.push('scraper run <name> --param key=value --param key2=value2');
  lines.push('');
  lines.push('# Batch run from CSV');
  lines.push('scraper run <name> --batch input.csv');
  lines.push('```');
  lines.push('');

  fs.writeFileSync(MACROS_MD, lines.join('\n'), 'utf8');
}

// ─── Description-only registration (before recording) ─────────────────────────

export function registerMacro(name: string, description: string): MacroDefinition {
  const existing = loadMacro(name);
  if (existing) {
    existing.description = description;
    existing.updatedAt = new Date().toISOString();
    saveMacro(existing);
    return existing;
  }

  const macro: MacroDefinition = {
    name,
    description,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    parameters: [],
    steps: [],
  };
  saveMacro(macro);
  return macro;
}
