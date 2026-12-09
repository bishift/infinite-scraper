import type { Page, Locator } from 'playwright';
import * as fs from 'fs';
import * as path from 'path';
import {
  ActionStep,
  FillStep,
  ClickStep,
  ClickByTextStep,
  ClickTableRowStep,
  SelectStep,
  CheckStep,
  PressStep,
  ExtractStep,
  ExtractFieldsStep,
  ExtractTableRowStep,
  ExtractTableStep,
  ExtractTableCellStep,
  EvaluateRowsStep,
  NavigateStep,
  WaitForSelectorStep,
  ScreenshotStep,
  CreateFolderStep,
  DownloadStep,
  DownloadAllStep,
  WriteTextStep,
  ForEachTableRowStep,
  TableRowMatchCriteria,
  TableRowMatchOperator,
  Cible,
} from '../types/index.js';

export type Params = Record<string, string>;

// ─── Token substitution ────────────────────────────────────────────────────────

export function substituteParams(value: string, params: Params): string {
  return value.replace(/\{\{([^}]+)\}\}/g, (_, key: string) => {
    const trimmed = key.trim();
    if (!(trimmed in params)) {
      throw new Error(`Missing parameter: "${trimmed}". Provide it with --param ${trimmed}=<value>`);
    }
    return params[trimmed];
  });
}

export function extractParamNames(steps: ActionStep[]): string[] {
  const names = new Set<string>();
  const produced = new Set<string>();
  const TOKEN_RE = /\{\{([^}]+)\}\}/g;

  // Tokens populated at runtime by a preceding extract/extractTable/extractTableRow
  // step (via resultKey) aren't user-supplied params — exclude them, recursively
  // including forEachTableRow's nested step bodies.
  function collectProduced(stepList: ActionStep[]): void {
    for (const step of stepList) {
      const anyStep = step as any;
      if (typeof anyStep.resultKey === 'string') produced.add(anyStep.resultKey);
      for (const list of [anyStep.extract, anyStep.fields]) {
        if (!Array.isArray(list)) continue;
        for (const e of list) {
          if (e && typeof e.resultKey === 'string') produced.add(e.resultKey);
        }
      }
      if (Array.isArray(anyStep.steps)) collectProduced(anyStep.steps);
    }
  }

  function scan(val: unknown): void {
    if (typeof val === 'string') {
      TOKEN_RE.lastIndex = 0;
      let m: RegExpExecArray | null;
      while ((m = TOKEN_RE.exec(val)) !== null) {
        names.add(m[1].trim());
      }
    } else if (Array.isArray(val)) {
      for (const item of val) scan(item);
    } else if (val && typeof val === 'object') {
      for (const v of Object.values(val)) scan(v);
    }
  }

  collectProduced(steps);
  for (const step of steps) {
    scan(step);
  }
  return Array.from(names).filter((n) => !produced.has(n));
}

/** Converts scalar result values to strings so they can be used as token lookup params */
function stringifyResults(results: Record<string, any>): Params {
  const out: Params = {};
  for (const [key, value] of Object.entries(results)) {
    if (value === null || value === undefined) continue;
    if (typeof value === 'object') continue; // arrays/objects aren't directly token-substitutable
    out[key] = String(value);
  }
  return out;
}

interface ResolvedRowMatch {
  column: string;
  operator: TableRowMatchOperator;
  value: string | null;
}

function resolveRowMatch(match: TableRowMatchCriteria[], params: Params): ResolvedRowMatch[] {
  return match.map((m) => {
    const operator = m.operator ?? 'equals';
    if ((operator === 'equals' || operator === 'notEquals' || operator === 'contains') && m.value === undefined) {
      throw new Error(`Table row match on column "${m.column}" uses operator "${operator}" but no "value" was provided`);
    }
    return {
      column: m.column,
      operator,
      value: m.value !== undefined ? substituteParams(m.value, params) : null,
    };
  });
}

function describeMatch(m: ResolvedRowMatch): string {
  switch (m.operator) {
    case 'empty': return `${m.column} is empty`;
    case 'notEmpty': return `${m.column} is not empty`;
    case 'notEquals': return `${m.column}!=${m.value}`;
    case 'contains': return `${m.column} contains "${m.value}"`;
    default: return `${m.column}=${m.value}`;
  }
}

// ─── Wait for page stability ───────────────────────────────────────────────────

/** Actions that typically trigger page mutations (navigation, AJAX, DOM updates) */
const PAGE_CHANGING_ACTIONS = new Set([
  'navigate', 'click', 'clickByText', 'clickTableRow', 'press', 'check', 'uncheck', 'goBack',
]);

/**
 * Wait until the page is "stable":
 * 1. Network is idle (no in-flight requests for 500ms) — with a short timeout
 * 2. DOM content is loaded
 * This catches server-rendered page transitions and AJAX refreshes.
 */
async function waitForPageStable(page: Page): Promise<void> {
  try {
    await page.waitForLoadState('networkidle', { timeout: 5000 });
  } catch {
    // networkidle timeout is non-fatal — page may have long-polling or streaming
  }
  // Additional small pause for any JS-triggered DOM reflows
  await page.waitForTimeout(150);
}

/**
 * Before interacting with elements, ensure the page is ready and
 * the target selector (if any) is available in the DOM.
 */
async function waitForTarget(page: Page, selector: string | undefined): Promise<void> {
  if (!selector) return;
  try {
    await page.waitForSelector(selector, { state: 'attached', timeout: 10000 });
  } catch {
    // If the selector doesn't appear in time, let the action itself fail
    // with a more descriptive error
  }
}

