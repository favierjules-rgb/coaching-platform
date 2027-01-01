/**
 * FORCE — LOT R2, DURCISSEMENT (01/01/2027) : côté TypeScript.
 *
 *   npx tsx scripts/tests/force-r2-durcissement.mts
 *
 * La base est l'autorité (migration 20270101100000, checklist
 * `supabase/tests/force_records_r2_durcissement_checklist.sql`). Ici :
 *   · dates : calendrier réel et date du jour PARISIENNE, avant l'envoi ;
 *   · rétablissement : champ lu, règle R1 inchangée (l'entrée de
 *     rétablissement fait foi comme une correction) ;
 *   · pagination : jamais un historique partiel présenté comme complet ;
 *   · écran : libellé « Rétablissement », texte d'annulation d'une
 *     correction, borne `max` du champ date.
 */
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToString } from "react-dom/server";

import { FormulaireAnnulation, FormulaireRecord, HistoriqueRecord } from "../../components/force/RecordsForceVue";
import { entreesEnVigueur, recordEnVigueur, type EntreeRecord } from "../../lib/force/records";
import {
  dateCalendaireValide,
  dateDuJourRecords,
  entreeDepuisLigne,
  preparerInsertion,
  type LigneRecord,
  type SaisieRecord,
} from "../../lib/force/stockage";
import {
  PAGES_MAX_RECORDS,
  TAILLE_PAGE_RECORDS,
  lireRecordsEleve,
  lireRecordsEleves,
  lireToutesLesLignes,
} from "../../lib/supabase/records-force";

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
const propre = (html: string) => html.replaceAll("<!-- -->", "");

const SAISIE: SaisieRecord = {
  studentId: "eleve-a", exerciseLibraryId: "bib-squat", type: "1rm", chargeKg: 140, unite: "totale",
  statut: "reel", source: "eleve", realiseLe: "2026-11-10",
};
function ligne(n: number, partiel: Partial<LigneRecord> = {}): LigneRecord {
  return {
    id: `l${String(n).padStart(6, "0")}`, student_id: "eleve-a", exercise_library_id: "bib-squat", type_record: "1rm",
    charge_kg: 100, unite_charge: "totale", statut: "reel", source: "eleve", realise_le: "2026-11-10",
    workout_feedback_id: null, set_number: null, remplace_id: null, annule: false, motif: "", cree_par: null,
    cree_le: new Date(Date.UTC(2026, 0, 1) + n * 1000).toISOString(), ...partiel,
  };
}
function entree(id: string, chargeKg: number, remplaceId: string | null, extra: Partial<EntreeRecord> = {}): EntreeRecord {
  return {
    id, exerciseLibraryId: "bib-squat", type: "1rm", chargeKg, unite: "totale", statut: "reel", source: "eleve",
    realiseLe: "2026-10-01", creeLe: `2026-10-0${id.length}T10:00:00Z`, remplaceId, annule: false, ...extra,
  };
}

/* ─── Faux client paginé : total exact, plafond serveur réglable ─── */
function clientPagine(lignes: readonly LigneRecord[], options: { plafond?: number; sansTotal?: boolean; erreur?: string } = {}) {
  const ranges: [number, number][] = [];
  const filtres: unknown[][] = [];
  const builder = (table: string) => {
    let de = 0;
    let a = Number.POSITIVE_INFINITY;
    let ids: readonly string[] | null = null;
    const chaine: Record<string, unknown> = {};
    chaine.select = () => chaine;
    chaine.eq = (col: string, val: string) => { filtres.push([table, "eq", col, val]); ids = [val]; return chaine; };
    chaine.in = (col: string, vals: string[]) => { filtres.push([table, "in", col, vals]); ids = vals; return chaine; };
    chaine.order = () => chaine;
    chaine.range = (d: number, f: number) => { de = d; a = f; ranges.push([d, f]); return chaine; };
    chaine.then = (resoudre: (r: unknown) => unknown) => {
      if (table === "students") {
        return Promise.resolve({ data: (ids ?? []).map((id) => ({ id, first_name: "Élève", last_name: id })), error: null }).then(resoudre);
      }
      if (options.erreur) return Promise.resolve({ data: null, error: { code: options.erreur }, count: null }).then(resoudre);
      const visibles = lignes.filter((l) => ids === null || ids.includes(l.student_id));
      const fin = Math.min(a + 1, de + (options.plafond ?? Number.POSITIVE_INFINITY), visibles.length);
      return Promise.resolve({ data: visibles.slice(de, fin), error: null, count: options.sansTotal ? null : visibles.length }).then(resoudre);
    };
    return chaine;
  };
  return { client: { from: builder } as never, ranges, filtres };
}

