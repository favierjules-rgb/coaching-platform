/**
 * Harnais — lot R1 : `lib/force/records.ts` (module pur).
 *
 * Epley, 1RM réel / estimé, 1RM et 5RM, historique en ajout seulement,
 * corrections, annulations, record en vigueur à une date, référence de
 * calcul. Aucune base, aucun réseau : toutes les entrées sont fabriquées ici,
 * aucune donnée d'élève réelle.
 *
 * Lancement : npx tsx scripts/tests/force-records.mts
 */
import assert from "node:assert/strict";

import {
  CHARGE_RECORD_MAX_KG,
  REPETITIONS_DU_TYPE,
  arrondirAuCentieme,
  chargeDeRecordValide,
  entreesEnVigueur,
  estimerUnRmDepuisCinqRm,
  estimerUnRmEpley,
  historiqueDesRecords,
  recordEnVigueur,
  resoudreReference,
  type EntreeRecord,
} from "../../lib/force/records";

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

const SQUAT = "bib-squat";
const BENCH = "bib-bench";

let compteur = 0;
function entree(partiel: Partial<EntreeRecord> & Pick<EntreeRecord, "type" | "chargeKg">): EntreeRecord {
  compteur += 1;
  return {
    id: `e${String(compteur).padStart(3, "0")}`,
    exerciseLibraryId: SQUAT,
    unite: "totale",
    statut: "reel",
    source: "coach",
    realiseLe: "2026-10-01",
    creeLe: `2026-10-01T10:00:${String(compteur % 60).padStart(2, "0")}Z`,
    remplaceId: null,
    annule: false,
    ...partiel,
  };
}

/* ─── Epley ─── */

test("1. 100 kg × 5 → 116,67 kg estimés (Epley), statut « estime »", () => {
  const lue = estimerUnRmDepuisCinqRm(100);
  assert.ok(lue.ok);
  assert.equal(arrondirAuCentieme(lue.chargeKg), 116.67);
  assert.equal(lue.statut, "estime");
});

test("2. Epley n'arrondit pas : la valeur exacte est 100 × (1 + 5/30)", () => {
  const lue = estimerUnRmDepuisCinqRm(100);
  assert.ok(lue.ok);
  assert.equal(lue.chargeKg, 100 * (1 + 5 / 30));
  assert.notEqual(lue.chargeKg, 116.67, "aucun arrondi caché avant les calculs de pourcentage");
});

test("3. Epley général : charge × (1 + reps/30) ; le 5RM utilise bien 5 répétitions", () => {
  const lue = estimerUnRmEpley(90, 3);
  assert.ok(lue.ok);
  assert.equal(lue.chargeKg, 90 * (1 + 3 / 30));
  assert.equal(REPETITIONS_DU_TYPE["5rm"], 5);
  assert.equal(REPETITIONS_DU_TYPE["1rm"], 1);
});

test("4. Epley refuse charge nulle, négative, infinie, NaN, au-delà de la borne", () => {
  for (const charge of [0, -10, Number.POSITIVE_INFINITY, Number.NaN, CHARGE_RECORD_MAX_KG + 0.01]) {
    assert.deepEqual(estimerUnRmEpley(charge, 5), { ok: false, motif: "charge-invalide" }, String(charge));
  }
});

test("5. Epley refuse 0, négatif et demi-répétition", () => {
  for (const reps of [0, -1, 2.5, Number.NaN]) {
    assert.deepEqual(estimerUnRmEpley(100, reps), { ok: false, motif: "repetitions-invalides" }, String(reps));
  }
});

test("6. Valeurs limites de charge : 1000 kg accepté, 1000,01 refusé, 0,01 accepté", () => {
  assert.equal(chargeDeRecordValide(CHARGE_RECORD_MAX_KG), true);
  assert.equal(chargeDeRecordValide(CHARGE_RECORD_MAX_KG + 0.01), false);
  assert.equal(chargeDeRecordValide(0.01), true);
  assert.equal(chargeDeRecordValide(0), false);
});

/* ─── Record en vigueur ─── */

test("7. Aucun record → null, jamais de valeur inventée", () => {
  assert.equal(recordEnVigueur([], { exerciseLibraryId: SQUAT, type: "1rm" }), null);
  const autre = [entree({ type: "1rm", chargeKg: 150, exerciseLibraryId: BENCH })];
  assert.equal(recordEnVigueur(autre, { exerciseLibraryId: SQUAT, type: "1rm" }), null, "un autre exercice ne compte pas");
  const cinq = [entree({ type: "5rm", chargeKg: 120 })];
  assert.equal(recordEnVigueur(cinq, { exerciseLibraryId: SQUAT, type: "1rm" }), null, "un 5RM n'est pas un 1RM");
});

test("8. Le plus récent fait foi, même s'il est plus léger ; l'ancien reste dans l'historique", () => {
  const ancien = entree({ type: "1rm", chargeKg: 180, realiseLe: "2026-06-01" });
  const recent = entree({ type: "1rm", chargeKg: 160, realiseLe: "2026-11-01" });
  assert.equal(recordEnVigueur([ancien, recent], { exerciseLibraryId: SQUAT, type: "1rm" })?.id, recent.id);
  assert.deepEqual(
    historiqueDesRecords([ancien, recent], SQUAT, "1rm").map((e) => e.id),
    [recent.id, ancien.id],
  );
});

