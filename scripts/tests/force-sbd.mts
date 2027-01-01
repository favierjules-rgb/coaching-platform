/**
 * Harnais — lot R3 : `lib/force/sbd.ts` (total SBD) et `lib/force/vue-records.ts`
 * (vue des records du profil). Modules purs : aucune base, aucun réseau,
 * aucune donnée d'élève réelle.
 *
 * Lancement : npx tsx scripts/tests/force-sbd.mts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { calculerChargePrescrite } from "../../lib/force/intensite";
import { arrondirAuCentieme, resoudreReference, type EntreeRecord } from "../../lib/force/records";
import {
  LIBELLES_MOUVEMENT_SBD,
  MOUVEMENTS_SBD,
  lireDesignations,
  meilleureEntreeValide,
  totalSbd,
  totauxSbd,
  type Designations,
  type ExerciceSbd,
} from "../../lib/force/sbd";
import {
  NOM_EXERCICE_INDISPONIBLE,
  chargeAffichee,
  libelleUnite,
  vueRecordsEleve,
} from "../../lib/force/vue-records";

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

const SQUAT: ExerciceSbd = { id: "ex-squat", nom: "Squat (POWER)", mouvementSbd: "squat", global: true };
const BENCH: ExerciceSbd = { id: "ex-bench", nom: "Bench force athlétique", mouvementSbd: "bench", global: true };
const DEAD: ExerciceSbd = { id: "ex-dead", nom: "Deadlift", mouvementSbd: "deadlift", global: true };
const FRONT: ExerciceSbd = { id: "ex-front", nom: "Front squat", mouvementSbd: null, global: true };
const DESIGNATIONS: Designations = { squat: SQUAT, bench: BENCH, deadlift: DEAD };

let n = 0;
function rec(p: Partial<EntreeRecord> & Pick<EntreeRecord, "exerciseLibraryId" | "type" | "chargeKg">): EntreeRecord {
  n += 1;
  return {
    id: `r${String(n).padStart(3, "0")}`,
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

/* ─── Désignations ─── */

test("1. Désignation explicite : seuls les exercices désignés comptent, une variante non désignée est ignorée", () => {
  const lue = lireDesignations([SQUAT, BENCH, DEAD, FRONT]);
  assert.ok(lue.ok);
  assert.equal(lue.designations.squat?.id, "ex-squat");
  const sansSquat = lireDesignations([FRONT, BENCH, DEAD]);
  assert.ok(sansSquat.ok);
  assert.equal(sansSquat.designations.squat, null, "« Front squat » n'est jamais rapproché par son nom");
});

test("2. Association ambiguë (deux exercices pour un mouvement) : refus nommé, aucun choix arbitraire", () => {
  const autre: ExerciceSbd = { id: "ex-squat-2", nom: "Squat barre", mouvementSbd: "squat", global: true };
  assert.deepEqual(lireDesignations([SQUAT, autre]), { ok: false, motif: "designation-ambigue", mouvement: "squat" });
});

test("3. Exercice privé désigné : refus nommé", () => {
  const prive: ExerciceSbd = { id: "ex-p", nom: "Squat du coach", mouvementSbd: "bench", global: false };
  assert.deepEqual(lireDesignations([prive]), { ok: false, motif: "designation-non-globale", mouvement: "bench" });
});

test("4. Vocabulaire nommé : Squat, Bench Press, Deadlift — rien d'autre", () => {
  assert.deepEqual([...MOUVEMENTS_SBD], ["squat", "bench", "deadlift"]);
  assert.deepEqual(LIBELLES_MOUVEMENT_SBD, { squat: "Squat", bench: "Bench Press", deadlift: "Deadlift" });
});

test("5. ALIGNEMENT — le vocabulaire SBD est exactement celui de la contrainte et de la fonction SQL (R3)", () => {
  const sql = readFileSync(new URL("../../supabase/migrations/20261231130000_force_mouvements_sbd.sql", import.meta.url), "utf8");
  const liste = MOUVEMENTS_SBD.map((m) => `'${m}'`).join(", ");
  assert.ok(sql.includes(`check (mouvement_sbd is null or mouvement_sbd in (${liste}))`));
  assert.ok(sql.includes(`if p_mouvement is null or p_mouvement not in (${liste}) then`));
});

