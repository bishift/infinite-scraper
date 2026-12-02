// Les notifications de progression (E13). Un client MCP abandonne une requête au bout de 60 s par défaut, sauf si des
// notifications de progression remettent son compteur à zéro (resetTimeoutOnProgress). Pendant tout appel, si le client
// a fourni un progressToken, une notification part à chaque battement d'un minuteur : c'est un événement de minuterie
// légitime (quatrième règle d'or), qui ne change aucun état, il dit seulement que l'appel est toujours en cours.

export interface ExtraAppel {
  signal?: AbortSignal;
  _meta?: { progressToken?: string | number };
  sendNotification?: (n: { method: string; params: Record<string, unknown> }) => Promise<void>;
}

export const BATTEMENT_MS = 5000;

/** Démarre les notifications de progression d'un appel ; rend la fonction qui les arrête. */
export function demarreProgression(extra: ExtraAppel | undefined, quoi: () => string, battementMs = BATTEMENT_MS): () => void {
  const jeton = extra?._meta?.progressToken;
  if (jeton === undefined || !extra?.sendNotification) return () => undefined;
  let n = 0;
  const minuteur = setInterval(() => {
    n++;
    extra.sendNotification!({ method: 'notifications/progress', params: { progressToken: jeton, progress: n, message: quoi() } }).catch(() => undefined);
  }, battementMs);
  return () => clearInterval(minuteur);
}