test("9. Même jour : l'ordre de saisie départage, puis l'identifiant (résultat déterministe)", () => {
  const a = entree({ type: "1rm", chargeKg: 150, realiseLe: "2026-11-01", creeLe: "2026-11-01T08:00:00Z" });
  const b = entree({ type: "1rm", chargeKg: 155, realiseLe: "2026-11-01", creeLe: "2026-11-01T09:00:00Z" });
  assert.equal(recordEnVigueur([a, b], { exerciseLibraryId: SQUAT, type: "1rm" })?.id, b.id);
  assert.equal(recordEnVigueur([b, a], { exerciseLibraryId: SQUAT, type: "1rm" })?.id, b.id, "l'ordre d'arrivée ne change rien");
});

test("10. Filtre à la date : un record réalisé après la séance ne compte pas", () => {
  const octobre = entree({ type: "1rm", chargeKg: 150, realiseLe: "2026-10-01" });
  const decembre = entree({ type: "1rm", chargeKg: 160, realiseLe: "2026-12-01" });
  assert.equal(recordEnVigueur([octobre, decembre], { exerciseLibraryId: SQUAT, type: "1rm", aLaDate: "2026-11-15" })?.id, octobre.id);
  assert.equal(recordEnVigueur([octobre, decembre], { exerciseLibraryId: SQUAT, type: "1rm", aLaDate: "2026-12-01" })?.id, decembre.id, "borne incluse");
  assert.equal(recordEnVigueur([decembre], { exerciseLibraryId: SQUAT, type: "1rm", aLaDate: "2026-11-30" }), null);
});

/* ─── Réel et estimé ─── */

test("11. 1RM RÉEL distinct du 1RM ESTIMÉ : le filtre de statut ne les mélange jamais", () => {
  const reel = entree({ type: "1rm", chargeKg: 150, statut: "reel", realiseLe: "2026-09-01" });
  const estime = entree({ type: "1rm", chargeKg: 158, statut: "estime", realiseLe: "2026-11-01" });
  assert.equal(recordEnVigueur([reel, estime], { exerciseLibraryId: SQUAT, type: "1rm", statut: "reel" })?.id, reel.id);
  assert.equal(recordEnVigueur([reel, estime], { exerciseLibraryId: SQUAT, type: "1rm", statut: "estime" })?.id, estime.id);
  assert.equal(recordEnVigueur([estime], { exerciseLibraryId: SQUAT, type: "1rm", statut: "reel" }), null);
});

test("12. Référence 1rm_reel : un 1RM estimé plus récent ne la remplace jamais", () => {
  const reel = entree({ type: "1rm", chargeKg: 150, statut: "reel", realiseLe: "2026-09-01" });
  const estime = entree({ type: "1rm", chargeKg: 158, statut: "estime", realiseLe: "2026-11-01" });
  const lue = resoudreReference([reel, estime], SQUAT, "1rm_reel");
  assert.ok(lue.ok);
  assert.equal(lue.reference.chargeKg, 150);
  assert.equal(lue.reference.statut, "reel");
  assert.deepEqual(resoudreReference([estime], SQUAT, "1rm_reel"), { ok: false, motif: "record-manquant" });
});

test("13. Référence 1rm_estime : Epley sur le 5RM en vigueur, TOUJOURS « estime », même depuis un 5RM réel", () => {
  const cinq = entree({ type: "5rm", chargeKg: 100, statut: "reel" });
  const lue = resoudreReference([cinq], SQUAT, "1rm_estime");
  assert.ok(lue.ok);
  assert.equal(arrondirAuCentieme(lue.reference.chargeKg), 116.67);
  assert.equal(lue.reference.statut, "estime");
  assert.equal(lue.reference.origine.id, cinq.id, "la provenance est le 5RM");
});

test("14. Référence 1rm_estime : un 1RM saisi « estimé » n'est pas utilisé (règle non posée)", () => {
  const unRmEstime = entree({ type: "1rm", chargeKg: 140, statut: "estime" });
  assert.deepEqual(resoudreReference([unRmEstime], SQUAT, "1rm_estime"), { ok: false, motif: "record-manquant" });
});

test("15. Référence 5rm : le 5RM en vigueur, avec son propre statut", () => {
  const cinqEstime = entree({ type: "5rm", chargeKg: 110, statut: "estime" });
  const lue = resoudreReference([cinqEstime], SQUAT, "5rm");
  assert.ok(lue.ok);
  assert.equal(lue.reference.chargeKg, 110);
  assert.equal(lue.reference.statut, "estime");
});

test("16. Les trois références refusent l'absence de record avec un motif nommé", () => {
  for (const reference of ["1rm_reel", "1rm_estime", "5rm"] as const) {
    assert.deepEqual(resoudreReference([], SQUAT, reference), { ok: false, motif: "record-manquant" }, reference);
  }
});