test("6. La migration ne pose AUCUNE désignation : toute écriture de mouvement_sbd vit dans la fonction", () => {
  const sql = readFileSync(new URL("../../supabase/migrations/20261231130000_force_mouvements_sbd.sql", import.meta.url), "utf8");
  const horsFonction = sql.replace(/\$\$[\s\S]*?\$\$/g, "");
  assert.ok(!/update\s+public\.exercise_library/i.test(horsFonction), "aucun UPDATE de la bibliothèque hors fonction");
  assert.ok(!/create trigger/i.test(horsFonction), "aucun déclencheur qui désignerait automatiquement");
});

/* ─── Total réel ─── */

test("7. Total RÉEL complet : somme des trois 1RM réels", () => {
  const entrees = [
    rec({ exerciseLibraryId: "ex-squat", type: "1rm", chargeKg: 180 }),
    rec({ exerciseLibraryId: "ex-bench", type: "1rm", chargeKg: 120 }),
    rec({ exerciseLibraryId: "ex-dead", type: "1rm", chargeKg: 220 }),
  ];
  const t = totalSbd(entrees, DESIGNATIONS, "reel");
  assert.equal(t.complet, true);
  assert.equal(t.totalKg, 520);
  assert.deepEqual(t.mouvementsManquants, []);
  assert.deepEqual(MOUVEMENTS_SBD.map((m) => (t.composantes[m].etat === "present" ? t.composantes[m].provenance : null)), ["1rm-reel", "1rm-reel", "1rm-reel"]);
});

test("8. Total RÉEL incomplet : totalKg = null (jamais 0 ajouté), somme partielle nommée, manquants listés", () => {
  const entrees = [rec({ exerciseLibraryId: "ex-squat", type: "1rm", chargeKg: 180 }), rec({ exerciseLibraryId: "ex-bench", type: "1rm", chargeKg: 120 })];
  const t = totalSbd(entrees, DESIGNATIONS, "reel");
  assert.equal(t.complet, false);
  assert.equal(t.totalKg, null);
  assert.equal(t.sommePartielleKg, 300);
  assert.deepEqual(t.mouvementsManquants, ["deadlift"]);
  assert.deepEqual(t.composantes.deadlift, { mouvement: "deadlift", etat: "manquant", motif: "record-manquant", exercice: DEAD });
});

test("9. Mouvement non désigné : composante manquante « mouvement-non-designe », total incomplet", () => {
  const entrees = [rec({ exerciseLibraryId: "ex-front", type: "1rm", chargeKg: 150 })];
  const t = totalSbd(entrees, { squat: null, bench: BENCH, deadlift: DEAD }, "reel");
  assert.deepEqual(t.composantes.squat, { mouvement: "squat", etat: "manquant", motif: "mouvement-non-designe", exercice: null });
  assert.equal(t.totalKg, null);
});

test("10. Variante NON désignée (Front squat 200 kg) : n'entre jamais dans le total du squat", () => {
  const entrees = [rec({ exerciseLibraryId: "ex-front", type: "1rm", chargeKg: 200 }), rec({ exerciseLibraryId: "ex-squat", type: "1rm", chargeKg: 170 })];
  const t = totalSbd(entrees, DESIGNATIONS, "reel");
  assert.ok(t.composantes.squat.etat === "present");
  assert.equal(t.composantes.squat.chargeKg, 170);
});

test("11. « Le plus lourd » : la composante prend la charge valide maximale, pas la plus récente", () => {
  const entrees = [
    rec({ exerciseLibraryId: "ex-squat", type: "1rm", chargeKg: 180, realiseLe: "2026-06-01" }),
    rec({ exerciseLibraryId: "ex-squat", type: "1rm", chargeKg: 160, realiseLe: "2026-11-01" }),
  ];
  const t = totalSbd(entrees, DESIGNATIONS, "reel");
  assert.ok(t.composantes.squat.etat === "present");
  assert.equal(t.composantes.squat.chargeKg, 180);
});

test("12. Entrées remplacées ou annulées : jamais retenues, même plus lourdes", () => {
  const faux = rec({ exerciseLibraryId: "ex-squat", type: "1rm", chargeKg: 250 });
  const corrige = rec({ exerciseLibraryId: "ex-squat", type: "1rm", chargeKg: 175, remplaceId: faux.id });
  const errone = rec({ exerciseLibraryId: "ex-squat", type: "1rm", chargeKg: 240 });
  const annul = rec({ exerciseLibraryId: "ex-squat", type: "1rm", chargeKg: 240, remplaceId: errone.id, annule: true });
  const lue = meilleureEntreeValide([faux, corrige, errone, annul], { exerciseLibraryId: "ex-squat", type: "1rm", statut: "reel" });
  assert.ok(lue.ok);
  assert.equal(lue.entree.chargeKg, 175);
});

