import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";

import {
  NOMBRE_DOMINANTS,
  SOURCE_LOCALISANTE,
  construireBilanMusculaire,
  musclesDeSerie,
  type ContexteMusculaire,
  type ExerciceDeSeance,
  type FicheMusculaire,
} from "../../lib/bilan-muscles";
import {
  PART_MUSCLE_PRINCIPAL,
  PART_MUSCLES_SECONDAIRES,
  repartitionMusculaire,
} from "../../lib/coefficients-musculaires";
import { BODY_ZONES } from "../../lib/muscle-heatmap";
import { construireBilanFinSeance, seriesRetenues, tonnageDeSerie } from "../../lib/session-completion";
import {
  KG_PAR_LIVRE,
  convertirLivresEnKg,
  getEffectiveLoadKg,
  muscleGroupOrder,
  normalizeMuscleGroups,
  parseLoad,
} from "../../lib/training-metrics";
import type { AdminExerciseFeedbackEntry, AdminStudentFeedback } from "../../types";

/**
 * B2 — BILAN DE SÉANCE : charges kg/lb, coefficients et muscles dominants.
 *
 * CE QUE CETTE SUITE PROUVE
 *   - les saisies en kilogrammes sont lues EXACTEMENT comme avant (L1), et
 *     `parseLoad` lui-même ne lit toujours pas les livres (L8) : le moteur de
 *     progression n'est pas touché ;
 *   - une livre vaut 0,45359237 kg, haltères, fourchettes et lest compris ;
 *   - les coefficients font 1 pour CHAQUE exercice (C3, exhaustif) ;
 *   - les muscles sont ceux de l'exercice RÉELLEMENT fait, et une
 *     correspondance douteuse n'est jamais inventée (M3 à M8) ;
 *   - le classement est celui attendu sur des séances calculées à la main (K).
 *
 * CE QU'ELLE NE PEUT PAS PROUVER
 *   Que les fiches de banque en production sont bien renseignées : c'est une
 *   donnée, pas du code. Le bilan le rend visible (`sources`, `partiel`).
 */

let réussis = 0;
let échecs = 0;

function test(nom: string, fn: () => void) {
  try {
    fn();
    réussis += 1;
    console.log(`ok - ${nom}`);
  } catch (erreur) {
    échecs += 1;
    console.error(`ÉCHEC - ${nom}`);
    console.error(erreur);
  }
}

const proche = (reel: number, attendu: number, message?: string) =>
  assert.ok(Math.abs(reel - attendu) < 1e-6, `${message ?? ""} attendu ${attendu}, obtenu ${reel}`);

/* ═══ Fabriques ═══ */

let compteur = 0;
function serie(partiel: Partial<AdminExerciseFeedbackEntry> & { exerciseName: string }): AdminExerciseFeedbackEntry {
  compteur += 1;
  return {
    setNumber: compteur,
    loadUsed: "",
    repsDone: "",
    rpe: null,
    comment: "",
    ...partiel,
  };
}

function retour(entries: AdminExerciseFeedbackEntry[]): AdminStudentFeedback {
  return {
    id: "retour-1",
    studentId: "eleve-1",
    type: "entrainement",
    sessionId: "seance-1",
    refLabel: "Séance",
    date: "2026-11-30",
    completed: true,
    rpe: null,
    pain: "",
    comment: "",
    exerciseEntries: entries,
    status: "a-traiter",
    coachReply: "",
    createdAt: "2026-11-30T10:00:00Z",
    updatedAt: "2026-11-30T10:00:00Z",
  } as AdminStudentFeedback;
}

const FICHES = new Map<string, FicheMusculaire>([
  ["lib-dc", { muscleGroup: "pectoraux", secondaryMuscles: ["triceps", "épaules"] }],
  ["lib-squat", { muscleGroup: "quadriceps", secondaryMuscles: [] }],
  ["lib-traction", { muscleGroup: "dos", secondaryMuscles: ["biceps"] }],
  ["lib-curl", { muscleGroup: "biceps", secondaryMuscles: [] }],
  ["lib-dips", { muscleGroup: "triceps", secondaryMuscles: ["pectoraux"] }],
  ["lib-rameur", { muscleGroup: "cardio", secondaryMuscles: [] }],
]);

const EXERCICES: ExerciceDeSeance[] = [
  { id: "ex-dc", name: "Développé couché", libraryExerciseId: "lib-dc", muscleGroup: "pectoraux" },
  { id: "ex-squat", name: "Squat", libraryExerciseId: "lib-squat", muscleGroup: "quadriceps" },
  { id: "ex-traction", name: "Tractions", libraryExerciseId: "lib-traction" },
  { id: "ex-curl", name: "Curl", libraryExerciseId: "lib-curl" },
  { id: "ex-libre", name: "Fentes", libraryExerciseId: null, muscleGroup: "Fessiers, quadriceps" },
  { id: "ex-vide", name: "Mystère", libraryExerciseId: null, muscleGroup: "" },
  { id: "ex-rameur", name: "Rameur", libraryExerciseId: "lib-rameur" },
];

