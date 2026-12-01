/**
 * LOT 2 — PERSISTANCE DE SESSION ET RESTAURATION DES DONNÉES.
 *
 * Ce fichier éprouve ce qui est éprouvable SANS navigateur et SANS serveur :
 * la classification des états de session, la décision de garde, la règle de
 * relecture au retour au premier plan, et le câblage des fichiers entre eux.
 *
 * ⚠️ CE QU'UNE ASSERTION DE TEXTE NE PROUVE PAS. Les assertions de câblage
 * (§ 5) garantissent que le dispositif n'a pas été débranché ; elles ne
 * prouvent rien du comportement HTTP réel. Celui-là est éprouvé par
 * `scripts/tests/session-cookies-integration.mts`, qui fait tourner un vrai
 * serveur d'authentification local, et par la procédure iPhone du rapport.
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import {
  classerEtatSession,
  decisionGarde,
  estCodeSessionPerdue,
} from "../../lib/supabase/etat-session";
import { doitRejouer, reactionA, SEUIL_FRAICHEUR_MS } from "../../lib/pwa/reprise";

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
 * ⚠️ LES ASSERTIONS NÉGATIVES SE FONT SUR LE CODE, PAS SUR LA PROSE.
 *
 * Défaut mesuré sur ce fichier même, le 30/11/2026 : quatre assertions
 * rougissaient — « getSession ne revalide pas le jeton », « lecture non
 * classée encore présente », deux autres — alors que le code était correct.
 * Les chaînes cherchées se trouvaient dans les COMMENTAIRES qui expliquent
 * précisément pourquoi ces appels ont été retirés. Chercher `getSession(` dans
 * le texte brut d'un fichier qui documente son abandon ne peut que mentir.
 *
 * Même parade que `sansCommentairesSql` dans
 * `scripts/tests/calendrier-contraintes-lot1.mts`. Les blocs `/* … *\/` et les
 * lignes entièrement commentées partent ; un commentaire de fin de ligne
 * subsiste, ce qui est sans effet sur ce qui est cherché ici.
 */
function sansCommentaires(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .split("\n")
    .filter((ligne) => {
      const t = ligne.trim();
      return !t.startsWith("//") && !t.startsWith("*");
    })
    .join("\n");
}

const PROXY = lire("../../proxy.ts");
const SERVEUR = lire("../../lib/supabase/server.ts");
const GARDES = lire("../../lib/supabase/guards.ts");
const AUTH = lire("../../lib/supabase/auth.ts");
const CONNEXION = lire("../../lib/supabase/login-redirect.ts");
const FOURNISSEUR = lire("../../components/auth/SessionProvider.tsx");
const RETOUR = lire("../../hooks/useRetourAuPremierPlan.ts");
const LAYOUT_ELEVE = lire("../../app/(student)/layout.tsx");
const LAYOUT_ADMIN = lire("../../app/admin/layout.tsx");
const ELEVE_COURANT = lire("../../lib/supabase/current-student.ts");

const utilisateur = { id: "u1" };

/* ══════════════════════════════════════════════════════════════════════════
   1. CLASSIFICATION D'UN ÉTAT DE SESSION
   ══════════════════════════════════════════════════════════════════════════ */

test("SESSION-01 : utilisateur rendu sans erreur ⇒ valide", () => {
  const e = classerEtatSession({ user: utilisateur, error: null });
  assert.equal(e.etat, "valide");
  assert.equal(e.etat === "valide" ? e.utilisateur.id : null, "u1");
});

test("SESSION-02 : aucun utilisateur et aucune erreur ⇒ absente, pas une panne", () => {
  assert.equal(classerEtatSession({ user: null, error: null }).etat, "absente");
  assert.equal(classerEtatSession({ user: null }).etat, "absente");
});

