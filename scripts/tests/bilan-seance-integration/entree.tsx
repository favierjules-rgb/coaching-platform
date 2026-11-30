/**
 * HARNAIS B4 — `SessionFeedbackSection` RÉEL, sur un retour enregistré.
 *
 * Réel : le composant de production, ses hooks (brouillon, IndexedDB,
 * synchronisation), la carte de fin de séance, le bloc B4, le moteur B2 et le
 * rendu B3. Injecté : le réseau (`reseau.ts`) et la lecture du retour
 * (`retour.ts`), dans la forme exacte du vrai hook.
 */
import { createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { PathnameContext, SearchParamsContext } from "next/dist/shared/lib/hooks-client-context.shared-runtime";

import { BilanSeanceSection } from "@/components/student/BilanSeanceSection";
import { SessionFeedbackSection } from "@/components/student/SessionFeedbackSection";
import { construireBilanFinSeance } from "@/lib/session-completion";
import type { AdminStudentFeedback, Exercise } from "@/types";

let racine: Root | null = null;
const routeur = {
  push: () => {}, replace: () => {}, refresh: () => {}, back: () => {}, forward: () => {}, prefetch: async () => {},
} as unknown as Parameters<typeof AppRouterContext.Provider>[0]["value"];

export interface ScenarioMontage {
  retour: AdminStudentFeedback | null;
  exercices: Exercise[];
  fiches: { id: string; muscle_group: string; secondary_muscles: string[] }[];
  presentiel?: boolean;
  /** Monte le SEUL bouton de partage, avec une photo d'exemple injectée. */
  photoDemonstration?: string;
}

(globalThis as unknown as { harnais: unknown }).harnais = {
  monter(scenario: ScenarioMontage) {
    (globalThis as unknown as { __SCENARIO: ScenarioMontage }).__SCENARIO = scenario;
    racine?.unmount();
    racine = createRoot(document.getElementById("racine")!);
    if (scenario.photoDemonstration && scenario.retour) {
      // La prop de photo n'existe que pour les tests : l'app n'en a pas encore
      // (PHOTO_DEMONSTRATION_SALLE = null). Même composant, même modale.
      racine.render(
        createElement(BilanSeanceSection, {
          feedback: scenario.retour,
          bilan: construireBilanFinSeance({ feedback: scenario.retour, historique: [] }),
          exercices: scenario.exercices,
          nomSeance: "Haut du corps — force",
          photoDemonstration: scenario.photoDemonstration,
        }),
      );
      return;
    }
    racine.render(
      createElement(
        AppRouterContext.Provider,
        { value: routeur },
        createElement(
          PathnameContext.Provider,
          { value: "/entrainement/seance/s1" },
          createElement(
            SearchParamsContext.Provider,
            { value: new URLSearchParams() },
            createElement(SessionFeedbackSection, {
              studentId: "aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa",
              sessionId: "33333333-3333-4333-8333-777777777777",
              programId: "99999999-9999-4999-8999-999999999999",
              sessionRefLabel: "Haut du corps — force",
              exercises: scenario.exercices,
              sessionMuscleGroup: "",
              source: "supabase",
              authUserId: "11111111-1111-4111-8111-aaaaaaaaaaaa",
              businessDate: "2026-11-30",
              presentiel: scenario.presentiel ?? false,
              nomEleve: "Élève test",
            }),
          ),
        ),
      ),
    );
  },
};
