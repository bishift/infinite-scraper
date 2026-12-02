// La file des appels MCP sur l'onglet piloté : un appel à la fois, dans l'ordre d'arrivée (E12). Elle suit le réseau
// reseaux/file.json. Chaque appel est un maillon d'une chaîne de promesses : il attend la fin du maillon précédent
// (réussi, échoué ou annulé), jamais un délai. Un appel annulé avant sa prise est retiré sans s'exécuter ; un appel
// annulé pendant son exécution rend aussitôt une erreur d'annulation, mais la file ne passe au suivant qu'à la fin
// réelle de son geste, pour que deux gestes ne se chevauchent jamais.
import { EventEmitter } from 'events';
import { ErreurAnnulation } from './erreurs.js';

export interface EvenementFile {
  nom: string;
  enAttente: number;
  /** Ce que la barre montre de l'action : le nom de l'outil et sa cible. */
  libelle?: string;
  /** À la fin : vrai si le geste a réussi, avec le message d'échec sinon. */
  ok?: boolean;
  erreur?: string;
}

export class FileAppels extends EventEmitter {
  private dernier: Promise<void> = Promise.resolve();
  /** Nombre d'appels rangés qui n'ont pas encore la main. */
  enAttente = 0;
  /** Nom de l'outil qui a la main, ou null. */
  enCours: string | null = null;
  /** Journal des débuts et fins, pour les tests d'ordre et d'exclusion. */
  readonly journal: string[] = [];

  /**
   * Range un appel et rend son résultat. `geste` reçoit un signal qui s'abaisse si le client annule pendant
   * l'exécution ; il doit l'utiliser pour interrompre ses attentes.
   */
  execute<T>(nom: string, signalClient: AbortSignal | undefined, geste: (signal: AbortSignal) => Promise<T>, libelle = nom): Promise<T> {
    const precedent = this.dernier;
    let rendLaMain!: () => void;
    const monTour = new Promise<void>((r) => { rendLaMain = r; });
    this.dernier = precedent.then(() => monTour);
    this.enAttente++;
    this.emit('change', this.etat());

    return new Promise<T>((resolve, reject) => {
      let pris = false;
      let retire = false;
      const controle = new AbortController();
      const surAnnulation = () => {
        if (!pris) {
          // annulation_tete / annulation_queue : retiré sans s'exécuter ; le suivant attend toujours le précédent
          retire = true;
          this.enAttente--;
          this.emit('change', this.etat());
          rendLaMain();
          reject(new ErreurAnnulation('avant'));
        } else {
          // annulation_en_cours : l'appelant reçoit l'erreur tout de suite ; la main se rend à la fin réelle du geste
          controle.abort();
          reject(new ErreurAnnulation('pendant'));
        }
      };
      if (signalClient?.aborted) { surAnnulation(); return; }
      signalClient?.addEventListener('abort', surAnnulation, { once: true });

      precedent.then(async () => {
        if (retire) return;
        pris = true;
        this.enAttente--;
        this.enCours = nom;
        this.journal.push(`debut ${nom}`);
        this.emit('debut', { nom, enAttente: this.enAttente, libelle } as EvenementFile);
        this.emit('change', this.etat());
        let ok = true;
        let erreur: string | undefined;
        try {
          resolve(await geste(controle.signal));
        } catch (e) {
          ok = false;
          erreur = e instanceof Error ? e.message : String(e);
          reject(e);
        } finally {
          signalClient?.removeEventListener('abort', surAnnulation);
          this.journal.push(`fin ${nom}`);
          this.enCours = null;
          this.emit('fin', { nom, enAttente: this.enAttente, libelle, ok, erreur } as EvenementFile);
          this.emit('change', this.etat());
          rendLaMain();
        }
      });
    });
  }

  etat(): { enCours: string | null; enAttente: number } {
    return { enCours: this.enCours, enAttente: this.enAttente };
  }
}

/** Rejette dès que le signal s'abaisse ; sinon rend la promesse. Le geste sous-jacent continue jusqu'à sa fin. */
export function avecSignal<T>(promesse: Promise<T>, signal: AbortSignal | undefined): Promise<T> {
  if (!signal) return promesse;
  if (signal.aborted) return Promise.reject(new ErreurAnnulation('pendant'));
  return new Promise<T>((resolve, reject) => {
    const surAbort = () => reject(new ErreurAnnulation('pendant'));
    signal.addEventListener('abort', surAbort, { once: true });
    promesse.then(resolve, reject).finally(() => signal.removeEventListener('abort', surAbort));
  });
}
