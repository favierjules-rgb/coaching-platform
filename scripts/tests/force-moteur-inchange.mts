/**
 * Harnais — lot R1 (records et intensités) : CONTRE-ÉPREUVE DU MOTEUR DE
 * SURCHARGE EXISTANT.
 *
 * Le lot R1 ajoute `lib/force/*` et ne doit RIEN changer au moteur de
 * progression. Trois protections indépendantes :
 *
 *   1. EMPREINTE DE COMPORTEMENT. Le moteur est interrogé sur une grille
 *      exhaustive d'entrées (groupes, plages, charges, répétitions, unités,
 *      réglage ON/OFF) ; la sérialisation de toutes ses réponses est
 *      hachée. L'empreinte attendue a été relevée le 31/12/2026 sur le
 *      moteur NON MODIFIÉ, au commit `1443ed9` (fichiers du moteur inchangés
 *      depuis `cf247b6`). Elle change si UNE seule réponse change.
 *   2. SCELLÉ DES SOURCES (sha256 des quatre fichiers du moteur, même
 *      relevé). ⚠️ Règle du projet : ce scellé ne se met à jour que
 *      consciemment, avec une raison écrite ici même. Raison de sa création :
 *      le lot R1 a reçu l'interdiction explicite de modifier ces quatre
 *      fichiers.
 *   3. ISOLEMENT DES IMPORTS : le moteur n'importe pas `lib/force`, et
 *      `lib/force` n'appelle pas le moteur de recommandation.
 *
 * Les cas SABOTAGE prouvent que l'empreinte détecte bien une fuite de la
 * nouvelle règle d'arrondi dans le moteur, et une rupture de l'exclusion
 * CARDIO / FULL-BODY.
 *
 * Lancement : npx tsx scripts/tests/force-moteur-inchange.mts
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

import {
  conseilPremiereSerie,
  normaliserChargeKg,
  recommanderProchaineCible,
  type RecommandationLue,
} from "../../lib/progression-automatique";
import {
  comparerALaReference,
  conseilSerieSuivante,
  contexteDeComparaison,
  indicateursDExercice,
  type IndicateursLus,
  type UniteCharge,
} from "../../lib/indicateurs-progression";
import { lirePlageReps, referenceDeSurcharge, type PlageReps } from "../../lib/reference-progression";
import { resolveSetPlaceholders } from "../../lib/previous-performance";
import { muscleGroupOrder } from "../../lib/training-metrics";
import { arrondirAuQuartDeKg } from "../../lib/force/intensite";

let réussis = 0;
let échecs = 0;
async function test(nom: string, fn: () => void | Promise<void>) {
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

const sha256 = (texte: string) => createHash("sha256").update(texte).digest("hex");
const racine = new URL("../../", import.meta.url);
const lire = (chemin: string) => readFileSync(new URL(chemin, racine), "utf8");

/* ─── La grille ─── */

const PLAGES: PlageReps[] = [
  { min: 6, max: 10 },
  { min: 8, max: 12 },
  { min: 8, max: 13 },
  { min: 10, max: 15 },
  { min: 3, max: 5 },
];
const CHARGES = [0.5, 1, 1.4, 9.95, 10, 12, 24, 47.5, 100, 142.3];
const REPS = Array.from({ length: 18 }, (_, i) => i + 1);
const REPS_PRESCRITES = ["8-13", "6-10", "10", "AMRAP", "", "8 - 12", "12-8", "3-5"];
const UNITES: (UniteCharge | undefined)[] = [undefined, "totale", "par-haltere"];

interface Sabotage {
  readonly recommandation?: (lue: RecommandationLue, groupe: string) => RecommandationLue;
  readonly indicateurs?: (lus: IndicateursLus) => IndicateursLus;
}

