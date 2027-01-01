/**
 * LOT R6 — INTERFACE COMPACTE DE MUSCULATION ET DE CARDIO.
 *
 *   A. états visuels des séries : lecture stricte (une valeur invalide ne
 *      coche jamais), série dorée unique, règles R4 par mode et type de charge ;
 *   B. carte d'exercice : nom → démonstration, une ligne par série, couleurs
 *      d'état, aucune information perdue ;
 *   C. parcours : une seule carte par bloc cardio, passage automatique borné ;
 *   D. cardio : valeurs prescrites préremplies, confirmées seulement par
 *      « Bloc terminé » ou par la modification d'une mesure ; format enregistré
 *      inchangé ;
 *   E. invariants de source : aucune dépendance ajoutée, sauvegarde et
 *      hors ligne non touchés, prefers-reduced-motion respecté.
 *
 * Rendu serveur uniquement (`renderToString`) : les interactions au doigt et
 * au clavier sont couvertes par les harnais Chromium (seance-carousel-render…).
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { createElement } from "react";
import { renderToString } from "react-dom/server";

import { CardioBlockFeedbackForm } from "../../components/student/CardioBlockFeedbackForm";
import { StudentCardioBlockCard } from "../../components/student/StudentCardioBlockCard";
import { ExerciseFeedbackCard } from "../../components/student/ExerciseFeedbackCard";
import {
  emptyCardioBlockDraft,
  isBlockResultEmpty,
  realizedFromDraft,
  type CardioBlockDraft,
  type CardioBlockPrescribedSnapshot,
} from "../../lib/cardio-feedback";
import {
  appliquerModificationCardio,
  champsCardioPertinents,
  mesuresAffichees,
  mesuresPrescrites,
  mesuresVierges,
} from "../../lib/cardio-preremplissage";
import {
  etatsVisuelsSeries,
  exerciceTermineVisuel,
  lireChargeStricte,
  motifSerieIncomplete,
  repetitionsLisibles,
  type EtatVisuelSerie,
} from "../../lib/force/etats-visuels-series";
import type { ExigencesSerie } from "../../lib/force/prescription";
import { construireWorkoutFeedbackPayload, type ContexteRetour, type EtatFormulaireRetour } from "../../lib/workout-feedback-payload";
import { aplatirEnCartes, carteSuivanteApresTerminaison, categorieCarte } from "../../lib/student-session-carousel";
import type { StudentSessionBlockView } from "../../lib/student-session-blocks";
import type { PreviousExercisePerf } from "../../lib/previous-performance";
import type { Exercise, ExerciseFeedback } from "../../types";

let réussis = 0;
let échecs = 0;
function test(nom: string, fn: () => void) {
  try {
    fn();
    réussis += 1;
    console.log(`ok - ${nom}`);
  } catch (erreur) {
    échecs += 1;
    console.log(`not ok - ${nom}`);
    console.log(erreur);
  }
}
const lire = (chemin: string) => readFileSync(new URL(`../../${chemin}`, import.meta.url), "utf8");
const sansCommentaires = (source: string) =>
  source.replace(/\{\s*\/\*[\s\S]*?\*\/\s*\}/g, "").replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
const propre = (html: string) => html.replaceAll("<!-- -->", "");

const EXTERNE: ExigencesSerie = { mode: null, typeCharge: "externe" };
const s = (loadUsed: string, repsDone: string, rpe = "", rir?: string) => ({ loadUsed, repsDone, rpe, ...(rir !== undefined ? { rir } : {}) });

/* ═══ A. ÉTATS VISUELS ═══ */

test("A1. une valeur invalide ne coche jamais (charge ou répétitions)", () => {
  const invalides = [
    s("abc", "8"), s("0", "8"), s("-5", "8"), s("machine", "8"), s("80 kg kg", "8"), s("1001", "8"),
    s("80", "x"), s("80", "0"), s("80", "8-10"), s("80", "8,5"), s("80", "1000"),
  ];
  for (const serie of invalides) {
    assert.equal(etatsVisuelsSeries(EXTERNE, [serie])[0], "incomplete", JSON.stringify(serie));
  }
});

test("A2. valeurs lisibles : entier, décimale à virgule ou point, « kg », par haltère", () => {
  for (const charge of ["80", "82,5", "82.5", "80 kg", "80kg", "24 kg / haltère", "24 kg/haltere"]) {
    assert.notEqual(etatsVisuelsSeries(EXTERNE, [s(charge, "8")])[0], "incomplete", charge);
  }
  assert.deepEqual(lireChargeStricte("externe", "24 kg / haltère"), { ok: true, valeurKg: 24, unite: "par_haltere" });
  assert.deepEqual(lireChargeStricte("externe", "82,5"), { ok: true, valeurKg: 82.5, unite: "totale" });
  assert.equal(repetitionsLisibles(" 12 "), true);
});

test("A3. une seule série dorée : la première terminée à la charge la plus lourde", () => {
  const etats = etatsVisuelsSeries(EXTERNE, [s("80", "8"), s("90", "6"), s("85", "6")]);
  assert.deepEqual(etats, ["terminee", "terminee-doree", "terminee"]);
});

test("A4. égalité de charge maximale : la PREMIÈRE série dorée, les autres vertes (décimales comprises)", () => {
  assert.deepEqual(etatsVisuelsSeries(EXTERNE, [s("82,5", "5"), s("82.5", "5"), s("82,5 kg", "4")]), ["terminee-doree", "terminee", "terminee"]);
});

test("A5. une série incomplète, même plus lourde, reste grise et ne prend pas l'or", () => {
  assert.deepEqual(etatsVisuelsSeries(EXTERNE, [s("80", "8"), s("100", ""), s("", "")]), ["terminee-doree", "incomplete", "vide"]);
});

test("A6. mode RPE : le RPE réalisé est obligatoire et lisible", () => {
  const rpe: ExigencesSerie = { mode: "rpe", typeCharge: "externe" };
  assert.deepEqual(etatsVisuelsSeries(rpe, [s("80", "8"), s("80", "8", "11"), s("80", "8", "8,5")]), ["incomplete", "incomplete", "terminee-doree"]);
});

test("A7. mode RIR : le RIR réalisé est obligatoire, un RPE ne suffit pas", () => {
  const rir: ExigencesSerie = { mode: "rir", typeCharge: "externe" };
  assert.deepEqual(etatsVisuelsSeries(rir, [s("80", "8", "8"), s("80", "8", "", "2")]), ["incomplete", "terminee-doree"]);
  assert.equal(etatsVisuelsSeries(rir, [s("80", "8", "", "12")])[0], "incomplete");
});