/**
 * Click an element handle, falling back to a native JS click if Playwright's
 * visibility-gated click times out. Some list UIs (with collapsed group headers
 * or virtualized rows) keep matching rows
 * in the DOM with a zero/clipped bounding box until expanded, which Playwright
 * reports as "element is not visible" even though a direct DOM click works fine.
 */
async function clickResilient(element: import('playwright').ElementHandle): Promise<void> {
  await element.scrollIntoViewIfNeeded().catch(() => { });
  try {
    await element.click({ timeout: 10000 });
  } catch {
    console.log('    (visibility-gated click timed out, falling back to native JS click)');
    await element.evaluate((el) => (el as HTMLElement).click());
  }
}

// Page locators don't pierce iframes, so fall back to the first frame containing the selector.
// Needed for iframe-heavy targets (applications with nested frames); harmless no-op on single-frame pages.
async function locateInFrames(page: Page, selector: string): Promise<Locator> {
  for (const frame of page.frames()) {
    const loc = frame.locator(selector).first();
    if ((await loc.count().catch(() => 0)) > 0) return loc;
  }
  return page.locator(selector).first();
}

type CiblableStep = FillStep | ClickStep | SelectStep | CheckStep | PressStep | ExtractStep;
const CIBLABLES = new Set(['fill', 'click', 'select', 'check', 'uncheck', 'press', 'extract']);

/** (RD-0597) The actions of a step that has a Cible; the same effects as the CSS paths of executeStep. */
async function executeAvecCible(page: Page, s: CiblableStep, tokenParams: Params, results: Record<string, any>): Promise<void> {
  const loc = await localise(page, s);
  const qui = decritCible(s.cible, s.label ?? s.selector);
  switch (s.action) {
    case 'fill': {
      const value = substituteParams(s.value, tokenParams);
      console.log(`  [play] fill ${qui} = "${s.secret ? '••••' : value}"`);
      // the same native setter as the CSS path, for framework-controlled inputs
      await loc.evaluate((el: any, val: string) => {
        el.focus();
        const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
        const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
        if (setter) setter.call(el, val); else el.value = val;
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
      }, value);
      return;
    }
    case 'click': console.log(`  [play] click ${qui}`); await loc.click({ timeout: 10000 }); return;
    case 'select': {
      const value = substituteParams(s.value, tokenParams);
      console.log(`  [play] select ${qui} = "${value}"`);
      await loc.selectOption(value);
      return;
    }
    case 'check': console.log(`  [play] check ${qui}`); await loc.check(); return;
    case 'uncheck': console.log(`  [play] uncheck ${qui}`); await loc.uncheck(); return;
    case 'press': console.log(`  [play] press "${s.key}" on ${qui}`); await loc.focus(); await page.keyboard.press(s.key); return;
    case 'extract': {
      console.log(`  [play] extract ${qui} → ${s.resultKey}`);
      results[s.resultKey] = ((await loc.textContent({ timeout: 10000 })) ?? '').trim();
      return;
    }
  }
}

// (RD-0597) A target named by role and label, as Playwright codegen names it. The locator of one frame for a Cible.
export function locatorDeCible(frame: import('playwright').Frame, c: Cible): Locator | null {
  if (!c || (!c.nom && c.par !== 'role')) return null;
  switch (c.par) {
    case 'testid': return frame.getByTestId(c.nom!);
    case 'role': return frame.getByRole(c.role as Parameters<Page['getByRole']>[0], c.nom ? { name: c.nom, exact: !c.partiel } : {});
    case 'label': return frame.getByLabel(c.nom!, { exact: true });
    case 'placeholder': return frame.getByPlaceholder(c.nom!, { exact: true });
    case 'text': return frame.getByText(c.nom!, { exact: true });
    default: return null;
  }
}

/**
 * (RD-0597) The element of a step: by its Cible first (role and label, in every frame), then by its CSS selector, the
 * fallback kept from recording. Old steps without a Cible go straight to the selector, as before. Waits until one of
 * the two answers or the timeout ends; the error names both.
 */
export async function localise(page: Page, step: { selector?: string; cible?: Cible }, timeoutMs = 10000): Promise<Locator> {
  const fin = Date.now() + timeoutMs;
  const c = step.cible && step.cible.par !== 'css' ? step.cible : null;
  for (;;) {
    if (c) {
      for (const frame of page.frames()) {
        const loc = locatorDeCible(frame, c);
        if (!loc) break;
        const n = await loc.count().catch(() => 0);
        if (n > 0) return loc.nth(c.rang !== undefined && c.rang < n ? c.rang : 0);
      }
    }
    if (step.selector) {
      for (const frame of page.frames()) {
        const loc = frame.locator(step.selector).first();
        if ((await loc.count().catch(() => 0)) > 0) return loc;
      }
    }
    if (Date.now() >= fin) break;
    await page.waitForTimeout(100);
  }
  throw new Error(`Target not found: ${c ? decritCible(c) : ''}${c && step.selector ? ', nor ' : ''}${step.selector ? `the CSS path ${step.selector}` : ''}`);
}

/** (RD-0597) How a person reads a target: the button "Add", the field "Name", the text "Welcome". */
export function decritCible(c: Cible | undefined, repli?: string | null): string {
  if (!c || c.par === 'css' || !c.nom) return repli ? `"${repli}"` : 'the element';
  const rang = c.rang !== undefined ? ` (number ${c.rang + 1})` : '';
  switch (c.par) {
    case 'role': return `${ROLES_LUS[c.role ?? ''] ?? c.role ?? 'the element'} "${c.nom}"${rang}`;
    case 'label': case 'placeholder': return `the field "${c.nom}"${rang}`;
    case 'testid': return `the element ${c.nom}${rang}`;
    default: return `"${c.nom}"${rang}`;
  }
}
const ROLES_LUS: Record<string, string> = {
  button: 'the button', link: 'the link', textbox: 'the field', searchbox: 'the search field', combobox: 'the list',
  listbox: 'the list', checkbox: 'the box', radio: 'the choice', heading: 'the heading', option: 'the option', tab: 'the tab',
  menuitem: 'the menu item', img: 'the image', cell: 'the cell', columnheader: 'the column', listitem: 'the item',
  slider: 'the slider', spinbutton: 'the number field', switch: 'the switch', row: 'the row',
};

