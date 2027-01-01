/**
 * FORCE R4 — DE LA SAISIE À LA PERSISTANCE, Y COMPRIS HORS LIGNE.
 *
 * Couvre le chemin réel, sans réseau ni navigateur :
 *   saisie de la série (RPE / RIR réalisés) → `construireWorkoutFeedbackPayload`
 *   (règles par mode) → file d'attente hors ligne (`soumettreRetour`, dépôt
 *   en mémoire) → échec de synchronisation sans perte → synchronisation →
 *   corps serveur (`corpsPourServeur`) → schéma strict de la route →
 *   `saveWorkoutFeedback` (base factice) → `exercise_set_feedback.rir`.
 * Plus : brouillons et payloads antérieurs au lot R4 (sans RIR) acceptés et
 * inchangés, snapshot hors ligne portant les records, charge calculée sans
 * réseau.
 */
process.env.TZ = "Europe/Paris";

import assert from "node:assert/strict";

import { workoutFeedbackPayloadSchema } from "../../lib/api/schemas/workout-feedback";
import { prescriptionAffichee } from "../../lib/force/prescription-seance";
import type { EntreeRecord } from "../../lib/force/records";
import { DepotOffline, MoteurMemoire } from "../../lib/offline/depot";
import { assemblerSnapshot, charge, lireSnapshotPourSeance } from "../../lib/offline/snapshot-seance";
import { soumettreRetour } from "../../lib/offline/soumission";
import { synchroniser, type Transport } from "../../lib/offline/synchronisateur";
import { saveWorkoutFeedback } from "../../lib/supabase/workout-feedback";
import {
  construireWorkoutFeedbackPayload,
  corpsPourServeur,
  exigencesDesExercices,
  type ContexteRetour,
  type EtatFormulaireRetour,
} from "../../lib/workout-feedback-payload";
import type { AdminStudentFeedback, ExerciseFeedback, WorkoutSession } from "../../types";

let réussis = 0;
let échecs = 0;
async function test(nom: string, fn: () => Promise<void> | void) {
  try {
    await fn();
    réussis += 1;
    console.log(`ok - ${nom}`);
  } catch (erreur) {
    échecs += 1;
    console.log(`not ok - ${nom}`);
    console.log(erreur);
  }
}

const ELEVE = "aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa";
const AUTH = "11111111-1111-4111-8111-aaaaaaaaaaaa";
const SEANCE = "33333333-3333-4333-8333-111111111111";
const EX_POURCENT = "66666666-6666-4666-8666-000000000001";
const EX_RPE = "66666666-6666-4666-8666-000000000002";
const EX_RIR = "66666666-6666-4666-8666-000000000003";
const EX_LIBRE = "66666666-6666-4666-8666-000000000004";
const DATE = "2026-12-14";

type Serie = { setNumber: number; loadUsed: string; repsDone: string; rpe: string; rir?: string };
function exercice(id: string, nom: string, series: Serie[]): ExerciseFeedback {
  return {
    studentId: ELEVE,
    sessionId: SEANCE,
    exerciseId: id,
    exerciseName: nom,
    sets: series.map((s) => ({ studentId: ELEVE, sessionId: SEANCE, exerciseId: id, ...s })),
    rpe: null,
    comment: "",
  };
}
function s(setNumber: number, loadUsed: string, repsDone: string, rpe = "", rir?: string): Serie {
  return { setNumber, loadUsed, repsDone, rpe, ...(rir !== undefined ? { rir } : {}) };
}
function etat(exercices: ExerciseFeedback[]): EtatFormulaireRetour {
  return {
    exerciseFeedback: Object.fromEntries(exercices.map((e) => [e.exerciseId, e])),
    cardioPayloads: [],
    substitutions: {},
    videosExercice: {},
    completed: true,
    globalRpe: "",
    globalComment: "",
    painText: "",
    durationMinutes: "",
  };
}
const EX_PDC = "66666666-6666-4666-8666-000000000005";
const EX_LEST = "66666666-6666-4666-8666-000000000006";
const EX_ASSISTE = "66666666-6666-4666-8666-000000000007";
const pf = (p: Record<string, unknown>) =>
  ({ mode: null, reference: null, intensites: "", chargesDirectes: "", unite: null, ...p }) as never;
