/**
 * L'ÉTAT D'UNE SESSION, CLASSÉ — ET POURQUOI `null` NE SUFFISAIT PAS.
 *
 * ════════════════════════════════════════════════════════════════════════
 * LE DÉFAUT QUE CE MODULE FERME
 * ════════════════════════════════════════════════════════════════════════
 * `getCurrentUser()`, `getProfileByUserId()` et `getCurrentStudentId()`
 * rendaient `null` dans quatre situations qui n'ont rien à voir :
 *
 *   1. personne n'est connecté ;
 *   2. le jeton a expiré et n'a pas pu être renouvelé ;
 *   3. le réseau n'a pas répondu ;
 *   4. la ligne demandée n'existe pas.
 *
 * Les gardes traitaient les quatre comme « pas de session » : une coupure
 * réseau d'une seconde renvoyait donc vers /connexion un élève parfaitement
 * connecté, et une page affichait « aucune donnée » là où la bonne réponse
 * était « on n'a pas pu savoir ».
 *
 * ════════════════════════════════════════════════════════════════════════
 * CE MODULE EST PUR, ET C'EST VOULU
 * ════════════════════════════════════════════════════════════════════════
 * Aucun import de `next/headers`, aucun `server-only` : il est éprouvable
 * par `scripts/tests/session-persistance.mts` sans environnement serveur ni
 * navigateur. La lecture réelle vit dans `lib/supabase/session.ts`.
 *
 * ⚠️ LA CLASSIFICATION DES ERREURS N'EST PAS RÉÉCRITE ICI. `classerErreur()`
 * de `lib/offline/source-donnees.ts` distingue déjà réseau / auth /
 * autorisation / serveur à partir du statut HTTP, du code PostgREST et des
 * signaux de transport. Ce module ne fait qu'ajouter les codes propres à
 * l'authentification, que `classerErreur` ne connaît pas.
 */

import { classerErreur, type NatureErreur } from "@/lib/offline/source-donnees";

/**
 * Les codes d'erreur de GoTrue qui signifient « cette session est perdue, il
 * faut se reconnecter » — par opposition à « on n'a pas réussi à demander ».
 *
 * ⚠️ `refresh_token_already_used` EST MESURÉ, PAS SUPPOSÉ. C'est le code que
 * le projet produisait en boucle avant `proxy.ts` : le jeton renouvelé n'étant
 * jamais réécrit dans le cookie, le suivant présentait un jeton déjà consommé.
 * Relevé le 30/11/2026 sur `GET /dashboard`, quatre fois dans une seule
 * requête.
 */
export type CodeSessionPerdue =
  | "refresh_token_already_used"
  | "refresh_token_not_found"
  | "refresh_token_revoked"
  | "session_expired"
  | "session_not_found"
  | "bad_jwt";

/**
 * Liste NOMMÉE, jamais un joker : un code inconnu ne doit pas déconnecter par
 * défaut, il doit tomber dans « indisponible ». Le `satisfies` oblige le
 * compilateur à vérifier que la liste et le type ne divergent pas.
 */
const SESSION_PERDUE = {
  refresh_token_already_used: true,
  refresh_token_not_found: true,
  refresh_token_revoked: true,
  session_expired: true,
  session_not_found: true,
  bad_jwt: true,
} satisfies Record<CodeSessionPerdue, true>;

export function estCodeSessionPerdue(code: string): code is CodeSessionPerdue {
  return Object.prototype.hasOwnProperty.call(SESSION_PERDUE, code);
}

/**
 * Les quatre états possibles d'une lecture de session.
 *
 * - `valide`        : un utilisateur authentifié, vérifié auprès du serveur.
 * - `absente`       : personne n'est connecté. C'est une réponse, pas un échec.
 * - `expiree`       : la session a existé et ne vaut plus rien → reconnexion.
 * - `indisponible`  : on n'a pas pu savoir. La session peut être parfaitement
 *                     valide ; la détruire serait une faute.
 */
export type EtatSession<U> =
  | { etat: "valide"; utilisateur: U }
  | { etat: "absente" }
  | { etat: "expiree"; code: string }
  | { etat: "indisponible"; nature: NatureErreur };

interface ErreurAuthObservee {
  code?: unknown;
  status?: unknown;
  message?: unknown;
}

/**
 * Classe le résultat d'un `auth.getUser()`.
 *
 * ⚠️ L'ORDRE DES CONTRÔLES EST LA RÈGLE MÉTIER. Un code d'authentification
 * connu tranche avant toute classification générique : sans cela,
 * `refresh_token_already_used` (statut 400) serait rangé en « serveur » par
 * `classerErreur`, donc en « indisponible », et l'élève resterait bloqué sur
 * une session morte sans jamais être invité à se reconnecter.
 */
export function classerEtatSession<U>(lecture: {
  user: U | null | undefined;
  error?: unknown;
}): EtatSession<U> {
  const { user, error } = lecture;

  if (error === null || error === undefined) {
    return user ? { etat: "valide", utilisateur: user } : { etat: "absente" };
  }

  const e = error as ErreurAuthObservee;
  const code = typeof e.code === "string" ? e.code : "";
  if (estCodeSessionPerdue(code)) {
    return { etat: "expiree", code };
  }

  const nature = classerErreur(error);
  // Un 401 sans code connu reste un refus du serveur d'authentification : la
  // session ne vaut plus rien. Tout le reste — réseau, 5xx, inconnu — est une
  // ABSENCE DE VERDICT, et ne doit jamais déconnecter.
  if (nature === "auth") {
    return { etat: "expiree", code: code || "auth" };
  }
  return { etat: "indisponible", nature };
}

/** Ce qu'une garde de page doit faire d'un état de session. */
export type DecisionGarde = "laisser" | "connexion" | "indisponible";

/**
 * ⚠️ « INDISPONIBLE » NE LAISSE PAS PASSER, ET NE DÉCONNECTE PAS NON PLUS.
 * Laisser passer ouvrirait une porte sur une panne de lecture — exactement ce
 * que l'audit M-4 reproche au mode mock en production. Rediriger vers
 * /connexion détruirait une session valide. Le troisième écran existe déjà :
 * `/acces-indisponible`, que `destinationRefusAcces` emploie déjà pour le
 * verdict « indéterminé » de l'accès Stripe.
 */
export function decisionGarde(etat: EtatSession<unknown>["etat"]): DecisionGarde {
  switch (etat) {
    case "valide":
      return "laisser";
    case "absente":
    case "expiree":
      return "connexion";
    case "indisponible":
      return "indisponible";
    default: {
      // Exhaustivité confiée au compilateur : un état nouveau ne peut pas
      // passer ici sans décision.
      const jamais: never = etat;
      return jamais;
    }
  }
}