async function locateAllInFrames(page: Page, selector: string): Promise<Locator[]> {
  for (const frame of page.frames()) {
    const loc = frame.locator(selector);
    const count = await loc.count().catch(() => 0);
    if (count > 0) return Array.from({ length: count }, (_, i) => loc.nth(i));
  }
  return [];
}

async function frameWithSelector(page: Page, selector: string) {
  for (const frame of page.frames()) {
    const count = await frame.locator(selector).count().catch(() => 0);
    if (count > 0) return frame;
  }
  return page.mainFrame();
}

/**
 * Polls (surviving full-page reloads) until the document is fully loaded, `selector`'s text equals
 * `expected`, and every `requireSelectors` entry is present. Returns false on timeout.
 */
async function waitForRowReady(
  page: Page,
  readyWhen: NonNullable<ForEachTableRowStep['readyWhen']>,
  expected: string,
  timeoutMs = 10000,
): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    for (const frame of page.frames()) {
      const ok = await frame.evaluate(
        ({ selector, expected, requireSelectors }) =>
          document.readyState === 'complete' &&
          (document.querySelector(selector)?.textContent ?? '').trim() === expected &&
          requireSelectors.every((sel) => document.querySelector(sel) !== null),
        { selector: readyWhen.selector, expected, requireSelectors: readyWhen.requireSelectors ?? [] },
      ).catch(() => false); // context destroyed mid-navigation → keep polling
      if (ok) return true;
    }
    await page.waitForTimeout(50);
  }
  return false;
}

// ─── Step execution ────────────────────────────────────────────────────────────

