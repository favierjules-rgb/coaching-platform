/**
 * P3 — RÉSERVES DE L'AUDIT INDÉPENDANT FINAL (12/12/2026) : R-1 À R-5.
 *
 * Source : `docs/audit-independant-final-p3.md`. Chaque réserve est éprouvée
 * PAR EXÉCUTION quand le code peut tourner hors de Next, par lecture du
 * texte sinon — et chaque test dit lequel des deux il fait.
 *
 *   · R-1 — refus du modèle sur HTTP 200 : interprétation, contrat, appel
 *     réel avec `fetch` injecté (aucune relance), transmission à la clôture ;
 *   · R-2 — `avantEnvoi` obligatoire : garde d'exécution mesurée par un
 *     `fetch` qui compte, et contrôle de TYPE par `@ts-expect-error` (que
 *     `npx tsc --noEmit` vérifie : si le champ redevenait optionnel, la
 *     directive deviendrait inutile et la compilation échouerait) ;
 *   · R-3 — droits du journal : texte de la migration (l'exécution est dans
 *     `scripts/tests/sql/analyse-photo-banc-final.sh`, section Y) ;
 *   · R-4 — clé de service présente mais invalide : la couche serveur est
 *     EXÉCUTÉE contre un PostgREST simulé (un `fetch` global qui rend 401) ;
 *   · R-5 — reprise sur « Actualiser » : texte de la route (l'écran est
 *     éprouvé dans Chromium par `analyse-photo-b04-navigateur.mts`, B04N-25 à
 *     B04N-27 ; les règles SQL par le banc PostgreSQL).
 *
 * ⚠️ AUCUN RÉSEAU : le `fetch` du fournisseur est injecté, celui de Supabase
 * est remplacé le temps d'un test et rendu ensuite. Aucune clé réelle.
 *
 * Exécution : NODE_OPTIONS="--conditions=react-server" npx tsx …
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

import { analyserPhotoRepas, type DemandeAnalyse } from "../../lib/anthropic/analyse-photo";
import {
  etatFournisseur,
  messageEchecAnalyse,
  statutPourEchec,
} from "../../lib/nutrition/analyse-photo-contrat";
import { lireReponseAnalyse } from "../../lib/nutrition/analyse-photo-client";
import {
  detailsRefusJsonb,
  EXPLICATION_REFUS_MAX,
  interpreterReponseFournisseur,
} from "../../lib/nutrition/analyse-photo-fournisseur";
import {
  cloturerAnalysePhoto,
  marquerAppelEmis,
  reprendreAnalysesOrphelines,
  transitionsServeurDisponibles,
} from "../../lib/supabase/analyses-photo";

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

const ROUTE = sansCommentaires(lire("app/api/student/analyse-photo/route.ts"));
const CORPS_POST = ROUTE.slice(ROUTE.indexOf("export async function POST"));
/** Le seul corps de `POST`, sans les fonctions utilitaires qui le suivent. */
const POST_SEUL = CORPS_POST.slice(0, CORPS_POST.indexOf("\nasync function lireCorpsBorne"));
const ROUTE_REPRISE_BRUTE = lire("app/api/student/analyse-photo/reprise/route.ts");
const ROUTE_REPRISE = sansCommentaires(ROUTE_REPRISE_BRUTE);
const MODULE_APPEL = sansCommentaires(lire("lib/anthropic/analyse-photo.ts"));
const CONTRAT_BRUT = lire("lib/nutrition/analyse-photo-contrat.ts");
const MIGRATION_R = sqlSansCommentaires(
  lire("supabase/migrations/20261213090000_analyse_photo_reserves_audit_final.sql"),
);
const REGLES = lire("lib/security/rules.ts");

