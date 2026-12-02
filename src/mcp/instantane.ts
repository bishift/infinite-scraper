// L'instantané d'accessibilité (agent_snapshot, E6 et E16) : une représentation compacte de la page, bien plus
// lisible pour un modèle qu'une capture ou que 20 000 caractères de texte. Il vient de locator.ariaSnapshot() sur le
// corps de chaque cadre, qui traverse le shadow DOM ouvert. Chaque élément interactif reçoit un numéro ; le serveur
// garde pour ce numéro un sélecteur role=<rôle>[name="<nom>" s], vérifié dans son cadre, complété par >> nth=<k>
// quand plusieurs éléments portent le même rôle et le même nom. Les outils d'action acceptent `ref` à la place de
// `selector`. Les numéros valent jusqu'à la navigation suivante du cadre principal ou jusqu'au prochain instantané :
// deux événements, jamais un délai.
import type { Page } from 'playwright';
import { ErreurOutil } from './erreurs.js';
import { nomDeCadre } from './cible.js';

const ROLES_INTERACTIFS = new Set([
  'button', 'link', 'textbox', 'searchbox', 'checkbox', 'radio', 'combobox', 'listbox', 'option', 'menuitem',
  'menuitemcheckbox', 'menuitemradio', 'tab', 'switch', 'slider', 'spinbutton', 'treeitem',
]);

export interface Reference {
  ref: number;
  selecteur: string;
  /** Index du cadre dans page.frames() au moment de l'instantané. */
  cadre: number;
  role: string;
  nom: string;
}

/** Les références du dernier instantané ; vidées à la navigation du cadre principal ou au prochain instantané. */
export class References {
  private table = new Map<number, Reference>();
  private page: Page | null = null;
  private readonly surNavigation = (f: unknown) => { if (this.page && f === this.page.mainFrame()) this.table.clear(); };

  remplace(page: Page, refs: Reference[]): void {
    if (this.page !== page) {
      this.page?.off('framenavigated', this.surNavigation);
      this.page = page;
      page.on('framenavigated', this.surNavigation);
    }
    this.table = new Map(refs.map((r) => [r.ref, r]));
  }

  /** Le sélecteur et le cadre d'une référence, ou une erreur qui dit pourquoi elle ne vaut plus. */
  resous(page: Page, ref: number | string): { selecteur: string; frame: number } {
    const r = this.table.get(Number(ref));
    if (!r || page !== this.page) {
      throw new ErreurOutil(`La référence ${ref} ne vaut plus : la page a navigué, un autre onglet est piloté, ou un nouvel instantané a été pris. Reprendre agent_snapshot.`);
    }
    return { selecteur: r.selecteur, frame: r.cadre };
  }
}

const echappe = (s: string) => s.replace(/\\/g, '\\\\').replace(/"/g, '\\"');

/** Prend l'instantané de la page (ou d'un élément) ; rend le texte annoté de [ref=N] et les références. */
export async function instantane(page: Page, options: { selecteur?: string; maxChars?: number } = {}): Promise<{ texte: string; refs: Reference[]; tronque: boolean }> {
  const refs: Reference[] = [];
  const parties: string[] = [];
  let n = 0;
  const frames = page.frames();
  for (let i = 0; i < frames.length; i++) {
    const f = frames[i];
    let yaml = '';
    try {
      const racine = options.selecteur ? f.locator(options.selecteur).first() : f.locator('body');
      if (options.selecteur && (await racine.count()) === 0) continue;
      yaml = await racine.ariaSnapshot({ timeout: 5000 });
    } catch {
      continue;
    }
    if (!yaml.trim()) continue;
    const vus = new Map<string, number>();
    const lignes: string[] = [];
    for (const ligne of yaml.split('\n')) {
      const m = /^(\s*)- ([a-z]+)(?: "((?:[^"\\]|\\.)*)")?/.exec(ligne);
      if (!m || !ROLES_INTERACTIFS.has(m[2])) { lignes.push(ligne); continue; }
      const role = m[2];
      const nom = (m[3] ?? '').replace(/\\"/g, '"').replace(/\\\\/g, '\\');
      const base = nom ? `role=${role}[name="${echappe(nom)}" s]` : `role=${role}`;
      const k = vus.get(base) ?? 0;
      vus.set(base, k + 1);
      const ref = ++n;
      refs.push({ ref, selecteur: base, cadre: i, role, nom, k } as Reference & { k: number });
      lignes.push(`${ligne.replace(/:?\s*$/, '')} [ref=${ref}]${/:\s*$/.test(ligne) ? ':' : ''}`);
    }
    parties.push(`── cadre ${i} : ${nomDeCadre(page, f)} ──\n${lignes.join('\n')}`);
  }
  // nth seulement quand le même rôle et le même nom reviennent dans un cadre ; vérifié par un compte dans le cadre
  for (const r of refs as (Reference & { k: number })[]) {
    const total = await frames[r.cadre].locator(r.selecteur).count().catch(() => 0);
    if (total > 1) r.selecteur = `${r.selecteur} >> nth=${r.k}`;
    delete (r as Partial<Reference & { k: number }>).k;
  }
  const max = options.maxChars ?? 30000;
  let texte = parties.join('\n\n');
  const tronque = texte.length > max;
  if (tronque) texte = texte.slice(0, max);
  return { texte, refs, tronque };
}
