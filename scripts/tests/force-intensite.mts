/**
 * Harnais — lot R1 : `lib/force/intensite.ts` (module pur).
 *
 * Pourcentage depuis les trois références, RPE, RIR, arrondi au 0,25 kg et
 * égalités à mi-chemin, haltères sans doublement, refus nommés, intensité
 * réalisée distincte de la prescrite, RPE et RIR réalisés exigés ou non selon
 * le mode (RIR prescrit et RIR réalisé distincts).
 * Aucune base, aucun réseau, aucune donnée d'élève réelle.
 *
 * Lancement : npx tsx scripts/tests/force-intensite.mts
 */
import assert from "node:assert/strict";

import {
  INTENSITE_REALISEE_EXIGEE,
  MODES_INTENSITE,
  POURCENTAGE_MAX,
  arrondirAuQuartDeKg,
  calculerChargePrescrite,
  intensitePrescrite,
  lireIntensiteRealisee,
  pourcentageRealise,
  rirRealiseExige,
  rpeRealiseExige,
  validerPrescription,
  verifierIntensiteRealisee,
  type EntreeChargePrescrite,
  type PrescriptionIntensite,
} from "../../lib/force/intensite";
import { resoudreReference, type EntreeRecord } from "../../lib/force/records";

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
const CURL = "bib-curl-halteres";

function record(partiel: Partial<EntreeRecord> & Pick<EntreeRecord, "id" | "type" | "chargeKg">): EntreeRecord {
  return {
    exerciseLibraryId: SQUAT,
    unite: "totale",
    statut: "reel",
    source: "coach",
    realiseLe: "2026-10-01",
    creeLe: "2026-10-01T10:00:00Z",
    remplaceId: null,
    annule: false,
    ...partiel,
  };
}

const UN_RM_REEL = record({ id: "r1", type: "1rm", chargeKg: 140 });
const CINQ_RM = record({ id: "r5", type: "5rm", chargeKg: 100 });
const RECORDS = [UN_RM_REEL, CINQ_RM];

const pct = (valeurs: number[], reference: "1rm_reel" | "1rm_estime" | "5rm"): PrescriptionIntensite => ({
  mode: "pourcentage",
  valeurs,
  reference,
});

function charge(partiel: Partial<EntreeChargePrescrite> & Pick<EntreeChargePrescrite, "prescription">) {
  return calculerChargePrescrite({ numeroSerie: 1, exerciseLibraryId: SQUAT, records: RECORDS, ...partiel });
}

/* ─── Arrondi ─── */

test("1. Arrondi : 93,36 → 93,25 (exemple du cahier des charges)", () => {
  assert.equal(arrondirAuQuartDeKg(93.36), 93.25);
});

test("2. Arrondi au plus proche : 93,37 → 93,25 ; 93,38 → 93,5 ; 93,62 → 93,5 ; 93,63 → 93,75", () => {
  assert.equal(arrondirAuQuartDeKg(93.37), 93.25);
  assert.equal(arrondirAuQuartDeKg(93.38), 93.5);
  assert.equal(arrondirAuQuartDeKg(93.62), 93.5);
  assert.equal(arrondirAuQuartDeKg(93.63), 93.75);
});

test("3. Égalités exactes à mi-chemin → vers le HAUT : x,125 → x,25 ; x,375 → x,5 ; x,625 → x,75 ; x,875 → x+1", () => {
  assert.equal(arrondirAuQuartDeKg(93.125), 93.25);
  assert.equal(arrondirAuQuartDeKg(93.375), 93.5);
  assert.equal(arrondirAuQuartDeKg(93.625), 93.75);
  assert.equal(arrondirAuQuartDeKg(93.875), 94);
});

test("4. Égalité à mi-chemin perturbée par le flottant : 64,6 × 62,5 % = 40,375 → 40,5 (et non 40,25)", () => {
  const brut = (64.6 * 62.5) / 100;
  assert.notEqual(brut, 40.375, "prémisse mesurée : le flottant rend 40,37499999999999");
  assert.equal(arrondirAuQuartDeKg(brut), 40.5);
});

test("5. Multiples exacts inchangés ; 0 reste 0", () => {
  for (const v of [0, 0.25, 20, 93.25, 140, 999.75]) assert.equal(arrondirAuQuartDeKg(v), v);
});

/* ─── Pourcentage : trois références ─── */

