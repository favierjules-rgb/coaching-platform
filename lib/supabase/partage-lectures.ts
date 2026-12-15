/**
 * PARTAGE DES LECTURES EN COURS — PERF LOT 1 (M2, M4).
 *
 * ════════════════════════════════════════════════════════════════════════
 * LE DÉFAUT MESURÉ
 * ════════════════════════════════════════════════════════════════════════
 * Mesuré le 15/12/2026 sur fbe0001 (build de production, faux Supabase à
 * 60 ms) : /progression charge QUATRE fois la fiche élève complète
 * (`getFullAdminStudent`, ≈ 12 requêtes chacune), dont trois lancées dans le
 * même `Promise.all` par `useSupabaseMyProgress` ; le tableau de bord en
 * charge trois, via trois hooks différents ; `students.access_type` est lu
 * trois fois par page élève, une fois par instance de `useSupabaseAccessType`.
 *
 * ════════════════════════════════════════════════════════════════════════
 * CE QUE CE MODULE FAIT, ET RIEN DE PLUS
 * ════════════════════════════════════════════════════════════════════════
 * Un appel qui arrive pendant qu'une lecture IDENTIQUE est en cours rejoint
 * cette lecture au lieu d'en lancer une seconde. Rien n'est gardé après la
 * réponse : l'entrée disparaît dès que la lecture est terminée, réussie ou
 * non. Ce n'est donc pas un cache — aucune donnée ne peut y vieillir.
 *
 * ⚠️ LA CLÉ COMMENCE PAR LE CLIENT SUPABASE. Le registre est un `WeakMap`
 * indexé par l'instance de client : deux clients ne partagent jamais rien.
 *
 * ⚠️ NAVIGATEUR UNIQUEMENT. Côté serveur, `partageActif()` vaut `false` et
 * chaque appel lit lui-même, exactement comme avant : aucun état de module
 * ne peut y relier deux requêtes HTTP, donc deux utilisateurs.
 *
 * ⚠️ `frais` NE REJOINT JAMAIS. Une relecture qui suit une écriture ou un
 * événement Realtime doit voir l'écriture : rejoindre une lecture lancée
 * AVANT elle rendrait l'état antérieur. Une lecture `frais` remplace l'entrée,
 * si bien que les appels suivants rejoignent la lecture fraîche.
 */

/** Vrai dans le navigateur, faux au rendu serveur et dans les routes. */
export function partageActif(): boolean {
  return typeof window !== "undefined";
}

export type RegistreLectures<C extends object, T> = WeakMap<C, Map<string, Promise<T>>>;

export function creerRegistreLectures<C extends object, T>(): RegistreLectures<C, T> {
  return new WeakMap<C, Map<string, Promise<T>>>();
}

/**
 * Lance `lire()` ou rejoint la lecture identique déjà en cours.
 *
 * `rejointe` dit à l'appelant s'il reçoit la promesse d'un autre appel : un
 * appelant qui rend un objet mutable doit alors en rendre une COPIE, pour que
 * deux écrans ne partagent jamais la même instance (le comportement d'avant,
 * où chaque appel construisait son propre objet).
 */
export function partagerLectureEnCours<C extends object, T>(
  registre: RegistreLectures<C, T>,
  client: C,
  cle: string,
  lire: () => Promise<T>,
  options: { readonly frais: boolean },
): { readonly promesse: Promise<T>; readonly rejointe: boolean } {
  if (!partageActif()) {
    return { promesse: lire(), rejointe: false };
  }
  let parClient = registre.get(client);
  if (!parClient) {
    parClient = new Map<string, Promise<T>>();
    registre.set(client, parClient);
  }
  const enCours = parClient.get(cle);
  if (enCours && !options.frais) {
    return { promesse: enCours, rejointe: true };
  }
  const promesse = lire();
  parClient.set(cle, promesse);
  const table = parClient;
  const oublier = () => {
    // Une lecture `frais` lancée entre-temps a pu remplacer celle-ci : on ne
    // retire que SA propre entrée.
    if (table.get(cle) === promesse) {
      table.delete(cle);
    }
  };
  promesse.then(oublier, oublier);
  return { promesse, rejointe: false };
}
