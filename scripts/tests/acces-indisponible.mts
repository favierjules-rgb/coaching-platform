/**
 * Harnais — HOTFIX : LE CUL-DE-SAC « ACCÈS MOMENTANÉMENT INDISPONIBLE ».
 *
 * ────────────────────────────────────────────────────────────────────────────
 * LE DÉFAUT REPRODUIT ICI, ET SA CAUSE MESURÉE
 * ────────────────────────────────────────────────────────────────────────────
 * Après la mise en production du lot 2, un utilisateur SANS session tombait sur
 * « Accès momentanément indisponible » au lieu de /connexion, et n'avait plus
 * aucune issue.
 *
 * ⚠️ LA CAUSE N'EST PAS DANS LA LOGIQUE DES GARDES, QUI EST CORRECTE. Elle est
 * dans la FORME de l'erreur que `getUser()` rend quand il n'y a pas de session.
 * Mesuré dans @supabase/auth-js 2.110.0, dist/main/lib/errors.js l.115-118 :
 *
 *     class AuthSessionMissingError extends CustomAuthError {
 *       constructor() {
 *         super('Auth session missing!', 'AuthSessionMissingError', 400, undefined);
 *       }
 *     }
 *
 * `status` vaut 400 et `code` vaut **undefined**. Or `classerEtatSession`
 * cherchait un code connu, n'en trouvait pas, puis déléguait à `classerErreur`
 * qui range tout `status >= 400` autre que 401/403 dans « serveur ». Verdict :
 * `indisponible` — c'est-à-dire « panne de lecture » — pour le cas le plus
 * banal qui soit : personne n'est connecté.
 *
 * Et GoTrueClient.js l.2628 montre que ce n'est pas un jet mais un retour :
 * `return { data: { user: null }, error: new AuthSessionMissingError() }`.
 *
 * ────────────────────────────────────────────────────────────────────────────
 * CE QUE CE BANC MESURE, ET CE QU'IL NE MESURE PAS
 * ────────────────────────────────────────────────────────────────────────────
 * Il exerce la vraie fonction de classement avec la VRAIE erreur du SDK
 * installé — pas une imitation d'erreur écrite à la main, qui aurait pu mentir
 * sur la forme. Pour l'écran et les redirections, il lit le code : ce dépôt n'a
 * pas de moteur de rendu React côté test pour cette page.
 *
 * Lancement : npm run test:acces-indisponible
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { AuthSessionMissingError, AuthApiError } from "@supabase/auth-js";

import { classerEtatSession, decisionGarde, estCodeSessionPerdue } from "../../lib/supabase/etat-session";

let passed = 0;
let failed = 0;
function test(nom: string, fn: () => void): void {
  try {
    fn();
    passed += 1;
    console.log(`ok - ${nom}`);
  } catch (erreur) {
    failed += 1;
    console.error(`ÉCHEC - ${nom}`);
    console.error(erreur);
  }
}

function lire(chemin: string): string {
  return readFileSync(new URL(chemin, import.meta.url), "utf8");
}

/**
 * ⚠️ LES ASSERTIONS NÉGATIVES SE LISENT SUR LE CODE, JAMAIS SUR LA PROSE.
 * Ce dépôt a déjà vu quatre assertions rougir sur le commentaire qui
 * expliquait pourquoi la chose absente était absente.
 */
function sansCommentaires(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .split("\n")
    .filter((l) => !l.trim().startsWith("//"))
    .join("\n");
}

const PAGE = lire("../../app/acces-indisponible/page.tsx");
const CODE_PAGE = sansCommentaires(PAGE);
const ECRAN = lire("../../components/shared/AccessUnavailableContent.tsx");
const CODE_ECRAN = sansCommentaires(ECRAN);
const GUARDS = sansCommentaires(lire("../../lib/supabase/guards.ts"));
const CONNEXION = sansCommentaires(lire("../../app/connexion/page.tsx"));
const PROXY = sansCommentaires(lire("../../proxy.ts"));
const CLASSEUR = sansCommentaires(lire("../../lib/supabase/etat-session.ts"));

