/**
 * FORCE R4 — PRESCRIPTION D'INTENSITÉ : module pur `lib/force/prescription.ts`.
 *
 * Couvre : lecture des listes saisies, validation de la prescription (tous
 * les motifs), aller-retour avec la base, charge de chaque série pour les
 * trois références (1RM réel, 1RM estimé par Epley depuis le 5RM en vigueur,
 * 5RM), arrondi au quart de kilo, haltères, références absentes ou
 * incompatibles, priorité des charges directes, validation de la série
 * réalisée (RPE obligatoire seulement en RPE, RIR seulement en RIR), et
 * l'absence de second moteur de calcul.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { calculerChargePrescrite, type PrescriptionIntensite } from "../../lib/force/intensite";
import type { EntreeRecord } from "../../lib/force/records";
import {
  LIBELLES_MOTIF_PRESCRIPTION,
  chargeDeLaSerie,
  depuisColonnes,
  expliquerAbsenceDeCharge,
  formaterChargePrescrite,
  formaterListe,
  libelleIntensiteSerie,
  libelleOrigineCharge,
  lireListe,
  lirePrescriptionForce,
  lireRirSaisi,
  resumePrescriptionFigee,
  verifierSerieRealisee,
  versRpc,
  chargeEnregistree,
  etatSerie,
  exerciceTermine,
  formaterChargePrescrite as formater,
  type ExigencesSerie,
  type PrescriptionForce,
  type PrescriptionForceTexte,
} from "../../lib/force/prescription";
import { apercuCharges } from "../../lib/force/apercu-charges";
import { exigencesDeLExercice } from "../../lib/force/prescription-seance";
import { carteSuivanteApresTerminaison, type CarteSeance } from "../../lib/student-session-carousel";
import { parseLoad } from "../../lib/training-metrics";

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

let n = 0;
function rec(p: Partial<EntreeRecord> & Pick<EntreeRecord, "type" | "chargeKg">): EntreeRecord {
  n += 1;
  return {
    id: `r${n}`,
    exerciseLibraryId: "ex-squat",
    unite: "totale",
    statut: "reel",
    source: "coach",
    realiseLe: "2026-10-01",
    creeLe: `2026-10-01T10:00:${String(n % 60).padStart(2, "0")}Z`,
    remplaceId: null,
    annule: false,
    ...p,
  };
}

function texte(p: Partial<PrescriptionForceTexte>): PrescriptionForceTexte {
  return { mode: null, reference: null, intensites: "", chargesDirectes: "", unite: null, ...p };
}

function lue(p: Partial<PrescriptionForceTexte>, series = 3, rpeCibleLibre = ""): PrescriptionForce | null {
  const r = lirePrescriptionForce(texte(p), { series, rpeCibleLibre });
  assert.ok(r.ok, `prescription attendue valide : ${JSON.stringify(r)}`);
  return r.ok ? r.prescription : null;
}

function motifs(p: Partial<PrescriptionForceTexte>, series = 3, rpeCibleLibre = ""): readonly string[] {
  const r = lirePrescriptionForce(texte(p), { series, rpeCibleLibre });
  return r.ok ? [] : r.motifs;
}

/* ─── Lecture des listes ─── */

test("1. listes : une valeur, une par série, virgule ou point, vide = rien de saisi", () => {
  assert.deepEqual(lireListe("80"), { ok: true, valeurs: [80] });
  assert.deepEqual(lireListe(" 70 - 75 - 82,5 "), { ok: true, valeurs: [70, 75, 82.5] });
  assert.deepEqual(lireListe("8.5-9"), { ok: true, valeurs: [8.5, 9] });
  assert.deepEqual(lireListe("   "), { ok: true, valeurs: null });
});

test("2. listes : forme illisible refusée en bloc, jamais devinée", () => {
  for (const brut of ["80%", "abc", "70--80", "-80", "7,555", "80 75", "1e2", Array.from({ length: 51 }, () => "1").join("-")]) {
    assert.deepEqual(lireListe(brut), { ok: false }, brut);
  }
});

test("3. formatage : réciproque exacte de la lecture à deux décimales", () => {
  assert.equal(formaterListe([70, 75, 82.5]), "70-75-82,5");
  assert.deepEqual(lireListe(formaterListe([72.25, 100])), { ok: true, valeurs: [72.25, 100] });
});

