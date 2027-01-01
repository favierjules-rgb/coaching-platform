/**
 * HARNAIS NAVIGATEUR DU LOT R6 — monté dans Chromium par
 * `scripts/tests/seance-compacte-render.mts`. Le vrai `SessionFeedbackSection`
 * (chemin sans compte : aucune écriture réseau), et un rail seul pour le cas
 * « brouillon rouvert ».
 */
import { createRoot, type Root } from "react-dom/client";
import { createElement } from "react";

import { SessionCarousel } from "@/components/student/SessionCarousel";
import { SessionFeedbackSection } from "@/components/student/SessionFeedbackSection";
import { orderedStudentSessionBlocks } from "@/lib/student-session-blocks";
import type { AdminCardioBlock, Exercise, TrainingBlock } from "@/types";

function exercice(id: string, nom: string, order: number, videoUrl = "") {
  return { id, order, name: nom, sets: 2, reps: "5", restSeconds: 120, tempo: "", recommendedLoad: "", videoUrl, notes: "", muscleGroup: "Jambes", recommendedRpe: "" };
}

const BLOCKS: TrainingBlock[] = [
  {
    id: "11111111-aaaa-4aaa-8aaa-000000000001", category: "strength", position: 0, title: "Force", colorKey: "gray",
    exercises: [
      exercice("ex-1", "Squat", 0, "https://youtu.be/dQw4w9WgXcQ"),
      exercice("ex-2", "Développé couché", 1),
      exercice("ex-3", "Soulevé de terre", 2),
    ],
  },
  {
    id: "22222222-bbbb-4bbb-8bbb-000000000002", category: "cardio", position: 1, title: "Footing", colorKey: "blue", cardioType: "easy_run",
    prescriptions: [{ id: "seg-1", order: 0, segmentType: "single", title: "Continu", intensityTargetType: "free", durationSeconds: 1500, distanceMeters: 5500 }],
  },
] as TrainingBlock[];

let racine: Root | null = null;
const appels: string[] = [];
const origineScrollTo = Element.prototype.scrollTo;
// Espion : chaque défilement programmé du rail est noté avec son comportement.
Element.prototype.scrollTo = function (this: Element, ...args: unknown[]) {
  const options = args[0] as ScrollToOptions | undefined;
  if (this instanceof HTMLElement && this.dataset.railSeance) appels.push(String(options?.behavior ?? "auto"));
  return (origineScrollTo as (...a: unknown[]) => void).apply(this, args);
} as typeof Element.prototype.scrollTo;

function nouvelleRacine() {
  racine?.unmount();
  document.getElementById("racine")!.innerHTML = "";
  racine = createRoot(document.getElementById("racine")!);
  appels.length = 0;
  return racine;
}

const harnais = {
  async monter() {
    nouvelleRacine().render(
      createElement(SessionFeedbackSection, {
        studentId: "aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa",
        sessionId: "33333333-3333-4333-8333-111111111111",
        programId: null,
        sessionRefLabel: "Séance R6",
        blocks: BLOCKS,
        exercises: [] as Exercise[],
        cardioBlocks: [] as AdminCardioBlock[],
        sessionMuscleGroup: "Jambes",
      }),
    );
    await new Promise((ok) => setTimeout(ok, 150));
  },
  /** Le rail seul, exercice 1 DÉJÀ terminé et passage armé : un brouillon rouvert. */
  async monterBrouillonRouvert() {
    const vues = orderedStudentSessionBlocks({ blocks: BLOCKS.filter((b) => b.category === "strength") });
    nouvelleRacine().render(
      createElement(SessionCarousel, {
        blocks: vues,
        exercicesTermines: new Set(["ex-1"]),
        avancementArme: true,
        renderStrengthExercise: (ex: Exercise) => createElement("input", { "data-ex": ex.id, defaultValue: "80" }),
        renderCardioPrescription: () => null,
        renderCardioValidation: () => null,
      }),
    );
    await new Promise((ok) => setTimeout(ok, 400));
  },
  rail() {
    const rail = document.querySelector<HTMLElement>("[data-rail-seance]")!;
    const cartes = Array.from(rail.children) as HTMLElement[];
    return { scrollLeft: Math.round(rail.scrollLeft), offsets: cartes.map((c) => c.offsetLeft - rail.offsetLeft), kinds: cartes.map((c) => c.dataset.carteSeance ?? "") };
  },
  appels: () => [...appels],
  etats(carte: number) {
    const rail = document.querySelector<HTMLElement>("[data-rail-seance]")!;
    return Array.from(rail.children[carte].querySelectorAll<HTMLElement>("[data-etat-serie]")).map((e) => e.dataset.etatSerie ?? "");
  },
  couleursBordure(carte: number) {
    const rail = document.querySelector<HTMLElement>("[data-rail-seance]")!;
    return Array.from(rail.children[carte].querySelectorAll<HTMLElement>("[data-etat-serie]")).map((e) => {
      const ligne = e.closest<HTMLElement>(".border-l-2")!;
      return getComputedStyle(ligne).borderLeftColor;
    });
  },
  geometrieSeries(carte: number) {
    const rail = document.querySelector<HTMLElement>("[data-rail-seance]")!;
    return Array.from(rail.children[carte].querySelectorAll<HTMLElement>("[data-etat-serie]")).map((e) => {
      const grille = e.parentElement!;
      const champs = Array.from(grille.querySelectorAll<HTMLElement>("input"));
      const hauts = champs.map((c) => Math.round(c.getBoundingClientRect().top));
      return {
        uneLigne: new Set([Math.round(e.getBoundingClientRect().top / 10), ...hauts.map((h) => Math.round(h / 10))]).size <= 2 && new Set(hauts).size === 1,
        hauteurMin: Math.min(...champs.map((c) => c.getBoundingClientRect().height)),
        deborde: grille.scrollWidth > grille.clientWidth + 1,
      };
    });
  },
  dialogueVideoOuvert: () => Boolean(document.querySelector('[role="dialog"]')),
};

(window as unknown as { __r6: typeof harnais }).__r6 = harnais;
