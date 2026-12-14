/**
 * B-04 — L'ÉTAT D'ANALYSE EXISTANTE, BRANCHÉ. Suite Node : EXÉCUTION des
 * fonctions pures qui décident de ce que l'écran affiche.
 *
 * ⚠️ CE QUE CETTE SUITE PROUVE, ET CE QU'ELLE NE PROUVE PAS. Elle exécute
 * réellement `etatDepuisLignes`, `etatsParRepas`, `etatPour`,
 * `lancementAutorise`, `etapeInitiale` et `lireResultatEnregistre`, sur les
 * quatre statuts SQL, l'absence de tentative, la lecture ratée et les
 * incohérences. Elle ne clique sur rien : le dépôt n'a pas de DOM dans Node,
 * et `AnalysePhotoSheet` passe par un portail que `renderToString` refuse.
 * Les clics, l'ouverture, le remontage et le verrou de lancement sont éprouvés
 * dans un VRAI Chromium par `analyse-photo-b04-navigateur.mts`.
 *
 * Défaut d'origine (audit final, 09/12/2026) : `analyseDejaFaite` valait
 * toujours `false` faute d'appelant, et `lireAnalyseActive` n'était jamais
 * appelée. L'écran proposait « Lancer l'analyse » sur un repas déjà analysé.
 */
import assert from "node:assert/strict";
import test from "node:test";

import {
  actualiserSelon,
  analyseIdInitial,
  etapeInitiale,
  etatDepuisLignes,
  etatPour,
  etatSelonSuivi,
  etatsParRepas,
  lancementAutorise,
  lireResultatEnregistre,
  terminerSelon,
  ETAT_INCONNU,
  type EtatAnalyseRepas,
  type LigneAnalysePhoto,
} from "../../lib/nutrition/etat-analyse-repas";
import { resoudreAliment, totalDuRepas } from "../../lib/nutrition/analyse-photo-resolution";
import type { AlimentVu } from "../../lib/nutrition/analyse-photo-contrat";

const REPAS = "11111111-1111-4111-8111-111111111111";
const AUTRE_REPAS = "22222222-2222-4222-8222-222222222222";

/**
 * Un `result` tel que la ROUTE l'écrit en base : produit par les MÊMES
 * fonctions qu'elle (`resoudreAliment`, `totalDuRepas`), puis passé par
 * JSON comme le ferait une colonne `jsonb`.
 */
function resultatCommeEnBase(): unknown {
  const vu: AlimentVu = {
    libelle: "blanc de poulet",
    ingredients: [],
    preparation: "grillé",
    quantite: 150,
    unite: "g",
    certitude: "sure",
    proteinesPour100: 31,
    glucidesPour100: 0,
    lipidesPour100: 3.6,
  };
  const aliment = resoudreAliment(vu, {
    parNom: [
      {
        id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
        name: "Blanc de poulet",
        nutritionUnit: "g",
        proteinPour100: 23,
        glucidePour100: 0,
        lipidePour100: 1.5,
        poidsPieceG: null,
      },
    ],
    parAlias: [],
    produits: [],
  });
  const resultat = { aliments: [aliment], total: totalDuRepas([aliment]), incertitudes: ["sauce"] };
  return JSON.parse(JSON.stringify(resultat));
}

function ligne(partiel: Partial<LigneAnalysePhoto> & Pick<LigneAnalysePhoto, "id" | "statut">): LigneAnalysePhoto {
  return {
    consumedMealId: REPAS,
    errorCode: null,
    result: null,
    // ⚠️ Par défaut, l'appel a PU partir : c'est le cas réel le plus fréquent
    // et le sens prudent (12/12/2026).
    appelEmis: true,
    creeeLe: "2026-12-10T10:00:00.000Z",
    ...partiel,
  };
}

/* ═════════════ 1. LES QUATRE STATUTS, ET L'ABSENCE ═════════════ */

