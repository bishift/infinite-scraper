// The sentence of each step (RD-0597): how a scenario reads, in Eagle Eye while recording, at review, and as the caption
// of each step when it is shown. The target is named by what the person sees (decritCible), never by a CSS path.
import { ActionStep, MacroParameter, Verification } from '../types/index.js';
import { decritCible } from '../browser/player.js';

const PARAM = /^\{\{([^}]+)\}\}$/;

/** A value as the person typed it: the example of its parameter when the value is a {{parameter}}. */
function valeurLue(value: string, parametres: MacroParameter[]): string {
  const m = PARAM.exec(value.trim());
  if (!m) return `"${value}"`;
  const p = parametres.find((x) => x.name === m[1].trim());
  return p?.example ? `"${p.example}"` : `the value of ${m[1].trim()}`;
}

function adresseLue(url: string): string {
  try { const u = new URL(url); return `${u.host}${u.pathname === '/' ? '' : u.pathname}${u.search}`; } catch { return url; }
}

export function phraseEtape(step: ActionStep, parametres: MacroParameter[] = []): string {
  const s = step as any;
  const qui = () => decritCible(s.cible, s.label ?? s.text ?? s.selector);
  switch (step.action) {
    case 'navigate': return `Open ${adresseLue(s.url)}`;
    case 'click': return `Click ${qui()}`;
    case 'clickByText': return `Click "${s.text}"`;
    case 'fill': return s.secret ? `Type the password in ${qui()}` : `Type ${valeurLue(s.value, parametres)} in ${qui()}`;
    case 'select': return `Choose ${valeurLue(s.value, parametres)} in ${qui()}`;
    case 'check': return `Tick ${qui()}`;
    case 'uncheck': return `Untick ${qui()}`;
    case 'press': return `Press ${s.key} in ${qui()}`;
    case 'extract': return `Read ${qui()} as "${s.resultKey}"`;
    case 'extractTable': return `Read the whole table as "${s.resultKey}"`;
    case 'extractTableRow': return `Read a row of the table (${(s.extract || []).map((e: any) => e.column).join(', ')})`;
    case 'clickTableRow': return `Click the row of the table where ${(s.match || []).map((m: any) => `${m.column} is ${m.value}`).join(' and ')}`;
    case 'waitForSelector': return 'Wait for the page to show its content';
    case 'waitForNavigation': return 'Wait for the next page';
    case 'goBack': return 'Go back to the previous page';
    case 'screenshot': return 'Take a picture of the page';
    default: return s.description || step.action;
  }
}

export function phraseVerification(v: Verification): string {
  if (v.sorte === 'adresse') return `Check that the address ends with ${v.texte}`;
  const ou = v.cible && v.cible.par !== 'css' && v.cible.nom && v.cible.nom !== v.texte ? ` in ${decritCible(v.cible)}` : '';
  return `Check that "${v.texte}" is shown${ou}`;
}