/** Environnement modifié le temps d'un corps, rendu quoi qu'il arrive. */
async function avecEnv<T>(
  valeurs: Readonly<Record<string, string | undefined>>,
  corps: () => Promise<T> | T,
): Promise<T> {
  const anciens = new Map<string, string | undefined>();
  for (const [nom, valeur] of Object.entries(valeurs)) {
    anciens.set(nom, process.env[nom]);
    if (valeur === undefined) delete process.env[nom];
    else process.env[nom] = valeur;
  }
  try {
    return await corps();
  } finally {
    for (const [nom, valeur] of anciens) {
      if (valeur === undefined) delete process.env[nom];
      else process.env[nom] = valeur;
    }
  }
}

const DEMANDE = {
  imageBase64: Buffer.from([0xff, 0xd8, 0xff, 0xe0]).toString("base64"),
  mime: "image/jpeg",
  largeur: 800,
  hauteur: 600,
} as const;

const DETAILS_DOCUMENTES = {
  type: "refusal",
  category: "bio",
  explanation: "Cette demande ne peut pas être traitée.",
  fallback_credit_token: "jeton-de-credit-factice",
};

/** Une réponse de refus conforme à la documentation relevée le 12/12/2026. */
function corpsRefus(stopDetails: unknown = DETAILS_DOCUMENTES) {
  return {
    id: "msg_factice",
    type: "message",
    role: "assistant",
    model: "claude-sonnet-5-5",
    content: [],
    stop_reason: "refusal",
    stop_details: stopDetails,
    usage: { input_tokens: 1800, output_tokens: 0 },
  };
}

/** Un `fetch` fournisseur qui compte ses appels et rend `reponse`. */
function fetchFournisseur(statut: number, corps: unknown) {
  const etat = { appels: 0 };
  const impl = (async () => {
    etat.appels += 1;
    return new Response(JSON.stringify(corps), { status: statut });
  }) as unknown as typeof fetch;
  return { etat, impl };
}

/* ═════════════════════ R-1 — REFUS DU MODÈLE SUR HTTP 200 ═════════════════════ */

test("R1-01 (exécution) : HTTP 200 + refusal → `modele_refus`, usage et stop_details conservés", () => {
  const r = interpreterReponseFournisseur(200, corpsRefus());
  assert.equal(r.ok, false);
  if (r.ok) return;
  assert.equal(r.code, "modele_refus");
  assert.deepEqual(r.usage, { jetonsEntree: 1800, jetonsSortie: 0 });
  assert.deepEqual(r.detailsRefus, {
    type: "refusal",
    categorie: "bio",
    explication: "Cette demande ne peut pas être traitée.",
  });
  // ⚠️ Le jeton de crédit n'est ni lu ni conservé.
  assert.ok(!JSON.stringify(r).includes("jeton-de-credit-factice"));
});

test("R1-02 (exécution) : stop_details absent, null, tableau ou catégorie null — le code reste `modele_refus`", () => {
  const sansChamp: Record<string, unknown> = { ...corpsRefus() };
  delete sansChamp.stop_details;
  const absent = interpreterReponseFournisseur(200, sansChamp);
  assert.equal(absent.ok === false && absent.code, "modele_refus", "champ absent");
  assert.equal(absent.ok === false && absent.detailsRefus, null, "champ absent");
  for (const details of [null, ["refusal"], "refusal"]) {
    const r = interpreterReponseFournisseur(200, corpsRefus(details));
    assert.equal(r.ok === false && r.code, "modele_refus", JSON.stringify(details));
    assert.equal(r.ok === false && r.detailsRefus, null, JSON.stringify(details));
  }
  const nul = interpreterReponseFournisseur(200, corpsRefus({ type: "refusal", category: null, explanation: null }));
  assert.deepEqual(nul.ok === false && nul.detailsRefus, { type: "refusal", categorie: null, explication: null });
});

test("R1-03 (exécution) : l'explication est bornée", () => {
  const longue = "x".repeat(EXPLICATION_REFUS_MAX + 500);
  const r = interpreterReponseFournisseur(200, corpsRefus({ type: "refusal", category: "cyber", explanation: longue }));
  assert.equal(r.ok === false && r.detailsRefus?.explication?.length, EXPLICATION_REFUS_MAX);
});