test("B04-01 : aucune tentative → `aucune`, lancement autorisé, ouverture sur « prete »", () => {
  const e = etatDepuisLignes([], new Set());
  assert.deepEqual(e, { statut: "aucune" });
  assert.equal(lancementAutorise(e), true);
  assert.equal(etapeInitiale(e), "prete");
  assert.equal(analyseIdInitial(e), null);
});

test("B04-02 : `running` → attente, AUCUN lancement", () => {
  const e = etatDepuisLignes([ligne({ id: "a1", statut: "running" })], new Set());
  assert.deepEqual(e, { statut: "running", analyseId: "a1" });
  assert.equal(lancementAutorise(e), false);
  assert.equal(etapeInitiale(e), "attente");
});

test("B04-03 : `succeeded` non enregistrée → le résultat EXISTANT s'affiche, aucun lancement", () => {
  const e = etatDepuisLignes(
    [ligne({ id: "a1", statut: "succeeded", result: resultatCommeEnBase() })],
    new Set(),
  );
  assert.equal(e.statut, "succeeded");
  assert.equal(lancementAutorise(e), false);
  assert.equal(etapeInitiale(e), "resultat");
  assert.equal(analyseIdInitial(e), "a1", "l'identifiant est repris : l'enregistrement reste possible");
  if (e.statut !== "succeeded" || e.resultat === null) throw new Error("résultat illisible");
  assert.equal(e.enregistree, false);
  assert.equal(e.resultat.aliments.length, 1);
  // Le libellé est celui du CATALOGUE après résolution (mesuré), pas celui vu par le modèle.
  assert.equal(e.resultat.aliments[0]?.libelle, "Blanc de poulet");
  assert.equal(e.resultat.aliments[0]?.origine, "catalogue");
  assert.equal(e.resultat.aliments[0]?.quantite, 150);
  assert.deepEqual(e.resultat.incertitudes, ["sauce"]);
});

test("B04-04 : `succeeded` DÉJÀ au journal → écran « déjà enregistrée », aucun lancement", () => {
  const e = etatDepuisLignes(
    [ligne({ id: "a1", statut: "succeeded", result: resultatCommeEnBase() })],
    new Set(["a1"]),
  );
  assert.equal(e.statut === "succeeded" && e.enregistree, true);
  assert.equal(lancementAutorise(e), false);
  assert.equal(etapeInitiale(e), "deja_enregistree");
});

test("B04-05 : `uncertain` → abandon seul, AUCUN lancement", () => {
  const e = etatDepuisLignes([ligne({ id: "a1", statut: "uncertain" })], new Set());
  assert.deepEqual(e, { statut: "uncertain", analyseId: "a1", appelEmis: true });
  assert.equal(lancementAutorise(e), false);
  assert.equal(etapeInitiale(e), "incertaine");
  assert.equal(analyseIdInitial(e), "a1", "l'abandon exige l'identifiant");
});

test("B04-06 : `failed` seul → nouvelle tentative AUTORISÉE (échec certain)", () => {
  const e = etatDepuisLignes(
    [ligne({ id: "a1", statut: "failed", errorCode: "configuration_absente" })],
    new Set(),
  );
  assert.deepEqual(e, { statut: "failed", analyseId: "a1", errorCode: "configuration_absente" });
  assert.equal(lancementAutorise(e), true);
  assert.equal(etapeInitiale(e), "prete");
});

/* ═════════════ 2. PRÉSÉANCE ET INCOHÉRENCES ═════════════ */

test("B04-07 : une tentative qui occupe le repas l'emporte sur un échec PLUS RÉCENT", () => {
  const e = etatDepuisLignes(
    [
      ligne({ id: "ancienne", statut: "uncertain", creeeLe: "2026-12-10T08:00:00.000Z" }),
      ligne({ id: "recente", statut: "failed", creeeLe: "2026-12-10T09:00:00.000Z" }),
    ],
    new Set(),
  );
  assert.equal(e.statut, "uncertain");
  assert.equal(lancementAutorise(e), false);
});