const MODES = exigencesDesExercices([
  { id: EX_POURCENT, prescriptionForce: pf({ mode: "pourcentage", reference: "1rm_reel", intensites: "80" }) },
  { id: EX_RPE, prescriptionForce: pf({ mode: "rpe", intensites: "8" }) },
  { id: EX_RIR, prescriptionForce: pf({ mode: "rir", intensites: "2" }) },
  { id: EX_LIBRE },
  { id: EX_PDC, prescriptionForce: pf({ mode: "rir", intensites: "2", typeCharge: "poids_du_corps" }) },
  { id: EX_LEST, prescriptionForce: pf({ mode: "rir", intensites: "2", typeCharge: "lest" }) },
  { id: EX_ASSISTE, prescriptionForce: pf({ typeCharge: "assistance" }) },
]);
function contexte(extra: Partial<ContexteRetour> = {}): ContexteRetour {
  return {
    studentId: ELEVE,
    sessionKey: SEANCE,
    sessionRefLabel: "Force",
    sessionId: SEANCE,
    programId: null,
    performedAt: DATE,
    exigencesSeries: MODES,
    ...extra,
  };
}
function construire(exercices: ExerciseFeedback[], extra: Partial<ContexteRetour> = {}) {
  return construireWorkoutFeedbackPayload(etat(exercices), contexte(extra));
}

/* ─── I. Règles par mode ─── */

await test("1. exigences : seuls les exercices prescrits en portent, avec leur type de charge", () => {
  assert.deepEqual(MODES, {
    [EX_POURCENT]: { mode: "pourcentage", typeCharge: "externe" },
    [EX_RPE]: { mode: "rpe", typeCharge: "externe" },
    [EX_RIR]: { mode: "rir", typeCharge: "externe" },
    [EX_PDC]: { mode: "rir", typeCharge: "poids_du_corps" },
    [EX_LEST]: { mode: "rir", typeCharge: "lest" },
    [EX_ASSISTE]: { mode: null, typeCharge: "assistance" },
  });
});

await test("2. RPE obligatoire UNIQUEMENT en mode RPE", () => {
  const sansRpe = construire([exercice(EX_RPE, "Développé couché", [s(1, "80 kg", "5")])]);
  assert.equal(sansRpe.ok, false);
  if (!sansRpe.ok) assert.match(sansRpe.erreur, /Série 1 incomplète — Développé couché : indique le RPE/);
  assert.equal(construire([exercice(EX_RPE, "Développé couché", [s(1, "80 kg", "5", "8")])]).ok, true);
  assert.equal(construire([exercice(EX_POURCENT, "Squat", [s(1, "100 kg", "5")])]).ok, true, "pourcentage : RPE facultatif");
  assert.equal(construire([exercice(EX_LIBRE, "Curl", [s(1, "", "12")])]).ok, true, "exercice sans mode : comme avant");
});

await test("3. RIR obligatoire UNIQUEMENT en mode RIR, et un RPE ne le remplace jamais", () => {
  const avecRpe = construire([exercice(EX_RIR, "Tractions", [s(1, "10 kg", "6", "8")])]);
  assert.equal(avecRpe.ok, false);
  if (!avecRpe.ok) assert.match(avecRpe.erreur, /RIR réellement constaté .* un RPE ne le remplace pas/);
  const ok = construire([exercice(EX_RIR, "Tractions", [s(1, "10 kg", "6", "", "2")])]);
  assert.equal(ok.ok, true);
  if (ok.ok) assert.deepEqual(ok.payload.exercises[0].sets[0], { setNumber: 1, loadUsed: "10 kg", repsDone: "6", rpe: null, rir: 2 });
  assert.equal(construire([exercice(EX_RPE, "Développé couché", [s(1, "80 kg", "5", "8")])]).ok, true, "mode RPE : RIR non exigé");
});

await test("4. pourcentage : charge ET répétitions exigées pour une série entamée", () => {
  const sansCharge = construire([exercice(EX_POURCENT, "Squat", [s(1, "", "5")])]);
  assert.ok(!sansCharge.ok && /indique la charge utilisée/.test(sansCharge.erreur));
  const sansReps = construire([exercice(EX_POURCENT, "Squat", [s(1, "100 kg", "")])]);
  assert.ok(!sansReps.ok && /indique les répétitions réalisées/.test(sansReps.erreur));
});

