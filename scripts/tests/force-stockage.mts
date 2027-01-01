/**
 * Harnais — lot R2 : `lib/force/stockage.ts` et cohérence avec la migration
 * `20261231120000_force_records_eleve_et_rir_realise.sql`.
 *
 * Module pur : aucune base, aucun réseau, aucune donnée d'élève réelle. Les
 * contrôles « ALIGNEMENT » lisent le texte de la migration pour garantir que
 * les bornes et vocabulaires du module R1 sont EXACTEMENT ceux de la base —
 * une divergence (1000 kg d'un côté, 2000 de l'autre) rougit ici.
 * Le comportement réel de la base (RLS, contraintes, déclencheurs) est
 * couvert par `scripts/tests/sql/force-records-base-jetable.sh`.
 *
 * Lancement : npx tsx scripts/tests/force-stockage.mts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import {
  CHARGE_RECORD_MAX_KG,
  SOURCES_RECORD,
  STATUTS_RECORD,
  TYPES_RECORD,
  recordEnVigueur,
  resoudreReference,
} from "../../lib/force/records";
import { RIR_REALISE_MAX, RIR_REALISE_MIN, calculerChargePrescrite } from "../../lib/force/intensite";
import {
  MOTIF_MAX_CARACTERES,
  SOURCES_SAISISSABLES,
  UNITES_STOCKEES,
  entreeDepuisLigne,
  entreesDepuisLignes,
  preparerAnnulation,
  preparerInsertion,
  uniteDepuisStockage,
  uniteVersStockage,
  type LigneRecord,
} from "../../lib/force/stockage";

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

const MIGRATION = readFileSync(
  new URL("../../supabase/migrations/20261231120000_force_records_eleve_et_rir_realise.sql", import.meta.url),
  "utf8",
);
/** Le SQL sans ses commentaires : seules les instructions font foi. */
const SQL = MIGRATION.split("\n")
  .filter((ligne) => !/^\s*--/.test(ligne))
  .join("\n");

function ligne(partiel: Partial<LigneRecord> = {}): LigneRecord {
  return {
    id: "l1",
    student_id: "eleve-a",
    exercise_library_id: "bib-squat",
    type_record: "1rm",
    charge_kg: 140,
    unite_charge: "totale",
    statut: "reel",
    source: "coach",
    realise_le: "2026-11-10",
    workout_feedback_id: null,
    set_number: null,
    remplace_id: null,
    annule: false,
    motif: "",
    cree_par: null,
    cree_le: "2026-11-10T10:00:00Z",
    ...partiel,
  };
}

/* ─── Alignement module R1 ↔ migration ─── */

test("1. ALIGNEMENT — borne de charge : 0 exclu < charge ≤ CHARGE_RECORD_MAX_KG (1000) des deux côtés", () => {
  assert.equal(CHARGE_RECORD_MAX_KG, 1000);
  assert.ok(SQL.includes(`check (charge_kg > 0 and charge_kg <= ${CHARGE_RECORD_MAX_KG})`));
});

test("2. ALIGNEMENT — vocabulaires type, statut, source identiques au module R1", () => {
  const liste = (valeurs: readonly string[]) => valeurs.map((v) => `'${v}'`).join(", ");
  assert.ok(SQL.includes(`check (type_record in (${liste(TYPES_RECORD)}))`), "types");
  assert.ok(SQL.includes(`check (statut in (${liste(STATUTS_RECORD)}))`), "statuts");
  assert.ok(SQL.includes(`check (source in (${liste(SOURCES_RECORD)}))`), "sources");
  assert.ok(SQL.includes(`check (unite_charge in (${liste(UNITES_STOCKEES)}))`), "unités");
});

test("3. ALIGNEMENT — RIR réalisé : mêmes bornes (0 à 10) et pas de 0,5 que lib/force/intensite.ts", () => {
  assert.equal(RIR_REALISE_MIN, 0);
  assert.equal(RIR_REALISE_MAX, 10);
  assert.ok(
    SQL.includes(`check (rir is null or (rir >= ${RIR_REALISE_MIN} and rir <= ${RIR_REALISE_MAX} and rir * 2 = trunc(rir * 2)))`),
  );
});

test("4. ALIGNEMENT — la politique INSERT n'admet que les sources saisissables (« detection_seance » fermée)", () => {
  assert.deepEqual([...SOURCES_SAISISSABLES], ["coach", "eleve"]);
  assert.ok(SQL.includes("and source = 'eleve')"));
  assert.ok(SQL.includes("and source = 'coach')"));
  assert.ok(!/source\s*(=|in)[^;]*detection_seance/.test(SQL.split("create policy")[2] ?? ""), "aucune politique ne cite detection_seance");
  assert.ok(!/create policy[^;]*for (update|delete)/i.test(SQL), "aucune politique UPDATE ni DELETE");
});