test("B04-08 : plusieurs échecs → le plus récent est retenu", () => {
  const e = etatDepuisLignes(
    [
      ligne({ id: "e1", statut: "failed", errorCode: "x", creeeLe: "2026-12-10T08:00:00.000Z" }),
      ligne({ id: "e3", statut: "failed", errorCode: "z", creeeLe: "2026-12-10T10:00:00.000Z" }),
      ligne({ id: "e2", statut: "failed", errorCode: "y", creeeLe: "2026-12-10T09:00:00.000Z" }),
    ],
    new Set(),
  );
  assert.deepEqual(e, { statut: "failed", analyseId: "e3", errorCode: "z" });
});

test("B04-09 : deux tentatives occupantes (impossible selon l'index) → `inconnu`, FERMÉ", () => {
  const e = etatDepuisLignes(
    [ligne({ id: "a1", statut: "running" }), ligne({ id: "a2", statut: "succeeded" })],
    new Set(),
  );
  assert.deepEqual(e, ETAT_INCONNU);
  assert.equal(lancementAutorise(e), false);
  assert.equal(etapeInitiale(e), "etat_inconnu");
});

test("B04-10 : un `result` altéré n'est pas deviné — l'écran dit « illisible », sans lancement", () => {
  for (const altere of [null, "texte", [], { aliments: "non" }, { aliments: [{ libelle: "" }] }]) {
    const e = etatDepuisLignes([ligne({ id: "a1", statut: "succeeded", result: altere })], new Set());
    assert.equal(e.statut, "succeeded");
    if (e.statut !== "succeeded") continue;
    // Une liste vide ou illisible : pas d'aliment inventé.
    assert.ok(e.resultat === null || e.resultat.aliments.length === 0);
    assert.equal(lancementAutorise(e), false);
  }
  assert.equal(lireResultatEnregistre("a1", null), null);
  assert.equal(lireResultatEnregistre("a1", [1, 2]), null);
  // `result` null → étape « déjà enregistrée » (texte « illisible »), jamais « prete ».
  const nul = etatDepuisLignes([ligne({ id: "a1", statut: "succeeded", result: null })], new Set());
  assert.equal(etapeInitiale(nul), "deja_enregistree");
});

/* ═════════════ 3. LA LECTURE PAR REPAS, ET SON ÉCHEC ═════════════ */

test("B04-11 : `etatsParRepas` ne donne d'état QU'AUX repas interrogés", () => {
  const etats = etatsParRepas(
    [REPAS, AUTRE_REPAS],
    [ligne({ id: "a1", statut: "running" })],
    new Set(),
  );
  assert.equal(etats.get(REPAS)?.statut, "running");
  assert.equal(etats.get(AUTRE_REPAS)?.statut, "aucune", "interrogé, sans tentative");
  // Un repas jamais interrogé n'est PAS « sans analyse ».
  assert.deepEqual(etatPour(etats, new Set(), "33333333-3333-4333-8333-333333333333"), ETAT_INCONNU);
  // Une ligne d'un repas non interrogé est ignorée, elle ne crée pas d'entrée.
  const etats2 = etatsParRepas([REPAS], [ligne({ id: "x", statut: "running", consumedMealId: AUTRE_REPAS })], new Set());
  assert.equal(etats2.has(AUTRE_REPAS), false);
});

test("B04-12 : lecture ratée (`null`) → TOUS les repas `inconnu`, aucun lancement", () => {
  const e = etatPour(null, new Set(), REPAS);
  assert.deepEqual(e, ETAT_INCONNU);
  assert.equal(lancementAutorise(e), false);
});

/* ═════════════ 4. LE VERROU DE LANCEMENT ET LE REMONTAGE ═════════════ */