test("6. 80 % du 1RM RÉEL (140) → 112 kg, référence réelle", () => {
  const lue = charge({ prescription: pct([80], "1rm_reel") });
  assert.ok(lue.ok);
  assert.equal(lue.charge.chargeKg, 112);
  assert.equal(lue.charge.reference.statut, "reel");
  assert.equal(lue.charge.pourcentage, 80);
});

test("7. 80 % du 1RM ESTIMÉ (5RM 100 → 116,67) → 93,25 kg, référence estimée", () => {
  const lue = charge({ prescription: pct([80], "1rm_estime") });
  assert.ok(lue.ok);
  assert.equal(lue.charge.chargeKg, 93.25, "116,666… × 0,8 = 93,33 → 93,25");
  assert.equal(lue.charge.reference.statut, "estime");
});

test("8. 80 % du 5RM DIRECT (100) → 80 kg", () => {
  const lue = charge({ prescription: pct([80], "5rm") });
  assert.ok(lue.ok);
  assert.equal(lue.charge.chargeKg, 80);
  assert.equal(lue.charge.reference.reference, "5rm");
});

test("9. Les trois références donnent trois charges différentes pour le même pourcentage", () => {
  const charges = (["1rm_reel", "1rm_estime", "5rm"] as const).map((ref) => {
    const lue = charge({ prescription: pct([80], ref) });
    assert.ok(lue.ok);
    return lue.charge.chargeKg;
  });
  assert.deepEqual(charges, [112, 93.25, 80]);
});

test("10. Pourcentage série par série : 70-75-80 ; une seule valeur vaut pour toutes les séries", () => {
  const sequence = pct([70, 75, 80], "1rm_reel");
  const obtenues = [1, 2, 3].map((n) => {
    const lue = charge({ prescription: sequence, numeroSerie: n });
    assert.ok(lue.ok);
    return lue.charge.chargeKg;
  });
  assert.deepEqual(obtenues, [98, 105, 112]);
  for (const n of [1, 4, 9]) {
    const lue = charge({ prescription: pct([80], "1rm_reel"), numeroSerie: n });
    assert.ok(lue.ok);
    assert.equal(lue.charge.chargeKg, 112);
  }
});

test("11. Série au-delà d'une séquence : refus, jamais la dernière valeur prolongée", () => {
  assert.deepEqual(charge({ prescription: pct([70, 75, 80], "1rm_reel"), numeroSerie: 4 }), {
    ok: false,
    motif: "serie-hors-prescription",
  });
});

test("12. Numéro de série invalide (0, négatif, décimal) : refus nommé", () => {
  for (const n of [0, -1, 1.5]) {
    assert.deepEqual(charge({ prescription: pct([80], "1rm_reel"), numeroSerie: n }), {
      ok: false,
      motif: "numero-de-serie-invalide",
    });
  }
});

/* ─── Absence de record, exercice non identifié ─── */

test("13. Absence de record : refus « record-manquant », aucune charge inventée", () => {
  for (const ref of ["1rm_reel", "1rm_estime", "5rm"] as const) {
    assert.deepEqual(charge({ prescription: pct([80], ref), records: [] }), { ok: false, motif: "record-manquant" }, ref);
  }
  // Un 5RM seul ne fournit pas de 1RM RÉEL.
  assert.deepEqual(charge({ prescription: pct([80], "1rm_reel"), records: [CINQ_RM] }), {
    ok: false,
    motif: "record-manquant",
  });
});

test("14. Exercice en texte libre (sans identifiant de bibliothèque) : « exercice-non-identifie »", () => {
  assert.deepEqual(charge({ prescription: pct([80], "1rm_reel"), exerciseLibraryId: null }), {
    ok: false,
    motif: "exercice-non-identifie",
  });
});

test("15. Record réalisé APRÈS la séance : ignoré (« record-manquant » à la date de la séance)", () => {
  const futur = record({ id: "f", type: "1rm", chargeKg: 150, realiseLe: "2027-01-10" });
  assert.deepEqual(charge({ prescription: pct([80], "1rm_reel"), records: [futur], aLaDate: "2026-12-31" }), {
    ok: false,
    motif: "record-manquant",
  });
});

/* ─── RPE et RIR ─── */