/* ════════════════════════════════════════════════════════════════════════
 * I. LA CAUSE RACINE
 * ════════════════════════════════════════════════════════════════════════ */

test("HOTFIX-01 : la forme réelle de l'erreur « pas de session » du SDK installé", () => {
  // SCELLÉ SUR LE SDK. Si une version future donne un `code`, ce contrôle
  // rougit et quelqu'un relira le classement au lieu de le découvrir en
  // production. C'est la seule assertion du banc qui regarde la dépendance.
  const e = new AuthSessionMissingError() as unknown as {
    name: string; status: number; code: unknown; message: string;
  };
  assert.equal(e.name, "AuthSessionMissingError");
  assert.equal(e.status, 400, "status 400 : ce n'est NI un 401 NI un 5xx");
  assert.equal(e.code, undefined, "aucun code : c'est là que le classement dérapait");
  assert.equal(e.message, "Auth session missing!");
  // Et ce code absent n'est évidemment reconnu par aucun code de perte.
  assert.equal(estCodeSessionPerdue(""), false);
});

test("HOTFIX-02 : SESSION ABSENTE — l'erreur du SDK vaut « absente », pas « indisponible »", () => {
  // ⚠️ C'EST LA REPRODUCTION DU BLOCAGE. Avant le correctif, cette assertion
  // rend « indisponible » et l'utilisateur part sur l'écran de panne.
  const etat = classerEtatSession({ user: null, error: new AuthSessionMissingError() });
  assert.equal(etat.etat, "absente", "une session manquante n'est pas une panne de lecture");
  assert.equal(decisionGarde(etat.etat), "connexion", "elle doit mener au formulaire de connexion");
});

test("HOTFIX-03 : …et la même chose lorsque l'erreur est JETÉE plutôt que rendue", () => {
  // `lireSession` attrape aussi les jets : les deux chemins doivent conclure
  // pareil, sans quoi le défaut reviendrait par la porte de derrière.
  let capturee: unknown = null;
  try {
    throw new AuthSessionMissingError();
  } catch (erreur) {
    capturee = erreur;
  }
  assert.equal(classerEtatSession({ user: null, error: capturee }).etat, "absente");
});

/* ════════════════════════════════════════════════════════════════════════
 * II. LES QUATRE ÉTATS, ET CE QU'ILS DÉCIDENT
 * ════════════════════════════════════════════════════════════════════════ */

test("HOTFIX-04 : SESSION VALIDE — l'accès est conservé", () => {
  const etat = classerEtatSession({ user: { id: "u-1" }, error: null });
  assert.equal(etat.etat, "valide");
  assert.equal(decisionGarde(etat.etat), "laisser");
});

test("HOTFIX-05 : SESSION EXPIRÉE — jeton consommé ⇒ reconnexion", () => {
  // La vraie erreur du SDK, pas une imitation : AuthApiError porte bien le code.
  const erreur = new AuthApiError("Invalid Refresh Token: Already Used", 400, "refresh_token_already_used");
  const etat = classerEtatSession({ user: null, error: erreur });
  assert.equal(etat.etat, "expiree");
  assert.equal(etat.etat === "expiree" ? etat.code : null, "refresh_token_already_used");
  assert.equal(decisionGarde(etat.etat), "connexion");
});

test("HOTFIX-06 : ERREUR RÉSEAU TEMPORAIRE — on NE détruit PAS la session", () => {
  const etat = classerEtatSession({ user: null, error: { name: "NetworkError", message: "fetch failed" } });
  assert.equal(etat.etat, "indisponible");
  assert.equal(etat.etat === "indisponible" ? etat.nature : null, "reseau");
  assert.equal(decisionGarde(etat.etat), "indisponible", "surtout pas « connexion » : ce serait une déconnexion");
});