const CONTEXTE: ContexteMusculaire = { exercicesSeance: EXERCICES, fiches: FICHES };

/* ═══════════════════════════════════════════════════════════════════════
 * L — CHARGES EN KILOGRAMMES ET EN LIVRES
 * ═══════════════════════════════════════════════════════════════════════ */

const CORPUS_KG = [
  "80 kg",
  "62.5 kg",
  "62,5 kg",
  "+10 kg",
  "24 kg / haltère",
  "24kg/haltere",
  "12-14 kg / haltère",
  "poids du corps",
  "Body weight",
  "machine 40 kg",
  "machine",
  "assisté -20 kg",
  "60-70 kg",
  "30",
  "32,5",
  "",
  "   ",
  "élastique rouge",
  "barre",
];

test("L1. NON-RÉGRESSION kg : chaque saisie existante est lue exactement comme avant", () => {
  for (const saisie of CORPUS_KG) {
    const converti = convertirLivresEnKg(saisie);
    assert.equal(converti, saisie, `la saisie « ${saisie} » ne doit pas être réécrite`);
    assert.deepEqual(parseLoad(converti ?? ""), parseLoad(saisie), saisie);
  }
});

test("L2. 100 lb = 45,359237 kg — la conversion exacte demandée", () => {
  const lu = parseLoad(convertirLivresEnKg("100 lb") ?? "");
  assert.equal(lu.loadType, "kg");
  proche(lu.valueKg ?? NaN, 100 * KG_PAR_LIVRE);
  assert.equal(KG_PAR_LIVRE, 0.45359237);
});

test("L3. toutes les graphies courantes de la livre sont lues", () => {
  for (const saisie of ["100 lb", "100lb", "100 LB", "100 lbs", "100 livres", "100 livre", "100 pounds", "100,0 lb"]) {
    proche(getEffectiveLoadKg(parseLoad(convertirLivresEnKg(saisie) ?? "")) ?? NaN, 45.359237, saisie);
  }
});

test("L4. « 50 lb / haltère » reste PAR haltère, puis doublé", () => {
  const lu = parseLoad(convertirLivresEnKg("50 lb / haltère") ?? "");
  assert.equal(lu.loadType, "kg_per_dumbbell");
  proche(getEffectiveLoadKg(lu) ?? NaN, 2 * 50 * KG_PAR_LIVRE);
});

test("L5. une fourchette en livres devient une fourchette en kg (moyenne, estimée)", () => {
  const lu = parseLoad(convertirLivresEnKg("100-120 lb") ?? "");
  proche(lu.valueKg ?? NaN, 110 * KG_PAR_LIVRE);
  assert.equal(lu.isEstimate, true);
});

test("L6. un lest en livres reste un lest (estimation, poids du corps exclu)", () => {
  const lu = parseLoad(convertirLivresEnKg("+20 lb") ?? "");
  proche(lu.valueKg ?? NaN, 20 * KG_PAR_LIVRE);
  assert.equal(lu.isEstimate, true);
});

test("L7. kg ET lb dans la même saisie : AUCUNE des deux n'est choisie", () => {
  assert.equal(convertirLivresEnKg("20 kg + 10 lb"), null);
  assert.equal(tonnageDeSerie({ loadUsed: "20 kg + 10 lb", repsDone: "10" }), null);
});

test("L8. parseLoad n'a PAS appris les livres : le moteur de progression est inchangé", () => {
  assert.deepEqual(parseLoad("100 lb"), { loadType: "other", valueKg: null, isEstimate: true });
});

test("L9. seul le bilan appelle la conversion — aucun autre module de lib/", () => {
  const appelants: string[] = [];
  const parcourir = (dossier: string) => {
    for (const entree of readdirSync(new URL(dossier, import.meta.url), { withFileTypes: true })) {
      const chemin = `${dossier}${entree.name}`;
      if (entree.isDirectory()) parcourir(`${chemin}/`);
      else if (/\.tsx?$/.test(entree.name)) {
        const code = readFileSync(new URL(chemin, import.meta.url), "utf8");
        if (code.includes("convertirLivresEnKg")) appelants.push(chemin.replace("../../", ""));
      }
    }
  };
  parcourir("../../lib/");
  parcourir("../../components/");
  parcourir("../../app/");
  assert.deepEqual(appelants.sort(), ["lib/session-completion.ts", "lib/training-metrics.ts"]);
});

/* ═══════════════════════════════════════════════════════════════════════
 * T — SÉRIES RETENUES ET TONNAGE (moteur existant, réutilisé)
 * ═══════════════════════════════════════════════════════════════════════ */

test("T1. le bilan de la carte lit désormais les livres : 100 lb × 10 = 454 kg", () => {
  const bilan = construireBilanFinSeance({
    feedback: retour([serie({ exerciseId: "ex-dc", exerciseName: "Développé couché", loadUsed: "100 lb", repsDone: "10" })]),
    historique: [],
  });
  assert.equal(bilan.tonnageKg, Math.round(1000 * KG_PAR_LIVRE));
  assert.equal(bilan.tonnagePartiel, false);
});

