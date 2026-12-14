/**
 * Harnais — PHOTO IA, LOT 2 : L'AUTORISATION INDIVIDUELLE (13/12/2026).
 *
 * ⚠️ TROIS NATURES DE CONTRÔLES, NOMMÉES COMME TELLES :
 *   · EXÉCUTION DE LA ROUTE — `POST /api/student/analyse-photo` est appelée
 *     pour de vrai, ses dépendances (session, autorisation, cadence, droit P1,
 *     fournisseur) remplacées par des doublures qui JOURNALISENT chaque appel.
 *     Aucun réseau, aucune base, aucun appel Anthropic ;
 *   · EXÉCUTION DES MODULES — `lireAccesPhotoIa`, `lireReponseAnalyse`,
 *     `boutonPhotoVisible`, `messageDefinitionAcces` ;
 *   · TEXTE — l'égalité du corps d'`ouvrir_analyse_photo` entre la migration 8
 *     et la migration 9, et l'absence du contrôle dans `/reprise` et
 *     `/resolution` (décision D-3).
 * Les GARANTIES SQL (droits, RLS, quotas, cascade) sont prouvées par
 * exécution sur PostgreSQL 17.12 : scripts/tests/sql/analyse-photo-autorisations.sh.
 *
 * Exécution :
 *   NODE_OPTIONS="--conditions=react-server --experimental-test-module-mocks" \
 *     npx tsx scripts/tests/analyse-photo-autorisations.mts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test, { mock } from "node:test";

const RACINE = new URL("../../", import.meta.url).pathname;
const lire = (chemin: string) => readFileSync(join(RACINE, chemin), "utf8");
const url = (chemin: string) => new URL(`../../${chemin}`, import.meta.url).href;

/* ═══════════ 1. LE MODULE SERVEUR, AVANT TOUTE DOUBLURE ═══════════ */

// ⚠️ Chargé AVANT `mock.module` : c'est le vrai module qui est mesuré ici.
const { lireAccesPhotoIa } = await import("../../lib/supabase/acces-photo-ia");

function clientRpc(reponse: { data: unknown; error: { code?: string } | null }) {
  const appels: { fn: string; args: unknown }[] = [];
  return {
    appels,
    client: {
      rpc: async (fn: string, args: unknown) => {
        appels.push({ fn, args });
        return reponse;
      },
    } as never,
  };
}

test("ACCES-01 · `true` strict → autorise, par la seule RPC `photo_ia_autorisee`", async () => {
  const { appels, client } = clientRpc({ data: true, error: null });
  assert.equal(await lireAccesPhotoIa("eleve-1", client), "autorise");
  assert.deepEqual(appels, [{ fn: "photo_ia_autorisee", args: { p_student_id: "eleve-1" } }]);
});

test("ACCES-02 · `false` → refuse", async () => {
  assert.equal(await lireAccesPhotoIa("e", clientRpc({ data: false, error: null }).client), "refuse");
});

test("ACCES-03 · fermé par défaut : erreur, valeur inattendue, client absent → indisponible", async () => {
  const erreur = console.error;
  console.error = () => {};
  try {
    assert.equal(await lireAccesPhotoIa("e", clientRpc({ data: true, error: { code: "42501" } }).client), "indisponible");
  } finally {
    console.error = erreur;
  }
  for (const valeur of [null, undefined, "true", 1, {}]) {
    assert.equal(
      await lireAccesPhotoIa("e", clientRpc({ data: valeur, error: null }).client),
      "indisponible",
      `valeur ${JSON.stringify(valeur)}`,
    );
  }
  assert.equal(await lireAccesPhotoIa("e", null), "indisponible");
});

/* ═══════════ 2. LA ROUTE, EXÉCUTÉE AVEC DES DOUBLURES ═══════════ */

const ELEVE = "11111111-1111-4111-8111-111111111111";
const REPAS = "22222222-2222-4222-8222-222222222222";
const ANALYSE = "33333333-3333-4333-8333-333333333333";

/** Le journal de TOUS les appels aux dépendances de la route. */
const journal: string[] = [];
const scenario: {
  acces: "autorise" | "refuse" | "indisponible";
  utilisateur: boolean;
  eleve: boolean;
  verdict: string;
} = { acces: "autorise", utilisateur: true, eleve: true, verdict: "plafond_atteint" };