test("A8. mode pourcentage : charge et répétitions suffisent", () => {
  const pct: ExigencesSerie = { mode: "pourcentage", typeCharge: "externe" };
  assert.deepEqual(etatsVisuelsSeries(pct, [s("96", "5")]), ["terminee-doree"]);
});

test("A9. poids du corps : aucune charge demandée, coche sur les répétitions, aucune série dorée", () => {
  const pdc: ExigencesSerie = { mode: null, typeCharge: "poids_du_corps" };
  assert.deepEqual(etatsVisuelsSeries(pdc, [s("", "12"), s("", "10")]), ["terminee", "terminee"]);
});

test("A10. lest et assistance : distincts ; forme enregistrée relue ; la moins assistée est la plus lourde", () => {
  const lest: ExigencesSerie = { mode: null, typeCharge: "lest" };
  assert.deepEqual(etatsVisuelsSeries(lest, [s("+10 kg", "8"), s("15", "6")]), ["terminee", "terminee-doree"]);
  const assistance: ExigencesSerie = { mode: null, typeCharge: "assistance" };
  assert.deepEqual(etatsVisuelsSeries(assistance, [s("assistance 30 kg", "8"), s("20", "8")]), ["terminee", "terminee-doree"]);
  assert.equal(lireChargeStricte("lest", "24 kg / haltère").ok, false, "un lest n'est jamais par haltère");
});

test("A11. charges par haltère et totales mêlées : une série dorée PAR UNITÉ (décision du 01/01/2027)", () => {
  // ⚠️ RÈGLE CHANGÉE PAR DÉCISION DU PROPRIÉTAIRE (01/01/2027). La première
  // version de R6 ne dorait aucune série quand les unités se mêlaient ; la
  // décision validée compare chaque unité séparément. Voir aussi F1 à F12.
  assert.deepEqual(etatsVisuelsSeries(EXTERNE, [s("24 kg / haltère", "8"), s("50", "8")]), ["terminee-doree", "terminee-doree"]);
});

test("A12. exercice terminé seulement si toutes les séries sont lisibles", () => {
  assert.equal(exerciceTermineVisuel(EXTERNE, [s("80", "8"), s("abc", "8")]), false);
  assert.equal(exerciceTermineVisuel(EXTERNE, [s("80", "8"), s("82,5", "8")]), true);
  assert.equal(exerciceTermineVisuel(EXTERNE, []), false);
});

/* ═══ B. CARTE D'EXERCICE ═══ */

function exercice(p: Partial<Exercise> = {}): Exercise {
  return { id: "ex-1", name: "Squat", sets: 3, reps: "5", restSeconds: 180, tempo: "", recommendedLoad: "", videoUrl: "https://youtu.be/dQw4w9WgXcQ",
    libraryExerciseId: "lib-squat", recommendedRpe: "8", ...p };
}
function saisie(series: [string, string, string][]): ExerciseFeedback {
  return { studentId: "e", sessionId: "s", exerciseId: "ex-1", exerciseName: "Squat", rpe: null, comment: "",
    sets: series.map(([l, r, rpe], i) => ({ studentId: "e", sessionId: "s", exerciseId: "ex-1", setNumber: i + 1, loadUsed: l, repsDone: r, rpe })) };
}
function carte(ex: Exercise, fb: ExerciseFeedback, etats: readonly EtatVisuelSerie[] | null) {
  return propre(renderToString(createElement(ExerciseFeedbackCard, {
    exercise: ex, index: 0, feedback: fb, onSetChange: () => {}, onCommentChange: () => {}, etatsSeries: etats,
    previous: { sets: { 1: { loadUsed: "75", repsDone: "5", rpe: 8 } }, exerciseRpe: null, performedAt: "2026-12-01", matchedBy: "library" } as unknown as PreviousExercisePerf,
  })));
}

test("B1. le NOM ouvre la démonstration : bouton dans le titre, 44 px, jamais un lien ni un envoi", () => {
  const html = carte(exercice(), saisie([["", "", ""], ["", "", ""], ["", "", ""]]), null);
  assert.match(html, /<h3[^>]*><button type="button" data-guide="seance-video"[^>]*min-h-11[^>]*><span[^>]*>Squat<\/span><svg[^>]*lucide-circle-play[\s\S]*?<\/svg><span class="sr-only">Voir la démo<\/span><\/button><\/h3>/);
  assert.ok(!html.includes('target="_blank"') && !html.includes("href="));
  const sans = carte(exercice({ videoUrl: "" }), saisie([["", "", ""]]), null);
  assert.ok(sans.includes("Aucune vidéo") && !sans.includes("Voir la démo"));
  assert.match(sans, /<h3[^>]*>Squat<\/h3>/, "sans vidéo, le nom n'est pas un bouton");
});

test("B2. une ligne par série, numéro seul ; la couleur d'état englobe TOUTE la série (cadre + fond)", () => {
  // Retour de contrôle du 01/01/2027 : plus de liseré, plus de « Série N » à l'écran.
  const html = carte(exercice(), saisie([["80", "5", "8"], ["90", "5", "8"], ["", "5", ""]]), ["terminee", "terminee-doree", "incomplete"]);
  // ⚠️ Grille adaptée (retour de contrôle Preview du 01/01/2027 : icône de validation déplacée en fin de série (5ᵉ colonne), colonne du numéro réduite).
  assert.equal(html.split("grid grid-cols-[1.25rem_minmax(0,1.3fr)_minmax(0,1.1fr)_minmax(0,0.8fr)_1rem] gap-1.5 sm:grid-cols-[1.5rem_1fr_1fr_84px_1.25rem] sm:gap-2 items-center").length - 1, 3);
  assert.ok(!html.includes("border-l-2"), "aucun liseré latéral");
  assert.match(html, /data-serie-cadre="1" class="group[^"]*rounded-control border[^"]*border-emerald-500\/50 bg-emerald-500\/10"/);
  assert.match(html, /data-serie-cadre="2" class="group[^"]*rounded-control border[^"]*border-amber-400\/60 bg-amber-400\/10"/);
  assert.match(html, /data-serie-cadre="3" class="group[^"]*rounded-control border[^"]*border-border\/60"/);
  // ⚠️ Adapté (retour de contrôle Preview du 01/01/2027) : l'état reste LU avec
  // le numéro, l'icône visible part en fin de série (voir B7).
  assert.match(html, /data-etat-serie="terminee"[^>]*text-emerald-700[^>]*><span class="sr-only">Série <\/span>1<span class="sr-only">terminée<\/span><\/span>/);
  assert.match(html, /data-etat-serie="terminee-doree"[^>]*text-amber-700[^>]*><span class="sr-only">Série <\/span>2<span class="sr-only">terminée, charge la plus lourde<\/span><\/span>/);
  assert.ok(!/>Série \d/.test(html.replace(/<span class="sr-only">Série <\/span>/g, "")), "« Série » n'est jamais visible");
  assert.equal(html.split("terminee-doree").length - 1, 1, "une seule série dorée");
  assert.ok(html.includes("motion-reduce:transition-none"), "la transition de couleur s'efface sur demande");
});