test("T2. une même série écrite deux fois n'est comptée qu'une fois", () => {
  const a = serie({ exerciseId: "ex-dc", exerciseName: "Développé couché", setNumber: 1, loadUsed: "80 kg", repsDone: "10" });
  const doublon = { ...a };
  const bilan = construireBilanFinSeance({ feedback: retour([a, doublon]), historique: [] });
  assert.equal(bilan.tonnageKg, 800);
  assert.equal(bilan.seriesRealisees, 1);
  assert.equal(bilan.seriesEnDouble, 1);
});

test("T3. sans exerciseId, deux séries homonymes au même numéro sont GARDÉES (blocs distincts possibles)", () => {
  const a = serie({ exerciseName: "Développé couché", setNumber: 1, loadUsed: "80 kg", repsDone: "10" });
  const { series, enDouble } = seriesRetenues([a, { ...a }]);
  assert.equal(series.length, 2);
  assert.equal(enDouble, 0);
});

test("T4. séries vides et cardio écartées ; RPE seul = série faite mais non chiffrable", () => {
  const entries = [
    serie({ exerciseId: "ex-dc", exerciseName: "Développé couché", loadUsed: "", repsDone: "" }),
    serie({ exerciseId: "ex-dc", exerciseName: "Développé couché", loadUsed: "80 kg", repsDone: "10" }),
  ];
  const { series } = seriesRetenues(entries);
  assert.equal(series.length, 1);
  assert.equal(tonnageDeSerie({ loadUsed: "80 kg", repsDone: "" }), null, "répétitions absentes : rien d'inventé");
  assert.equal(tonnageDeSerie({ loadUsed: "poids du corps", repsDone: "12" }), null);
});

/* ═══════════════════════════════════════════════════════════════════════
 * C — COEFFICIENTS (source de vérité unique)
 * ═══════════════════════════════════════════════════════════════════════ */

test("C1. aucun secondaire : 1,00 au principal", () => {
  assert.deepEqual(repartitionMusculaire("quadriceps", []), [{ groupe: "quadriceps", coefficient: 1 }]);
});

test("C2. 0,60 au principal, 0,40 partagés également", () => {
  const parts = repartitionMusculaire("pectoraux", ["triceps", "épaules"]);
  assert.deepEqual(
    parts.map((p) => p.groupe),
    ["pectoraux", "triceps", "épaules"],
  );
  proche(parts[0].coefficient, 0.6);
  proche(parts[1].coefficient, 0.2);
  proche(parts[2].coefficient, 0.2);
  assert.equal(PART_MUSCLE_PRINCIPAL + PART_MUSCLES_SECONDAIRES, 1);
});

test("C3. EXHAUSTIF : la somme vaut 1 pour tout principal et jusqu'à 4 secondaires", () => {
  let cas = 0;
  for (const principal of muscleGroupOrder) {
    const autres = muscleGroupOrder.filter((g) => g !== principal);
    for (let n = 0; n <= 4; n += 1) {
      for (let depart = 0; depart < autres.length; depart += 1) {
        const secondaires = Array.from({ length: n }, (_, i) => autres[(depart + i) % autres.length]);
        const somme = repartitionMusculaire(principal, secondaires).reduce((s, p) => s + p.coefficient, 0);
        proche(somme, 1, `${principal} + [${secondaires.join(", ")}]`);
        cas += 1;
      }
    }
  }
  assert.ok(cas > 1000, `${cas} cas vérifiés`);
});

test("C4. un secondaire égal au principal ou répété ne prend pas de part en plus", () => {
  const parts = repartitionMusculaire("pectoraux", ["pectoraux", "triceps", "Triceps"]);
  assert.deepEqual(parts, [
    { groupe: "pectoraux", coefficient: 0.6 },
    { groupe: "triceps", coefficient: 0.4 },
  ]);
});

test("C5. aucun principal déclaré : aucune répartition inventée", () => {
  assert.deepEqual(repartitionMusculaire("", ["triceps"]), []);
  assert.deepEqual(repartitionMusculaire(null), []);
});

test("C6. étiquette composée : le premier est principal, les suivants secondaires", () => {
  assert.deepEqual(repartitionMusculaire("Fessiers, quadriceps"), [
    { groupe: "fessiers", coefficient: 0.6 },
    { groupe: "quadriceps", coefficient: 0.4 },
  ]);
});

test("C7. TAXONOMIE : chaque groupe canonique se relit en lui-même", () => {
  for (const groupe of muscleGroupOrder) assert.deepEqual(normalizeMuscleGroups(groupe), [groupe], groupe);
});

/* ═══════════════════════════════════════════════════════════════════════
 * M — QUEL EXERCICE A ÉTÉ RÉELLEMENT FAIT
 * ═══════════════════════════════════════════════════════════════════════ */

test("M1. exercice prescrit avec fiche : principal + secondaires de la fiche", () => {
  const m = musclesDeSerie({ exerciseId: "ex-dc", exerciseName: "Développé couché" }, CONTEXTE);
  assert.equal(m.source, "fiche-prescrit");
  assert.deepEqual(
    m.parts.map((p) => p.groupe),
    ["pectoraux", "triceps", "épaules"],
  );
});

