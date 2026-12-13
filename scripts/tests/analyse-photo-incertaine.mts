/**
 * DERNIÈRE CORRECTION P3 — L'ÉLÈVE N'ABANDONNE PLUS UNE TENTATIVE INCERTAINE
 * (12/12/2026).
 *
 * ⚠️ DEUX NATURES DE CONTRÔLES, NOMMÉES COMME TELLES :
 *   · EXÉCUTION — module des verdicts, schéma du corps, lecture bornée du
 *     corps, appel serveur sans clé, état d'écran, contrat des codes ;
 *   · TEXTE — câblage des routes et contenu de la migration, sur le code
 *     dépouillé de ses commentaires.
 * Les GARANTIES SQL (droits, preuve `appel_emis`, idempotence, historique,
 * compteur intact) sont prouvées par exécution sur PostgreSQL 17.12 dans
 * `scripts/tests/sql/analyse-photo-banc-final.sh` (section X). L'écran
 * (fermeture, remontage, absence d'appel fournisseur) l'est dans Chromium par
 * `analyse-photo-b04-navigateur.mts`.
 *
 * Exécution : NODE_OPTIONS="--conditions=react-server" npx tsx …
 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

import { lireCorpsJsonBorne } from "../../lib/api/lire-corps-borne";
import { resolutionIncertainePayloadSchema } from "../../lib/api/schemas/analyse-photo";
import {
  CODES_ECHEC_ANALYSE,
  etatFournisseur,
  statutPourEchec,
} from "../../lib/nutrition/analyse-photo-contrat";
import { transitionAutorisee } from "../../lib/nutrition/droit-analyse";
import {
  etapeInitiale,
  etatDepuisLignes,
  lancementAutorise,
} from "../../lib/nutrition/etat-analyse-repas";
import {
  estVerdictResolution,
  libereLeRepas,
  messageResolution,
  VERDICTS_RESOLUTION,
} from "../../lib/nutrition/resolution-incertaine";
import { resoudreAnalyseIncertaine } from "../../lib/supabase/analyses-photo";

const RACINE = new URL("../../", import.meta.url).pathname;
const lire = (chemin: string) => readFileSync(join(RACINE, chemin), "utf8");
function sansCommentaires(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .split("\n")
    .filter((l) => !l.trim().startsWith("//"))
    .join("\n");
}
const sqlSansCommentaires = (s: string) =>
  s.split("\n").filter((l) => !l.trim().startsWith("--")).join("\n");
function fichiersCode(dossier: string): string[] {
  const sortie: string[] = [];
  for (const nom of readdirSync(join(RACINE, dossier))) {
    const chemin = join(dossier, nom);
    if (statSync(join(RACINE, chemin)).isDirectory()) sortie.push(...fichiersCode(chemin));
    else if (/\.(ts|tsx)$/.test(nom)) sortie.push(chemin);
  }
  return sortie;
}
const CODE_APPLI = ["app", "components", "hooks", "lib", "types"].flatMap(fichiersCode);
const MIGRATION = sqlSansCommentaires(
  lire("supabase/migrations/20261212090000_analyse_photo_resolution_incertaine.sql"),
);
const ROUTE_RESOLUTION = sansCommentaires(lire("app/api/student/analyse-photo/resolution/route.ts"));
const ROUTE_ANALYSE = sansCommentaires(lire("app/api/student/analyse-photo/route.ts"));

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

/* ═════════════ 1. LE MÉCANISME D'ABANDON A DISPARU ═════════════ */

test("I-01 (texte) : aucun chemin d'abandon dans le code de l'application", () => {
  const porteurs = CODE_APPLI.filter((f) =>
    /abandonner_analyse_incertaine|abandonnerAnalyseIncertaine|onAbandonner|abandonner-analyse|incertaine_abandonnee/.test(
      sansCommentaires(lire(f)),
    ),
  );
  assert.deepEqual(porteurs, []);
  assert.ok(CODE_APPLI.length > 50, "contre-contrôle : les fichiers ont bien été lus");
});

test("I-02 (texte) : la migration supprime l'abandon et ne l'accorde à personne", () => {
  assert.ok(MIGRATION.includes("drop function if exists public.abandonner_analyse_incertaine(uuid);"));
  assert.ok(!/create (or replace )?function public\.abandonner/.test(MIGRATION));
});

/* ═════════════ 2. LA RÉSOLUTION SERVEUR, SUR PREUVE ═════════════ */