/* ─── Validation de la prescription ─── */

test("4. aucune prescription : forme absente, ou mode vide sans charge — pas une erreur", () => {
  assert.deepEqual(lirePrescriptionForce(undefined, { series: 3 }), { ok: true, prescription: null });
  assert.deepEqual(lirePrescriptionForce(texte({}), { series: 3 }), { ok: true, prescription: null });
});

test("5. les trois modes, intensité identique ou une par série", () => {
  assert.deepEqual(lue({ mode: "pourcentage", reference: "1rm_reel", intensites: "80" })?.intensite, {
    mode: "pourcentage",
    valeurs: [80],
    reference: "1rm_reel",
  });
  assert.deepEqual(lue({ mode: "rpe", intensites: "7-8-8,5" })?.intensite, { mode: "rpe", valeurs: [7, 8, 8.5] });
  assert.deepEqual(lue({ mode: "rir", intensites: "3-2-1" })?.intensite, { mode: "rir", valeurs: [3, 2, 1] });
});

test("6. motifs de refus, tous nommés", () => {
  assert.deepEqual(motifs({ mode: "rir" }), ["intensites-manquantes"]);
  assert.deepEqual(motifs({ mode: "rir", intensites: "2a" }), ["intensites-illisibles"]);
  assert.deepEqual(motifs({ mode: "pourcentage", intensites: "80" }), ["reference-manquante"]);
  assert.deepEqual(motifs({ intensites: "80" }), ["intensites-sans-mode"]);
  assert.deepEqual(motifs({ mode: "pourcentage", reference: "5rm", intensites: "105" }), ["intensites-hors-bornes"]);
  assert.deepEqual(motifs({ mode: "pourcentage", reference: "5rm", intensites: "0" }), ["intensites-hors-bornes"]);
  assert.deepEqual(motifs({ mode: "rpe", intensites: "8,3" }), ["intensites-hors-bornes"]);
  assert.deepEqual(motifs({ mode: "rpe", intensites: "0,5" }), ["intensites-hors-bornes"]);
  assert.deepEqual(motifs({ mode: "rir", intensites: "10,5" }), ["intensites-hors-bornes"]);
  assert.deepEqual(motifs({ mode: "rir", intensites: "2,25" }), ["intensites-hors-bornes"]);
  assert.deepEqual(motifs({ mode: "rir", intensites: "3-2" }), ["nombre-d-intensites"]);
  assert.deepEqual(motifs({ chargesDirectes: "100" }), ["unite-manquante"]);
  assert.deepEqual(motifs({ chargesDirectes: "0", unite: "totale" }), ["charges-hors-bornes"]);
  assert.deepEqual(motifs({ chargesDirectes: "1000,01", unite: "totale" }), ["charges-hors-bornes"]);
  assert.deepEqual(motifs({ chargesDirectes: "60-70", unite: "totale" }), ["nombre-de-charges"]);
  assert.deepEqual(motifs({ chargesDirectes: "6O", unite: "totale" }), ["charges-illisibles"]);
  assert.deepEqual(motifs({ mode: "rpe", intensites: "8" }, 3, "8"), ["rpe-cible-en-double"]);
});

test("7. un libellé par motif (exhaustivité vérifiée par le compilateur, contenu ici)", () => {
  for (const libelle of Object.values(LIBELLES_MOTIF_PRESCRIPTION)) assert.ok(libelle.length > 20);
});

test("8. pourcentage au centième près, comme la base", () => {
  assert.ok(lue({ mode: "pourcentage", reference: "1rm_estime", intensites: "72,25" }));
  assert.ok(lirePrescriptionForce(texte({ mode: "pourcentage", reference: "5rm", intensites: "72.5" }), { series: 1 }).ok);
});

/* ─── Aller-retour avec la base ─── */