test("M2. exercice prescrit sans fiche : son étiquette libre", () => {
  const m = musclesDeSerie({ exerciseId: "ex-libre", exerciseName: "Fentes" }, CONTEXTE);
  assert.equal(m.source, "etiquette-prescrit");
  assert.equal(m.parts[0].groupe, "fessiers");
});

test("M3. REMPLACÉ : ce sont les muscles du remplaçant, pas du prescrit", () => {
  const m = musclesDeSerie(
    {
      exerciseId: "ex-dc",
      exerciseName: "Développé couché",
      substituteExerciseName: "Dips",
      substituteExerciseLibraryId: "lib-dips",
    },
    CONTEXTE,
  );
  assert.equal(m.source, "fiche-remplacant");
  assert.equal(m.parts[0].groupe, "triceps");
});

test("M4. remplaçant dont la fiche a été supprimée : NON LOCALISÉ, jamais le prescrit", () => {
  const m = musclesDeSerie(
    { exerciseId: "ex-dc", exerciseName: "Développé couché", substituteExerciseName: "Dips", substituteExerciseLibraryId: null },
    CONTEXTE,
  );
  assert.deepEqual(m, { source: "remplacant-sans-fiche", parts: [] });
});

test("M5. remplaçant dont la fiche est illisible (archivée) : NON LOCALISÉ", () => {
  const m = musclesDeSerie(
    { exerciseId: "ex-dc", exerciseName: "Développé couché", substituteExerciseName: "Dips", substituteExerciseLibraryId: "lib-archivee" },
    CONTEXTE,
  );
  assert.equal(m.source, "remplacant-sans-fiche");
});

test("M6. sans exerciseId : par nom seulement s'il est unique dans la séance", () => {
  assert.equal(musclesDeSerie({ exerciseName: "développe  COUCHÉ" }, CONTEXTE).source, "fiche-prescrit");
  const ambigu: ContexteMusculaire = {
    fiches: FICHES,
    exercicesSeance: [...EXERCICES, { id: "ex-dc-2", name: "Développé couché", libraryExerciseId: "lib-dc" }],
  };
  assert.equal(musclesDeSerie({ exerciseName: "Développé couché" }, ambigu).source, "exercice-introuvable");
});

test("M7. un exerciseId inconnu de la séance n'est pas rattrapé par le nom", () => {
  assert.equal(musclesDeSerie({ exerciseId: "ex-ailleurs", exerciseName: "Développé couché" }, CONTEXTE).source, "exercice-introuvable");
});

test("M8. AUCUN repli sur les groupes de la séance : sans fiche ni étiquette, non renseigné", () => {
  assert.deepEqual(musclesDeSerie({ exerciseId: "ex-vide", exerciseName: "Mystère" }, CONTEXTE), {
    source: "non-renseigne",
    parts: [],
  });
});

test("M9. seules les trois sources de banque/étiquette localisent", () => {
  assert.deepEqual(
    Object.entries(SOURCE_LOCALISANTE)
      .filter(([, oui]) => oui)
      .map(([s]) => s),
    ["fiche-remplacant", "fiche-prescrit", "etiquette-prescrit"],
  );
});

/* ═══════════════════════════════════════════════════════════════════════
 * K — CLASSEMENT, calculé à la main
 * ═══════════════════════════════════════════════════════════════════════ */

const trois = (exerciseId: string, exerciseName: string, loadUsed: string, repsDone: string) =>
  [1, 2, 3].map((setNumber) => serie({ exerciseId, exerciseName, setNumber, loadUsed, repsDone }));

test("K1. développé 80×10×3 + squat 100×5×3 → quadriceps 1500, pectoraux 1440", () => {
  // TONNAGE (inchangé) — Développé : 2400 kg → pecs 0,6 = 1440 ; triceps 0,2 = 480 ; épaules 480.
  //                      Squat     : 1500 kg → quadriceps 1,0 = 1500.
  // SÉRIES (règle définitive du 01/12/2026) — principal seul : pecs 3,
  // quadriceps 3 ; triceps et épaules (secondaires) : 0, jamais dominants.
  // Ex aequo pecs/quadriceps départagé au tonnage (1500 > 1440).
  // ⚠️ Attendu modifié le 01/12/2026 (règle validée par le coach) : avant,
  // critère « tonnage » et 2 dominants ["quadriceps", "pectoraux"].
  const b = construireBilanMusculaire(
    [...trois("ex-dc", "Développé couché", "80 kg", "10"), ...trois("ex-squat", "Squat", "100 kg", "5")],
    CONTEXTE,
  );
  assert.equal(b.critere, "series");
  assert.deepEqual(b.dominants, ["quadriceps", "pectoraux"], "les secondaires ne complètent pas le podium");
  const seriesParZone = Object.fromEntries(b.zones.map((z) => [z.zone, z.series]));
  assert.equal(seriesParZone.quadriceps, 3);
  assert.equal(seriesParZone.pectoraux, 3);
  assert.equal(seriesParZone.triceps, 0);
  assert.equal(seriesParZone["épaules"], 0);
  const parZone = Object.fromEntries(b.zones.map((z) => [z.zone, z.tonnageKg]));
  proche(parZone.quadriceps, 1500);
  proche(parZone.pectoraux, 1440);
  proche(parZone.triceps, 480);
  proche(parZone["épaules"], 480);
  assert.equal(b.partiel, false);
  assert.equal(NOMBRE_DOMINANTS, 3);
});