test("SESSION-03 : les six codes de session perdue ⇒ expiree", () => {
  /*
   * ⚠️ `refresh_token_already_used` EST LE CODE MESURÉ LE 30/11/2026, quatre
   * fois dans un seul `GET /dashboard`, avant `proxy.ts`. Il doit conduire à
   * une reconnexion propre, pas à un écran de reprise : la session est
   * réellement morte.
   */
  for (const code of [
    "refresh_token_already_used",
    "refresh_token_not_found",
    "refresh_token_revoked",
    "session_expired",
    "session_not_found",
    "bad_jwt",
  ]) {
    assert.ok(estCodeSessionPerdue(code), `${code} doit être reconnu`);
    const e = classerEtatSession({ user: null, error: { code, status: 400 } });
    assert.equal(e.etat, "expiree", `${code} ⇒ expiree`);
    assert.equal(e.etat === "expiree" ? e.code : "", code);
  }
});

test("SESSION-04 : une erreur réseau ⇒ indisponible, JAMAIS expiree", () => {
  /*
   * ⚠️ C'EST LA CORRECTION LA PLUS IMPORTANTE DU LOT. Avant, cette erreur
   * produisait le même `null` qu'une session morte, et renvoyait vers
   * /connexion un élève parfaitement connecté.
   */
  const e = classerEtatSession({ user: null, error: { name: "NetworkError", message: "fetch failed" } });
  assert.equal(e.etat, "indisponible");
  assert.equal(e.etat === "indisponible" ? e.nature : null, "reseau");
});

test("SESSION-05 : un 5xx ⇒ indisponible (serveur), pas une déconnexion", () => {
  const e = classerEtatSession({ user: null, error: { status: 503, message: "upstream" } });
  assert.equal(e.etat, "indisponible");
  assert.equal(e.etat === "indisponible" ? e.nature : null, "serveur");
});

test("SESSION-06 : un 401 sans code connu ⇒ expiree", () => {
  const e = classerEtatSession({ user: null, error: { status: 401, message: "unauthorized" } });
  assert.equal(e.etat, "expiree");
});

test("SESSION-07 : un code INCONNU ne déconnecte pas", () => {
  /*
   * ⚠️ CONTRE-ÉPREUVE DE LA LISTE NOMMÉE. Si la liste était remplacée par un
   * joker du genre « tout code contenant `token` », ce cas deviendrait
   * `expiree` et le test rougirait. C'est ce qui interdit d'élargir la liste
   * sans y penser.
   */
  const e = classerEtatSession({ user: null, error: { code: "code_jamais_vu", status: 400 } });
  assert.equal(e.etat, "indisponible");
  assert.ok(!estCodeSessionPerdue("code_jamais_vu"));
});

/* ══════════════════════════════════════════════════════════════════════════
   2. DÉCISION DE GARDE — TROIS ISSUES, PLUS UNE SEULE
   ══════════════════════════════════════════════════════════════════════════ */

test("GARDE-01 : les quatre états mènent aux trois bonnes issues", () => {
  assert.equal(decisionGarde("valide"), "laisser");
  assert.equal(decisionGarde("absente"), "connexion");
  assert.equal(decisionGarde("expiree"), "connexion");
  assert.equal(decisionGarde("indisponible"), "indisponible");
});

test("GARDE-02 : « indisponible » ne laisse jamais passer", () => {
  // Une panne de lecture ne doit pas ouvrir une porte — même principe que
  // `shouldSkipGuards()` en production (audit M-4).
  assert.notEqual(decisionGarde("indisponible"), "laisser");
});

/* ══════════════════════════════════════════════════════════════════════════
   3. QUAND REJOUER UNE LECTURE
   ══════════════════════════════════════════════════════════════════════════ */

const base = {
  signal: "visibilite" as const,
  maintenantMs: 1_000_000,
  dernierAppelMs: null as number | null,
  enCours: false,
  enLigne: true,
  visible: true,
};

test("REPRISE-01 : premier retour visible ⇒ on rejoue", () => {
  assert.equal(doitRejouer(base), true);
});

test("REPRISE-02 : le verrou interdit une seconde relecture simultanée", () => {
  // « Plusieurs gestes rapides ⇒ une seule actualisation active » : sortir du
  // métro déclenche `online`, `visibilitychange` et un remontage dans la même
  // seconde.
  assert.equal(doitRejouer({ ...base, enCours: true }), false);
  assert.equal(doitRejouer({ ...base, signal: "online", enCours: true }), false);
  assert.equal(doitRejouer({ ...base, signal: "montage", enCours: true }), false);
});