test("9. versRpc → colonnes → forme éditable : rien ne se perd", () => {
  const p = lue({ mode: "pourcentage", reference: "1rm_estime", intensites: "70-75-82,5", chargesDirectes: "24,5", unite: "par-haltere" });
  const rpc = versRpc(p);
  assert.deepEqual(rpc, {
    mode: "pourcentage",
    reference: "1rm_estime",
    valeurs: [70, 75, 82.5],
    charges_directes_kg: [24.5],
    charge_unite: "par_haltere",
    type_charge: null,
  });
  assert.deepEqual(
    depuisColonnes({
      intensite_mode: rpc?.mode,
      intensite_reference: rpc?.reference,
      intensite_valeurs: rpc?.valeurs,
      charges_directes_kg: rpc?.charges_directes_kg,
      charge_unite: rpc?.charge_unite,
      type_charge: rpc?.type_charge,
    }),
    texte({ mode: "pourcentage", reference: "1rm_estime", intensites: "70-75-82,5", chargesDirectes: "24,5", unite: "par-haltere", typeCharge: "externe" }),
  );
  assert.equal(versRpc(null), null, "prescription retirée : null");
});

test("10. base sans la migration R4 (colonnes absentes) ou ligne sans prescription : rien", () => {
  assert.equal(depuisColonnes({}), undefined);
  assert.equal(depuisColonnes({ intensite_mode: null, charges_directes_kg: null }), undefined);
});

/* ─── Charge de la série : les trois références ─── */

const R1 = [rec({ type: "1rm", chargeKg: 120, realiseLe: "2026-09-01" }), rec({ type: "5rm", chargeKg: 100, realiseLe: "2026-09-15" })];
function charge(p: PrescriptionForce | null, serie = 1, records: readonly EntreeRecord[] | null = R1, aLaDate?: string) {
  return chargeDeLaSerie({ prescription: p, numeroSerie: serie, exerciseLibraryId: "ex-squat", records, ...(aLaDate ? { aLaDate } : {}) });
}

test("11. % du 1RM réel : 80 % de 120 kg = 96 kg", () => {
  const r = charge(lue({ mode: "pourcentage", reference: "1rm_reel", intensites: "80" }));
  assert.equal(r.origine, "calculee");
  if (r.origine === "calculee") {
    assert.equal(r.charge.chargeKg, 96);
    assert.equal(r.charge.reference.reference, "1rm_reel");
  }
});

test("12. % du 1RM estimé : Epley depuis le 5RM en vigueur (100 kg → 116,67 kg), 80 % → 93,25 kg", () => {
  const r = charge(lue({ mode: "pourcentage", reference: "1rm_estime", intensites: "80" }));
  assert.equal(r.origine, "calculee");
  if (r.origine === "calculee") {
    assert.equal(r.charge.chargeKg, 93.25, "116,666… × 0,8 = 93,333… → 93,25 (quart de kilo le plus proche)");
    assert.equal(r.charge.reference.statut, "estime");
    assert.equal(r.charge.reference.origine.type, "5rm");
  }
});

test("13. % du 5RM en vigueur : 80 % de 100 kg = 80 kg", () => {
  const r = charge(lue({ mode: "pourcentage", reference: "5rm", intensites: "80" }));
  assert.ok(r.origine === "calculee" && r.charge.chargeKg === 80);
});

test("14. 1RM estimé : le 5RM EN VIGUEUR (le plus récent), jamais un 1RM saisi « estimé »", () => {
  const records = [
    rec({ type: "5rm", chargeKg: 100, realiseLe: "2026-09-01" }),
    rec({ type: "5rm", chargeKg: 90, realiseLe: "2026-10-01" }),
    rec({ type: "1rm", chargeKg: 140, statut: "estime", realiseLe: "2026-11-01" }),
  ];
  const r = charge(lue({ mode: "pourcentage", reference: "1rm_estime", intensites: "100" }), 1, records);
  assert.ok(r.origine === "calculee");
  if (r.origine === "calculee") assert.equal(r.charge.chargeKg, 105, "90 × 7/6 = 105 ; le 1RM saisi à 140 n'entre pas");
});

test("15. arrondi au quart de kilo, égalité à mi-chemin vers le haut (40,375 → 40,5)", () => {
  const records = [rec({ type: "1rm", chargeKg: 64.6 })];
  const r = charge(lue({ mode: "pourcentage", reference: "1rm_reel", intensites: "62,5" }), 1, records);
  assert.ok(r.origine === "calculee" && r.charge.chargeKg === 40.5);
});

test("16. une intensité différente par série → une charge par série", () => {
  const p = lue({ mode: "pourcentage", reference: "1rm_reel", intensites: "70-75-80" });
  assert.deepEqual([1, 2, 3].map((s) => { const r = charge(p, s); return r.origine === "calculee" ? r.charge.chargeKg : null; }), [84, 90, 96]);
});