test("K2. la somme des parts + le non localisé = le tonnage de la carte (un seul moteur)", () => {
  const entries = [
    ...trois("ex-dc", "Développé couché", "80 kg", "10"),
    ...trois("ex-libre", "Fentes", "20 kg / haltère", "12"),
    ...trois("ex-vide", "Mystère", "50 kg", "8"),
    serie({ exerciseId: "ex-squat", exerciseName: "Squat", loadUsed: "225 lb", repsDone: "5" }),
  ];
  const b = construireBilanMusculaire(entries, CONTEXTE);
  const carte = construireBilanFinSeance({ feedback: retour(entries), historique: [] });
  const somme = b.zones.reduce((s, z) => s + z.tonnageKg, 0) + b.tonnageNonLocaliseKg;
  assert.equal(Math.round(somme), carte.tonnageKg);
  assert.ok(b.tonnageNonLocaliseKg > 0, "l'exercice sans muscle est bien compté à part");
  assert.equal(b.partiel, true);
});

test("K2b. SÉRIES : la somme des séries par muscle + le non localisé = les séries RÉELLEMENT faites", () => {
  // Polyarticulaire (tractions : dos principal, biceps secondaire), remplacé
  // (dips), sans fiche, et des séries prescrites mais laissées vides.
  // ⚠️ Attendus modifiés le 01/12/2026 : les secondaires ne reçoivent plus
  // aucune série (avant : dos 1,8 / biceps 1,2 / triceps 1,8 / pecs 1,2).
  // L'invariant d'origine (somme = séries faites) est conservé tel quel.
  const vides = [1, 2].map((setNumber) => serie({ exerciseId: "ex-dc", exerciseName: "Développé couché", setNumber, loadUsed: "", repsDone: "" }));
  const entries = [
    ...trois("ex-traction", "Tractions", "poids du corps", "8"),
    ...trois("ex-dc", "Développé couché", "40 kg", "10").map((e) => ({ ...e, substituteExerciseName: "Dips", substituteExerciseLibraryId: "lib-dips" })),
    ...trois("ex-vide", "Mystère", "50 kg", "8"),
    ...vides,
  ];
  const b = construireBilanMusculaire(entries, CONTEXTE);
  const faites = seriesRetenues(entries).series.length;
  assert.equal(faites, 9, "les 2 séries vides ne comptent pas");
  const somme = b.zones.reduce((s, z) => s + z.series, 0) + b.seriesNonLocalisees;
  assert.equal(somme, faites);
  const parZone = Object.fromEntries(b.zones.map((z) => [z.zone, z.series]));
  assert.equal(parZone.dos, 3);
  assert.equal(parZone.biceps, undefined, "biceps secondaire au poids du corps : ni série ni tonnage, absent");
  assert.equal(parZone.triceps, 3, "remplaçant : triceps principal");
  assert.equal(parZone.pectoraux, 0, "remplaçant : pectoraux secondaire, 0 série (tonnage seulement)");
});

test("K3. séance entièrement au poids du corps : classement aux séries, signalé partiel", () => {
  const b = construireBilanMusculaire(trois("ex-traction", "Tractions", "poids du corps", "8"), CONTEXTE);
  assert.equal(b.critere, "series");
  // ⚠️ Attendu modifié le 01/12/2026 : avant ["dos", "biceps"] ; le biceps
  // n'est que secondaire des tractions, il ne reçoit aucune série.
  assert.deepEqual(b.dominants, ["dos"]);
  assert.equal(b.seriesNonChiffrees, 3);
  assert.equal(b.partiel, true);
});

test("K4. tractions au poids du corps + curl chargé : classés aux séries du principal", () => {
  // ⚠️ Attendu modifié le 01/12/2026 : classement aux SÉRIES du muscle
  // principal. Avant : ["biceps"] (classement au tonnage).
  // Biceps : 3 (curl) ; dos : 3 (tractions) ; ex aequo → tonnage : biceps
  // 360 kg > dos 0 kg (poids du corps). Le biceps secondaire des tractions
  // n'ajoute rien.
  const b = construireBilanMusculaire(
    [...trois("ex-traction", "Tractions", "poids du corps", "8"), ...trois("ex-curl", "Curl", "12 kg", "10")],
    CONTEXTE,
  );
  assert.equal(b.critere, "series");
  assert.deepEqual(b.dominants, ["biceps", "dos"]);
  assert.equal(b.zones.find((z) => z.zone === "biceps")!.series, 3);
  assert.ok(b.zones.some((z) => z.zone === "dos"), "le dos reste sur la silhouette");
});

