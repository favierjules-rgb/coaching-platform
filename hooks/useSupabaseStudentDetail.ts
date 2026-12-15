"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { createSupabaseBrowserClient } from "@/lib/supabase/browser";
import { getActivityEventsForStudent } from "@/lib/supabase/activity";
import {
  addCoachNoteSupabase,
  addProgressPhotoSupabase,
  addWeightEntry,
  deleteProgressPhotoSupabase,
  getFullAdminStudent,
  getStudentProfile,
  updateStudentFields,
  updateStudentPaymentSupabase,
  upsertBodyMeasurements,
  upsertCustomMeasurement,
} from "@/lib/supabase/students";
import { createProgressPhotoWithUpload } from "@/lib/supabase/progress-photos";
import { getWorkoutFeedbackForStudent } from "@/lib/supabase/workout-feedback";
import type { CustomMeasurementInput } from "@/components/student/UpdateMeasurementsModal";
import type {
  ActivityEvent,
  AdminStudent,
  AdminStudentFeedback,
  BodyMeasurementType,
  ProgressPhoto,
  ProgressPhotoType,
  StudentPaymentProfile,
  SupabaseStudentProfile,
} from "@/types";

/**
 * Équivalent Supabase de la logique mock (useAdminData + isLinked) pour
 * /admin/eleves/[studentId] : charge la fiche complète d'un élève par id et
 * expose des handlers d'écriture avec la même forme que les handlers mock
 * de la page, pour que le JSX de la page n'ait pas à changer.
 *
 * `student` vaut `null` tant que le chargement est en cours ou si aucun
 * élève Supabase ne correspond à cet id (cas normal pour un id mock du
 * type "adm-1", qui n'est pas un UUID) — la page retombe alors sur la
 * logique mock existante (isLinked / useAdminData).
 */
