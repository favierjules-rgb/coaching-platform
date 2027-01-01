/**
 * LOT R8 — VALIDATION AUTOMATIQUE DES SÉRIES, COULEURS ET NAVIGATION.
 *
 *   npx tsx scripts/tests/seance-validation-series.mts
 *
 * Décisions du propriétaire (01/01/2027) : R8 CONSERVE les règles R6 validées.
 *   · charge lue strictement (pas `parseLoad`, qui lit « 0 » comme 0 kg) ;
 *   · répétitions entières de 1 à 999 (pas `repsLues`, qui accepte « 0 ») ;
 *   · RPE exigé en mode RPE seulement, RIR en mode RIR seulement ;
 *   · une série dorée PAR UNITÉ, sans doublement du par haltère (pas
 *     `getEffectiveLoadKg`) ; égalité → la PREMIÈRE série dorée ;
 *   · passage automatique sur la transition incomplet → complet, une fois,
 *     vers la carte suivante (cardio compris), jamais à la réouverture d'un
 *     brouillon ; le rail attend la sortie de la CARTE (vérifié dans Chromium,
 *     `seance-compacte-render`, R8-C1 à R8-C3).
 * Ces tests ÉCRIVENT ces décisions ; ils ne changent aucune règle R1 à R7.
 */
import assert from "node:assert/strict";

import {
  etatsVisuelsSeries,
  exerciceTermineVisuel,
  motifSerieIncomplete,
} from "../../lib/force/etats-visuels-series";
import type { ExigencesSerie } from "../../lib/force/prescription";
import { aplatirEnCartes, carteSuivanteApresTerminaison } from "../../lib/student-session-carousel";
import type { StudentSessionBlockView } from "../../lib/student-session-blocks";
import { getEffectiveLoadKg, parseLoad } from "../../lib/training-metrics";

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
    console.error(erreur);
  }
}

const s = (loadUsed: string, repsDone: string, rpe = "", rir?: string) => ({ loadUsed, repsDone, rpe, ...(rir !== undefined ? { rir } : {}) });
const EXTERNE: ExigencesSerie = { mode: null, typeCharge: "externe" };
const POURCENTAGE: ExigencesSerie = { mode: "pourcentage", typeCharge: "externe" };
const RPE: ExigencesSerie = { mode: "rpe", typeCharge: "externe" };
const RIR: ExigencesSerie = { mode: "rir", typeCharge: "externe" };

/* ═══ I. Validation d'une série ═══ */

test("V1. série vide, série entamée incomplète, série complète", () => {
  assert.deepEqual(etatsVisuelsSeries(EXTERNE, [s("", ""), s("80", ""), s("80", "8")]), ["vide", "incomplete", "terminee-doree"]);
  assert.equal(motifSerieIncomplete(EXTERNE, s("80", "")), "repetitions-manquantes");
  assert.equal(motifSerieIncomplete(EXTERNE, s("80", "8")), null);
});

test("V2. mode pourcentage : charge et répétitions suffisent ; un RPE saisi doit rester lisible", () => {
  assert.equal(motifSerieIncomplete(POURCENTAGE, s("96", "5")), null);
  assert.equal(motifSerieIncomplete(POURCENTAGE, s("96", "5", "8")), null, "un RPE facultatif est accepté");
  assert.equal(motifSerieIncomplete(POURCENTAGE, s("96", "5", "11")), "rpe-realise-invalide");
});

test("V3. mode RPE : RPE réalisé exigé (non nul, 1 à 10 par demi-points) ; le RIR n'est PAS exigé", () => {
  assert.equal(motifSerieIncomplete(RPE, s("80", "8")), "rpe-realise-manquant");
  assert.equal(motifSerieIncomplete(RPE, s("80", "8", "0")), "rpe-realise-invalide", "RPE nul refusé");
  assert.equal(motifSerieIncomplete(RPE, s("80", "8", "7,3")), "rpe-realise-invalide");
  assert.equal(motifSerieIncomplete(RPE, s("80", "8", "8,5")), null, "sans RIR : complète");
  assert.equal(motifSerieIncomplete(RPE, s("80", "8", "", "2")), "rpe-realise-manquant", "un RIR ne remplace pas le RPE");
});

test("V4. mode RIR : RIR réalisé exigé (0 admis) ; le RPE n'est PAS exigé et ne suffit pas", () => {
  assert.equal(motifSerieIncomplete(RIR, s("80", "8")), "rir-realise-manquant");
  assert.equal(motifSerieIncomplete(RIR, s("80", "8", "8")), "rir-realise-manquant", "un RPE ne remplace pas le RIR");
  assert.equal(motifSerieIncomplete(RIR, s("80", "8", "", "0")), null, "RIR 0 : complète, sans RPE");
  assert.equal(motifSerieIncomplete(RIR, s("80", "8", "", "10,5")), "rir-realise-invalide");
});

test("V5. charge STRICTE (décision R6 conservée) : « 0 », « machine 40 », « abc », fourchette refusés — là où parseLoad lirait 0 kg", () => {
  for (const charge of ["0", "machine 40", "abc", "60-70 kg", "-5"]) {
    assert.notEqual(motifSerieIncomplete(EXTERNE, s(charge, "8")), null, charge);
  }
  assert.equal(parseLoad("0").valueKg, 0, "parseLoad accepterait « 0 » : c'est pourquoi il n'est pas la règle");
  for (const charge of ["82,5", "82.5", "80 kg", "24 kg / haltère"]) assert.equal(motifSerieIncomplete(EXTERNE, s(charge, "8")), null, charge);
});