test("K5. ex aequo : départage par séries puis par l'ordre fixe des zones", () => {
  const fiches = new Map<string, FicheMusculaire>([
    ["a", { muscleGroup: "mollets", secondaryMuscles: [] }],
    ["b", { muscleGroup: "pectoraux", secondaryMuscles: [] }],
  ]);
  const contexte: ContexteMusculaire = {
    fiches,
    exercicesSeance: [
      { id: "ea", name: "A", libraryExerciseId: "a" },
      { id: "eb", name: "B", libraryExerciseId: "b" },
    ],
  };
  const b = construireBilanMusculaire(
    [serie({ exerciseId: "ea", exerciseName: "A", loadUsed: "50 kg", repsDone: "10" }), serie({ exerciseId: "eb", exerciseName: "B", loadUsed: "50 kg", repsDone: "10" })],
    contexte,
  );
  assert.ok(BODY_ZONES.indexOf("pectoraux") < BODY_ZONES.indexOf("mollets"));
  assert.deepEqual(b.dominants, ["pectoraux", "mollets"]);
});

test("K6. un principal « cardio » n'est jamais placé sur la silhouette", () => {
  const b = construireBilanMusculaire(trois("ex-rameur", "Rameur", "", "500"), CONTEXTE);
  assert.deepEqual(b.zones, []);
  assert.equal(b.critere, "aucun");
  proche(b.seriesNonLocalisees, 3);
});

test("K7. retour vide : aucun dominant, aucun chiffre", () => {
  const b = construireBilanMusculaire([], CONTEXTE);
  assert.deepEqual(b.dominants, []);
  assert.equal(b.critere, "aucun");
  assert.equal(b.partiel, false);
});

test("K8. une série en double n'est pas comptée deux fois dans les muscles", () => {
  const a = serie({ exerciseId: "ex-squat", exerciseName: "Squat", setNumber: 1, loadUsed: "100 kg", repsDone: "5" });
  const b = construireBilanMusculaire([a, { ...a }], CONTEXTE);
  proche(b.zones[0].tonnageKg, 500);
});

test("K9. un exercice remplacé crédite les muscles du remplaçant", () => {
  const entries = trois("ex-dc", "Développé couché", "40 kg", "10").map((e) => ({
    ...e,
    substituteExerciseName: "Dips",
    substituteExerciseLibraryId: "lib-dips",
  }));
  const b = construireBilanMusculaire(entries, CONTEXTE);
  // ⚠️ Attendu modifié le 01/12/2026 : avant ["triceps", "pectoraux"] ; les
  // pectoraux ne sont que secondaires des dips, ils ne reçoivent aucune série.
  assert.deepEqual(b.dominants, ["triceps"]);
  assert.equal(b.sources["fiche-remplacant"], 3);
});

/* ═══════════════════════════════════════════════════════════════════════
 * S — SÉRIES PAR MUSCLE (règle définitive du 01/12/2026)
 *   Chaque série réalisée = 1 série pour le muscle PRINCIPAL, et c'est tout.
 *   Secondaires : 0 série. Le tonnage garde 0,60 / 0,40, indépendant.
 * ═══════════════════════════════════════════════════════════════════════ */

const FICHES_S = new Map<string, FicheMusculaire>([
  ["lib-militaire", { muscleGroup: "épaules", secondaryMuscles: ["triceps"] }],
  ["lib-elevations", { muscleGroup: "épaules", secondaryMuscles: [] }],
  ["lib-curl-barre", { muscleGroup: "biceps", secondaryMuscles: ["avant-bras"] }],
  ["lib-curl-marteau", { muscleGroup: "biceps", secondaryMuscles: ["avant-bras"] }],
  ["lib-curl-pupitre", { muscleGroup: "biceps", secondaryMuscles: [] }],
  ["lib-dc", { muscleGroup: "pectoraux", secondaryMuscles: ["triceps", "épaules"] }],
  ["lib-rowing", { muscleGroup: "dos", secondaryMuscles: ["biceps"] }],
  ["lib-shrug", { muscleGroup: "épaules", secondaryMuscles: ["trapèzes"] }],
  ["lib-squat", { muscleGroup: "quadriceps", secondaryMuscles: ["fessiers", "ischios"] }],
  ["lib-extension", { muscleGroup: "triceps", secondaryMuscles: [] }],
]);
const EXERCICES_S: ExerciceDeSeance[] = [
  { id: "s-mil", name: "Développé militaire", libraryExerciseId: "lib-militaire" },
  { id: "s-elev", name: "Élévations latérales", libraryExerciseId: "lib-elevations" },
  { id: "s-curl", name: "Curl barre", libraryExerciseId: "lib-curl-barre" },
  { id: "s-marteau", name: "Curl marteau", libraryExerciseId: "lib-curl-marteau" },
  { id: "s-pupitre", name: "Curl pupitre", libraryExerciseId: "lib-curl-pupitre" },
  { id: "s-dc", name: "Développé couché", libraryExerciseId: "lib-dc" },
  { id: "s-rowing", name: "Rowing barre", libraryExerciseId: "lib-rowing" },
  { id: "s-shrug", name: "Shrug", libraryExerciseId: "lib-shrug" },
  { id: "s-squat", name: "Squat", libraryExerciseId: "lib-squat" },
  { id: "s-extension", name: "Extension triceps", libraryExerciseId: "lib-extension" },
  { id: "s-homonyme-1", name: "Gainage", libraryExerciseId: null, muscleGroup: "abdos" },
  { id: "s-homonyme-2", name: "Gainage", libraryExerciseId: null, muscleGroup: "abdos" },
];
const CONTEXTE_S: ContexteMusculaire = { exercicesSeance: EXERCICES_S, fiches: FICHES_S };

