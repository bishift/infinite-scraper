// ─── Cache des résultats de macros ────────────────────────────────────────────
//
// Évite de rejouer un navigateur pour une requête identique récente (même macro, mêmes
// paramètres). Seuls les résultats réussis sont mémorisés, en mémoire, pendant `ttlSeconds`.
// Par défaut, seules les macros de lecture (`get-*`) sont mises en cache : une macro qui agit
// (téléchargements, saisies…) doit toujours s'exécuter.
//
// Configuration (config.json, toutes les clés sont facultatives) :
//   "cache": { "enabled": true, "ttlSeconds": 900, "include": ["get-*"] }
// Désactivation ponctuelle : paramètre d'URL `?cache=false` (aussi 0 / off / no) ou `?nocache`
//   → la macro est réellement exécutée et le cache est rafraîchi avec ce nouveau résultat.
// Deux appels identiques simultanés ne lancent qu'une exécution (le second attend le premier).

import { AppConfig, CacheConfig, RunResult } from '../types/index.js';

export const DEFAULT_CACHE: Required<CacheConfig> = {
  enabled: true,
  ttlSeconds: 900,
  include: ['get-*'],
};

interface Entry {
  result: RunResult;
  storedAt: number;
  expiresAt: number;
}

const entries = new Map<string, Entry>();
const inFlight = new Map<string, Promise<RunResult>>();

export function cacheSettings(config: AppConfig): Required<CacheConfig> {
  return { ...DEFAULT_CACHE, ...(config.cache ?? {}) };
}

/** La macro est-elle concernée par le cache ? (motifs `include`, `*` final = préfixe) */
export function isCacheable(name: string, settings: Required<CacheConfig>): boolean {
  if (!settings.enabled) return false;
  return settings.include.some((p) => (p.endsWith('*') ? name.startsWith(p.slice(0, -1)) : name === p));
}

/** `?cache=false|0|off|no` ou `?nocache` : ignorer le cache pour cette requête. */
export function bypassRequested(query: Record<string, unknown>): boolean {
  if ('nocache' in query) return true;
  const v = query.cache;
  return typeof v === 'string' && ['false', '0', 'off', 'no'].includes(v.trim().toLowerCase());
}

function keyOf(name: string, params: Record<string, string>): string {
  const sorted = Object.keys(params).sort().map((k) => [k, String(params[k] ?? '').trim()]);
  return `${name}|${JSON.stringify(sorted)}`;
}

export type CacheStatus = 'HIT' | 'MISS' | 'BYPASS' | 'OFF';

/**
 * Exécute `run` en passant par le cache. Renvoie le résultat et le statut du cache
 * (HIT : servi depuis le cache ; MISS : exécuté puis mémorisé ; BYPASS : exécution forcée ;
 * OFF : macro non concernée ou cache désactivé).
 */
export async function withCache(
  name: string,
  params: Record<string, string>,
  config: AppConfig,
  bypass: boolean,
  run: () => Promise<RunResult>,
): Promise<{ result: RunResult; status: CacheStatus }> {
  const settings = cacheSettings(config);
  if (!isCacheable(name, settings)) return { result: await run(), status: 'OFF' };

  const key = keyOf(name, params);
  const now = Date.now();
  const hit = entries.get(key);
  if (!bypass && hit && hit.expiresAt > now) {
    return {
      result: {
        ...hit.result,
        cache: {
          hit: true,
          storedAt: new Date(hit.storedAt).toISOString(),
          expiresAt: new Date(hit.expiresAt).toISOString(),
          ageSeconds: Math.round((now - hit.storedAt) / 1000),
        },
      },
      status: 'HIT',
    };
  }
  if (hit && hit.expiresAt <= now) entries.delete(key);

  // Une seule exécution pour des appels identiques simultanés
  let pending = inFlight.get(key);
  if (!pending) {
    pending = run().finally(() => inFlight.delete(key));
    inFlight.set(key, pending);
  }
  const result = await pending;
  if (result.success) {
    const storedAt = Date.now();
    entries.set(key, { result, storedAt, expiresAt: storedAt + settings.ttlSeconds * 1000 });
  }
  return { result: { ...result, cache: { hit: false } }, status: bypass ? 'BYPASS' : 'MISS' };
}

/** Contenu du cache (sans les données), entrées expirées purgées. */
export function cacheInfo(config: AppConfig) {
  const now = Date.now();
  for (const [k, e] of entries) if (e.expiresAt <= now) entries.delete(k);
  return {
    settings: cacheSettings(config),
    size: entries.size,
    entries: [...entries.values()].map((e) => ({
      macro: e.result.macro,
      params: e.result.params,
      storedAt: new Date(e.storedAt).toISOString(),
      expiresAt: new Date(e.expiresAt).toISOString(),
    })),
  };
}

/** Vide le cache, entièrement ou pour une macro. Renvoie le nombre d'entrées supprimées. */
export function clearCache(name?: string): number {
  let n = 0;
  for (const k of [...entries.keys()]) {
    if (!name || k.startsWith(`${name}|`)) { entries.delete(k); n++; }
  }
  return n;
}
