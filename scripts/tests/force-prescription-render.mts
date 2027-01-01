/**
 * FORCE R4 — RENDU : carte de séance de l'élève, champs du constructeur,
 * sérialisation vers la RPC et message d'erreur d'enregistrement.
 *
 * Rendu serveur (`renderToString`) — aucun navigateur. Vérifie ce que
 * l'élève lit (charge, référence, intensité, explication d'absence), que le
 * champ RIR n'apparaît qu'en mode RIR, que la carte sans prescription est
 * identique à celle d'avant le lot R4, et que le constructeur affiche et
 * refuse les prescriptions invalides.
 */
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToString } from "react-dom/server";

import { ExerciseRow } from "../../components/admin/ProgramBuilder";
import { ContexteApercuCharges, type EtatApercuCharges } from "../../components/admin/force/ApercuChargesEleves";
import { PrescriptionIntensiteChamps, changementDeMode } from "../../components/admin/force/PrescriptionIntensiteChamps";
import { ExerciseFeedbackCard } from "../../components/student/ExerciseFeedbackCard";
import { builderSaveUserMessage } from "../../lib/admin-builder-save";
import { prescriptionAffichee } from "../../lib/force/prescription-seance";
import type { EtatSerie, PrescriptionForceTexte } from "../../lib/force/prescription";
import type { EntreeRecord } from "../../lib/force/records";
import { PrescriptionForceInvalide, serializeBlockPourRpc } from "../../lib/supabase/training-session-blocks";
import type { AdminExercise, Exercise, ExerciseFeedback, StrengthTrainingBlock } from "../../types";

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

const propre = (html: string) => html.replaceAll("<!-- -->", "");
const RECORDS: EntreeRecord[] = [
  { id: "r1", exerciseLibraryId: "lib-squat", type: "1rm", chargeKg: 120, unite: "totale", statut: "reel", source: "coach",
    realiseLe: "2026-09-01", creeLe: "2026-09-01T10:00:00Z", remplaceId: null, annule: false },
  { id: "r2", exerciseLibraryId: "lib-squat", type: "5rm", chargeKg: 100, unite: "totale", statut: "reel", source: "eleve",
    realiseLe: "2026-09-15", creeLe: "2026-09-15T10:00:00Z", remplaceId: null, annule: false },
];
function pf(p: Partial<PrescriptionForceTexte>): PrescriptionForceTexte {
  return { mode: null, reference: null, intensites: "", chargesDirectes: "", unite: null, ...p };
}
function exercice(p: Partial<Exercise> = {}): Exercise {
  return { id: "ex-1", name: "Squat", sets: 3, reps: "5", restSeconds: 180, tempo: "", recommendedLoad: "", videoUrl: "",
    libraryExerciseId: "lib-squat", recommendedRpe: "", ...p };
}
function feedback(series: { rpe?: string; rir?: string }[] = [{}, {}, {}]): ExerciseFeedback {
  return { studentId: "e", sessionId: "s", exerciseId: "ex-1", exerciseName: "Squat", rpe: null, comment: "",
    sets: series.map((x, i) => ({ studentId: "e", sessionId: "s", exerciseId: "ex-1", setNumber: i + 1, loadUsed: "", repsDone: "", rpe: x.rpe ?? "", ...(x.rir !== undefined ? { rir: x.rir } : {}) })) };
}
function carte(ex: Exercise, records: readonly EntreeRecord[] | null = RECORDS, fb = feedback(), etatsSeries: readonly EtatSerie[] | null = null) {
  const prescription = prescriptionAffichee(ex, records, "2026-12-14");
  return propre(renderToString(createElement(ExerciseFeedbackCard, {
    exercise: ex, index: 0, feedback: fb, onSetChange: () => {}, onCommentChange: () => {}, prescriptionForce: prescription, etatsSeries,
  })));
}

/* ─── Carte de séance (élève) ─── */

test("1. sans prescription : carte identique à celle d'avant le lot R4", () => {
  const ex = exercice({ recommendedRpe: "8" });
  const avant = propre(renderToString(createElement(ExerciseFeedbackCard, {
    exercise: ex, index: 0, feedback: feedback(), onSetChange: () => {}, onCommentChange: () => {},
  })));
  assert.equal(carte(ex), avant);
  assert.ok(!avant.includes("data-prescription-force") && !avant.includes('data-champ="rir"'));
});