test("B3. résumé : SEULEMENT ce que les séries n'affichent pas ; rien de perdu ailleurs", () => {
  const ex = exercice({ tempo: "3-1-1", recommendedLoad: "80 kg" });
  const html = carte(ex, saisie([["", "", ""], ["", "", ""], ["", "", ""]]), null);
  const resume = html.match(/data-guide="seance-prescription"[^>]*>([^<]*)</)?.[1] ?? "";
  assert.equal(resume, "3 min de repos · tempo 3-1-1", `résumé lu : « ${resume} »`);
  // Ce qui a quitté le résumé est porté par CHAQUE série.
  assert.equal(html.split('placeholder="Charge (80 kg)"').length - 1, 3, "charge conseillée sur chaque série");
  assert.equal(html.split('placeholder="Reps (5)"').length - 1, 3, "répétitions prescrites sur chaque série");
  assert.equal(html.split('placeholder="RPE 8"').length - 1, 3, "RPE cible sur chaque série");
  for (const texte of ["Retour élève", "Dernières perfs : 75", "Commentaire exercice (optionnel)"]) assert.ok(html.includes(texte), texte);
  assert.ok(!/value="80 kg"/.test(html), "la charge conseillée reste un placeholder, jamais une valeur");
});

test("B4. ce que les séries ne montrent pas reste au résumé (recommandation, séries manquantes)", () => {
  const ex = exercice({ recommendedLoad: "80 kg" });
  // Progression automatique : les séries montrent « Reco … » — la charge conseillée et les reps restent au-dessus.
  const avecReco = propre(renderToString(createElement(ExerciseFeedbackCard, {
    exercise: ex, index: 0, feedback: saisie([["", "", ""], ["", "", ""], ["", "", ""]]), onSetChange: () => {}, onCommentChange: () => {},
    indicateurs: { recommandation: { chargeKg: 82.5, reps: 5 }, unite: "totale" } as never,
  })));
  const resume = avecReco.match(/data-guide="seance-prescription"[^>]*>([^<]*)</)?.[1] ?? "";
  assert.ok(resume.includes("charge conseillée 80 kg") && resume.includes("5 reps"), `résumé lu : « ${resume} »`);
  // Moins de lignes que de séries prescrites : le nombre reste dit.
  const partiel = carte(ex, saisie([["", "", ""]]), null);
  assert.ok((partiel.match(/data-guide="seance-prescription"[^>]*>([^<]*)</)?.[1] ?? "").startsWith("3 séries"));
});

test("B7. icône de validation EN FIN de série : coche verte, petite couronne dorée, cellule vide sinon", () => {
  const html = carte(exercice(), saisie([["80", "5", "8"], ["90", "5", "8"], ["", "5", ""]]), ["terminee", "terminee-doree", "incomplete"]);
  // Dernier élément de la ligne, APRÈS le champ RPE de la même série.
  assert.match(html, /aria-label="RPE série 1[^"]*"[^>]*\/><span aria-hidden="true" data-icone-serie="1" class="[^"]*text-emerald-700[^"]*"><svg[^>]*lucide-check[\s\S]*?<\/svg><\/span><\/div>/);
  assert.match(html, /aria-label="RPE série 2[^"]*"[^>]*\/><span aria-hidden="true" data-icone-serie="2" class="[^"]*text-amber-700[^"]*"><svg[^>]*lucide-crown[\s\S]*?<\/svg><\/span><\/div>/);
  assert.match(html, /aria-label="RPE série 3[^"]*"[^>]*\/><span aria-hidden="true" data-icone-serie="3" class="[^"]*"><\/span><\/div>/);
  assert.equal(html.split("lucide-crown").length - 1, 1, "une seule couronne");
  assert.equal(html.split("lucide-check").length - 1, 1, "une seule coche");
  // La cellule du numéro ne contient plus que le chiffre et des textes lus.
  const numeros = html.match(/data-etat-serie="[^"]*"[^>]*>(?:<span class="sr-only">[^<]*<\/span>|\d)*<\/span>/g) ?? [];
  assert.equal(numeros.length, 3, "plus aucune icône à côté du numéro");
});

test("B8. « Dernières perfs » SOUS la série, centré sur les trois champs (mêmes colonnes)", () => {
  // Le jeu d'essai porte un historique pour la série 1 seulement.
  const html = carte(exercice(), saisie([["", "", ""], ["", "", ""], ["", "", ""]]), null);
  assert.equal(html.split("Dernières performances série").length - 1, 1);
  for (const n of [1]) {
    const cadre = html.slice(html.indexOf(`data-serie-cadre="${n}"`), n < 3 ? html.indexOf(`data-serie-cadre="${n + 1}"`) : undefined);
    const repere = cadre.indexOf(`aria-label="Dernières performances série ${n}"`);
    assert.ok(repere > 0, `repère de la série ${n}`);
    assert.ok(repere > cadre.lastIndexOf("<input"), `série ${n} : le repère vient APRÈS les champs`);
    assert.match(cadre, new RegExp(`<div class="grid grid-cols-\\[1\\.25rem[^"]*_1rem\\] gap-1\\.5 sm:grid-cols-\\[1\\.5rem_1fr_1fr_84px_1\\.25rem\\] sm:gap-2"><span aria-label="Dernières performances série ${n}" class="col-span-3 col-start-2 block min-w-0 text-center `));
  }
});

test("B5. message explicite sous une série grise — masqué pendant la saisie de CETTE série", () => {
  const html = propre(renderToString(createElement(ExerciseFeedbackCard, {
    exercise: exercice(), index: 0, feedback: saisie([["machine 40", "8", ""], ["80", "5", ""]]), onSetChange: () => {}, onCommentChange: () => {},
    etatsSeries: ["incomplete", "terminee"], motifsSeries: ["la charge doit être un nombre de kilos (ex. 82,5 ou 24 kg / haltère)", null],
  })));
  assert.match(html, /<p data-motif-serie="1" class="[^"]*group-focus-within:hidden">La charge doit être un nombre de kilos \(ex\. 82,5 ou 24 kg \/ haltère\)\.<\/p>/);
  assert.ok(!html.includes('data-motif-serie="2"'), "aucun message sur une série terminée");
});