test("16. RPE et RIR : aucune charge calculée (« mode-sans-charge »), avant toute autre garde", () => {
  for (const prescription of [
    { mode: "rpe", valeurs: [8] },
    { mode: "rir", valeurs: [2] },
    { mode: "rpe", valeurs: [] },
  ] as PrescriptionIntensite[]) {
    assert.deepEqual(charge({ prescription, records: [], exerciseLibraryId: null }), { ok: false, motif: "mode-sans-charge" });
  }
});

test("17. Intensité prescrite RPE : 8 pour toutes les séries ; séquence 7-8-8,5 série par série", () => {
  const simple = intensitePrescrite({ mode: "rpe", valeurs: [8] }, 3);
  assert.deepEqual(simple, { ok: true, mode: "rpe", valeur: 8, reference: null });
  const sequence = { mode: "rpe", valeurs: [7, 8, 8.5] } as const;
  assert.deepEqual(
    [1, 2, 3].map((n) => {
      const lue = intensitePrescrite(sequence, n);
      assert.ok(lue.ok);
      return lue.valeur;
    }),
    [7, 8, 8.5],
  );
});

test("18. Intensité prescrite RIR : 2 ; RIR 0 accepté", () => {
  assert.deepEqual(intensitePrescrite({ mode: "rir", valeurs: [2] }, 1), { ok: true, mode: "rir", valeur: 2, reference: null });
  assert.deepEqual(intensitePrescrite({ mode: "rir", valeurs: [0] }, 1), { ok: true, mode: "rir", valeur: 0, reference: null });
});

test("19. Intensité prescrite en pourcentage : la référence voyage avec la valeur", () => {
  assert.deepEqual(intensitePrescrite(pct([82.5], "5rm"), 1), { ok: true, mode: "pourcentage", valeur: 82.5, reference: "5rm" });
});

/* ─── Valeurs limites et refus de prescription ─── */

test("20. Pourcentage : 100 accepté ; 0, négatif, 100,01, NaN, Infini refusés", () => {
  assert.deepEqual(validerPrescription(pct([POURCENTAGE_MAX], "1rm_reel")), { ok: true });
  for (const v of [0, -5, 100.01, Number.NaN, Number.POSITIVE_INFINITY]) {
    assert.deepEqual(validerPrescription(pct([v], "1rm_reel")), { ok: false, motif: "pourcentage-hors-bornes" }, String(v));
  }
  const lue = charge({ prescription: pct([100], "1rm_reel") });
  assert.ok(lue.ok);
  assert.equal(lue.charge.chargeKg, 140, "100 % rend exactement la référence");
});

test("21. RPE prescrit : 1 et 10 acceptés ; 0,5, 10,5 et 7,2 refusés (hors bornes ou hors grille)", () => {
  assert.deepEqual(validerPrescription({ mode: "rpe", valeurs: [1, 10, 6.5] }), { ok: true });
  for (const v of [0.5, 10.5, 7.2]) {
    assert.deepEqual(validerPrescription({ mode: "rpe", valeurs: [v] }), { ok: false, motif: "rpe-hors-grille" }, String(v));
  }
});

test("22. RIR prescrit : 0 et 10 acceptés ; -0,5, 10,5 et 1,3 refusés", () => {
  assert.deepEqual(validerPrescription({ mode: "rir", valeurs: [0, 10, 1.5] }), { ok: true });
  for (const v of [-0.5, 10.5, 1.3]) {
    assert.deepEqual(validerPrescription({ mode: "rir", valeurs: [v] }), { ok: false, motif: "rir-hors-grille" }, String(v));
  }
});

test("23. Prescription vide et référence inconnue : refus nommés, aucune valeur corrigée", () => {
  assert.deepEqual(validerPrescription(pct([], "1rm_reel")), { ok: false, motif: "aucune-valeur" });
  const inconnue = { mode: "pourcentage", valeurs: [80], reference: "3rm" } as unknown as PrescriptionIntensite;
  assert.deepEqual(validerPrescription(inconnue), { ok: false, motif: "reference-inconnue" });
  assert.deepEqual(charge({ prescription: pct([80, 150], "1rm_reel") }), { ok: false, motif: "pourcentage-hors-bornes" });
});

test("24. Charge arrondie à zéro : refus « charge-arrondie-nulle » (0,1 % de 100 kg)", () => {
  assert.deepEqual(charge({ prescription: pct([0.1], "5rm") }), { ok: false, motif: "charge-arrondie-nulle" });
});

/* ─── Haltères ─── */