test("2. pourcentage identique : charge calculée, intensité, référence et origine, énoncées une fois", () => {
  const html = carte(exercice({ prescriptionForce: pf({ mode: "pourcentage", reference: "1rm_reel", intensites: "80" }) }));
  assert.match(html, /data-prescription-force="commune"/);
  assert.match(html, /Prescrit : 96 kg · 80 % du 1RM réel/);
  assert.match(html, /Calculée : 80 % du 1RM réel 120 kg du 01\/09\/2026, arrondie au quart de kilo/);
  assert.ok(!html.includes("data-prescription-serie"), "aucune ligne répétée par série");
  assert.match(html, /placeholder="Charge \(96 kg\)"/, "la charge prescrite alimente le placeholder par le chemin existant");
});

test("3. pourcentage variable : une ligne par série, 1RM estimé depuis le 5RM", () => {
  const html = carte(exercice({ prescriptionForce: pf({ mode: "pourcentage", reference: "1rm_estime", intensites: "70-75-80" }) }));
  assert.match(html, /data-prescription-force="par-serie"/);
  assert.match(html, /Prescrit : 81,75 kg · 70 % du 1RM estimé/, "116,67 × 0,70 = 81,67 → 81,75");
  assert.match(html, /Prescrit : 93,25 kg · 80 % du 1RM estimé \(Epley depuis le 5RM\)/);
  assert.match(html, /Epley depuis le 5RM de 100 kg du 15\/09\/2026/);
});

test("4. sans record compatible : aucune charge inventée, la raison est écrite", () => {
  const html = carte(exercice({ prescriptionForce: pf({ mode: "pourcentage", reference: "1rm_reel", intensites: "80" }) }), []);
  assert.match(html, /Prescrit : 80 % du 1RM réel/);
  assert.match(html, /Charge non calculable : aucun 1RM réel enregistré pour cet exercice\./);
  assert.ok(!/\d+ kg · 80 %/.test(html));
});

test("5. records indisponibles (hors ligne sans copie) : explication dédiée", () => {
  const html = carte(exercice({ prescriptionForce: pf({ mode: "pourcentage", reference: "5rm", intensites: "80" }) }), null);
  assert.match(html, /tes records ne sont pas disponibles sur cet appareil/);
});

test("6. mode RIR : le champ RIR RÉALISÉ remplace le RPE, vide, RIR prescrit en placeholder", () => {
  const html = carte(exercice({ prescriptionForce: pf({ mode: "rir", intensites: "3-2-1" }) }));
  assert.equal((html.match(/data-champ="rir"/g) ?? []).length, 3);
  assert.ok(!html.includes('aria-label="RPE série'), "aucun champ RPE en mode RIR");
  assert.match(html, /aria-label="RIR réalisé série 1 \(0 à 10, par pas de 0,5\)"/);
  assert.match(html, /placeholder="RIR 3"/);
  assert.equal((html.match(/<input data-champ="rir"[^>]*value=""\/>/g) ?? []).length, 3, "le RIR prescrit n'est jamais une valeur");
  assert.match(html, /Prescrit : RIR 2/);
});

test("7. mode RIR : la saisie de l'élève est rendue telle quelle", () => {
  const html = carte(exercice({ prescriptionForce: pf({ mode: "rir", intensites: "2" }) }), RECORDS, feedback([{ rir: "1,5" }, {}, {}]));
  assert.match(html, /value="1,5"/);
});

test("8. mode RPE : champ RPE conservé, RPE cible de la série en placeholder, aucun champ RIR", () => {
  const html = carte(exercice({ prescriptionForce: pf({ mode: "rpe", intensites: "7-8-9" }) }));
  assert.ok(!html.includes('data-champ="rir"'));
  assert.match(html, /placeholder="RPE 7"/);
  assert.match(html, /placeholder="RPE 9"/);
});

test("9. charge directe : affichée comme fixée par le coach, par haltère si c'est l'unité", () => {
  const html = carte(exercice({ prescriptionForce: pf({ mode: "rir", intensites: "2", chargesDirectes: "22,5", unite: "par-haltere" }) }));
  assert.match(html, /Prescrit : 22,5 kg \/ haltère · RIR 2/);
  assert.match(html, /Charge fixée par le coach/);
});