async function executeStep(
  page: Page,
  step: ActionStep,
  params: Params,
  results: Record<string, any>,
): Promise<void> {
  const tokenParams: Params = { ...stringifyResults(results), ...params };
  // (RD-0597) A step recorded with its target by role and label: found by it first, by its CSS path otherwise.
  // Steps without a target (every macro recorded before RD-0597) take the unchanged paths of the switch below.
  if (step.cible && step.cible.par !== 'css' && CIBLABLES.has(step.action)) {
    await executeAvecCible(page, step as CiblableStep, tokenParams, results);
    return;
  }
  switch (step.action) {
    case 'navigate': {
      const s = step as NavigateStep;
      const url = substituteParams(s.url, tokenParams);
      console.log(`  [play] navigate → ${url}`);
      if (NAVIGATION_RAPIDE.has(page)) {
        // (RD-0597) a scenario: the page's load event, then at most 5 s of network calm (a live page never goes idle)
        await page.goto(url, { waitUntil: 'load', timeout: 30000 });
        await waitForPageStable(page);
        break;
      }
      await page.goto(url, { waitUntil: 'networkidle', timeout: 30000 }).catch(() =>
        page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 }),
      );
      break;
    }

    case 'fill': {
      const s = step as FillStep;
      const value = substituteParams(s.value, tokenParams);
      console.log(`  [play] fill "${s.label ?? s.selector}" = "${value}"`);
      await waitForTarget(page, s.selector);
      // Use evaluate to set the value directly via DOM + dispatch native events.
      // This avoids Playwright's fill() which dispatches synthetic events that
      // enterprise apps mirror to sibling fields, and avoids pressSequentially
      // which can hang on inputs with aggressive event handlers.
      const fillFrame = await frameWithSelector(page, s.selector);
      await fillFrame.evaluate(({ sel, val }) => {
        const el = document.querySelector(sel) as HTMLInputElement | null;
        if (!el) throw new Error('Element not found: ' + sel);
        el.focus();
        // Native setter bypasses React/framework controlled input wrappers
        const nativeInputValueSetter = Object.getOwnPropertyDescriptor(
          window.HTMLInputElement.prototype, 'value'
        )?.set || Object.getOwnPropertyDescriptor(
          window.HTMLTextAreaElement.prototype, 'value'
        )?.set;
        if (nativeInputValueSetter) {
          nativeInputValueSetter.call(el, val);
        } else {
          el.value = val;
        }
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
      }, { sel: s.selector, val: value });
      break;
    }

    case 'click': {
      const s = step as ClickStep;
      console.log(`  [play] click "${s.label ?? s.selector}"`);
      await waitForTarget(page, s.selector);
      await (await locateInFrames(page, s.selector)).click();
      break;
    }

    case 'clickByText': {
      const s = step as ClickByTextStep;
      console.log(`  [play] clickByText "${s.text}"`);
      if (s.containerSelector) {
        await page.locator(s.containerSelector).getByText(s.text, { exact: true }).first().click();
      } else {
        // Fallback: try exact first, then partial
        const exactLocator = page.getByText(s.text, { exact: true }).first();
        const count = await exactLocator.count();
        if (count > 0) {
          await exactLocator.click();
        } else {
          await page.getByText(s.text).first().click();
        }
      }
      break;
    }

    case 'select': {
      const s = step as SelectStep;
      const value = substituteParams(s.value, tokenParams);
      console.log(`  [play] select "${s.label ?? s.selector}" = "${value}"`);
      await waitForTarget(page, s.selector);
      await (await locateInFrames(page, s.selector)).selectOption(value);
      break;
    }

    case 'check': {
      const s = step as CheckStep;
      console.log(`  [play] check "${s.label ?? s.selector}"`);
      await waitForTarget(page, s.selector);
      await (await locateInFrames(page, s.selector)).check();
      break;
    }

    case 'uncheck': {
      const s = step as CheckStep;
      console.log(`  [play] uncheck "${s.label ?? s.selector}"`);
      await waitForTarget(page, s.selector);
      await (await locateInFrames(page, s.selector)).uncheck();
      break;
    }

    case 'press': {
      const s = step as PressStep;
      console.log(`  [play] press "${s.key}" on "${s.label ?? s.selector}"`);
      await waitForTarget(page, s.selector);
      const pressFrame = await frameWithSelector(page, s.selector);
      await pressFrame.evaluate((sel) => {
        const el = document.querySelector(sel) as HTMLElement | null;
        if (el) el.focus();
      }, s.selector);
      await page.keyboard.press(s.key);
      break;
    }

    case 'waitForSelector': {
      const s = step as WaitForSelectorStep;
      console.log(`  [play] waitForSelector "${s.selector}"`);
      // Use 'attached' so we wait for DOM presence, not necessarily visibility
      await page.waitForSelector(s.selector, { state: 'attached', timeout: 15000 });
      break;
    }

    case 'waitForNavigation': {
      console.log(`  [play] waitForNavigation`);
      await page.waitForLoadState('domcontentloaded');
      break;
    }

    case 'extract': {
      const s = step as ExtractStep;
      console.log(`  [play] extract "${s.label ?? s.selector}" → ${s.resultKey}`);
      const text = await (await locateInFrames(page, s.selector)).textContent({ timeout: 10000 });
      results[s.resultKey] = text?.trim() ?? '';
      break;
    }

    case 'extractFields': {
      const s = step as ExtractFieldsStep;
      console.log(`  [play] extractFields → ${s.fields.map((f) => f.resultKey).join(', ')}`);
      const first = s.fields.find((f) => !f.optional) ?? s.fields[0];
      await waitForTarget(page, first?.selector);
      const frame = await frameWithSelector(page, first?.selector ?? 'body');
      const values = await frame.evaluate(
        (fields) => fields.map((f) => {
          const el = document.querySelector(f.selector);
          if (!el) return null;
          if (f.read === 'value') return ((el as HTMLInputElement).value ?? '').trim();
          if (f.read === 'label') {
            const lab = el.id ? document.querySelector(`label[for="${el.id}"]`) : el.closest('label');
            return (lab?.textContent ?? '').trim().replace(/\s+/g, ' ');
          }
          return (el.textContent ?? '').trim();
        }),
        s.fields.map((f) => ({ selector: f.selector, read: f.read ?? 'text' })),
      );
      const missing = s.fields.filter((f, i) => values[i] === null && !f.optional).map((f) => f.selector);
      if (missing.length > 0) throw new Error(`extractFields: element(s) not found: ${missing.join(', ')}`);
      s.fields.forEach((f, i) => { if (values[i] !== null) results[f.resultKey] = values[i]; });
      break;
    }

    case 'clickTableRow': {
      const s = step as ClickTableRowStep;
      const resolvedMatch = resolveRowMatch(s.match, tokenParams);
      const matchDesc = resolvedMatch.map(describeMatch).join(', ');
      console.log(`  [play] clickTableRow from "${s.tableSelector}" match:[${matchDesc}]${s.clickColumn ? ` col:"${s.clickColumn}"` : ' (row)'}`);

      // Wait for the table to appear in the DOM before querying it
      await waitForTarget(page, s.tableSelector);
      const clickTableRowFrame = await frameWithSelector(page, s.tableSelector);

      // Retry loop: the table element may exist before its rows are rendered
      const maxAttempts = 10;
      const retryDelay = 500;
      let element: import('playwright').ElementHandle | null = null;

      for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        const handle = await clickTableRowFrame.evaluateHandle(
          ({ tableSelector, match, clickColumn }) => {
            function cellMatches(text: string, operator: string, value: string | null): boolean {
              const t = text.trim();
              switch (operator) {
                case 'empty': return t === '';
                case 'notEmpty': return t !== '';
                case 'notEquals': return t !== (value ?? '').trim();
                case 'contains': return t.includes((value ?? '').trim());
                default: return t === (value ?? '').trim();
              }
            }
            const table = document.querySelector(tableSelector) as HTMLTableElement | null;
            if (!table) return null;
            const headerRow = table.querySelector('thead > tr') || table.querySelector('tr');
            if (!headerRow) return null;
            const headerCells = Array.from(headerRow.querySelectorAll('th, td'));
            const headerIndex = new Map<string, number>();
            headerCells.forEach((th, idx) => {
              const txt = (th.textContent ?? '').trim().replace(/\s+/g, ' ');
              if (txt) headerIndex.set(txt, idx);
            });
            const allRows = Array.from(table.querySelectorAll('tbody > tr, tr')).filter((r) => r !== headerRow);
            const matchedRow = allRows.find((row) => {
              const cells = Array.from(row.querySelectorAll('td, th'));
              return match.every(({ column, operator, value }) => {
                const colIdx = headerIndex.get(column);
                if (colIdx === undefined) return false;
                const cell = cells[colIdx];
                return cell ? cellMatches(cell.textContent ?? '', operator, value) : false;
              });
            }) as HTMLTableRowElement | undefined;
            if (!matchedRow) return null;
            if (!clickColumn) return matchedRow as unknown as Element;
            const colIdx = headerIndex.get(clickColumn);
            if (colIdx === undefined) return null;
            const cells = Array.from(matchedRow.querySelectorAll('td, th'));
            return (cells[colIdx] ?? matchedRow) as Element;
          },
          { tableSelector: s.tableSelector, match: resolvedMatch, clickColumn: s.clickColumn ?? null },
        );

        element = handle.asElement();
        if (element) break;

        if (attempt < maxAttempts) {
          console.log(`    (row not found yet, retrying ${attempt}/${maxAttempts}...)`);
          await page.waitForTimeout(retryDelay);
        }
      }

      if (!element) {
        throw new Error(`clickTableRow: no matching row found in "${s.tableSelector}" for: ${matchDesc}`);
      }
      await clickResilient(element);
      break;
    }

    case 'extractTableRow': {
      const s = step as ExtractTableRowStep;
      const resolvedMatch = resolveRowMatch(s.match, tokenParams);
      console.log(`  [play] extractTableRow from "${s.tableSelector}"`);
      console.log(`    match: ${resolvedMatch.map(describeMatch).join(', ')}`);
      console.log(`    extract: ${s.extract.map((e) => e.column).join(', ')}`);

      // Wait for the table to appear in the DOM
      await waitForTarget(page, s.tableSelector);
      const extractTableRowFrame = await frameWithSelector(page, s.tableSelector);

      const extracted = await extractTableRowFrame.evaluate(
        ({ tableSelector, match, extract }) => {
          function cellMatches(text: string, operator: string, value: string | null): boolean {
            const t = text.trim();
            switch (operator) {
              case 'empty': return t === '';
              case 'notEmpty': return t !== '';
              case 'notEquals': return t !== (value ?? '').trim();
              case 'contains': return t.includes((value ?? '').trim());
              default: return t === (value ?? '').trim();
            }
          }
          const table = document.querySelector(tableSelector) as HTMLTableElement | null;
          if (!table) return null;

          // Build header index: column header text -> column index
          const headerRow =
            table.querySelector('thead > tr') ||
            table.querySelector('tr');
          if (!headerRow) return null;
          const headerCells = Array.from(headerRow.querySelectorAll('th, td'));
          const headerIndex = new Map<string, number>();
          headerCells.forEach((th, idx) => {
            const txt = (th.textContent ?? '').trim().replace(/\s+/g, ' ');
            if (txt) headerIndex.set(txt, idx);
          });

          // Find all body rows (exclude the header row)
          const allRows = Array.from(table.querySelectorAll('tbody > tr, tr')).filter(
            (r) => r !== headerRow,
          );

          // Find the first row matching ALL criteria
          const matchedRow = allRows.find((row) => {
            const cells = Array.from(row.querySelectorAll('td, th'));
            return match.every(({ column, operator, value }) => {
              const colIdx = headerIndex.get(column);
              if (colIdx === undefined) return false;
              const cell = cells[colIdx];
              if (!cell) return false;
              return cellMatches(cell.textContent ?? '', operator, value);
            });
          });

          if (!matchedRow) return null;

          const rowCells = Array.from(matchedRow.querySelectorAll('td, th'));
          const result: Record<string, string> = {};
          for (const { column, resultKey } of extract) {
            const colIdx = headerIndex.get(column);
            if (colIdx !== undefined && rowCells[colIdx]) {
              result[resultKey] = (rowCells[colIdx].textContent ?? '').trim();
            } else {
              result[resultKey] = '';
            }
          }
          return result;
        },
        { tableSelector: s.tableSelector, match: resolvedMatch, extract: s.extract },
      );

      if (!extracted) {
        const matchDesc = resolvedMatch.map(describeMatch).join(', ');
        throw new Error(
          `extractTableRow: no row found in "${s.tableSelector}" matching: ${matchDesc}`,
        );
      }
      Object.assign(results, extracted);
      break;
    }

    case 'extractTable': {
      const s = step as ExtractTableStep;
      console.log(`  [play] extractTable from "${s.tableSelector}" → ${s.resultKey}`);

      // Wait for the table to appear in the DOM
      await waitForTarget(page, s.tableSelector);
      const extractTableFrame = await frameWithSelector(page, s.tableSelector);

      const rows = await extractTableFrame.evaluate(
        ({ tableSelector }) => {
          const table = document.querySelector(tableSelector) as HTMLTableElement | null;
          if (!table) return null;

          // Build header names from first row
          const headerRow =
            table.querySelector('thead > tr') ||
            table.querySelector('tr');
          if (!headerRow) return null;
          const headerCells = Array.from(headerRow.querySelectorAll('th, td'));
          const headers = headerCells.map((th) =>
            (th.textContent ?? '').trim().replace(/\s+/g, ' '),
          );

          // Snake-case helper
          const toKey = (text: string) =>
            (text || '')
              .toLowerCase()
              .replace(/[:\*\#\/\\\(\)\[\]\{\}'"!?@&%+=<>]/g, ' ')
              .trim()
              .replace(/\s+/g, '_')
              .replace(/[^a-z0-9_]/g, '')
              .replace(/_+/g, '_')
              .replace(/^_+|_+$/g, '') || 'field';

          // Iterate all body rows (exclude header row)
          const allRows = Array.from(table.querySelectorAll('tbody > tr, tr')).filter(
            (r) => r !== headerRow,
          );

          return allRows.map((row) => {
            const cells = Array.from(row.querySelectorAll('td, th'));
            const obj: Record<string, string> = {};
            headers.forEach((h, idx) => {
              if (h) {
                obj[toKey(h)] = (cells[idx]?.textContent ?? '').trim();
              }
            });
            return obj;
          });
        },
        { tableSelector: s.tableSelector },
      );

      if (!rows) {
        throw new Error(`extractTable: table not found "${s.tableSelector}"`);
      }
      results[s.resultKey] = rows;
      console.log(`    → ${rows.length} row(s) extracted`);
      break;
    }

    case 'extractTableCell': {
      const s = step as ExtractTableCellStep;
      console.log(`  [play] extractTableCell "${s.column}"[${s.rowIndex}] from "${s.tableSelector}" → ${s.resultKey}`);
      await waitForTarget(page, s.tableSelector);
      const cellFrame = await frameWithSelector(page, s.tableSelector);
      const value = await cellFrame.evaluate(
        ({ tableSelector, column, rowIndex }) => {
          const table = document.querySelector(tableSelector) as HTMLTableElement | null;
          if (!table) return { found: false, value: '' };
          const headerRow = table.querySelector('thead > tr') || table.querySelector('tr');
          if (!headerRow) return { found: true, value: '' };
          const headers = Array.from(headerRow.querySelectorAll('th, td'))
            .map((th) => (th.textContent ?? '').trim().replace(/\s+/g, ' '));
          const colIdx = headers.indexOf(column);
          if (colIdx < 0) return { found: true, value: '', missingColumn: true };
          const rows = Array.from(table.querySelectorAll('tbody > tr, tr'))
            .filter((r) => r !== headerRow && !r.querySelector('td.dataTables_empty'));
          const cell = rows[rowIndex]?.querySelectorAll('td, th')[colIdx];
          return { found: true, value: (cell?.textContent ?? '').trim() };
        },
        { tableSelector: s.tableSelector, column: s.column, rowIndex: s.rowIndex },
      );
      if (!value.found) throw new Error(`extractTableCell: table not found "${s.tableSelector}"`);
      if ((value as any).missingColumn) throw new Error(`extractTableCell: column "${s.column}" not found in "${s.tableSelector}"`);
      results[s.resultKey] = s.valueMap && value.value in s.valueMap ? s.valueMap[value.value] : value.value;
      break;
    }

    case 'evaluateRows': {
      const s = step as EvaluateRowsStep;
      console.log(`  [play] evaluateRows → ${s.resultsKey} (merge by ${s.mergeKey})`);
      if (s.frameSelector) await waitForTarget(page, s.frameSelector);
      const frame = s.frameSelector ? await frameWithSelector(page, s.frameSelector) : page.mainFrame();
      const rows = await frame.evaluate(`(${s.script})()`);
      if (!Array.isArray(rows)) throw new Error('evaluateRows: script must return an array');
      if (!Array.isArray(results[s.resultsKey])) results[s.resultsKey] = [];
      const out: Record<string, any>[] = results[s.resultsKey];
      for (const row of rows as Record<string, any>[]) {
        const key = row?.[s.mergeKey];
        const existing = key !== undefined ? out.find((r) => r[s.mergeKey] === key) : undefined;
        if (existing) Object.assign(existing, row);
        else out.push({ ...row });
      }
      console.log(`    → ${rows.length} row(s)`);
      break;
    }

    case 'screenshot': {
      const s = step as ScreenshotStep;
      const filePath = substituteParams(s.path, tokenParams);
      console.log(`  [play] screenshot → ${filePath}`);
      await page.screenshot({ path: filePath, fullPage: false });
      break;
    }

    case 'createFolder': {
      const s = step as CreateFolderStep;
      const folderPath = substituteParams(s.path, tokenParams);
      console.log(`  [play] createFolder → ${folderPath}`);
      fs.mkdirSync(folderPath, { recursive: true });
      break;
    }

    case 'download': {
      const s = step as DownloadStep;
      const destination = substituteParams(s.destination, tokenParams);
      console.log(`  [play] download "${s.label ?? s.selector}" → ${destination}`);
      await waitForTarget(page, s.selector);
      fs.mkdirSync(path.dirname(destination), { recursive: true });
      const [download] = await Promise.all([
        page.waitForEvent('download', { timeout: s.timeoutMs ?? 15000 }),
        page.locator(s.selector).first().click(),
      ]);
      await download.saveAs(destination);
      break;
    }

    case 'downloadAll': {
      const s = step as DownloadAllStep;
      const destFolder = substituteParams(s.destinationFolder, tokenParams);
      console.log(`  [play] downloadAll "${s.selector}" → ${destFolder}`);
      fs.mkdirSync(destFolder, { recursive: true });
      const locators = await locateAllInFrames(page, s.selector);
      console.log(`    → ${locators.length} match(es)`);
      for (const loc of locators) {
        const [download] = await Promise.all([
          page.waitForEvent('download', { timeout: s.timeoutMs ?? 15000 }),
          loc.click(),
        ]);
        await download.saveAs(path.join(destFolder, download.suggestedFilename()));
      }
      break;
    }

    case 'writeText': {
      const s = step as WriteTextStep;
      const filePath = substituteParams(s.path, tokenParams);
      const content = substituteParams(s.content, tokenParams);
      console.log(`  [play] writeText → ${filePath}`);
      fs.mkdirSync(path.dirname(filePath), { recursive: true });
      fs.writeFileSync(filePath, content, 'utf8');
      break;
    }

    case 'goBack': {
      console.log(`  [play] goBack`);
      await page.goBack({ waitUntil: 'domcontentloaded' }).catch(() => { });
      break;
    }

    case 'forEachTableRow': {
      const s = step as ForEachTableRowStep;
      const resolvedMatch = resolveRowMatch(s.match, tokenParams);
      const matchDesc = resolvedMatch.map(describeMatch).join(', ');
      console.log(`  [play] forEachTableRow from "${s.tableSelector}" match:[${matchDesc}]`);

      await waitForTarget(page, s.tableSelector);

      if (!Array.isArray(results[s.resultsKey])) {
        results[s.resultsKey] = [];
      }
      const resultsArray: Record<string, any>[] = results[s.resultsKey];
      const visited = new Set<string>();

      let pageCount = 1;
      const maxPages = s.pagination?.maxPages ?? 50;

      while (true) {
        const forEachFrame = await frameWithSelector(page, s.tableSelector);
        const handle = await forEachFrame.evaluateHandle(
          ({ tableSelector, match, dedupeColumn, clickColumn, visited, captureColumns }) => {
            function cellMatches(text: string, operator: string, value: string | null): boolean {
              const t = text.trim();
              switch (operator) {
                case 'empty': return t === '';
                case 'notEmpty': return t !== '';
                case 'notEquals': return t !== (value ?? '').trim();
                case 'contains': return t.includes((value ?? '').trim());
                default: return t === (value ?? '').trim();
              }
            }
            const table = document.querySelector(tableSelector) as HTMLTableElement | null;
            if (!table) return null;
            const headerRow = table.querySelector('thead > tr') || table.querySelector('tr');
            if (!headerRow) return null;
            const headerCells = Array.from(headerRow.querySelectorAll('th, td'));
            const headerIndex = new Map<string, number>();
            headerCells.forEach((th, idx) => {
              const txt = (th.textContent ?? '').trim().replace(/\s+/g, ' ');
              if (txt) headerIndex.set(txt, idx);
            });
            const allRows = Array.from(table.querySelectorAll('tbody > tr, tr')).filter((r) => r !== headerRow);
            const dedupeIdx = dedupeColumn ? headerIndex.get(dedupeColumn) : undefined;
            const eligibleRow = allRows.find((row) => {
              const cells = Array.from(row.querySelectorAll('td, th'));
              const isMatch = match.every(({ column, operator, value }) => {
                const colIdx = headerIndex.get(column);
                if (colIdx === undefined) return false;
                const cell = cells[colIdx];
                return cell ? cellMatches(cell.textContent ?? '', operator, value) : false;
              });
              if (!isMatch) return false;
              if (dedupeIdx === undefined) return true;
              const dedupeVal = (cells[dedupeIdx]?.textContent ?? '').trim();
              return !visited.includes(dedupeVal);
            }) as HTMLTableRowElement | undefined;
            if (!eligibleRow) return null;
            const cells = Array.from(eligibleRow.querySelectorAll('td, th'));
            const dedupeVal = dedupeIdx !== undefined ? (cells[dedupeIdx]?.textContent ?? '').trim() : '';
            eligibleRow.setAttribute('data-__scraper_dedupe__', dedupeVal);
            const captured: Record<string, string> = {};
            for (const { column, resultKey } of captureColumns) {
              const idx = headerIndex.get(column);
              captured[resultKey] = idx !== undefined ? (cells[idx]?.textContent ?? '').trim() : '';
            }
            eligibleRow.setAttribute('data-__scraper_captured__', JSON.stringify(captured));
            if (!clickColumn) return eligibleRow as unknown as Element;
            const colIdx = headerIndex.get(clickColumn);
            if (colIdx === undefined) return eligibleRow as unknown as Element;
            return (cells[colIdx] ?? eligibleRow) as Element;
          },
          {
            tableSelector: s.tableSelector,
            match: resolvedMatch,
            dedupeColumn: s.dedupeColumn ?? null,
            clickColumn: s.clickColumn ?? null,
            visited: Array.from(visited),
            captureColumns: s.captureColumns ?? [],
          },
        );

        const element = handle.asElement();
        if (!element) {
          await handle.dispose();
          // No more eligible rows on this page — try pagination
          if (!s.pagination || pageCount >= maxPages) {
            console.log(`  [play] forEachTableRow: no more eligible rows, stopping`);
            break;
          }
          const nextButton = await locateInFrames(page, s.pagination.nextButtonSelector);
          const count = await nextButton.count();
          if (count === 0) {
            console.log(`  [play] forEachTableRow: no pagination control found, stopping`);
            break;
          }
          const disabled = await nextButton.isDisabled().catch(() => true);
          if (disabled) {
            console.log(`  [play] forEachTableRow: pagination control disabled, stopping`);
            break;
          }
          console.log(`  [play] forEachTableRow: advancing to page ${pageCount + 1}`);
          await nextButton.click();
          await waitForPageStable(page);
          pageCount++;
          continue;
        }

        // The marker is set on the <tr>, but `element` may be a cell (clickColumn) — read it from the row.
        const { dedupeVal, captured } = await element.evaluate((el) => {
          const row = el.closest('tr') ?? el;
          return {
            dedupeVal: row.getAttribute('data-__scraper_dedupe__') ?? '',
            captured: JSON.parse(row.getAttribute('data-__scraper_captured__') ?? '{}') as Record<string, string>,
          };
        });
        if (s.dedupeColumn) visited.add(dedupeVal);

        await clickResilient(element);
        await handle.dispose();
        if (s.readyWhen && s.dedupeColumn) {
          const ready = await waitForRowReady(page, s.readyWhen, dedupeVal);
          if (!ready) {
            console.log(`    (readyWhen not met for ${s.dedupeColumn}=${dedupeVal}, falling back to network idle)`);
            await waitForPageStable(page);
          }
        } else {
          await waitForPageStable(page);
        }

        const iterationResults = await playSteps({ page, steps: s.steps, params: tokenParams, stepDelay: 0 });
        const entry = { ...(s.dedupeColumn ? { [s.dedupeColumn]: dedupeVal } : {}), ...captured, ...iterationResults };
        const existing = s.dedupeColumn ? resultsArray.find((r) => r[s.dedupeColumn!] === dedupeVal) : undefined;
        if (existing) Object.assign(existing, entry);
        else resultsArray.push(entry);
      }
      break;
    }

    default: {
      console.warn(`  [play] Unknown action: ${(step as ActionStep).action}`);
    }
  }
}

