// Adresse de départ d'un enregistrement : demandée avant l'ouverture du navigateur, validée ici (côté serveur,
// pour que le tableau de bord et l'API disent la même chose).

export type Adresse = { ok: true; url: string } | { ok: false; erreur: string };

/** Accepte une adresse http(s) bien formée ; sans schéma, « localhost:4329/app/ » est lue comme http://. */
export function validerAdresse(saisie: string): Adresse {
  const brut = String(saisie ?? '').trim();
  if (!brut) return { ok: false, erreur: 'Adresse obligatoire' };
  const avecSchema = /^[a-z][a-z0-9+.-]*:\/\//i.test(brut) ? brut : `http://${brut}`;
  let u: URL;
  try { u = new URL(avecSchema); } catch { return { ok: false, erreur: 'Adresse mal formée' }; }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return { ok: false, erreur: 'Adresse en http ou https seulement' };
  if (!u.hostname) return { ok: false, erreur: 'Adresse sans hôte' };
  return { ok: true, url: u.href };
}