test("10. prescription stockée illisible : signalée, jamais interprétée", () => {
  const html = carte(exercice({ prescriptionForce: pf({ mode: "rir", intensites: "3-2" }) }));
  assert.match(html, /data-prescription-force="illisible"/);
});

/* ─── Constructeur (coach) ─── */

function adminEx(p: Partial<AdminExercise> = {}): AdminExercise {
  return { id: "ex-1", order: 1, name: "Squat", sets: 3, reps: "5", restSeconds: 180, tempo: "", recommendedLoad: "",
    recommendedRpe: "", videoUrl: "", notes: "", libraryExerciseId: "lib-squat", ...p };
}
const champs = (ex: AdminExercise) => propre(renderToString(createElement(PrescriptionIntensiteChamps, { exercise: ex, onChange: () => {} })));

test("11. constructeur : les trois modes, la référence n'apparaît qu'en pourcentage", () => {
  const vide = champs(adminEx());
  for (const mode of ["pourcentage", "rpe", "rir"]) assert.match(vide, new RegExp(`<option value="${mode}"`));
  assert.ok(!vide.includes("Référence du pourcentage"));
  const pct = champs(adminEx({ prescriptionForce: pf({ mode: "pourcentage", reference: "1rm_estime", intensites: "80" }) }));
  assert.match(pct, /Référence du pourcentage/);
  assert.match(pct, /<option value="1rm_estime" selected="">1RM estimé \(Epley depuis le 5RM\)<\/option>/);
  assert.match(pct, /La charge est calculée pour chaque élève depuis ses records/);
});

test("12. constructeur : erreurs affichées pendant la saisie", () => {
  const html = champs(adminEx({ prescriptionForce: pf({ mode: "pourcentage", intensites: "70-80" }) }));
  assert.match(html, /data-erreurs-prescription/);
  assert.match(html, /Choisis la référence du pourcentage/);
  assert.match(html, /Une intensité pour toutes les séries, ou exactement une par série/);
});

test("13. constructeur : le RPE cible libre disparaît dès qu'un mode est choisi", () => {
  const sans = propre(renderToString(createElement(ExerciseRow, {
    exercise: adminEx({ recommendedRpe: "8" }), onChange: () => {}, onRemove: () => {}, onMove: () => {}, isFirst: true, isLast: true,
    onDragStart: () => {}, onDragOver: () => {}, onDrop: () => {},
  })));
  assert.match(sans, /RPE cible \(ex : 8, 8,5 ou 8-8,5-9\)/);
  const avec = propre(renderToString(createElement(ExerciseRow, {
    exercise: adminEx({ prescriptionForce: pf({ mode: "rir", intensites: "2" }) }), onChange: () => {}, onRemove: () => {},
    onMove: () => {}, isFirst: true, isLast: true, onDragStart: () => {}, onDragOver: () => {}, onDrop: () => {},
  })));
  assert.ok(!avec.includes("RPE cible (ex : 8, 8,5 ou 8-8,5-9)"));
  assert.match(avec, /data-prescription-intensite/);
});

test("14. changement de mode : le RPE cible libre est repris en mode RPE, vidé sinon, jamais converti", () => {
  assert.deepEqual(changementDeMode(adminEx({ recommendedRpe: "7-8-9" }), "rpe"), {
    prescriptionForce: pf({ mode: "rpe", intensites: "7-8-9", typeCharge: "externe" }),
    recommendedRpe: "",
  });
  assert.deepEqual(changementDeMode(adminEx({ recommendedRpe: "8" }), "rir"), {
    prescriptionForce: pf({ mode: "rir", typeCharge: "externe" }),
    recommendedRpe: "",
  });
  assert.deepEqual(
    changementDeMode(adminEx({ prescriptionForce: pf({ mode: "pourcentage", reference: "5rm", intensites: "80" }) }), ""),
    { prescriptionForce: pf({}) },
    "retour à « aucun » : objet conservé, il retirera la prescription à l'enregistrement",
  );
});

/* ─── Sérialisation vers la RPC ─── */

function bloc(exercises: AdminExercise[]): StrengthTrainingBlock {
  return { id: "11111111-1111-4111-8111-111111111111", category: "strength", position: 0, title: null, colorKey: "gray", exercises };
}

