// The browser slot (RD-0597, place « libre » of reseaux/scenario.json): a recording and a play each open their own driven
// browser, and the person cannot follow two, so only one of them runs at a time. The dashboard's « New macro » recording
// (routes/enregistrement.ts) takes the same slot.

export type Occupant = { quoi: 'enregistrement-macro' | 'enregistrement-scenario' | 'montre' | 'verifie'; nom: string | null };

let occupant: Occupant | null = null;

/** Takes the slot, or returns who holds it. */
export function prendCreneau(o: Occupant): { ok: true } | { ok: false; occupant: Occupant } {
  if (occupant) return { ok: false, occupant };
  occupant = o;
  return { ok: true };
}

/** Gives the slot back; only its holder does (a late end of an older run never frees a newer one). */
export function rendCreneau(o: Occupant): void {
  if (occupant === o) occupant = null;
}

export const occupantDuCreneau = (): Occupant | null => occupant;

/** The sentence that says why the slot is busy. */
export function phraseOccupe(o: Occupant): string {
  const nom = o.nom ? ` "${o.nom}"` : '';
  switch (o.quoi) {
    case 'enregistrement-macro': return `A macro is being recorded${nom}: stop it first.`;
    case 'enregistrement-scenario': return 'A scenario is being recorded: stop it first.';
    case 'montre': return `The scenario${nom} is being shown: stop it first.`;
    case 'verifie': return `The scenario${nom} is being checked: wait for its end or stop it.`;
  }
}