test("17. haltères : record par haltère → charge par haltère, arrondie par haltère, jamais convertie", () => {
  const records = [rec({ type: "1rm", chargeKg: 30.5, unite: "par-haltere" })];
  const r = charge(lue({ mode: "pourcentage", reference: "1rm_reel", intensites: "80" }), 1, records);
  assert.ok(r.origine === "calculee");
  if (r.origine === "calculee") {
    assert.equal(r.charge.chargeKg, 24.5, "30,5 × 0,8 = 24,4 → 24,5 par haltère");
    assert.equal(r.charge.chargeEffectiveKg, 49);
    assert.equal(formaterChargePrescrite(r.charge.chargeKg, r.charge.unite), "24,5 kg / haltère");
  }
});

test("18. record absent : aucune charge inventée, motif par référence", () => {
  const p = lue({ mode: "pourcentage", reference: "1rm_reel", intensites: "80" });
  const r = charge(p, 1, [rec({ type: "5rm", chargeKg: 100 })]);
  assert.deepEqual(r, { origine: "aucune", motif: "record-manquant" });
  assert.match(expliquerAbsenceDeCharge(r, p) ?? "", /aucun 1RM réel/);
  const pe = lue({ mode: "pourcentage", reference: "1rm_estime", intensites: "80" });
  assert.match(expliquerAbsenceDeCharge(charge(pe, 1, [rec({ type: "1rm", chargeKg: 120 })]), pe) ?? "", /aucun 5RM/);
});

test("19. record incompatible : unité attendue différente du record → refus, jamais de conversion", () => {
  const p = lue({ mode: "pourcentage", reference: "1rm_reel", intensites: "80", unite: "par-haltere" });
  const r = charge(p);
  assert.deepEqual(r, { origine: "aucune", motif: "unite-incompatible" });
  assert.match(expliquerAbsenceDeCharge(r, p) ?? "", /autre unité/);
});

test("20. exercice hors bibliothèque, records indisponibles : refus nommés", () => {
  const p = lue({ mode: "pourcentage", reference: "1rm_reel", intensites: "80" });
  assert.deepEqual(chargeDeLaSerie({ prescription: p, numeroSerie: 1, exerciseLibraryId: null, records: R1 }), {
    origine: "aucune",
    motif: "exercice-non-identifie",
  });
  const r = charge(p, 1, null);
  assert.deepEqual(r, { origine: "aucune", motif: "records-indisponibles" });
  assert.match(expliquerAbsenceDeCharge(r, p) ?? "", /pas disponibles/);
});

test("21. records postérieurs à la séance ignorés (date de la séance)", () => {
  const p = lue({ mode: "pourcentage", reference: "1rm_reel", intensites: "100" });
  const r = charge(p, 1, [rec({ type: "1rm", chargeKg: 120, realiseLe: "2026-12-01" })], "2026-11-30");
  assert.deepEqual(r, { origine: "aucune", motif: "record-manquant" });
});

test("22. charge directe prioritaire sur la charge calculée, une par série", () => {
  const p = lue({ mode: "pourcentage", reference: "1rm_reel", intensites: "80", chargesDirectes: "60-70-80", unite: "totale" });
  assert.deepEqual(charge(p, 2), { origine: "directe", chargeKg: 70, unite: "totale", typeCharge: "externe" });
  assert.equal(libelleOrigineCharge(charge(p, 2)), "Charge fixée par le coach");
});

test("23. RPE ou RIR sans charge directe : aucune charge, et ce n'est pas une erreur", () => {
  const p = lue({ mode: "rir", intensites: "2" });
  const r = charge(p);
  assert.deepEqual(r, { origine: "aucune", motif: "mode-sans-charge" });
  assert.equal(expliquerAbsenceDeCharge(r, p), null);
});

