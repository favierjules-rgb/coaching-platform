/**
 * LOT P3 FINAL — LEVÉE DES TROIS RÉSERVES (11/12/2026).
 *
 * ⚠️ DEUX NATURES DE CONTRÔLES, NOMMÉES COMME TELLES :
 *   · EXÉCUTION — `transitionsServeurDisponibles` et les trois transitions
 *     sont appelées pour de vrai, sans réseau (clé absente, ou client créé
 *     sans requête) ; l'état d'analyse est calculé pour les quatre statuts ;
 *   · TEXTE — ce qui ne se mesure qu'en lisant le code (câblage de la route,
 *     contenu de la migration). Toujours sur le code dépouillé de ses
 *     commentaires.
 * Les GARANTIES SQL (minuit, droits, plafonds) sont prouvées par exécution sur
 * PostgreSQL 17.12 : `scripts/tests/sql/analyse-photo-banc-final.sh` et
 * `scripts/tests/sql/analyse-photo-minuit.sh`. Ce fichier ne les remplace pas.
 *
 * Exécution : NODE_OPTIONS="--conditions=react-server" npx tsx …
 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

import {
  cloturerAnalysePhoto,
  marquerAppelEmis,
  reprendreAnalysesOrphelines,
  transitionsServeurDisponibles,
} from "../../lib/supabase/analyses-photo";
import {
  etapeInitiale,
  etatDepuisLignes,
  lancementAutorise,
} from "../../lib/nutrition/etat-analyse-repas";
import type { StatutAnalyse } from "../../lib/nutrition/droit-analyse";

const RACINE = new URL("../../", import.meta.url).pathname;
const lire = (chemin: string) => readFileSync(join(RACINE, chemin), "utf8");
function sansCommentaires(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .split("\n")
    .filter((l) => !l.trim().startsWith("//"))
    .join("\n");
}
function sqlSansCommentaires(source: string): string {
  return source
    .split("\n")
    .filter((l) => !l.trim().startsWith("--"))
    .join("\n");
}
/** Tous les fichiers de code de l'application (hors tests, hors docs). */
function fichiersCode(dossier: string): string[] {
  const sortie: string[] = [];
  for (const nom of readdirSync(join(RACINE, dossier))) {
    const chemin = join(dossier, nom);
    if (statSync(join(RACINE, chemin)).isDirectory()) sortie.push(...fichiersCode(chemin));
    else if (/\.(ts|tsx)$/.test(nom)) sortie.push(chemin);
  }
  return sortie;
}
const CODE_APPLI = ["app", "components", "hooks", "lib"].flatMap(fichiersCode);
const ROUTE = sansCommentaires(lire("app/api/student/analyse-photo/route.ts"));
const CORPS = ROUTE.slice(ROUTE.indexOf("export async function POST"));
const ACCES = sansCommentaires(lire("lib/supabase/analyses-photo.ts"));
const MIGRATION = sqlSansCommentaires(
  lire("supabase/migrations/20261211090000_analyse_photo_transitions_serveur.sql"),
);

