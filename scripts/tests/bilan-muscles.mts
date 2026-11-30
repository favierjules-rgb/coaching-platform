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
  // Développé : 2400 kg → pecs 0,6 = 1440 ; triceps 0,2 = 480 ; épaules 480.
  // Squat     : 1500 kg → quadriceps 1,0 = 1500.
  const b = construireBilanMusculaire(
    [...trois("ex-dc", "Développé couché", "80 kg", "10"), ...trois("ex-squat", "Squat", "100 kg", "5")],
    CONTEXTE,
  );
  assert.equal(b.critere, "tonnage");
  assert.deepEqual(b.dominants, ["quadriceps", "pectoraux"]);
  const parZone = Object.fromEntries(b.zones.map((z) => [z.zone, z.tonnageKg]));
  proche(parZone.quadriceps, 1500);
  proche(parZone.pectoraux, 1440);
  proche(parZone.triceps, 480);
  proche(parZone["épaules"], 480);
  assert.equal(b.partiel, false);
  assert.equal(NOMBRE_DOMINANTS, 2);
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
  // Polyarticulaire (rowing : dos 0,6 + biceps 0,4), remplacé (dips), sans
  // fiche, et des séries prescrites mais laissées vides (non faites).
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
  proche(somme, faites);
  const parZone = Object.fromEntries(b.zones.map((z) => [z.zone, z.series]));
  proche(parZone.dos, 3 * 0.6);
  proche(parZone.biceps, 3 * 0.4);
  proche(parZone.triceps, 3 * 0.6, "remplaçant : triceps principal");
  proche(parZone.pectoraux, 3 * 0.4, "remplaçant : pectoraux secondaire");
});

test("K3. séance entièrement au poids du corps : classement aux séries, signalé partiel", () => {
  const b = construireBilanMusculaire(trois("ex-traction", "Tractions", "poids du corps", "8"), CONTEXTE);
  assert.equal(b.critere, "series");
  assert.deepEqual(b.dominants, ["dos", "biceps"]);
  assert.equal(b.seriesNonChiffrees, 3);
  assert.equal(b.partiel, true);
});

test("K4. tractions au poids du corps + curl chargé : le dos est sollicité mais ne domine pas", () => {
  const b = construireBilanMusculaire(
    [...trois("ex-traction", "Tractions", "poids du corps", "8"), ...trois("ex-curl", "Curl", "12 kg", "10")],
    CONTEXTE,
  );
  assert.equal(b.critere, "tonnage");
  assert.deepEqual(b.dominants, ["biceps"]);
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
  assert.deepEqual(b.dominants, ["triceps", "pectoraux"]);
  assert.equal(b.sources["fiche-remplacant"], 3);
});

console.log(`\n${réussis} réussis, ${échecs} échecs`);
if (échecs > 0) process.exit(1);
