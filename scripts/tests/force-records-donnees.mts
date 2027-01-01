/**
 * Harnais — lot R3 : `lib/supabase/records-force.ts` (couche d'accès).
 *
 * Client Supabase FACTICE : il enregistre chaque appel et rend la réponse
 * programmée. Aucune connexion, aucune donnée d'élève réelle. On vérifie ce
 * que la couche ENVOIE (table, filtres, ligne insérée, arguments de la
 * fonction) et comment elle traduit les réponses (table absente, colonne
 * absente, refus RLS).
 *
 * Lancement : npx tsx scripts/tests/force-records-donnees.mts
 */
import assert from "node:assert/strict";

import type { EntreeRecord } from "../../lib/force/records";
import {
  annulerRecord,
  definirMouvementSbd,
  enregistrerRecord,
  lireExercicesForce,
  lireRecordsEleve,
} from "../../lib/supabase/records-force";

let réussis = 0;
let échecs = 0;
async function test(nom: string, fn: () => Promise<void>) {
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

// ⚠️ `count` ajouté (durcissement R2, 01/01/2027) : la lecture des records est
// paginée et exige le total exact rendu par PostgREST (`count: "exact"`).
type Reponse = { data?: unknown; error: { code?: string; message: string } | null; count?: number | null };
interface Appel {
  table?: string;
  operation: string;
  arguments: unknown[];
}

function clientFactice(reponses: Reponse[]) {
  const appels: Appel[] = [];
  let i = 0;
  const suivante = () => reponses[i++] ?? { data: null, error: null };
  const constructeur = (table: string) => {
    const enCours: Appel[] = [];
    const chaine: Record<string, unknown> = {};
    for (const operation of ["select", "eq", "order", "in", "range"]) {
      chaine[operation] = (...args: unknown[]) => {
        enCours.push({ table, operation, arguments: args });
        return chaine;
      };
    }
    chaine.then = (resoudre: (r: Reponse) => unknown) => {
      appels.push(...enCours);
      return Promise.resolve(suivante()).then(resoudre);
    };
    chaine.insert = (ligne: unknown) => {
      appels.push({ table, operation: "insert", arguments: [ligne] });
      return Promise.resolve(suivante());
    };
    return chaine;
  };
  const client = {
    from: (table: string) => constructeur(table),
    rpc: (nom: string, args: unknown) => {
      appels.push({ operation: "rpc", arguments: [nom, args] });
      return Promise.resolve(suivante());
    },
  };
  return { client: client as never, appels };
}

const LIGNE = {
  id: "l1",
  student_id: "eleve-a",
  exercise_library_id: "bib-squat",
  type_record: "1rm",
  charge_kg: 140,
  unite_charge: "par_haltere",
  statut: "reel",
  source: "coach",
  realise_le: "2026-11-10",
  workout_feedback_id: null,
  set_number: null,
  remplace_id: null,
  annule: false,
  motif: "",
  cree_par: "coach-c",
  cree_le: "2026-11-10T10:00:00Z",
};

(async () => {
  await test("1. Lecture : une seule table, filtrée sur l'élève NOMMÉ, triée par saisie", async () => {
    const { client, appels } = clientFactice([{ data: [LIGNE], error: null, count: 1 }]);
    const lue = await lireRecordsEleve(client, "eleve-a");
    assert.equal(lue.etat, "disponible");
    // ⚠️ Adapté (durcissement R2, 01/01/2027) : même table, même filtre sur
    // l'élève nommé, même ordre chronologique — plus le total exact, un second
    // critère de tri stable (`id`) et la première page (`range`).
    assert.deepEqual(appels.map((a) => [a.table, a.operation, a.arguments]), [
      ["student_strength_records", "select", ["*", { count: "exact" }]],
      ["student_strength_records", "eq", ["student_id", "eleve-a"]],
      ["student_strength_records", "order", ["cree_le", { ascending: true }]],
      ["student_strength_records", "order", ["id", { ascending: true }]],
      ["student_strength_records", "range", [0, 999]],
    ]);
    assert.ok(lue.etat === "disponible");
    assert.equal(lue.entrees[0].unite, "par-haltere", "unité traduite, charge non convertie");
    assert.equal(lue.entrees[0].chargeKg, 140);
  });

  await test("2. Table absente (migration non appliquée) : « indisponible », jamais une liste vide", async () => {
    for (const code of ["PGRST205", "42P01"]) {
      const { client } = clientFactice([{ data: null, error: { code, message: "absente" } }]);
      const lue = await lireRecordsEleve(client, "eleve-a");
      assert.ok(lue.etat === "indisponible" && lue.raison === "migration-absente", code);
    }
    const { client } = clientFactice([{ data: null, error: { code: "57014", message: "délai" } }]);
    const autre = await lireRecordsEleve(client, "eleve-a");
    assert.ok(autre.etat === "indisponible" && autre.raison === "erreur");
  });

  await test("3. Ligne illisible : écartée et comptée, jamais réparée", async () => {
    const { client } = clientFactice([{ data: [LIGNE, { ...LIGNE, id: "l2", statut: "probable" }], error: null, count: 2 }]);
    const lue = await lireRecordsEleve(client, "eleve-a");
    assert.ok(lue.etat === "disponible");
    assert.equal(lue.entrees.length, 1);
    assert.deepEqual(lue.refus, [{ ok: false, motif: "statut-inconnu", id: "l2" }]);
  });

  await test("4. Bibliothèque : désignation lue ; valeur hors vocabulaire ignorée ; exercice privé marqué non global", async () => {
    const { client, appels } = clientFactice([
      {
        data: [
          { id: "a", name: "Squat", coach_id: null, status: "active", mouvement_sbd: "squat" },
          { id: "b", name: "Front squat", coach_id: null, status: "active", mouvement_sbd: "front" },
          { id: "c", name: "Squat privé", coach_id: "coach-c", status: "archived", mouvement_sbd: null },
        ],
        error: null,
      },
    ]);
    const lue = await lireExercicesForce(client);
    assert.ok(lue.etat === "disponible" && lue.sbdDisponible);
    assert.deepEqual(lue.exercices.map((e) => [e.id, e.mouvementSbd, e.global, e.actif]), [
      ["a", "squat", true, true],
      ["b", null, true, true],
      ["c", null, false, false],
    ]);
    assert.deepEqual(appels[0].arguments, ["id, name, coach_id, status, mouvement_sbd"], "colonnes nommées, pas de select *");
  });

  await test("5. Colonne mouvement_sbd absente (R3 non appliqué) : noms lus quand même, total SBD déclaré indisponible", async () => {
    const { client, appels } = clientFactice([
      { data: null, error: { code: "42703", message: "column does not exist" } },
      { data: [{ id: "a", name: "Squat", coach_id: null, status: "active" }], error: null },
    ]);
    const lue = await lireExercicesForce(client);
    assert.ok(lue.etat === "disponible");
    assert.equal(lue.sbdDisponible, false);
    assert.equal(lue.exercices[0].mouvementSbd, null);
    assert.deepEqual(appels.filter((a) => a.operation === "select").map((a) => a.arguments[0]), [
      "id, name, coach_id, status, mouvement_sbd",
      "id, name, coach_id, status",
    ]);
  });

  await test("6. Saisie : une INSERTION seulement, sans cree_par ni cree_le, unité stockée « par_haltere »", async () => {
    const { client, appels } = clientFactice([{ error: null }]);
    const r = await enregistrerRecord(client, {
      studentId: "eleve-a",
      exerciseLibraryId: "bib-curl",
      type: "5rm",
      chargeKg: 18,
      unite: "par-haltere",
      statut: "reel",
      source: "eleve",
      realiseLe: "2026-12-01",
    });
    assert.deepEqual(r, { ok: true });
    assert.equal(appels.length, 1);
    assert.equal(appels[0].operation, "insert");
    const ligne = appels[0].arguments[0] as Record<string, unknown>;
    assert.equal(ligne.unite_charge, "par_haltere");
    assert.equal(ligne.charge_kg, 18);
    assert.equal(ligne.source, "eleve");
    assert.ok(!("cree_par" in ligne) && !("cree_le" in ligne));
  });

  await test("7. Saisie invalide : refusée AVANT tout appel réseau, message lisible", async () => {
    const { client, appels } = clientFactice([]);
    const r = await enregistrerRecord(client, {
      studentId: "eleve-a",
      exerciseLibraryId: "bib-squat",
      type: "1rm",
      chargeKg: 0,
      unite: "totale",
      statut: "reel",
      source: "coach",
      realiseLe: "2026-12-01",
    });
    assert.ok(!r.ok && r.motif === "charge-invalide");
    assert.equal(appels.length, 0);
  });

  await test("8. Refus RLS du serveur : message de droits, sans détail technique", async () => {
    const { client } = clientFactice([{ error: { code: "42501", message: "new row violates row-level security policy" } }]);
    const r = await enregistrerRecord(client, {
      studentId: "eleve-b",
      exerciseLibraryId: "bib-squat",
      type: "1rm",
      chargeKg: 100,
      unite: "totale",
      statut: "reel",
      source: "coach",
      realiseLe: "2026-12-01",
    });
    assert.ok(!r.ok && r.motif === "refus-serveur");
    assert.ok(!r.ok && !r.message.includes("row-level"), "le message brut du serveur n'est pas affiché");
  });

  await test("9. Correction par l'élève d'un record du coach : insertion avec remplace_id, source « eleve »", async () => {
    const { client, appels } = clientFactice([{ error: null }]);
    await enregistrerRecord(client, {
      studentId: "eleve-a",
      exerciseLibraryId: "bib-squat",
      type: "1rm",
      chargeKg: 142.5,
      unite: "totale",
      statut: "reel",
      source: "eleve",
      realiseLe: "2026-11-10",
      remplaceId: "l1",
    });
    const ligne = appels[0].arguments[0] as Record<string, unknown>;
    assert.equal(ligne.remplace_id, "l1");
    assert.equal(ligne.source, "eleve");
  });

  await test("10. Annulation : insertion annule = true visant la cible ; aucune mise à jour, aucune suppression", async () => {
    const { client, appels } = clientFactice([{ error: null }]);
    const cible: EntreeRecord = {
      id: "l1",
      exerciseLibraryId: "bib-squat",
      type: "1rm",
      chargeKg: 140,
      unite: "totale",
      statut: "reel",
      source: "coach",
      realiseLe: "2026-11-10",
      creeLe: "2026-11-10T10:00:00Z",
      remplaceId: null,
      annule: false,
    };
    const r = await annulerRecord(client, cible, "eleve-a", "eleve", "jamais réalisé");
    assert.deepEqual(r, { ok: true });
    assert.deepEqual(appels.map((a) => a.operation), ["insert"]);
    const ligne = appels[0].arguments[0] as Record<string, unknown>;
    assert.equal(ligne.annule, true);
    assert.equal(ligne.remplace_id, "l1");
  });

  await test("11. Désignation SBD : appel de definir_mouvement_sbd avec mouvement et exercice ; retrait = null", async () => {
    const { client, appels } = clientFactice([{ error: null }, { error: null }]);
    assert.deepEqual(await definirMouvementSbd(client, "squat", "ex-1"), { ok: true });
    assert.deepEqual(await definirMouvementSbd(client, "squat", null), { ok: true });
    assert.deepEqual(appels.map((a) => a.arguments), [
      ["definir_mouvement_sbd", { p_mouvement: "squat", p_exercice: "ex-1" }],
      ["definir_mouvement_sbd", { p_mouvement: "squat", p_exercice: null }],
    ]);
  });

  await test("12. Désignation refusée : droits, contrainte, fonction absente — trois messages distincts", async () => {
    const messages: string[] = [];
    for (const code of ["42501", "23514", "PGRST202"]) {
      const { client } = clientFactice([{ error: { code, message: "x" } }]);
      const r = await definirMouvementSbd(client, "bench", "ex-1");
      assert.ok(!r.ok);
      if (!r.ok) messages.push(r.message);
    }
    assert.equal(new Set(messages).size, 3);
  });

  console.log(`\n${réussis} réussis, ${échecs} échecs`);
  process.exit(échecs === 0 ? 0 : 1);
})();