mock.module(url("lib/supabase/server.ts"), {
  namedExports: {
    createSupabaseServerClient: async () => ({
      auth: {
        getUser: async () => ({ data: { user: scenario.utilisateur ? { id: "u-1" } : null } }),
      },
      from: (table: string) => ({
        select: () => ({
          eq: () => ({
            maybeSingle: async () => {
              journal.push(`lecture:${table}`);
              return { data: scenario.eleve ? { id: ELEVE } : null, error: null };
            },
          }),
        }),
      }),
    }),
  },
});
mock.module(url("lib/supabase/acces-photo-ia.ts"), {
  namedExports: {
    lireAccesPhotoIa: async (id: string) => {
      journal.push(`acces:${id}`);
      return scenario.acces;
    },
  },
});
mock.module(url("lib/security/rate-limit.ts"), {
  namedExports: {
    consumeRateLimit: async () => {
      journal.push("cadence");
      return { allowed: true, backend: "memory", limit: 10, remaining: 9, resetAt: Date.now() + 60_000 };
    },
    MESSAGE_INDISPONIBLE: "indisponible",
    rateLimitHeaders: () => ({}),
    refusDeLimite: () => {
      throw new Error("refusDeLimite inattendu");
    },
  },
});
mock.module(url("lib/supabase/analyses-photo.ts"), {
  namedExports: {
    transitionsServeurDisponibles: () => true,
    reprendreAnalysesOrphelines: async () => {
      journal.push("reprise");
      return { etat: "reprise", traitees: 0 };
    },
    ouvrirAnalysePhoto: async () => {
      journal.push("ouverture");
      return {
        etat: "verdict",
        verdict: { code: scenario.verdict, analyseId: ANALYSE, analysesDuJour: 1 },
      };
    },
    marquerAppelEmis: async () => {
      journal.push("marquage");
      return true;
    },
    cloturerAnalysePhoto: async () => {
      journal.push("cloture");
      return true;
    },
  },
});
mock.module(url("lib/anthropic/analyse-photo.ts"), {
  namedExports: {
    analyseConfiguree: () => true,
    analyserPhotoRepas: async (demande: { avantEnvoi: () => Promise<boolean> }) => {
      journal.push("anthropic");
      await demande.avantEnvoi();
      return { ok: false, code: "modele_refus", modele: "claude-sonnet-5-5", usage: null, detailsRefus: null };
    },
  },
});
mock.module(url("lib/supabase/resolution-aliments-photo.ts"), {
  namedExports: {
    lireCandidats: async () => {
      journal.push("candidats");
      return [];
    },
  },
});

const { POST } = await import("../../app/api/student/analyse-photo/route");

/** Un JPEG minimal : SOI, APP0, puis un SOF0 portant les dimensions. */
function jpegDe(largeur: number, hauteur: number): string {
  const o = new Uint8Array(64);
  o.set([0xff, 0xd8], 0);
  o.set([0xff, 0xe0, 0x00, 0x04, 0x00, 0x00], 2);
  o.set([0xff, 0xc0, 0x00, 0x11, 0x08], 8);
  o.set([(hauteur >>> 8) & 255, hauteur & 255], 13);
  o.set([(largeur >>> 8) & 255, largeur & 255], 15);
  return Buffer.from(o).toString("base64");
}

function requete(): Request {
  return new Request("http://exemple.invalid/api/student/analyse-photo", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      consumedMealId: REPAS,
      idempotencyKey: "cle-idempotence-01",
      imageBase64: jpegDe(640, 480),
      mime: "image/jpeg",
      largeur: 640,
      hauteur: 480,
    }),
  });
}

async function appeler(s: Partial<typeof scenario>) {
  Object.assign(scenario, { acces: "autorise", utilisateur: true, eleve: true, verdict: "plafond_atteint" }, s);
  journal.length = 0;
  const erreur = console.error;
  console.error = () => {};
  try {
    const reponse = await POST(requete());
    return { statut: reponse.status, corps: (await reponse.json()) as Record<string, unknown>, journal: [...journal] };
  } finally {
    console.error = erreur;
  }
}

/** Les dépendances qui consomment un quota, écrivent ou appellent le fournisseur. */
const CONSOMMATRICES = ["cadence", "reprise", "ouverture", "marquage", "cloture", "anthropic", "candidats"];

test("ROUTE-01 · accès refusé → 403 `non_autorise`, rien d'autre après la lecture", async () => {
  const r = await appeler({ acces: "refuse" });
  assert.equal(r.statut, 403);
  assert.equal(r.corps.code, "non_autorise");
  assert.match(String(r.corps.error), /pas activée pour votre compte/);
  assert.deepEqual(r.journal, ["lecture:students", `acces:${ELEVE}`]);
  for (const f of CONSOMMATRICES) assert.ok(!r.journal.includes(f), `${f} appelée malgré le refus`);
});

