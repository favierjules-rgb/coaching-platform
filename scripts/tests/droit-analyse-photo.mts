/**
 * Harnais — PHOTO REPAS IA, LOT P1 : LE DROIT D'ANALYSE.
 *
 * ────────────────────────────────────────────────────────────────────────────
 * CE QUE CE BANC MESURE, ET CE QU'IL NE PEUT PAS MESURER
 * ────────────────────────────────────────────────────────────────────────────
 * La règle du lot vit dans la BASE : deux index partiels et un verrou
 * consultatif. Aucun test TypeScript ne peut la démontrer — il faudrait deux
 * transactions simultanées, donc un vrai PostgreSQL.
 *
 * Ce fichier couvre donc DEUX choses, et le dit :
 *   · la logique pure (états, verdicts, frontière de journée) ;
 *   · le CÂBLAGE entre le TypeScript et le SQL — que les deux disent la même
 *     chose. C'est là que les défauts se logent : un plafond à 10 d'un côté
 *     et 20 de l'autre compile parfaitement.
 *
 * ⚠️ LA CONCURRENCE EST DÉMONTRÉE AILLEURS, sur un PostgreSQL réel :
 * scripts/tests/sql/analyse-photo-base-jetable.sh. Ce fichier-ci ne la
 * simule PAS, et ne prétend pas la couvrir.
 *
 * Lancement : npm run test:droit-analyse-photo
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import {
  actionApresVerdict,
  DELAI_ORPHELINE_MS,
  estCodeVerdictOuverture,
  estOrpheline,
  estStatutAnalyse,
  FUSEAU_METIER,
  jourParisien,
  messageVerdict,
  occupeLeDroit,
  PLAFOND_JOURNALIER,
  rouvreLeDroit,
  transitionAutorisee,
  type CodeVerdictOuverture,
  type StatutAnalyse,
} from "../../lib/nutrition/droit-analyse";

let passed = 0;
let failed = 0;
function test(nom: string, fn: () => void): void {
  try {
    fn();
    passed += 1;
    console.log(`ok - ${nom}`);
  } catch (erreur) {
    failed += 1;
    console.error(`ÉCHEC - ${nom}`);
    console.error(erreur);
  }
}

function lire(chemin: string): string {
  return readFileSync(new URL(chemin, import.meta.url), "utf8");
}

/** Les assertions négatives se lisent sur le CODE, jamais sur la prose. */
function sansCommentairesSql(source: string): string {
  return source
    .split("\n")
    .filter((l) => !l.trim().startsWith("--"))
    .join("\n");
}
function sansCommentairesTs(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .split("\n")
    .filter((l) => !l.trim().startsWith("//") && !l.trim().startsWith("*"))
    .join("\n");
}

const MIGRATION = lire("../../supabase/migrations/20261207090000_analyses_photo_repas.sql");
const SQL = sansCommentairesSql(MIGRATION);
const PUR = sansCommentairesTs(lire("../../lib/nutrition/droit-analyse.ts"));
const ACCES = sansCommentairesTs(lire("../../lib/supabase/analyses-photo.ts"));

/* ════════════════════════════════════════════════════════════════════════
 * I. LA LOGIQUE PURE
 * ════════════════════════════════════════════════════════════════════════ */

test("LOGIQUE-01 : les trois statuts, et eux seuls", () => {
  for (const s of ["running", "succeeded", "failed"]) assert.ok(estStatutAnalyse(s));
  for (const s of ["pending", "ok", "", "RUNNING"]) assert.ok(!estStatutAnalyse(s));
});

test("LOGIQUE-02 : running → succeeded et running → failed, rien d'autre", () => {
  assert.ok(transitionAutorisee("running", "succeeded"));
  assert.ok(transitionAutorisee("running", "failed"));
  // On ne rouvre pas une tentative : on en ouvre une autre.
  assert.ok(!transitionAutorisee("running", "running"));
  assert.ok(!transitionAutorisee("succeeded", "failed"));
  assert.ok(!transitionAutorisee("failed", "succeeded"));
  assert.ok(!transitionAutorisee("succeeded", "succeeded"));
});