test("24. la charge calculée vient EXACTEMENT de calculerChargePrescrite (lot R1)", () => {
  const prescriptions: PrescriptionIntensite[] = [];
  for (const reference of ["1rm_reel", "1rm_estime", "5rm"] as const) {
    for (const valeur of [50, 62.5, 72.25, 85, 100]) prescriptions.push({ mode: "pourcentage", valeurs: [valeur], reference });
  }
  for (const prescription of prescriptions) {
    const attendu = calculerChargePrescrite({ prescription, numeroSerie: 1, exerciseLibraryId: "ex-squat", records: R1 });
    const obtenu = chargeDeLaSerie({
      prescription: { intensite: prescription, chargesDirectesKg: null, unite: null, typeCharge: "externe" },
      numeroSerie: 1,
      exerciseLibraryId: "ex-squat",
      records: R1,
    });
    assert.ok(attendu.ok && obtenu.origine === "calculee");
    if (attendu.ok && obtenu.origine === "calculee") assert.deepEqual(obtenu.charge, attendu.charge);
  }
});

test("25. aucun second moteur : ni Epley, ni arrondi, ni division par 30 dans les modules R4", () => {
  for (const chemin of ["lib/force/prescription.ts", "lib/force/prescription-seance.ts"]) {
    const source = readFileSync(new URL(`../../${chemin}`, import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, "");
    for (const interdit of [/\/\s*30\b/, /Math\.floor/, /0\.25/, /1\s*\+\s*\d/, /estimerUnRm/, /resoudreReference/]) {
      assert.ok(!interdit.test(source), `${chemin} ne doit pas contenir ${interdit}`);
    }
  }
  assert.match(readFileSync(new URL("../../lib/force/prescription.ts", import.meta.url), "utf8"), /calculerChargePrescrite\(/);
});

/* ─── Libellés ─── */

test("26. libellés d'intensité et d'origine : la référence est toujours nommée", () => {
  const p = lue({ mode: "pourcentage", reference: "1rm_estime", intensites: "70-80-90" });
  assert.equal(libelleIntensiteSerie(p?.intensite ?? null, 2), "80 % du 1RM estimé (Epley depuis le 5RM)");
  assert.equal(libelleIntensiteSerie(lue({ mode: "rir", intensites: "2,5" })?.intensite ?? null, 3), "RIR 2,5");
  const origine = libelleOrigineCharge(charge(p, 2));
  assert.match(origine ?? "", /Calculée : 80 % du 1RM estimé 116,67 kg \(Epley depuis le 5RM de 100 kg du 15\/09\/2026\)/);
  assert.match(libelleOrigineCharge(charge(lue({ mode: "pourcentage", reference: "1rm_reel", intensites: "80" }))) ?? "", /80 % du 1RM réel 120 kg du 01\/09\/2026/);
});

/* ─── Série réalisée ─── */

const PLEINE = { loadUsed: "100 kg", repsDone: "5", rpe: null, rir: null };
const EXT = (mode: ExigencesSerie["mode"]): ExigencesSerie => ({ mode, typeCharge: "externe" });

test("27. pourcentage : charge + répétitions ; RPE et RIR facultatifs", () => {
  assert.deepEqual(verifierSerieRealisee(EXT("pourcentage"), PLEINE), { ok: true });
  assert.deepEqual(verifierSerieRealisee(EXT("pourcentage"), { ...PLEINE, loadUsed: " " }), { ok: false, motif: "charge-manquante" });
  assert.deepEqual(verifierSerieRealisee(EXT("pourcentage"), { ...PLEINE, repsDone: "" }), { ok: false, motif: "repetitions-manquantes" });
});

test("28. RPE : RPE réalisé obligatoire ; RIR non exigé", () => {
  assert.deepEqual(verifierSerieRealisee(EXT("rpe"), PLEINE), { ok: false, motif: "rpe-realise-manquant" });
  assert.deepEqual(verifierSerieRealisee(EXT("rpe"), { ...PLEINE, rpe: 8 }), { ok: true });
  assert.deepEqual(verifierSerieRealisee(EXT("rpe"), { ...PLEINE, rir: 2 }), { ok: false, motif: "rpe-realise-manquant" });
});

test("29. RIR : RIR réalisé obligatoire ; un RPE seul ne valide JAMAIS une prescription en RIR", () => {
  assert.deepEqual(verifierSerieRealisee(EXT("rir"), { ...PLEINE, rpe: 8 }), { ok: false, motif: "rir-realise-manquant" });
  assert.deepEqual(verifierSerieRealisee(EXT("rir"), { ...PLEINE, rir: 0 }), { ok: true });
  assert.deepEqual(verifierSerieRealisee(EXT("rir"), { ...PLEINE, rir: 10.5 }), { ok: false, motif: "rir-realise-invalide" });
});

test("30. RIR saisi : 0 à 10 par pas de 0,5, « » = non saisi, absent (ancien brouillon) = non saisi", () => {
  assert.deepEqual(lireRirSaisi("2,5"), { ok: true, rir: 2.5 });
  assert.deepEqual(lireRirSaisi("0"), { ok: true, rir: 0 });
  assert.deepEqual(lireRirSaisi(""), { ok: true, rir: null });
  assert.deepEqual(lireRirSaisi(undefined), { ok: true, rir: null });
  for (const brut of ["2,3", "11", "-1", "deux"]) assert.deepEqual(lireRirSaisi(brut), { ok: false }, brut);
});

/* ─── Prescription figée ─── */

test("31. prescription figée dans un retour : résumée telle qu'elle était, ou rien", () => {
  assert.equal(
    resumePrescriptionFigee({ intensiteMode: "pourcentage", intensiteReference: "5rm", intensiteValeurs: [70, 75] }),
    "70-75 % du 5RM",
  );
  assert.equal(
    resumePrescriptionFigee({ intensiteMode: "rir", intensiteValeurs: [2], chargesDirectesKg: [24.5], chargeUnite: "par_haltere" }),
    "RIR cible 2 · charges fixées 24,5 kg / haltère",
  );
  assert.equal(resumePrescriptionFigee({}), null);
});

/* ─── Type de charge : poids du corps, lest, assistance ─── */

test("32. type de charge : combinaisons refusées, poids du corps seul = une prescription", () => {
  assert.deepEqual(motifs({ mode: "pourcentage", reference: "1rm_reel", intensites: "80", typeCharge: "lest" }), ["pourcentage-hors-charge-externe"]);
  assert.deepEqual(motifs({ typeCharge: "poids_du_corps", chargesDirectes: "10", unite: "totale" }), ["charges-poids-du-corps"]);
  assert.deepEqual(motifs({ typeCharge: "assistance", chargesDirectes: "20", unite: "par-haltere" }), ["unite-haltere-hors-charge-externe"]);
  const pdc = lue({ typeCharge: "poids_du_corps" });
  assert.deepEqual(pdc, { intensite: null, chargesDirectesKg: null, unite: null, typeCharge: "poids_du_corps" });
  assert.equal(versRpc(pdc)?.type_charge, "poids_du_corps");
  assert.equal(versRpc(lue({ mode: "rir", intensites: "2" }))?.type_charge, null, "charge externe : NULL en base");
  assert.equal(depuisColonnes({ type_charge: "lest", charges_directes_kg: [10], charge_unite: "totale" })?.typeCharge, "lest");
});

test("33. série réalisée : aucune charge au poids du corps, lest ou assistance exigés pour leur type", () => {
  const sansCharge = { loadUsed: "", repsDone: "8", rpe: null, rir: 2 };
  assert.deepEqual(verifierSerieRealisee({ mode: "rir", typeCharge: "poids_du_corps" }, sansCharge), { ok: true });
  assert.deepEqual(verifierSerieRealisee({ mode: "rir", typeCharge: "lest" }, sansCharge), { ok: false, motif: "lest-manquant" });
  assert.deepEqual(verifierSerieRealisee({ mode: null, typeCharge: "assistance" }, sansCharge), { ok: false, motif: "assistance-manquante" });
  assert.deepEqual(verifierSerieRealisee({ mode: null, typeCharge: "externe" }, sansCharge), { ok: false, motif: "charge-manquante" });
});

test("34. charge enregistrée : vocabulaire déjà lu par parseLoad, distinctions conservées, idempotente", () => {
  assert.equal(chargeEnregistree("poids_du_corps", ""), "Poids du corps");
  assert.equal(parseLoad(chargeEnregistree("poids_du_corps", "")).loadType, "bodyweight");
  assert.equal(chargeEnregistree("lest", "10"), "+10 kg");
  assert.equal(chargeEnregistree("lest", "+12,5 kg"), "+12,5 kg");
  assert.deepEqual(parseLoad("+10 kg"), { loadType: "kg", valueKg: 10, isEstimate: true }, "lest : charge additionnelle, jamais le poids du corps");
  assert.equal(chargeEnregistree("assistance", "20"), "assistance 20 kg");
  assert.equal(parseLoad("assistance 20 kg").loadType, "assisted", "assistance : jamais lue comme une charge");
  assert.equal(chargeEnregistree("assistance", chargeEnregistree("assistance", "20")), "assistance 20 kg");
  assert.equal(chargeEnregistree("lest", "beaucoup"), "beaucoup", "rien n'est deviné");
  assert.equal(chargeEnregistree("externe", " 80 kg "), " 80 kg ", "charge externe : la saisie telle quelle");
});

test("35. état visuel : vide, incomplète, terminée — selon le mode et le type de charge", () => {
  const vide = { loadUsed: "", repsDone: "", rpe: "" };
  assert.equal(etatSerie(EXT("rir"), vide), "vide");
  assert.equal(etatSerie(EXT("rir"), { loadUsed: "80", repsDone: "5", rpe: "8" }), "incomplete", "un RPE ne termine pas une série en RIR");
  assert.equal(etatSerie(EXT("rir"), { loadUsed: "80", repsDone: "5", rpe: "", rir: "2" }), "terminee");
  assert.equal(etatSerie(EXT("rpe"), { loadUsed: "80", repsDone: "5", rpe: "8,3" }), "incomplete", "saisie hors grille : jamais terminée");
  assert.equal(etatSerie(EXT("rpe"), { loadUsed: "80", repsDone: "5", rpe: "8,5" }), "terminee");
  assert.equal(etatSerie(EXT("pourcentage"), { loadUsed: "80", repsDone: "", rpe: "" }), "incomplete");
  assert.equal(etatSerie(EXT(null), { loadUsed: "80", repsDone: "5", rpe: "" }), "terminee");
  assert.equal(etatSerie({ mode: "rir", typeCharge: "poids_du_corps" }, { loadUsed: "", repsDone: "10", rpe: "", rir: "1" }), "terminee");
  assert.equal(etatSerie({ mode: null, typeCharge: "poids_du_corps" }, { loadUsed: "", repsDone: "", rpe: "" }), "vide");
});

test("36. exercice terminé : toutes ses séries, et au moins une", () => {
  const ok = { loadUsed: "80", repsDone: "5", rpe: "" };
  assert.equal(exerciceTermine(EXT(null), [ok, ok]), true);
  assert.equal(exerciceTermine(EXT(null), [ok, { ...ok, repsDone: "" }]), false);
  assert.equal(exerciceTermine(EXT(null), []), false);
});

test("37. exigences d'un exercice sans prescription : charge externe, sauf « poids du corps » conseillé", () => {
  assert.deepEqual(exigencesDeLExercice({ sets: 3, recommendedLoad: "" }), { mode: null, typeCharge: "externe" });
  assert.deepEqual(exigencesDeLExercice({ sets: 3, recommendedLoad: "Poids du corps" }), { mode: null, typeCharge: "poids_du_corps" });
  assert.deepEqual(
    exigencesDeLExercice({ sets: 3, prescriptionForce: texte({ mode: "rir", intensites: "2", typeCharge: "lest" }) }),
    { mode: "rir", typeCharge: "lest" },
  );
});

test("38. libellés : lest et assistance affichés pour ce qu'ils sont", () => {
  assert.equal(formater(10, "totale", "lest"), "Lest +10 kg");
  assert.equal(formater(20, "totale", "assistance"), "Assistance 20 kg");
  const p = lue({ mode: "rir", intensites: "2", chargesDirectes: "10", unite: "totale", typeCharge: "lest" });
  assert.equal(libelleOrigineCharge(charge(p)), "Lest fixé par le coach");
  assert.equal(resumePrescriptionFigee({ intensiteMode: "rir", intensiteValeurs: [2], typeCharge: "poids_du_corps" }), "Poids du corps · RIR cible 2");
});

/* ─── Passage automatique à la carte suivante ─── */

const CARTES = [
  { kind: "exercice", exercise: { id: "ex-a" } },
  { kind: "exercice", exercise: { id: "ex-b" } },
  { kind: "cardio" },
] as unknown as CarteSeance[];

test("39. passage automatique : seulement quand l'exercice ACTIF vient d'être terminé", () => {
  const vide = new Set<string>();
  assert.equal(carteSuivanteApresTerminaison({ cartes: CARTES, actif: 0, avant: vide, apres: new Set(["ex-a"]) }), 1);
  assert.equal(carteSuivanteApresTerminaison({ cartes: CARTES, actif: 0, avant: new Set(["ex-a"]), apres: new Set(["ex-a"]) }), null, "déjà terminé (brouillon restauré) : rien");
  assert.equal(carteSuivanteApresTerminaison({ cartes: CARTES, actif: 1, avant: vide, apres: new Set(["ex-a"]) }), null, "un autre exercice : rien");
  assert.equal(carteSuivanteApresTerminaison({ cartes: CARTES, actif: 1, avant: vide, apres: new Set(["ex-b"]) }), 2, "la carte suivante, même cardio");
  assert.equal(carteSuivanteApresTerminaison({ cartes: CARTES.slice(0, 2), actif: 1, avant: vide, apres: new Set(["ex-b"]) }), null, "dernière carte");
  assert.equal(carteSuivanteApresTerminaison({ cartes: CARTES, actif: 2, avant: vide, apres: new Set(["ex-a", "ex-b"]) }), null);
});

/* ─── Aperçu coach ─── */

const ELEVES = [
  { id: "e1", nom: "Alice", records: [rec({ type: "1rm", chargeKg: 120 })] },
  { id: "e2", nom: "Bruno", records: [rec({ type: "1rm", chargeKg: 145 })] },
  { id: "e3", nom: "Chloé", records: [rec({ type: "5rm", chargeKg: 100 })] },
  { id: "e4", nom: "David", records: null },
];

test("40. aperçu : charge de chaque élève, référence, record source, intensité, unité", () => {
  const apercu = apercuCharges(
    { sets: 2, libraryExerciseId: "ex-squat", prescriptionForce: texte({ mode: "pourcentage", reference: "1rm_reel", intensites: "70-80" }) },
    ELEVES,
  );
  assert.ok(apercu);
  const [alice, bruno, chloe, david] = apercu?.lignes ?? [];
  assert.deepEqual(alice.series.map((s) => s.charge), ["84 kg", "96 kg"]);
  assert.equal(alice.reference, "1RM réel");
  assert.equal(alice.recordSource, "1RM 120 kg du 01/10/2026 (réel)");
  assert.equal(alice.unite, "charge totale");
  assert.deepEqual(alice.series.map((s) => s.intensite), ["70 % du 1RM réel", "80 % du 1RM réel"]);
  assert.deepEqual(bruno.series.map((s) => s.chargeKg), [101.5, 116]);
  assert.equal(chloe.absence, "Charge non calculable : aucun 1RM réel enregistré pour cet exercice.");
  assert.deepEqual(chloe.series.map((s) => s.charge), [null, null], "aucune charge inventée");
  assert.match(david.absence ?? "", /pas disponibles/);
});

test("41. aperçu : l'écart entre élèves est énoncé et expliqué par les records", () => {
  const apercu = apercuCharges(
    { sets: 1, libraryExerciseId: "ex-squat", prescriptionForce: texte({ mode: "pourcentage", reference: "1rm_reel", intensites: "80" }) },
    ELEVES,
  );
  assert.deepEqual(apercu?.ecarts, ["Série 1 : de 96 kg (Alice) à 116 kg (Bruno), soit 20 kg d'écart — même intensité, records différents."]);
});

test("42. aperçu : 1RM estimé montre le 5RM source ; rien hors pourcentage", () => {
  const apercu = apercuCharges(
    { sets: 1, libraryExerciseId: "ex-squat", prescriptionForce: texte({ mode: "pourcentage", reference: "1rm_estime", intensites: "80" }) },
    [ELEVES[2]],
  );
  assert.equal(apercu?.lignes[0].recordSource, "5RM 100 kg du 01/10/2026 (réel) → 1RM estimé 116,67 kg");
  assert.equal(apercu?.lignes[0].series[0].charge, "93,25 kg");
  assert.equal(apercuCharges({ sets: 1, prescriptionForce: texte({ mode: "rir", intensites: "2" }) }, ELEVES), null);
});

console.log(`\n${réussis} réussis, ${échecs} échecs`);
process.exit(échecs === 0 ? 0 : 1);