export function useSupabaseStudentDetail(studentId: string | undefined) {
  const [loading, setLoading] = useState(true);
  const [student, setStudent] = useState<AdminStudent | null>(null);
  const [feedback, setFeedback] = useState<AdminStudentFeedback[]>([]);
  // Fiche student_profiles brute (tous les champs onboarding), en plus de
  // `student` (AdminStudent composé) — les cartes résumé de la page détail
  // (Préférences alimentaires/sportives, Objectifs, Blessures) doivent lire
  // les vraies colonnes onboarding (diet_type, sports_practiced, main_goal,
  // health_notes...), pas seulement le sous-ensemble déjà porté par
  // AdminStudent.foodPreferences/sportPreferences/injuries — voir
  // lib/onboarding-form.ts et components/admin/AdminOnboardingDetailModal.tsx
  // qui utilisent la même source.
  const [profile, setProfile] = useState<SupabaseStudentProfile | null>(null);
  const [activityEvents, setActivityEvents] = useState<ActivityEvent[]>([]);
  const entryCountRef = useRef(0);

  const applyFetchResult = useCallback(
    (
      found: AdminStudent | null,
      feedbackList: AdminStudentFeedback[],
      foundProfile: SupabaseStudentProfile | null,
      events: ActivityEvent[],
    ) => {
      entryCountRef.current = found?.paymentProfile.entries.length ?? 0;
      setStudent(found);
      setFeedback(feedbackList);
      setProfile(foundProfile);
      setActivityEvents(events);
      setLoading(false);
    },
    [],
  );

  const refetch = useCallback(async () => {
    if (!studentId) {
      applyFetchResult(null, [], null, []);
      return;
    }
    const supabase = createSupabaseBrowserClient();
    if (!supabase) {
      applyFetchResult(null, [], null, []);
      return;
    }
    const [found, feedbackList, foundProfile, events] = await Promise.all([
      // ⚠️ `frais` (perf lot 1) : `refetch` suit une écriture ; il ne doit
      // jamais rejoindre une lecture de fiche lancée avant elle.
      getFullAdminStudent(supabase, studentId, { frais: true }),
      getWorkoutFeedbackForStudent(supabase, studentId),
      getStudentProfile(supabase, studentId),
      getActivityEventsForStudent(supabase, studentId),
    ]);
    applyFetchResult(found, feedbackList, foundProfile, events);
  }, [studentId, applyFetchResult]);

  // Chargement initial isolé de `refetch` (appelé plus bas par les
  // handlers d'écriture) pour que l'appel de mise à jour d'état reste
  // imbriqué dans une fonction locale à l'effet plutôt qu'un appel direct
  // d'un callback de hook, conformément à la règle react-hooks/set-state-in-effect.
  useEffect(() => {
    let cancelled = false;
    async function load() {
      if (!studentId) {
        if (!cancelled) applyFetchResult(null, [], null, []);
        return;
      }
      const supabase = createSupabaseBrowserClient();
      if (!supabase) {
        if (!cancelled) applyFetchResult(null, [], null, []);
        return;
      }
      const [found, feedbackList, foundProfile, events] = await Promise.all([
        getFullAdminStudent(supabase, studentId),
        getWorkoutFeedbackForStudent(supabase, studentId),
        getStudentProfile(supabase, studentId),
        getActivityEventsForStudent(supabase, studentId),
      ]);
      if (!cancelled) applyFetchResult(found, feedbackList, foundProfile, events);
    }
    load();
    return () => {
      cancelled = true;
    };
  }, [studentId, applyFetchResult]);

  const updateFields = useCallback(
    async (partial: Partial<AdminStudent>): Promise<boolean> => {
      const supabase = createSupabaseBrowserClient();
      if (!supabase || !studentId) return false;
      const fieldsSuccess = await updateStudentFields(supabase, studentId, partial);
      let entrySuccess = true;
      if (partial.currentWeightKg !== undefined) {
        entrySuccess = await addWeightEntry(supabase, studentId, partial.currentWeightKg, "coach_update");
      }
      await refetch();
      return fieldsSuccess && entrySuccess;
    },
    [studentId, refetch],
  );

  const updateWeight = useCallback(
    async (weightKg: number): Promise<boolean> => {
      const supabase = createSupabaseBrowserClient();
      if (!supabase || !studentId) return false;
      const fieldsSuccess = await updateStudentFields(supabase, studentId, { currentWeightKg: weightKg });
      const entrySuccess = await addWeightEntry(supabase, studentId, weightKg, "coach_update");
      await refetch();
      return fieldsSuccess && entrySuccess;
    },
    [studentId, refetch],
  );

  const updateTarget = useCallback(
    async (targetKg: number): Promise<boolean> => updateFields({ targetWeightKg: targetKg }),
    [updateFields],
  );

  const updateMeasurements = useCallback(
    async (
      values: Partial<Record<BodyMeasurementType, number>>,
      date: string,
      note: string,
      custom: CustomMeasurementInput | null,
    ) => {
      const supabase = createSupabaseBrowserClient();
      if (!supabase || !studentId) return;
      await upsertBodyMeasurements(supabase, studentId, values, date, note);
      if (custom) {
        await upsertCustomMeasurement(supabase, studentId, custom, date);
      }
      await refetch();
    },
    [studentId, refetch],
  );

  const addPhoto = useCallback(
    async (photo: ProgressPhoto) => {
      const supabase = createSupabaseBrowserClient();
      if (!supabase || !studentId) return;
      await addProgressPhotoSupabase(supabase, studentId, {
        type: photo.type,
        date: photo.date,
        weightKg: photo.weightKg,
        note: photo.note,
        imageUrl: photo.imageUrl,
        storagePath: photo.storagePath,
        pending: photo.pending,
      });
      await refetch();
    },
    [studentId, refetch],
  );

  /*
   * L'UPLOAD RÉEL DEPUIS LA FICHE COACH — P3A.
   *
   * Symétrique de `useSupabaseStudentProfile.uploadPhoto`, à deux détails
   * près : `actorType: "coach"` (le journal d'activité doit dire qui a
   * déposé), et `studentId` est ici l'élève de la route — déjà un vrai
   * `students.id`, contrairement au chemin `/profil`.
   */
  const uploadPhoto = useCallback(
    async (
      file: File,
      meta: { type: ProgressPhotoType; date: string; weightKg: number | null; note: string },
    ): Promise<string | null> => {
      const supabase = createSupabaseBrowserClient();
      if (!supabase) return "Connexion Supabase indisponible.";
      if (!studentId) return "Élève non identifié.";
      const result = await createProgressPhotoWithUpload(supabase, studentId, file, {
        photoType: "autre",
        type: meta.type,
        date: meta.date,
        weightKg: meta.weightKg,
        note: meta.note,
        uploadedBy: null,
        actorType: "coach",
      });
      await refetch();
      return "error" in result ? result.error : null;
    },
    [studentId, refetch],
  );

  const deletePhoto = useCallback(
    async (photoId: string) => {
      const supabase = createSupabaseBrowserClient();
      if (!supabase) return;
      await deleteProgressPhotoSupabase(supabase, photoId);
      await refetch();
    },
    [refetch],
  );

  const updatePayment = useCallback(
    async (nextProfile: StudentPaymentProfile) => {
      const supabase = createSupabaseBrowserClient();
      if (!supabase || !studentId) return;
      await updateStudentPaymentSupabase(supabase, studentId, entryCountRef.current, nextProfile);
      await refetch();
    },
    [studentId, refetch],
  );

  const addCoachNote = useCallback(
    async (text: string) => {
      const supabase = createSupabaseBrowserClient();
      if (!supabase || !studentId) return;
      await addCoachNoteSupabase(supabase, studentId, text);
      await refetch();
    },
    [studentId, refetch],
  );

  return {
    loading,
    student,
    profile,
    feedback,
    activityEvents,
    refetch,
    updateStudentFields: updateFields,
    updateWeight,
    updateTarget,
    updateMeasurements,
    addPhoto,
    uploadPhoto,
    deletePhoto,
    updatePayment,
    addCoachNote,
  };
}