test("B6. « Importer », « Filmer » et le remplacement sur UNE ligne ; libellés courts sur téléphone, complets pour les lecteurs d'écran", () => {
  const html = propre(renderToString(createElement(ExerciseFeedbackCard, {
    exercise: exercice(), index: 0, feedback: saisie([["", "", ""]]), onSetChange: () => {}, onCommentChange: () => {},
    studentId: "e", videoPath: null, onVideoChange: () => {}, onSubstituteChange: () => {},
  })));
  const ligne = html.match(/<div class="flex flex-wrap items-center gap-2"><input type="file"[\s\S]*?<\/div><p/)?.[0] ?? "";
  assert.ok(ligne.includes("Importer une vidéo"), "importer dans la ligne");
  assert.ok(ligne.includes('data-guide="seance-remplacement"') && ligne.includes("Exercice indisponible"), "remplacement dans la même ligne");
  // ⚠️ Adapté (retour de contrôle Preview du 01/01/2027, boutons encore sur deux
  // lignes en largeur ≥ sm) : libellé court à TOUTES les largeurs, libellé
  // complet pour les lecteurs d'écran, aucun retour à la ligne dans un bouton.
  assert.match(ligne, /<span aria-hidden="true">Importer<\/span><span class="sr-only">Importer une vidéo<\/span>/);
  assert.match(ligne, /<span aria-hidden="true">Remplacer<\/span><span class="sr-only">Exercice indisponible<\/span>/);
  assert.ok(!ligne.includes("sm:not-sr-only") && !/class="sm:hidden"/.test(ligne), "aucun libellé long visible en grand écran");
  assert.equal(ligne.split("whitespace-nowrap").length - 1, 2, "importer et remplacer ne passent jamais à la ligne");
  // Sans champ vidéo (chemin sans compte), le remplacement reste monté seul, comme avant.
  const seul = propre(renderToString(createElement(ExerciseFeedbackCard, {
    exercise: exercice(), index: 0, feedback: saisie([["", "", ""]]), onSetChange: () => {}, onCommentChange: () => {}, onSubstituteChange: () => {},
  })));
  assert.ok(seul.includes("Exercice indisponible") && !seul.includes("Importer une vidéo"));
});

/* ═══ C. PARCOURS ═══ */

const vueCardio = { kind: "cardio", id: "c1", title: "Footing", colorKey: "blue", cardioType: "continuous", segments: [], rounds: 1 } as unknown as StudentSessionBlockView;
const vueForce = (id: string, n: number) =>
  ({ kind: "strength", id, title: null, colorKey: "gray", exercises: Array.from({ length: n }, (_, i) => exercice({ id: `${id}-${i}` })) }) as unknown as StudentSessionBlockView;

test("C1. un bloc cardio = UNE carte ; catégories MUSCULATION / CARDIO seulement", () => {
  const cartes = aplatirEnCartes([vueForce("b1", 2), vueCardio, vueForce("b2", 1)]);
  assert.deepEqual(cartes.map((c) => c.kind), ["exercice", "exercice", "cardio", "exercice"]);
  assert.deepEqual(cartes.map(categorieCarte), ["MUSCULATION", "MUSCULATION", "CARDIO", "MUSCULATION"]);
});

test("C2. passage automatique : carte suivante, jamais au-delà de la dernière, jamais depuis le cardio", () => {
  const cartes = aplatirEnCartes([vueForce("b1", 2), vueCardio]);
  const vide = new Set<string>();
  assert.equal(carteSuivanteApresTerminaison({ cartes, actif: 0, avant: vide, apres: new Set(["b1-0"]) }), 1);
  assert.equal(carteSuivanteApresTerminaison({ cartes, actif: 1, avant: vide, apres: new Set(["b1-1"]) }), 2);
  const seul = aplatirEnCartes([vueForce("b1", 1)]);
  assert.equal(carteSuivanteApresTerminaison({ cartes: seul, actif: 0, avant: vide, apres: new Set(["b1-0"]) }), null, "dernière carte");
  assert.equal(carteSuivanteApresTerminaison({ cartes, actif: 2, avant: vide, apres: new Set(["b1-0"]) }), null);
  assert.equal(carteSuivanteApresTerminaison({ cartes, actif: 0, avant: new Set(["b1-0"]), apres: new Set(["b1-0"]) }), null, "déjà terminé (brouillon rouvert) : aucun saut");
});

test("C3. le rail : une carte cardio rend prescription ET formulaire ; flèche « Suivant » ; mouvement réduit respecté", () => {
  const rail = sansCommentaires(lire("components/student/SessionCarousel.tsx"));
  assert.match(rail, /renderCardioPrescription\(carte\.view\)\}\s*\{renderCardioValidation\(carte\.view\)\}/);
  assert.ok(!rail.includes("cardio-validation"));
  assert.ok(rail.includes("prefers-reduced-motion: reduce") && rail.includes('reduit ? "auto" : "smooth"'));
  assert.ok(rail.includes("Suivant") && rail.includes("ChevronRight") && rail.includes('aria-label={precedent ? "Carte précédente" : "Carte suivante"}'));
  assert.ok(rail.includes("carteActive.contains(document.activeElement)"), "le saut attend la sortie du champ actif");
  // Retour de contrôle du 01/01/2027 : plus de liseré de 4 px, la couleur du bloc atténuée fait le tour de la carte.
  assert.ok(!rail.includes("border-l-4") && rail.includes("rounded-card border ${bordureCarte(carte)}"));
  assert.ok(/border-purple-500\/25/.test(rail) && /border-blue-500\/25/.test(rail), "couleur du bloc à 25 %");
  // Aucun zoom au double toucher sur le parcours ni sur le formulaire ; le pincement reste possible.
  assert.ok(rail.includes("touch-manipulation"));
  assert.ok(sansCommentaires(lire("components/student/SessionFeedbackSection.tsx")).includes("max-w-3xl touch-manipulation"));
  assert.ok(!lire("app/layout.tsx").includes("maximumScale") && !lire("app/layout.tsx").includes("userScalable"), "le zoom de l'utilisateur n'est jamais bloqué");
});

/* ═══ D. CARDIO ═══ */

const PRESCRIT: CardioBlockPrescribedSnapshot = { durationSeconds: 1500, distanceMeters: 5500, elevationGainMeters: null, repetitions: null };

test("D1. la prescription au format du brouillon, par la conversion existante", () => {
  assert.deepEqual(mesuresPrescrites(PRESCRIT), { hours: "", minutes: "25", seconds: "", distanceKm: "5,5", repetitionsDone: "", elevation: "" });
  assert.deepEqual(mesuresPrescrites({ durationSeconds: 3725, distanceMeters: null, elevationGainMeters: 320, repetitions: 6 }),
    { hours: "1", minutes: "2", seconds: "5", distanceKm: "", repetitionsDone: "6", elevation: "320" });
});