await test("5. un RIR saisi seul n'est jamais perdu en silence : la série est refusée", () => {
  const r = construire([exercice(EX_RIR, "Tractions", [s(1, "", "", "", "2")])]);
  assert.ok(!r.ok && /Série 1 incomplète — Tractions : indique la charge/.test(r.erreur));
});

await test("6. RIR hors grille refusé avec un message qui désigne la série", () => {
  const r = construire([exercice(EX_RIR, "Tractions", [s(2, "10 kg", "6", "", "2,3")])]);
  assert.ok(!r.ok && r.erreur === "RIR invalide (série 2 — Tractions) : de 0 à 10 par pas de 0,5, ou laisse vide.");
});

await test("7. séries jamais touchées : non envoyées, et non exigées", () => {
  const r = construire([exercice(EX_RIR, "Tractions", [s(1, "10 kg", "6", "", "3"), s(2, "", ""), s(3, "", "")])]);
  assert.ok(r.ok);
  if (r.ok) assert.equal(r.payload.exercises[0].sets.length, 1);
});

await test("8. sans RIR saisi, le payload est celui d'avant le lot R4 (aucune clé « rir »)", () => {
  const avant = construireWorkoutFeedbackPayload(
    etat([exercice(EX_LIBRE, "Curl", [s(1, "12 kg", "12", "8")])]),
    { ...contexte(), exigencesSeries: undefined },
  );
  const apres = construire([exercice(EX_LIBRE, "Curl", [s(1, "12 kg", "12", "8")])]);
  assert.ok(avant.ok && apres.ok);
  if (avant.ok && apres.ok) {
    assert.deepEqual(apres.payload, avant.payload);
    assert.ok(!JSON.stringify(apres.payload).includes('"rir"'));
    assert.deepEqual(apres.payload.exercises[0].sets[0], { setNumber: 1, loadUsed: "12 kg", repsDone: "12", rpe: 8 });
  }
});

await test("9. brouillon antérieur au lot R4 (séries sans « rir ») : accepté tel quel", () => {
  const ancien = exercice(EX_RPE, "Développé couché", [s(1, "80 kg", "5", "8")]);
  assert.ok(!("rir" in ancien.sets[0]));
  assert.equal(construire([ancien]).ok, true);
});

await test("10. le RIR prescrit n'est jamais recopié dans le RIR réalisé", () => {
  // Aucune voie : le constructeur ne reçoit que les modes, jamais les valeurs prescrites.
  const r = construire([exercice(EX_RIR, "Tractions", [s(1, "10 kg", "6")])]);
  assert.ok(!r.ok && /RIR/.test(r.erreur), "sans saisie, aucune valeur n'apparaît d'elle-même");
});

await test("10b. poids du corps : aucune charge demandée, « Poids du corps » enregistré (jamais « 0 kg »)", () => {
  const r = construire([exercice(EX_PDC, "Pompes", [s(1, "", "15", "", "2")])]);
  assert.ok(r.ok);
  if (r.ok) assert.deepEqual(r.payload.exercises[0].sets[0], { setNumber: 1, loadUsed: "Poids du corps", repsDone: "15", rpe: null, rir: 2 });
});

await test("10c. lest : exigé, enregistré « +10 kg » (charge additionnelle, distincte du poids du corps)", () => {
  const manque = construire([exercice(EX_LEST, "Dips lestés", [s(1, "", "8", "", "2")])]);
  assert.ok(!manque.ok && /indique le lest utilisé/.test(manque.erreur));
  const r = construire([exercice(EX_LEST, "Dips lestés", [s(1, "10", "8", "", "2")])]);
  assert.ok(r.ok && r.payload.exercises[0].sets[0].loadUsed === "+10 kg");
});

