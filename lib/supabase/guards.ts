import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { redirect } from "next/navigation";
import { requireStaffForStudent } from "@/lib/api/authz";

import { lireRoleCourant, type LectureRole } from "@/lib/supabase/auth";
import { isMockModeAllowed, isSupabaseConfigured } from "@/lib/supabase/env";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getCurrentStudentId } from "@/lib/supabase/current-student";
import { getOnboardingCompleted } from "@/lib/supabase/onboarding";
import { getStudentAccessStatus } from "@/lib/supabase/student-access";
import { destinationRefusAcces } from "@/lib/stripe/access-status";
import type { Database } from "@/types/supabase";

/**
 * `access_type` de la fiche élève (chantier module Programmation, étape 6) —
 * "coaching" (défaut) ou "programme_seul" (compte auto-créé après achat/
 * réclamation d'un programme public, accès restreint à /entrainement
 * uniquement). Lecture minimale (une seule colonne), pas de dépendance vers
 * lib/supabase/students.ts pour éviter d'alourdir chaque guard.
 */
async function getStudentAccessType(
  supabase: SupabaseClient<Database>,
  studentId: string,
): Promise<"coaching" | "programme_seul"> {
  const { data } = await supabase.from("students").select("access_type").eq("id", studentId).maybeSingle();
  return data?.access_type ?? "coaching";
}

/**
 * Guards à appeler en tête d'un layout/page Server Component protégé.
 *
 * Hors production, si Supabase n'est pas configuré, les guards deviennent
 * des no-op : le mode mock/localStorage reste utilisable en développement.
 *
 * En PRODUCTION, ce repli n'existe plus (audit de sécurité, juillet 2026,
 * point M-4) : une configuration absente refuse l'accès au lieu de
 * l'ouvrir. Une variable d'environnement oubliée lors d'un déploiement
 * provoquait sinon l'ouverture complète de l'espace administrateur —
 * l'échec doit fermer la porte, jamais l'ouvrir.
 */

/**
 * `true` si le guard doit laisser passer sans vérifier (mock local), `false`
 * s'il doit poursuivre les contrôles. En production avec une configuration
 * absente, redirige plutôt que de rendre la main.
 */
function shouldSkipGuards(): boolean {
  if (isSupabaseConfigured()) return false;
  if (isMockModeAllowed()) return true;
  // Production sans Supabase : panne de configuration, on refuse.
  console.error("[Guards] Supabase non configuré en production : accès refusé (fail-closed).");
  redirect("/acces-refuse");
}

/**
 * LA SESSION, EXIGÉE — AVEC TROIS ISSUES, PLUS UNE SEULE.
 *
 * ════════════════════════════════════════════════════════════════════════
 * LE DÉFAUT QUE CE PASSAGE OBLIGÉ FERME
 * ════════════════════════════════════════════════════════════════════════
 * Les gardes lisaient `getCurrentUser()` / `getCurrentUserRole()`, qui rendent
 * `null` indifféremment pour « nul n'est connecté », « le jeton a expiré » et
 * « le réseau n'a pas répondu ». Une coupure d'une seconde renvoyait donc vers
 * /connexion un élève parfaitement connecté — et, le cookie étant par ailleurs
 * mort (voir `proxy.ts`), /connexion lui-même ne le redirigeait plus : il
 * restait devant le formulaire.
 *
 * Désormais :
 *   • `absente` / `expiree`  → /connexion. La session n'existe pas ou ne vaut
 *     plus rien : la reconnexion est la bonne réponse.
 *   • `indisponible`         → /acces-indisponible, SANS détruire la session.
 *     L'écran existe déjà et dit « Accès momentanément indisponible » ;
 *     `destinationRefusAcces` l'emploie déjà pour le verdict « indéterminé ».
 *   • `connu` / `sans_profil` → la garde appelante décide, comme avant.
 *
 * ⚠️ « INDISPONIBLE » NE LAISSE PAS PASSER. Une panne de lecture ne doit pas
 * ouvrir une porte — c'est le même principe que `shouldSkipGuards()` en
 * production (audit M-4), et la même forme que `interdireCollaborateur()` avec
 * son verdict « indisponible ».
 */