test("D2. prérempli affiché, brouillon vide : rien ne part tant que rien n'est confirmé", () => {
  const vide = emptyCardioBlockDraft();
  const affichees = mesuresAffichees(vide, PRESCRIT);
  assert.equal(affichees.preremplies, true);
  assert.equal(affichees.valeurs.minutes, "25");
  const conversion = realizedFromDraft(vide);
  assert.ok(conversion.realized && isBlockResultEmpty(conversion.realized), "aucune réalisation envoyée");
});

test("D3. « Bloc terminé » coché : valider sans ressaisir — les valeurs prescrites deviennent la réalisation", () => {
  const apres = appliquerModificationCardio(emptyCardioBlockDraft(), PRESCRIT, { completed: true });
  const conversion = realizedFromDraft(apres);
  assert.equal(conversion.error, null);
  assert.equal(conversion.realized?.completed, true);
  assert.equal(conversion.realized?.durationSeconds, 1500);
  assert.equal(conversion.realized?.distanceMeters, 5500);
});

test("D4. autre chose réalisé : modifier une mesure confirme les autres et garde la modification", () => {
  const apres = appliquerModificationCardio(emptyCardioBlockDraft(), PRESCRIT, { distanceKm: "4,8" });
  assert.equal(apres.minutes, "25");
  assert.equal(apres.distanceKm, "4,8");
  assert.equal(apres.completed, false);
  // Une fois confirmé, un champ vidé reste vide : la prescription ne revient pas.
  const vidé = appliquerModificationCardio(apres, PRESCRIT, { minutes: "" });
  assert.equal(vidé.minutes, "");
  assert.equal(mesuresAffichees(vidé, PRESCRIT).preremplies, false);
});

test("D5. un commentaire, une douleur ou un RPE seuls ne déclarent aucune mesure", () => {
  let brouillon: CardioBlockDraft = emptyCardioBlockDraft();
  brouillon = appliquerModificationCardio(brouillon, PRESCRIT, { comment: "pas fait" });
  brouillon = appliquerModificationCardio(brouillon, PRESCRIT, { painLevel: "légère" });
  brouillon = appliquerModificationCardio(brouillon, PRESCRIT, { rpe: "6" });
  assert.equal(mesuresVierges(brouillon), true);
  assert.equal(realizedFromDraft(brouillon).realized?.distanceMeters, null);
  assert.equal(realizedFromDraft(brouillon).realized?.rpe, 6, "RPE facultatif, conservé s'il est saisi");
});

test("D6. paramètres pertinents : ce qui est prescrit ou déjà saisi ; bloc libre : durée et distance", () => {
  const vide = emptyCardioBlockDraft();
  assert.deepEqual(champsCardioPertinents({ ...PRESCRIT, distanceMeters: null }, vide), { duree: true, distance: false, repetitions: false, denivele: false });
  assert.deepEqual(champsCardioPertinents({ durationSeconds: null, distanceMeters: null, elevationGainMeters: null, repetitions: null }, vide),
    { duree: true, distance: true, repetitions: false, denivele: false });
  assert.equal(champsCardioPertinents({ ...PRESCRIT, distanceMeters: null }, { ...vide, distanceKm: "3" }).distance, true, "une saisie existante reste visible");
});

test("D7. formulaire : valeurs préremplies dans les champs, signalées, RPE facultatif", () => {
  const html = propre(renderToString(createElement(CardioBlockFeedbackForm, {
    blockId: "c1", blockLabel: "Footing", prescribed: PRESCRIT, draft: emptyCardioBlockDraft(), error: null, onChange: () => {},
  })));
  assert.ok(html.includes('data-cardio-prerempli="true"'));
  assert.match(html, /value="25"[^>]*italic text-muted-foreground|italic text-muted-foreground[^>]*value="25"/);
  assert.match(html, /value="5,5"/);
  assert.ok(html.includes("Non renseigné"), "le RPE reste facultatif");
  assert.ok(!html.includes("Dénivelé réalisé") && !html.includes("Répétitions terminées"), "aucun champ inutile");
  const saisi = propre(renderToString(createElement(CardioBlockFeedbackForm, {
    blockId: "c1", blockLabel: "Footing", prescribed: PRESCRIT, draft: { ...emptyCardioBlockDraft(), minutes: "30", distanceKm: "6" }, error: null, onChange: () => {},
  })));
  assert.ok(!saisi.includes("data-cardio-prerempli") && !saisi.includes("italic"), "une saisie réelle n'est jamais grisée");
});

test("D8. carte cardio du parcours : un seul titre (celui du bandeau), un seul cadre", () => {
  const section = sansCommentaires(lire("components/student/SessionFeedbackSection.tsx"));
  assert.ok(section.includes("reglagesZones={reglagesZonesEleve} dansParcours />"), "prescription rendue sans son titre ni son cadre");
  assert.ok(/onChange=\{\(next\) => patchBlockDraft\(block\.id, next\)\}\s*dansParcours/.test(section), "formulaire sans rappel du nom du bloc");
  const formulaire = propre(renderToString(createElement(CardioBlockFeedbackForm, {
    blockId: "c1", blockLabel: "Bloc 1 — Échauffement", prescribed: PRESCRIT, draft: emptyCardioBlockDraft(), error: null, onChange: () => {}, dansParcours: true,
  })));
  assert.ok(!formulaire.includes("Bloc 1 — Échauffement") && formulaire.includes("Réalisation du bloc"));
  const horsParcours = propre(renderToString(createElement(CardioBlockFeedbackForm, {
    blockId: "c1", blockLabel: "Bloc 1 — Échauffement", prescribed: PRESCRIT, draft: emptyCardioBlockDraft(), error: null, onChange: () => {},
  })));
  assert.ok(horsParcours.includes("Bloc 1 — Échauffement"), "hors du parcours, le formulaire est celui d'avant");
  const vue = vueCardio as unknown as Parameters<typeof StudentCardioBlockCard>[0]["block"];
  const prescription = propre(renderToString(createElement(StudentCardioBlockCard, { block: vue, dansParcours: true })));
  assert.ok(prescription.includes('data-guide="seance-carte-cardio"'), "l'ancre de visite guidée reste posée");
  assert.ok(!prescription.includes("<h2") && !prescription.includes("border-l-4") && !prescription.includes("rounded-card"), "ni second titre, ni second cadre");
  const autonome = propre(renderToString(createElement(StudentCardioBlockCard, { block: vue })));
  assert.ok(autonome.includes("<h2") && autonome.includes("border-l-4"), "hors du parcours, la carte est celle d'avant");
});

