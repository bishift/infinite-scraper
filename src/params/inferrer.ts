import {
  RawRecordedEvent,
  ActionStep,
  MacroParameter,
  FillStep,
  SelectStep,
  ClickByTextStep,
  ExtractTableRowStep,
  ExtractTableStep,
  ClickTableRowStep,
  Verification,
} from '../types/index.js';

// ─── Label → parameter name normalization ─────────────────────────────────────

export function labelToParamName(label: string): string {
  return label
    .toLowerCase()
    // Remove common punctuation and special characters
    .replace(/[:\*\#\/\\\(\)\[\]\{\}'"!?@&%+=<>]/g, ' ')
    // Collapse whitespace to underscores
    .trim()
    .replace(/\s+/g, '_')
    // Remove non-alphanumeric/underscore characters
    .replace(/[^a-z0-9_]/g, '')
    // Collapse consecutive underscores
    .replace(/_+/g, '_')
    // Strip leading/trailing underscores
    .replace(/^_+|_+$/g, '')
    // Fallback if empty
    || 'field';
}

// ─── Value type inference ─────────────────────────────────────────────────────

function inferType(value: string, inputType: string | null): MacroParameter['type'] {
  if (inputType === 'number' || inputType === 'range') return 'number';
  if (inputType === 'date' || inputType === 'datetime-local' || inputType === 'month') return 'date';
  // Detect numeric value
  if (/^\d+(\.\d+)?$/.test(value.trim())) return 'number';
  // Detect date-like patterns (YYYY-MM-DD, DD/MM/YYYY, etc.)
  if (/^\d{4}-\d{2}-\d{2}$/.test(value.trim())) return 'date';
  if (/^\d{1,2}[\/\-\.]\d{1,2}[\/\-\.]\d{2,4}$/.test(value.trim())) return 'date';
  return 'string';
}

/** Returns true if a CSS selector is a fragile nth-of-type path with no stable anchor */
function isFragilePath(selector: string): boolean {
  if (!selector) return false;
  // Stable if it starts with # (id) or contains [data-testid] / [name=] / [aria-label=]
  if (selector.startsWith('#')) return false;
  if (/\[data-testid|\[name=|\[aria-label=/.test(selector)) return false;
  // Fragile if it uses nth-of-type/nth-child traversal
  return selector.includes('nth-of-type') || selector.includes('nth-child');
}

/** Returns true if text is suitable as a clickByText anchor (short, single line, non-empty) */
function isGoodLinkText(text: string | null | undefined): boolean {
  if (!text || text.trim().length === 0) return false;
  if (text.length > 80) return false;
  if (/[\n\r]/.test(text)) return false; // multi-line
  return true;
}

/** Actions that trigger page navigation as a side-effect */
const PAGE_CHANGING_ACTIONS = new Set([
  'click', 'clickByText', 'clickTableRow', 'press', 'check', 'uncheck',
]);

/**
 * Given a buffer of raw events from the recorder, produce a clean ordered list
 * of ActionSteps with parameter tokens substituted for user-typed values.
 *
 * Strategy:
 * - Consecutive navigate events to the same URL are collapsed to one
 * - For 'fill' events on the same selector, only the last value wins (debounced at source, but belt-and-suspenders)
 * - All fill and select values are replaced with {{param_name}} tokens
 * - Click events are kept as-is (no parameterization)
 */
export function inferStepsFromEvents(events: RawRecordedEvent[]): {
  steps: ActionStep[];
  parameters: MacroParameter[];
  /** (RD-0597) What the person marked as true at the end (Expect button of the browser bar). */
  checks: Verification[];
} {
  const steps: ActionStep[] = [];
  const parameters: MacroParameter[] = [];
  const checks: Verification[] = [];
  const paramNames = new Map<string, string>(); // selector -> param name (for dedup)
  const fieldCounters = new Map<string, number>(); // base name -> count (for disambiguation)
  let lastNavigateUrl = '';

  for (const event of events) {
    // (RD-0597) the target by role and label travels with each step; old events without it give the same steps as before
    const avecCible = <T extends ActionStep>(step: T): T => (event.cible && event.cible.par !== 'css' ? { ...step, cible: event.cible } : step);
    switch (event.type) {
      case 'stop':
        break; // sentinel only, not a recordable step

      case 'expect': {
        const texte = (event.text ?? event.value ?? '').replace(/\s+/g, ' ').trim().slice(0, 200);
        if (!texte) break;
        const c: Verification = { sorte: 'texte', texte, selector: event.selector, origine: 'personne' };
        if (event.cible && event.cible.par !== 'css') c.cible = event.cible;
        if (!checks.some((x) => x.texte === c.texte && x.selector === c.selector)) checks.push(c);
        break;
      }

      case 'keypress': {
        if (!event.value) break;
        // Avoid duplicate consecutive keypresses of the same key on the same field
        const last = steps.at(-1);
        if (
          last &&
          last.action === 'press' &&
          (last as { selector: string }).selector === event.selector &&
          (last as { key: string }).key === event.value
        ) break;

        steps.push(avecCible({
          action: 'press',
          selector: event.selector,
          label: event.label,
          key: event.value, // e.g. 'Enter'
        }));
        break;
      }

      case 'navigate': {
        if (event.url === lastNavigateUrl) break; // deduplicate same URL navigations
        lastNavigateUrl = event.url;
        // Skip browser-internal URLs
        if (!event.url.startsWith('http')) break;
        // Only emit navigate step if it isn't a pure # fragment change
        const urlWithoutHash = event.url.split('#')[0];
        const prevWithoutHash = steps
          .filter((s) => s.action === 'navigate')
          .map((s) => (s as { url: string }).url?.split('#')[0])
          .at(-1);
        if (urlWithoutHash === prevWithoutHash) break; // same page, different anchor

        // Drop navigate events that are side-effects of a preceding page-changing
        // action (click, press, etc.). These carry session-specific tokens that
        // become stale on replay.  The previous action already triggers the
        // correct navigation naturally.
        const lastStep = steps.at(-1);
        if (lastStep && PAGE_CHANGING_ACTIONS.has(lastStep.action)) {
          try {
            const prev = steps.filter((s) => s.action === 'navigate').at(-1) as { url: string } | undefined;
            const prevOrigin = prev ? new URL(prev.url).origin : null;
            const thisOrigin = new URL(event.url).origin;
            if (prevOrigin === thisOrigin) {
              // Same-origin navigate after a page-changing action → side-effect
              break;
            }
          } catch {
            // URL parsing failed — keep the step
          }
        }

        steps.push({ action: 'navigate', url: event.url });
        break;
      }

      case 'fill': {
        // (RD-0597) a password is never recorded: a parameter without example, asked at replay
        if (event.secret) {
          const existant = steps.findIndex((s) => s.action === 'fill' && (s as FillStep).selector === event.selector);
          const nom = getOrCreateParamName(event.selector, event.label ?? 'password', paramNames, fieldCounters);
          upsertParameter(parameters, { name: nom, label: event.label ?? 'Password', type: 'string' });
          const pas: FillStep = avecCible({ action: 'fill', selector: event.selector, label: event.label, value: `{{${nom}}}`, secret: true });
          if (existant >= 0) steps[existant] = pas; else steps.push(pas);
          break;
        }
        if (!event.value) break; // skip empty fills

        // If we already have a step for this selector, update it in-place
        const existingIdx = steps.findIndex(
          (s) => s.action === 'fill' && (s as FillStep).selector === event.selector,
        );

        const paramName = getOrCreateParamName(
          event.selector,
          event.label,
          paramNames,
          fieldCounters,
        );

        const type = inferType(event.value, event.tag === 'input' ? null : null);
        upsertParameter(parameters, {
          name: paramName,
          label: event.label ?? event.selector,
          type,
          example: event.value,
        });

        const newStep: FillStep = avecCible({
          action: 'fill',
          selector: event.selector,
          label: event.label,
          value: `{{${paramName}}}`,
          description: event.label ?? undefined,
        });

        if (existingIdx >= 0) {
          steps[existingIdx] = newStep;
        } else {
          steps.push(newStep);
        }
        break;
      }

      case 'select': {
        if (!event.value && event.value !== '0') break;

        const existingIdx = steps.findIndex(
          (s) => s.action === 'select' && (s as SelectStep).selector === event.selector,
        );

        const paramName = getOrCreateParamName(
          event.selector,
          event.label,
          paramNames,
          fieldCounters,
        );

        upsertParameter(parameters, {
          name: paramName,
          label: event.label ?? event.selector,
          type: 'string',
          example: event.value ?? '',
        });

        const newStep: SelectStep = avecCible({
          action: 'select',
          selector: event.selector,
          label: event.label,
          value: `{{${paramName}}}`,
          description: event.label ?? undefined,
        });

        if (existingIdx >= 0) {
          steps[existingIdx] = newStep;
        } else {
          steps.push(newStep);
        }
        break;
      }

      case 'check':
      case 'uncheck': {
        steps.push(avecCible({
          action: event.type,
          selector: event.selector,
          label: event.label,
        }));
        break;
      }

      case 'click': {
        // Avoid duplicate consecutive clicks on the same selector
        const last = steps.at(-1);
        if (last && last.action === 'click' && (last as { selector: string }).selector === event.selector) {
          break;
        }
        if (last && last.action === 'clickByText' && (last as ClickByTextStep).text === event.text) {
          break;
        }

        // (RD-0597) a target named by role and label wins: the CSS path stays in the step as its fallback
        if (event.cible && event.cible.par !== 'css') {
          steps.push(avecCible({
            action: 'click',
            selector: event.selector,
            label: event.label,
            description: event.label ?? undefined,
          }));
        } else if (isFragilePath(event.selector) && isGoodLinkText(event.text)) {
          // Auto-promote to clickByText when the selector is fragile but text is reliable
          steps.push({
            action: 'clickByText',
            text: event.text!.trim(),
            containerSelector: event.containerSelector,
          } as ClickByTextStep);
        } else {
          steps.push({
            action: 'click',
            selector: event.selector,
            label: event.label,
            description: event.label ?? undefined,
          });
        }
        break;
      }

      case 'clickText': {
        // Explicit clickByText event (emitted directly by recorder in some cases)
        if (!event.text) break;
        const last = steps.at(-1);
        if (last && last.action === 'clickByText' && (last as ClickByTextStep).text === event.text) break;
        steps.push({
          action: 'clickByText',
          text: event.text.trim(),
          containerSelector: event.containerSelector,
        } as ClickByTextStep);
        break;
      }

      case 'extractTableRow': {
        if (!event.tableData) break;
        const td = event.tableData;

        if (td.mode === 'extractAll') {
          // Emit an extractTable step — captures the entire table as an array
          const extractAllStep: ExtractTableStep = {
            action: 'extractTable',
            tableSelector: td.tableSelector,
            resultKey: td.resultKey || 'table_data',
          };
          steps.push(extractAllStep);
          break;
        }

        if (td.mode === 'click') {
          // Emit a clickTableRow step + register params from match values
          const clickStep: ClickTableRowStep = {
            action: 'clickTableRow',
            tableSelector: td.tableSelector,
            match: td.match,
            clickColumn: td.clickColumn,
          };
          for (const m of td.match) {
            const TOKEN_RE = /\{\{([^}]+)\}\}/g;
            let tok: RegExpExecArray | null;
            TOKEN_RE.lastIndex = 0;
            while ((tok = TOKEN_RE.exec(m.value)) !== null) {
              const paramName = tok[1].trim();
              upsertParameter(parameters, { name: paramName, label: m.column, type: 'string', example: '' });
            }
          }
          steps.push(clickStep);
          break;
        }

        // mode === 'extract'
        const newStep: ExtractTableRowStep = {
          action: 'extractTableRow',
          tableSelector: td.tableSelector,
          match: td.match,
          extract: td.extract,
        };
        // Register parameters from match values
        for (const m of td.match) {
          const TOKEN_RE = /\{\{([^}]+)\}\}/g;
          let tok: RegExpExecArray | null;
          TOKEN_RE.lastIndex = 0;
          while ((tok = TOKEN_RE.exec(m.value)) !== null) {
            const paramName = tok[1].trim();
            upsertParameter(parameters, {
              name: paramName,
              label: m.column,
              type: 'string',
              example: '',
            });
          }
        }
        steps.push(newStep);
        break;
      }

      case 'extractTable': {
        // Direct extractTable event (if emitted as its own type)
        if (!event.tableData) break;
        const etStep: ExtractTableStep = {
          action: 'extractTable',
          tableSelector: event.tableData.tableSelector,
          resultKey: event.tableData.resultKey || 'table_data',
        };
        steps.push(etStep);
        break;
      }

      case 'extract': {
        // (RD-0597) Derive a resultKey from what a person reads: the label or nearest heading (computed in the page),
        // then the target's own name, then the id; never from the CSS path (div_div_div_article_h1_span)
        const rawKey = nomDeValeur(event);
        const count = fieldCounters.get(rawKey) ?? 0;
        const resultKey = count === 0 ? rawKey : `${rawKey}_${count + 1}`;
        fieldCounters.set(rawKey, count + 1);

        // If same selector already has an extract step, update in-place
        const existingIdx = steps.findIndex(
          (s) => s.action === 'extract' && (s as { selector: string }).selector === event.selector,
        );
        // a value to read is found by its place, never by the value itself (a price changes): its target is kept
        // only when it names the place (test id, label), not when its name is its own text
        const parSaPlace = event.cible && (event.cible.par === 'testid' || event.cible.par === 'label');
        const newStep = (parSaPlace ? avecCible : <T,>(s: T) => s)({
          action: 'extract' as const,
          selector: event.selector,
          label: event.label,
          resultKey,
          description: event.label ?? undefined,
        });
        if (existingIdx >= 0) {
          steps[existingIdx] = newStep;
        } else {
          steps.push(newStep);
        }
        break;
      }
    }
  }

  return { steps, parameters, checks };
}

/** (RD-0597) The result key of an extracted value: label or heading, target name, id, short text, else "value". */
export function nomDeValeur(event: Pick<RawRecordedEvent, 'label' | 'id' | 'cible' | 'text'>): string {
  const court = (s: string | null | undefined) => (s && s.trim().length > 0 && s.trim().length <= 60 ? s.trim() : null);
  const source = court(event.label)
    ?? court(event.cible?.par !== 'css' ? event.cible?.nom : null)
    ?? (event.id ? event.id.replace(/-static$/, '').replace(/-/g, ' ') : null)
    ?? court(event.text);
  if (!source) return 'value';
  const k = labelToParamName(source.normalize('NFD').replace(/[̀-ͯ]/g, ''));
  return k === 'field' ? 'value' : k.slice(0, 40).replace(/_+$/, '');
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function getOrCreateParamName(
  selector: string,
  label: string | null,
  paramNames: Map<string, string>,
  counters: Map<string, number>,
): string {
  if (paramNames.has(selector)) return paramNames.get(selector)!;

  const baseName = label ? labelToParamName(label) : 'field';
  const count = counters.get(baseName) ?? 0;
  const finalName = count === 0 ? baseName : `${baseName}_${count + 1}`;
  counters.set(baseName, count + 1);
  paramNames.set(selector, finalName);
  return finalName;
}

function upsertParameter(params: MacroParameter[], p: MacroParameter): void {
  const idx = params.findIndex((existing) => existing.name === p.name);
  if (idx >= 0) {
    params[idx] = p; // update example to latest value
  } else {
    params.push(p);
  }
}