test("LOGIQUE-03 : running et succeeded occupent le droit, failed le rouvre", () => {
  assert.equal(occupeLeDroit("running"), true);
  assert.equal(occupeLeDroit("succeeded"), true);
  assert.equal(occupeLeDroit("failed"), false);
  assert.equal(rouvreLeDroit("failed"), true);
  assert.equal(rouvreLeDroit("running"), false);
  assert.equal(rouvreLeDroit("succeeded"), false);
});

test("LOGIQUE-04 : les dix verdicts, et eux seuls", () => {
  /*
   * ⚠️ SEPT DEPUIS P3, PAS SIX. `cle_invalide` a été ajouté par la migration
   * 20261208090000 pour corriger A-01 : une clé d'idempotence vide atteignait
   * l'INSERT et levait une exception PostgreSQL brute, là où la fonction
   * promet un verdict.
   */
  const attendus: CodeVerdictOuverture[] = [
    "ouverte", "idempotent", "en_cours", "deja_faite", "plafond_atteint", "repas_inconnu",
    "cle_invalide", "incertaine", "plafond_technique_atteint",
    /*
     * ⚠️ DIX DEPUIS LE 13/12/2026 (LOT 2) — RAISON ÉCRITE. `non_autorise` est
     * ajouté par la migration 20261214100000_photo_ia_autorisations.sql :
     * l'élève sans accès Photo IA (ou hors coaching) est refusé avant le verrou
     * et avant toute insertion. Aucun verdict existant n'est retiré.
     */
    "non_autorise",
  ];
  for (const c of attendus) assert.ok(estCodeVerdictOuverture(c));
  for (const c of ["ok", "refuse", "", "OUVERTE"]) assert.ok(!estCodeVerdictOuverture(c));
});

test("LOGIQUE-05 : chaque verdict mène à une action, et à un message", () => {
  const attendu: Record<CodeVerdictOuverture, string> = {
    ouverte: "analyser",
    idempotent: "reprendre",
    en_cours: "refuser",
    deja_faite: "refuser",
    plafond_atteint: "refuser",
    repas_inconnu: "refuser",
    cle_invalide: "refuser",
    /*
     * ⚠️ DEUX VERDICTS DE PLUS DEPUIS LE 09/12/2026, corrections A-P3-01 et
     * A-P3-04. `incertaine` mène à `resoudre` et non à `refuser` : le rendre
     * refusable serait le cul-de-sac que l'audit a trouvé.
     */
    plafond_technique_atteint: "refuser",
    incertaine: "resoudre",
    // ⚠️ LOT 2 (13/12/2026) : refus simple, l'écran explique ; rien à résoudre.
    non_autorise: "refuser",
  };
  for (const [code, action] of Object.entries(attendu)) {
    assert.equal(actionApresVerdict(code as CodeVerdictOuverture), action, code);
    const m = messageVerdict(code as CodeVerdictOuverture);
    assert.ok(m.length > 0, `${code} doit avoir un message`);
    // ⚠️ AUCUN DÉTAIL TECHNIQUE DANS UN MESSAGE D'ÉLÈVE.
    assert.ok(!/uuid|sql|postgres|rpc|null|index/i.test(m), `${code} : message trop technique`);
  }
});

test("A01-01 : le garde de clé vide est le PREMIER acte de la fonction", () => {
  /*
   * ⚠️ CONTRÔLE DE POSITION, PAS DE PRÉSENCE. Un garde placé après la lecture
   * de l'élève ou après le verrou consultatif laisserait prendre le verrou et
   * compter le plafond pour une demande qui ne peut pas aboutir. On vérifie
   * donc que `p_idempotency_key` est testée AVANT `current_student_id()` et
   * AVANT `pg_advisory_xact_lock`.
   */
  const sql = readFileSync(
    new URL(
      "../../supabase/migrations/20261208090000_analyse_photo_cle_idempotence.sql",
      import.meta.url,
    ),
    "utf8",
  );
  const garde = sql.indexOf("p_idempotency_key is null or length(btrim(p_idempotency_key)) = 0");
  const identite = sql.indexOf("public.current_student_id()");
  const verrou = sql.indexOf("pg_advisory_xact_lock");
  assert.ok(garde > 0, "le garde doit exister");
  assert.ok(identite > 0 && verrou > 0, "les deux repères doivent exister");
  assert.ok(garde < identite, "le garde doit précéder la dérivation d'identité");
  assert.ok(garde < verrou, "le garde doit précéder le verrou consultatif");
  assert.ok(
    sql.includes("row('cle_invalide', null, 0)"),
    "le garde doit rendre un verdict, pas lever",
  );
});