await test("10d. assistance : exigée, enregistrée « assistance 20 kg » (jamais lue comme une charge)", () => {
  const manque = construire([exercice(EX_ASSISTE, "Tractions assistées", [s(1, "", "8")])]);
  assert.ok(!manque.ok && /indique l'assistance utilisée/.test(manque.erreur));
  const r = construire([exercice(EX_ASSISTE, "Tractions assistées", [s(1, "20", "8")])]);
  assert.ok(r.ok && r.payload.exercises[0].sets[0].loadUsed === "assistance 20 kg");
});

/* ─── II. Schéma strict de la route ─── */

function corps(set: Record<string, unknown>) {
  return {
    sessionKey: SEANCE, sessionRefLabel: "Force", completed: true, globalRpe: null, globalComment: "", pain: "",
    exercises: [{ exerciseName: "Tractions", exerciseOrder: 0, rpe: null, comment: "", sets: [{ setNumber: 1, loadUsed: "10 kg", repsDone: "6", ...set }] }],
  };
}

await test("11. schéma : RIR réalisé 0 à 10 par pas de 0,5, facultatif, et rien d'autre", () => {
  for (const rir of [0, 2.5, 10, null]) assert.ok(workoutFeedbackPayloadSchema.safeParse(corps({ rir })).success, String(rir));
  assert.ok(workoutFeedbackPayloadSchema.safeParse(corps({})).success, "payload sans RIR (antérieur) accepté");
  for (const rir of [2.3, 10.5, -0.5, "2"]) assert.ok(!workoutFeedbackPayloadSchema.safeParse(corps({ rir })).success, String(rir));
  assert.ok(!workoutFeedbackPayloadSchema.safeParse(corps({ rirPrescrit: 2 })).success, "aucune valeur prescrite n'est acceptée du client");
});

/* ─── III. Persistance (base factice) ─── */

type Ligne = Record<string, unknown>;
function creerBase(options: { sansColonneRir?: boolean } = {}) {
  const tables = new Map<string, Ligne[]>();
  const table = (nom: string) => {
    if (!tables.has(nom)) tables.set(nom, []);
    return tables.get(nom)!;
  };
  let compteur = 0;
  function from(nom: string) {
    const état: { op: string; valeurs?: Ligne | Ligne[]; filtres: [string, unknown][] } = { op: "select", filtres: [] };
    const exécuter = (): { data: Ligne[]; error: { code: string; message: string } | null } => {
      const lignes = table(nom);
      const correspond = (l: Ligne) => état.filtres.every(([c, v]) => l[c] === v);
      if (état.op === "insert") {
        const valeurs = Array.isArray(état.valeurs) ? état.valeurs : [état.valeurs ?? {}];
        // Base sans la migration R2 : PostgREST refuse une colonne inconnue.
        if (options.sansColonneRir && nom === "exercise_set_feedback" && valeurs.some((v) => "rir" in v)) {
          return { data: [], error: { code: "PGRST204", message: "Could not find the 'rir' column" } };
        }
        const inserees = valeurs.map((v) => {
          const ligne = { id: `${nom}-${(compteur += 1)}`, created_at: "2026-12-14T10:00:00Z", updated_at: "2026-12-14T10:00:00Z", ...v };
          lignes.push(ligne);
          return { ...ligne };
        });
        return { data: inserees, error: null };
      }
      if (état.op === "update") {
        const touchées = lignes.filter(correspond);
        for (const l of touchées) Object.assign(l, état.valeurs);
        return { data: touchées.map((l) => ({ ...l })), error: null };
      }
      if (état.op === "delete") {
        tables.set(nom, lignes.filter((l) => !correspond(l)));
        return { data: [], error: null };
      }
      return { data: lignes.filter(correspond).map((l) => ({ ...l })), error: null };
    };
    const chaîne: Record<string, unknown> = {
      select: () => chaîne,
      insert(v: Ligne | Ligne[]) { état.op = "insert"; état.valeurs = v; return chaîne; },
      update(v: Ligne) { état.op = "update"; état.valeurs = v; return chaîne; },
      delete() { état.op = "delete"; return chaîne; },
      eq(c: string, v: unknown) { état.filtres.push([c, v]); return chaîne; },
      in: () => chaîne,
      order: () => chaîne,
      limit: () => chaîne,
      maybeSingle: () => { const r = exécuter(); return Promise.resolve({ data: r.data[0] ?? null, error: r.error }); },
      single: () => { const r = exécuter(); return Promise.resolve({ data: r.data[0] ?? null, error: r.error ?? (r.data[0] ? null : { message: "aucune ligne" }) }); },
      then: (résoudre: (v: unknown) => void) => résoudre(exécuter()),
    };
    return chaîne;
  }
  const client = { from, rpc: () => Promise.resolve({ data: null, error: null }) } as unknown as Parameters<typeof saveWorkoutFeedback>[0];
  return { client, table };
}

await test("12. saveWorkoutFeedback écrit le RIR réalisé dans exercise_set_feedback.rir, séparé du RPE", async () => {
  const r = construire([exercice(EX_RIR, "Tractions", [s(1, "10 kg", "6", "", "2"), s(2, "10 kg", "5", "9", "1,5")])]);
  assert.ok(r.ok);
  if (!r.ok) return;
  const { client, table } = creerBase();
  const sauvé = await saveWorkoutFeedback(client, r.payload);
  assert.ok(sauvé);
  assert.deepEqual(table("exercise_set_feedback").map((l) => [l.set_number, l.rpe, l.rir]), [[1, null, 2], [2, 9, 1.5]]);
  assert.deepEqual(sauvé?.exerciseEntries.map((e) => e.rir), [2, 1.5]);
});

await test("13. une série sans RIR n'émet pas la colonne : la base sans la migration R2 reste écrivable", async () => {
  const r = construire([exercice(EX_LIBRE, "Curl", [s(1, "12 kg", "12", "8")])]);
  assert.ok(r.ok);
  if (!r.ok) return;
  const { client, table } = creerBase({ sansColonneRir: true });
  await saveWorkoutFeedback(client, r.payload);
  assert.equal(table("exercise_set_feedback").length, 1);
  assert.ok(!("rir" in table("exercise_set_feedback")[0]));
});

/* ─── IV. Hors ligne, de bout en bout ─── */

await test("14. hors ligne → file d'attente → échec réseau SANS perte → synchronisation → rir en base", async () => {
  const exercices = [exercice(EX_RIR, "Tractions", [s(1, "10 kg", "6", "", "2"), s(2, "10 kg", "6", "", "1")])];
  const construction = construire(exercices, { horsLigne: true });
  assert.ok(construction.ok);
  if (!construction.ok) return;
  const depot = new DepotOffline(new MoteurMemoire());
  const etatFormulaire = { exerciseFeedback: etat(exercices).exerciseFeedback };
  const soumission = await soumettreRetour({
    payload: construction.payload, etatFormulaire, userId: AUTH, sessionId: SEANCE, businessDate: DATE,
    operationId: "op-r4", reseau: null, depot, maintenant: () => 1_000,
  });
  assert.equal(soumission.etat, "en_attente");
  const [operation] = await depot.operationsEnAttente(AUTH);
  assert.deepEqual(operation.payload.exercises[0].sets.map((x) => x.rir), [2, 1]);
  const brouillon = await depot.lireBrouillon(AUTH, SEANCE);
  assert.equal(
    (brouillon?.payload as { exerciseFeedback: Record<string, ExerciseFeedback> }).exerciseFeedback[EX_RIR].sets[0].rir,
    "2",
    "la saisie (texte) reste dans le brouillon",
  );

  // 1er essai : réseau coupé. L'opération reste, intacte.
  const panne: Transport = { envoyer: async () => ({ etat: "reseau" }), relire: async () => null };
  const bilanPanne = await synchroniser({ depot, userId: AUTH, transport: panne, maintenant: () => 2_000 });
  assert.equal(bilanPanne.etat, "termine");
  const [conservee] = await depot.operationsEnAttente(AUTH);
  assert.deepEqual(conservee.payload, operation.payload, "échec de synchronisation : la saisie n'est pas perdue");

  // 2e essai : le serveur répond. Corps → schéma de la route → saveWorkoutFeedback.
  const { client, table } = creerBase();
  let enregistre: AdminStudentFeedback | null = null;
  const serveur: Transport = {
    async envoyer(p) {
      const analyse = workoutFeedbackPayloadSchema.safeParse(corpsPourServeur(p));
      if (!analyse.success) return { etat: "metier", message: analyse.error.message };
      enregistre = await saveWorkoutFeedback(client, { ...analyse.data, studentId: ELEVE } as Parameters<typeof saveWorkoutFeedback>[1]);
      return { etat: "succes" };
    },
    relire: async () => enregistre,
  };
  const bilan = await synchroniser({ depot, userId: AUTH, transport: serveur, maintenant: () => 3_000 });
  assert.equal(bilan.etat, "termine");
  if (bilan.etat === "termine") assert.equal(bilan.operations[0].sortie, "acquittee");
  assert.deepEqual(await depot.operationsEnAttente(AUTH), []);
  assert.deepEqual(table("exercise_set_feedback").map((l) => l.rir), [2, 1], "le RIR réalisé est persisté après synchronisation");
});

/* ─── V. Snapshot hors ligne et charge calculée sans réseau ─── */

const RECORDS: EntreeRecord[] = [{
  id: "r1", exerciseLibraryId: "lib-squat", type: "5rm", chargeKg: 100, unite: "totale", statut: "reel",
  source: "coach", realiseLe: "2026-11-01", creeLe: "2026-11-01T10:00:00Z", remplaceId: null, annule: false,
}];
const SEANCE_VM = { id: SEANCE, programId: "p", day: "Lundi", name: "Force", exercises: [], blocks: [], cardioBlocks: [] } as unknown as WorkoutSession;
function entree() {
  return {
    studentId: charge(ELEVE), session: charge(SEANCE_VM), programId: charge<string | null>(null),
    programName: charge<string | null>(null), feedbackExistant: charge<AdminStudentFeedback | null>(null),
    historique: charge<AdminStudentFeedback[]>([]), remplacants: charge({}), accessType: charge(null),
  };
}

await test("15. snapshot : les records voyagent SEULEMENT s'ils sont fournis ; sinon, forme d'avant", () => {
  const sans = assemblerSnapshot(entree());
  assert.ok(sans.ok && !("recordsForce" in sans.contenu));
  const avec = assemblerSnapshot(entree(), { recordsForce: { etat: "disponibles", entrees: RECORDS } });
  assert.ok(avec.ok && avec.contenu.recordsForce?.etat === "disponibles");
  const indispo = assemblerSnapshot(entree(), { recordsForce: { etat: "indisponibles", raison: "erreur" } });
  assert.ok(indispo.ok, "une lecture de records échouée n'empêche pas d'écrire la séance");
});

await test("16. hors ligne : la charge se calcule depuis les records du snapshot, sans réseau", async () => {
  const depot = new DepotOffline(new MoteurMemoire());
  const assemble = assemblerSnapshot(entree(), { recordsForce: { etat: "disponibles", entrees: RECORDS } });
  assert.ok(assemble.ok);
  if (!assemble.ok) return;
  await depot.ecrireSnapshot({ userId: AUTH, businessDate: DATE, sessionId: SEANCE, payload: assemble.contenu, maintenant: 1 });
  const stocke = await depot.lireSnapshot(AUTH, DATE);
  const lecture = lireSnapshotPourSeance(stocke, { userId: AUTH, sessionId: SEANCE, aujourdhui: DATE });
  assert.equal(lecture.etat, "pret");
  const records = lecture.contenu?.recordsForce?.etat === "disponibles" ? lecture.contenu.recordsForce.entrees : null;
  const affichee = prescriptionAffichee(
    { sets: 1, libraryExerciseId: "lib-squat", prescriptionForce: { mode: "pourcentage", reference: "1rm_estime", intensites: "80", chargesDirectes: "", unite: null } },
    records,
    DATE,
  );
  assert.equal(affichee?.series[0].charge, "93,25 kg");
});

await test("17. snapshot antérieur au lot R4 (sans records) : la séance s'ouvre, la charge est expliquée", () => {
  const affichee = prescriptionAffichee(
    { sets: 1, libraryExerciseId: "lib-squat", prescriptionForce: { mode: "pourcentage", reference: "5rm", intensites: "80", chargesDirectes: "", unite: null } },
    null,
    DATE,
  );
  assert.equal(affichee?.series[0].charge, null);
  assert.match(affichee?.series[0].absence ?? "", /pas disponibles sur cet appareil/);
});

console.log(`\n${réussis} réussis, ${échecs} échecs`);
process.exit(échecs === 0 ? 0 : 1);