/** Toutes les réponses du moteur sur la grille, sérialisées puis hachées. */
function empreinteDuMoteur(sabotage: Sabotage = {}): string {
  const reco = sabotage.recommandation ?? ((lue: RecommandationLue) => lue);
  const indic = sabotage.indicateurs ?? ((lus: IndicateursLus) => lus);
  const lignes: string[] = [];

  for (const progressionActive of [true, false]) {
    for (const groupe of muscleGroupOrder) {
      for (const plage of PLAGES) {
        lignes.push(JSON.stringify(reco(recommanderProchaineCible({ progressionActive, groupe, plage, reference: null }), groupe)));
        for (const chargeKg of CHARGES) {
          for (const reps of REPS) {
            lignes.push(
              JSON.stringify(reco(recommanderProchaineCible({ progressionActive, groupe, plage, reference: { chargeKg, reps } }), groupe)),
            );
            lignes.push(JSON.stringify(reco(conseilPremiereSerie({ progressionActive, groupe, plage, chargeKg, reps }), groupe)));
          }
        }
      }
      for (const repsPrescrites of REPS_PRESCRITES) {
        for (const unite of UNITES) {
          const base = { progressionActive, groupe, repsPrescrites, ...(unite ? { unite } : {}) };
          lignes.push(JSON.stringify(indic(indicateursDExercice({ ...base, reference: null }))));
          for (const chargeKg of CHARGES) {
            for (const reps of [1, 5, 8, 10, 12, 13, 14, 18]) {
              lignes.push(JSON.stringify(indic(indicateursDExercice({ ...base, reference: { chargeKg, reps } }))));
            }
          }
        }
      }
    }
  }

  // Comparaison immédiate et conseil de série suivante.
  for (const repsPrescrites of REPS_PRESCRITES) {
    for (const chargeKg of CHARGES) {
      const contexte = contexteDeComparaison({ repsPrescrites, reference: { chargeKg, reps: 10, unite: "totale" } });
      lignes.push(JSON.stringify(contexte));
      if (!contexte) continue;
      for (const saisie of ["", "10", "12,5", "47.5 kg", "24 kg / haltère", "abc"]) {
        for (const repsSaisies of ["", "5", "10", "13", "18", "x"]) {
          lignes.push(JSON.stringify(comparerALaReference(contexte, { chargeSaisie: saisie, repsSaisies })));
          lignes.push(JSON.stringify(conseilSerieSuivante(contexte, repsSaisies)));
        }
      }
    }
  }

  // Références, lecture de plage, normalisation, placeholders.
  for (const texte of REPS_PRESCRITES) lignes.push(JSON.stringify(lirePlageReps(texte)));
  for (const series of [
    [],
    [{ loadUsed: "40 kg", repsDone: "10" }],
    [
      { loadUsed: "40", repsDone: "10" },
      { loadUsed: "40", repsDone: "9" },
      { loadUsed: "40", repsDone: "8" },
    ],
    [
      { loadUsed: "40", repsDone: "10" },
      { loadUsed: "42,5", repsDone: "8" },
    ],
    [{ loadUsed: "24 kg / haltère", repsDone: "12" }],
  ]) {
    lignes.push(JSON.stringify(referenceDeSurcharge(series)));
  }
  for (let dixiemes = 0; dixiemes <= 3000; dixiemes += 7) lignes.push(String(normaliserChargeKg(dixiemes / 10 + 0.04)));
  for (const recommandation of [null, { load: "47 kg", reps: "9" }]) {
    for (const prescription of [
      { recommendedLoad: "", reps: "", recommendedRpe: "" },
      { recommendedLoad: "RPE 8", reps: "8-12", recommendedRpe: "8-8,5-9" },
    ]) {
      for (const precedente of [null, { loadUsed: "40 kg", repsDone: "10", rpe: 8 }]) {
        for (const serie of [1, 2, 3, 4]) {
          lignes.push(JSON.stringify(resolveSetPlaceholders(prescription, precedente, serie, recommandation)));
        }
      }
    }
  }

  return `${lignes.length}:${sha256(lignes.join("\n"))}`;
}

/**
 * Relevé le 31/12/2026 sur le moteur NON MODIFIÉ (commit 1443ed9).
 * ⚠️ Ne se met à jour qu'avec une raison écrite : une empreinte différente
 * veut dire qu'au moins une recommandation, un indicateur ou un placeholder
 * a changé de valeur.
 */
const EMPREINTE_ATTENDUE = "116624:f2762c6d800b31d719458882c21fd81adf713faf07a1b2576a7437c147a67199";