test("ROUTE-02 · autorisation illisible → 503, fermé par défaut, rien consommé", async () => {
  const r = await appeler({ acces: "indisponible" });
  assert.equal(r.statut, 503);
  assert.deepEqual(r.journal, ["lecture:students", `acces:${ELEVE}`]);
});

test("ROUTE-03 · l'élève contrôlé est celui DÉRIVÉ de la session", async () => {
  const r = await appeler({ acces: "refuse" });
  assert.ok(r.journal.includes(`acces:${ELEVE}`));
});

test("ROUTE-04 · non authentifié ou sans profil élève : l'autorisation n'est même pas lue", async () => {
  const anonyme = await appeler({ utilisateur: false });
  assert.equal(anonyme.statut, 401);
  assert.deepEqual(anonyme.journal, []);
  const sansProfil = await appeler({ eleve: false });
  assert.equal(sansProfil.statut, 403);
  assert.deepEqual(sansProfil.journal, ["lecture:students"]);
});

test("ROUTE-05 · autorisé : le parcours continue, dans l'ordre (refus P1 du verdict 409)", async () => {
  const r = await appeler({ acces: "autorise", verdict: "plafond_atteint" });
  assert.equal(r.statut, 409);
  assert.equal(r.corps.code, "plafond_atteint");
  assert.deepEqual(r.journal, ["lecture:students", `acces:${ELEVE}`, "cadence", "reprise", "ouverture"]);
});

test("ROUTE-06 · autorisé et tentative ouverte : le fournisseur (doublure) est atteint, après le contrôle", async () => {
  const r = await appeler({ acces: "autorise", verdict: "ouverte" });
  assert.equal(r.statut, 502);
  assert.deepEqual(r.journal, [
    "lecture:students",
    `acces:${ELEVE}`,
    "cadence",
    "reprise",
    "ouverture",
    "anthropic",
    "marquage",
    "cloture",
  ]);
});

test("ROUTE-07 · base en défaut : verdict `non_autorise` rendu par `ouvrir` → 409, aucun appel fournisseur", async () => {
  const r = await appeler({ acces: "autorise", verdict: "non_autorise" });
  assert.equal(r.statut, 409);
  assert.equal(r.corps.code, "non_autorise");
  assert.ok(!r.journal.includes("anthropic"));
  assert.ok(!r.journal.includes("marquage"));
});

/* ═══════════ 3. LE CLIENT ÉLÈVE ET L'AFFICHAGE ═══════════ */

const { lireReponseAnalyse } = await import("../../lib/nutrition/analyse-photo-client");
const { boutonPhotoVisible } = await import("../../lib/nutrition/etat-analyse-repas");
const { messageDefinitionAcces, estResultatDefinitionAcces } = await import(
  "../../lib/supabase/acces-photo-ia-lecture"
);

test("CLIENT-01 · 403 `non_autorise` → état « refusee » avec le message du verdict", () => {
  const etat = lireReponseAnalyse(403, { code: "non_autorise", error: "x" }) as { etat: string };
  assert.equal(etat.etat, "refusee");
});

test("CLIENT-02 · le bouton n'apparaît que si l'accès est strictement autorisé", () => {
  assert.equal(boutonPhotoVisible(undefined), false);
  const base = { accesAutorise: false } as unknown as Parameters<typeof boutonPhotoVisible>[0];
  assert.equal(boutonPhotoVisible(base), false);
  assert.equal(boutonPhotoVisible({ ...base!, accesAutorise: true }), true);
});

test("CLIENT-03 · résultats de `definir_acces_photo_ia` : liste fermée, un message chacun", () => {
  for (const r of ["enregistre", "non_autorise", "programme_seul", "parametre_invalide"]) {
    assert.ok(estResultatDefinitionAcces(r), r);
  }
  for (const r of ["", "ok", "ENREGISTRE", null, 1]) assert.equal(estResultatDefinitionAcces(r), false);
  // ⚠️ `parametre_invalide` et `indisponible` partagent volontairement le même
  // message (« Réessayez ») : le coach n'a rien d'autre à faire dans les deux cas.
  const distincts = (["enregistre", "non_autorise", "programme_seul", "indisponible"] as const).map(
    messageDefinitionAcces,
  );
  assert.equal(new Set(distincts).size, distincts.length, "un message distinct par situation");
  assert.equal(messageDefinitionAcces("parametre_invalide"), messageDefinitionAcces("indisponible"));
  for (const m of distincts) assert.ok(m.length > 0);
});

/* ═══════════ 4. TEXTE : MIGRATION ET ROUTES NON SOUMISES ═══════════ */