const CURL_PAR_HALTERE = record({ id: "h5", type: "5rm", chargeKg: 18, unite: "par-haltere", exerciseLibraryId: CURL });

test("25. Record par haltère (5RM 18 kg / haltère) : 80 % → 14,5 kg PAR HALTÈRE (14,4 arrondi), jamais doublé", () => {
  const lue = charge({ prescription: pct([80], "5rm"), exerciseLibraryId: CURL, records: [CURL_PAR_HALTERE] });
  assert.ok(lue.ok);
  assert.equal(lue.charge.unite, "par-haltere");
  assert.equal(lue.charge.chargeKg, 14.5, "affichage par haltère, arrondi par haltère");
  assert.equal(lue.charge.chargeEffectiveKg, 29, "la charge effective (paire) est rendue à côté");
  assert.notEqual(lue.charge.chargeKg, lue.charge.chargeEffectiveKg, "la valeur affichée n'est jamais la paire");
});

test("26. Arrondi PAR HALTÈRE et non sur la paire : 75 % de 17,5 → 13,25 / haltère (paire 26,5)", () => {
  const rec = record({ id: "h", type: "5rm", chargeKg: 17.5, unite: "par-haltere", exerciseLibraryId: CURL });
  const lue = charge({ prescription: pct([75], "5rm"), exerciseLibraryId: CURL, records: [rec] });
  assert.ok(lue.ok);
  // 17,5 × 0,75 = 13,125 → égalité à mi-chemin → 13,25. Arrondir la paire
  // (26,25 → 26,25) puis diviser donnerait 13,125 : une charge inexistante.
  assert.equal(lue.charge.chargeKg, 13.25);
  assert.equal(lue.charge.chargeEffectiveKg, 26.5);
});

test("27. Unité attendue différente du record : refus « unite-incompatible », aucune conversion", () => {
  assert.deepEqual(
    charge({ prescription: pct([80], "5rm"), exerciseLibraryId: CURL, records: [CURL_PAR_HALTERE], uniteAttendue: "totale" }),
    { ok: false, motif: "unite-incompatible" },
  );
  assert.deepEqual(charge({ prescription: pct([80], "1rm_reel"), uniteAttendue: "par-haltere" }), {
    ok: false,
    motif: "unite-incompatible",
  });
  const memeUnite = charge({ prescription: pct([80], "1rm_reel"), uniteAttendue: "totale" });
  assert.ok(memeUnite.ok, "même unité : calcul normal");
});

test("28. Charge totale : la charge effective est égale à la charge affichée", () => {
  const lue = charge({ prescription: pct([80], "1rm_reel") });
  assert.ok(lue.ok);
  assert.equal(lue.charge.chargeEffectiveKg, lue.charge.chargeKg);
});

/* ─── Intensité réalisée, distincte de la prescrite ─── */

test("29. Intensité réalisée : 105 kg sur un 1RM réel de 140 → 75 % ; la prescription (80 %) n'est pas touchée", () => {
  const prescription = pct([80], "1rm_reel");
  const ref = resoudreReference(RECORDS, SQUAT, "1rm_reel");
  assert.ok(ref.ok);
  assert.deepEqual(pourcentageRealise(105, "totale", ref.reference), { ok: true, pourcentage: 75 });
  assert.deepEqual(prescription.valeurs, [80], "la prescription reste une information distincte");
});

test("30. Intensité réalisée : unité différente ou charge invalide → refus nommé", () => {
  const ref = resoudreReference([CURL_PAR_HALTERE], CURL, "5rm");
  assert.ok(ref.ok);
  assert.deepEqual(pourcentageRealise(36, "totale", ref.reference), { ok: false, motif: "unite-incompatible" });
  assert.deepEqual(pourcentageRealise(0, "par-haltere", ref.reference), { ok: false, motif: "charge-invalide" });
  assert.deepEqual(pourcentageRealise(9, "par-haltere", ref.reference), { ok: true, pourcentage: 50 });
});

/* ─── RPE réalisé exigé ? ─── */

test("31. RPE réalisé : obligatoire en mode RPE, facultatif en pourcentage et en RIR (décision R0)", () => {
  assert.equal(rpeRealiseExige("rpe"), true);
  assert.equal(rpeRealiseExige("pourcentage"), false);
  assert.equal(rpeRealiseExige("rir"), false);
  assert.deepEqual([...MODES_INTENSITE], ["pourcentage", "rpe", "rir"], "liste nommée, aucun mode oublié");
});

