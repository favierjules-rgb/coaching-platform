/**
 * P3 — REGISTRE DES QUOTAS (R-COMPTEUR) ET RÉSERVES RESTANTES, 13/12/2026.
 *
 * Ce qui est éprouvé ICI :
 *   · HTTP 408 / 409 / 4xx non documentés : exécution réelle de
 *     `interpreterReponseFournisseur` et de `analyserPhotoRepas` (fetch injecté) ;
 *   · le texte de la migration 20261214090000 : registre sans clé étrangère
 *     vers les repas ni les tentatives, droits, idempotence stricte du
 *     marquage, consommation commerciale à la clôture, `details_refus` retiré
 *     de la lecture client ;
 *   · aucun code client ne lit `details_refus` ni `select("*")` sur
 *     `meal_photo_analyses` (le SELECT de table n'existe plus pour authenticated).
 *
 * Ce qui est éprouvé AILLEURS, par exécution sur PostgreSQL 17.12 :
 *   · `scripts/tests/sql/analyse-photo-banc-final.sh`, section Z (suppressions
 *     de repas, concurrence, droits du registre, details_refus) ;
 *   · `analyse-photo-concurrence.sh` (phase APRÈS-8) et `analyse-photo-minuit.sh`
 *     (chaîne complète, changements d'heure).
 *
 * Exécution : NODE_OPTIONS="--conditions=react-server" npx tsx …
 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

import { analyserPhotoRepas } from "../../lib/anthropic/analyse-photo";
import {
  etatFournisseur,
  statutPourEchec,
  type CodeEchecAnalyse,
} from "../../lib/nutrition/analyse-photo-contrat";
import {
  estRefusCertain4xx,
  interpreterReponseFournisseur,
  REFUS_CERTAINS_4XX,
} from "../../lib/nutrition/analyse-photo-fournisseur";

const RACINE = new URL("../../", import.meta.url).pathname;
const lire = (chemin: string) => readFileSync(join(RACINE, chemin), "utf8");
function sqlSansCommentaires(source: string): string {
  return source
    .split("\n")
    .filter((l) => !l.trim().startsWith("--"))
    .join("\n");
}
function fichiersCode(dossier: string): string[] {
  const sortie: string[] = [];
  for (const nom of readdirSync(join(RACINE, dossier))) {
    const chemin = join(dossier, nom);
    if (statSync(join(RACINE, chemin)).isDirectory()) sortie.push(...fichiersCode(chemin));
    else if (/\.(ts|tsx)$/.test(nom)) sortie.push(chemin);
  }
  return sortie;
}
const MIGRATION = sqlSansCommentaires(
  lire("supabase/migrations/20261214090000_analyse_photo_registre_quotas.sql"),
);
/** Le corps d'une fonction de la migration, de son `create` à son `$$;`. */
function corps(nom: string): string {
  const debut = MIGRATION.indexOf(`create or replace function public.${nom}(`);
  assert.ok(debut >= 0, `${nom} absente de la migration`);
  const ouverture = MIGRATION.indexOf("$$", debut);
  const fin = MIGRATION.indexOf("$$;", ouverture + 2);
  return MIGRATION.slice(debut, fin);
}

/* ═════════════════════ HTTP 408, 409 ET 4xx ═════════════════════ */

test("RQ-01 (exécution) : 408 est un délai dépassé, donc incertain", () => {
  const r = interpreterReponseFournisseur(408, null);
  assert.equal(r.ok === false && r.code, "fournisseur_delai_depasse");
  assert.equal(statutPourEchec("fournisseur_delai_depasse"), "uncertain");
});

test("RQ-02 (exécution) : 409 et les 4xx non documentés sont d'issue inconnue, donc incertains", () => {
  for (const statut of [405, 409, 410, 418, 422, 451, 499]) {
    const r = interpreterReponseFournisseur(statut, null);
    const code = r.ok ? "ok" : r.code;
    assert.equal(code, "fournisseur_etat_inconnu", String(statut));
    assert.equal(statutPourEchec(code as CodeEchecAnalyse), "uncertain", String(statut));
  }
});

test("RQ-03 (exécution) : seuls les rejets NOMMÉS libèrent le repas", () => {
  assert.deepEqual([...REFUS_CERTAINS_4XX], [400, 401, 402, 403, 404, 413]);
  for (const statut of REFUS_CERTAINS_4XX) {
    const r = interpreterReponseFournisseur(statut, null);
    assert.equal(r.ok === false && r.code, "fournisseur_refus", String(statut));
    assert.equal(etatFournisseur("fournisseur_refus"), "refus_certain");
  }
  assert.equal(statutPourEchec("fournisseur_cadence"), "failed", "429 inchangé");
  // Aucun autre 4xx n'est un refus certain.
  for (let s = 400; s < 500; s += 1) {
    if (s === 429) continue;
    assert.equal(estRefusCertain4xx(s), (REFUS_CERTAINS_4XX as readonly number[]).includes(s), String(s));
  }
});

test("RQ-04 (exécution) : un 408 est marqué, envoyé une fois, jamais relancé", async () => {
  process.env.ANTHROPIC_API_KEY = "clef-factice-registre";
  delete process.env.ANTHROPIC_MODEL_ANALYSE_PHOTO;
  try {
    for (const statut of [408, 409]) {
      const journal: string[] = [];
      const r = await analyserPhotoRepas({
        imageBase64: "QUJD",
        mime: "image/jpeg",
        largeur: 800,
        hauteur: 600,
        fetchImpl: (async () => {
          journal.push("envoi");
          return new Response("{}", { status: statut });
        }) as unknown as typeof fetch,
        avantEnvoi: async () => {
          journal.push("marquage");
          return true;
        },
      });
      assert.deepEqual(journal, ["marquage", "envoi"], String(statut));
      assert.equal(r.ok, false);
      if (!r.ok) assert.equal(statutPourEchec(r.code), "uncertain", String(statut));
    }
  } finally {
    delete process.env.ANTHROPIC_API_KEY;
  }
});

