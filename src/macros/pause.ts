// Pause de l'enregistrement (RD-0581) : pendant une pause, rien de ce que fait la personne n'entre dans la macro
// (typiquement la résolution d'un CAPTCHA, qui ne reviendra pas à la relecture). Le réseau est reseaux/enregistrement.json
// (places « enregistre » et « en-pause », transitions « mettre_en_pause » et « reprendre »).
import { RawRecordedEvent } from '../types/index.js';

export interface FiltrePause {
  enPause: () => boolean;
  /** Met en pause (ou reprend si déjà en pause) et rend le nouvel état. */
  basculer: () => boolean;
  pause: () => void;
  reprendre: () => void;
  /** Vrai si l'événement entre dans la macro : jamais pendant une pause ; « stop » passe toujours. */
  accepte: (event: RawRecordedEvent) => boolean;
  /** Nombre d'actions laissées de côté pendant les pauses. */
  ignorees: () => number;
}

export function creerFiltrePause(): FiltrePause {
  let enPause = false;
  let ignorees = 0;
  return {
    enPause: () => enPause,
    basculer: () => (enPause = !enPause),
    pause: () => { enPause = true; },
    reprendre: () => { enPause = false; },
    accepte: (event) => {
      if (event.type === 'stop') return true;
      if (enPause) { ignorees++; return false; }
      return true;
    },
    ignorees: () => ignorees,
  };
}