/* ─── RIR réalisé (vérification demandée avant validation de R1) ─── */

const RIEN = { rpeRealise: null, rirRealise: null } as const;

test("33. RIR réalisé : obligatoire en mode RIR seulement ; jamais en RPE ni en pourcentage", () => {
  assert.equal(rirRealiseExige("rir"), true);
  assert.equal(rirRealiseExige("rpe"), false);
  assert.equal(rirRealiseExige("pourcentage"), false);
  assert.deepEqual(INTENSITE_REALISEE_EXIGEE, { pourcentage: null, rpe: "rpe", rir: "rir" });
});

test("34. Mode RIR : RIR réalisé absent → « rir-realise-manquant », même si un RPE réalisé est saisi", () => {
  assert.deepEqual(verifierIntensiteRealisee("rir", RIEN), { ok: false, motif: "rir-realise-manquant" });
  assert.deepEqual(verifierIntensiteRealisee("rir", { rpeRealise: 8, rirRealise: null }), {
    ok: false,
    motif: "rir-realise-manquant",
  });
});

test("35. Mode RIR : RIR réalisé seul suffit — AUCUN RPE réalisé exigé (RIR 0 compris)", () => {
  assert.deepEqual(verifierIntensiteRealisee("rir", { rpeRealise: null, rirRealise: 2 }), { ok: true });
  assert.deepEqual(verifierIntensiteRealisee("rir", { rpeRealise: null, rirRealise: 0 }), { ok: true });
});

test("36. Mode RPE : RPE réalisé obligatoire ; un RIR réalisé ne le remplace pas", () => {
  assert.deepEqual(verifierIntensiteRealisee("rpe", RIEN), { ok: false, motif: "rpe-realise-manquant" });
  assert.deepEqual(verifierIntensiteRealisee("rpe", { rpeRealise: null, rirRealise: 2 }), {
    ok: false,
    motif: "rpe-realise-manquant",
  });
  assert.deepEqual(verifierIntensiteRealisee("rpe", { rpeRealise: 8.5, rirRealise: null }), { ok: true });
});

test("37. Mode pourcentage : ni RPE ni RIR réalisé exigés ; un RPE réalisé valide est accepté", () => {
  assert.deepEqual(verifierIntensiteRealisee("pourcentage", RIEN), { ok: true });
  assert.deepEqual(verifierIntensiteRealisee("pourcentage", { rpeRealise: 7, rirRealise: null }), { ok: true });
});

test("38. RIR PRESCRIT et RIR RÉALISÉ distincts : une prescription « RIR 2 » ne valide pas une série sans saisie", () => {
  const prescription: PrescriptionIntensite = { mode: "rir", valeurs: [2] };
  const prescrit = intensitePrescrite(prescription, 1);
  assert.deepEqual(prescrit, { ok: true, mode: "rir", valeur: 2, reference: null });
  // La prescription n'est jamais recopiée dans le réalisé.
  assert.deepEqual(verifierIntensiteRealisee(prescription.mode, RIEN), { ok: false, motif: "rir-realise-manquant" });
  // Réalisé différent du prescrit : accepté tel quel, la prescription reste 2.
  assert.deepEqual(verifierIntensiteRealisee(prescription.mode, { rpeRealise: null, rirRealise: 0.5 }), { ok: true });
  assert.deepEqual(prescription.valeurs, [2]);
});

test("39. Valeur facultative présente mais invalide : refusée, jamais tolérée en silence", () => {
  assert.deepEqual(verifierIntensiteRealisee("rir", { rpeRealise: 11, rirRealise: 2 }), {
    ok: false,
    motif: "rpe-realise-invalide",
  });
  assert.deepEqual(verifierIntensiteRealisee("pourcentage", { rpeRealise: 7.2, rirRealise: null }), {
    ok: false,
    motif: "rpe-realise-invalide",
  });
  assert.deepEqual(verifierIntensiteRealisee("rpe", { rpeRealise: 8, rirRealise: -1 }), {
    ok: false,
    motif: "rir-realise-invalide",
  });
});