test("13. Égalité de charge : la plus récente est retenue (résultat déterministe, indépendant de l'ordre)", () => {
  const a = rec({ exerciseLibraryId: "ex-squat", type: "1rm", chargeKg: 180, realiseLe: "2026-01-01" });
  const b = rec({ exerciseLibraryId: "ex-squat", type: "1rm", chargeKg: 180, realiseLe: "2026-09-01" });
  for (const ordre of [[a, b], [b, a]]) {
    const lue = meilleureEntreeValide(ordre, { exerciseLibraryId: "ex-squat", type: "1rm" });
    assert.ok(lue.ok);
    assert.equal(lue.entree.id, b.id);
  }
});

/* ─── Total estimé, sans mélange ─── */

test("14. Total ESTIMÉ complet — CHOIX A : Epley depuis le 5RM en vigueur, le 1RM saisi « estimé » est IGNORÉ", () => {
  const entrees = [
    rec({ exerciseLibraryId: "ex-squat", type: "1rm", chargeKg: 190, statut: "estime" }),
    rec({ exerciseLibraryId: "ex-squat", type: "5rm", chargeKg: 150 }),
    rec({ exerciseLibraryId: "ex-bench", type: "5rm", chargeKg: 100 }),
    rec({ exerciseLibraryId: "ex-dead", type: "5rm", chargeKg: 180, statut: "estime" }),
  ];
  const t = totalSbd(entrees, DESIGNATIONS, "estime");
  assert.equal(t.complet, true);
  assert.ok(t.composantes.squat.etat === "present" && t.composantes.bench.etat === "present" && t.composantes.deadlift.etat === "present");
  for (const m of MOUVEMENTS_SBD) {
    const c = t.composantes[m];
    assert.ok(c.etat === "present" && c.provenance === "epley-depuis-5rm", m);
  }
  assert.equal(arrondirAuCentieme(t.composantes.squat.chargeKg), 175, "150 × 7/6 = 175, et non le 190 saisi");
  assert.equal(arrondirAuCentieme(t.totalKg ?? 0), arrondirAuCentieme((150 + 100 + 180) * (7 / 6)));
});

test("15. Total ESTIMÉ incomplet : aucune estimation pour le deadlift → null, manquant listé", () => {
  const entrees = [rec({ exerciseLibraryId: "ex-squat", type: "5rm", chargeKg: 150 }), rec({ exerciseLibraryId: "ex-bench", type: "5rm", chargeKg: 100 })];
  const t = totalSbd(entrees, DESIGNATIONS, "estime");
  assert.equal(t.totalKg, null);
  assert.deepEqual(t.mouvementsManquants, ["deadlift"]);
});

test("16. AUCUN MÉLANGE : un 1RM réel ne complète jamais le total estimé, une estimation jamais le total réel", () => {
  const entrees = [
    rec({ exerciseLibraryId: "ex-squat", type: "1rm", chargeKg: 180, statut: "reel" }),
    rec({ exerciseLibraryId: "ex-bench", type: "1rm", chargeKg: 125, statut: "estime" }),
    rec({ exerciseLibraryId: "ex-dead", type: "5rm", chargeKg: 200 }),
  ];
  const { reel, estime } = totauxSbd(entrees, DESIGNATIONS);
  assert.ok(reel.composantes.squat.etat === "present");
  assert.equal(reel.composantes.bench.etat, "manquant", "l'estimation du bench n'entre pas dans le réel");
  assert.equal(reel.composantes.deadlift.etat, "manquant", "un 5RM n'est pas un 1RM réel");
  assert.equal(reel.totalKg, null);
  assert.equal(estime.composantes.squat.etat, "manquant", "le 1RM réel du squat n'entre pas dans l'estimé");
  assert.equal(estime.composantes.bench.etat, "manquant", "CHOIX A : le 1RM saisi « estimé » du bench n'entre pas non plus");
  assert.ok(estime.composantes.deadlift.etat === "present" && estime.composantes.deadlift.provenance === "epley-depuis-5rm");
  assert.equal(estime.totalKg, null);
});