test("HOTFIX-07 : le correctif est ÉTROIT — un 400 inconnu reste une panne", () => {
  // CONTRÔLE DE NON-RÉGRESSION DU CORRECTIF LUI-MÊME. Si le remède avait été
  // « tout 400 vaut absente », une vraie panne déconnecterait les élèves.
  // SESSION-07 de session-persistance.mts dit déjà cela ; on le redit ici
  // parce que c'est précisément la frontière que ce hotfix déplace.
  const etat = classerEtatSession({ user: null, error: { code: "code_jamais_vu", status: 400 } });
  assert.equal(etat.etat, "indisponible");
  const cinqCents = classerEtatSession({ user: null, error: { status: 503, message: "upstream" } });
  assert.equal(cinqCents.etat, "indisponible");
  const nonAutorise = classerEtatSession({ user: null, error: { status: 401, message: "unauthorized" } });
  assert.equal(nonAutorise.etat, "expiree");
});

test("HOTFIX-08 : la reconnaissance se fait sur le NOM, et elle est nommée", () => {
  // Le classeur ne doit pas reconnaître « pas de session » au jugé (par le
  // message, qui est de la prose anglaise susceptible de changer) mais par le
  // nom de classe, qui est l'identité stable que le SDK expose lui-même via
  // `isAuthSessionMissingError`.
  assert.ok(
    /AuthSessionMissingError/.test(CLASSEUR),
    "le classeur doit nommer l'erreur qu'il reconnaît",
  );
  assert.ok(
    !/Auth session missing!/.test(CLASSEUR),
    "il ne doit pas reconnaître l'erreur à son message",
  );
});

/* ════════════════════════════════════════════════════════════════════════
 * III. L'ÉCRAN N'EST PLUS UN CUL-DE-SAC
 * ════════════════════════════════════════════════════════════════════════ */

test("HOTFIX-09 : NOUVELLE TENTATIVE RÉELLE — la page revérifie la session", () => {
  // ⚠️ AVANT LE CORRECTIF, « Réessayer » NE VÉRIFIAIT RIEN. La page était un
  // composant serveur STATIQUE sans aucune lecture : `router.refresh()`
  // rejouait le rendu d'un écran qui ne pose aucune question. Le bouton
  // tournait, puis réaffichait le même mur.
  assert.match(CODE_PAGE, /lireRoleCourant|lireSession/, "la page doit relire la session");
  assert.match(CODE_PAGE, /export const dynamic = "force-dynamic";/,
    "sans rendu dynamique, le réessai rejouerait une page mise en cache");
  assert.match(CODE_ECRAN, /router\.refresh\(\)/, "le réessai doit rejouer la vérification serveur");
});

test("HOTFIX-10 : RETOUR À LA CONNEXION — une issue explicite existe", () => {
  assert.match(CODE_ECRAN, /\/connexion/, "l'écran doit offrir une issue vers la connexion");
  // ⚠️ ET ELLE NE DOIT PAS PASSER PAR UNE PAGE GARDÉE. « Retour à mon profil »
  // renvoyait vers /profil, que la même garde renvoyait aussitôt ici : c'était
  // la boucle. Mesuré sur le code, pas sur le libellé.
  assert.ok(!/href="\/profil"/.test(CODE_ECRAN), "/profil est gardé : il renvoie ici en boucle");
});

test("HOTFIX-11 : l'issue fonctionne MÊME si un cookie de session traîne encore", () => {
  // Cas D : état indéterminé persistant. Si le navigateur garde un cookie que
  // le serveur ne sait pas lire, un simple lien vers /connexion peut laisser
  // l'utilisateur dans le même état. L'issue efface donc la session LOCALE
  // avant de naviguer.
  assert.match(CODE_ECRAN, /signOut\(\s*\{\s*scope:\s*"local"\s*\}\s*\)/,
    "la déconnexion doit être locale : elle doit marcher hors ligne et pendant une panne");
  // Et elle ne doit pas pouvoir échouer en silence au point de bloquer la
  // navigation : la navigation suit quoi qu'il arrive.
  assert.match(CODE_ECRAN, /catch/, "un échec de déconnexion ne doit pas retenir l'utilisateur");
});