async function exigerSession(): Promise<Extract<LectureRole, { etat: "connu" | "sans_profil" }>> {
  const lecture = await lireRoleCourant();
  switch (lecture.etat) {
    case "connu":
    case "sans_profil":
      return lecture;
    case "absente":
    case "expiree":
      redirect("/connexion");
    case "indisponible":
      // Journalisé : une panne de lecture répétée doit être visible côté
      // serveur, pas seulement devinée depuis l'écran de l'utilisateur.
      console.error(`[Guards] session illisible (${lecture.nature}) : écran de reprise.`);
      redirect("/acces-indisponible");
    default: {
      const jamais: never = lecture;
      return jamais;
    }
  }
}

/**
 * Élève connecté requis. Redirige vers /connexion si personne n'est connecté,
 * et vers /acces-indisponible si la session n'a pas pu être lue — jamais vers
 * /connexion dans ce second cas, qui détruirait une session valide.
 */
export async function requireAuth(): Promise<void> {
  if (shouldSkipGuards()) {
    return;
  }
  await exigerSession();
}

/**
 * Espace admin : rôle admin ou coach requis. Un student authentifié est
 * redirigé vers /acces-refuse plutôt que /connexion (il est bien connecté,
 * juste pas autorisé ici) ; un compte sans profil (rôle inconnu) est
 * traité comme non autorisé, jamais laissé passer par défaut.
 */
export async function requireAdminOrCoach(): Promise<void> {
  if (shouldSkipGuards()) {
    return;
  }
  await requireAuth();
  const verdict = await exigerSession();
  const role = verdict.etat === "connu" ? verdict.role : null;
  if (role !== "admin" && role !== "coach") {
    redirect("/acces-refuse");
  }
}

/**
 * RUBRIQUES GLOBALES INTERDITES AUX COLLABORATEURS — Paiements, Emails,
 * Notifications.
 *
 * ════════════════════════════════════════════════════════════════════════
 * POURQUOI UNE GARDE DE PLUS, ET POURQUOI ICI
 * ════════════════════════════════════════════════════════════════════════
 * La navigation masque déjà ces trois sections à un collaborateur
 * (`CATEGORIES_PAR_SECTION_ADMIN` les déclare sans catégorie, donc jamais
 * visibles). Mais un lien masqué n'est pas une interdiction : l'URL reste
 * tapable. Cette garde ferme l'accès DIRECT, côté serveur, avant tout rendu.
 *
 * ⚠️ ELLE NE REMPLACE NI LA RLS NI LES GARDES D'API, ELLE LES COMPLÈTE. Les
 * routes de ces rubriques passent par `requireStaff()`, qui refuse un
 * collaborateur en 403, et la base refuse déjà les tables concernées. Cette
 * redirection évite seulement d'afficher un écran dont chaque requête
 * échouerait — et de laisser croire que la rubrique existe pour lui.
 *
 * ⚠️ AUCUNE CATÉGORIE NE PEUT LA ROUVRIR, ET C'EST LE POINT. Le refus porte
 * sur le RÔLE, pas sur une permission : il n'existe aucun réglage de
 * `collaborateur_permissions` qui rende ces rubriques à un collaborateur, et
 * aucune catégorie nouvelle ne doit être créée pour le faire.
 *
 * ⚠️ FAIL-CLOSED. Si le client service role manque, le verdict est inconnu :
 * on refuse. Une panne de configuration ne peut pas ouvrir une porte — même
 * principe que `shouldSkipGuards()` en production.
 */
export async function interdireCollaborateur(): Promise<void> {
  if (shouldSkipGuards()) {
    return;
  }
  const { estCollaborateurConnecte } = await import("@/lib/api/authz");
  const verdict = await estCollaborateurConnecte();
  if (verdict === "indisponible") {
    console.error("[Guards] rôle staff indéterminable : rubrique globale refusée (fail-closed).");
    redirect("/acces-refuse");
  }
  if (verdict) {
    redirect("/acces-refuse");
  }
}