/** Executes a step; if it's marked optional, logs and swallows failures instead of throwing */
async function executeStepSafe(
  page: Page,
  step: ActionStep,
  params: Params,
  results: Record<string, any>,
): Promise<void> {
  try {
    await executeStep(page, step, params, results);
  } catch (err) {
    if (step.optional) {
      console.warn(`  [play] (optional step failed, continuing) ${step.action}: ${(err as Error).message}`);
      return;
    }
    throw err;
  }
}

// ─── Player ────────────────────────────────────────────────────────────────────

export interface PlayOptions {
  page: Page;
  steps: ActionStep[];
  params?: Params;
  /** Delay in ms between steps. Useful for visual inspection. */
  stepDelay?: number;
  /** (RD-0597) Called before each step (show: caption; check: picture before). */
  avantEtape?: (index: number, step: ActionStep) => Promise<void>;
  /** (RD-0597) Called after each step that succeeded (check: obstacle detection). May throw to end the play. */
  apresEtape?: (index: number, step: ActionStep) => Promise<void>;
  /** (RD-0597) Read before each step: true ends the play with an ArretDemande error (the Stop button). */
  arretDemande?: () => boolean;
  /** (RD-0597) Open pages on their load event (then at most 5 s of network calm) instead of up to 30 s of network idle. */
  navigationRapide?: boolean;
}