/* ═════════════════════ LE REGISTRE, PAR SON TEXTE ═════════════════════ */

test("RQ-05 (texte) : le registre n'a de clé étrangère que vers students", () => {
  const debut = MIGRATION.indexOf("create table if not exists public.meal_photo_quota_consumptions");
  const table = MIGRATION.slice(debut, MIGRATION.indexOf(");", debut));
  assert.ok(debut >= 0);
  assert.equal(table.split("references").length - 1, 1, "une seule clé étrangère");
  assert.ok(/student_id uuid not null references public\.students \(id\) on delete cascade/.test(table));
  assert.ok(!/consumed_meals|meal_photo_analyses/.test(table), "aucune référence aux repas ni aux tentatives");
  assert.ok(/unique \(analysis_id, quota\)/.test(table), "une tentative ne consomme jamais deux fois un quota");
  assert.ok(/check \(quota in \('commercial', 'technique'\)\)/.test(table));
});

test("RQ-06 (texte) : droits du registre — aucun client, service_role en lecture seule", () => {
  for (const role of ["public", "anon", "authenticated", "service_role"]) {
    assert.ok(MIGRATION.includes(`revoke all on table public.meal_photo_quota_consumptions from ${role};`), role);
  }
  assert.ok(MIGRATION.includes("grant select on table public.meal_photo_quota_consumptions to service_role;"));
  assert.ok(!/grant (?!select on table public\.meal_photo_quota_consumptions to service_role)[^;]*meal_photo_quota_consumptions/.test(MIGRATION));
  assert.ok(MIGRATION.includes("alter table public.meal_photo_quota_consumptions enable row level security;"));
});

test("RQ-07 (texte) : le marquage est strictement idempotent et inscrit au registre", () => {
  const m = corps("marquer_appel_emis_serveur");
  assert.equal(m.split("return true;").length - 1, 1, "un seul `return true`, en fin de transition");
  const verrou = m.indexOf("pg_advisory_xact_lock");
  const deja = m.indexOf("and a.appel_emis)");
  const compte = m.indexOf("v_emis := public._quota_technique_consomme");
  const maj = m.indexOf("set appel_emis = true");
  const inscription = m.indexOf("insert into public.meal_photo_quota_consumptions");
  const vrai = m.indexOf("return true;");
  assert.ok(verrou > 0 && verrou < deja && deja < compte && compte < maj && maj < inscription && inscription < vrai);
  assert.ok(m.slice(deja, compte).includes("return false;"), "déjà marquée : false, sans écriture");
});

test("RQ-08 (texte) : le succès consomme le droit commercial, sous le verrou", () => {
  const c = corps("cloturer_analyse_photo_serveur");
  const verrou = c.indexOf("pg_advisory_xact_lock");
  const maj = c.indexOf("update public.meal_photo_analyses a");
  const inscription = c.indexOf("insert into public.meal_photo_quota_consumptions");
  assert.ok(verrou > 0 && verrou < maj && maj < inscription);
  assert.ok(/'commercial'/.test(c.slice(inscription)));
  assert.ok(/on conflict \(analysis_id, quota\) do nothing/.test(c.slice(inscription)));
});

test("RQ-09 (texte) : l'ouverture compte les deux quotas depuis le registre", () => {
  const o = corps("ouvrir_analyse_photo");
  assert.ok(o.includes("v_actives := public._quota_commercial_occupe(v_student_id, v_jour);"));
  assert.ok(o.includes("v_emis := public._quota_technique_consomme(v_student_id, v_jour);"));
  assert.ok(!/select count\(\*\) into v_(actives|emis)/.test(o), "plus de compte direct sur les tentatives");
  for (const f of ["_quota_technique_consomme", "_quota_commercial_occupe"]) {
    const def = corps(f);
    assert.ok(def.includes("public.meal_photo_quota_consumptions"), `${f} lit le registre`);
    assert.ok(/\bunion\b/.test(def), `${f} réunit registre et tentatives`);
  }
});

/* ═════════════════════ details_refus ═════════════════════ */

test("RQ-10 (texte) : details_refus n'est plus lisible par authenticated", () => {
  assert.ok(MIGRATION.includes("revoke select on table public.meal_photo_analyses from authenticated;"));
  const debut = MIGRATION.indexOf("grant select (");
  const grant = MIGRATION.slice(debut, MIGRATION.indexOf(";", debut));
  assert.ok(debut > 0 && grant.includes("to authenticated"));
  assert.ok(!grant.includes("details_refus"), "colonne exclue");
  for (const col of ["id", "consumed_meal_id", "status", "error_code", "result", "created_at", "appel_emis"]) {
    assert.ok(new RegExp(`\\b${col}\\b`).test(grant), `${col} reste lisible (écran élève)`);
  }
});

test("RQ-11 (texte) : aucun code client ne lit details_refus ni « * » sur meal_photo_analyses", () => {
  const code = ["app", "components", "hooks", "lib"].flatMap(fichiersCode);
  for (const f of code) {
    const s = lire(f);
    let i = s.indexOf('.from("meal_photo_analyses")');
    while (i >= 0) {
      const suite = s.slice(i, i + 300);
      assert.ok(!/\.select\(\s*["']\*["']/.test(suite), `${f} : select("*") interdit`);
      assert.ok(!/details_refus/.test(suite), `${f} : details_refus lu côté client`);
      i = s.indexOf('.from("meal_photo_analyses")', i + 1);
    }
  }
});