/**
 * Espace strictement ADMIN — plus étroit que `requireAdminOrCoach`.
 *
 * ⚠️ POURQUOI UNE SECONDE GARDE, ALORS QUE `/admin` EST DÉJÀ GARDÉ. Toute la
 * section admin est ouverte aux coachs, et c'est voulu pour presque tout. Mais
 * certaines données sont GLOBALES à l'application — partagées par tous les
 * élèves de tous les coachs — et leur administration n'appartient qu'à l'admin.
 * Les prix estimatifs (COURSES C3) en sont le premier cas.
 *
 * ⚠️ CETTE GARDE NE REMPLACE PAS LA POLICY, ELLE LA DOUBLE. La base refuse déjà
 * l'écriture d'un prix à quiconque n'est pas admin. Cette redirection évite
 * seulement de montrer à un coach un écran dont chaque bouton échouerait : une
 * garde cliente est un confort d'affichage, jamais une protection.
 */
export async function requireAdmin(): Promise<void> {
  if (shouldSkipGuards()) {
    return;
  }
  await requireAuth();
  const verdict = await exigerSession();
  const role = verdict.etat === "connu" ? verdict.role : null;
  if (role !== "admin") {
    redirect("/acces-refuse");
  }
}

/**
 * Espace élève : authentification requise, mais pas de restriction stricte
 * au rôle "student" — un coach/admin doit pouvoir prévisualiser l'espace
 * élève (lien "Espace élève" du menu admin), donc seul l'accès anonyme est
 * bloqué ici.
 *
 * Si le compte connecté est bien un élève (jamais pour un coach/admin en
 * prévisualisation) et que son onboarding n'est pas terminé, redirige vers
 * /onboarding — voir app/onboarding. Un élève sans fiche `students` du tout
 * (cas normal juste après création par le coach, avant tout lien) n'a rien
 * à compléter ici et n'est pas redirigé. Un compte "programme_seul" (chantier
 * module Programmation, étape 6) n'a jamais de questionnaire à compléter —
 * son onboarding est considéré terminé par construction.
 */
export async function requireStudent(): Promise<void> {
  await requireAuth();
  if (shouldSkipGuards()) {
    return;
  }
  const verdict = await exigerSession();
  const role = verdict.etat === "connu" ? verdict.role : null;
  if (role !== "student") {
    return;
  }
  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return;
  }
  const studentId = await getCurrentStudentId(supabase);
  if (!studentId) {
    return;
  }
  if ((await getStudentAccessType(supabase, studentId)) === "programme_seul") {
    return;
  }
  const completed = await getOnboardingCompleted(supabase, studentId);
  if (!completed) {
    redirect("/onboarding");
  }
}

/**
 * Contenu élève payant (nutrition, documents, progression — chantier
 * "supabase-stripe-access-control") : nécessite un abonnement Stripe actif/
 * trialing, sauf dérogation manuelle du coach (`billing_access_mode`). Un
 * coach/admin en prévisualisation n'est jamais bloqué (même logique que
 * `requireStudent`) ; un élève sans fiche `students` du tout n'a rien à
 * vérifier ici (cas déjà géré ailleurs). Redirige vers /acces-limite (jamais
 * /acces-refuse, qui signifie "mauvais rôle" et non "paiement requis") si
 * l'accès est refusé.
 *
 * Un compte "programme_seul" (chantier module Programmation, étape 6) n'a
 * jamais accès à ces pages, quel que soit son statut d'abonnement (il n'y en
 * a pas) — redirigé directement vers /entrainement, son seul périmètre. Pour
 * /entrainement lui-même, voir requireEntrainementAccess ci-dessous (jamais
 * cette fonction, qui bloquerait un accès payé par achat unique).
 */