test("REPRISE-03 : hors ligne, on ne rejoue RIEN", () => {
  // Une charge RSC sans réseau fait apparaître `app/error.tsx` : défaut
  // constaté le 10/08/2026 (`lib/pwa/navigation-document.ts`).
  for (const signal of ["montage", "visibilite", "pageshow", "online"] as const) {
    assert.equal(doitRejouer({ ...base, signal, enLigne: false }), false, signal);
  }
});

test("REPRISE-04 : un passage en arrière-plan n'est pas un retour", () => {
  assert.equal(doitRejouer({ ...base, signal: "visibilite", visible: false }), false);
  // ... mais `pageshow` et `online` restent valables, la visibilité n'étant
  // pas leur critère.
  assert.equal(doitRejouer({ ...base, signal: "pageshow", visible: false }), true);
});

test("REPRISE-05 : le seuil de fraîcheur évite un aller-retour par bascule", () => {
  const recent = { ...base, dernierAppelMs: base.maintenantMs - 1_000 };
  assert.equal(doitRejouer(recent), false);
  const ancien = { ...base, dernierAppelMs: base.maintenantMs - (SEUIL_FRAICHEUR_MS + 1) };
  assert.equal(doitRejouer(ancien), true);
  // Pile sur le seuil : on rejoue (comparaison >=).
  assert.equal(doitRejouer({ ...base, dernierAppelMs: base.maintenantMs - SEUIL_FRAICHEUR_MS }), true);
});

test("REPRISE-06 : le montage ignore le seuil", () => {
  // Un composant qui vient d'être monté n'a, par définition, rien lu — même si
  // un autre composant a lu il y a une seconde.
  assert.equal(doitRejouer({ ...base, signal: "montage", dernierAppelMs: base.maintenantMs - 10 }), true);
});

test("REPRISE-07 : un seuil explicite remplace le seuil par défaut", () => {
  assert.equal(doitRejouer({ ...base, dernierAppelMs: base.maintenantMs - 100, seuilMs: 50 }), true);
  assert.equal(doitRejouer({ ...base, dernierAppelMs: base.maintenantMs - 100, seuilMs: 5_000 }), false);
});

/* ══════════════════════════════════════════════════════════════════════════
   4. RÉACTION AUX ÉVÉNEMENTS D'AUTHENTIFICATION
   ══════════════════════════════════════════════════════════════════════════ */

test("AUTH-EVT-01 : TOKEN_REFRESHED avec un jeton NOUVEAU ⇒ rafraîchir", () => {
  assert.equal(reactionA("TOKEN_REFRESHED", false), "rafraichir");
});

test("AUTH-EVT-02 : TOKEN_REFRESHED avec le MÊME jeton ⇒ ignorer (anti-boucle)", () => {
  assert.equal(reactionA("TOKEN_REFRESHED", true), "ignorer");
});

test("AUTH-EVT-03 : SIGNED_OUT ⇒ déconnecter", () => {
  assert.equal(reactionA("SIGNED_OUT", false), "deconnecter");
  assert.equal(reactionA("SIGNED_OUT", true), "deconnecter");
});

test("AUTH-EVT-04 : les autres événements ne déclenchent RIEN", () => {
  // `INITIAL_SESSION` arrive quand l'arbre serveur vient d'être rendu ;
  // `SIGNED_IN` est déjà traité par LoginForm (refresh puis push).
  for (const evenement of ["INITIAL_SESSION", "SIGNED_IN", "USER_UPDATED", "PASSWORD_RECOVERY"]) {
    assert.equal(reactionA(evenement, false), "ignorer", evenement);
  }
});

/* ══════════════════════════════════════════════════════════════════════════
   5. CÂBLAGE — LE DISPOSITIF EST-IL BRANCHÉ ?
   ══════════════════════════════════════════════════════════════════════════ */

