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
  /** `AuthError.name` — « AuthSessionMissingError », « AuthApiError »… */
  name?: unknown;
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

  /*
   * ⚠️ « PAS DE SESSION » N'EST PAS UNE PANNE — CORRECTIF DU 01/12/2026.
   *
   * Avant ce passage, l'absence pure et simple de session était classée
   * `indisponible`, et la garde envoyait l'utilisateur sur
   * /acces-indisponible au lieu de /connexion. Cet écran n'offrant aucune
   * issue vers le formulaire, il n'en sortait plus. C'est le défaut rapporté
   * en production après la mise en ligne du lot 2.
   *
   * ⚠️ LA CAUSE EST LA FORME DE L'ERREUR, MESURÉE DANS @supabase/auth-js
   * 2.110.0, dist/main/lib/errors.js l.115-118 :
   *
   *     super('Auth session missing!', 'AuthSessionMissingError', 400, undefined)
   *
   * `status` vaut 400 et `code` vaut **undefined**. Aucun code connu à
   * reconnaître, donc, et `classerErreur` range tout `status >= 400` autre
   * que 401 et 403 dans « serveur » — c'est-à-dire « panne ». Le cas le plus
   * banal qui soit, personne n'est connecté, prenait le chemin de l'incident.
   *
   * GoTrueClient.js l.2628 confirme que l'erreur est RENDUE, pas jetée :
   * `return { data: { user: null }, error: new AuthSessionMissingError() }`.
   * `lireSession` attrape aussi les jets, et les deux chemins arrivent ici.
   *
   * ⚠️ POURQUOI LE NOM, ET PAS LE MESSAGE NI LE STATUT.
   *   · le STATUT seul dirait « tout 400 vaut absente » — une vraie panne
   *     déconnecterait alors les élèves, ce que l'état `indisponible` existe
   *     précisément pour éviter ;
   *   · le MESSAGE est de la prose anglaise, susceptible de changer ;
   *   · le NOM est l'identité que le SDK expose lui-même, par son propre
   *     `isAuthSessionMissingError`, qui teste `error.name`.
   *
   * On ne l'importe pas : ce module est PUR, il ne dépend d'aucun SDK. Le
   * contrôle HOTFIX-01 de scripts/tests/acces-indisponible.mts scelle en
   * revanche la forme réelle de l'erreur du paquet installé, et rougira si
   * une version future lui donne un code.
   */
  const nom = typeof e.name === "string" ? e.name : "";
  if (nom === "AuthSessionMissingError") {
    return { etat: "absente" };
  }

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
