/**
 * HARNAIS — LOT R7 : UNE SÉANCE 100 % CARDIO, LE VRAI FORMULAIRE.
 *
 * Réels : `SessionFeedbackSection` tel quel (parcours, formulaire cardio,
 * `handleSubmit`, brouillon local et outbox), `DepotOffline`, IndexedDB,
 * React et Chromium.
 * Injectés : le hook réseau (`../seance-terminee-render/faux-feedback.ts`,
 * même double que le test du bouton « Séance terminée »), une base IndexedDB
 * jetable par test, et un mouchard qui REFUSE toute requête réseau.
 */
import { createRoot, type Root } from "react-dom/client";
import { createElement } from "react";

import { SessionFeedbackSection } from "@/components/student/SessionFeedbackSection";
import { DepotOffline } from "@/lib/offline/depot";
import { MoteurIndexedDB } from "@/lib/offline/idb";
import type { AdminCardioBlock, Exercise, TrainingBlock } from "@/types";

import type { EtatFauxServeur } from "../seance-terminee-render/faux-feedback";

const ELEVE = "aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa";
const USER = "11111111-1111-4111-8111-aaaaaaaaaaaa";
const SEANCE = "33333333-3333-4333-8333-777777777777";
const JOUR = "2027-01-02";

const f = window as unknown as { __serveur: EtatFauxServeur; __ELEVE: string };
f.__ELEVE = ELEVE;
f.__serveur = { mode: "succes", corps: [], existingFeedback: null, history: [] };

const requetes: string[] = [];
window.fetch = (async (entree: RequestInfo | URL) => {
  const url = typeof entree === "string" ? entree : entree instanceof URL ? entree.href : entree.url;
  requetes.push(url);
  throw new Error(`réseau interdit dans ce harnais : ${url}`);
}) as typeof window.fetch;

/** Un seul bloc, cardio : 10 min + 5 × (400 m / récup. 1 min) + 5 min. */
const BLOCS: TrainingBlock[] = [
  {
    id: "44444444-dddd-4ddd-8ddd-000000000001", category: "cardio", position: 0, title: "Fractionné court",
    colorKey: "blue", cardioType: "vma_intervals",
    prescriptions: [
      { id: "5e9a0000-0000-4000-8000-000000000001", order: 0, segmentType: "single", title: "Échauffement", intensityTargetType: "free", durationSeconds: 600 },
      { id: "5e9a0000-0000-4000-8000-000000000002", order: 1, segmentType: "repeat_group", title: "400 m", repetitions: 5, distanceMeters: 400, recoveryDurationSeconds: 60, intensityTargetType: "free" },
      { id: "5e9a0000-0000-4000-8000-000000000003", order: 2, segmentType: "cooldown", title: "", intensityTargetType: "free", durationSeconds: 300 },
    ],
  },
] as TrainingBlock[];

let racine: Root | null = null;

const harnais = {
  serveur: () => f.__serveur,
  requetes: () => [...requetes],
  monter(config: { nomBase: string; source: "supabase" | "offline" }) {
    racine?.unmount();
    document.getElementById("racine")!.innerHTML = "";
    racine = createRoot(document.getElementById("racine")!);
    racine.render(
      createElement(SessionFeedbackSection, {
        studentId: ELEVE,
        sessionId: SEANCE,
        programId: null,
        sessionRefLabel: "Séance VMA",
        blocks: BLOCS,
        exercises: [] as Exercise[],
        cardioBlocks: [] as AdminCardioBlock[],
        sessionMuscleGroup: "Cardio",
        businessDate: JOUR,
        source: config.source,
        authUserId: USER,
        depot: new DepotOffline(MoteurIndexedDB.pourTests({ nomBase: config.nomBase, version: 1 })),
      }),
    );
  },
  /** La PWA fermée : plus aucun arbre React, seul IndexedDB subsiste. */
  demonter() {
    racine?.unmount();
    racine = null;
    document.getElementById("racine")!.innerHTML = "";
  },
  /** Ce que le dépôt contient réellement, relu par un dépôt neuf. */
  async etatDepot(nomBase: string) {
    const depot = new DepotOffline(MoteurIndexedDB.pourTests({ nomBase, version: 1 }));
    const brouillon = await depot.lireBrouillon(USER, SEANCE);
    const operation = await depot.lireOperation(USER, SEANCE);
    return { brouillon: brouillon?.payload ?? null, operation: operation?.payload ?? null };
  },
};

(window as unknown as { __harnais: typeof harnais }).__harnais = harnais;