function avecEnv<T>(valeurs: Record<string, string | undefined>, corps: () => T): T {
  const anciens = new Map<string, string | undefined>();
  for (const [k, v] of Object.entries(valeurs)) {
    anciens.set(k, process.env[k]);
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  try {
    return corps();
  } finally {
    for (const [k, v] of anciens) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
}

/* ═════════════ RÉSERVE 1 — `lireAnalyseActive` ET LE CONTRAT DE LECTURE ═════════════ */

test("R1-01 (texte) : `lireAnalyseActive` n'existe plus dans le code de l'application", () => {
  const porteurs = CODE_APPLI.filter((f) => sansCommentaires(lire(f)).includes("lireAnalyseActive"));
  assert.deepEqual(porteurs, []);
  // Son type `AnalysePhoto` (module d'accès serveur) a disparu avec elle.
  assert.ok(!/export interface AnalysePhoto\b/.test(ACCES));
  // ⚠️ CONTRE-CONTRÔLE : le dépouillement n'a pas vidé les fichiers.
  assert.ok(CODE_APPLI.length > 50 && ACCES.includes("export async function ouvrirAnalysePhoto"));
});

test("R1-02 (texte) : UN SEUL contrat de lecture de l'état d'une analyse", () => {
  const lecteurs = CODE_APPLI.filter((f) =>
    /\.from\("meal_photo_analyses"\)/.test(sansCommentaires(lire(f))),
  );
  assert.deepEqual(lecteurs, ["lib/supabase/consumed-meals.ts"]);
  // Et il lit TOUS les statuts : aucun filtre de statut dans la requête.
  const conso = sansCommentaires(lire("lib/supabase/consumed-meals.ts"));
  const requete = conso.slice(conso.indexOf('.from("meal_photo_analyses")'));
  assert.ok(!requete.slice(0, 400).includes(".in(\"status\""), "aucun statut ne doit être écarté à la lecture");
});

test("R1-03 (exécution) : les quatre statuts — aucune relance pour actif, réussi ou incertain", () => {
  const attendu = {
    running: [false, "attente"],
    succeeded: [false, "deja_enregistree"],
    uncertain: [false, "incertaine"],
    failed: [true, "prete"],
  } as const satisfies Record<StatutAnalyse, readonly [boolean, string]>;
  for (const [statut, [lancer, etape]] of Object.entries(attendu)) {
    const e = etatDepuisLignes(
      [{ id: "a", consumedMealId: "r", statut: statut as StatutAnalyse, errorCode: "x", result: null, creeeLe: "2026-12-11T10:00:00Z", appelEmis: true }],
      new Set(),
    );
    assert.deepEqual([lancementAutorise(e), etapeInitiale(e)], [lancer, etape], statut);
  }
});

/* ═════════════ RÉSERVE 3 — LES TRANSITIONS SERVEUR ═════════════ */

test("R3-01 (exécution) : sans clé serveur, aucune transition n'est possible — et on le sait AVANT", async () => {
  await avecEnv({ NEXT_PUBLIC_SUPABASE_URL: undefined, SUPABASE_SERVICE_ROLE_KEY: undefined }, async () => {
    assert.equal(transitionsServeurDisponibles(), false);
    assert.equal(await cloturerAnalysePhoto({ studentId: "e", analyseId: "a", statut: "failed", errorCode: "x" }), false);
    assert.equal(await marquerAppelEmis("e", "a"), false);
    /*
     * ⚠️ ASSERTION MODIFIÉE CONSCIEMMENT LE 12/12/2026 — RÉSERVE R-4. Elle
     * attendait `0`, valeur que la fonction rendait AUSSI pour « rien à
     * reprendre » : c'est cette confusion qui laissait la route ouvrir une
     * tentative impossible à clore. Le résultat est désormais discriminé.
     */
    assert.deepEqual(await reprendreAnalysesOrphelines("e"), { etat: "indisponible" });
  });
  await avecEnv({ NEXT_PUBLIC_SUPABASE_URL: "https://exemple.invalid", SUPABASE_SERVICE_ROLE_KEY: "" }, () => {
    assert.equal(transitionsServeurDisponibles(), false, "une clé vide n'est pas une clé");
  });
});

test("R3-02 (exécution) : avec une configuration serveur, le prédicat accepte — sans réseau, sans rien révéler", () => {
  avecEnv(
    { NEXT_PUBLIC_SUPABASE_URL: "https://exemple.invalid", SUPABASE_SERVICE_ROLE_KEY: "clef-factice-de-test" },
    () => {
      const r: boolean = transitionsServeurDisponibles();
      assert.equal(r, true);
      assert.equal(typeof r, "boolean");
    },
  );
});

test("R3-03 (texte) : la route refuse AVANT d'ouvrir si les transitions serveur sont impossibles", () => {
  const garde = CORPS.indexOf("if (!transitionsServeurDisponibles())");
  assert.ok(garde > 0);
  assert.ok(garde < CORPS.indexOf("reprendreAnalysesOrphelines(eleveId)"));
  assert.ok(garde < CORPS.indexOf("ouvrirAnalysePhoto("));
});

test("R3-04 (texte) : chaque transition reçoit l'élève DE LA SESSION", () => {
  assert.ok(ROUTE.includes("const eleveId: string = studentRow.id;"));
  const clotures = CORPS.split("cloturerAnalysePhoto({").length - 1;
  const cablees = CORPS.split("cloturerAnalysePhoto({\n").map((b, i) => (i === 0 ? "" : b.trimStart())).filter((b) => b.startsWith("studentId: eleveId,")).length;
  assert.ok(clotures >= 6, `six clôtures attendues, ${clotures} trouvées`);
  assert.equal(cablees, clotures, "toutes les clôtures portent l'élève de la session");
  assert.ok(CORPS.includes("marquerAppelEmis(eleveId, analyseId)"));
  assert.ok(CORPS.includes("reprendreAnalysesOrphelines(eleveId)"));
  // Jamais un identifiant d'élève venu du corps de la requête.
  assert.ok(!/payload\.(studentId|student_id|eleveId)/.test(CORPS));
});

test("R3-05 (texte) : les anciens noms sont retirés des types — le compilateur les refuse", () => {
  const types = lire("types/supabase.ts");
  for (const ancien of ["cloturer_analyse_photo:", "marquer_appel_emis:", "reprendre_analyses_orphelines:"]) {
    assert.ok(!types.includes(`      ${ancien}`), `${ancien} doit avoir disparu`);
  }
  for (const nouveau of ["cloturer_analyse_photo_serveur:", "marquer_appel_emis_serveur:", "reprendre_analyses_orphelines_serveur:"]) {
    assert.ok(types.includes(`      ${nouveau}`), `${nouveau} doit être déclaré`);
  }
  // Et aucun appel à un ancien nom ne subsiste dans l'application.
  const appels = CODE_APPLI.filter((f) =>
    /rpc\("(cloturer_analyse_photo|marquer_appel_emis|reprendre_analyses_orphelines)"/.test(lire(f)),
  );
  assert.deepEqual(appels, []);
});

test("R3-06 (texte) : la migration supprime les trois anciennes et n'accorde les nouvelles qu'au serveur", () => {
  for (const sig of [
    "public.cloturer_analyse_photo(uuid, text, text, jsonb, jsonb, text)",
    "public.marquer_appel_emis(uuid)",
    "public.reprendre_analyses_orphelines(interval)",
  ]) {
    assert.ok(MIGRATION.includes(`drop function if exists ${sig};`), sig);
  }
  for (const sig of [
    "public.marquer_appel_emis_serveur(uuid, uuid)",
    "public.cloturer_analyse_photo_serveur(uuid, uuid, text, text, jsonb, jsonb, text)",
    "public.reprendre_analyses_orphelines_serveur(uuid)",
  ]) {
    for (const role of ["public", "anon", "authenticated"]) {
      assert.ok(MIGRATION.includes(`revoke all on function ${sig} from ${role};`), `${sig} / ${role}`);
    }
    assert.ok(MIGRATION.includes(`grant execute on function ${sig} to service_role;`), sig);
    assert.ok(!new RegExp(`grant execute on function ${sig.replace(/[()]/g, "\\$&")} to (anon|authenticated)`).test(MIGRATION));
  }
  assert.equal((MIGRATION.match(/security definer/g) ?? []).length, 3);
  assert.equal((MIGRATION.match(/set search_path to 'public', 'pg_temp'/g) ?? []).length, 3);
  // La reprise n'a plus d'intervalle choisi par l'appelant.
  assert.ok(!/reprendre_analyses_orphelines_serveur\([^)]*interval/.test(MIGRATION));
  assert.ok(MIGRATION.includes("a.created_at < now() - interval '5 minutes'"));
});

/* ═════════════ RÉSERVE 2 — LE JOUR DE RÉFÉRENCE ═════════════ */

test("R2-01 (texte) : le marquage prend son jour sur la TENTATIVE, pas sur l'horloge", () => {
  const corps = MIGRATION.slice(
    MIGRATION.indexOf("create or replace function public.marquer_appel_emis_serveur"),
    MIGRATION.indexOf("create or replace function public.cloturer_analyse_photo_serveur"),
  );
  assert.ok(corps.includes("v_jour := (v_cree at time zone 'Europe/Paris')::date;"));
  assert.ok(!/v_jour\s*:=\s*\(now\(\)/.test(corps), "le jour ne doit plus venir de now()");
  // Une seule variable pour le verrou, le comptage et la tentative marquée.
  const verrou = corps.indexOf("hashtext(v_jour::text)");
  const compte = corps.indexOf("= v_jour;");
  const marque = corps.indexOf("set appel_emis = true");
  assert.ok(corps.indexOf("v_jour :=") < verrou && verrou < compte && compte < marque);
});

test("R2-02 (texte) : la route et le module ne calculent ni ne transmettent aucun jour", () => {
  assert.ok(!/p_jour|jourParisien|Europe\/Paris/.test(ROUTE));
  assert.ok(!/p_jour|jourParisien|Europe\/Paris/.test(ACCES));
});