export async function requireActiveStudentAccess(): Promise<void> {
  await requireAuth();
  if (shouldSkipGuards()) {
    return;
  }
  const verdict = await exigerSession();
  const role = verdict.etat === "connu" ? verdict.role : null;
  if (role !== "student") {
    return;
  }
  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return;
  }
  const studentId = await getCurrentStudentId(supabase);
  if (!studentId) {
    return;
  }
  if ((await getStudentAccessType(supabase, studentId)) === "programme_seul") {
    redirect("/entrainement");
  }
  const status = await getStudentAccessStatus(supabase, studentId);
  if (!status.allowed) {
    // ⚠️ DEUX REFUS, DEUX ÉCRANS. Une panne de lecture ne doit pas affirmer
    // à l'élève qu'aucune formule ne lui est attribuée — voir
    // `destinationRefusAcces`.
    redirect(destinationRefusAcces(status));
  }
}

/**
 * Accès à /entrainement (chantier module Programmation, étape 6) : un
 * compte "programme_seul" y a toujours accès — son achat unique n'est
 * jamais un abonnement Stripe, donc jamais soumis au contrôle
 * `getStudentAccessStatus` (pensé pour les formules récurrentes). Son
 * périmètre reste borné ailleurs, par l'assignation réelle (RLS
 * `programs_select_assigned_student`) : il ne verra jamais que le(s)
 * programme(s) qui lui ont été assignés. Un compte "coaching" classique
 * repasse par la vérification d'abonnement habituelle.
 */
export async function requireEntrainementAccess(): Promise<void> {
  await requireAuth();
  if (shouldSkipGuards()) {
    return;
  }
  const verdict = await exigerSession();
  const role = verdict.etat === "connu" ? verdict.role : null;
  if (role !== "student") {
    return;
  }
  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return;
  }
  const studentId = await getCurrentStudentId(supabase);
  if (!studentId) {
    return;
  }
  if ((await getStudentAccessType(supabase, studentId)) === "programme_seul") {
    return;
  }
  const status = await getStudentAccessStatus(supabase, studentId);
  if (!status.allowed) {
    redirect(destinationRefusAcces(status));
  }
}

/**
 * Fonctionnalités "coaching complet" hors périmètre payant explicite
 * (dashboard, rendez-vous — jamais gérées par requireActiveStudentAccess,
 * qui ne concerne que le contenu conditionné à un abonnement) : un compte
 * "programme_seul" (chantier module Programmation, étape 6) y est toujours
 * redirigé vers /entrainement, son seul périmètre.
 */
export async function requireCoachingFeature(): Promise<void> {
  await requireAuth();
  if (shouldSkipGuards()) {
    return;
  }
  const verdict = await exigerSession();
  const role = verdict.etat === "connu" ? verdict.role : null;
  if (role !== "student") {
    return;
  }
  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return;
  }
  const studentId = await getCurrentStudentId(supabase);
  if (!studentId) {
    return;
  }
  if ((await getStudentAccessType(supabase, studentId)) === "programme_seul") {
    redirect("/entrainement");
  }
}

/**
 * Guard pour /onboarding lui-même : authentification requise. Un coach/admin
 * n'a jamais rien à onboarder, redirigé vers /admin. Un élève ayant déjà
 * terminé son onboarding (ou sans fiche `students` du tout) est redirigé
 * vers /dashboard plutôt que de repasser le questionnaire. Un compte
 * "programme_seul" (chantier module Programmation, étape 6) n'a jamais de
 * questionnaire à faire, redirigé directement vers /entrainement.
 */
export async function requireOnboarding(): Promise<void> {
  await requireAuth();
  if (shouldSkipGuards()) {
    return;
  }
  const verdict = await exigerSession();
  const role = verdict.etat === "connu" ? verdict.role : null;
  if (role === "admin" || role === "coach") {
    redirect("/admin");
  }
  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return;
  }
  const studentId = await getCurrentStudentId(supabase);
  if (!studentId) {
    redirect("/dashboard");
  }
  if ((await getStudentAccessType(supabase, studentId)) === "programme_seul") {
    redirect("/entrainement");
  }
  const completed = await getOnboardingCompleted(supabase, studentId);
  if (completed) {
    redirect("/dashboard");
  }
}

