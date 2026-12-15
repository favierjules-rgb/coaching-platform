import type { SupabaseClient } from "@supabase/supabase-js";

import {
  addProgressPhotoSupabase,
  addWeightEntry,
  getFullAdminStudent,
  updateStudentFields,
  upsertBodyMeasurements,
  upsertCustomMeasurement,
} from "@/lib/supabase/students";
import type { CustomMeasurementInput } from "@/components/student/UpdateMeasurementsModal";
import type { AdminStudent, BodyMeasurementType, ProgressPhoto } from "@/types";
import { classerErreur, type NatureErreur } from "@/lib/offline/source-donnees";
import { classerEtatSession } from "@/lib/supabase/etat-session";
import { creerRegistreLectures, partageActif, partagerLectureEnCours } from "@/lib/supabase/partage-lectures";
import type { Database } from "@/types/supabase";

type TypedSupabaseClient = SupabaseClient<Database>;

/**
 * Fonctions élève-side pour /profil : contrairement à lib/supabase/students.ts
 * (identifié par studentId, utilisé côté admin), celles-ci partent de
 * l'utilisateur Supabase Auth actuellement connecté (`auth.getUser()`,
 * utilisable aussi bien depuis un Client Component que via le client
 * serveur) et retrouvent sa fiche `students` via `user_id`. `null` si
 * personne n'est connecté ou si le compte n'a pas encore de fiche élève
 * (cas normal tant que le coach ne l'a pas créée) — jamais d'erreur
 * bloquante, l'appelant retombe sur le mock/localStorage (voir
 * hooks/useSupabaseStudentProfile.ts).
 */
export async function getCurrentStudentProfile(
  supabase: TypedSupabaseClient,
  options?: { readonly frais?: boolean },
): Promise<AdminStudent | null> {
  const studentId = await getCurrentStudentId(supabase);
  if (!studentId) {
    return null;
  }
  return getFullAdminStudent(supabase, studentId, options);
}

/**
 * Version légère de getCurrentStudentProfile : ne renvoie que l'id `students`
 * du compte connecté, sans charger mensurations/photos/paiement — utilisée
 * là où seul l'identifiant est nécessaire (ex : soumission d'un retour de
 * séance, voir hooks/useSupabaseWorkoutFeedback.ts).
 */
export async function getCurrentStudentId(supabase: TypedSupabaseClient): Promise<string | null> {
  const lecture = await lireIdentifiantEleveCourant(supabase);
  return lecture.etat === "trouve" ? lecture.valeur : null;
}

/**
 * LA MÊME LECTURE, AVEC LA RAISON QUAND ELLE ÉCHOUE.
 *
 * ⚠️ `getCurrentStudentId()` CONFOND QUATRE CHOSES, et son `null` était lu
 * comme « ce compte n'a pas de fiche élève » : personne n'est connecté, le
 * jeton a expiré, le réseau n'a pas répondu, ou la fiche n'existe
 * effectivement pas. Sur un écran, les trois premières produisaient « aucune
 * donnée » de façon définitive, puisque le chargement ne se rejouait jamais.
 *
 * - `trouve`       : l'identifiant.
 * - `absent`       : le compte n'a pas de fiche `students`. État NORMAL tant
 *                    que le coach ne l'a pas créée.
 * - `indisponible` : on n'a pas pu savoir. L'écran doit le dire, et surtout ne
 *                    pas retomber sur les fixtures de démonstration.
 */
export type LectureEleve<T> =
  | { etat: "trouve"; valeur: T }
  | { etat: "absent" }
  | { etat: "indisponible"; nature: NatureErreur };

/**
 * IDENTITÉ DE L'ÉLÈVE MÉMORISÉE 30 SECONDES, DANS LE NAVIGATEUR SEULEMENT
 * (PERF LOT 1, M1).
 *
 * ⚠️ LE DÉFAUT MESURÉ. Le 15/12/2026 sur fbe0001 (build de production, faux
 * Supabase à 60 ms), chaque chargement de page élève refaisait cette lecture
 * — un `auth.getUser()` réseau puis un `students` par `user_id` — de 7 à 11
 * fois : 11 `getUser` et 16 lectures `students` sur le tableau de bord.
 *
 * ⚠️ CE QUI EST MÉMORISÉ, ET SOUS QUELLE CLÉ.
 * - Seul un résultat `trouve` survit à sa lecture. `absent` et
 *   `indisponible` ne sont jamais réutilisés : l'appel suivant relit.
 * - La clé est le client Supabase (un `WeakMap`), PUIS l'utilisateur ET le
 *   jeton d'accès de la session locale (`auth.getSession()`, sans réseau).
 *   Une déconnexion (pas de session), un autre compte ou un renouvellement
 *   de jeton font donc manquer la mémoire : la lecture complète est refaite.
 * - La réponse n'est mémorisée que si l'utilisateur validé par `getUser()`
 *   est bien celui de la session qui a servi de clé.
 * - Les appels simultanés partagent la même lecture.
 *
 * ⚠️ CÔTÉ SERVEUR, RIEN N'EST MÉMORISÉ. Les gardes (`lib/supabase/guards.ts`)
 * et les routes appellent cette fonction : elles gardent leur `getUser()` à
 * chaque appel, exactement comme avant.
 *
 * ⚠️ CE QUE CELA CHANGE. Pendant 30 s au plus, une session révoquée côté
 * serveur n'est plus détectée ICI, mais par la lecture de données suivante :
 * la RLS reste la barrière, elle n'est pas contournée.
 */