test("V6. répétitions entières de 1 à 999 : « 0 », « 8-10 », « 8,5 » refusés", () => {
  for (const reps of ["0", "8-10", "8,5", "x", "1000"]) assert.equal(motifSerieIncomplete(EXTERNE, s("80", reps)), "repetitions-illisibles", reps);
  assert.equal(motifSerieIncomplete(EXTERNE, s("80", "1")), null);
});

/* ═══ II. Couleurs ═══ */

test("V7. or : la charge la plus lourde, UNE série ; égalité → la PREMIÈRE ; une série incomplète plus lourde ne prend pas l'or", () => {
  assert.deepEqual(etatsVisuelsSeries(EXTERNE, [s("80", "8"), s("90", "6"), s("90", "5")]), ["terminee", "terminee-doree", "terminee"]);
  assert.deepEqual(etatsVisuelsSeries(EXTERNE, [s("100", "5"), s("100", "5")]), ["terminee-doree", "terminee"]);
  assert.deepEqual(etatsVisuelsSeries(EXTERNE, [s("80", "8"), s("120", "")]), ["terminee-doree", "incomplete"]);
});

test("V8. unités : une série dorée PAR UNITÉ, par haltère jamais doublé (là où getEffectiveLoadKg doublerait)", () => {
  assert.deepEqual(etatsVisuelsSeries(EXTERNE, [s("24 kg / haltère", "8"), s("40", "8")]), ["terminee-doree", "terminee-doree"]);
  assert.equal(getEffectiveLoadKg(parseLoad("24 kg / haltère")), 48, "getEffectiveLoadKg doublerait : c'est pourquoi il n'est pas la règle");
});

test("V9. poids du corps : aucune or ; assistance : la PLUS FAIBLE est dorée", () => {
  assert.deepEqual(etatsVisuelsSeries({ mode: null, typeCharge: "poids_du_corps" }, [s("", "12"), s("", "15")]), ["terminee", "terminee"]);
  assert.deepEqual(etatsVisuelsSeries({ mode: null, typeCharge: "assistance" }, [s("30", "8"), s("20", "8"), s("20", "8")]), ["terminee", "terminee-doree", "terminee"]);
});

test("V10. exercice complet = toutes ses séries terminées (la règle unique de la coche et du passage)", () => {
  assert.equal(exerciceTermineVisuel(RPE, [s("80", "8", "8"), s("80", "8")]), false);
  assert.equal(exerciceTermineVisuel(RPE, [s("80", "8", "8"), s("82,5", "6", "9")]), true);
  assert.equal(exerciceTermineVisuel(EXTERNE, []), false, "aucune série : jamais complet");
});

/* ═══ III. Navigation (règle pure ; le DOM est dans seance-compacte-render) ═══ */

const vue = (id: string, n: number) =>
  ({ kind: "strength", id, title: null, colorKey: "gray", exercises: Array.from({ length: n }, (_, i) => ({ id: `${id}-${i}`, name: `Ex ${i}`, sets: 2, reps: "8", restSeconds: 90 })) }) as unknown as StudentSessionBlockView;
const cardio = { kind: "cardio", id: "c1", title: "Footing", colorKey: "blue", cardioType: "continuous", segments: [], rounds: 1 } as unknown as StudentSessionBlockView;
const CARTES = aplatirEnCartes([vue("m", 2), cardio]);
const vide = new Set<string>();

test("V11. transition incomplet → complet : carte suivante ; vers une carte CARDIO aussi", () => {
  assert.equal(carteSuivanteApresTerminaison({ cartes: CARTES, actif: 0, avant: vide, apres: new Set(["m-0"]) }), 1);
  assert.equal(CARTES[2].kind, "cardio");
  assert.equal(carteSuivanteApresTerminaison({ cartes: CARTES, actif: 1, avant: new Set(["m-0"]), apres: new Set(["m-0", "m-1"]) }), 2, "dernière musculation → cardio");
});

test("V12. une seule fois : un nouveau rendu sans transition (même exercice déjà complet) ne relance rien", () => {
  const termine = new Set(["m-0"]);
  assert.equal(carteSuivanteApresTerminaison({ cartes: CARTES, actif: 0, avant: termine, apres: termine }), null);
  assert.equal(carteSuivanteApresTerminaison({ cartes: CARTES, actif: 0, avant: termine, apres: new Set(["m-0", "m-1"]) }), null, "l'achèvement d'un AUTRE exercice ne déplace pas depuis celui-ci");
});

test("V13. brouillon rouvert déjà complet : référence = état chargé, aucune transition", () => {
  const charge = new Set(["m-0", "m-1"]);
  // `SessionCarousel` prend l'état chargé comme « avant » au premier rendu armé.
  assert.equal(carteSuivanteApresTerminaison({ cartes: CARTES, actif: 0, avant: charge, apres: charge }), null);
});

test("V14. jamais au-delà de la dernière carte, jamais depuis la carte cardio", () => {
  const seul = aplatirEnCartes([vue("m", 1)]);
  assert.equal(carteSuivanteApresTerminaison({ cartes: seul, actif: 0, avant: vide, apres: new Set(["m-0"]) }), null);
  assert.equal(carteSuivanteApresTerminaison({ cartes: CARTES, actif: 2, avant: vide, apres: new Set(["m-0"]) }), null);
  // Carte cardio AU MILIEU : elle n'a pas de transition de séries, rien ne part d'elle.
  const milieu = aplatirEnCartes([vue("m", 1), cardio, vue("n", 1)]);
  assert.equal(milieu[1].kind, "cardio");
  assert.equal(carteSuivanteApresTerminaison({ cartes: milieu, actif: 1, avant: vide, apres: new Set(["m-0", "n-0"]) }), null);
});

console.log(`\n${réussis} réussis, ${échecs} échecs`);
process.exit(échecs === 0 ? 0 : 1);