test("15. sérialisation : exercice sans prescription → AUCUNE clé nouvelle (charge d'avant le lot R4)", () => {
  const [ex] = (serializeBlockPourRpc(bloc([adminEx()])) as { exercises: Record<string, unknown>[] }).exercises;
  assert.ok(!("prescription_force" in ex));
  assert.deepEqual(Object.keys(ex), ["id", "name", "sets", "reps", "rest_seconds", "tempo", "recommended_load", "recommended_rpe",
    "video_url", "notes", "muscle_group", "exercise_library_id"]);
});

test("16. sérialisation : prescription posée → objet ; retirée → null", () => {
  const posee = (serializeBlockPourRpc(bloc([adminEx({ prescriptionForce: pf({ mode: "rir", intensites: "3-2-1" }) })])) as { exercises: Record<string, unknown>[] }).exercises[0];
  assert.deepEqual(posee.prescription_force, {
    mode: "rir", reference: null, valeurs: [3, 2, 1], charges_directes_kg: null, charge_unite: null, type_charge: null,
  });
  const retiree = (serializeBlockPourRpc(bloc([adminEx({ prescriptionForce: pf({}) })])) as { exercises: Record<string, unknown>[] }).exercises[0];
  assert.equal(retiree.prescription_force, null);
});

test("17. sérialisation : prescription invalide → refus AVANT le réseau, message nommé pour le coach", () => {
  let erreur: unknown = null;
  try {
    serializeBlockPourRpc(bloc([adminEx({ name: "Squat barre", prescriptionForce: pf({ mode: "pourcentage", intensites: "80" }) })]));
  } catch (e) {
    erreur = e;
  }
  assert.ok(erreur instanceof PrescriptionForceInvalide);
  const message = builderSaveUserMessage({ kind: "error", error: erreur });
  assert.match(message ?? "", /Prescription d'intensité invalide pour « Squat barre » : Choisis la référence du pourcentage.*Rien n'a été enregistré\./);
});

/* ─── Ajustements : état visuel, poids du corps, aperçu coach ─── */

test("18. coche automatique : série terminée cochée, série entamée « à compléter », vide sans mention", () => {
  const html = carte(exercice({ prescriptionForce: pf({ mode: "rir", intensites: "2" }) }), RECORDS, feedback(), ["terminee", "incomplete", "vide"]);
  // ⚠️ ADAPTÉ AU LOT R6, retour de contrôle du 01/01/2027 : le numéro seul à l'écran (« 1 », « 2 »…), « Série » conservé pour les lecteurs d'écran.
  // « à compléter » reste dit (lecteur d'écran) ; le motif visible est porté
  // par `motifsSeries` (voir seance-compacte, B4).
  // ⚠️ Adapté (retour de contrôle Preview du 01/01/2027) : la coche est passée
  // en fin de série, après le champ RIR ; l'état reste lu avec le numéro.
  assert.match(html, /data-etat-serie="terminee"[^>]*><span class="sr-only">Série <\/span>1<span class="sr-only">terminée<\/span><\/span>/);
  assert.match(html, /data-champ="rir"[^>]*\/><span aria-hidden="true" data-icone-serie="1"[^>]*><svg[^>]*lucide-check/);
  assert.match(html, /data-etat-serie="incomplete"[^>]*><span class="sr-only">Série <\/span>2<span class="sr-only">à compléter<\/span>/);
  assert.match(html, /data-etat-serie="vide"[^>]*><span class="sr-only">Série <\/span>3<\/span>/);
  assert.ok(!/<button[^>]*>[^<]*Valider la série/.test(html), "aucune validation manuelle");
});

test("19. poids du corps : aucune case charge, aucun « 0 kg »", () => {
  const html = carte(exercice({ prescriptionForce: pf({ mode: "rir", intensites: "2", typeCharge: "poids_du_corps" }) }));
  assert.equal((html.match(/data-champ-charge="poids-du-corps"/g) ?? []).length, 3);
  assert.ok(!html.includes('data-guide="seance-charge"'));
  assert.ok(!/0 kg/.test(html));
  assert.match(html, /data-type-charge="poids_du_corps"[^>]*>Poids du corps</);
});