(async () => {
  /* ═══ Dates ═══ */
  await test("T1. calendrier réel : 29 février des seules années bissextiles, aucun 30 février, forme stricte", () => {
    for (const bonne of ["2026-02-28", "2024-02-29", "2026-12-31", "2000-02-29"]) assert.equal(dateCalendaireValide(bonne), true, bonne);
    for (const mauvaise of ["2026-02-30", "2025-02-29", "1900-02-29", "2026-13-01", "2026-00-10", "2026-04-31", "2026-1-1", "10/11/2026", ""]) {
      assert.equal(dateCalendaireValide(mauvaise), false, mauvaise);
    }
  });
  await test("T2. saisie : date future refusée, date du jour acceptée, date impossible refusée — avant l'envoi", () => {
    assert.deepEqual(preparerInsertion({ ...SAISIE, realiseLe: "2027-01-02" }, "2027-01-01"), { ok: false, motif: "date-future" });
    assert.equal(preparerInsertion({ ...SAISIE, realiseLe: "2027-01-01" }, "2027-01-01").ok, true);
    assert.equal(preparerInsertion({ ...SAISIE, realiseLe: "2019-06-30" }, "2027-01-01").ok, true, "record ancien accepté");
    assert.deepEqual(preparerInsertion({ ...SAISIE, realiseLe: "2026-02-30" }, "2027-01-01"), { ok: false, motif: "date-invalide" });
  });
  await test("T3. date du jour PARISIENNE (fuseau métier), pas UTC : heure d'hiver et d'été", () => {
    assert.equal(dateDuJourRecords(new Date("2026-12-31T23:30:00Z")), "2027-01-01", "00 h 30 à Paris en hiver");
    assert.equal(dateDuJourRecords(new Date("2027-07-01T22:30:00Z")), "2027-07-02", "00 h 30 à Paris en été");
    assert.equal(dateDuJourRecords(new Date("2027-01-01T22:59:00Z")), "2027-01-01");
  });
  await test("T4. lecture : date impossible écartée ; record historique valide (même ancien) toujours lu", () => {
    assert.deepEqual(entreeDepuisLigne(ligne(1, { realise_le: "2026-02-30" })), { ok: false, motif: "date-invalide", id: "l000001" });
    assert.equal(entreeDepuisLigne(ligne(2, { realise_le: "2015-03-01" })).ok, true);
  });

  /* ═══ Rétablissement ═══ */
  await test("T5. champ retablit_id lu ; absent (migration non appliquée) → null", () => {
    const avec = entreeDepuisLigne(ligne(1, { remplace_id: "c", retablit_id: "a" }));
    assert.ok(avec.ok && avec.entree.retablitId === "a");
    const sans = ligne(2);
    delete (sans as Partial<LigneRecord>).retablit_id;
    const lue = entreeDepuisLigne(sans);
    assert.ok(lue.ok && lue.entree.retablitId === null);
  });
  await test("T6. règle R1 inchangée : A 100 → C 105 → rétablissement 100 ; annulations successives", () => {
    const A = entree("A", 100, null);
    const C = entree("CC", 105, "A");
    const R1 = entree("RRR", 100, "CC", { retablitId: "A" });
    assert.deepEqual(entreesEnVigueur([A, C, R1]).map((e) => e.id), ["RRR"]);
    assert.equal(recordEnVigueur([A, C, R1], { exerciseLibraryId: "bib-squat", type: "1rm" })?.chargeKg, 100);
    const R2 = entree("RRRR", 105, "RRR", { retablitId: "CC" });
    assert.equal(recordEnVigueur([A, C, R1, R2], { exerciseLibraryId: "bib-squat", type: "1rm" })?.chargeKg, 105);
  });

  /* ═══ Pagination ═══ */
  await test("T7. 2 500 lignes sur trois élèves : trois pages, rien de perdu, ordre chronologique par élève", async () => {
    const lignes = Array.from({ length: 2500 }, (_, i) => ligne(i, { student_id: ["e1", "e2", "e3"][i % 3], id: `id-${String(i).padStart(5, "0")}` }));
    const { client, ranges } = clientPagine(lignes);
    const lu = await lireRecordsEleves(client, ["e1", "e2", "e3"]);
    assert.ok(lu.etat === "disponible");
    assert.deepEqual(ranges, [[0, 999], [1000, 1999], [2000, 2999]]);
    assert.deepEqual(lu.eleves.map((e) => e.entrees.length).reduce((a, b) => a + b, 0), 2500);
    for (const eleve of lu.eleves) {
      const dates = eleve.entrees.map((e) => e.creeLe);
      assert.deepEqual(dates, [...dates].sort(), `ordre chronologique conservé pour ${eleve.id}`);
    }
  });
  await test("T8. plafond serveur PLUS BAS que la page (700) : la boucle repart de ce qui a été lu, lecture complète", async () => {
    const lignes = Array.from({ length: 1500 }, (_, i) => ligne(i));
    const { client, ranges } = clientPagine(lignes, { plafond: 700 });
    const lu = await lireRecordsEleve(client, "eleve-a");
    assert.ok(lu.etat === "disponible" && lu.entrees.length === 1500);
    assert.deepEqual(ranges.map(([d]) => d), [0, 700, 1400]);
  });
  await test("T9. sans total exact : « incomplet », jamais un historique partiel", async () => {
    const { client } = clientPagine([ligne(1)], { sansTotal: true });
    const lu = await lireRecordsEleve(client, "eleve-a");
    assert.ok(lu.etat === "indisponible" && lu.raison === "incomplet");
    const { client: c2 } = clientPagine([ligne(1)], { sansTotal: true });
    assert.equal((await lireRecordsEleves(c2, ["eleve-a"])).etat, "indisponible");
  });
  await test("T10. au-delà de la limite de pages : « incomplet » avec un message explicite", async () => {
    assert.equal(TAILLE_PAGE_RECORDS * PAGES_MAX_RECORDS, 50_000);
    let appels = 0;
    const lecture = await lireToutesLesLignes(async (de, a) => {
      appels += 1;
      return { data: Array.from({ length: a - de + 1 }, (_, i) => ligne(de + i)), error: null, count: 60_000 };
    });
    // Comparaison bon marché d'abord : un résultat fautif porterait 50 000 lignes.
    assert.equal(lecture.ok, false, "historique partiel rendu comme complet");
    assert.equal(lecture.ok === false && lecture.raison, "incomplet");
    assert.equal(appels, PAGES_MAX_RECORDS);
    const { client } = clientPagine(Array.from({ length: 10 }, (_, i) => ligne(i)), { plafond: 0 });
    const lu = await lireRecordsEleve(client, "eleve-a");
    assert.ok(lu.etat === "indisponible" && lu.raison === "incomplet" && /trop volumineux/.test(lu.message), "page vide avant le total");
  });
  await test("T11. table absente et erreur : états inchangés (migration-absente, erreur)", async () => {
    const { client } = clientPagine([], { erreur: "PGRST205" });
    const lu = await lireRecordsEleve(client, "eleve-a");
    assert.ok(lu.etat === "indisponible" && lu.raison === "migration-absente");
    const { client: c2 } = clientPagine([], { erreur: "57014" });
    const lu2 = await lireRecordsEleve(c2, "eleve-a");
    assert.ok(lu2.etat === "indisponible" && lu2.raison === "erreur");
  });

  /* ═══ Écran ═══ */
  await test("T12. historique : « Rétablissement » distingué d'une correction et d'une annulation", () => {
    const html = propre(renderToString(createElement(HistoriqueRecord, {
      historique: [entree("RRR", 100, "CC", { retablitId: "A" }), entree("CC", 105, "A"), entree("X", 90, "Y", { annule: true }), entree("A", 100, null)],
    })));
    assert.deepEqual([...html.matchAll(/data-entree-historique="([^"]+)"/g)].map((m) => m[1]), ["Rétablissement", "Correction", "Annulation", "Saisie"]);
  });
  await test("T13. annuler une correction : l'écran dit que la valeur précédente sera rétablie ; une saisie d'origine : marquée annulée", () => {
    const rendu = (cible: EntreeRecord) => propre(renderToString(createElement(FormulaireAnnulation, { cible, enCours: false, onAnnuler: async () => ({ ok: true as const }), onFermer: () => {} })));
    assert.match(rendu(entree("CC", 105, "A")), /C&#x27;est une correction : la valeur qu&#x27;elle remplaçait sera rétablie par une nouvelle entrée/);
    assert.match(rendu(entree("A", 100, null)), /Elle reste visible dans l&#x27;historique, marquée annulée/);
  });
  await test("T14. champ date de saisie : borné à la date du jour parisienne", () => {
    const html = propre(renderToString(createElement(FormulaireRecord, {
      exercices: [], remplace: null, enCours: false, onEnregistrer: async () => ({ ok: true as const }), onFermer: () => {},
      initial: { exerciseLibraryId: "", type: "1rm", statut: "reel", charge: "", unite: "totale", realiseLe: "2026-11-10", motif: "" },
    })));
    assert.match(html, new RegExp(`<input type="date" max="${dateDuJourRecords()}"[^>]*value="2026-11-10"`));
  });

  console.log(`\n${réussis} réussis, ${échecs} échecs`);
  process.exit(échecs === 0 ? 0 : 1);
})();