test("5. ALIGNEMENT — motif : même longueur maximale (500)", () => {
  assert.equal(MOTIF_MAX_CARACTERES, 500);
  assert.ok(SQL.includes(`check (char_length(motif) <= ${MOTIF_MAX_CARACTERES})`));
});

/* ─── Unités ─── */

test("6. Unités : par_haltere ↔ par-haltere, totale ↔ totale, aller-retour exact", () => {
  assert.equal(uniteDepuisStockage("par_haltere"), "par-haltere");
  assert.equal(uniteDepuisStockage("totale"), "totale");
  assert.equal(uniteVersStockage("par-haltere"), "par_haltere");
  for (const u of UNITES_STOCKEES) assert.equal(uniteVersStockage(uniteDepuisStockage(u)), u);
});

/* ─── Lecture ─── */

test("7. Ligne valide → entrée R1 ; la charge par haltère n'est jamais doublée", () => {
  const lue = entreeDepuisLigne(ligne({ charge_kg: 24.25, unite_charge: "par_haltere", type_record: "5rm" }));
  assert.ok(lue.ok);
  assert.deepEqual(lue.entree, {
    id: "l1",
    exerciseLibraryId: "bib-squat",
    type: "5rm",
    chargeKg: 24.25,
    unite: "par-haltere",
    statut: "reel",
    source: "coach",
    realiseLe: "2026-11-10",
    creeLe: "2026-11-10T10:00:00Z",
    remplaceId: null,
    annule: false,
    // ⚠️ Ajouté consciemment (durcissement R2, 01/01/2027) : champ de
    // traçabilité du rétablissement ; `null` quand la colonne est absente
    // (migration complémentaire non appliquée) ou vide.
    retablitId: null,
  });
});

test("8. Charge reçue en chaîne numérique (« 142.50 ») acceptée ; chaîne vide ou texte refusés", () => {
  const lue = entreeDepuisLigne(ligne({ charge_kg: "142.50" as unknown as number }));
  assert.ok(lue.ok);
  assert.equal(lue.entree.chargeKg, 142.5);
  assert.deepEqual(entreeDepuisLigne(ligne({ charge_kg: "" as unknown as number })), { ok: false, motif: "charge-invalide", id: "l1" });
  assert.deepEqual(entreeDepuisLigne(ligne({ charge_kg: "cent" as unknown as number })), { ok: false, motif: "charge-invalide", id: "l1" });
});

test("9. Lignes illisibles refusées avec un motif nommé, jamais réparées", () => {
  const cas: [Partial<LigneRecord>, string][] = [
    [{ type_record: "3rm" as never }, "type-inconnu"],
    [{ statut: "probable" as never }, "statut-inconnu"],
    [{ source: "import" as never }, "source-inconnue"],
    [{ unite_charge: "par-haltere" as never }, "unite-inconnue"],
    [{ charge_kg: 0 }, "charge-invalide"],
    [{ charge_kg: 1000.01 }, "charge-invalide"],
    [{ realise_le: "10/11/2026" }, "date-invalide"],
    [{ annule: true, remplace_id: null }, "annulation-sans-cible"],
  ];
  for (const [partiel, motif] of cas) {
    assert.deepEqual(entreeDepuisLigne(ligne(partiel)), { ok: false, motif, id: "l1" }, motif);
  }
});

test("10. Lot : entrées valides et refus séparés, jamais mélangés", () => {
  const { entrees, refus } = entreesDepuisLignes([ligne({ id: "a" }), ligne({ id: "b", statut: "x" as never }), ligne({ id: "c" })]);
  assert.deepEqual(entrees.map((e) => e.id), ["a", "c"]);
  assert.deepEqual(refus, [{ ok: false, motif: "statut-inconnu", id: "b" }]);
});

test("11. De la table au calcul : lignes lues → record en vigueur → 80 % du 1RM estimé depuis le 5RM", () => {
  const { entrees } = entreesDepuisLignes([
    ligne({ id: "cinq", type_record: "5rm", charge_kg: 100, realise_le: "2026-10-01" }),
    ligne({ id: "faux", type_record: "1rm", charge_kg: 170, realise_le: "2026-09-01" }),
    ligne({ id: "annul", type_record: "1rm", charge_kg: 170, realise_le: "2026-09-01", annule: true, remplace_id: "faux" }),
  ]);
  assert.equal(recordEnVigueur(entrees, { exerciseLibraryId: "bib-squat", type: "1rm" }), null, "l'annulation est lue");
  const ref = resoudreReference(entrees, "bib-squat", "1rm_estime");
  assert.ok(ref.ok);
  assert.equal(ref.reference.statut, "estime");
  const charge = calculerChargePrescrite({
    prescription: { mode: "pourcentage", valeurs: [80], reference: "1rm_estime" },
    numeroSerie: 1,
    exerciseLibraryId: "bib-squat",
    records: entrees,
  });
  assert.ok(charge.ok);
  assert.equal(charge.charge.chargeKg, 93.25);
});

