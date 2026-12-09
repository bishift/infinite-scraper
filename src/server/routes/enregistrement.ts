// Enregistrement d'une macro lancé depuis le tableau de bord : un seul à la fois, navigateur visible sur le poste
// qui fait tourner le serveur. Le tableau de bord suit son état par GET et le termine par POST /arret.
import { Router, Request, Response } from 'express';
import { loadConfig } from '../../config.js';
import { demarrerEnregistrement, NOM_MACRO, Enregistrement } from '../../macros/learner.js';
import { validerAdresse } from '../../macros/adresse.js';
import { prendCreneau, rendCreneau, phraseOccupe, Occupant } from '../../scenarios/creneau.js';

interface Etat {
  etat: 'aucun' | 'demarrage' | 'en-cours' | 'termine' | 'erreur';
  nom?: string;
  actions?: number;
  /** Vrai pendant une pause : rien de ce qui se fait dans le navigateur n'entre dans la macro. */
  enPause?: boolean;
  /** Macro écrite à la fin : nombre d'étapes et paramètres ; absente si aucune action n'a été enregistrée. */
  macro?: { etapes: number; parametres: { nom: string; libelle: string }[] } | null;
  erreur?: string;
}

let etat: Etat = { etat: 'aucun' };
let arreter: (() => void) | null = null;
let courant: Enregistrement | null = null;

const router = Router();

// GET /api/enregistrement — état de l'enregistrement en cours ou du dernier
// urlParDefaut : l'adresse que la fenêtre « Nouvelle macro » propose d'abord (baseUrl de config.json, WNeyeN par défaut)
router.get('/', (_req: Request, res: Response) => { res.json({ ...etat, urlParDefaut: loadConfig().baseUrl }); });

// POST /api/enregistrement — { nom, description?, url? } : ouvre le navigateur et commence l'enregistrement
router.post('/', async (req: Request, res: Response) => {
  if (etat.etat === 'demarrage' || etat.etat === 'en-cours') {
    res.status(409).json({ error: `Enregistrement déjà en cours : ${etat.nom}` });
    return;
  }
  const nom = String(req.body?.nom ?? '').trim();
  if (!NOM_MACRO.test(nom)) {
    res.status(400).json({ error: 'Nom : lettres minuscules, chiffres et tirets' });
    return;
  }
  const description = String(req.body?.description ?? '').trim() || undefined;
  const saisie = String(req.body?.url ?? '').trim();
  let url: string | undefined;
  if (saisie) {
    const a = validerAdresse(saisie);
    if (!a.ok) { res.status(400).json({ error: a.erreur }); return; }
    url = a.url;
  }

  // (RD-0597) one driven browser at a time: a scenario recorded or played from Eagle Eye holds the same slot
  const occupant: Occupant = { quoi: 'enregistrement-macro', nom };
  const pris = prendCreneau(occupant);
  if (!pris.ok) { res.status(409).json({ error: phraseOccupe(pris.occupant) }); return; }
  etat = { etat: 'demarrage', nom, actions: 0 };
  try {
    const enregistrement = await demarrerEnregistrement({
      name: nom, description, startUrl: url, config: loadConfig(),
      onEvent: (_event, total) => { etat.actions = total; },
      onPause: (enPause) => { etat.enPause = enPause; },
    });
    arreter = enregistrement.arreter;
    courant = enregistrement;
    etat.etat = 'en-cours';
    enregistrement.termine
      .then((macro) => {
        etat = {
          etat: 'termine', nom, actions: etat.actions,
          macro: macro && { etapes: macro.steps.length, parametres: macro.parameters.map((p) => ({ nom: p.name, libelle: p.label })) },
        };
      })
      .catch((err) => { etat = { etat: 'erreur', nom, erreur: err instanceof Error ? err.message : String(err) }; })
      .finally(() => { arreter = null; courant = null; rendCreneau(occupant); });
    res.status(202).json(etat);
  } catch (err) {
    rendCreneau(occupant);
    etat = { etat: 'erreur', nom, erreur: err instanceof Error ? err.message : String(err) };
    res.status(500).json({ error: etat.erreur });
  }
});

// POST /api/enregistrement/arret — termine l'enregistrement en cours (comme le bouton Stop de la barre)
router.post('/arret', (_req: Request, res: Response) => {
  if (arreter) arreter();
  res.json(etat);
});

// POST /api/enregistrement/pause et /reprise — suspend / reprend la capture sans terminer l'enregistrement
// (résoudre un CAPTCHA sans que ces gestes entrent dans la macro). Même bouton que dans la barre du navigateur.
router.post('/pause', (_req: Request, res: Response) => {
  if (!courant) { res.status(409).json({ error: 'Aucun enregistrement en cours' }); return; }
  courant.pause();
  res.json(etat);
});
router.post('/reprise', (_req: Request, res: Response) => {
  if (!courant) { res.status(409).json({ error: 'Aucun enregistrement en cours' }); return; }
  courant.reprendre();
  res.json(etat);
});

export default router;