test("I-03 (exécution) : les verdicts de l'écran sont exactement ceux de la base", () => {
  const contrainte = MIGRATION.slice(MIGRATION.indexOf("check (verdict in ("));
  const enBase = [...contrainte.slice(0, contrainte.indexOf("))")).matchAll(/'([a-z_]+)'/g)].map((m) => m[1]);
  // `introuvable` n'est jamais journalisé (aucune ligne à référencer).
  assert.deepEqual([...enBase].sort(), VERDICTS_RESOLUTION.filter((v) => v !== "introuvable").sort());
  for (const v of VERDICTS_RESOLUTION) {
    assert.ok(estVerdictResolution(v));
    assert.ok(messageResolution(v).length > 10);
  }
  for (const faux of ["", "resolue", "abandonnee", null, 1, {}]) assert.equal(estVerdictResolution(faux), false);
});

test("I-04 (exécution) : UN SEUL verdict libère le repas, celui qui repose sur la preuve", () => {
  const liberants = VERDICTS_RESOLUTION.filter((v) => libereLeRepas(v));
  assert.deepEqual(liberants, ["resolue_non_emis"]);
});

test("I-05 (exécution) : le code d'échec de la résolution est un échec CERTAIN, et l'abandon n'existe plus", () => {
  assert.ok(!(CODES_ECHEC_ANALYSE as readonly string[]).includes("incertaine_abandonnee"));
  assert.equal(etatFournisseur("incertaine_resolue_non_emis"), "non_emis");
  assert.equal(statutPourEchec("incertaine_resolue_non_emis"), "failed");
  // Une issue inconnue reste incertaine : elle ne devient pas un échec.
  assert.equal(statutPourEchec("fournisseur_etat_inconnu"), "uncertain");
  // La transition existe — pour le serveur seul, sur preuve.
  assert.equal(transitionAutorisee("uncertain", "failed"), true);
  assert.equal(transitionAutorisee("uncertain", "running"), false);
  assert.equal(transitionAutorisee("uncertain", "succeeded"), false);
});

test("I-06 (texte) : la fonction ne libère que sur `appel_emis = false`, verrouille, journalise, ne touche à aucun compteur", () => {
  const corps = MIGRATION.slice(MIGRATION.indexOf("create or replace function public.resoudre_analyse_incertaine_serveur"));
  assert.ok(corps.includes("for update;"));
  assert.ok(corps.includes("if v_analyse.appel_emis then"));
  assert.ok(corps.includes("v_verdict := 'refusee_appel_emis';"));
  const maj = corps.slice(corps.indexOf("update public.meal_photo_analyses"), corps.indexOf("v_verdict := 'resolue_non_emis';"));
  assert.ok(maj.includes("and not a.appel_emis"), "le garde est répété dans l'UPDATE");
  assert.ok(!/set[\s\S]*appel_emis\s*=/.test(maj), "appel_emis n'est jamais écrit");
  assert.ok(!/created_at\s*=/.test(corps), "created_at n'est jamais écrit");
  assert.ok(corps.includes("insert into public.meal_photo_analysis_resolutions"));
  assert.ok(!/delete from/.test(corps), "rien n'est supprimé");
});

test("I-07 (texte) : droits — serveur seul pour la fonction, aucun droit client sur le journal", () => {
  const sig = "public.resoudre_analyse_incertaine_serveur(uuid, uuid)";
  for (const role of ["public", "anon", "authenticated"]) {
    assert.ok(MIGRATION.includes(`revoke all on function ${sig} from ${role};`), role);
    assert.ok(MIGRATION.includes(`revoke all on table public.meal_photo_analysis_resolutions from ${role};`), role);
  }
  assert.ok(MIGRATION.includes(`grant execute on function ${sig} to service_role;`));
  assert.ok(!/grant [a-z, ]+ on (table|function) [^;]+ to (anon|authenticated)/.test(MIGRATION));
  assert.ok(MIGRATION.includes("alter table public.meal_photo_analysis_resolutions enable row level security;"));
});

/* ═════════════ 3. LA ROUTE DE VÉRIFICATION ═════════════ */

test("I-08 (exécution) : le corps n'accepte qu'un identifiant d'analyse, jamais un élève", () => {
  const ok = resolutionIncertainePayloadSchema.safeParse({ analyseId: "11111111-1111-4111-8111-111111111111" });
  assert.equal(ok.success, true);
  for (const mauvais of [
    {},
    { analyseId: "pas-un-uuid" },
    { analyseId: "11111111-1111-4111-8111-111111111111", studentId: "22222222-2222-4222-8222-222222222222" },
    { analyseId: "11111111-1111-4111-8111-111111111111", statut: "failed" },
  ]) {
    assert.equal(resolutionIncertainePayloadSchema.safeParse(mauvais).success, false, JSON.stringify(mauvais));
  }
});