/* ─── Préparation des insertions ─── */

const SAISIE = {
  studentId: "eleve-a",
  exerciseLibraryId: "bib-squat",
  type: "1rm",
  chargeKg: 140,
  unite: "totale",
  statut: "reel",
  source: "eleve",
  realiseLe: "2026-11-10",
} as const;

test("12. Saisie valide → ligne à insérer ; cree_par et cree_le ne sont JAMAIS envoyés", () => {
  const prep = preparerInsertion(SAISIE);
  assert.ok(prep.ok);
  assert.deepEqual(prep.ligne, {
    student_id: "eleve-a",
    exercise_library_id: "bib-squat",
    type_record: "1rm",
    charge_kg: 140,
    unite_charge: "totale",
    statut: "reel",
    source: "eleve",
    realise_le: "2026-11-10",
    motif: "",
  });
  assert.ok(!("cree_par" in prep.ligne) && !("cree_le" in prep.ligne));
});

test("13. Saisie par haltère → unite_charge « par_haltere », charge inchangée", () => {
  const prep = preparerInsertion({ ...SAISIE, unite: "par-haltere", chargeKg: 22.5, type: "5rm" });
  assert.ok(prep.ok);
  assert.equal(prep.ligne.unite_charge, "par_haltere");
  assert.equal(prep.ligne.charge_kg, 22.5);
});

test("14. Saisie refusée avant envoi : charge, date, motif trop long, source réservée", () => {
  assert.deepEqual(preparerInsertion({ ...SAISIE, chargeKg: 0 }), { ok: false, motif: "charge-invalide" });
  assert.deepEqual(preparerInsertion({ ...SAISIE, chargeKg: 1000.5 }), { ok: false, motif: "charge-invalide" });
  assert.deepEqual(preparerInsertion({ ...SAISIE, realiseLe: "2026-1-1" }), { ok: false, motif: "date-invalide" });
  assert.deepEqual(preparerInsertion({ ...SAISIE, motif: "x".repeat(501) }), { ok: false, motif: "motif-trop-long" });
  assert.ok(preparerInsertion({ ...SAISIE, motif: "é".repeat(500) }).ok, "500 caractères accentués acceptés (compte en caractères)");
  assert.deepEqual(preparerInsertion({ ...SAISIE, source: "detection_seance" as never }), { ok: false, motif: "source-non-saisissable" });
});

test("15. Correction : remplace_id transmis ; annulation : annule + cible, valeurs de la cible", () => {
  const corr = preparerInsertion({ ...SAISIE, chargeKg: 142.5, remplaceId: "l1" });
  assert.ok(corr.ok);
  assert.equal(corr.ligne.remplace_id, "l1");
  const lue = entreeDepuisLigne(ligne());
  assert.ok(lue.ok);
  const annul = preparerAnnulation(lue.entree, "eleve-a", "coach", "saisie erronée");
  assert.ok(annul.ok);
  assert.equal(annul.ligne.annule, true);
  assert.equal(annul.ligne.remplace_id, "l1");
  assert.equal(annul.ligne.charge_kg, 140);
  assert.deepEqual(preparerAnnulation(lue.entree, "eleve-a", "coach", "x".repeat(501)), { ok: false, motif: "motif-trop-long" });
});

test("16. Décision du 31/12/2026 : l'élève corrige et annule un record saisi par son coach ; l'origine reste lisible", () => {
  const { entrees } = entreesDepuisLignes([ligne({ id: "coach-5rm", type_record: "5rm", charge_kg: 100, source: "coach", cree_par: "coach-c" })]);
  const cible = entrees[0];
  const corr = preparerInsertion({ ...SAISIE, type: "5rm", chargeKg: 102.5, source: "eleve", remplaceId: cible.id });
  assert.ok(corr.ok);
  assert.equal(corr.ligne.source, "eleve");
  assert.equal(corr.ligne.remplace_id, "coach-5rm");
  const annul = preparerAnnulation(cible, "eleve-a", "eleve", "jamais réalisé");
  assert.ok(annul.ok);
  assert.equal(annul.ligne.source, "eleve");
  // Lue depuis la table, la chaîne garde les deux entrées et leurs sources.
  const lues = entreesDepuisLignes([
    ligne({ id: "coach-5rm", type_record: "5rm", charge_kg: 100, source: "coach" }),
    ligne({ id: "corr", type_record: "5rm", charge_kg: 102.5, source: "eleve", remplace_id: "coach-5rm", cree_le: "2026-11-11T08:00:00Z" }),
  ]).entrees;
  assert.deepEqual(lues.map((e) => [e.id, e.source]), [["coach-5rm", "coach"], ["corr", "eleve"]]);
  assert.equal(recordEnVigueur(lues, { exerciseLibraryId: "bib-squat", type: "5rm" })?.id, "corr");
});

console.log(`\n${réussis} réussis, ${échecs} échecs`);
process.exit(échecs === 0 ? 0 : 1);