/* ─── Historique et corrections ─── */

test("17. Correction : la nouvelle entrée remplace l'ancienne ; l'ancienne reste dans l'historique", () => {
  const faute = entree({ type: "1rm", chargeKg: 1800, realiseLe: "2026-10-01" });
  const corrigee = entree({ type: "1rm", chargeKg: 180, realiseLe: "2026-10-01", remplaceId: faute.id });
  // `1800` est hors bornes : même sans correction, il n'aurait jamais fait foi.
  assert.equal(recordEnVigueur([faute, corrigee], { exerciseLibraryId: SQUAT, type: "1rm" })?.id, corrigee.id);
  assert.equal(historiqueDesRecords([faute, corrigee], SQUAT, "1rm").length, 2, "rien n'est effacé");
});

test("18. Correction rétroactive : le record en vigueur à une date passée est la valeur corrigée", () => {
  const faux = entree({ type: "1rm", chargeKg: 170, realiseLe: "2026-09-01" });
  const corrige = entree({ type: "1rm", chargeKg: 160, realiseLe: "2026-09-01", remplaceId: faux.id, creeLe: "2026-12-20T10:00:00Z" });
  assert.equal(
    recordEnVigueur([faux, corrige], { exerciseLibraryId: SQUAT, type: "1rm", aLaDate: "2026-10-01" })?.chargeKg,
    160,
  );
});

test("19. Annulation : l'entrée ciblée ne fait plus foi, l'annulation n'en porte aucune ; le précédent revient", () => {
  const ancien = entree({ type: "1rm", chargeKg: 150, realiseLe: "2026-08-01" });
  const errone = entree({ type: "1rm", chargeKg: 175, realiseLe: "2026-11-01" });
  const annulation = entree({ type: "1rm", chargeKg: 175, realiseLe: "2026-11-01", remplaceId: errone.id, annule: true });
  const enVigueur = recordEnVigueur([ancien, errone, annulation], { exerciseLibraryId: SQUAT, type: "1rm" });
  assert.equal(enVigueur?.id, ancien.id);
  assert.deepEqual(
    entreesEnVigueur([ancien, errone, annulation]).map((e) => e.id),
    [ancien.id],
  );
  assert.equal(historiqueDesRecords([ancien, errone, annulation], SQUAT, "1rm").length, 3, "la traçabilité est complète");
});

test("20. Chaîne : correction puis correction de la correction — seule la dernière fait foi", () => {
  const a = entree({ type: "5rm", chargeKg: 100 });
  const b = entree({ type: "5rm", chargeKg: 105, remplaceId: a.id });
  const c = entree({ type: "5rm", chargeKg: 102.5, remplaceId: b.id });
  assert.deepEqual(entreesEnVigueur([a, b, c]).map((e) => e.id), [c.id]);
});

test("21. Référence vers une entrée inconnue : ignorée, l'entrée reste valable ; cycle : aucune ne fait foi", () => {
  const orpheline = entree({ type: "1rm", chargeKg: 150, remplaceId: "inconnue" });
  assert.equal(recordEnVigueur([orpheline], { exerciseLibraryId: SQUAT, type: "1rm" })?.id, orpheline.id);
  const x = entree({ type: "1rm", chargeKg: 150, id: "x", remplaceId: "y" });
  const y = entree({ type: "1rm", chargeKg: 155, id: "y", remplaceId: "x" });
  assert.equal(recordEnVigueur([x, y], { exerciseLibraryId: SQUAT, type: "1rm" }), null);
});

test("22. Une entrée de charge invalide (données corrompues) ne fait jamais foi", () => {
  const corrompue = entree({ type: "1rm", chargeKg: Number.NaN, realiseLe: "2026-12-01" });
  const valide = entree({ type: "1rm", chargeKg: 150, realiseLe: "2026-10-01" });
  assert.equal(recordEnVigueur([corrompue, valide], { exerciseLibraryId: SQUAT, type: "1rm" })?.id, valide.id);
});

test("23. Les sources sont conservées telles quelles (coach, élève, détection)", () => {
  const sources = (["coach", "eleve", "detection_seance"] as const).map((source, i) =>
    entree({ type: "5rm", chargeKg: 100 + i, source, realiseLe: `2026-10-0${i + 1}` }),
  );
  assert.deepEqual(
    historiqueDesRecords(sources, SQUAT, "5rm").map((e) => e.source),
    ["detection_seance", "eleve", "coach"],
  );
});

test("24. Unité par haltère : la référence rend l'unité du record, sans doubler la charge", () => {
  const halteres = entree({ type: "5rm", chargeKg: 30, unite: "par-haltere" });
  const lue = resoudreReference([halteres], SQUAT, "5rm");
  assert.ok(lue.ok);
  assert.equal(lue.reference.chargeKg, 30);
  assert.equal(lue.reference.unite, "par-haltere");
});

console.log(`\n${réussis} réussis, ${échecs} échecs`);
process.exit(échecs === 0 ? 0 : 1);