test("R1-04 (exécution) : le refus du modèle est INCERTAIN ; le rejet 4xx reste certain", () => {
  assert.equal(etatFournisseur("modele_refus"), "inconnu");
  assert.equal(statutPourEchec("modele_refus"), "uncertain");
  // Le 4xx n'est pas touché par cette réserve (hypothèse « non facturé » à confirmer).
  assert.equal(statutPourEchec("fournisseur_refus"), "failed");
  assert.equal(statutPourEchec("fournisseur_cadence"), "failed");
  const message = messageEchecAnalyse("modele_refus");
  assert.ok(!/réessayez|relancer/i.test(message), "aucune invitation à relancer");
  assert.ok(/ne peut plus être analysé par photo/.test(message));
  assert.ok(!/anthropic|claude|json|http|token|api|refusal|stop/i.test(message), message);
});

test("R1-05 (exécution) : un refus du modèle n'est JAMAIS relancé — un marquage, un `fetch`", async () => {
  await avecEnv({ ANTHROPIC_API_KEY: "clef-factice-de-test", ANTHROPIC_MODEL_ANALYSE_PHOTO: undefined }, async () => {
    const { etat, impl } = fetchFournisseur(200, corpsRefus());
    let marquages = 0;
    const r = await analyserPhotoRepas({
      ...DEMANDE,
      fetchImpl: impl,
      avantEnvoi: async () => {
        marquages += 1;
        return true;
      },
    });
    assert.equal(marquages, 1);
    assert.equal(etat.appels, 1, "un seul envoi : aucune relance automatique");
    assert.equal(r.ok, false);
    if (r.ok) return;
    assert.equal(r.code, "modele_refus");
    assert.deepEqual(r.usage, { jetonsEntree: 1800, jetonsSortie: 0 });
    assert.equal(r.detailsRefus?.categorie, "bio");
  });
});

test("R1-06 (exécution) : la forme écrite en base reprend les clés du fournisseur, et elles seules", () => {
  const jsonb = detailsRefusJsonb({ type: "refusal", categorie: "frontier_llm", explication: "non" });
  assert.deepEqual(Object.keys(jsonb), ["type", "category", "explanation"]);
  assert.deepEqual(jsonb, { type: "refusal", category: "frontier_llm", explanation: "non" });
});