/* ═══ F. DÉCISIONS DU 01/01/2027 : OR PAR UNITÉ, ASSISTANCE, POIDS DU CORPS, COHÉRENCE ═══ */

const PDC: ExigencesSerie = { mode: null, typeCharge: "poids_du_corps" };
const ASSISTANCE: ExigencesSerie = { mode: null, typeCharge: "assistance" };

test("F1. poids du corps : séries cochées vertes, JAMAIS dorées — aucune charge nulle prise pour un maximum", () => {
  assert.deepEqual(etatsVisuelsSeries(PDC, [s("", "12"), s("", "15"), s("0", "10")]), ["terminee", "terminee", "terminee"]);
  // Même si des nombres traînent dans le champ charge, rien n'est comparé au poids du corps.
  assert.deepEqual(etatsVisuelsSeries(PDC, [s("10", "12"), s("20", "12")]), ["terminee", "terminee"]);
});

test("F2. assistance : la PLUS FAIBLE assistance est dorée (30 → vert, 20 → doré, 25 → vert)", () => {
  assert.deepEqual(etatsVisuelsSeries(ASSISTANCE, [s("30", "8"), s("20", "8"), s("25", "8")]), ["terminee", "terminee-doree", "terminee"]);
});

test("F3. égalité d'assistance : la première série terminée est retenue", () => {
  assert.deepEqual(etatsVisuelsSeries(ASSISTANCE, [s("assistance 20 kg", "8"), s("20", "8"), s("25", "8")]), ["terminee-doree", "terminee", "terminee"]);
});

test("F4. charges totales uniquement : une seule série dorée", () => {
  assert.deepEqual(etatsVisuelsSeries(EXTERNE, [s("40", "8"), s("42", "8"), s("42 kg", "6")]), ["terminee", "terminee-doree", "terminee"]);
});

test("F5. charges par haltère uniquement : une seule série dorée", () => {
  assert.deepEqual(etatsVisuelsSeries(EXTERNE, [s("20 kg / haltère", "10"), s("22 kg / haltère", "8"), s("21 kg / haltère", "8")]), ["terminee", "terminee-doree", "terminee"]);
});

test("F6. unités mêlées : une série dorée par unité (42 kg total, 22 kg / haltère)", () => {
  const etats = etatsVisuelsSeries(EXTERNE, [s("40", "8"), s("42", "8"), s("20 kg / haltère", "8"), s("22 kg / haltère", "8")]);
  assert.deepEqual(etats, ["terminee", "terminee-doree", "terminee", "terminee-doree"]);
});

test("F7. aucune conversion ni doublement : 30 kg / haltère ne bat pas 50 kg total, et inversement", () => {
  // Doublée, 30 kg / haltère vaudrait 60 kg et prendrait l'or des charges totales.
  assert.deepEqual(etatsVisuelsSeries(EXTERNE, [s("50", "8"), s("30 kg / haltère", "8")]), ["terminee-doree", "terminee-doree"]);
  // Comparée directement, 45 (par haltère) battrait 40 (total) : les deux restent dorées, chacune dans son unité.
  assert.deepEqual(etatsVisuelsSeries(EXTERNE, [s("45 kg / haltère", "8"), s("40", "8"), s("44 kg / haltère", "8")]), ["terminee-doree", "terminee-doree", "terminee"]);
  assert.deepEqual(lireChargeStricte("externe", "30 kg / haltère"), { ok: true, valeurKg: 30, unite: "par_haltere" });
});

test("F8. formats numériques valides, et formats historiques légitimes (jamais dorés)", () => {
  for (const charge of ["82", "82,5", "82.5", "82 kg", "82,5kg", "24 kg / haltère", "24 kg/haltere", "1000"]) {
    assert.equal(motifSerieIncomplete(EXTERNE, s(charge, "8")), null, charge);
  }
  for (const historique of ["Poids du corps", "+10 kg", "assistance 20 kg"]) {
    assert.equal(motifSerieIncomplete(EXTERNE, s(historique, "8")), null, historique);
  }
  assert.deepEqual(etatsVisuelsSeries(EXTERNE, [s("+10 kg", "8"), s("Poids du corps", "8")]), ["terminee", "terminee"], "jamais comparés aux charges externes");
  assert.equal(motifSerieIncomplete({ mode: null, typeCharge: "lest" }, s("+10 kg", "8")), null, "lest relu sur son type");
});

test("F9. formats texte invalides : refusés avec leur motif, sans correction", () => {
  for (const charge of ["machine 40", "machine 40 kg", "abc", "8-10", "60-70 kg", "0", "-5", "1001", "+0 kg", "assistance 0 kg"]) {
    assert.equal(motifSerieIncomplete(EXTERNE, s(charge, "8")), "charge-illisible", charge);
  }
  for (const reps of ["8-10", "x", "0", "8,5"]) {
    assert.equal(motifSerieIncomplete(EXTERNE, s("80", reps)), "repetitions-illisibles", reps);
  }
  assert.equal(motifSerieIncomplete(ASSISTANCE, s("24 kg / haltère", "8")), "charge-illisible", "une assistance n'est jamais par haltère");
});

const ELEVE_F = "aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa";
const SEANCE_F = "33333333-3333-4333-8333-111111111111";
function etatF(series: { loadUsed: string; repsDone: string; rpe?: string }[]): EtatFormulaireRetour {
  const exercice: ExerciseFeedback = {
    studentId: ELEVE_F, sessionId: SEANCE_F, exerciseId: "ex-libre", exerciseName: "Squat", rpe: null, comment: "",
    sets: series.map((x, i) => ({ studentId: ELEVE_F, sessionId: SEANCE_F, exerciseId: "ex-libre", setNumber: i + 1, loadUsed: x.loadUsed, repsDone: x.repsDone, rpe: x.rpe ?? "" })),
  };
  return { exerciseFeedback: { "ex-libre": exercice }, cardioPayloads: [], substitutions: {}, videosExercice: {}, completed: true, globalRpe: "", globalComment: "", painText: "", durationMinutes: "" };
}
const contexteF = (visuelles: boolean): ContexteRetour => ({
  studentId: ELEVE_F, sessionKey: SEANCE_F, sessionRefLabel: "Force", sessionId: SEANCE_F, programId: null, performedAt: "2027-01-01",
  exigencesSeries: {},
  ...(visuelles ? { exigencesVisuelles: { "ex-libre": EXTERNE } } : {}),
});