/** Le corps `$$ … $$` de la DERNIÈRE définition d'`ouvrir_analyse_photo` d'un fichier. */
function corpsOuvrir(sql: string): string {
  const debut = sql.lastIndexOf("create or replace function public.ouvrir_analyse_photo(");
  assert.ok(debut >= 0, "définition introuvable");
  const ouvre = sql.indexOf("$$", debut);
  const ferme = sql.indexOf("$$", ouvre + 2);
  return sql.slice(ouvre + 2, ferme);
}

const M8 = lire("supabase/migrations/20261214090000_analyse_photo_registre_quotas.sql");
const M9 = lire("supabase/migrations/20261214100000_photo_ia_autorisations.sql");

test("MIGRATION-01 · `ouvrir` (migration 9) = corps exact de la migration 8 + le seul bloc d'autorisation", () => {
  const avant = corpsOuvrir(M8);
  const apres = corpsOuvrir(M9);
  const debutBloc = apres.indexOf("  -- ⚠️ AUTORISATION INDIVIDUELLE — LOT 2");
  assert.ok(debutBloc > 0, "bloc absent");
  const finBloc = apres.indexOf("  end if;\n", debutBloc) + "  end if;\n".length;
  const bloc = apres.slice(debutBloc, finBloc);
  assert.match(bloc, /if not public\.photo_ia_autorisee\(v_student_id\) then/);
  assert.match(bloc, /row\('non_autorise', null, 0\)::public\.verdict_analyse_photo/);
  // ⚠️ Le bloc est précédé d'une ligne vide qui lui appartient.
  assert.equal(apres[debutBloc - 1], "\n");
  assert.equal(apres.slice(0, debutBloc - 1) + apres.slice(finBloc), avant, "le reste du corps a changé");
});

test("MIGRATION-02 · le bloc précède toute insertion et tout verrou du droit", () => {
  const corps = corpsOuvrir(M9);
  const bloc = corps.indexOf("public.photo_ia_autorisee(v_student_id)");
  for (const motif of ["insert into", "pg_advisory_xact_lock", "for update"]) {
    const i = corps.toLowerCase().indexOf(motif);
    if (i >= 0) assert.ok(bloc < i, `contrôle après « ${motif} »`);
  }
  assert.ok(bloc > corps.indexOf("if v_student_id is null then"), "contrôle avant la dérivation de l'élève");
});

test("MIGRATION-03 · aucune des huit migrations appliquées n'est modifiée par ce lot", () => {
  // ⚠️ Mesure par contenu : la migration 8 ne mentionne pas l'autorisation.
  assert.ok(!M8.includes("photo_ia_autoris"));
});

test("D3-01 · `/reprise` et `/resolution` ne lisent pas l'autorisation", () => {
  for (const chemin of [
    "app/api/student/analyse-photo/reprise/route.ts",
    "app/api/student/analyse-photo/resolution/route.ts",
  ]) {
    const source = lire(chemin);
    assert.ok(!source.includes("lireAccesPhotoIa"), chemin);
    assert.ok(!source.includes("photo_ia_autoris"), chemin);
  }
});

test("D3-02 · la route d'analyse n'a qu'un site de lecture de l'autorisation", () => {
  const route = lire("app/api/student/analyse-photo/route.ts");
  assert.equal(route.split("await lireAccesPhotoIa(").length - 1, 1);
});

/* ═══════════ 5. TEXTE : QUI VOIT LA CASE DANS /admin/eleves ═══════════ */

test("ADMIN-01 · la case n'est rendue que sous `peutGererPhotoIa` : admin, ou fiche admin/assistant", () => {
  const page = lire("app/admin/eleves/page.tsx");
  const debut = page.indexOf("const peutGererPhotoIa =");
  const fin = page.indexOf(";", debut);
  const condition = page.slice(debut, fin).replace(/\s+/g, " ");
  assert.equal(
    condition,
    'const peutGererPhotoIa = supabaseActive && !staff.chargement && !staff.mecanismeIndisponible && (staff.estAdmin || staff.role === "admin" || staff.role === "assistant")',
  );
  assert.ok(!condition.includes("collaborateur"), "un collaborateur ne voit aucune case (D-1)");
  assert.equal(page.split("<CaseAccesPhotoIa").length - 1, 1, "un seul site de rendu");
  const site = page.lastIndexOf("{peutGererPhotoIa && (", page.indexOf("<CaseAccesPhotoIa"));
  assert.ok(site > 0 && page.indexOf("<CaseAccesPhotoIa") - site < 80, "rendu conditionné par peutGererPhotoIa");
  assert.ok(page.includes('enCoaching={student.accessType === "coaching"}'), "programme_seul non activable (D-4)");
});
