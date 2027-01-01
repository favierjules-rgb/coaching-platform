/**
 * HARNAIS NAVIGATEUR DU LOT R6 — monté dans Chromium par
 * `scripts/tests/seance-compacte-render.mts`. Le vrai `SessionFeedbackSection`
 * (chemin sans compte : aucune écriture réseau), et un rail seul pour le cas
 * « brouillon rouvert ».
 */
import { createRoot, type Root } from "react-dom/client";
import { flushSync } from "react-dom";
import { createElement } from "react";

import { SessionCarousel } from "@/components/student/SessionCarousel";
import { ExerciseFeedbackCard } from "@/components/student/ExerciseFeedbackCard";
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
  /** Couleur du CADRE et du FOND de chaque série (lot R6 : la couleur englobe toute la série). */
  couleursBordure(carte: number) {
    const rail = document.querySelector<HTMLElement>("[data-rail-seance]")!;
    return Array.from(rail.children[carte].querySelectorAll<HTMLElement>("[data-serie-cadre]")).map((cadre) => {
      const style = getComputedStyle(cadre);
      return `${style.borderTopColor}|${style.borderLeftColor}|${style.backgroundColor}`;
    });
  },
  /** La carte d'exercice seule, avec vidéo et remplacement (chemin réel), dans une largeur donnée. */
  async monterCarteActions(largeur: number) {
    nouvelleRacine().render(
      createElement("div", { style: { width: `${largeur}px` } },
        createElement(ExerciseFeedbackCard, {
          exercise: { ...exercice("ex-a", "Squat", 0, "https://youtu.be/dQw4w9WgXcQ"), libraryExerciseId: "lib-a" } as unknown as Exercise,
          index: 0,
          feedback: { studentId: "e", sessionId: "s", exerciseId: "ex-a", exerciseName: "Squat", rpe: null, comment: "",
            sets: [1, 2].map((n) => ({ studentId: "e", sessionId: "s", exerciseId: "ex-a", setNumber: n, loadUsed: "", repsDone: "", rpe: "" })) },
          onSetChange: () => {}, onCommentChange: () => {},
          studentId: "e", videoPath: null, onVideoChange: () => {}, onSubstituteChange: () => {},
        })),
    );
    await new Promise((ok) => setTimeout(ok, 150));
  },
  /**
   * Retour de contrôle du 01/01/2027 : une carte à deux séries remplies
   * (verte puis dorée) avec « Dernières perfs » sur chacune. Rendu SYNCHRONE
   * (flushSync) : aucune attente arbitraire.
   */
  monterCarteSeries(largeur: number) {
    const racineCarte = nouvelleRacine();
    flushSync(() => racineCarte.render(
      createElement("div", { style: { width: `${largeur}px` } },
        createElement(ExerciseFeedbackCard, {
          exercise: exercice("ex-a", "Leg extension", 0) as unknown as Exercise,
          index: 0,
          feedback: { studentId: "e", sessionId: "s", exerciseId: "ex-a", exerciseName: "Leg extension", rpe: null, comment: "",
            sets: [["47", "14"], ["56", "12"]].map(([charge, reps], i) => ({ studentId: "e", sessionId: "s", exerciseId: "ex-a", setNumber: i + 1, loadUsed: charge, repsDone: reps, rpe: "" })) },
          previous: { sets: { 1: { loadUsed: "47", repsDone: "14", rpe: null }, 2: { loadUsed: "47", repsDone: "12", rpe: null } }, exerciseRpe: null, performedAt: null, matchedBy: "name" },
          etatsSeries: ["terminee", "terminee-doree"],
          onSetChange: () => {}, onCommentChange: () => {},
        } as never)),
    ));
  },
  /** Géométrie mesurée de chaque série de la carte montée seule. */
  geometrieCarteSeries() {
    const boite = (e: Element) => e.getBoundingClientRect();
    const texte = (e: Element) => { const r = document.createRange(); r.selectNodeContents(e); return r.getBoundingClientRect(); };
    return Array.from(document.querySelectorAll<HTMLElement>("#racine [data-serie-cadre]")).map((cadre) => {
      const ligne = cadre.querySelector<HTMLElement>("[data-etat-serie]")!.parentElement!;
      const champs = Array.from(ligne.querySelectorAll("input")).map(boite);
      const icone = cadre.querySelector<HTMLElement>("[data-icone-serie]");
      const repere = cadre.querySelector<HTMLElement>("[aria-label^='Dernières performances']");
      const t = repere ? texte(repere) : null;
      return {
        cadreGauche: boite(cadre).left, cadreDroite: boite(cadre).right,
        chargeGauche: champs[0].left, dernierDroite: champs[champs.length - 1].right,
        champsBas: Math.max(...champs.map((c) => c.bottom)),
        iconeGauche: icone ? boite(icone).left : null,
        iconeClasse: icone?.querySelector("svg")?.getAttribute("class") ?? "",
        iconeDansLigne: icone?.parentElement === ligne,
        repere: t ? { haut: t.top, gauche: t.left, droite: t.right } : null,
      };
    });
  },
  ligneActions() {
    const boutons = Array.from(document.querySelectorAll<HTMLButtonElement>("button")).filter((b) =>
      /Importer une vidéo|Filmer|Exercice indisponible/.test(b.textContent ?? ""));
    const racine = document.getElementById("racine")!.firstElementChild as HTMLElement;
    return {
      // Le libellé VISIBLE : la version courte (aria-hidden) quand elle est affichée.
      libelles: boutons.map((b) => {
        const court = b.querySelector<HTMLElement>('span[aria-hidden="true"]');
        return (court && getComputedStyle(court).display !== "none" ? court.textContent : b.innerText)?.trim() ?? "";
      }),
      hauts: boutons.map((b) => Math.round(b.getBoundingClientRect().top)),
      deborde: racine.scrollWidth > racine.clientWidth + 1,
    };
  },
  largeurPage: () => ({ scrollWidth: document.documentElement.scrollWidth, innerWidth: window.innerWidth }),
  actionTactile: () => getComputedStyle(document.querySelector("[data-rail-seance]")!.parentElement!).touchAction,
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