/** (RD-0597) The pages played with navigationRapide; a WeakSet, so two plays of the process never share the setting. */
const NAVIGATION_RAPIDE = new WeakSet<Page>();

/** (RD-0597) The play was stopped by the person, before step `etape`. */
export class ArretDemande extends Error { constructor(public etape: number) { super('Stopped by the person'); } }
/** (RD-0597) A step failed: its index travels with the error, for the result of a check. */
export class EchecEtape extends Error { constructor(public etape: number, public cause: Error) { super(cause.message); } }

export async function playSteps(opts: PlayOptions): Promise<Record<string, any>> {
  const { page, steps, params = {}, stepDelay = 300 } = opts;
  const results: Record<string, any> = {};
  if (opts.navigationRapide) NAVIGATION_RAPIDE.add(page);

  for (let i = 0; i < steps.length; i++) {
    if (opts.arretDemande?.()) throw new ArretDemande(i);
    const index = i;
    try {
      await opts.avantEtape?.(i, steps[i]);
      i = await playOne(opts, steps, i, params, results, stepDelay);
      await opts.apresEtape?.(index, steps[index]);
    } catch (err) {
      if (err instanceof ArretDemande || err instanceof EchecEtape) throw err;
      throw new EchecEtape(index, err instanceof Error ? err : new Error(String(err)));
    }
  }
  return results;
}