test("17. Le total estimé ne transforme aucune estimation en record réel (statut de l'origine conservé)", () => {
  const cinq = rec({ exerciseLibraryId: "ex-squat", type: "5rm", chargeKg: 150, statut: "reel" });
  const t = totalSbd([cinq], DESIGNATIONS, "estime");
  assert.ok(t.composantes.squat.etat === "present");
  assert.equal(t.composantes.squat.provenance, "epley-depuis-5rm");
  assert.equal(t.composantes.squat.origine.type, "5rm");
  assert.equal(totalSbd([cinq], DESIGNATIONS, "reel").composantes.squat.etat, "manquant");
});

/* ─── Unités ─── */

test("18. Records par haltère : jamais intégrés au total, jamais doublés ; motif « unite-par-haltere »", () => {
  const entrees = [rec({ exerciseLibraryId: "ex-bench", type: "1rm", chargeKg: 50, unite: "par-haltere" })];
  const t = totalSbd(entrees, DESIGNATIONS, "reel");
  assert.deepEqual(t.composantes.bench, { mouvement: "bench", etat: "manquant", motif: "unite-par-haltere", exercice: BENCH });
  assert.equal(t.sommePartielleKg, 0, "ni 50 ni 100 kg");
});

test("19. Records mixtes : seule la charge totale compte, même plus légère que la valeur par haltère", () => {
  const entrees = [
    rec({ exerciseLibraryId: "ex-bench", type: "1rm", chargeKg: 70, unite: "par-haltere" }),
    rec({ exerciseLibraryId: "ex-bench", type: "1rm", chargeKg: 120, unite: "totale" }),
  ];
  const t = totalSbd(entrees, DESIGNATIONS, "reel");
  assert.ok(t.composantes.bench.etat === "present");
  assert.equal(t.composantes.bench.chargeKg, 120);
  assert.equal(t.composantes.bench.origine.unite, "totale");
});

test("20. Changement de désignation : l'historique n'est pas touché, seul le total relit la nouvelle désignation", () => {
  const entrees = [rec({ exerciseLibraryId: "ex-squat", type: "1rm", chargeKg: 180 }), rec({ exerciseLibraryId: "ex-front", type: "1rm", chargeKg: 150 })];
  const avant = totalSbd(entrees, DESIGNATIONS, "reel");
  const front: ExerciceSbd = { ...FRONT, mouvementSbd: "squat" };
  const apres = totalSbd(entrees, { squat: front, bench: BENCH, deadlift: DEAD }, "reel");
  assert.ok(avant.composantes.squat.etat === "present" && apres.composantes.squat.etat === "present");
  assert.equal(avant.composantes.squat.chargeKg, 180);
  assert.equal(apres.composantes.squat.chargeKg, 150);
  assert.equal(entrees.length, 2, "les entrées ne sont ni filtrées ni modifiées");
  assert.equal(vueRecordsEleve(entrees, new Map()).unRmReels.length, 2, "les deux exercices restent visibles au profil");
});

/* ─── Vue du profil ─── */

const NOMS = new Map([
  ["ex-squat", "Squat (POWER)"],
  ["ex-bench", "Bench force athlétique"],
  ["ex-curl", "Curl haltères"],
]);

test("21. Trois catégories : 1RM réels, 1RM estimés, 5RM — chaque entrée dans la sienne", () => {
  const entrees = [
    rec({ exerciseLibraryId: "ex-squat", type: "1rm", chargeKg: 180, statut: "reel" }),
    rec({ exerciseLibraryId: "ex-squat", type: "1rm", chargeKg: 190, statut: "estime" }),
    rec({ exerciseLibraryId: "ex-bench", type: "5rm", chargeKg: 100 }),
  ];
  const vue = vueRecordsEleve(entrees, NOMS);
  assert.deepEqual(vue.unRmReels.map((l) => [l.nomExercice, l.reference.chargeKg]), [["Squat (POWER)", 180]]);
  assert.deepEqual(vue.unRmEstimes.map((l) => [l.nomExercice, l.reference.chargeKg]), [["Squat (POWER)", 190]]);
  assert.deepEqual(vue.cinqRm.map((l) => [l.nomExercice, l.reference.chargeKg, l.epleyDepuisCinqRm]), [["Bench force athlétique", 100, 116.67]]);
  assert.equal(vue.unRmReels[0].reference.statut, "reel");
  assert.equal(vue.unRmEstimes[0].reference.statut, "estime");
});