/**
 * MODE PRÉSENTIEL — la page de saisie d'une séance POUR un élève.
 *
 * ⚠️ LE CONTRÔLE EST ICI, CÔTÉ SERVEUR, AVANT LE MOINDRE RENDU. L'identifiant
 * de l'élève vient de l'URL : c'est une donnée fournie par le client, et elle
 * ne vaut rien tant qu'elle n'a pas été confrontée aux droits réels du compte
 * connecté. Un garde côté navigateur n'aurait rien gardé du tout.
 *
 * ⚠️ ON DÉLÈGUE À `requireStaffForStudent`, ON NE REJOUE PAS SA LOGIQUE. Elle
 * connaît les trois rôles de staff et le modèle de permissions par catégorie
 * de P13-B : un admin de cabinet passe, un coach autonome seulement sur ses
 * élèves, un collaborateur seulement sur un élève affecté ET avec la
 * permission d'écriture en entraînement. Réécrire ces règles ici les aurait
 * laissées diverger au premier ajustement.
 *
 * L'exigence de catégorie n'est pas décorative : sans elle,
 * `requireStaffForStudent` refuse TOUT collaborateur, par construction.
 */
/**
 * MODE LIVE — la programmation est-elle RÉELLEMENT affectée à cet élève ?
 *
 * ⚠️ C'EST UN CONTRÔLE DE DONNÉES, ET IL NE REMPLACE PAS CELUI DES DROITS.
 * `requirePresentielAccess` dit « ce compte peut saisir pour cet élève » ;
 * celui-ci dit « cette programmation est bien la sienne ». Les deux sont
 * nécessaires : un coach a parfaitement le droit de saisir pour son élève, et
 * cela ne l'autorise pas pour autant à lui ouvrir le planning d'une
 * programmation qu'il ne suit pas — on y choisirait des séances qu'il ne fait
 * pas, et la base refuserait l'enregistrement au moment de valider.
 *
 * ⚠️ AFFECTATION DIRECTE, OU PROPRIÉTÉ DE LA COPIE — exactement les deux cas
 * que `student_owns_workout_session()` accepte en base. La règle est reprise
 * telle quelle, et pas réinventée : si l'écran proposait quelque chose que la
 * base refuse, le refus arriverait en salle, après la séance.
 *
 * Un propriétaire de COPIE n'a donc PAS accès au planning du MODÈLE dont elle
 * dérive : il s'entraîne sur sa copie, qui a ses propres séances.
 */
export async function requireAffectationDirecte(
  programId: string,
  studentId: string,
): Promise<void> {
  if (shouldSkipGuards()) {
    return;
  }
  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    redirect("/admin/programmes");
  }

  const [{ data: affectation }, { data: programme }] = await Promise.all([
    supabase
      .from("assignments")
      .select("id")
      .eq("student_id", studentId)
      .eq("content_type", "programme")
      .eq("content_id", programId)
      .maybeSingle(),
    supabase
      .from("programs")
      .select("owner_student_id")
      .eq("id", programId)
      .maybeSingle(),
  ]);

  const proprietaireDeLaCopie = programme?.owner_student_id === studentId;
  if (!affectation && !proprietaireDeLaCopie) {
    // On ne distingue pas « programmation inexistante » de « pas affectée à cet
    // élève » : la différence ferait de cette page un oracle sur les
    // programmations des autres coachs.
    redirect("/admin/programmes");
  }
}

export async function requirePresentielAccess(studentId: string): Promise<void> {
  await requireAdminOrCoach();
  if (shouldSkipGuards()) {
    return;
  }
  const autorisation = await requireStaffForStudent(studentId, {
    categorie: "entrainement",
    niveau: "ecriture",
  });
  if (!autorisation.ok) {
    // On ne dit pas « cet élève existe mais tu n'y as pas droit » : la liste
    // des élèves est elle-même une information.
    redirect("/admin/eleves");
  }
}