/** One step of playSteps; returns the index of the last step it consumed (a click with its waitForNavigation is two). */
async function playOne(opts: PlayOptions, steps: ActionStep[], i: number, params: Params, results: Record<string, any>, stepDelay: number): Promise<number> {
  const { page } = opts;
  {
    const step = steps[i];
    const nextStep = steps[i + 1];
    console.log(`[play] Step ${i + 1}/${steps.length}: ${step.action}`);

    // Skip navigate steps that are side-effects of a previous page-changing action.
    // During recording, framenavigated events capture the resulting URL (with session-
    // specific tokens). On replay the preceding action already triggers the correct
    // navigation, so replaying the hardcoded URL would go to a stale page.
    if (step.action === 'navigate' && i > 0 && PAGE_CHANGING_ACTIONS.has(steps[i - 1].action)) {
      const s = step as NavigateStep;
      const targetUrl = substituteParams(s.url, params);

      try {
        const target = new URL(targetUrl);

        try {
          // Give it a short window in case navigation is still in flight
          // (e.g. clickTableRow just fired a request).
          await page.waitForURL(
            (url) => url.origin === target.origin && url.pathname === target.pathname,
            { timeout: 3000 },
          );
          console.log(`  [play] (navigate resolved naturally — now at ${target.pathname})`);
        } catch {
          // No navigation happened — e.g. the preceding click targeted a row/element
          // that was already the active selection, so the server had nothing new
          // to render. This is NOT an error: the target content should already be
          // present on the current page. Replaying the recorded URL here would use
          // a session-specific token from record time and break the app.
          console.log(`  [play] (no navigation occurred — assuming already-current state, not replaying stale URL)`);
        }
        await waitForPageStable(page);
        return i;
      } catch {
        // URL parsing failed — fall through to normal navigate execution
      }
    }

    // When a press, click, or clickByText is immediately followed by waitForNavigation,
    // use Promise.all so the navigation wait is set up BEFORE the action fires.
    if ((step.action === 'press' || step.action === 'click' || step.action === 'clickByText' || step.action === 'clickTableRow') && nextStep?.action === 'waitForNavigation') {
      console.log(`  [play] (combined with waitForNavigation)`);
      const navPromise = page.waitForLoadState('domcontentloaded');
      await executeStepSafe(page, step, params, results);
      await navPromise;
      await waitForPageStable(page);
      return i + 1; // the waitForNavigation step is consumed with this one
    }

    await executeStepSafe(page, step, params, results);

    // After page-changing actions, wait for the page to settle
    if (PAGE_CHANGING_ACTIONS.has(step.action)) {
      await waitForPageStable(page);
    } else if (stepDelay > 0) {
      await page.waitForTimeout(stepDelay);
    }
  }
  return i;
}
