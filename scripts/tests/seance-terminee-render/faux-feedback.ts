/**
 * Substitut de `@/hooks/useSupabaseWorkoutFeedback` pour `seance-terminee-render`.
 *
 * ⚠️ AUCUN RÉSEAU, AUCUN SUPABASE. Le hook réel envoie le corps à la route
 * `/api/workout-feedback` puis relit le retour ; ce double garde la MÊME
 * interface (`ready`, `active`, `studentId`, `existingFeedback`, `history`,
 * `submit`) et :
 *   - enregistre chaque corps reçu par `submit` (c'est lui que la route
 *     recevrait, `completed` compris) ;
 *   - simule l'issue : succès (le retour devient `existingFeedback`, comme
 *     après la relecture du vrai hook), échec réseau (`false`), ou réponse
 *     retenue jusqu'à ce que le test la libère (double clic).
 */
import { useCallback, useState } from "react";

import type { AdminExerciseFeedbackEntry, AdminStudentFeedback } from "@/types";
import type { CorpsWorkoutFeedback } from "@/lib/workout-feedback-payload";

export interface EtatFauxServeur {
  mode: "succes" | "echec" | "retenu";
  corps: CorpsWorkoutFeedback[];
  existingFeedback: AdminStudentFeedback | null;
  history: AdminStudentFeedback[];
  liberer?: () => void;
}

const f = window as unknown as { __serveur: EtatFauxServeur; __ELEVE: string };

/** Ce que la base rendrait à la relecture : mêmes champs, mêmes séries. */
export function retourDepuisCorps(corps: CorpsWorkoutFeedback, eleve: string, id: string): AdminStudentFeedback {
  const exerciseEntries: AdminExerciseFeedbackEntry[] = corps.exercises.flatMap((exercice) =>
    exercice.sets.map((serie) => ({
      exerciseId: exercice.exerciseId ?? exercice.exerciseName,
      exerciseName: exercice.exerciseName,
      setNumber: serie.setNumber,
      loadUsed: serie.loadUsed,
      repsDone: serie.repsDone,
      rpe: serie.rpe ?? null,
      exerciseRpe: exercice.rpe,
      comment: exercice.comment,
    })),
  );
  return {
    id,
    studentId: eleve,
    type: "entrainement",
    sessionId: corps.sessionId ?? null,
    programId: corps.programId ?? null,
    refLabel: corps.sessionRefLabel,
    date: corps.performedAt ?? "2026-12-30",
    // ⚠️ Comme le trigger et `saveWorkoutFeedback` : pas de date de
    // réalisation sans séance terminée.
    performedAt: corps.completed ? (corps.performedAt ?? null) : null,
    durationMinutes: corps.durationMinutes ?? null,
    completed: corps.completed,
    rpe: corps.globalRpe,
    pain: corps.pain,
    comment: corps.globalComment,
    exerciseEntries,
    status: "a-traiter",
    coachReply: "",
  } as unknown as AdminStudentFeedback;
}

export function useSupabaseWorkoutFeedback(_sessionId: string, _options?: unknown) {
  void _sessionId;
  void _options;
  const [existingFeedback, setExistingFeedback] = useState<AdminStudentFeedback | null>(
    f.__serveur.existingFeedback,
  );
  const submit = useCallback(async (corps: CorpsWorkoutFeedback): Promise<boolean> => {
    f.__serveur.corps.push(JSON.parse(JSON.stringify(corps)) as CorpsWorkoutFeedback);
    if (f.__serveur.mode === "retenu") {
      await new Promise<void>((ok) => {
        f.__serveur.liberer = ok;
      });
    }
    if (f.__serveur.mode === "echec") return false;
    const retour = retourDepuisCorps(corps, f.__ELEVE, `fb-${f.__serveur.corps.length}`);
    f.__serveur.existingFeedback = retour;
    setExistingFeedback(retour);
    return true;
  }, []);
  return {
    ready: true,
    active: true,
    studentId: f.__ELEVE,
    existingFeedback,
    history: f.__serveur.history,
    submit,
  };
}