test("CABLAGE-01 : proxy.ts existe, s'appelle `proxy`, et porte un matcher constant", () => {
  // Next.js 16.2.12 : `PROXY_FILENAME = 'proxy'`, et `middleware` est déprécié.
  assert.match(PROXY, /export async function proxy\(request: NextRequest\)/);
  assert.match(PROXY, /export const config = \{\s*matcher: \[/);
  assert.ok(!/matcher: \[\s*[a-zA-Z_$]/.test(PROXY), "le matcher doit être une constante littérale");
  assert.ok(
    !sansCommentaires(PROXY).includes("runtime:"),
    "l'option runtime est interdite dans un fichier proxy",
  );
});

test("CABLAGE-02 : le proxy écrit sur la REQUÊTE puis sur la RÉPONSE", () => {
  /*
   * ⚠️ LES DEUX, ET DANS CET ORDRE. `request.cookies.set` sert le rendu EN
   * COURS — c'est ce qui supprime la tempête de renouvellements concurrents
   * mesurée. `response.cookies.set` sert la requête SUIVANTE.
   */
  const posRequete = PROXY.indexOf("request.cookies.set(name, value)");
  const posReponse = PROXY.indexOf("reponse.cookies.set(name, value, options)");
  assert.ok(posRequete > 0, "écriture sur la requête absente");
  assert.ok(posReponse > posRequete, "écriture sur la réponse absente ou avant celle de la requête");
  assert.match(PROXY, /reponse = NextResponse\.next\(\{ request \}\)/);
});

test("CABLAGE-03 : le proxy ne redirige pas et ne peut pas faire tomber le site", () => {
  const proxyCode = sansCommentaires(PROXY);
  assert.ok(!/\bredirect\(/.test(proxyCode), "le proxy ne doit pas décider d'un accès");
  assert.ok(!proxyCode.includes("NextResponse.redirect"), "aucune redirection");
  assert.match(PROXY, /try \{[\s\S]*await supabase\.auth\.getUser\(\)[\s\S]*\} catch \{/);
});

test("CABLAGE-04 : `getUser()` et jamais `getSession()` côté serveur", () => {
  // « Never trust supabase.auth.getSession() inside server code » — doc Supabase.
  assert.ok(PROXY.includes("supabase.auth.getUser()"));
  assert.ok(!sansCommentaires(PROXY).includes("getSession("), "getSession ne revalide pas le jeton");
  assert.ok(!sansCommentaires(lire("../../lib/supabase/session.ts")).includes("getSession("));
});

test("CABLAGE-05 : le client serveur est mémoïsé PAR REQUÊTE", () => {
  // Corrige le renouvellement concurrent : un seul GoTrueClient par requête.
  assert.match(SERVEUR, /import \{ cache \} from "react";/);
  assert.match(SERVEUR, /export const createSupabaseServerClient = cache\(async \(\) => \{/);
  assert.ok(!/let client|globalThis/.test(sansCommentaires(SERVEUR)), "aucune mémoïsation globale");
});

test("CABLAGE-06 : le `catch` de setAll est explicitement adossé à proxy.ts", () => {
  /*
   * ⚠️ CE TEST LIE LES DEUX FICHIERS, ET C'EST SON OBJET. La documentation
   * Supabase n'autorise à ignorer cet échec que « if you have a proxy
   * refreshing user sessions ». Supprimer proxy.ts en gardant le catch
   * rouvrirait le défaut en silence.
   */
  assert.match(SERVEUR, /proxy\.ts/);
  assert.match(SERVEUR, /lecture seule/i);
});

test("CABLAGE-07 : les gardes ne lisent plus un rôle non classé", () => {
  const gardesCode = sansCommentaires(GARDES);
  assert.ok(!gardesCode.includes("getCurrentUserRole()"), "lecture non classée encore présente");
  assert.ok(!gardesCode.includes("getCurrentUser()"), "lecture non classée encore présente");
  assert.match(GARDES, /async function exigerSession\(\)/);
  assert.equal((GARDES.match(/const verdict = await exigerSession\(\);/g) ?? []).length, 7);
});

test("CABLAGE-08 : « indisponible » mène à /acces-indisponible, pas à /connexion", () => {
  const debut = GARDES.indexOf("async function exigerSession()");
  const corps = GARDES.slice(debut, GARDES.indexOf("export async function requireAuth"));
  assert.match(corps, /case "absente":\s*case "expiree":\s*redirect\("\/connexion"\)/);
  assert.match(corps, /case "indisponible":[\s\S]{0,400}redirect\("\/acces-indisponible"\)/);
  assert.match(corps, /console\.error/, "une panne répétée doit être visible côté serveur");
});

test("CABLAGE-09 : les lectures classées existent et sont employées", () => {
  assert.match(AUTH, /export async function lireRoleCourant\(\)/);
  assert.match(AUTH, /export type LectureRole/);
  assert.match(ELEVE_COURANT, /export async function lireIdentifiantEleveCourant\(/);
  assert.match(ELEVE_COURANT, /export async function lireProfilEleveCourant\(/);
  // Et le profil élève passe bien par la version classée.
  const PROFIL = lire("../../hooks/useSupabaseStudentProfile.ts");
  assert.match(PROFIL, /lireProfilEleveCourant\(supabase\)/);
  assert.ok(
    !sansCommentaires(PROFIL).includes("getCurrentStudentProfile(supabase)"),
    "lecture non classée encore employée",
  );
});

test("CABLAGE-10 : /connexion redirige un utilisateur connu, et seulement lui", () => {
  assert.match(CONNEXION, /lireRoleCourant\(\)/);
  assert.match(CONNEXION, /if \(lecture\.etat !== "connu"\) \{\s*return;/);
  // ⚠️ Et il ne doit PAS rediriger vers l'écran de reprise : le formulaire
  // doit rester atteignable quand on ne sait pas.
  assert.ok(!sansCommentaires(CONNEXION).includes("/acces-indisponible"));
});

test("CABLAGE-11 : UN SEUL onAuthStateChange dans tout le projet", () => {
  const fournisseurCode = sansCommentaires(FOURNISSEUR);
  assert.equal((fournisseurCode.match(/onAuthStateChange/g) ?? []).length, 1);
  // Et nulle part ailleurs : un second écouteur ailleurs rendrait ce compte faux.
  assert.equal(
    (sansCommentaires(lire("../../hooks/useRetourAuPremierPlan.ts")).match(/onAuthStateChange/g) ?? []).length,
    0,
  );
  assert.match(FOURNISSEUR, /data\.subscription\.unsubscribe\(\)/, "désabonnement obligatoire");
});

test("CABLAGE-12 : le fournisseur est monté dans les DEUX espaces", () => {
  for (const [nom, layout] of [
    ["élève", LAYOUT_ELEVE],
    ["admin", LAYOUT_ADMIN],
  ] as const) {
    assert.match(layout, /<SessionProvider>/, `espace ${nom} : fournisseur absent`);
    assert.match(layout, /<\/SessionProvider>/, `espace ${nom} : fermeture absente`);
    assert.match(layout, /from "@\/components\/auth\/SessionProvider"/, `espace ${nom} : import absent`);
  }
});

test("CABLAGE-13 : les TROIS signaux de retour sont écoutés, et désinscrits", () => {
  for (const evenement of ["visibilitychange", "pageshow", "online"]) {
    assert.match(RETOUR, new RegExp(`addEventListener\\("${evenement}"`), `${evenement} non écouté`);
    assert.match(RETOUR, new RegExp(`removeEventListener\\("${evenement}"`), `${evenement} non désinscrit`);
  }
  // ⚠️ `pageshow` est le signal qui manquait : zéro occurrence dans le projet
  // avant ce lot.
  assert.match(RETOUR, /cache de navigation/i);
});

test("CABLAGE-14 : le verrou du retour est une référence, pas un état React", () => {
  // Deux signaux arrivent dans la même milliseconde, avant tout rendu.
  assert.match(RETOUR, /const enCours = useRef\(false\)/);
  assert.ok(!/useState\(false\)[\s\S]{0,80}enCours/.test(RETOUR));
});

console.log(`\n${passed} test(s) réussi(s), ${failed} échec(s).`);
if (failed > 0) process.exit(1);