const DUREE_IDENTITE_MEMORISEE_MS = 30_000;

interface IdentiteMemorisee {
  readonly cle: string;
  readonly expireA: number;
  readonly lecture: Promise<LectureEleve<string>>;
}

const identitesMemorisees = new WeakMap<TypedSupabaseClient, IdentiteMemorisee>();

export async function lireIdentifiantEleveCourant(
  supabase: TypedSupabaseClient,
): Promise<LectureEleve<string>> {
  if (!partageActif() || horsLigneDeclare()) {
    return (await lireIdentifiantSansMemoire(supabase)).lecture;
  }
  const { data } = await supabase.auth.getSession();
  const session = data?.session ?? null;
  if (!session) {
    identitesMemorisees.delete(supabase);
    return (await lireIdentifiantSansMemoire(supabase)).lecture;
  }
  const utilisateurDeLaSession = session.user.id;
  const cle = `${utilisateurDeLaSession}\u0000${session.access_token}`;
  const maintenant = Date.now();
  const memorisee = identitesMemorisees.get(supabase);
  if (memorisee && memorisee.cle === cle && memorisee.expireA > maintenant) {
    return memorisee.lecture;
  }
  const lecture = lireIdentifiantSansMemoire(supabase).then(({ lecture: resultat, utilisateur }) => {
    const aGarder = resultat.etat === "trouve" && utilisateur === utilisateurDeLaSession;
    if (!aGarder && identitesMemorisees.get(supabase)?.lecture === lecture) {
      identitesMemorisees.delete(supabase);
    }
    return resultat;
  });
  identitesMemorisees.set(supabase, { cle, expireA: maintenant + DUREE_IDENTITE_MEMORISEE_MS, lecture });
  return lecture;
}

/**
 * ⚠️ HORS LIGNE DÉCLARÉ : PAS DE MÉMOIRE. Le navigateur dit qu'il n'a pas de
 * réseau (`navigator.onLine === false`, le signal que `classerErreur` tient
 * déjà pour décisif) : on refait la lecture d'origine, dont le `getUser`
 * échoue et classe la panne exactement comme avant. Servir l'identité
 * mémorisée ferait croire aux écrans qu'un élève est identifié alors que
 * toutes leurs lectures vont échouer.
 */
function horsLigneDeclare(): boolean {
  return typeof navigator !== "undefined" && navigator.onLine === false;
}

/** La lecture d'origine, inchangée ; rend aussi l'utilisateur validé par `getUser()`. */
async function lireIdentifiantSansMemoire(
  supabase: TypedSupabaseClient,
): Promise<{ lecture: LectureEleve<string>; utilisateur: string | null }> {
  const { data, error } = await supabase.auth.getUser();
  if (error) {
    const session = classerEtatSession({ user: data?.user ?? null, error });
    return {
      lecture: {
        etat: "indisponible",
        nature: session.etat === "expiree" ? "auth" : session.etat === "indisponible" ? session.nature : "inconnue",
      },
      utilisateur: null,
    };
  }
  if (!data.user) {
    return { lecture: { etat: "absent" }, utilisateur: null };
  }
  const { data: studentRow, error: studentError } = await supabase
    .from("students")
    .select("id")
    .eq("user_id", data.user.id)
    .maybeSingle();
  if (studentError) {
    return { lecture: { etat: "indisponible", nature: classerErreur(studentError) }, utilisateur: data.user.id };
  }
  if (!studentRow) {
    return { lecture: { etat: "absent" }, utilisateur: data.user.id };
  }
  return { lecture: { etat: "trouve", valeur: studentRow.id }, utilisateur: data.user.id };
}

/**
 * Le profil complet, classé de la même façon — c'est ce que l'écran /profil
 * doit employer, pour ne plus présenter une panne comme une absence de fiche.
 *
 * `frais: true` après une écriture : voir `getFullAdminStudent`.
 */