test("F10. cohérence coche ↔ validation finale : une série entamée grise est refusée, une série cochée acceptée", () => {
  const echantillon = ["80", "82,5", "24 kg / haltère", "+10 kg", "Poids du corps", "machine 40", "abc", "8-10", "0", "-5", ""];
  for (const charge of echantillon) {
    for (const reps of ["8", "", "x"]) {
      const serie = s(charge, reps);
      const etat = etatsVisuelsSeries(EXTERNE, [serie])[0];
      if (etat === "vide") continue;
      const construction = construireWorkoutFeedbackPayload(etatF([{ loadUsed: charge, repsDone: reps }]), contexteF(true));
      assert.equal(construction.ok, etat !== "incomplete", `charge « ${charge} », reps « ${reps} » : coche ${etat}, envoi ${construction.ok}`);
    }
  }
  const refus = construireWorkoutFeedbackPayload(etatF([{ loadUsed: "machine 40", repsDone: "8" }]), contexteF(true));
  assert.ok(!refus.ok && refus.erreur === "Série 1 incomplète — Squat : la charge doit être un nombre de kilos (ex. 82,5 ou 24 kg / haltère).", refus.ok ? "" : refus.erreur);
});

test("F11. la saisie n'est ni convertie ni corrigée : la charge part telle que tapée", () => {
  const construction = construireWorkoutFeedbackPayload(etatF([{ loadUsed: "82,5", repsDone: "5" }, { loadUsed: "24 kg / haltère", repsDone: "8" }]), contexteF(true));
  assert.ok(construction.ok);
  if (construction.ok) {
    assert.deepEqual(construction.payload.exercises[0].sets.map((x) => x.loadUsed), ["82,5", "24 kg / haltère"]);
  }
  // Sans le contexte R6 (appelant ancien), la validation reste celle d'avant.
  assert.equal(construireWorkoutFeedbackPayload(etatF([{ loadUsed: "machine 40", repsDone: "8" }]), contexteF(false)).ok, true);
});

test("F12. cohérence du passage automatique : exercice terminé ⇔ aucune série avec motif", () => {
  const cas = [["80", "8"], ["82,5", "5"], ["machine 40", "8"], ["80", "8-10"], ["+10 kg", "6"], ["", "8"]];
  for (const [a, b] of cas) {
    for (const [c, d] of cas) {
      const series = [s(a, b), s(c, d)];
      assert.equal(exerciceTermineVisuel(EXTERNE, series), series.every((x) => motifSerieIncomplete(EXTERNE, x) === null), JSON.stringify(series));
    }
  }
  const section = sansCommentaires(lire("components/student/SessionFeedbackSection.tsx"));
  assert.ok(section.includes("exigencesVisuelles: Object.fromEntries(exigencesParExercice)"), "la validation finale reçoit les exigences de la coche");
  assert.ok(section.includes("exerciceTermineVisuel(exigences, saisie.sets)"), "le passage automatique suit la même règle");
});

/* ═══ E. INVARIANTS ═══ */

test("E1. l'écran de séance s'appuie sur les états R6 ; aucune règle R4 réécrite", () => {
  const section = sansCommentaires(lire("components/student/SessionFeedbackSection.tsx"));
  assert.ok(section.includes("etatsVisuelsSeries(exigences, saisie.sets)") && section.includes("exerciceTermineVisuel(exigences, saisie.sets)"));
  const moduleEtats = sansCommentaires(lire("lib/force/etats-visuels-series.ts"));
  assert.ok(moduleEtats.includes("etatSerie(exigences, serie)"), "l'état R4 reste la base");
  assert.ok(!/parseLoad|calculerChargePrescrite|incr/.test(moduleEtats), "aucun moteur de charge parallèle");
});

/*
 * ⚠️ SCEAU R5 → R6 (raison écrite, instruction projet n° 7). Empreintes
 * SHA-256 des fichiers de sauvegarde, hors ligne, API et migrations, relevées
 * le 01/01/2027 sur la copie propre « 1443ed9 + patch R1–R5 validé »
 * (SHA-256 du patch 36acd96c…f1ec59). Le lot R6 ne doit en modifier aucun :
 * toute évolution future de ces fichiers exige de mettre ce sceau à jour
 * consciemment, avec sa raison.
 */