test("I-09 (exécution) : le corps est lu sous borne RÉELLE, pas sur `content-length`", async () => {
  const flux = (octets: number) =>
    new ReadableStream<Uint8Array>({
      start(c) {
        c.enqueue(new TextEncoder().encode(`{"analyseId":"${"x".repeat(octets)}"}`));
        c.close();
      },
    });
  // Pas d'en-tête de taille : seul le comptage des octets peut refuser.
  const gros = new Request("http://exemple.invalid/", { method: "POST", body: flux(5000), duplex: "half" } as RequestInit);
  assert.equal(await lireCorpsJsonBorne(gros, 1024), "trop_volumineux");
  const petit = new Request("http://exemple.invalid/", { method: "POST", body: '{"analyseId":"a"}' });
  assert.deepEqual(await lireCorpsJsonBorne(petit, 1024), { analyseId: "a" });
  const casse = new Request("http://exemple.invalid/", { method: "POST", body: "{pas du json" });
  assert.equal(await lireCorpsJsonBorne(casse, 1024), "illisible");
});

test("I-10 (exécution) : sans clé serveur, la résolution est `indisponible` — jamais un verdict deviné", async () => {
  await avecEnv({ NEXT_PUBLIC_SUPABASE_URL: undefined, SUPABASE_SERVICE_ROLE_KEY: undefined }, async () => {
    assert.equal(await resoudreAnalyseIncertaine("e", "a"), "indisponible");
  });
});

test("I-11 (texte) : la route authentifie, dérive l'élève, borne la cadence, n'appelle aucun fournisseur", () => {
  const r = ROUTE_RESOLUTION;
  const auth = r.indexOf("supabase.auth.getUser()");
  const corps = r.indexOf("lireCorpsJsonBorne(request");
  const cadence = r.indexOf("consumeRateLimit(eleveId, ANALYSE_PHOTO_RESOLUTION_ELEVE)");
  const garde = r.indexOf("if (!transitionsServeurDisponibles())");
  const resolution = r.indexOf("resoudreAnalyseIncertaine(eleveId, verdictSchema.data.analyseId)");
  assert.ok(auth > 0 && auth < corps && corps < cadence && cadence < garde && garde < resolution);
  assert.ok(r.includes("const eleveId: string = studentRow.id;"));
  assert.ok(!/anthropic|analyserPhotoRepas|ANTHROPIC_API_KEY|fetch\(/.test(r), "aucun fournisseur");
  assert.ok(r.includes("refusDeLimite(decision"));
  assert.ok(!/status: 429/.test(r));
});

/* ═════════════ 4. L'ÉCRAN ET LES ÉCHECS CERTAINS ═════════════ */

test("I-12 (exécution) : une tentative incertaine n'autorise jamais un lancement, marquée ou non", () => {
  for (const appelEmis of [true, false]) {
    const e = etatDepuisLignes(
      [{ id: "u", consumedMealId: "r", statut: "uncertain", errorCode: "x", result: null, creeeLe: "2026-12-12T10:00:00Z", appelEmis }],
      new Set(),
    );
    assert.equal(lancementAutorise(e), false, `appelEmis=${appelEmis}`);
    assert.equal(etapeInitiale(e), "incertaine");
    assert.equal(e.statut === "uncertain" && e.appelEmis, appelEmis);
  }
});

test("I-13 (texte) : une exception AVANT tout marquage est un échec certain, pas une incertitude", () => {
  const corps = ROUTE_ANALYSE.slice(ROUTE_ANALYSE.indexOf("export async function POST"));
  const tente = corps.indexOf("marquageTente = true;");
  const marque = corps.indexOf("await marquerAppelEmis(eleveId, analyseId)");
  assert.ok(tente > 0 && tente < marque, "le drapeau est posé AVANT l'appel de marquage");
  const filet = corps.slice(corps.indexOf("} catch (erreur) {"));
  const certain = filet.indexOf("if (!marquageTente) {");
  const incertain = filet.indexOf('statut: "uncertain"');
  assert.ok(certain > 0 && certain < incertain);
  const branche = filet.slice(certain, incertain);
  assert.ok(branche.includes('statut: "failed"') && branche.includes('errorCode: "appel_non_emis"'));
});