export async function lireProfilEleveCourant(
  supabase: TypedSupabaseClient,
  options?: { readonly frais?: boolean },
): Promise<LectureEleve<AdminStudent>> {
  const identifiant = await lireIdentifiantEleveCourant(supabase);
  if (identifiant.etat !== "trouve") {
    return identifiant;
  }
  let fiche: AdminStudent | null;
  try {
    fiche = await getFullAdminStudent(supabase, identifiant.valeur, options);
  } catch (erreur) {
    return { etat: "indisponible", nature: classerErreur(erreur) };
  }
  if (fiche) {
    return { etat: "trouve", valeur: fiche };
  }
  /*
   * ⚠️ UNE FICHE NULLE APRÈS UNE IDENTITÉ MÉMORISÉE N'EST PAS UNE PREUVE
   * D'ABSENCE. Mesuré par perf-lot1-isolation A12 (contre-épreuve) : identité
   * mémorisée puis réseau coupé, `getStudentById` avale l'erreur et rend
   * `null`, et l'écran /profil aurait annoncé « pas de fiche » au lieu de
   * « indisponible » — exactement le défaut que cette fonction corrige.
   * Avant la mémoire, le `getUser` initial échouait et classait la panne.
   * On rejoue donc ici la lecture d'identité SANS mémoire : une panne y est
   * classée comme avant ; sinon la conclusion d'origine, `absent`, tient.
   * Ne coûte une requête que dans ce cas, rare. Rien ne change côté serveur.
   */
  if (partageActif()) {
    const verification = (await lireIdentifiantSansMemoire(supabase)).lecture;
    if (verification.etat === "indisponible") {
      identitesMemorisees.delete(supabase);
      return verification;
    }
  }
  return { etat: "absent" };
}

/** Lectures de `access_type` en cours, par client puis par élève (voir partage-lectures.ts). */
const typesAccesEnCours = creerRegistreLectures<TypedSupabaseClient, "coaching" | "programme_seul">();

/**
 * `access_type` du compte connecté (chantier module Programmation, étape 6)
 * — utilisé côté navigateur (StudentSidebar) pour masquer les entrées de
 * menu hors périmètre d'un compte "programme_seul". "coaching" par défaut
 * (aucun compte élève, Supabase non configuré, ou erreur) : ne restreint
 * jamais un compte par erreur en cas de souci réseau.
 */
export async function getCurrentStudentAccessType(supabase: TypedSupabaseClient): Promise<"coaching" | "programme_seul"> {
  const studentId = await getCurrentStudentId(supabase);
  if (!studentId) {
    return "coaching";
  }
  /*
   * ⚠️ PARTAGE DE LA LECTURE EN COURS (PERF LOT 1, M4). Mesuré le 15/12/2026 :
   * trois instances de `useSupabaseAccessType` (barre latérale, barre de
   * navigation, guide) lisaient chacune cette ligne. Les appels simultanés
   * pour le même élève et le même client partagent désormais une lecture ;
   * rien n'est gardé après la réponse, rien n'est partagé côté serveur.
   */
  const { promesse } = partagerLectureEnCours(
    typesAccesEnCours,
    supabase,
    studentId,
    async () => {
      const { data } = await supabase.from("students").select("access_type").eq("id", studentId).maybeSingle();
      return data?.access_type ?? "coaching";
    },
    { frais: false },
  );
  return promesse;
}


export async function updateCurrentStudentWeight(
  supabase: TypedSupabaseClient,
  studentId: string,
  weightKg: number,
): Promise<boolean> {
  const fieldsSuccess = await updateStudentFields(supabase, studentId, { currentWeightKg: weightKg });
  const entrySuccess = await addWeightEntry(supabase, studentId, weightKg, "student_update");
  return fieldsSuccess && entrySuccess;
}

export async function addCurrentStudentMeasurement(
  supabase: TypedSupabaseClient,
  studentId: string,
  values: Partial<Record<BodyMeasurementType, number>>,
  date: string,
  note: string,
  custom: CustomMeasurementInput | null,
): Promise<void> {
  await upsertBodyMeasurements(supabase, studentId, values, date, note);
  if (custom) {
    await upsertCustomMeasurement(supabase, studentId, custom, date);
  }
}

export async function addCurrentStudentProgressPhoto(
  supabase: TypedSupabaseClient,
  studentId: string,
  photo: Omit<ProgressPhoto, "id" | "studentId">,
): Promise<ProgressPhoto | null> {
  return addProgressPhotoSupabase(supabase, studentId, photo);
}