const nSeries = (n: number, exerciseId: string | undefined, exerciseName: string, loadUsed = "20 kg", repsDone = "10") =>
  Array.from({ length: n }, (_, i) => serie({ exerciseId, exerciseName, setNumber: i + 1, loadUsed, repsDone }));
const seriesDe = (b: ReturnType<typeof construireBilanMusculaire>) => Object.fromEntries(b.zones.map((z) => [z.zone, z.series]));
const tonnageDe = (b: ReturnType<typeof construireBilanMusculaire>) => Object.fromEntries(b.zones.map((z) => [z.zone, z.tonnageKg]));

test("S1. ÉPAULES : 3 développés militaires + 3 élévations = 6 séries ; triceps (secondaire) 0", () => {
  const b = construireBilanMusculaire([...nSeries(3, "s-mil", "Développé militaire"), ...nSeries(3, "s-elev", "Élévations latérales")], CONTEXTE_S);
  const s = seriesDe(b);
  assert.equal(s["épaules"], 6);
  assert.equal(s.triceps, 0);
  assert.deepEqual(b.dominants, ["épaules"], "le triceps secondaire n'est pas affiché");
});

test("S2. BICEPS : 3 curls barre + 3 curls marteau = 6 séries ; avant-bras (secondaire) 0", () => {
  const b = construireBilanMusculaire([...nSeries(3, "s-curl", "Curl barre"), ...nSeries(3, "s-marteau", "Curl marteau")], CONTEXTE_S);
  const s = seriesDe(b);
  assert.equal(s.biceps, 6);
  assert.equal(s["avant-bras"], 0);
  assert.deepEqual(b.dominants, ["biceps"]);
});

test("S3. un même groupe, trois exercices aux nombres de séries différents : 4 + 2 + 5 = 11", () => {
  const b = construireBilanMusculaire(
    [...nSeries(4, "s-curl", "Curl barre"), ...nSeries(2, "s-marteau", "Curl marteau"), ...nSeries(5, "s-pupitre", "Curl pupitre")],
    CONTEXTE_S,
  );
  assert.equal(seriesDe(b).biceps, 11);
  assert.equal(seriesDe(b)["avant-bras"], 0);
});

test("S4. un exercice sur plusieurs groupes : le principal seul reçoit les séries", () => {
  const b = construireBilanMusculaire(nSeries(4, "s-dc", "Développé couché"), CONTEXTE_S);
  const s = seriesDe(b);
  assert.equal(s.pectoraux, 4);
  assert.equal(s.triceps, 0);
  assert.equal(s["épaules"], 0);
  assert.deepEqual(b.dominants, ["pectoraux"]);
});

test("S5. séance à plusieurs groupes : 3 dominants classés aux séries PRINCIPALES, ex aequo au tonnage", () => {
  // Pecs 4 (DC 60 kg) ; dos 4 (rowing 80 kg) ; biceps 3 (curl) — le biceps
  // secondaire du rowing n'ajoute rien ; triceps et épaules (secondaires) : 0.
  const b = construireBilanMusculaire(
    [
      ...nSeries(4, "s-dc", "Développé couché", "60 kg", "10"),
      ...nSeries(4, "s-rowing", "Rowing barre", "80 kg", "10"),
      ...nSeries(3, "s-curl", "Curl barre", "20 kg", "10"),
    ],
    CONTEXTE_S,
  );
  const s = seriesDe(b);
  assert.equal(s.pectoraux, 4);
  assert.equal(s.dos, 4);
  assert.equal(s.biceps, 3);
  // dos (3200 × 0,6 = 1920 kg) devant pecs (2400 × 0,6 = 1440 kg) à séries égales.
  assert.deepEqual(b.dominants, ["dos", "pectoraux", "biceps"]);
  assert.equal(b.dominants.length, NOMBRE_DOMINANTS);
});

