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
export async function getCurrentStudentProfile(supabase: TypedSupabaseClient): Promise<AdminStudent | null> {
  const studentId = await getCurrentStudentId(supabase);
  if (!studentId) {
    return null;
  }
  return getFullAdminStudent(supabase, studentId);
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

export async function lireIdentifiantEleveCourant(
  supabase: TypedSupabaseClient,
): Promise<LectureEleve<string>> {
  const { data, error } = await supabase.auth.getUser();
  if (error) {
    const session = classerEtatSession({ user: data?.user ?? null, error });
    return {
      etat: "indisponible",
      nature: session.etat === "expiree" ? "auth" : session.etat === "indisponible" ? session.nature : "inconnue",
    };
  }
  if (!data.user) {
    return { etat: "absent" };
  }
  const { data: studentRow, error: studentError } = await supabase
    .from("students")
    .select("id")
    .eq("user_id", data.user.id)
    .maybeSingle();
  if (studentError) {
    return { etat: "indisponible", nature: classerErreur(studentError) };
  }
  if (!studentRow) {
    return { etat: "absent" };
  }
  return { etat: "trouve", valeur: studentRow.id };
}

/**
 * Le profil complet, classé de la même façon — c'est ce que l'écran /profil
 * doit employer, pour ne plus présenter une panne comme une absence de fiche.
 */
export async function lireProfilEleveCourant(
  supabase: TypedSupabaseClient,
): Promise<LectureEleve<AdminStudent>> {
  const identifiant = await lireIdentifiantEleveCourant(supabase);
  if (identifiant.etat !== "trouve") {
    return identifiant;
  }
  try {
    const fiche = await getFullAdminStudent(supabase, identifiant.valeur);
    return fiche ? { etat: "trouve", valeur: fiche } : { etat: "absent" };
  } catch (erreur) {
    return { etat: "indisponible", nature: classerErreur(erreur) };
  }
}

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
  const { data } = await supabase.from("students").select("access_type").eq("id", studentId).maybeSingle();
  return data?.access_type ?? "coaching";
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