test("20. lest et assistance : champ dédié, nommé, lest prescrit en placeholder", () => {
  const lest = carte(exercice({ prescriptionForce: pf({ mode: "rir", intensites: "2", chargesDirectes: "10", unite: "totale", typeCharge: "lest" }) }));
  assert.match(lest, /data-champ-charge="lest"[^>]*aria-label="Lest série 1 \(kg\)" placeholder="Lest \+10 kg"/);
  assert.match(lest, /Prescrit : Lest \+10 kg · RIR 2/);
  const assiste = carte(exercice({ prescriptionForce: pf({ typeCharge: "assistance" }) }));
  assert.match(assiste, /aria-label="Assistance série 1 \(kg\)" placeholder="Assistance \(kg\)"/);
  assert.match(assiste, /data-type-charge="assistance"[^>]*>Assisté</);
});

test("21. constructeur : type de charge ; au poids du corps, plus de champ de charge directe", () => {
  const ext = champs(adminEx());
  for (const type of ["externe", "poids_du_corps", "lest", "assistance"]) assert.match(ext, new RegExp(`<option value="${type}"`));
  assert.match(ext, /Charges directes en kg/);
  const pdc = champs(adminEx({ prescriptionForce: pf({ typeCharge: "poids_du_corps" }) }));
  assert.ok(!pdc.includes("Charges directes") && !pdc.includes("Lest en kg"));
  assert.match(champs(adminEx({ prescriptionForce: pf({ typeCharge: "lest" }) })), /Lest en kg/);
  const refus = champs(adminEx({ prescriptionForce: pf({ mode: "pourcentage", reference: "5rm", intensites: "80", typeCharge: "lest" }) }));
  assert.match(refus, /ne s&#x27;applique qu&#x27;à une charge externe/);
});

const avecApercu = (ex: AdminExercise, etat: EtatApercuCharges) =>
  propre(renderToString(createElement(ContexteApercuCharges.Provider, { value: etat }, createElement(PrescriptionIntensiteChamps, { exercise: ex, onChange: () => {} }))));
const PCT = adminEx({ sets: 2, prescriptionForce: pf({ mode: "pourcentage", reference: "1rm_reel", intensites: "70-80" }) });

test("22. aperçu coach : une ligne par élève — charges, intensité, référence, record source, unité", () => {
  const html = avecApercu(PCT, {
    etat: "disponible",
    eleves: [
      { id: "e1", nom: "Alice", records: RECORDS },
      { id: "e2", nom: "Bruno", records: [{ ...RECORDS[0], id: "b1", chargeKg: 145 }] },
      { id: "e3", nom: "Chloé", records: [] },
    ],
  });
  assert.match(html, /data-apercu-charges="disponible"/);
  assert.match(html, /<td[^>]*>Alice<\/td><td[^>]*>S1 84 kg · S2 96 kg<\/td><td[^>]*>70 % du 1RM réel · 80 % du 1RM réel<\/td><td[^>]*>1RM réel<\/td><td[^>]*>1RM 120 kg du 01\/09\/2026 \(réel\)<\/td><td[^>]*>charge totale<\/td>/);
  assert.match(html, /S1 101,5 kg · S2 116 kg/);
  assert.match(html, /<td[^>]*colSpan="5"[^>]*>Charge non calculable : aucun 1RM réel enregistré pour cet exercice\.<\/td>/);
  assert.match(html, /Série 1 : de 84 kg \(Alice\) à 101,5 kg \(Bruno\), soit 17,5 kg d&#x27;écart — même intensité, records différents\./);
});

test("23. aperçu coach : chargement, records indisponibles, aucun élève, hors pourcentage, sans fournisseur", () => {
  assert.match(avecApercu(PCT, { etat: "chargement" }), /data-apercu-charges="chargement"/);
  assert.match(avecApercu(PCT, { etat: "indisponible", message: "Les records de force ne sont pas encore activés sur ce serveur." }), /Aperçu par élève indisponible : Les records de force/);
  assert.match(avecApercu(PCT, { etat: "disponible", eleves: [] }), /Aucun élève assigné à ce programme/);
  assert.ok(!avecApercu(adminEx({ prescriptionForce: pf({ mode: "rir", intensites: "2" }) }), { etat: "disponible", eleves: [] }).includes("data-apercu-charges"));
  assert.ok(!champs(PCT).includes("data-apercu-charges"), "sans fournisseur (autres usages du constructeur) : rien");
});

console.log(`\n${réussis} réussis, ${échecs} échecs`);
process.exit(échecs === 0 ? 0 : 1);