test("S5b. un secondaire au tonnage énorme ne passe JAMAIS devant un principal à 1 série", () => {
  // 5 × DC 100 kg → triceps 0,2 × 5000 = 1000 kg de tonnage, 0 série.
  // 1 × extension 10 kg → triceps principal : 1 série.
  // 1 × élévations → épaules principal : 1 série ; épaules secondaires du DC : 0.
  const b = construireBilanMusculaire(
    [...nSeries(5, "s-dc", "Développé couché", "100 kg", "10"), ...nSeries(1, "s-extension", "Extension triceps", "10 kg", "10"), ...nSeries(1, "s-elev", "Élévations latérales", "8 kg", "10")],
    CONTEXTE_S,
  );
  const s = seriesDe(b);
  assert.equal(s.triceps, 1, "seule l'extension compte");
  assert.equal(s["épaules"], 1, "seules les élévations comptent");
  assert.deepEqual(b.dominants, ["pectoraux", "triceps", "épaules"]);
});

test("S6. le TONNAGE garde 0,60 / 0,40, indépendant des séries", () => {
  // Militaire 3 × 20 kg × 10 = 600 kg → épaules 360, triceps 240.
  // Élévations 3 × 20 × 10 = 600 kg → épaules 600.
  const b = construireBilanMusculaire([...nSeries(3, "s-mil", "Développé militaire"), ...nSeries(3, "s-elev", "Élévations latérales")], CONTEXTE_S);
  const t = tonnageDe(b);
  proche(t["épaules"], 360 + 600);
  proche(t.triceps, 240);
  assert.equal(seriesDe(b)["épaules"], 6, "et pourtant 6 séries d'épaules, pas 4,8");
  assert.equal(seriesDe(b).triceps, 0, "et 0 série de triceps malgré 240 kg de tonnage");
});

test("S7. deux secondaires : 0 série chacun, le tonnage les partage (0,2 / 0,2)", () => {
  const b = construireBilanMusculaire(nSeries(2, "s-squat", "Squat", "100 kg", "5"), CONTEXTE_S);
  const s = seriesDe(b);
  const t = tonnageDe(b);
  assert.equal(s.quadriceps, 2);
  assert.equal(s.fessiers, 0);
  assert.equal(s.ischios, 0);
  proche(t.fessiers, 1000 * 0.2);
  proche(t.ischios, 1000 * 0.2);
});

test("S8. DONNÉES MANQUANTES : rien d'inventé, tout est signalé partiel", () => {
  // (a) exerciseId absent de la séance ; (b) nom en double sans exerciseId ;
  // (c) secondaire hors des 12 zones (« trapèzes ») ; (d) une série vide.
  const entries = [
    ...nSeries(2, "s-supprime", "Développé militaire"),
    ...nSeries(2, undefined, "Gainage", "poids du corps", "30"),
    ...nSeries(3, "s-shrug", "Shrug"),
    serie({ exerciseId: "s-elev", exerciseName: "Élévations latérales", loadUsed: "", repsDone: "" }),
  ];
  const b = construireBilanMusculaire(entries, CONTEXTE_S);
  assert.deepEqual(Object.keys(seriesDe(b)), ["épaules"], "seules les épaules du shrug sont placées");
  assert.equal(seriesDe(b)["épaules"], 3, "le principal compte entier même si le secondaire est inconnu");
  assert.equal(b.seriesNonLocalisees, 4, "2 introuvables + 2 homonymes");
  assert.equal(b.secondairesNonLocalises, 3, "3 mentions de trapèzes (tonnage non placé)");
  assert.equal(b.sources["exercice-introuvable"], 4);
  assert.equal(b.partiel, true);
  assert.equal(b.zones.reduce((s, z) => s + z.series, 0) + b.seriesNonLocalisees, seriesRetenues(entries).series.length);
});

test("S9. exerciseId effacé (FK ON DELETE SET NULL) mais nom unique : retrouvé par le nom", () => {
  const b = construireBilanMusculaire(nSeries(3, undefined, "Élévations latérales"), CONTEXTE_S);
  assert.equal(seriesDe(b)["épaules"], 3);
  assert.equal(b.partiel, false);
});

test("S10. une série en double n'ajoute aucune série au muscle", () => {
  const [a] = nSeries(1, "s-elev", "Élévations latérales");
  const b = construireBilanMusculaire([a, { ...a }, ...nSeries(2, "s-mil", "Développé militaire").map((e) => ({ ...e, setNumber: e.setNumber + 1 }))], CONTEXTE_S);
  assert.equal(seriesDe(b)["épaules"], 3);
});

test("S11. toute zone ayant ≥ 1 série est un entier, et toute zone dominante a ≥ 1 série", () => {
  const b = construireBilanMusculaire(
    [...nSeries(3, "s-squat", "Squat", "100 kg", "5"), ...nSeries(2, "s-dc", "Développé couché", "60 kg", "8"), ...nSeries(1, "s-rowing", "Rowing barre", "50 kg", "10")],
    CONTEXTE_S,
  );
  for (const z of b.zones) assert.ok(Number.isInteger(z.series), `${z.zone} : ${z.series}`);
  for (const d of b.dominants) assert.ok(seriesDe(b)[d] >= 1, `${d} dominant sans série`);
  assert.deepEqual(b.dominants, ["quadriceps", "pectoraux", "dos"]);
});

console.log(`\n${réussis} réussis, ${échecs} échecs`);
if (échecs > 0) process.exit(1);