test("HOTFIX-12 : NOUVELLE TENTATIVE ÉCHOUÉE — l'écran le dit", () => {
  // ⚠️ AVANT, LE RETOUR VISUEL ÉTAIT UN MINUTEUR AVEUGLE de 4 000 ms : le
  // bouton se rallumait au bout du délai, que la vérification ait réussi,
  // échoué ou jamais eu lieu. Il ne disait donc rien de vrai.
  assert.ok(!/setTimeout/.test(CODE_ECRAN), "plus de minuteur aveugle");
  assert.match(CODE_ECRAN, /useTransition/, "l'attente doit suivre la vraie transition serveur");
  assert.match(CODE_ECRAN, /tentative/i, "un échec répété doit être dit à l'utilisateur");
});

test("HOTFIX-13 : NOUVELLE TENTATIVE RÉUSSIE — l'écran change d'état", () => {
  // Quand la lecture repasse, on ne laisse pas le mur affiché. On ne redirige
  // pas automatiquement non plus : une redirection automatique entre cet écran
  // et une garde encore instable ferait l'aller-retour. L'utilisateur voit que
  // c'est rétabli et repart d'un geste.
  assert.match(CODE_PAGE, /retabli/, "la page doit distinguer l'état rétabli");
  assert.match(CODE_ECRAN, /retabli/, "l'écran doit rendre cet état");
});

/* ════════════════════════════════════════════════════════════════════════
 * IV. AUCUNE BOUCLE
 * ════════════════════════════════════════════════════════════════════════ */

test("HOTFIX-14 : /connexion ne renvoie JAMAIS vers /acces-indisponible", () => {
  assert.ok(!CONNEXION.includes("/acces-indisponible"));
  // Et la page de connexion ne chasse que les sessions PLEINEMENT lues :
  // une lecture en panne doit laisser le formulaire atteignable.
  const redirection = sansCommentaires(lire("../../lib/supabase/login-redirect.ts"));
  assert.match(redirection, /lecture\.etat !== "connu"/, "seul « connu » est redirigé hors du formulaire");
  assert.ok(!redirection.includes("/acces-indisponible"));
});

test("HOTFIX-15 : la page d'indisponibilité ne renvoie que vers /connexion", () => {
  // Elle ne doit pas rediriger vers une page gardée : la garde la renverrait.
  const redirections = [...CODE_PAGE.matchAll(/redirect\("([^"]+)"\)/g)].map((m) => m[1]);
  assert.deepEqual([...new Set(redirections)], ["/connexion"],
    `seule /connexion est une destination sûre, or : ${redirections.join(", ")}`);
});

test("HOTFIX-16 : les gardes gardent leur aiguillage, inchangé", () => {
  // Non-régression du lot 2 : le correctif ne déplace PAS la décision, il
  // corrige l'ÉTAT qu'on lui donne à décider.
  assert.match(GUARDS, /case "absente":\s*\n\s*case "expiree":\s*\n\s*redirect\("\/connexion"\)/);
  assert.match(GUARDS, /case "indisponible":[\s\S]{0,400}redirect\("\/acces-indisponible"\)/);
});

/* ════════════════════════════════════════════════════════════════════════
 * V. LES COOKIES SURVIVENT À UNE PANNE
 * ════════════════════════════════════════════════════════════════════════ */

test("HOTFIX-17 : rien ne supprime de cookie sur le chemin d'une panne", () => {
  // Une panne de lecture ne doit pas coûter la session : c'est toute la raison
  // d'être de l'état « indisponible ».
  assert.ok(!/cookies\.delete|\.delete\(/.test(PROXY), "le proxy ne supprime aucun cookie");
  assert.ok(!/signOut/.test(GUARDS), "aucune garde ne déconnecte sur une panne");
  assert.ok(!/signOut/.test(sansCommentaires(lire("../../lib/supabase/session.ts"))));
  // Et le proxy repose bien les cookies renouvelés sur la réponse.
  assert.match(PROXY, /reponse\.cookies\.set\(/, "les cookies renouvelés doivent être reposés");
});

test("HOTFIX-18 : la déconnexion de l'écran est LOCALE, jamais globale", () => {
  // Une déconnexion globale invaliderait la session sur les AUTRES appareils
  // de l'élève à cause d'un incident sur celui-ci.
  assert.ok(!/scope:\s*"global"/.test(CODE_ECRAN));
});

console.log(`\n${passed} test(s) réussi(s), ${failed} échec(s).`);
if (failed > 0) process.exit(1);