const SCEAU_SAUVEGARDE_R5: readonly (readonly [string, string])[] = [
  ["lib/api/authz.ts", "1dfce6e715357c296cab2cd13172ed7c039c7adb1aac3df10465863cabca2ee4"],
  ["lib/api/lire-corps-borne.ts", "f9ee626b706712e7d395f04c0497b5e4c920149b7f5cfceb227e44c356ca1e7b"],
  ["lib/api/schemas/analyse-photo.ts", "cf4784d1b3ff5c8fd3c5bdcc0dd6a6aa25287918f1fabf33dcc2ab135648b763"],
  ["lib/api/schemas/brevo.ts", "d2a503d567fea0540d181f33ced330e574ccf2b0dca4a827bf3559e2e6dc52d2"],
  ["lib/api/schemas/coaches.ts", "1b85bf310f7d4c80d5fdc13748a7c184d32c520fe7dd6a190ad21ce90ce49e56"],
  ["lib/api/schemas/common.ts", "f0f72ab33275ab8f3ac4bfd25132ed62fa28145ad30ff90365f5377ddcb90a86"],
  ["lib/api/schemas/email.ts", "e7b88d98c24873f1156645932840b6c5c6ce1cc0253c4a25b46c9ee2d7554443"],
  ["lib/api/schemas/food-bridge.ts", "c63b03ed4a7e94a10f43587d51678a1e3a2301017d68fd29e6cc001c14a944fe"],
  ["lib/api/schemas/magasins.ts", "11d4660ff64175cf8b433d694c9c9a0580b3e6934141ce0e6b6ed09ebadda8dc"],
  ["lib/api/schemas/newsletter.ts", "bdfc994688da33d837ce0dc7ed97de49b976762566f5c6267f81de13b5635828"],
  ["lib/api/schemas/stripe.ts", "2bf025735588950ed8d25d5180ee09e8c59c320b25618bcb089f53b550bbe4cf"],
  ["lib/api/schemas/students.ts", "eef598bd731ac06c4995b2ea9410537a6897178ed0d696928111d3b9ac060065"],
  ["lib/api/schemas/subscription-templates.ts", "f2a1515148910a3c493e68280e41e8877827cd5f1e8cf1ac65db11e061cd0b99"],
  ["lib/api/schemas/workout-feedback.ts", "ee3740642c202be81ad7fefdc376c0a33de5cb94ec4b03773a3aa1d2e4702573"],
  ["lib/api/validate.ts", "fa7d22948a8e47b278544c23a73791761b78f6d839b0d398bf6c6114ff422352"],
  ["lib/api/workout-feedback-controles.ts", "3041b8a9a11b0cd71c3c65bc15c37dd90d353db437c60f4ac6c2da8a0d2b423f"],
  ["lib/offline/brouillon-differe.ts", "e75ba25702e3062ecf5a633c71b6e23637b5ab57b71d0d7a7201173b377075ce"],
  ["lib/offline/deconnexion.ts", "e80807673ffcfb22d9bbb68fdeb44d81728f1ce1188c7e66ce3cf0b7a951f06a"],
  ["lib/offline/depot.ts", "20dd8e412a3f065b28bcb59e697f31e10b836792231f0809352482545db1a2d4"],
  ["lib/offline/idb.ts", "3e41342ce6bbf78ee78976c9c183215ff7875881e8e9d563378e4a48bc108c93"],
  ["lib/offline/identite.ts", "3d8efab16e556875c3bf5638e6e6500a0b2eb13fdeb4e228669e3565b38f8212"],
  ["lib/offline/priorite-etat.ts", "f350937986a4934d7447e133cb01937c60958cb0efd8ac54e10800a1dced5eac"],
  ["lib/offline/schema.ts", "71a92e95ceb6ac1aac16020f1cb803bd71b67f7088e01b64600fed52db187749"],
  ["lib/offline/seance-du-jour.ts", "a8afe6a8c9494e48f86b69162fcf10b8714334aa3feeacbebd298082d4c75efe"],
  ["lib/offline/snapshot-seance.ts", "484cf932558c5744b3fac46be1241b6d08b88704e32b93e1f3d6e81b6ddabc85"],
  ["lib/offline/soumission.ts", "ae6753deb3423a92aa930ee450ef9b795431574802a3ea86ac9e1afcdfafff65"],
  ["lib/offline/source-donnees.ts", "15b8f82ca41a243ab47f00bc6d963118541dad7fad2b13da060660728d829903"],
  ["lib/offline/synchronisateur.ts", "6d3c5fef34c40336dbe41b1b52ccddc2fdc56a4f6f0a716c921af67290c3a2cf"],
  ["lib/supabase/workout-feedback.ts", "4c98ce57a602da035eeff8e83a1c86b9831316a70d327b115179cc711adbab04"],
  // ⚠️ MIS À JOUR CONSCIEMMENT le 01/01/2027 (décision « R6 — corrections
  // finales », point 5) : la validation finale applique la règle de la coche.
  // Seul ajout : le contexte `exigencesVisuelles` et la boucle « COHÉRENCE
  // AVEC LA COCHE » ; les règles R4 et la forme enregistrée sont inchangées.
  // Empreinte R5 d'origine : b39d46207bf3346d1b04f5f0cc006018f49ac94758ca65b70fc7d47a71b5d9f1.
  ["lib/workout-feedback-payload.ts", "c0cab188ed5db5c33d327185694f6630eaeade9b0cf10e6ef4085263cfcab203"],
  ["hooks/useSynchronisation.ts", "23f7ba5d2ed01c297e548edb46cc51a6ba8bbea10ac6b8ba527616b604487ef9"],
  ["hooks/useSupabaseWorkoutFeedback.ts", "5e0236aa3e655b5d7801a399231a6029aa9c661ab78e9b63181273b39ad85474"],
  // ⚠️ SCEAU MIS À JOUR CONSCIEMMENT (lot R7, autorisé le 01/01/2027) :
  // `lib/cardio-feedback.ts` reçoit le champ optionnel `series` de
  // l'enveloppe v2 (lecture des lignes, totaux calculés, réouverture). Avant
  // R7 : cbbc368e0b6f4d108366615c8007fff0baad18bf2919138443d47c952f3f6a85.
  // Puis protections autorisées le même jour : valeurs vides non écrites,
  // commentaire du bloc borné à 2 000 caractères, taille de l'enveloppe
  // vérifiée avant l'envoi (version R7 initiale : 2adae3e7…a7227).
  // Couvert par scripts/tests/cardio-series.mts (S5 à S23).
  ["lib/cardio-feedback.ts", "315b02f8e1701cb41e40e32a451160f7350ebf568b7b954892a5b1c973e76ca6"],
  ["lib/supabase/detection-records.ts", "f2655b354615cb48efd76da2506e403586fe599a1cb0b6b85ed0ad39ec32adf8"],
  ["app/api/student/workout-feedback/route.ts", "125d84b69b22c984ba7047b3953117f9eb9f8d85d020dff9c030871404b1df6d"],
  ["app/api/admin/presentiel/workout-feedback/route.ts", "23ce0dfeb6548516328e663b02f6ba7b2c67b195806457b5c98f43d43ee48c26"],
  ["supabase/migrations/20261231120000_force_records_eleve_et_rir_realise.sql", "13de2e33f4b78ffad2f8b14960a3b32c40948248b2c910ddc8ec34f3c9deb2e8"],
  ["supabase/migrations/20261231130000_force_mouvements_sbd.sql", "2265d7205241582202a2e2ae0e05522434bc50282cd74e790b5df998524fb0b0"],
  ["supabase/migrations/20261231140000_force_prescription_intensite.sql", "4f9a9c6d21bb1fa0478034d856def14911ed7b8a2defa027f855eb85c1563db4"],
  ["supabase/migrations/20261231150000_force_detection_records.sql", "b54761c0fed9507ae32d4cc9ed10aa50605540101099df76144ca54b55c1931a"],
];

test("E2. sauvegarde, brouillons, outbox, synchronisation, API, détection R5 et migrations : intacts depuis R5", () => {
  for (const [fichier, empreinte] of SCEAU_SAUVEGARDE_R5) {
    assert.equal(createHash("sha256").update(readFileSync(new URL(`../../${fichier}`, import.meta.url))).digest("hex"), empreinte, fichier);
  }
});

/*
 * ⚠️ SCEAU DES DÉPENDANCES (raison écrite) : SHA-256 de
 * JSON.stringify({ dependencies, devDependencies }) du package.json de
 * 1443ed9, relevé le 01/01/2027. R1 à R6 n'ajoutent que des scripts de test.
 * Lu sans git, pour rester vrai sur une copie propre (git archive + patch).
 */
const SCEAU_DEPENDANCES_1443ED9 = "7b00249a4974c395c36d86a8b57350e20848a0096ccd973e68cc706af7612e1a";

test("E3. aucune dépendance ajoutée ni retirée", () => {
  const paquet = JSON.parse(lire("package.json")) as { dependencies: unknown; devDependencies: unknown };
  const empreinte = createHash("sha256").update(JSON.stringify({ dependencies: paquet.dependencies, devDependencies: paquet.devDependencies })).digest("hex");
  assert.equal(empreinte, SCEAU_DEPENDANCES_1443ED9);
});

console.log(`\n${réussis} réussis, ${échecs} échecs`);
process.exit(échecs === 0 ? 0 : 1);