test("B04-13 : un lancement local l'emporte sur `aucune` et sur `failed`", () => {
  const etats = etatsParRepas(
    [REPAS, AUTRE_REPAS],
    [ligne({ id: "e1", statut: "failed", consumedMealId: AUTRE_REPAS })],
    new Set(),
  );
  const verrou = new Set([REPAS, AUTRE_REPAS]);
  for (const id of [REPAS, AUTRE_REPAS]) {
    const e = etatPour(etats, verrou, id);
    assert.deepEqual(e, { statut: "running", analyseId: null });
    assert.equal(lancementAutorise(e), false, "pendant l'appel, pas de second lancement");
    // ⚠️ LE REMONTAGE : une feuille qui renaît repart de `etapeInitiale`.
    assert.equal(etapeInitiale(e), "attente");
  }
  // Le verrou levé, la base reprend la main.
  assert.equal(etatPour(etats, new Set(), REPAS).statut, "aucune");
  assert.equal(etatPour(etats, new Set(), AUTRE_REPAS).statut, "failed");
});

test("B04-14 : le verrou ne fait que RETIRER — il n'accorde jamais un lancement", () => {
  // Contre-épreuve exhaustive : pour chaque état de base, verrou posé ⇒ interdit.
  const bases: EtatAnalyseRepas[] = [
    { statut: "aucune" },
    { statut: "failed", analyseId: "e", errorCode: null },
    { statut: "running", analyseId: "r" },
    { statut: "succeeded", analyseId: "s", enregistree: false, resultat: null },
    { statut: "uncertain", analyseId: "u", appelEmis: true },
    { statut: "uncertain", analyseId: "u", appelEmis: false },
    ETAT_INCONNU,
  ];
  for (const base of bases) {
    const etats = new Map([[REPAS, base]]);
    assert.equal(lancementAutorise(etatPour(etats, new Set([REPAS]), REPAS)), false, base.statut);
  }
});

test("B04-15 : table de vérité complète de `lancementAutorise` × `etapeInitiale`", () => {
  const attendu: Record<string, [boolean, string]> = {
    aucune: [true, "prete"],
    failed: [true, "prete"],
    running: [false, "attente"],
    succeeded_ouvert: [false, "resultat"],
    succeeded_enregistre: [false, "deja_enregistree"],
    uncertain: [false, "incertaine"],
    inconnu: [false, "etat_inconnu"],
  };
  const resultat = lireResultatEnregistre("s", resultatCommeEnBase());
  const cas: Record<string, EtatAnalyseRepas> = {
    aucune: { statut: "aucune" },
    failed: { statut: "failed", analyseId: "e", errorCode: null },
    running: { statut: "running", analyseId: null },
    succeeded_ouvert: { statut: "succeeded", analyseId: "s", enregistree: false, resultat },
    succeeded_enregistre: { statut: "succeeded", analyseId: "s", enregistree: true, resultat },
    uncertain: { statut: "uncertain", analyseId: "u", appelEmis: true },
    inconnu: ETAT_INCONNU,
  };
  for (const [nom, etat] of Object.entries(cas)) {
    assert.deepEqual([lancementAutorise(etat), etapeInitiale(etat)], attendu[nom], nom);
  }
  // « Lancer l'analyse » n'est possible QUE sur l'étape « prete » : aucun
  // état actif ou réussi n'y mène.
  for (const [nom, etat] of Object.entries(cas)) {
    if (etapeInitiale(etat) === "prete") assert.ok(nom === "aucune" || nom === "failed", nom);
  }
});

/* ═════════════ 5. L'ABSENCE DE SUIVI EST FERMÉE ═════════════ */

test("B04-16 : sans suivi fourni, l'état est `inconnu` — y compris après relecture", async () => {
  assert.deepEqual(etatSelonSuivi(undefined, REPAS), ETAT_INCONNU);
  assert.deepEqual(etatSelonSuivi({ etat: () => ({ statut: "aucune" }), debuter() {}, terminer: async () => ETAT_INCONNU, actualiser: async () => ETAT_INCONNU, accesAutorise: true }, null), ETAT_INCONNU);
  assert.deepEqual(await terminerSelon(undefined, REPAS), ETAT_INCONNU);
  assert.deepEqual(await actualiserSelon(undefined, REPAS), ETAT_INCONNU);
});
