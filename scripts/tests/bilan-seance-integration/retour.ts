/**
 * Substitut de `@/hooks/useSupabaseWorkoutFeedback` : le retour DÉJÀ
 * ENREGISTRÉ et relu, tel que le serveur l'aurait rendu (même forme que le
 * vrai hook : `{ ready, active, studentId, existingFeedback, history, submit }`).
 */
import type { AdminStudentFeedback } from "@/types";

/**
 * ⚠️ UNE RÉFÉRENCE STABLE, COMME LE VRAI HOOK (`useState`). Un `[]` neuf à
 * chaque rendu — première version de ce substitut — faisait recalculer le
 * bilan à chaque rendu et régénérer les PNG : I17 l'a attrapé. Ce n'était
 * pas un défaut de production, mais du substitut.
 */
const AUCUN_HISTORIQUE: AdminStudentFeedback[] = [];

export function useSupabaseWorkoutFeedback() {
  const g = globalThis as unknown as { __SCENARIO?: { retour: AdminStudentFeedback | null } };
  return {
    ready: true,
    active: true,
    studentId: "aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa",
    existingFeedback: g.__SCENARIO?.retour ?? undefined,
    history: AUCUN_HISTORIQUE,
    submit: async () => true,
  };
}