/** Scellé des sources, même relevé. Raison : interdiction de modifier le moteur pendant le lot R1. */
const SCELLES: Readonly<Record<string, string>> = {
  "lib/progression-automatique.ts": "6e1f29fb6584a1c47574398ad9ab74ae0a60544a39ad23fa27c175a16588a63e",
  "lib/indicateurs-progression.ts": "8b7a990a211bce1370d92d104fc23779c30f40ee91c3c9242f7d6ba5c068469f",
  "lib/reference-progression.ts": "a4616210b9aa58d3235b2d7a97fac1227f2837f6f98d8476c846c9e3f28c6b62",
  "lib/previous-performance.ts": "c37c28f129fd64c827245efe106501c75ce3ec5def08ad5ad215a15c11499bf7",
};

(async () => {
  const empreinte = empreinteDuMoteur();
  if (process.argv.includes("--relever")) {
    console.log(`EMPREINTE : ${empreinte}`);
    process.exit(0);
  }

  await test("1. EMPREINTE — toutes les réponses du moteur sont identiques au relevé d'avant R1", () => {
    assert.equal(empreinte, EMPREINTE_ATTENDUE);
  });

  await test("2. L'empreinte est stable d'un appel à l'autre (aucune dépendance à l'horloge ou à l'ordre)", () => {
    assert.equal(empreinteDuMoteur(), empreinte);
  });

  await test("3. SCELLÉ — les quatre fichiers du moteur sont octet pour octet ceux d'avant R1", () => {
    for (const [chemin, attendu] of Object.entries(SCELLES)) {
      assert.equal(sha256(lire(chemin)), attendu, `${chemin} a changé`);
    }
  });

  await test("4. ISOLEMENT — aucun fichier du moteur n'importe lib/force", () => {
    for (const chemin of Object.keys(SCELLES)) {
      assert.ok(!/lib\/force/.test(lire(chemin)), `${chemin} importe lib/force`);
    }
  });

  await test("5. ISOLEMENT — lib/force n'appelle ni le moteur de recommandation ni les références historiques", () => {
    for (const chemin of ["lib/force/records.ts", "lib/force/intensite.ts"]) {
      const code = lire(chemin);
      for (const interdit of [
        "progression-automatique",
        "reference-progression",
        "previous-performance",
        "recommanderProchaineCible",
        "indicateursDExercice",
        "recommended_load",
        "recommendedLoad",
      ]) {
        const lignesDeCode = code
          .split("\n")
          .filter((ligne) => !/^\s*(\*|\/\/|\/\*)/.test(ligne))
          .join("\n");
        assert.ok(!lignesDeCode.includes(interdit), `${chemin} référence ${interdit} hors commentaire`);
      }
    }
  });

  await test("6. SABOTAGE — l'arrondi au 0,25 kg appliqué au moteur est pris en défaut", () => {
    const sabotee = empreinteDuMoteur({
      recommandation: (lue) =>
        lue.ok
          ? { ok: true, recommandation: { ...lue.recommandation, chargeKg: arrondirAuQuartDeKg(lue.recommandation.chargeKg) } }
          : lue,
    });
    assert.notEqual(sabotee, empreinte, "une fuite de la règle 0,25 kg dans le moteur doit changer l'empreinte");
  });

  await test("7. SABOTAGE — un incrément donné à CARDIO est pris en défaut", () => {
    const sabotee = empreinteDuMoteur({
      recommandation: (lue, groupe) =>
        !lue.ok && lue.motif === "groupe-non-tarife" && groupe === "cardio"
          ? { ok: true, recommandation: { chargeKg: 1, reps: 1, motif: "dans-la-plage", chargeModifiee: false } }
          : lue,
    });
    assert.notEqual(sabotee, empreinte);
  });

  await test("8. SABOTAGE — un indicateur modifié d'un centième est pris en défaut", () => {
    let fait = false;
    const sabotee = empreinteDuMoteur({
      indicateurs: (lus) => {
        if (fait || !lus.ok) return lus;
        fait = true;
        return {
          ok: true,
          indicateurs: {
            ...lus.indicateurs,
            recommandation: { ...lus.indicateurs.recommandation, chargeKg: lus.indicateurs.recommandation.chargeKg + 0.01 },
          },
        };
      },
    });
    assert.ok(fait, "la grille contient au moins un indicateur calculé");
    assert.notEqual(sabotee, empreinte);
  });

  console.log(`\n${réussis} réussis, ${échecs} échecs`);
  process.exit(échecs === 0 ? 0 : 1);
})();
