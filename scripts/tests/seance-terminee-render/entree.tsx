/**
 * HARNAIS — LE BOUTON « SÉANCE TERMINÉE », LE VRAI FORMULAIRE, EN LIGNE.
 *
 * Réels : `SessionFeedbackSection` tel quel (validation, construction du
 * payload, verrou de double soumission, carte de fin), `SessionCarousel`,
 * `ExerciseFeedbackCard`, le bloc cardio, React et Chromium.
 * Injectés : le hook réseau (`faux-feedback.ts`) et le dépôt local, qui vise
 * une base IndexedDB jetable (`MoteurIndexedDB.pourTests`), comme le harnais
 * hors ligne. Le composant est monté comme en ligne : `source = "supabase"`,
 * compte identifié. Sans variables d'environnement,
 * `createSupabaseBrowserClient()` rend `null`.
 */
import { createRoot, type Root } from "react-dom/client";
import { createElement } from "react";

import { SessionFeedbackSection } from "@/components/student/SessionFeedbackSection";
import { DepotOffline } from "@/lib/offline/depot";
import { MoteurIndexedDB } from "@/lib/offline/idb";
import type { AdminCardioBlock, AdminStudentFeedback, Exercise, TrainingBlock } from "@/types";

import { retourDepuisCorps, type EtatFauxServeur } from "./faux-feedback";

const ELEVE = "aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa";
const USER = "11111111-1111-4111-8111-aaaaaaaaaaaa";
const SEANCE_1 = "33333333-3333-4333-8333-111111111111";
const SEANCE_2 = "33333333-3333-4333-8333-222222222222";

const f = window as unknown as { __serveur: EtatFauxServeur; __ELEVE: string };
f.__ELEVE = ELEVE;
f.__serveur = { mode: "succes", corps: [], existingFeedback: null, history: [] };

function exercice(id: string, nom: string, order: number) {
  return {
    id, order, name: nom, sets: 2, reps: "8-10", restSeconds: 120, tempo: "2-0-1-0",
    recommendedLoad: "", videoUrl: "", notes: "", muscleGroup: "Pectoraux", recommendedRpe: "8",
  };
}

/** Trois blocs : muscu (2 exercices) → cardio → muscu (1 exercice). */
const BLOCS: TrainingBlock[] = [
  {
    id: "11111111-aaaa-4aaa-8aaa-000000000001", category: "strength", position: 0, title: "Poussée",
    colorKey: "purple",
    exercises: [exercice("ex-1", "Développé couché", 0), exercice("ex-2", "Développé incliné haltères", 1)],
  },
  {
    id: "22222222-bbbb-4bbb-8bbb-000000000002", category: "cardio", position: 1, title: "Retour au calme",
    colorKey: "blue", cardioType: "easy_run",
    prescriptions: [{ id: "seg-1", order: 0, segmentType: "single", title: "Continu", intensityTargetType: "free", durationSeconds: 600 }],
  },
  {
    id: "33333333-cccc-4ccc-8ccc-000000000003", category: "strength", position: 2, title: "Bras",
    colorKey: "orange", exercises: [exercice("ex-3", "Dips", 0)],
  },
] as TrainingBlock[];

let racine: Root | null = null;

const harnais = {
  serveur: () => f.__serveur,
  regler(r: Partial<Pick<EtatFauxServeur, "mode" | "existingFeedback" | "history">>) {
    Object.assign(f.__serveur, r);
  },
  liberer() {
    f.__serveur.liberer?.();
  },
  /** Ce que la base aurait enregistré après le dernier envoi — pour la séance suivante. */
  retourDuDernierEnvoi(): AdminStudentFeedback | null {
    const corps = f.__serveur.corps.at(-1);
    return corps ? retourDepuisCorps(corps, ELEVE, "fb-precedent") : null;
  },
  async monter(seance: 1 | 2 = 1, nomBase = `seth-offline-idb-tests-seance-terminee-${Date.now()}-${Math.random().toString(36).slice(2)}`) {
    racine?.unmount();
    document.getElementById("racine")!.innerHTML = "";
    racine = createRoot(document.getElementById("racine")!);
    racine.render(
      createElement(SessionFeedbackSection, {
        studentId: ELEVE,
        sessionId: seance === 1 ? SEANCE_1 : SEANCE_2,
        programId: null,
        sessionRefLabel: seance === 1 ? "Haut du corps A" : "Haut du corps B",
        blocks: BLOCS,
        exercises: [] as Exercise[],
        cardioBlocks: [] as AdminCardioBlock[],
        sessionMuscleGroup: "Pectoraux",
        businessDate: seance === 1 ? "2026-12-30" : "2026-12-31",
        source: "supabase",
        authUserId: USER,
        depot: new DepotOffline(MoteurIndexedDB.pourTests({ nomBase, version: 1 })),
      }),
    );
  },
};

(window as unknown as { __harnais: typeof harnais }).__harnais = harnais;