test("R1-07 (texte) : la route transmet stop_details à la clôture et n'appelle le fournisseur qu'une fois", () => {
  const blocEchec = CORPS_POST.slice(CORPS_POST.indexOf("const statut = statutPourEchec(appel.code);"));
  const cloture = blocEchec.slice(0, blocEchec.indexOf("});"));
  assert.ok(cloture.includes("detailsRefus: appel.detailsRefus === null ? null : detailsRefusJsonb(appel.detailsRefus)"));
  assert.ok(cloture.includes("usage: appel.usage === null ? null"), "l'usage d'un échec est conservé");
  assert.equal(CORPS_POST.split("analyserPhotoRepas(").length - 1, 1, "un seul site d'appel");
  assert.ok(POST_SEUL.length > 0 && POST_SEUL.length < CORPS_POST.length);
  assert.ok(!/for \(|while \(/.test(POST_SEUL.slice(POST_SEUL.indexOf("await analyserPhotoRepas({"))),
    "aucune boucle autour ni après l'appel");
});

test("R1-08 (texte) : le contrat ne dit plus qu'un refus n'est jamais facturé", () => {
  const debut = CONTRAT_BRUT.indexOf(" *   · `refus_certain`");
  const fin = CONTRAT_BRUT.indexOf(" *   · `inconnu`", debut);
  assert.ok(debut > 0 && fin > debut);
  const puce = CONTRAT_BRUT.slice(debut, fin);
  assert.ok(!/rien ne sera facturé/.test(puce), puce);
  assert.ok(!/refus explicite/.test(puce), "le refus du modèle n'est plus rangé ici");
});

test("R1-09 (exécution) : la clôture transmet `p_details_refus` à la base", async () => {
  await avecPostgrest(() => new Response("true", { status: 200, headers: { "content-type": "application/json" } }), async (requetes) => {
    const details = { type: "refusal", category: "bio", explanation: "non" };
    const ok = await cloturerAnalysePhoto({
      studentId: "e",
      analyseId: "a",
      statut: "uncertain",
      errorCode: "modele_refus",
      usage: { model: "claude-sonnet-5-5", input_tokens: 1800, output_tokens: 0 },
      detailsRefus: details,
    });
    assert.equal(ok, true);
    assert.equal(requetes.length, 1);
    assert.ok(requetes[0].url.endsWith("/rest/v1/rpc/cloturer_analyse_photo_serveur"), requetes[0].url);
    const corps = JSON.parse(requetes[0].corps) as Record<string, unknown>;
    assert.deepEqual(corps.p_details_refus, details);
    assert.equal(corps.p_error_code, "modele_refus");
    assert.equal(corps.p_status, "uncertain");
  });
});

test("R1-10 (exécution) : l'écran lit la réponse d'un refus comme INCERTAINE, jamais comme un échec à relancer", () => {
  const lue = lireReponseAnalyse(502, {
    etat: "incertaine",
    code: "modele_refus",
    analyseId: "a",
    error: messageEchecAnalyse("modele_refus"),
  });
  assert.equal(lue.etat, "incertaine");
  assert.equal(lue.etat === "incertaine" && lue.message, messageEchecAnalyse("modele_refus"));
});

/* ═════════════════════ R-2 — MARQUAGE PRÉALABLE OBLIGATOIRE ═════════════════════ */

test("R2-01 (exécution) : sans `avantEnvoi`, rien ne part", async () => {
  await avecEnv({ ANTHROPIC_API_KEY: "clef-factice-de-test", ANTHROPIC_MODEL_ANALYSE_PHOTO: undefined }, async () => {
    for (const [nom, valeur] of [
      ["absent", undefined],
      ["null", null],
      ["booléen true", true],
      ["chaîne", "oui"],
    ] as const) {
      const { etat, impl } = fetchFournisseur(200, corpsRefus());
      const demande = { ...DEMANDE, fetchImpl: impl, avantEnvoi: valeur } as unknown as DemandeAnalyse;
      const r = await analyserPhotoRepas(demande);
      assert.equal(etat.appels, 0, `${nom} : aucun fetch`);
      assert.equal(r.ok === false && r.code, "appel_non_emis", nom);
    }
  });
});

test("R2-01b (exécution) : la garde agit AVANT toute lecture de configuration", async () => {
  /*
   * ⚠️ MESURE D'ORDRE PAR EXÉCUTION. Sans clé configurée et sans
   * `avantEnvoi`, la garde rend `appel_non_emis` ; si elle était retirée ou
   * déplacée après la lecture de la clé, la fonction rendrait
   * `configuration_absente`. (Contre-épreuve du 12/12/2026 : sans la garde,
   * R2-01 seul restait vert, l'exception de l'appel à `undefined` étant
   * rattrapée — ce test-ci rougit.)
   */
  await avecEnv({ ANTHROPIC_API_KEY: undefined, ANTHROPIC_MODEL_ANALYSE_PHOTO: undefined }, async () => {
    const { etat, impl } = fetchFournisseur(200, corpsRefus());
    const r = await analyserPhotoRepas({ ...DEMANDE, fetchImpl: impl } as unknown as DemandeAnalyse);
    assert.equal(r.ok === false && r.code, "appel_non_emis");
    assert.equal(etat.appels, 0);
  });
});

test("R2-02 (exécution) : seul `true` strict autorise l'envoi", async () => {
  await avecEnv({ ANTHROPIC_API_KEY: "clef-factice-de-test", ANTHROPIC_MODEL_ANALYSE_PHOTO: undefined }, async () => {
    for (const rendu of [1, "true", {}, [], "oui"]) {
      const { etat, impl } = fetchFournisseur(200, corpsRefus());
      const r = await analyserPhotoRepas({
        ...DEMANDE,
        fetchImpl: impl,
        avantEnvoi: (async () => rendu) as unknown as () => Promise<boolean>,
      });
      assert.equal(etat.appels, 0, `${JSON.stringify(rendu)} : aucun fetch`);
      assert.equal(r.ok === false && r.code, "appel_non_emis");
    }
    const { etat, impl } = fetchFournisseur(200, corpsRefus());
    await analyserPhotoRepas({ ...DEMANDE, fetchImpl: impl, avantEnvoi: async () => true });
    assert.equal(etat.appels, 1, "`true` : un envoi");
  });
});

/**
 * R2-03 (type) — jamais exécutée : seule la compilation compte.
 *
 * ⚠️ SI `avantEnvoi` REDEVENAIT OPTIONNEL, la directive `@ts-expect-error`
 * ne masquerait plus aucune erreur et `npx tsc --noEmit` échouerait sur
 * « Unused '@ts-expect-error' directive ». Contre-épreuve faite le 12/12/2026.
 */
export function controleDeTypeR2(): Promise<unknown> {
  // @ts-expect-error — `avantEnvoi` est obligatoire (réserve R-2).
  return analyserPhotoRepas({ ...DEMANDE });
}

test("R2-04 (texte) : la garde précède la lecture de la clé et la construction du corps", () => {
  const garde = MODULE_APPEL.indexOf('if (typeof demande.avantEnvoi !== "function")');
  const cle = MODULE_APPEL.indexOf("const cle = process.env.ANTHROPIC_API_KEY;", MODULE_APPEL.indexOf("export async function analyserPhotoRepas"));
  const corps = MODULE_APPEL.indexOf("const corps = JSON.stringify(");
  const envoi = MODULE_APPEL.indexOf("await executer(POINT_ENTREE");
  assert.ok(garde > 0 && cle > 0 && corps > 0 && envoi > 0);
  assert.ok(garde < cle && cle < corps && corps < envoi);
  assert.ok(MODULE_APPEL.includes("if (autorise !== true)"));
  assert.ok(!MODULE_APPEL.includes("demande.avantEnvoi !== undefined"), "plus de branche « sans marquage »");
});

/* ═════════════════════ R-3 — JOURNAL DES RÉSOLUTIONS ═════════════════════ */

test("R3F-01 (texte) : service_role ne garde que `select` sur le journal", () => {
  assert.ok(
    /revoke insert, update, delete, truncate, references, trigger\s+on table public\.meal_photo_analysis_resolutions from service_role;/.test(MIGRATION_R),
  );
  assert.ok(MIGRATION_R.includes("grant select on table public.meal_photo_analysis_resolutions to service_role;"));
  assert.ok(!/grant[^;]*(insert|update|delete|truncate)[^;]*meal_photo_analysis_resolutions/i.test(MIGRATION_R));
});

test("R3F-02 (texte) : le commentaire de table ne promet pas d'immutabilité", () => {
  const debut = MIGRATION_R.indexOf("comment on table public.meal_photo_analysis_resolutions is");
  const commentaire = MIGRATION_R.slice(debut, MIGRATION_R.indexOf("';", debut));
  assert.ok(commentaire.includes("NON IMMUABLE"));
  assert.ok(commentaire.includes("on delete cascade"));
  assert.ok(!/append-only,|journal append-only/i.test(commentaire.replace("« append-only »", "")));
});

/* ═════════════════════ R-4 — CLÉ DE SERVICE INVALIDE ═════════════════════ */

interface RequeteVue {
  readonly url: string;
  readonly corps: string;
}

/** Remplace le `fetch` global par un PostgREST simulé, le temps d'un corps. */
async function avecPostgrest(
  repondre: (url: string) => Response,
  corps: (requetes: RequeteVue[]) => Promise<void>,
): Promise<void> {
  const original = globalThis.fetch;
  const requetes: RequeteVue[] = [];
  globalThis.fetch = (async (entree: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof entree === "string" ? entree : entree instanceof URL ? entree.href : entree.url;
    requetes.push({ url, corps: typeof init?.body === "string" ? init.body : "" });
    return repondre(url);
  }) as typeof fetch;
  try {
    await avecEnv(
      { NEXT_PUBLIC_SUPABASE_URL: "https://exemple.invalid", SUPABASE_SERVICE_ROLE_KEY: "clef-factice-invalide" },
      () => corps(requetes),
    );
  } finally {
    globalThis.fetch = original;
  }
}

const reponse401 = () =>
  new Response(JSON.stringify({ code: "PGRST301", message: "JWT invalide (simulé)" }), {
    status: 401,
    headers: { "content-type": "application/json" },
  });

test("R4-01 (exécution) : clé présente mais invalide — le prédicat passe, la reprise le DIT", async () => {
  await avecPostgrest(reponse401, async (requetes) => {
    assert.equal(transitionsServeurDisponibles(), true, "présence ≠ validité : c'est la faille mesurée");
    assert.deepEqual(await reprendreAnalysesOrphelines("e"), { etat: "indisponible" });
    assert.equal(await cloturerAnalysePhoto({ studentId: "e", analyseId: "a", statut: "failed", errorCode: "appel_non_emis" }), false);
    assert.equal(await marquerAppelEmis("e", "a"), false);
    assert.equal(requetes.length, 3, "trois appels PostgREST, aucun autre");
    assert.ok(requetes.every((r) => r.url.startsWith("https://exemple.invalid/rest/v1/rpc/")));
  });
});

test("R4-02 (exécution) : reprise réussie — le nombre traité est rendu ; réponse illisible — indisponible", async () => {
  await avecPostgrest(() => new Response("2", { status: 200, headers: { "content-type": "application/json" } }), async () => {
    assert.deepEqual(await reprendreAnalysesOrphelines("e"), { etat: "reprise", traitees: 2 });
  });
  await avecPostgrest(() => new Response("0", { status: 200, headers: { "content-type": "application/json" } }), async () => {
    assert.deepEqual(await reprendreAnalysesOrphelines("e"), { etat: "reprise", traitees: 0 });
  });
  await avecPostgrest(() => new Response('"x"', { status: 200, headers: { "content-type": "application/json" } }), async () => {
    assert.deepEqual(await reprendreAnalysesOrphelines("e"), { etat: "indisponible" });
  });
});

test("R4-03 (texte) : la route s'arrête AVANT d'ouvrir si la reprise est impossible", () => {
  const reprise = CORPS_POST.indexOf("const reprise = await reprendreAnalysesOrphelines(eleveId);");
  const garde = CORPS_POST.indexOf('if (reprise.etat === "indisponible")');
  const ouverture = CORPS_POST.indexOf("await ouvrirAnalysePhoto(");
  assert.ok(reprise > 0 && garde > reprise && ouverture > garde);
  const bloc = CORPS_POST.slice(garde, ouverture);
  assert.ok(bloc.includes("status: 503"));
  assert.ok(!bloc.includes("analyserPhotoRepas") && !bloc.includes("marquerAppelEmis"));
});

test("R4-04 (texte) : un échec CERTAIN non enregistré ne dit jamais « réessayez »", () => {
  // Les quatre clôtures en `failed` vérifient leur résultat.
  const clotures = CORPS_POST.split("const close = await cloturerAnalysePhoto({").length - 1;
  assert.equal(clotures, 4);
  assert.equal(CORPS_POST.split("if (!close) return clotureDifferee(analyseId, decision);").length - 1, 3);
  assert.equal(
    CORPS_POST.split('if (!close && statut === "failed") return clotureDifferee(analyseId, decision);').length - 1,
    1,
    "la clôture générique ne diffère QUE les échecs certains",
  );
  const fonction = ROUTE.slice(ROUTE.indexOf("function clotureDifferee("));
  const corpsFonction = fonction.slice(0, fonction.indexOf("\n}"));
  assert.ok(corpsFonction.includes("status: 503"));
  assert.ok(!/\bcode:/.test(corpsFonction), "aucun code d'échec : l'écran relira la base");
  assert.ok(!/etat:/.test(corpsFonction));
});

test("R4-05 (exécution) : la réponse différée est lue « indisponible » par l'écran, donc relue en base", () => {
  const lue = lireReponseAnalyse(503, {
    error: "L'analyse n'a pas abouti et son état n'a pas pu être enregistré. Actualisez dans quelques minutes.",
    analyseId: "a",
  });
  assert.equal(lue.etat, "indisponible");
});

/* ═════════════════════ R-5 — REPRISE SUR « ACTUALISER » ═════════════════════ */

test("R5-01 (texte) : la route de reprise n'appelle pas le fournisseur et ne lit aucun corps", () => {
  assert.ok(!/anthropic/i.test(ROUTE_REPRISE), "aucune référence au fournisseur");
  assert.ok(!/request\.(json|text|body|arrayBuffer|formData)/.test(ROUTE_REPRISE));
  assert.ok(ROUTE_REPRISE.includes("export async function POST()"), "POST sans paramètre de requête");
  assert.ok(!/export async function (GET|PUT|PATCH|DELETE)/.test(ROUTE_REPRISE));
  assert.ok(!/status: 429/.test(ROUTE_REPRISE));
  assert.ok(!/payload|studentId|student_id/.test(ROUTE_REPRISE.replace("studentRow", "")));
});

test("R5-02 (texte) : ordre identité → élève dérivé → cadence → serveur disponible → reprise", () => {
  const ordre = [
    "await supabase.auth.getUser()",
    'eq("user_id", user.id)',
    "const eleveId: string = studentRow.id;",
    "consumeRateLimit(eleveId, ANALYSE_PHOTO_REPRISE_ELEVE)",
    "refusDeLimite(",
    "if (!transitionsServeurDisponibles())",
    "await reprendreAnalysesOrphelines(eleveId)",
    'if (reprise.etat === "indisponible")',
  ].map((m) => ROUTE_REPRISE.indexOf(m));
  assert.ok(ordre.every((i) => i > 0), JSON.stringify(ordre));
  for (let i = 1; i < ordre.length; i += 1) assert.ok(ordre[i - 1] < ordre[i], `étape ${i}`);
});

test("R5-03 (texte) : la cadence est déclarée centralement, non bloquante", () => {
  const debut = REGLES.indexOf("export const ANALYSE_PHOTO_REPRISE_ELEVE");
  assert.ok(debut > 0);
  const bloc = REGLES.slice(debut, REGLES.indexOf("};", debut));
  assert.ok(bloc.includes('name: "analyse_photo_reprise_eleve"'));
  assert.ok(/failClosed: false/.test(bloc));
});

test("R5-04 (texte) : la reprise SQL n'est pas redéfinie — âge de cinq minutes et règles inchangés", () => {
  assert.ok(!/reprendre_analyses_orphelines_serveur/.test(MIGRATION_R));
  assert.ok(!/appel_emis\s*=/.test(MIGRATION_R.replace("jsonb_typeof", "")), "la migration n'écrit jamais appel_emis");
  const m5 = lire("supabase/migrations/20261211090000_analyse_photo_transitions_serveur.sql");
  assert.ok(m5.includes("and a.created_at < now() - interval '5 minutes'"));
});

test("R5-05 (texte) : « Actualiser » demande la reprise AVANT de relire", () => {
  const feuille = sansCommentaires(lire("components/student/AnalysePhotoSheet.tsx"));
  const fonction = feuille.slice(feuille.indexOf("async function actualiser()"));
  const corps = fonction.slice(0, fonction.indexOf("\n  }\n"));
  const reprise = corps.indexOf('fetch("/api/student/analyse-photo/reprise", { method: "POST" })');
  const relecture = corps.indexOf("await onActualiser()");
  assert.ok(reprise > 0 && relecture > reprise);
  assert.ok(corps.slice(reprise, relecture).includes("catch"), "l'échec de la reprise n'empêche pas la relecture");
});