test("A01-02 : la contrainte de table est CONSERVÉE, le garde ne la remplace pas", () => {
  /*
   * ⚠️ CONTRE-ÉPREUVE DU CORRECTIF. Si la migration P3 avait supprimé
   * `meal_photo_analyses_idempotency_key_not_blank`, le refus serait devenu
   * lisible mais l'invariant aurait disparu pour tout autre chemin
   * d'écriture. Ce contrôle échouerait alors.
   */
  const p3 = readFileSync(
    new URL(
      "../../supabase/migrations/20261208090000_analyse_photo_cle_idempotence.sql",
      import.meta.url,
    ),
    "utf8",
  );
  assert.ok(
    !/drop\s+constraint/i.test(p3),
    "la migration P3 ne doit supprimer aucune contrainte",
  );
  assert.ok(!/alter\s+table/i.test(p3), "la migration P3 ne doit toucher aucune table");
  const p1 = readFileSync(
    new URL("../../supabase/migrations/20261207090000_analyses_photo_repas.sql", import.meta.url),
    "utf8",
  );
  assert.ok(p1.includes("meal_photo_analyses_idempotency_key_not_blank"));
});

test("LOGIQUE-06 : la frontière de journée est PARISIENNE, pas UTC", () => {
  assert.equal(FUSEAU_METIER, "Europe/Paris");
  /*
   * ⚠️ VALEURS CORRIGÉES APRÈS MESURE, LE 07/12/2026. La première rédaction
   * de ce contrôle attendait « 2026-07-15 » pour 21 h 30 UTC, en croyant que
   * l'été parisien faisait basculer la journée à 21 h 30. C'était FAUX :
   * Paris est à UTC+2 en été, donc la bascule se fait à 22 h 00 UTC pile.
   * Le test était en tort, pas la fonction. Les bornes ci-dessous encadrent
   * donc la bascule au lieu de la supposer.
   */
  // Été, UTC+2 : la journée bascule à 22 h 00 UTC.
  assert.equal(jourParisien(new Date("2026-07-14T21:59:59Z")), "2026-07-14");
  assert.equal(jourParisien(new Date("2026-07-14T22:00:00Z")), "2026-07-15");
  assert.equal(jourParisien(new Date("2026-07-14T06:00:00Z")), "2026-07-14");
  // Hiver, UTC+1 : elle bascule à 23 h 00 UTC.
  assert.equal(jourParisien(new Date("2026-01-14T22:59:59Z")), "2026-01-14");
  assert.equal(jourParisien(new Date("2026-01-14T23:00:00Z")), "2026-01-15");
  // ⚠️ ET LA BASCULE N'EST PAS À LA MÊME HEURE UTC SELON LA SAISON : c'est
  // exactement ce qu'un comptage en UTC manquerait.
  assert.notEqual(
    jourParisien(new Date("2026-07-14T22:30:00Z")),
    "2026-07-14",
    "en été, 22 h 30 UTC est déjà le lendemain",
  );
  assert.equal(
    jourParisien(new Date("2026-01-14T22:30:00Z")),
    "2026-01-14",
    "en hiver, la même heure UTC est encore la veille",
  );
});

test("LOGIQUE-07 : une orpheline se REPÈRE, et seulement un running ancien", () => {
  const t0 = new Date("2026-12-07T10:00:00Z");
  const apres6min = new Date("2026-12-07T10:06:00Z");
  const apres1min = new Date("2026-12-07T10:01:00Z");
  assert.equal(estOrpheline("running", t0, apres6min), true);
  assert.equal(estOrpheline("running", t0, apres1min), false, "une requête lente n'est pas orpheline");
  assert.equal(estOrpheline("succeeded", t0, apres6min), false);
  assert.equal(estOrpheline("failed", t0, apres6min), false);
  assert.equal(DELAI_ORPHELINE_MS, 5 * 60 * 1000);
});