test("40. Valeur obligatoire invalide : motif « invalide » de la valeur exigée, vérifiée en premier", () => {
  assert.deepEqual(verifierIntensiteRealisee("rir", { rpeRealise: 99, rirRealise: 10.5 }), {
    ok: false,
    motif: "rir-realise-invalide",
  });
  assert.deepEqual(verifierIntensiteRealisee("rpe", { rpeRealise: 0, rirRealise: 99 }), {
    ok: false,
    motif: "rpe-realise-invalide",
  });
});

test("41. Bornes du RIR réalisé : 0, 0,5, 10 acceptés ; -0,5, 10,5, 1,3, NaN, Infini refusés", () => {
  for (const v of [0, 0.5, 10]) {
    assert.deepEqual(verifierIntensiteRealisee("rir", { rpeRealise: null, rirRealise: v }), { ok: true }, String(v));
  }
  for (const v of [-0.5, 10.5, 1.3, Number.NaN, Number.POSITIVE_INFINITY]) {
    assert.deepEqual(
      verifierIntensiteRealisee("rir", { rpeRealise: null, rirRealise: v }),
      { ok: false, motif: "rir-realise-invalide" },
      String(v),
    );
  }
});

test("42. Bornes du RPE réalisé : 1 et 10 acceptés ; 0, 0,5 et 10,5 refusés", () => {
  for (const v of [1, 10]) {
    assert.deepEqual(verifierIntensiteRealisee("rpe", { rpeRealise: v, rirRealise: null }), { ok: true }, String(v));
  }
  for (const v of [0, 0.5, 10.5]) {
    assert.deepEqual(
      verifierIntensiteRealisee("rpe", { rpeRealise: v, rirRealise: null }),
      { ok: false, motif: "rpe-realise-invalide" },
      String(v),
    );
  }
});

test("43. Saisie texte du RIR réalisé : « 0 », « 2,5 », « 2.5 », « 10,0 » lus ; vide = non saisi ; formes douteuses refusées", () => {
  assert.deepEqual(lireIntensiteRealisee("0", "rir"), { ok: true, valeur: 0 });
  assert.deepEqual(lireIntensiteRealisee(" 2,5 ", "rir"), { ok: true, valeur: 2.5 });
  assert.deepEqual(lireIntensiteRealisee("2.5", "rir"), { ok: true, valeur: 2.5 });
  assert.deepEqual(lireIntensiteRealisee("10,0", "rir"), { ok: true, valeur: 10 });
  assert.deepEqual(lireIntensiteRealisee("", "rir"), { ok: true, valeur: null });
  assert.deepEqual(lireIntensiteRealisee("   ", "rir"), { ok: true, valeur: null });
  for (const brut of ["-1", "10,5", "11", "2,3", "2,50", "deux", "2 RIR", "1e1"]) {
    assert.deepEqual(lireIntensiteRealisee(brut, "rir"), { ok: false }, brut);
  }
});

test("44. Saisie texte du RPE réalisé : « 0 » refusé (bornes 1 à 10), « 8,5 » lu", () => {
  assert.deepEqual(lireIntensiteRealisee("0", "rpe"), { ok: false });
  assert.deepEqual(lireIntensiteRealisee("8,5", "rpe"), { ok: true, valeur: 8.5 });
  assert.deepEqual(lireIntensiteRealisee("10", "rpe"), { ok: true, valeur: 10 });
});

test("45. De la saisie à la validation : mode RIR, « 1,5 » saisi en RIR, RPE vide → série validable", () => {
  const rir = lireIntensiteRealisee("1,5", "rir");
  const rpe = lireIntensiteRealisee("", "rpe");
  assert.ok(rir.ok && rpe.ok);
  assert.deepEqual(verifierIntensiteRealisee("rir", { rpeRealise: rpe.valeur, rirRealise: rir.valeur }), { ok: true });
});

/* ─── Isolement ─── */

test("32. Le calcul ne modifie pas les entrées (prescription et historique gelés)", () => {
  const prescription = Object.freeze({ mode: "pourcentage", valeurs: Object.freeze([80]), reference: "1rm_reel" }) as PrescriptionIntensite;
  const records = Object.freeze(RECORDS.map((r) => Object.freeze({ ...r })));
  const lue = calculerChargePrescrite({ prescription, numeroSerie: 1, exerciseLibraryId: SQUAT, records });
  assert.ok(lue.ok, "aucune écriture tentée sur des objets gelés");
});

console.log(`\n${réussis} réussis, ${échecs} échecs`);
process.exit(échecs === 0 ? 0 : 1);
