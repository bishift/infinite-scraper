// La traduction des erreurs rendues à l'agent (E19). Les messages de Playwright portent un journal d'appel de plusieurs
// lignes avec des codes de couleur ANSI : ils coûtent des jetons et ne disent pas la cause en termes de page. On garde
// la première ligne et la dernière ligne du journal, sans codes de couleur, et l'on remplace les erreurs de fermeture
// par une phrase qui dit ce qui s'est passé.

/** Une erreur dont le message est déjà écrit pour l'agent, avec des détails structurés (diagnostic d'un sélecteur…). */
export class ErreurOutil extends Error {
  constructor(message: string, public details?: Record<string, unknown>) {
    super(message);
  }
}

/** L'appel a été annulé par le client MCP (notifications/cancelled). */
export class ErreurAnnulation extends ErreurOutil {
  constructor(quand: 'avant' | 'pendant') {
    super(quand === 'avant'
      ? 'Appel annulé par le client avant son exécution : il n\'a rien fait.'
      : 'Appel annulé par le client pendant son exécution : son attente est interrompue.');
  }
}

// eslint-disable-next-line no-control-regex
const ANSI = /\u001b\[[0-9;?]*[A-Za-z]/g;

export function sansAnsi(texte: string): string {
  return texte.replace(ANSI, '');
}

const FERMETURE = /Target page, context or browser has been closed|Target closed|Browser has been closed|browser has disconnected|Page closed|Frame was detached|has been closed/i;

/**
 * Le texte rendu à l'agent pour une erreur. `perte` est la raison connue de la perte de la session ou de l'onglet
 * (fermeture par l'humain, navigateur arrêté), quand la session l'a observée.
 */
export function traduisErreur(err: unknown, perte?: string | null): { message: string; details?: Record<string, unknown> } {
  if (err instanceof ErreurOutil) return { message: sansAnsi(err.message), details: err.details };
  const brut = sansAnsi(err instanceof Error ? err.message : String(err));
  if (FERMETURE.test(brut)) {
    return {
      message: (perte ? `${perte}. ` : 'La fenêtre, l\'onglet ou le navigateur a été fermé pendant l\'action (par l\'humain ou par le site). ')
        + 'L\'appel suivant pilote un onglet restant s\'il y en a un ; sinon agent_open relance un navigateur.',
    };
  }
  const lignes = brut.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (lignes.length <= 1) return { message: lignes[0] ?? brut };
  const iJournal = lignes.findIndex((l) => /^Call log:?$/i.test(l));
  const journal = iJournal >= 0 ? lignes.slice(iJournal + 1).filter((l) => !/^=+/.test(l)) : [];
  const premiere = lignes[0];
  const derniere = journal.length ? journal[journal.length - 1].replace(/^-\s*/, '') : '';
  return { message: derniere ? `${premiere} (dernier état : ${derniere})` : premiere };
}
