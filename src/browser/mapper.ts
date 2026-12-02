import type { Page } from 'playwright';
import path from 'path';
import fs from 'fs';
import { MappedElement, PageMap } from '../types/index.js';
import { readJson, writeJson } from '../config.js';

const PAGES_DIR = path.resolve(process.cwd(), 'data', 'pages');

/** Masque le nom de la personne dans un titre de page : « Adhérent : Madame NOM PRÉNOM - … » → « Adhérent : (masqué) - … ». */
export function maskPersonInTitle(title: string): string {
  return title.replace(/((?:Adhérent|Assuré|Souscripteur|Ayant droit)\s*:\s*).*?(?=\s+-\s|$)/g, '$1(masqué)'); // jusqu'au prochain « - » isolé (noms composés compris)
}

export function urlToSlug(url: string): string {
  try {
    const u = new URL(url);
    const raw = (u.hostname + u.pathname)
      .replace(/[^a-z0-9]+/gi, '-')
      .replace(/^-+|-+$/g, '')
      .toLowerCase();
    // append a short hash of the query string if present
    if (u.search) {
      const q = u.search.replace(/[^a-z0-9]+/gi, '-').replace(/^-+|-+$/g, '').toLowerCase();
      return raw + '__' + q.slice(0, 40);
    }
    return raw;
  } catch {
    return 'unknown';
  }
}

export function getPageMapPath(slug: string): string {
  return path.join(PAGES_DIR, `${slug}.json`);
}

export function loadPageMap(url: string): PageMap | null {
  const slug = urlToSlug(url);
  return readJson<PageMap | null>(getPageMapPath(slug), null);
}

export function listPageMaps(): PageMap[] {
  if (!fs.existsSync(PAGES_DIR)) return [];
  return fs
    .readdirSync(PAGES_DIR)
    .filter((f: string) => f.endsWith('.json'))
    .map((f: string) => readJson<PageMap | null>(path.join(PAGES_DIR, f), null))
    .filter((p): p is PageMap => p !== null);
}

// ─── Main mapping function ─────────────────────────────────────────────────────

export async function mapPage(page: Page, url: string): Promise<PageMap> {
  const slug = urlToSlug(url);
  const filePath = getPageMapPath(slug);

  // Check if we already have a recent map (within 5 minutes) to avoid re-mapping on every navigation
  const existing = readJson<PageMap | null>(filePath, null);
  if (existing) {
    const age = Date.now() - new Date(existing.capturedAt).getTime();
    if (age < 5 * 60 * 1000) {
      return existing; // use cached map
    }
  }

  // Le titre des écrans AI nomme la personne (« Adhérent : Madame NOM PRÉNOM ») : masqué avant enregistrement.
  // Une carte décrit un écran, pas un contrat : la carte d'un écran est la même pour tous les contrats (dernière visite).
  const title = maskPersonInTitle(await page.title().catch(() => ''));

  const elements = await page.evaluate((): MappedElement[] => {
    // ── Selector builder (same logic as recorder) ─────────────────────────────
    function buildSelector(el: Element): string {
      if (!el || el === document.body) return 'body';
      const htmlEl = el as HTMLElement;
      if (htmlEl.id) return '#' + CSS.escape(htmlEl.id);

      for (const attr of ['data-testid', 'data-id', 'data-cy', 'data-qa']) {
        const val = el.getAttribute(attr);
        if (val) return `${el.tagName.toLowerCase()}[${attr}="${CSS.escape(val)}"]`;
      }

      const inputEl = el as HTMLInputElement;
      if (inputEl.name) return `${el.tagName.toLowerCase()}[name="${CSS.escape(inputEl.name)}"]`;

      const ariaLabel = el.getAttribute('aria-label');
      if (ariaLabel) return `${el.tagName.toLowerCase()}[aria-label="${CSS.escape(ariaLabel)}"]`;

      const parts: string[] = [];
      let node: Element | null = el;
      while (node && node !== document.body) {
        const tag = node.tagName.toLowerCase();
        const siblings = node.parentNode
          ? Array.from(node.parentNode.children).filter((c) => c.tagName === node!.tagName)
          : [];
        const idx = siblings.indexOf(node);
        parts.unshift(idx > 0 ? `${tag}:nth-of-type(${idx + 1})` : tag);
        node = node.parentElement;
      }
      return parts.length ? parts.join(' > ') : el.tagName.toLowerCase();
    }

    // ── Label resolver ────────────────────────────────────────────────────────
    function getLabel(el: Element): string | null {
      const labelledBy = el.getAttribute('aria-labelledby');
      if (labelledBy) {
        const text = labelledBy
          .split(' ')
          .map((id) => document.getElementById(id)?.textContent?.trim() ?? '')
          .filter(Boolean)
          .join(' ');
        if (text) return text;
      }
      const ariaLabel = el.getAttribute('aria-label')?.trim();
      if (ariaLabel) return ariaLabel;

      const inputEl = el as HTMLInputElement;
      if (inputEl.id) {
        const label = document.querySelector<HTMLLabelElement>(`label[for="${CSS.escape(inputEl.id)}"]`);
        const text = label?.textContent?.trim();
        if (text) return text;
      }
      const wrapping = el.closest('label');
      if (wrapping) {
        const clone = wrapping.cloneNode(true) as HTMLLabelElement;
        clone.querySelectorAll('input, textarea, select').forEach((n) => n.remove());
        const text = clone.textContent?.trim();
        if (text) return text;
      }
      const title = el.getAttribute('title')?.trim();
      if (title) return title;
      const placeholder = (el as HTMLInputElement).placeholder?.trim();
      if (placeholder) return placeholder;
      return null;
    }

    // ── Interactable element selector ─────────────────────────────────────────
    const INTERACTIVE_SELECTORS = [
      'input:not([type="hidden"])',
      'textarea',
      'select',
      'button',
      'a[href]',
      '[role="button"]',
      '[role="link"]',
      '[role="menuitem"]',
      '[role="option"]',
      '[role="tab"]',
      '[role="checkbox"]',
      '[role="radio"]',
      '[role="combobox"]',
      '[role="textbox"]',
      '[contenteditable="true"]',
    ].join(', ');

    const results: MappedElement[] = [];
    const seen = new Set<string>();

    document.querySelectorAll(INTERACTIVE_SELECTORS).forEach((el) => {
      const selector = buildSelector(el);
      if (seen.has(selector)) return;
      seen.add(selector);

      const htmlEl = el as HTMLElement;
      const inputEl = el as HTMLInputElement;
      const rect = htmlEl.getBoundingClientRect();
      const visible = rect.width > 0 && rect.height > 0 && htmlEl.offsetParent !== null;

      results.push({
        selector,
        label: getLabel(el),
        tag: el.tagName.toLowerCase(),
        inputType: inputEl.type ?? null,
        name: inputEl.name || null,
        id: htmlEl.id || null,
        visible,
        interactable: true,
      });
    });

    return results;
  });

  const pageMap: PageMap = {
    url,
    slug,
    title,
    capturedAt: new Date().toISOString(),
    elements,
  };

  writeJson(filePath, pageMap);
  console.log(`[mapper] Mapped: ${url} → ${slug}.json (${elements.length} elements)`);
  return pageMap;
}
