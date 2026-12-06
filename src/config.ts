import fs from 'fs';
import path from 'path';
import { AppConfig } from './types/index.js';

const CONFIG_PATH = path.resolve(process.cwd(), 'config.json');

export const DEFAULT_CONFIG: AppConfig = {
  // Application visée par défaut : WNeyeN. Réglable par config.json (baseUrl) ou la variable AIS_URL_APP, jamais écrite ailleurs.
  baseUrl: process.env.AIS_URL_APP || 'http://localhost:4329/app/',
  headless: false,
  sessionName: 'default',
  outputDir: './output',
  serverPort: 4000,
};

export function loadConfig(): AppConfig {
  if (!fs.existsSync(CONFIG_PATH)) {
    return { ...DEFAULT_CONFIG };
  }
  try {
    const raw = fs.readFileSync(CONFIG_PATH, 'utf8');
    const parsed = JSON.parse(raw) as Partial<AppConfig>;
    return { ...DEFAULT_CONFIG, ...parsed };
  } catch {
    console.warn('[config] Failed to parse config.json, using defaults.');
    return { ...DEFAULT_CONFIG };
  }
}

export function saveConfig(config: AppConfig): void {
  writeJson(CONFIG_PATH, config);
}

// ─── Atomic JSON Helpers (used across all modules) ───────────────────────────

export function readJson<T>(filePath: string, defaultValue: T): T {
  if (!fs.existsSync(filePath)) return defaultValue;
  try {
    // Strip UTF-8 BOM if present (written by PowerShell Set-Content -Encoding UTF8)
    const raw = fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, '');
    return JSON.parse(raw) as T;
  } catch {
    return defaultValue;
  }
}

export function writeJson(filePath: string, data: unknown): void {
  const dir = path.dirname(filePath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  const tmp = filePath + '.tmp';
  // Explicit utf8 encoding ensures French/accented characters are stored correctly
  // regardless of the Windows console code page (cp1252 / cp850)
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), { encoding: 'utf8' });
  fs.renameSync(tmp, filePath);
}