test("22. Référence (la plus récente) et meilleure (la plus lourde) : les deux sont rendues quand elles diffèrent", () => {
  const lourd = rec({ exerciseLibraryId: "ex-squat", type: "1rm", chargeKg: 180, realiseLe: "2026-06-01" });
  const recent = rec({ exerciseLibraryId: "ex-squat", type: "1rm", chargeKg: 160, realiseLe: "2026-11-01" });
  const [ligne] = vueRecordsEleve([lourd, recent], NOMS).unRmReels;
  assert.equal(ligne.reference.id, recent.id);
  assert.equal(ligne.meilleureSiDifferente?.id, lourd.id);
  const [seule] = vueRecordsEleve([lourd], NOMS).unRmReels;
  assert.equal(seule.meilleureSiDifferente, null, "pas de doublon quand elles coïncident");
});

test("23. Historique : corrections et annulations conservées et lisibles, plus récente d'abord", () => {
  const a = rec({ exerciseLibraryId: "ex-squat", type: "1rm", chargeKg: 180, source: "coach", realiseLe: "2026-10-01" });
  const corr = rec({ exerciseLibraryId: "ex-squat", type: "1rm", chargeKg: 182.5, source: "eleve", remplaceId: a.id, realiseLe: "2026-10-01" });
  const b = rec({ exerciseLibraryId: "ex-squat", type: "1rm", chargeKg: 190, realiseLe: "2026-11-01" });
  const annul = rec({ exerciseLibraryId: "ex-squat", type: "1rm", chargeKg: 190, realiseLe: "2026-11-01", remplaceId: b.id, annule: true, source: "eleve" });
  const [ligne] = vueRecordsEleve([a, corr, b, annul], NOMS).unRmReels;
  assert.equal(ligne.reference.id, corr.id, "la correction de l'élève fait foi ; l'annulation retire le 190");
  assert.equal(ligne.historique.length, 4);
  assert.ok(ligne.historique.some((e) => e.id === a.id && e.source === "coach"), "l'entrée du coach reste dans l'historique");
  assert.ok(ligne.historique.some((e) => e.annule), "l'annulation est visible");
});

test("24. Unités affichées sans conversion : « kg » et « kg / haltère »", () => {
  assert.equal(libelleUnite("totale"), "kg");
  assert.equal(libelleUnite("par-haltere"), "kg / haltère");
  assert.equal(chargeAffichee(24.25, "par-haltere"), "24,25 kg / haltère");
  assert.equal(chargeAffichee(142.5, "totale"), "142,5 kg");
  const [curl] = vueRecordsEleve([rec({ exerciseLibraryId: "ex-curl", type: "5rm", chargeKg: 18, unite: "par-haltere" })], NOMS).cinqRm;
  assert.equal(curl.reference.chargeKg, 18, "jamais doublé");
  assert.equal(curl.reference.unite, "par-haltere");
});

test("25. Exercice illisible (archivé, hors portée) : libellé explicite, la ligne reste affichée", () => {
  const [ligne] = vueRecordsEleve([rec({ exerciseLibraryId: "ex-inconnu", type: "1rm", chargeKg: 100 })], NOMS).unRmReels;
  assert.equal(ligne.nomExercice, NOM_EXERCICE_INDISPONIBLE);
});

test("26. Catégorie vide : tableau vide, aucune ligne inventée", () => {
  const vue = vueRecordsEleve([], NOMS);
  assert.deepEqual(vue, { unRmReels: [], unRmEstimes: [], cinqRm: [] });
});

/* ─── Choix A dans les prescriptions (R1 inchangé) ─── */

test("27. CHOIX A — prescription à 80 % du 1RM estimé : Epley depuis le 5RM (93,25 kg), jamais le 1RM saisi « estimé » (112 kg)", () => {
  const entrees = [
    rec({ exerciseLibraryId: "ex-squat", type: "1rm", chargeKg: 140, statut: "estime", realiseLe: "2026-12-01" }),
    rec({ exerciseLibraryId: "ex-squat", type: "5rm", chargeKg: 100, realiseLe: "2026-10-01" }),
  ];
  const ref = resoudreReference(entrees, "ex-squat", "1rm_estime");
  assert.ok(ref.ok);
  assert.equal(ref.reference.origine.type, "5rm");
  const charge = calculerChargePrescrite({
    prescription: { mode: "pourcentage", valeurs: [80], reference: "1rm_estime" },
    numeroSerie: 1,
    exerciseLibraryId: "ex-squat",
    records: entrees,
  });
  assert.ok(charge.ok);
  assert.equal(charge.charge.chargeKg, 93.25);
});

