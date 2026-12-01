/**
 * QUAND REJOUER UNE LECTURE AU RETOUR DANS L'APPLICATION — ET QUAND SE TAIRE.
 *
 * ════════════════════════════════════════════════════════════════════════
 * LE DÉFAUT QUE CE MODULE FERME
 * ════════════════════════════════════════════════════════════════════════
 * Relevé le 30/11/2026 : 61 hooks lisent Supabase, et leur chargement est
 * systématiquement un `useEffect(…, [])` — il ne se rejoue JAMAIS. Trois
 * seulement écoutent `visibilitychange`. Au retour d'arrière-plan, l'écran
 * gardait donc l'état qu'il avait au moment du montage, panne comprise.
 *
 * ════════════════════════════════════════════════════════════════════════
 * TROIS SIGNAUX, PARCE QU'AUCUN N'EST FIABLE SEUL
 * ════════════════════════════════════════════════════════════════════════
 * `hooks/useSynchronisation.ts` (l. 34-45) l'a déjà mesuré pour la
 * synchronisation hors ligne : « `online` seul ne suffit pas : iOS ne l'émet
 * pas toujours au retour d'un tunnel ». `visibilitychange` rattrape le retour
 * d'arrière-plan ; `pageshow` rattrape la restauration depuis le cache de
 * navigation de Safari, qui ne remonte AUCUN composant.
 *
 * ⚠️ ET CE CHOIX EST AUSSI UN AVEU : le comportement exact de `pageshow` et de
 * `visibilitychange` en PWA installée sur iOS n'a PAS pu être mesuré
 * (Chromium seul disponible ; `Page.setWebLifecycleState` et
 * `Emulation.setVisibilityOverride` n'émettent rien d'exploitable). Les trois
 * signaux sont combinés parce qu'on ne sait pas lequel arrivera, pas parce
 * qu'on a vérifié qu'ils arrivent tous.
 *
 * ════════════════════════════════════════════════════════════════════════
 * MODULE PUR : AUCUN DOM
 * ════════════════════════════════════════════════════════════════════════
 * `scripts/tests/session-persistance.mts` l'éprouve sans navigateur. Le hook
 * `hooks/useRetourAuPremierPlan.ts` ne fait que brancher les écouteurs.
 */

/** Ce qui peut déclencher une relecture. */
export type SignalReprise = "montage" | "visibilite" | "pageshow" | "online";

/** Seuil par défaut : deux retours dans la même minute ne relisent qu'une fois. */
export const SEUIL_FRAICHEUR_MS = 30_000;

export interface ObservationReprise {
  signal: SignalReprise;
  maintenantMs: number;
  /** `null` si aucune lecture n'a encore eu lieu. */
  dernierAppelMs: number | null;
  /** Une relecture est-elle déjà en vol ? */
  enCours: boolean;
  enLigne: boolean;
  /** `document.visibilityState === "visible"` au moment du signal. */
  visible: boolean;
  seuilMs?: number;
}

/**
 * ⚠️ L'ORDRE DES REFUS EST LA RÈGLE, ET CHAQUE REFUS A SA RAISON.
 *
 *   1. verrou — « plusieurs gestes rapides » et une rafale de signaux (sortir
 *      du métro déclenche facilement `online`, `visibilitychange` et un
 *      remontage dans la même seconde) ne doivent produire qu'une relecture.
 *      C'est le verrou de `synchroniser()` repris, pas réinventé.
 *   2. hors ligne — RIEN n'est rejoué sans réseau. Une charge RSC sans réseau
 *      fait apparaître `app/error.tsx` : défaut constaté le 10/08/2026, écrit
 *      dans `lib/pwa/navigation-document.ts`. Mieux vaut un écran figé qu'un
 *      écran d'erreur.
 *   3. pas visible — un `visibilitychange` vers `hidden` n'est pas un retour.
 *   4. seuil de fraîcheur — ne pas payer un aller-retour serveur à chaque
 *      bascule d'application.
 *
 * Le signal `montage` ignore le seuil : un composant qui vient d'être monté
 * n'a, par définition, rien lu.
 */
export function doitRejouer(o: ObservationReprise): boolean {
  if (o.enCours) return false;
  if (!o.enLigne) return false;
  if (o.signal === "visibilite" && !o.visible) return false;
  if (o.signal === "montage") return true;
  if (o.dernierAppelMs === null) return true;
  const seuil = o.seuilMs ?? SEUIL_FRAICHEUR_MS;
  return o.maintenantMs - o.dernierAppelMs >= seuil;
}

/**
 * Faut-il relancer le rendu serveur après un événement d'authentification ?
 *
 * ⚠️ DEUX ÉVÉNEMENTS, PAS CINQ — ET C'EST CE QUI ÉVITE LA BOUCLE.
 * `INITIAL_SESSION` arrive au montage, quand l'arbre serveur vient justement
 * d'être rendu : le rafraîchir serait un aller-retour pour rien.
 * `SIGNED_IN` est déjà traité par `components/auth/LoginForm.tsx`, qui
 * enchaîne `router.refresh()` puis `router.push()` ; agir ici aussi
 * provoquerait une double navigation. `USER_UPDATED` ne change pas la session.
 *
 * `TOKEN_REFRESHED` est LE cas qui manquait : le cookie vient d'être réécrit
 * côté navigateur, et l'arbre rendu par le serveur porte encore l'ancien état.
 * Sans ce rafraîchissement, le profil restait vide jusqu'au rechargement.
 */
export type EvenementAuth =
  | "INITIAL_SESSION"
  | "SIGNED_IN"
  | "SIGNED_OUT"
  | "TOKEN_REFRESHED"
  | "USER_UPDATED"
  | "PASSWORD_RECOVERY"
  | "MFA_CHALLENGE_VERIFIED";

export type ReactionAuth = "ignorer" | "rafraichir" | "deconnecter";

export function reactionA(evenement: string, jetonInchange: boolean): ReactionAuth {
  if (evenement === "SIGNED_OUT") return "deconnecter";
  if (evenement === "TOKEN_REFRESHED") {
    // ⚠️ UN JETON IDENTIQUE N'EST PAS UN RENOUVELLEMENT. `auth-js` peut émettre
    // l'événement sans que le jeton ait changé ; rafraîchir alors enchaînerait
    // des rendus serveur sans raison.
    return jetonInchange ? "ignorer" : "rafraichir";
  }
  return "ignorer";
}