/* ════════════════════════════════════════════════════════════════════════
 * II. LE CÂBLAGE TYPESCRIPT ↔ SQL
 * ════════════════════════════════════════════════════════════════════════ */

test("CABLAGE-01 : le plafond vaut 10 des DEUX côtés", () => {
  assert.equal(PLAFOND_JOURNALIER, 10);
  const borne = SQL.match(/if v_actives >= (\d+) then/);
  assert.ok(borne, "la borne du plafond doit être lisible dans le SQL");
  assert.equal(
    Number(borne![1]),
    PLAFOND_JOURNALIER,
    "le plafond SQL et le plafond TypeScript ont divergé",
  );
});

test("CABLAGE-02 : le prédicat de l'index partiel = la liste `occupeLeDroit`", () => {
  // ⚠️ SI CES DEUX LISTES DIVERGEAIENT, l'écran annoncerait un droit que la
  // base refuserait — ou l'inverse. C'est le défaut le plus coûteux du lot,
  // et le plus facile à introduire.
  const index = SQL.match(
    /create unique index if not exists meal_photo_analyses_actif_par_repas[\s\S]*?where status in \(([^)]+)\);/,
  );
  assert.ok(index, "l'index partiel doit exister");
  const statutsSql = index![1]
    .split(",")
    .map((s) => s.trim().replace(/'/g, ""))
    .sort();
  const statutsTs = (["running", "succeeded", "failed"] as StatutAnalyse[])
    .filter(occupeLeDroit)
    .sort();
  assert.deepEqual(statutsSql, statutsTs);
});

test("CABLAGE-03 : le fuseau est le même des deux côtés", () => {
  assert.ok(
    SQL.includes("at time zone 'Europe/Paris'"),
    "le SQL doit compter la journée en heure de Paris",
  );
  assert.equal(FUSEAU_METIER, "Europe/Paris");
});

test("CABLAGE-04 : les six verdicts du SQL sont exactement ceux du TypeScript", () => {
  const rendus = [...SQL.matchAll(/row\('([a-z_]+)'/g)].map((m) => m[1]);
  const uniques = [...new Set(rendus)].sort();
  const cotesTs = [
    "deja_faite", "en_cours", "idempotent", "ouverte", "plafond_atteint", "repas_inconnu",
  ];
  assert.deepEqual(uniques, cotesTs, `verdicts SQL : ${uniques.join(", ")}`);
  for (const code of uniques) assert.ok(estCodeVerdictOuverture(code), code);
});

test("CABLAGE-05 : le verrou consultatif est pris par (élève, jour)", () => {
  // Sans lui, le plafond ne tient pas sous concurrence : démontré par la
  // contre-épreuve CE-1 du banc PostgreSQL.
  assert.match(SQL, /pg_advisory_xact_lock\(/);
  assert.match(SQL, /hashtext\('analyse_photo:' \|\| v_student_id::text\)/);
  // `xact` : le verrou tombe avec la transaction, jamais oublié.
  assert.ok(!/pg_advisory_lock\(/.test(SQL), "un verrou de session resterait pris");
});

test("CABLAGE-06 : la clôture n'accepte que des tentatives EN COURS", () => {
  assert.match(SQL, /and a\.status = 'running'/);
  assert.match(SQL, /if p_status not in \('succeeded', 'failed'\) then/);
});

/* ════════════════════════════════════════════════════════════════════════
 * III. CE QUE LE LOT NE DOIT PAS CONTENIR
 * ════════════════════════════════════════════════════════════════════════ */

test("PERIMETRE-01 : AUCUN appel d'intelligence artificielle dans ce lot", () => {
  // ⚠️ Mesuré sur le CODE des trois fichiers du lot, commentaires retirés :
  // la prose les NOMME pour dire qu'ils sont absents, et une assertion lue
  // sur la prose mentirait.
  const interdits = [
    "anthropic", "ANTHROPIC_API_KEY", "openai", "claude-sonnet", "claude-haiku",
    "api.anthropic.com", "x-api-key", "messages.create",
  ];
  for (const source of [SQL, PUR, ACCES]) {
    for (const mot of interdits) {
      assert.ok(
        !source.toLowerCase().includes(mot.toLowerCase()),
        `« ${mot} » ne doit pas apparaître dans le lot P1`,
      );
    }
  }
});

test("PERIMETRE-02 : `source_type` n'est pas touché, et `photo_ia` n'existe pas", () => {
  assert.ok(!/photo_ia/.test(SQL), "aucune valeur `photo_ia` ne doit être introduite");
  assert.ok(
    !/meal_entries_source_type_check|alter table public\.meal_entries[\s\S]{0,200}source_type/.test(SQL),
    "la contrainte `source_type` ne doit pas être modifiée",
  );
  // La traçabilité passe par une colonne NULLABLE, sans contrainte.
  assert.match(SQL, /add column if not exists analysis_id uuid/);
  assert.ok(!/analysis_id uuid not null/.test(SQL), "la colonne doit rester nullable");
});

test("PERIMETRE-03 : aucune tâche planifiée, aucune bascule automatique", () => {
  assert.ok(!/cron|pg_cron|schedule/i.test(SQL), "aucune planification dans ce lot");
  // Rien ne doit faire passer un `running` en `failed` tout seul.
  assert.ok(
    !/update[\s\S]{0,200}set status = 'failed'[\s\S]{0,200}interval/i.test(SQL),
    "aucune bascule automatique des orphelines",
  );
});

test("SECURITE-01 : les privilèges sont retirés AVANT d'être accordés", () => {
  // ⚠️ Supabase accorde TOUS les droits par défaut sur une table neuve,
  // TRUNCATE compris — et TRUNCATE contourne la RLS. Défaut mesuré et
  // documenté par 20260807090000_nutrition_recipes.sql.
  const iRevoke = SQL.indexOf("revoke all on table public.meal_photo_analyses from authenticated");
  const iGrant = SQL.indexOf("grant select on table public.meal_photo_analyses to authenticated");
  assert.ok(iRevoke > 0, "le revoke à authenticated est obligatoire");
  assert.ok(iGrant > iRevoke, "le revoke doit PRÉCÉDER le grant");
  for (const droit of ["insert", "update", "delete"]) {
    assert.ok(
      !new RegExp(`grant[^;]*\\b${droit}\\b[^;]*meal_photo_analyses[^;]*authenticated`).test(SQL),
      `authenticated ne doit pas recevoir ${droit}`,
    );
  }
});

test("SECURITE-02 : aucune policy d'écriture pour l'élève", () => {
  const policies = [...SQL.matchAll(/create policy "([^"]+)" on public\.meal_photo_analyses\s*\n\s*for (\w+)/g)];
  assert.ok(policies.length >= 3, `trois policies attendues, ${policies.length} trouvée(s)`);
  for (const [, nom, action] of policies) {
    if (nom.includes("admin")) continue;
    assert.equal(action, "select", `la policy ${nom} ne doit permettre que la lecture`);
  }
  assert.match(SQL, /alter table public\.meal_photo_analyses enable row level security;/);
});

test("SECURITE-03 : les fonctions sont `security definer`, et fermées à anon", () => {
  const nb = (SQL.match(/security definer/g) ?? []).length;
  assert.equal(nb, 2, `deux fonctions security definer attendues, ${nb} trouvée(s)`);
  assert.equal((SQL.match(/set search_path to 'public', 'pg_temp'/g) ?? []).length, 2);
  for (const f of ["ouvrir_analyse_photo", "cloturer_analyse_photo"]) {
    assert.ok(
      new RegExp(`revoke execute on function public\\.${f}\\([^)]*\\) from anon;`).test(SQL),
      `${f} doit être retirée à anon`,
    );
  }
});

test("SECURITE-04 : l'accès serveur ne décide rien, il traduit", () => {
  // ⚠️ Si ce module comptait les analyses ou insérait lui-même, la garantie
  // du lot disparaîtrait : deux requêtes simultanées liraient la même chose.
  assert.ok(!/\.insert\(/.test(ACCES), "aucune insertion directe");
  assert.ok(!/\.update\(/.test(ACCES), "aucune mise à jour directe");
  assert.ok(!/count/i.test(ACCES), "aucun comptage applicatif du plafond");
  assert.match(ACCES, /ouvrir_analyse_photo/);
  assert.match(ACCES, /^import "server-only";/m);
});

console.log(`\n${passed} test(s) réussi(s), ${failed} échec(s).`);
if (failed > 0) process.exit(1);