test("28. CHOIX A — sans 5RM, le 1RM saisi « estimé » ne sert NI de référence NI de composante SBD", () => {
  const entrees = [rec({ exerciseLibraryId: "ex-squat", type: "1rm", chargeKg: 140, statut: "estime" })];
  assert.deepEqual(resoudreReference(entrees, "ex-squat", "1rm_estime"), { ok: false, motif: "record-manquant" });
  assert.deepEqual(totalSbd(entrees, DESIGNATIONS, "estime").composantes.squat, {
    mouvement: "squat",
    etat: "manquant",
    motif: "record-manquant",
    exercice: SQUAT,
  });
  assert.equal(vueRecordsEleve(entrees, NOMS).unRmEstimes.length, 1, "il reste visible au profil");
});

test("29. Total estimé : le 5RM EN VIGUEUR (le plus récent, règle R1) fait foi, pas le plus lourd", () => {
  const entrees = [
    rec({ exerciseLibraryId: "ex-squat", type: "5rm", chargeKg: 160, realiseLe: "2026-05-01" }),
    rec({ exerciseLibraryId: "ex-squat", type: "5rm", chargeKg: 150, realiseLe: "2026-11-01" }),
  ];
  const c = totalSbd(entrees, DESIGNATIONS, "estime").composantes.squat;
  assert.ok(c.etat === "present");
  assert.equal(arrondirAuCentieme(c.chargeKg), 175, "150 (récent) × 7/6, et non 160 × 7/6");
});

test("30. Total estimé : un 5RM en vigueur PAR HALTÈRE n'est jamais converti en charge totale", () => {
  const entrees = [rec({ exerciseLibraryId: "ex-bench", type: "5rm", chargeKg: 40, unite: "par-haltere" })];
  assert.deepEqual(totalSbd(entrees, DESIGNATIONS, "estime").composantes.bench, {
    mouvement: "bench",
    etat: "manquant",
    motif: "unite-par-haltere",
    exercice: BENCH,
  });
});

/* ─── Exercices archivés ─── */

test("31. Exercice de référence ARCHIVÉ : composante « exercice-archive » dans les deux totaux, jamais remplacée par une variante", () => {
  const squatArchive: ExerciceSbd = { ...SQUAT, actif: false };
  const entrees = [
    rec({ exerciseLibraryId: "ex-squat", type: "1rm", chargeKg: 180 }),
    rec({ exerciseLibraryId: "ex-squat", type: "5rm", chargeKg: 150 }),
    rec({ exerciseLibraryId: "ex-front", type: "1rm", chargeKg: 200 }),
  ];
  const d = lireDesignations([squatArchive, BENCH, DEAD, FRONT]);
  assert.ok(d.ok);
  assert.equal(d.designations.squat?.id, "ex-squat", "la désignation n'est ni retirée ni déplacée");
  for (const nature of ["reel", "estime"] as const) {
    assert.deepEqual(totalSbd(entrees, d.designations, nature).composantes.squat, {
      mouvement: "squat",
      etat: "manquant",
      motif: "exercice-archive",
      exercice: squatArchive,
    }, nature);
  }
});

test("32. Exercice ARCHIVÉ : ses records restent dans la vue et l'historique, marqués archivés", () => {
  const entrees = [
    rec({ exerciseLibraryId: "ex-squat", type: "1rm", chargeKg: 180 }),
    rec({ exerciseLibraryId: "ex-squat", type: "1rm", chargeKg: 182.5, realiseLe: "2026-12-01" }),
  ];
  const [ligne] = vueRecordsEleve(entrees, NOMS, new Set(["ex-squat"])).unRmReels;
  assert.equal(ligne.exerciceArchive, true);
  assert.equal(ligne.historique.length, 2, "rien n'est supprimé par l'archivage");
  const [nonArchive] = vueRecordsEleve(entrees, NOMS).unRmReels;
  assert.equal(nonArchive.exerciceArchive, false);
});

console.log(`\n${réussis} réussis, ${échecs} échecs`);
process.exit(échecs === 0 ? 0 : 1);
