import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import {
  analysePhotoSchema,
  arrondirMacro,
  caloriesDepuisMacros,
  CODES_ECHEC_ANALYSE,
  estCodeEchecAnalyse,
  macrosDeLaPortion,
  etatFournisseur,
  messageEchecAnalyse,
  statutPourEchec,
  type AlimentVu,
  type CodeEchecAnalyse,
} from "../../lib/nutrition/analyse-photo-contrat";
import {
  classerErreurReseau,
  coutEstime,
  estModeleAnalyse,
  extraireAnalyse,
  interpreterReponseFournisseur,
  jetonsVisuels,
  MODELES_ANALYSE,
  MODELE_PAR_DEFAUT,
  TARIFS_USD_PAR_MTOK,
  CONSIGNE_SYSTEME,
} from "../../lib/nutrition/analyse-photo-fournisseur";
import {
  correspondanceFiable,
  quantiteEnGrammesOuMl,
  resoudreAliment,
  sourceTypePour,
  totalDuRepas,
  type CandidatsPourAliment,
} from "../../lib/nutrition/analyse-photo-resolution";
import {
  analysePhotoPayloadSchema,
  dimensionsAcceptables,
  octetsDepuisBase64,
  BASE64_MAX_OCTETS,
} from "../../lib/api/schemas/analyse-photo";
import {
  actionApresVerdict,
  compteDansLeDroitJournalier,
  compteDansLePlafondTechnique,
  jourParisien,
  occupeLeDroit,
  rouvreLeDroit,
  PLAFOND_JOURNALIER,
  PLAFOND_TECHNIQUE_JOURNALIER,
} from "../../lib/nutrition/droit-analyse";
import {
  dimensionsJpeg,
  dimensionsPng,
  dimensionsWebp,
  formatReel,
  inspecterImage,
  teteDecodee,
} from "../../lib/nutrition/image-inspection";
import {
  corrigerQuantite,
  entreesPourJournal,
  lireReponseAnalyse,
  macrosPour100,
  nouvelleCleIdempotence,
  versableAuJournal,
  type AlimentAnalyse,
} from "../../lib/nutrition/analyse-photo-client";

/**
 * ════════════════════════════════════════════════════════════════════════════
 * P3 — LES VINGT CONTRÔLES, SANS UN SEUL APPEL PAYANT
 * ════════════════════════════════════════════════════════════════════════════
 * ⚠️ AUCUN APPEL RÉSEAU. Rien ici n'atteint Anthropic : les réponses du
 * fournisseur sont des fixtures, et la classification a été extraite dans un
 * module pur exactement pour cela. Un test qui appellerait le fournisseur
 * coûterait de l'argent à chaque exécution de la suite.
 *
 * ⚠️ AUCUNE CONNEXION SUPABASE. Les contrôles qui portent sur la base lisent
 * le TEXTE des migrations et des sources : ce sont des contrôles de contrat,
 * pas des simulations. Un `mock` de PostgREST prouverait seulement que le
 * mock se comporte comme on l'a écrit.
 */

const RACINE = new URL("../../", import.meta.url);
const lire = (chemin: string) => readFileSync(new URL(chemin, RACINE), "utf8");

const ROUTE = lire("app/api/student/analyse-photo/route.ts");
const MODULE_FOURNISSEUR = lire("lib/anthropic/analyse-photo.ts");
const MIGRATION_P1 = lire("supabase/migrations/20261207090000_analyses_photo_repas.sql");
const MIGRATION_P3 = lire("supabase/migrations/20261208090000_analyse_photo_cle_idempotence.sql");

/** Le code sans ses commentaires : une assertion négative doit lire le CODE. */
function sansCommentaires(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .split("\n")
    .filter((l) => !l.trim().startsWith("//"))
    .join("\n");
}

const ROUTE_CODE = sansCommentaires(ROUTE);

/**
 * Le corps de `POST`, sans l'en-tête d'imports.
 *
 * ⚠️ DÉFAUT DE TEST CORRIGÉ LE 08/12/2026. Les contrôles d'ORDRE mesuraient
 * `indexOf` sur le fichier entier : `parseJsonBody` et `analyserPhotoRepas`
 * y apparaissent d'abord dans la liste d'imports, tout en haut, donc « avant »
 * l'authentification. Le test échouait sur une route correcte. L'ordre
 * d'exécution se lit dans le corps de la fonction, pas dans les imports.
 */
const CORPS_POST = ROUTE_CODE.slice(ROUTE_CODE.indexOf("export async function POST"));

const PHOTO_VALIDE = {
  consumedMealId: "11111111-1111-4111-8111-111111111111",
  idempotencyKey: "cle-de-test-1234",
  imageBase64: "QUJDREVGR0g=",
  mime: "image/jpeg" as const,
  largeur: 1080,
  hauteur: 1440,
};

function alimentVu(partiel: Partial<AlimentVu> = {}): AlimentVu {
  return {
    libelle: "blanc de poulet",
    ingredients: [],
    preparation: "",
    quantite: 150,
    unite: "g",
    certitude: "sure",
    proteinesPour100: 31,
    glucidesPour100: 0,
    lipidesPour100: 3.6,
    ...partiel,
  };
}

const AUCUN_CANDIDAT: CandidatsPourAliment = { parNom: [], parAlias: [], produits: [] };

/**
 * Un aliment tel que la route le rend.
 *
 * ⚠️ `pour100` ET `grammesParUnite` SONT OBLIGATOIRES DEPUIS LE 09/12/2026 :
 * c'est la base de calcul figée par le serveur, qui remplace la division par
 * la quantité courante — correction A-P3-08.
 */
function alimentAnalyse(partiel: Partial<AlimentAnalyse> = {}): AlimentAnalyse {
  const base = { proteines: 23, glucides: 0, lipides: 1.5 };
  return {
    libelle: "blanc de poulet",
    origine: "catalogue",
    sourceType: "catalog_food",
    foodId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    productId: null,
    quantite: 100,
    unite: "g",
    quantiteEffective: 100,
    pour100: base,
    grammesParUnite: 1,
    proteines: base.proteines,
    glucides: base.glucides,
    lipides: base.lipides,
    calories: 107,
    aVerifier: false,
    ambigu: false,
    preparation: "",
    ingredients: [],
    ...partiel,
  };
}

/* ═══════════ 1. AUTHENTIFICATION ═══════════ */

test("P3-01 : la route exige une session AVANT de lire le corps et d'appeler le fournisseur", () => {
  const auth = CORPS_POST.indexOf("supabase.auth.getUser()");
  const refus401 = CORPS_POST.indexOf("status: 401");
  /*
   * ⚠️ `lireCorpsBorne` A REMPLACÉ `parseJsonBody` LE 09/12/2026 —
   * correction A-P3-12. `parseJsonBody` confiait le corps à `request.json()`,
   * sans aucune borne : en transfert fragmenté il n'y a pas de
   * `content-length` à lire, et le corps entier passait en mémoire avant que
   * Zod n'intervienne. La propriété vérifiée ici ne change pas : le corps
   * n'est lu qu'APRÈS l'authentification.
   */
  const corps = CORPS_POST.indexOf("lireCorpsBorne");
  const appel = CORPS_POST.indexOf("analyserPhotoRepas");
  assert.ok(!ROUTE_CODE.includes("parseJsonBody"), "la lecture doit être bornée");
  assert.ok(auth > 0 && refus401 > 0, "la route doit authentifier");
  assert.ok(auth < corps, "l'authentification précède la lecture du corps");
  assert.ok(auth < appel, "l'authentification précède l'appel fournisseur");
});

/* ═══════════ 2. PROPRIÉTÉ DU REPAS ═══════════ */

test("P3-02 : l'élève est DÉRIVÉ, jamais reçu, et la base le redérive", () => {
  // Aucun student_id dans le schéma d'entrée.
  const schema = lire("lib/api/schemas/analyse-photo.ts");
  assert.ok(!/studentId|student_id/.test(sansCommentaires(schema)));
  // La route le lit depuis la session.
  assert.ok(ROUTE_CODE.includes('.from("students")'));
  assert.ok(ROUTE_CODE.includes('.eq("user_id", user.id)'));
  // Et P1 vérifie l'appartenance du repas côté base.
  assert.ok(MIGRATION_P1.includes("cm.student_id = v_student_id"));
  assert.ok(MIGRATION_P1.includes("public.current_student_id()"));
});

test("P3-03 : le rôle serveur ne sert QU'AUX trois transitions internes", () => {
  /*
   * ⚠️ ASSERTION RÉÉCRITE CONSCIEMMENT LE 11/12/2026 — RAISON ÉCRITE.
   *
   * Rédaction précédente : « la route n'emploie JAMAIS service_role »,
   * vérifiée par l'absence du mot dans le code de la route. La DÉCISION a
   * changé : un élève ne doit plus pouvoir appeler lui-même la clôture, le
   * marquage `appel_emis` ni la reprise des orphelines ; ces trois
   * transitions passent donc par des fonctions `_serveur` réservées au rôle
   * serveur (migration 20261211090000). Laissée telle quelle, l'ancienne
   * assertion serait restée VERTE — la route ne contient toujours pas le mot,
   * elle délègue à `lib/supabase/analyses-photo.ts` — tout en affirmant le
   * contraire de la réalité. Elle est remplacée par la frontière exacte.
   */
  // La route ne touche jamais directement au client serveur.
  assert.ok(!/service_role|SERVICE_ROLE|createSupabaseAdminClient/.test(ROUTE_CODE));
  // Le fournisseur et la résolution des aliments, jamais.
  assert.ok(!/service_role|createSupabaseAdminClient/.test(sansCommentaires(lire("lib/anthropic/analyse-photo.ts"))));
  assert.ok(
    !/service_role|createSupabaseAdminClient/.test(
      sansCommentaires(lire("lib/supabase/resolution-aliments-photo.ts")),
    ),
  );
  /*
   * ⚠️ DEUX LISTES MISES À JOUR LE 12/12/2026 — RAISON ÉCRITE. Décision
   * définitive : l'élève ne peut plus abandonner une tentative `uncertain`.
   * `abandonner_analyse_incertaine` quitte la liste du client de l'élève (la
   * fonction SQL est supprimée), et la résolution sur preuve
   * `resoudre_analyse_incertaine_serveur` rejoint celle du client serveur.
   * Le contrôle reste une égalité EXACTE : toute fonction ajoutée ou retirée
   * d'un côté ou de l'autre le fait échouer.
   */
  // Dans le module d'accès, le client serveur n'appelle QUE les quatre `_serveur`.
  const acces = sansCommentaires(lire("lib/supabase/analyses-photo.ts"));
  const rpcServeur = [...acces.matchAll(/serveur\.rpc\("([a-z_]+)"/g)].map((m) => m[1]).sort();
  assert.deepEqual(rpcServeur, [
    "cloturer_analyse_photo_serveur",
    "marquer_appel_emis_serveur",
    "reprendre_analyses_orphelines_serveur",
    "resoudre_analyse_incertaine_serveur",
  ]);
  // Et le client de l'élève ne garde que l'ouverture et le journal.
  const rpcEleve = [...acces.matchAll(/supabase\.rpc\("([a-z_]+)"/g)].map((m) => m[1]).sort();
  assert.deepEqual(rpcEleve, ["enregistrer_analyse_photo", "ouvrir_analyse_photo"]);
  // L'élève passé aux transitions est celui de la session, jamais le corps.
  assert.ok(ROUTE_CODE.includes("const eleveId: string = studentRow.id;"));
  assert.ok(!/studentId:\s*payload|eleveId\s*=\s*payload/.test(ROUTE_CODE));
});

/* ═══════════ 3-5. IMAGES INVALIDES, TROP LOURDES, MIME ═══════════ */

test("P3-04 : une image non base64 est refusée", () => {
  for (const mauvais of ["data:image/jpeg;base64,QUJD", "pas du base64 !", "", "QUJD==="]) {
    const v = analysePhotoPayloadSchema.safeParse({ ...PHOTO_VALIDE, imageBase64: mauvais });
    assert.equal(v.success, false, `accepté à tort : ${mauvais.slice(0, 20)}`);
  }
});

test("P3-05 : un base64 au-delà de la borne est refusé, et la taille est DÉDUITE", () => {
  const trop = "A".repeat(BASE64_MAX_OCTETS + 4);
  assert.equal(analysePhotoPayloadSchema.safeParse({ ...PHOTO_VALIDE, imageBase64: trop }).success, false);
  // 4 caractères = 3 octets, moins le remplissage.
  assert.equal(octetsDepuisBase64("QUJDREVGR0g="), 8);
  assert.equal(octetsDepuisBase64("QUJE"), 3);
  assert.equal(octetsDepuisBase64("QUI="), 2);
});

test("P3-06 : seuls trois types MIME passent", () => {
  for (const bon of ["image/jpeg", "image/png", "image/webp"]) {
    assert.equal(analysePhotoPayloadSchema.safeParse({ ...PHOTO_VALIDE, mime: bon }).success, true, bon);
  }
  for (const mauvais of ["image/heic", "image/gif", "application/pdf", "text/plain", "image/svg+xml"]) {
    assert.equal(
      analysePhotoPayloadSchema.safeParse({ ...PHOTO_VALIDE, mime: mauvais }).success,
      false,
      mauvais,
    );
  }
});

test("P3-07 : les dimensions sont contrôlées EN COUPLE, pas côté par côté", () => {
  assert.equal(dimensionsAcceptables(1920, 1080), true);
  assert.equal(dimensionsAcceptables(1080, 1440), true);
  assert.equal(dimensionsAcceptables(1440, 1080), true);
  // ⚠️ CONTRE-ÉPREUVE : chaque côté est ≤ 1920, mais ce n'est pas une sortie
  // de P2 — et cela coûterait 4 761 jetons visuels au lieu de 2 691.
  assert.equal(dimensionsAcceptables(1920, 1920), false);
  assert.equal(dimensionsAcceptables(1600, 1200), false);
  assert.equal(dimensionsAcceptables(300, 300), false);
});

/* ═══════════ 6. CLÉ D'IDEMPOTENCE VIDE — A-01 ═══════════ */

test("P3-08 : une clé vide ou blanche est refusée par le schéma, AVANT tout appel", () => {
  for (const vide of ["", " ", "\t\n ", "court"]) {
    assert.equal(
      analysePhotoPayloadSchema.safeParse({ ...PHOTO_VALIDE, idempotencyKey: vide }).success,
      false,
      JSON.stringify(vide),
    );
  }
  assert.equal(analysePhotoPayloadSchema.safeParse(PHOTO_VALIDE).success, true);
});

test("P3-09 : A-01 — la base refuse aussi, par un VERDICT et non une exception", () => {
  const garde = MIGRATION_P3.indexOf("p_idempotency_key is null or length(btrim(p_idempotency_key)) = 0");
  const identite = MIGRATION_P3.indexOf("public.current_student_id()");
  const verrou = MIGRATION_P3.indexOf("pg_advisory_xact_lock");
  assert.ok(garde > 0 && garde < identite && garde < verrou);
  assert.ok(MIGRATION_P3.includes("row('cle_invalide', null, 0)"));
  // La contrainte de table reste : le garde rend lisible, il ne remplace pas.
  assert.ok(MIGRATION_P1.includes("meal_photo_analyses_idempotency_key_not_blank"));
  assert.ok(!/drop\s+constraint/i.test(MIGRATION_P3));
});

/* ═══════════ 7-8. DOUBLE CLIC ET CONCURRENCE ═══════════ */

test("P3-10 : double clic — la même clé RELIT, elle ne rappelle pas le fournisseur", () => {
  // Côté base : la clé identifie la tentative et rend `idempotent`.
  assert.ok(MIGRATION_P1.includes("a.idempotency_key = p_idempotency_key"));
  assert.ok(MIGRATION_P1.includes("row('idempotent'"));
  // Côté route : l'action `reprendre` sort AVANT l'appel.
  const reprendre = CORPS_POST.indexOf('action === "reprendre"');
  const appel = CORPS_POST.indexOf("analyserPhotoRepas");
  assert.ok(reprendre > 0 && reprendre < appel, "reprendre doit court-circuiter l'appel");
  assert.ok(ROUTE_CODE.includes("status: 202"));
});

test("P3-11 : deux requêtes concurrentes sont sérialisées par un verrou, pas par un compteur", () => {
  assert.ok(MIGRATION_P1.includes("pg_advisory_xact_lock"));
  // Le verrou porte sur (élève, jour) : c'est lui qui rend le plafond vrai.
  assert.ok(MIGRATION_P1.includes("hashtext('analyse_photo:' || v_student_id::text)"));
  // Et un index unique partiel interdit deux tentatives actives sur un repas.
  assert.ok(MIGRATION_P1.includes("meal_photo_analyses_actif_par_repas"));
  assert.ok(MIGRATION_P1.includes("where status in ('running', 'succeeded')"));
});

/* ═══════════ 9-10. QUOTA ET MINUIT PARISIEN ═══════════ */

test("P3-12 : le plafond est de dix, compté en base, et un échec ne le consomme pas", () => {
  assert.equal(PLAFOND_JOURNALIER, 10);
  assert.ok(MIGRATION_P1.includes("if v_actives >= 10"));
  // `failed` est hors du compte : la liste est NOMMÉE.
  assert.ok(MIGRATION_P1.includes("a.status in ('running', 'succeeded')"));
  assert.ok(!MIGRATION_P1.includes("a.status in ('running', 'succeeded', 'failed')"));
});

test("P3-13 : la journée bascule à minuit de PARIS, pas à minuit UTC", () => {
  // ⚠️ VALEURS MESURÉES. En été Paris est à UTC+2 : la bascule est à 22 h UTC.
  // ⚠️ `jourParisien` PREND UNE `Date`, PAS UNE CHAÎNE — défaut de test
  // corrigé : passer la chaîne levait `RangeError: Invalid time value`.
  assert.equal(jourParisien(new Date("2026-07-14T21:59:00Z")), "2026-07-14");
  assert.equal(jourParisien(new Date("2026-07-14T22:00:00Z")), "2026-07-15");
  // En hiver, UTC+1 : la bascule est à 23 h UTC.
  assert.equal(jourParisien(new Date("2026-12-08T22:59:00Z")), "2026-12-08");
  assert.equal(jourParisien(new Date("2026-12-08T23:00:00Z")), "2026-12-09");
  assert.ok(MIGRATION_P1.includes("at time zone 'Europe/Paris'"));
});

/* ═══════════ 11-13. DÉLAI, PANNE, JSON INVALIDE ═══════════ */

test("P3-14 : un délai dépassé est nommé, et distinct d'une panne", () => {
  assert.equal(classerErreurReseau("AbortError"), "fournisseur_delai_depasse");
  assert.equal(classerErreurReseau("TimeoutError"), "fournisseur_delai_depasse");
  assert.equal(classerErreurReseau("TypeError"), "fournisseur_indisponible");
  assert.equal(classerErreurReseau(""), "fournisseur_indisponible");
});

test("P3-15 : une erreur HTTP du fournisseur ne relaie aucun détail", () => {
  const r = interpreterReponseFournisseur(503, { error: { message: "clé invalide" } });
  assert.equal(r.ok, false);
  assert.equal(r.ok === false && r.code, "fournisseur_indisponible");
  // Le message rendu à l'élève ne contient ni le nom du fournisseur ni la cause.
  const m = messageEchecAnalyse("fournisseur_indisponible");
  assert.ok(!/anthropic|claude|api|clé|token/i.test(m), m);
});

test("P3-16 : une réponse JSON non conforme est refusée, pas réparée", () => {
  const enveloppe = (texte: string) => ({
    content: [{ type: "text", text: texte }],
    usage: { input_tokens: 2100, output_tokens: 300 },
    stop_reason: "end_turn",
  });
  // Pas du JSON.
  assert.equal(interpreterReponseFournisseur(200, enveloppe("désolé, je ne peux pas")).ok, false);
  // Du JSON, mais pas le contrat : clé inconnue refusée par `.strict()`.
  const horsContrat = JSON.stringify({ aliments: [], incertitudes: [], kcal: 650 });
  const r = interpreterReponseFournisseur(200, enveloppe(horsContrat));
  assert.equal(r.ok, false);
  assert.equal(r.ok === false && r.code, "reponse_non_conforme");
  // ⚠️ L'USAGE EST CONSERVÉ MÊME EN ÉCHEC : l'appel a été payé.
  assert.equal(r.ok === false && r.usage?.jetonsEntree, 2100);
  // Un identifiant inventé par le modèle est refusé, pas ignoré.
  const avecId = JSON.stringify({
    aliments: [{ ...alimentVu(), food_id: "11111111-1111-4111-8111-111111111111" }],
    incertitudes: [],
  });
  assert.equal(interpreterReponseFournisseur(200, enveloppe(avecId)).ok, false);
});

test("P3-17 : une sortie coupée est nommée `reponse_interrompue`, pas `non_conforme`", () => {
  const r = interpreterReponseFournisseur(200, {
    content: [{ type: "text", text: '{"aliments":[{"libelle":"riz' }],
    usage: { input_tokens: 2100, output_tokens: 2000 },
    stop_reason: "max_tokens",
  });
  assert.equal(r.ok, false);
  assert.equal(r.ok === false && r.code, "reponse_interrompue");
});

test("P3-18 : l'enrobage ```json est retiré, mais rien d'autre n'est réparé", () => {
  const valide = '{"aliments":[],"incertitudes":["photo floue"]}';
  assert.notEqual(extraireAnalyse("```json\n" + valide + "\n```"), null);
  assert.notEqual(extraireAnalyse("```\n" + valide + "\n```"), null);
  assert.notEqual(extraireAnalyse("  " + valide + "  "), null);
  // Une virgule en trop reste une erreur : on ne « corrige » pas le JSON.
  assert.equal(extraireAnalyse('{"aliments":[],"incertitudes":[],}'), null);
});

/* ═══════════ 14. ALIMENTS NON RECONNUS ═══════════ */

test("P3-19 : « je ne reconnais rien » est une réponse VALIDE, pas une erreur", () => {
  const v = analysePhotoSchema.safeParse({
    aliments: [],
    incertitudes: ["La photo est trop floue pour reconnaître les aliments."],
  });
  assert.equal(v.success, true);
  assert.equal(v.success && v.data.aliments.length, 0);
  // Et la consigne le dit explicitement au modèle.
  assert.ok(CONSIGNE_SYSTEME.includes("ne le devine pas"));
  assert.ok(/N'invente AUCUN identifiant/.test(CONSIGNE_SYSTEME));
  // La consigne ne demande aucune valeur énergétique.
  assert.ok(/Ne donne AUCUNE valeur énergétique/.test(CONSIGNE_SYSTEME));
});

/* ═══════════ 15-16. CATALOGUE ET PRIORITÉ ═══════════ */

const POULET_CATALOGUE = {
  id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  name: "Blanc de poulet",
  nutritionUnit: "g",
  proteinPour100: 23,
  glucidePour100: 0,
  lipidePour100: 1.5,
  poidsPieceG: null,
};

test("P3-20 : la correspondance est une ÉGALITÉ normalisée, jamais approchée", () => {
  assert.equal(correspondanceFiable("blanc de poulet", "Blanc de poulet"), true);
  assert.equal(correspondanceFiable("BLANC DE POULET", "blanc-de-poulet"), true);
  assert.equal(correspondanceFiable("crème fraîche", "Creme fraiche"), true);
  // ⚠️ CONTRE-ÉPREUVE : une correspondance partielle NE DOIT PAS passer.
  assert.equal(correspondanceFiable("poulet", "Blanc de poulet"), false);
  assert.equal(correspondanceFiable("blanc de poulet pané", "Blanc de poulet"), false);
  assert.equal(correspondanceFiable("", "Blanc de poulet"), false);
});

test("P3-21 : les macros du CATALOGUE priment sur celles du modèle", () => {
  // Le modèle annonce 31 g de protéines pour 100 g ; le catalogue en donne 23.
  const resolu = resoudreAliment(alimentVu({ quantite: 150 }), {
    parNom: [POULET_CATALOGUE],
    parAlias: [],
    produits: [],
  });
  assert.equal(resolu.origine, "catalogue");
  assert.equal(resolu.foodId, POULET_CATALOGUE.id);
  assert.equal(resolu.sourceType, "catalog_food");
  // 23 × 1,5 = 34,5 — et NON 31 × 1,5 = 46,5.
  assert.equal(resolu.proteines, 34.5);
  assert.notEqual(resolu.proteines, 46.5);
  assert.equal(resolu.aVerifier, false);
});

test("P3-22 : l'ordre de priorité est catalogue, puis alias, puis produit, puis estimation", () => {
  const alias = { ...POULET_CATALOGUE, viaAlias: "escalope de poulet", proteinPour100: 23 };
  const produit = {
    id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
    name: "Blanc de poulet",
    nutritionUnit: "g",
    proteinPour100: 19,
    glucidePour100: 1,
    lipidePour100: 2,
  };
  // Les trois disponibles : le catalogue gagne.
  assert.equal(
    resoudreAliment(alimentVu(), { parNom: [POULET_CATALOGUE], parAlias: [alias], produits: [produit] })
      .origine,
    "catalogue",
  );
  // Sans le nom, l'alias gagne.
  assert.equal(
    resoudreAliment(alimentVu({ libelle: "escalope de poulet" }), {
      parNom: [],
      parAlias: [alias],
      produits: [produit],
    }).origine,
    "alias",
  );
  // Sans catalogue ni alias, le produit.
  const parProduit = resoudreAliment(alimentVu(), { parNom: [], parAlias: [], produits: [produit] });
  assert.equal(parProduit.origine, "produit");
  assert.equal(parProduit.sourceType, "product");
  assert.equal(parProduit.productId, produit.id);
  assert.equal(parProduit.foodId, null);
  // Sans rien : l'estimation, et l'aliment est à vérifier.
  const estime = resoudreAliment(alimentVu(), AUCUN_CANDIDAT);
  assert.equal(estime.origine, "estimation");
  assert.equal(estime.sourceType, "free");
  assert.equal(estime.aVerifier, true);
  assert.equal(estime.proteines, 46.5); // 31 × 1,5 : faute de mieux, l'estimation
});

test("P3-23 : `source_type` ne gagne aucune valeur — pas de `photo_ia`", () => {
  assert.equal(sourceTypePour("catalogue"), "catalog_food");
  assert.equal(sourceTypePour("alias"), "catalog_food");
  assert.equal(sourceTypePour("produit"), "product");
  assert.equal(sourceTypePour("estimation"), "free");
  for (const source of [
    "lib/nutrition/analyse-photo-resolution.ts",
    "app/api/student/analyse-photo/route.ts",
    "supabase/migrations/20261208090000_analyse_photo_cle_idempotence.sql",
  ]) {
    assert.ok(!/photo_ia/.test(sansCommentaires(lire(source))), source);
  }
  // Et aucune migration P3 ne touche la contrainte existante.
  assert.ok(!/meal_entries_source_type_check/.test(MIGRATION_P3));
});

test("P3-24 : une pièce sans poids connu ne produit AUCUNE macro inventée", () => {
  const sansPoids = resoudreAliment(
    alimentVu({ libelle: "oeuf", unite: "piece", quantite: 2 }),
    AUCUN_CANDIDAT,
  );
  assert.equal(sansPoids.quantiteEffective, null);
  assert.equal(sansPoids.proteines, 0);
  assert.equal(sansPoids.calories, 0);
  assert.equal(sansPoids.aVerifier, true);
  // Avec le poids du catalogue, la conversion a lieu.
  const avecPoids = resoudreAliment(alimentVu({ libelle: "oeuf", unite: "piece", quantite: 2 }), {
    parNom: [{ ...POULET_CATALOGUE, name: "Oeuf", poidsPieceG: 55, proteinPour100: 12.7 }],
    parAlias: [],
    produits: [],
  });
  assert.equal(avecPoids.quantiteEffective, 110);
  // ⚠️ VALEUR EXACTE DANS LA DONNÉE, ARRONDIE À L'AFFICHAGE SEULEMENT :
  // 12,7 × 1,1 = 13,97, que l'écran montrera à 14,0.
  assert.equal(avecPoids.proteines, 12.7 * 1.1);
  assert.equal(arrondirMacro(avecPoids.proteines), 14);
  assert.equal(quantiteEnGrammesOuMl(alimentVu({ unite: "g", quantite: 150 }), null), 150);
});

/* ═══════════ 17. LE CALCUL PAR SETH ═══════════ */

test("P3-25 : les calories sont calculées par SETH, 4/4/9, jamais reprises du modèle", () => {
  assert.equal(caloriesDepuisMacros(10, 20, 5), 10 * 4 + 20 * 4 + 5 * 9);
  assert.equal(caloriesDepuisMacros(0, 0, 0), 0);
  // Le schéma du modèle n'a AUCUN champ énergétique : la preuve est au type.
  const avecKcal = analysePhotoSchema.safeParse({
    aliments: [],
    incertitudes: [],
    kcal: 500,
  });
  assert.equal(avecKcal.success, false, "`kcal` doit être refusé par .strict()");
  assert.ok(!/kcal|calorie/i.test(sansCommentaires(lire("lib/nutrition/analyse-photo-contrat.ts")).split("CODES_ECHEC")[0].replace(/caloriesDepuisMacros|arrondirCalories|KCAL_PAR_G_\w+/g, "")));
});

test("P3-26 : les macros entrent entières dans la somme, l'arrondi vient en dernier", () => {
  const portion = macrosDeLaPortion({ proteines: 23, glucides: 0, lipides: 1.5 }, 150);
  assert.equal(portion.proteines, 34.5);
  assert.equal(portion.lipides, 2.25);
  // Dix aliments à 0,04 g : arrondis un par un ils feraient 0, sommés 0,4.
  const dix = Array.from({ length: 10 }, () =>
    resoudreAliment(
      alimentVu({ quantite: 1, proteinesPour100: 4, glucidesPour100: 0, lipidesPour100: 0 }),
      AUCUN_CANDIDAT,
    ),
  );
  const total = totalDuRepas(dix);
  // ⚠️ CE CONTRÔLE A ATTRAPÉ UN VRAI DÉFAUT : `resoudreAliment` arrondissait
  // chaque aliment avant la somme, et le total valait 0 au lieu de 0,4.
  assert.equal(arrondirMacro(dix[0].proteines), 0);
  assert.equal(total.proteines, 0.4);
  assert.equal(total.calories, Math.round(0.4 * 4));
});

/* ═══════════ 18-19. JOURNAL ET DOUBLONS ═══════════ */

test("P3-27 : la route n'écrit RIEN dans le journal : la validation reste à l'élève", () => {
  // Aucune écriture d'entrée de repas depuis la route d'analyse : pas de
  // doublon possible, et l'analyse ne vaut pas validation.
  assert.ok(!/meal_entries/.test(ROUTE_CODE), "la route ne doit pas toucher meal_entries");
  for (const rpc of ["ajouter_aliment_catalogue", "ajouter_aliment_produit", "ajouter_aliment_manuel"]) {
    assert.ok(!ROUTE_CODE.includes(rpc), `${rpc} ne doit pas être appelée par l'analyse`);
  }
  // Les deux seules RPC employées sont celles de P1.
  assert.ok(ROUTE_CODE.includes("ouvrirAnalysePhoto"));
  assert.ok(ROUTE_CODE.includes("cloturerAnalysePhoto"));
});

test("P3-28 : la traçabilité passe par `analysis_id`, déjà posé par P1", () => {
  assert.ok(MIGRATION_P1.includes("add column if not exists analysis_id uuid"));
  assert.ok(MIGRATION_P1.includes("references public.meal_photo_analyses (id) on delete set null"));
});

/* ═══════════ 20. AUCUN STOCKAGE DE LA PHOTO ═══════════ */

test("P3-29 : la photo n'est ni stockée, ni journalisée, ni écrite en base", () => {
  const sources = [
    "app/api/student/analyse-photo/route.ts",
    "lib/anthropic/analyse-photo.ts",
    "lib/nutrition/analyse-photo-fournisseur.ts",
    "lib/supabase/resolution-aliments-photo.ts",
  ];
  for (const s of sources) {
    const code = sansCommentaires(lire(s));
    assert.ok(!/storage\s*\.\s*from|\.upload\(|createSignedUrl|getPublicUrl/.test(code), s);
    // Aucun journal ne reçoit l'image.
    assert.ok(!/console\.(log|error|warn)\([^)]*imageBase64/.test(code), `${s} journalise l'image`);
  }
  // Le résultat écrit en base contient des aliments, pas une image.
  assert.ok(ROUTE_CODE.includes("result: resultat"));
  assert.ok(!/result:\s*\{[^}]*imageBase64/.test(ROUTE_CODE));
});

test("P3-30 : la clé d'API ne peut pas atteindre le navigateur", () => {
  // Elle n'est lue que dans un module `server-only`.
  const serveur = lire("lib/anthropic/analyse-photo.ts");
  assert.ok(serveur.startsWith('import "server-only";'));
  assert.ok(serveur.includes("process.env.ANTHROPIC_API_KEY"));
  // Nulle part ailleurs, et jamais sous un préfixe public.
  for (const s of [
    "app/api/student/analyse-photo/route.ts",
    "lib/nutrition/analyse-photo-fournisseur.ts",
    "lib/nutrition/analyse-photo-contrat.ts",
    "lib/nutrition/analyse-photo-resolution.ts",
  ]) {
    assert.ok(!/ANTHROPIC_API_KEY/.test(sansCommentaires(lire(s))), s);
  }
  assert.ok(!/NEXT_PUBLIC_ANTHROPIC/.test(serveur));
  // La clé n'est ni journalisée, ni mesurée, ni renvoyée.
  const code = sansCommentaires(serveur);
  assert.ok(!/console\.\w+\([^)]*cle/.test(code));
  assert.ok(!/cle\.length/.test(code));
});

/* ═══════════ MODÈLES, COÛTS, JETONS ═══════════ */

test("P3-31 : les deux modèles comparables sont ceux relevés sur la documentation", () => {
  assert.deepEqual([...MODELES_ANALYSE], ["claude-sonnet-5-5", "claude-haiku-5-5"]);
  assert.equal(MODELE_PAR_DEFAUT, "claude-sonnet-5-5");
  assert.ok(estModeleAnalyse("claude-haiku-5-5"));
  // ⚠️ AUCUN IDENTIFIANT INVENTÉ N'EST ACCEPTÉ.
  for (const faux of ["claude-sonnet-6", "claude-3-5-sonnet", "sonnet", "claude-sonnet-5-5-latest"]) {
    assert.ok(!estModeleAnalyse(faux), faux);
  }
});

test("P3-32 : le coût est calculé sur les jetons RÉELS, et Haiku est annoncé comme minorant", () => {
  const usage = { jetonsEntree: 2_100, jetonsSortie: 400 };
  const sonnet = coutEstime("claude-sonnet-5-5", usage);
  // 2 100 / 1e6 × 2 $ + 400 / 1e6 × 10 $
  assert.equal(sonnet.usd, (2100 / 1e6) * 2 + (400 / 1e6) * 10);
  assert.equal(sonnet.ferme, true);
  const haiku = coutEstime("claude-haiku-5-5", usage);
  // ⚠️ LE TARIF HAIKU EST PUBLIÉ « À PARTIR DE » : le coût rendu MINORE.
  assert.equal(haiku.ferme, false);
  assert.ok(haiku.usd < sonnet.usd);
  assert.equal(TARIFS_USD_PAR_MTOK["claude-sonnet-5-5"].entree, 2);
  assert.equal(TARIFS_USD_PAR_MTOK["claude-sonnet-5-5"].sortie, 10);
  // Un usage nul donne un coût nul, jamais un coût « forfaitaire ».
  assert.equal(coutEstime("claude-sonnet-5-5", { jetonsEntree: 0, jetonsSortie: 0 }).usd, 0);
});

test("P3-33 : les jetons visuels suivent la formule documentée", () => {
  // ⌈1080/28⌉ × ⌈1440/28⌉ = 39 × 52 = 2 028 — la mesure réelle de l'iPhone.
  assert.equal(jetonsVisuels(1080, 1440), 39 * 52);
  assert.equal(jetonsVisuels(1080, 1440), 2028);
  // 1920 × 1080 : ⌈68,57⌉ × ⌈38,57⌉ = 69 × 39 = 2 691.
  assert.equal(jetonsVisuels(1920, 1080), 2691);
  // Un carré de 1920 coûterait presque le double — d'où le contrôle P3-07.
  assert.equal(jetonsVisuels(1920, 1920), 69 * 69);
});

test("P3-34 : les neuf codes d'échec ont un message, et aucun n'est technique", () => {
  // ⚠️ QUINZE DEPUIS LE 09/12/2026 : six codes de plus, ajoutés par les
  // corrections A-P3-02, A-P3-05 et A-P3-14.
  // ⚠️ SEIZE DEPUIS LE 12/12/2026 : `modele_refus`, réserve R-1 de l'audit
  // indépendant final (refus du modèle sur HTTP 200, distinct du 4xx).
  assert.equal(CODES_ECHEC_ANALYSE.length, 16);
  for (const code of CODES_ECHEC_ANALYSE) {
    assert.ok(estCodeEchecAnalyse(code));
    const m = messageEchecAnalyse(code as CodeEchecAnalyse);
    assert.ok(m.length > 0, code);
    assert.ok(
      !/anthropic|claude|json|http|token|api|sql|uuid|base64/i.test(m),
      `${code} : message trop technique — « ${m} »`,
    );
  }
  for (const faux of ["erreur", "", "IMAGE_INVALIDE"]) assert.ok(!estCodeEchecAnalyse(faux));
});

test("P3-35 : la cadence est bornée par élève, et refuse plutôt que d'ouvrir le robinet", () => {
  const regles = lire("lib/security/rules.ts");
  assert.ok(regles.includes("ANALYSE_PHOTO_ELEVE"));
  assert.ok(/name: "analyse_photo_eleve"[\s\S]{0,120}failClosed: true/.test(regles));
  // La clé du quota est l'élève de la session, pas une IP forgeable.
  assert.ok(ROUTE_CODE.includes("consumeRateLimit(studentRow.id, ANALYSE_PHOTO_ELEVE)"));
  assert.ok(!/getTrustedClientIp/.test(ROUTE_CODE));
});

/* ═══════════ L'ÉCRAN : ÉTATS, VALIDATION, ABSENCE DE DOUBLON ═══════════ */

const FEUILLE_ANALYSE = lire("components/student/AnalysePhotoSheet.tsx");
const SECTION = lire("components/student/ConsumedMealSection.tsx");
const ETAT_REPAS = lire("lib/nutrition/etat-analyse-repas.ts");

test("P3-36 : les états du parcours sont nommés et présents", () => {
  /*
   * ⚠️ ASSERTION RÉÉCRITE CONSCIEMMENT LE 10/12/2026 — RAISON ÉCRITE.
   *
   * Deux de ses lignes étaient DEVENUES VIDES avec la correction B-04, et l'une
   * l'était déjà avant :
   *   · `FEUILLE_ANALYSE.includes("analyseDejaFaite")` passait sur une
   *     propriété que personne ne fournissait (B-04 lui-même) ; après B-04, le
   *     mot ne survit que dans des commentaires, et la ligne serait restée
   *     verte sans rien prouver ;
   *   · l'union des étapes a déménagé dans `lib/nutrition/etat-analyse-repas.ts`
   *     — la regex sur la feuille ne trouvait plus que la prose qui la cite.
   * Les contrôles portent désormais sur le CODE, commentaires retirés, et
   * couvrent les trois étapes que B-04 ajoute.
   */
  const feuille = sansCommentaires(FEUILLE_ANALYSE);
  const etapes = [...feuille.matchAll(/data-etape="?\{?([a-z_]+)/g)].map((m) => m[1]);
  for (const attendu of [
    "prete",
    "en_cours",
    "resultat",
    "incertaine",
    "attente",
    "deja_enregistree",
    "etat_inconnu",
  ]) {
    assert.ok(etapes.includes(attendu), `état manquant : ${attendu}`);
  }
  // Échec et refus sont rendus par le même bloc, `data-etape={etape}`.
  assert.ok(/data-etape=\{etape\}/.test(feuille));
  // L'union NOMMÉE vit dans le module d'état, et la feuille l'importe.
  const union = sansCommentaires(ETAT_REPAS);
  for (const nom of [
    "prete",
    "en_cours",
    "resultat",
    "echec",
    "refus",
    "incertaine",
    "attente",
    "deja_enregistree",
    "etat_inconnu",
  ]) {
    assert.ok(union.includes(`| "${nom}"`), `étape absente de l'union : ${nom}`);
  }
  assert.ok(feuille.includes("type EtapeAnalyse,"), "la feuille importe l'union, elle ne la redéfinit pas");
  assert.ok(!/type EtapeAnalyse\s*=/.test(feuille));
  // Analyse déjà faite, correspondance incertaine : dits à l'élève, dans le CODE.
  assert.ok(feuille.includes('data-etape="deja_enregistree"'));
  assert.ok(feuille.includes("data-aliment-a-verifier"));
});

test("P3-37 : l'analyse ne part JAMAIS d'elle-même", () => {
  // ⚠️ AUCUN `useEffect` : un appel au montage serait payant à chaque
  // ouverture accidentelle de la feuille.
  assert.ok(!/useEffect/.test(FEUILLE_ANALYSE));
  assert.ok(FEUILLE_ANALYSE.includes('data-action="lancer-analyse"'));
  // La clé d'idempotence est dans un `ref`, pas dans un état : un rendu ne
  // doit pas en fabriquer une nouvelle, sinon le double appui paierait deux fois.
  assert.ok(/const cle = useRef<string>\(nouvelleCleIdempotence\(\)\)/.test(FEUILLE_ANALYSE));
  assert.ok(!/useState<string>\(nouvelleCleIdempotence/.test(FEUILLE_ANALYSE));
});

test("P3-38 : la validation passe par UNE RPC transactionnelle, et aucune autre voie", () => {
  /*
   * ⚠️ ASSERTION RÉÉCRITE LE 09/12/2026, SCIEMMENT — CORRECTIONS A-P3-03 ET
   * A-P3-07. Rédaction précédente : « les trois voies existantes sont
   * employées », ce qui décrivait une boucle côté navigateur — précisément le
   * défaut. Ce que le contrôle protège n'a pas changé : aucun second système
   * de journal, aucune écriture directe dans `meal_entries`. Il est devenu
   * plus exigeant : il vérifie en plus l'atomicité et la liaison
   * `analysis_id`, que l'ancienne rédaction ne pouvait pas garantir.
   */
  const code = sansCommentaires(FEUILLE_ANALYSE);
  // La feuille ne connaît ni Supabase, ni les RPC, ni la table.
  assert.ok(!/meal_entries|\.rpc\(|supabase/.test(code));
  // Et elle n'appelle plus les trois voies aliment par aliment.
  for (const voie of ["onAjouterCatalogue", "onAjouterProduit", "onAjouterManuel"]) {
    assert.ok(!code.includes(voie), `${voie} ne doit plus être câblée à l'analyse`);
  }
  assert.ok(code.includes("onEnregistrer("), "une seule voie, transactionnelle");
  assert.ok(code.includes("entreesPourJournal"), "la charge est construite d'un bloc");

  // La RPC délègue aux trois RPC existantes : pas de second système.
  const MIGRATION_P3B = lire(
    "supabase/migrations/20261209090000_analyse_photo_etat_incertain.sql",
  );
  for (const rpc of [
    "public.ajouter_aliment_catalogue(",
    "public.ajouter_aliment_produit(",
    "public.ajouter_aliment_manuel(",
  ]) {
    assert.ok(MIGRATION_P3B.includes(rpc), `${rpc} doit être déléguée`);
  }
  // Et elle estampille `analysis_id` — correction A-P3-07.
  assert.ok(/update public\.meal_entries[\s\S]{0,80}set analysis_id = p_analyse_id/.test(MIGRATION_P3B));
});

test("P3-39 : rejeu neutre — cinq aliments validés deux fois font cinq lignes", () => {
  const MIGRATION_P3B = lire(
    "supabase/migrations/20261209090000_analyse_photo_etat_incertain.sql",
  );
  /*
   * ⚠️ C'EST LE GARDE D'ENTRÉE QUI L'ASSURE, pas la discipline de l'écran.
   * Le défaut A-P3-03 venait de ce que la liste n'était jamais purgée des
   * succès : un échec partiel suivi d'un second appui réécrivait les aliments
   * déjà enregistrés. La fonction refuse désormais de refaire quoi que ce soit
   * si une ligne porte déjà cet `analysis_id`.
   */
  assert.ok(
    /if exists \(\s*select 1 from public\.meal_entries e where e\.analysis_id = p_analyse_id\s*\) then\s*return 0;/.test(
      MIGRATION_P3B,
    ),
    "le rejeu doit être détecté et neutre",
  );
  // Un `source_type` inconnu annule TOUTE la validation, jamais une partie.
  assert.ok(/raise exception 'source_type inconnu/.test(MIGRATION_P3B));
  // Et l'écran garde son garde de réentrance.
  const code = sansCommentaires(FEUILLE_ANALYSE);
  assert.ok(/if \(enregistrement\) return;/.test(code));
  assert.ok(/disabled=\{aliments\.length === 0 \|\| enregistrement\}/.test(code));
});

test("P3-41 : la reprise de photo reste gratuite et ne consomme aucun droit", () => {
  const code = sansCommentaires(FEUILLE_ANALYSE);
  assert.ok(code.includes("onReprendrePhoto"));
  const sectionCode = sansCommentaires(SECTION);
  const bloc = sectionCode.slice(
    sectionCode.indexOf("onReprendrePhoto={"),
    sectionCode.indexOf("onEnregistrer={"),
  );
  assert.ok(bloc.length > 0, "le bloc de reprise doit exister");
  assert.ok(!/ouvrirAnalyse|fetch\(|onEnregistrer\(|onAbandonner\(/.test(bloc));
  assert.ok(bloc.includes("setPhotoOuverte(true)"));
});

test("P3-42 : les macros POUR 100 sont LUES, plus reconstituées", () => {
  /*
   * ⚠️ `ajouter_aliment_manuel` attend des valeurs POUR 100 g/ml : lui passer
   * celles de la portion ferait, pour 150 g, une erreur de 50 %. Depuis le
   * 09/12/2026 la base est transmise par le serveur (`pour100`) et n'est plus
   * reconstituée par une division — correction A-P3-08.
   */
  const aliment = alimentAnalyse({
    libelle: "curry maison",
    origine: "estimation",
    sourceType: "free",
    foodId: null,
    quantite: 200,
    quantiteEffective: 200,
    pour100: { proteines: 10, glucides: 20, lipides: 5 },
    proteines: 20,
    glucides: 40,
    lipides: 10,
    aVerifier: true,
  });
  const pour100 = macrosPour100(aliment);
  assert.notEqual(pour100, null);
  assert.equal(pour100?.proteines, 10);
  assert.equal(pour100?.glucides, 20);
  assert.equal(pour100?.lipides, 5);
  // Une pièce sans poids connu : pas de versement possible.
  const sansPoids = alimentAnalyse({
    ...aliment,
    unite: "piece",
    quantiteEffective: null,
    grammesParUnite: null,
  });
  assert.equal(macrosPour100(sansPoids), null);
  assert.equal(versableAuJournal(sansPoids), false);
  assert.equal(versableAuJournal(aliment), true);
  assert.equal(versableAuJournal(alimentAnalyse({ ...aliment, quantite: 0 })), false);
});

test("P3-43 : corriger une quantité recalcule DEPUIS LA BASE, jamais par division", () => {
  const riz = alimentAnalyse({
    libelle: "riz",
    foodId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
    quantite: 100,
    quantiteEffective: 100,
    pour100: { proteines: 7, glucides: 78, lipides: 0.6 },
    proteines: 7,
    glucides: 78,
    lipides: 0.6,
    calories: 345,
  });
  const double = corrigerQuantite(riz, 200);
  assert.equal(double.quantite, 200);
  assert.equal(double.quantiteEffective, 200);
  assert.equal(double.proteines, 14);
  assert.equal(double.glucides, 156);
  assert.equal(double.calories, Math.round(14 * 4 + 156 * 4 + 1.2 * 9));

  /*
   * ⚠️ NON-RÉGRESSION DU DÉFAUT A-P3-08. Le champ de saisie est un
   * `<input type="number">` : le vider donne `Number("") === 0`. La séquence
   * « vider puis saisir 100 » calculait `facteur = 100 / 0 = Infinity`,
   * l'écran affichait « Infinity kcal », et la validation envoyait des macros
   * nulles ou un `null` que la RPC refusait.
   */
  const vide = corrigerQuantite(riz, 0);
  assert.equal(vide.quantite, 0);
  assert.equal(vide.proteines, 0);
  assert.equal(vide.calories, 0);
  const repris = corrigerQuantite(vide, 100);
  assert.ok(Number.isFinite(repris.proteines), "aucune macro infinie");
  assert.equal(repris.quantite, 100);
  assert.equal(repris.quantiteEffective, 100);
  assert.equal(repris.proteines, 7, "la base a été retrouvée, pas perdue");
  assert.equal(repris.glucides, 78);
  // Une valeur non finie saisie ne contamine rien.
  const absurde = corrigerQuantite(riz, Number.POSITIVE_INFINITY);
  assert.equal(absurde.quantite, 0);
  assert.ok(Number.isFinite(absurde.proteines));
});

test("P3-44 : la clé d'idempotence tient sans contexte sécurisé", () => {
  // ⚠️ `crypto.randomUUID` EXIGE UN CONTEXTE SÉCURISÉ : sur une IP du réseau
  // local en développement, il n'y en a pas. Le repli est donc indispensable.
  const vues = new Set<string>();
  for (let i = 0; i < 50; i += 1) {
    const c = nouvelleCleIdempotence();
    assert.ok(c.startsWith("photo-"));
    assert.ok(c.trim().length >= 8, c);
    vues.add(c);
  }
  assert.equal(vues.size, 50, "les clés doivent être distinctes");
  const source = lire("lib/nutrition/analyse-photo-client.ts");
  assert.ok(source.includes("getRandomValues"), "un repli doit exister");
});

test("P3-45 : la réponse de notre propre route est RELUE, pas crue", () => {
  // Une réponse mal formée ne doit pas peupler le journal de `undefined`.
  const r = lireReponseAnalyse(200, { etat: "analysee", analyseId: "a", aliments: [{ libelle: "" }] });
  assert.equal(r.etat, "analysee");
  assert.equal(r.etat === "analysee" && r.aliments.length, 0, "un aliment sans libellé est écarté");
  // Un état inconnu retombe sur l'indisponibilité, pas sur un faux succès.
  assert.equal(lireReponseAnalyse(200, { etat: "autre" }).etat, "indisponible");
  assert.equal(lireReponseAnalyse(500, null).etat, "indisponible");
  // Les codes nommés sont reconnus.
  assert.equal(lireReponseAnalyse(409, { code: "plafond_atteint", error: "x" }).etat, "refusee");
  assert.equal(lireReponseAnalyse(502, { code: "fournisseur_delai_depasse" }).etat, "echouee");
  assert.equal(lireReponseAnalyse(202, { analyseId: "b" }).etat, "deja_lancee");
});

/* ════════════════════════════════════════════════════════════════════════════
 * CORRECTIONS DE L'AUDIT INDÉPENDANT — les scénarios exigés
 * ════════════════════════════════════════════════════════════════════════════
 * ⚠️ TOUJOURS AUCUN RÉSEAU, AUCUNE BASE. Les contrôles portant sur le SQL
 * lisent le texte de la migration : ce sont des contrôles de contrat. Les
 * contrôles d'images construisent de vrais en-têtes binaires, octet par
 * octet, et les font passer par le module d'inspection.
 */

const MIGRATION_P3B = lire(
  "supabase/migrations/20261209090000_analyse_photo_etat_incertain.sql",
);

/** Le SQL sans ses commentaires `--` : une assertion négative lit le CODE. */
function sqlSansCommentaires(sql: string): string {
  return sql
    .split("\n")
    .filter((l) => !l.trimStart().startsWith("--"))
    .join("\n");
}

/* ═══════════ 1 à 4 : REPRISE, IDEMPOTENCE, ÉTAT INCERTAIN ═══════════ */

test("C-01 : l'idempotence ne regarde QUE les états actifs — A-P3-01", () => {
  /*
   * ⚠️ LE DÉFAUT EXACT QUE CECI FERME. P1 cherchait la clé sans filtrer le
   * statut : une tentative `failed` était retrouvée et rendait `idempotent`,
   * si bien que le bouton « Réessayer » — qui renvoie la même clé — recevait
   * toujours 202. L'élève n'avait d'autre issue que de refermer la feuille,
   * ce qui créait une clé neuve et un SECOND APPEL PAYANT.
   */
  const bloc = MIGRATION_P3B.slice(
    MIGRATION_P3B.indexOf("IDEMPOTENCE FILTRÉE SUR LES ÉTATS ACTIFS"),
  );
  const recherche = bloc.slice(0, bloc.indexOf("if found then"));
  assert.ok(recherche.includes("a.idempotency_key = p_idempotency_key"));
  assert.ok(
    recherche.includes("a.status in ('running', 'succeeded', 'uncertain')"),
    "la recherche par clé doit être restreinte aux états actifs",
  );
  // CONTRE-ÉPREUVE : la rédaction de P1 ne portait pas ce filtre.
  const p1 = MIGRATION_P1.slice(MIGRATION_P1.indexOf("Idempotence D'ABORD"));
  const rechercheP1 = p1.slice(0, p1.indexOf("if found then"));
  assert.ok(
    !rechercheP1.includes("a.status in"),
    "la contre-épreuve suppose que P1 ne filtrait pas : si elle échoue, ce test ne prouve plus rien",
  );
});

test("C-02 : l'index d'idempotence devient partiel, sinon le réessai est impossible", () => {
  /*
   * ⚠️ L'INDEX AUSSI, PAS SEULEMENT LA FONCTION. Un index total sur
   * (repas, clé) aurait refusé l'INSERT d'une seconde tentative portant la
   * même clé, même après un échec certain : la fonction aurait eu le droit de
   * continuer, et la base l'aurait arrêtée par une exception.
   */
  assert.ok(/drop index if exists public\.meal_photo_analyses_idempotence;/.test(MIGRATION_P3B));
  const bloc = MIGRATION_P3B.slice(
    MIGRATION_P3B.indexOf("create unique index meal_photo_analyses_idempotence"),
  );
  assert.ok(bloc.slice(0, 300).includes("where status in ('running', 'succeeded', 'uncertain')"));
  // L'unicité par repas englobe aussi l'état incertain : il bloque le repas.
  const actif = MIGRATION_P3B.slice(
    MIGRATION_P3B.indexOf("create unique index meal_photo_analyses_actif_par_repas"),
  );
  assert.ok(actif.slice(0, 300).includes("where status in ('running', 'succeeded', 'uncertain')"));
});

test("C-03 : une tentative incertaine bloque le repas et ne propose aucun réessai", () => {
  assert.ok(MIGRATION_P3B.includes("row('incertaine'"));
  assert.equal(actionApresVerdict("incertaine"), "resoudre");
  assert.notEqual(actionApresVerdict("incertaine"), "analyser");
  assert.notEqual(actionApresVerdict("incertaine"), "refuser");
  /*
   * ⚠️ DEUX LIGNES RÉÉCRITES LE 12/12/2026 — RAISON ÉCRITE. La rédaction
   * précédente EXIGEAIT le bouton `data-action="abandonner-analyse"` : c'était
   * la décision 1.2 (l'élève abandonne pour libérer le repas). La décision
   * définitive l'interdit — un étudiant ne transforme jamais lui-même une
   * tentative `uncertain` en `failed`. L'assertion est inversée, et
   * complétée : la seule action offerte est une VÉRIFICATION serveur, et
   * seulement quand la base dit que l'appel n'a pas été marqué.
   */
  assert.ok(FEUILLE_ANALYSE.includes('data-etape="incertaine"'));
  const feuille = sansCommentaires(FEUILLE_ANALYSE);
  assert.ok(!feuille.includes("abandonner-analyse"), "aucun bouton d'abandon");
  assert.ok(!/onAbandonner|abandonner\(/.test(feuille), "aucun chemin d'abandon dans le code");
  const bloc = feuille.slice(
    feuille.indexOf('data-etape="incertaine"'),
    feuille.indexOf('{etape === "echec" || etape === "refus"'),
  );
  assert.ok(bloc.length > 200, "le bloc incertain doit être retrouvé");
  assert.ok(!/Réessayer/.test(bloc), "aucun réessai ne doit être offert sur un état incertain");
  assert.ok(!/void lancer\(\)/.test(bloc), "l'état incertain ne doit pas pouvoir relancer l'appel");
  assert.ok(
    bloc.includes('etatExistant.statut === "uncertain" && !etatExistant.appelEmis ? ('),
    "la vérification n'est offerte que si l'appel n'a pas été marqué",
  );
  assert.ok(bloc.includes('data-action="verifier-analyse-incertaine"'));
});

test("C-04 : fermer puis rouvrir la feuille ne contourne pas l'état incertain", () => {
  /*
   * ⚠️ C'EST LA BASE QUI L'INTERDIT, PAS L'ÉCRAN. Une clé neuve à chaque
   * montage était précisément le contournement trouvé par l'audit. Désormais
   * l'index unique par repas inclut `uncertain` : une nouvelle clé sur le même
   * repas trouve la tentative active et reçoit `incertaine`, jamais `ouverte`.
   */
  const bloc = MIGRATION_P3B.slice(MIGRATION_P3B.indexOf("Une tentative active sur ce repas"));
  const recherche = bloc.slice(0, bloc.indexOf("if found then"));
  assert.ok(recherche.includes("a.consumed_meal_id = p_consumed_meal_id"));
  assert.ok(recherche.includes("a.status in ('running', 'succeeded', 'uncertain')"));
  assert.ok(!recherche.includes("idempotency_key"), "la clé ne doit pas restreindre ce contrôle");
});

/* ═══════════ 5 à 8 : FACTURATION, ENVOI, EXCEPTION, PERSISTANCE ═══════════ */

test("C-05 : un délai dépassé devient `uncertain`, jamais `failed` — aucune double facturation", () => {
  assert.equal(etatFournisseur("fournisseur_delai_depasse"), "inconnu");
  assert.equal(statutPourEchec("fournisseur_delai_depasse"), "uncertain");
  // Et le repas reste donc bloqué : pas de second appel possible.
  assert.equal(occupeLeDroit("uncertain"), true);
});

test("C-06 : un échec AVANT envoi reste certain et libère le repas", () => {
  for (const code of [
    "image_invalide",
    "image_trop_lourde",
    "dimensions_invalides",
    "image_incoherente",
    "configuration_absente",
    "appel_non_emis",
  ] as const) {
    assert.equal(etatFournisseur(code), "non_emis", code);
    assert.equal(statutPourEchec(code), "failed", code);
  }
  assert.equal(occupeLeDroit("failed"), false);
  assert.equal(rouvreLeDroit("failed"), true);
});

test("C-07 : un refus 4xx est certain, un 5xx est incertain", () => {
  const cadence = interpreterReponseFournisseur(429, null);
  assert.equal(cadence.ok, false);
  assert.equal(cadence.ok === false && cadence.code, "fournisseur_cadence");
  assert.equal(statutPourEchec("fournisseur_cadence"), "failed");
  const quatreCent = interpreterReponseFournisseur(400, null);
  assert.equal(quatreCent.ok === false && quatreCent.code, "fournisseur_refus");
  assert.equal(statutPourEchec("fournisseur_refus"), "failed");
  const cinqCent = interpreterReponseFournisseur(503, null);
  assert.equal(cinqCent.ok === false && cinqCent.code, "fournisseur_indisponible");
  // ⚠️ 5xx : le fournisseur a REÇU la requête, le modèle a pu tourner.
  assert.equal(statutPourEchec("fournisseur_indisponible"), "uncertain");
});

test("C-08 : une réponse reçue mais illisible reste INCERTAINE — elle a été payée", () => {
  for (const code of ["reponse_illisible", "reponse_non_conforme", "reponse_interrompue"] as const) {
    assert.equal(etatFournisseur(code), "inconnu", code);
    assert.equal(statutPourEchec(code), "uncertain", code);
  }
  /*
   * ⚠️ ASSERTION MODIFIÉE CONSCIEMMENT LE 12/12/2026 — RÉSERVE R-1 DE L'AUDIT
   * INDÉPENDANT FINAL. Elle attendait `fournisseur_refus`, sous le
   * commentaire « un refus explicite du modèle n'a pas produit de travail
   * facturable » : elle figeait donc le défaut. La documentation du
   * fournisseur facture certains refus. Le refus du modèle a désormais son
   * code, et il est INCERTAIN — l'assertion est plus stricte, pas plus lâche.
   */
  const refus = interpreterReponseFournisseur(200, {
    content: [{ type: "text", text: "non" }],
    stop_reason: "refusal",
    usage: { input_tokens: 2100, output_tokens: 5 },
  });
  assert.equal(refus.ok === false && refus.code, "modele_refus");
  assert.equal(statutPourEchec("modele_refus"), "uncertain");
  assert.equal(etatFournisseur("modele_refus"), "inconnu");
});

test("C-09 : la route clôt la tentative sur TOUTE sortie, exception comprise — A-P3-02", () => {
  /*
   * ⚠️ LE FILET QUI MANQUAIT. Sans `try`, une exception pendant la résolution
   * des aliments laissait la tentative `running` pour toujours, et l'index
   * unique partiel rendait le repas définitivement inanalysable.
   */
  assert.ok(/\n  try \{/.test(CORPS_POST), "l'après-ouverture doit être sous try");
  assert.ok(/\} catch \(erreur\) \{/.test(CORPS_POST));
  const bloc = CORPS_POST.slice(CORPS_POST.indexOf("} catch (erreur) {"));
  assert.ok(bloc.includes("cloturerAnalysePhoto"), "le catch doit clore la tentative");
  assert.ok(bloc.includes('statut: "uncertain"'), "l'appel a pu être émis : incertain");
  assert.ok(bloc.includes('errorCode: "fournisseur_etat_inconnu"'));
  // L'ouverture précède le try, la clôture ne peut donc pas être contournée.
  assert.ok(CORPS_POST.indexOf("ouvrirAnalysePhoto") < CORPS_POST.indexOf("\n  try {"));
});

test("C-10 : une persistance échouée après réponse devient INCERTAINE, pas un succès", () => {
  const bloc = CORPS_POST.slice(CORPS_POST.indexOf("if (!ecrit) {"));
  assert.ok(bloc.includes('statut: "uncertain"'));
  assert.ok(bloc.includes('etat: "incertaine"'));
  /*
   * ⚠️ ET LE RÉSULTAT N'EST PLUS RENDU. La rédaction précédente le rendait
   * « puisque l'appel a été payé » — mais l'enregistrement au journal exige
   * une analyse `succeeded` EN BASE : l'élève aurait vu des aliments qu'il
   * n'aurait pas pu valider.
   */
  /*
   * ⚠️ ET LE RÉSULTAT N'EST PLUS RENDU. On borne la lecture au bloc `if
   * (!ecrit)` lui-même : lire plus loin attraperait le `...resultat` de la
   * réponse de SUCCÈS, qui est légitime.
   */
  const blocEcrit = bloc.slice(0, bloc.indexOf("\n    }\n"));
  assert.ok(!/\.\.\.resultat/.test(blocEcrit), "aucun résultat invalidable ne doit être rendu");
  assert.ok(blocEcrit.length > 0 && blocEcrit.length < bloc.length);
});

/* ═══════════ 9 et 10 : ORPHELINES ═══════════ */

test("C-11 : la reprise des orphelines est IMPLÉMENTÉE, et appelée — A-P3-02", () => {
  /*
   * ⚠️ P1 AVAIT ÉCRIT « leur reprise appartient à P3 », ET P3 NE L'AVAIT PAS
   * FAITE : `estOrpheline` et `DELAI_ORPHELINE_MS` existaient sans appelant.
   * Une constante inutilisée n'est pas une implémentation.
   */
  assert.ok(MIGRATION_P3B.includes("create or replace function public.reprendre_analyses_orphelines"));
  assert.ok(MIGRATION_P3B.includes("p_age_minimal interval default interval '5 minutes'"));
  // Elle distingue l'appel émis de l'appel non émis, et c'est tout le point.
  assert.ok(
    /case when v_ligne\.appel_emis then 'uncertain' else 'failed' end/.test(MIGRATION_P3B),
    "le statut doit dépendre de `appel_emis`, jamais du seul délai",
  );
  assert.ok(/then 'fournisseur_etat_inconnu'/.test(MIGRATION_P3B));
  assert.ok(/else 'appel_non_emis' end/.test(MIGRATION_P3B));
  // Et la route l'appelle, AVANT d'ouvrir.
  /*
   * ⚠️ DEUX LIGNES MISES À JOUR LE 11/12/2026 — RAISON ÉCRITE. L'appel est
   * devenu `reprendreAnalysesOrphelines(eleveId)` : la reprise passe par la
   * fonction serveur, qui reçoit l'élève dérivé de la session. La propriété
   * contrôlée — reprise AVANT ouverture — est inchangée, et le contrôle est
   * plus strict : il exige l'élève de la session, pas seulement l'appel.
   */
  assert.ok(CORPS_POST.includes("reprendreAnalysesOrphelines(eleveId)"));
  assert.ok(
    CORPS_POST.indexOf("reprendreAnalysesOrphelines(eleveId)") < CORPS_POST.indexOf("ouvrirAnalysePhoto"),
  );
});

test("C-12 : deux reprises concurrentes ne se doublent pas et ne s'attendent pas", () => {
  assert.ok(
    /for update skip locked/.test(MIGRATION_P3B),
    "sans `skip locked`, deux reprises simultanées se bloqueraient",
  );
  // Idempotence : le prédicat `status = 'running'` est répété sur l'UPDATE.
  const bloc = MIGRATION_P3B.slice(
    MIGRATION_P3B.indexOf("create or replace function public.reprendre_analyses_orphelines"),
  );
  const corps = bloc.slice(0, bloc.indexOf("comment on function"));
  assert.ok(
    (corps.match(/and a\.status = 'running'/g) ?? []).length >= 1,
    "l'UPDATE doit reposer la condition, sinon une seconde passe réécrirait",
  );
  // Et elle ne relance rien.
  assert.ok(!/analyserPhotoRepas|fetch/.test(corps));
});

/* ═══════════ 11 et 12 : PLAFOND TECHNIQUE ═══════════ */

test("C-13 : le plafond technique compte les APPELS ÉMIS, pas les succès — A-P3-04", () => {
  /*
   * ⚠️ LE DÉFAUT : le plafond ne comptait que `running` et `succeeded`. Une
   * tentative `failed` sortait du compte tout en ayant pu être facturée, si
   * bien que la seule borne de dépense réelle était la cadence de route — 12
   * par quart d'heure, soit jusqu'à 1 152 appels par jour pour un plafond
   * affiché de dix.
   */
  assert.ok(MIGRATION_P3B.includes("add column if not exists appel_emis boolean not null default false"));
  const bloc = MIGRATION_P3B.slice(MIGRATION_P3B.indexOf("PLAFOND TECHNIQUE — CORRECTION A-P3-04"));
  const compte = bloc.slice(0, bloc.indexOf("insert into"));
  assert.ok(compte.includes("and a.appel_emis"), "le compte porte sur `appel_emis`");
  assert.ok(compte.includes("at time zone 'Europe/Paris')::date = v_jour"));
  assert.ok(compte.includes("public.plafond_technique_analyses_photo()"));
  assert.ok(compte.includes("row('plafond_technique_atteint'"));
  // Les deux plafonds restent distincts.
  assert.equal(PLAFOND_JOURNALIER, 10);
  assert.equal(PLAFOND_TECHNIQUE_JOURNALIER, 20);
  assert.ok(MIGRATION_P3B.includes("select 20 $$"), "le SQL et le TypeScript doivent s'accorder");
  assert.ok(MIGRATION_P3B.includes("if v_actives >= 10 then"), "le droit commercial reste à dix");
});

test("C-14 : un échec avant envoi ne consomme PAS le plafond technique", () => {
  /*
   * ⚠️ ASSERTION RÉÉCRITE CONSCIEMMENT LE 10/12/2026 — RAISON ÉCRITE.
   *
   * La rédaction précédente exigeait `indexOf("marquerAppelEmis") <
   * indexOf("analyserPhotoRepas")` dans le corps de `POST`. Elle a été
   * satisfaite jusqu'au 10/12, et elle a laissé passer B-03 : le marquage
   * précédait bien l'appel, mais de BEAUCOUP trop — il précédait aussi la
   * lecture de la clé API, si bien qu'en l'absence de configuration vingt
   * tentatives épuisaient le plafond technique sans qu'un octet ne partît.
   *
   * La correction B-03 inverse la mécanique : le marquage est désormais confié
   * à un rendez-vous `avantEnvoi` que `analyserPhotoRepas` appelle lui-même,
   * corps JSON déjà sérialisé, juste avant `fetch`. Le marquage se trouve donc
   * APRÈS `analyserPhotoRepas` dans le texte, et avant l'envoi dans le temps.
   * L'ancienne mesure textuelle n'a plus de sens ; celle-ci est plus stricte,
   * car elle contrôle les trois choses que l'ancienne ne voyait pas : la garde
   * de configuration, l'imbrication du marquage dans le rendez-vous, et
   * l'ordre réel « sérialisation → marquage → envoi » DANS le module serveur.
   *
   * ⚠️ CETTE VÉRIFICATION RESTE TEXTUELLE. L'exécution réelle des sept cas de
   * B-03 est dans `scripts/tests/analyse-photo-b03.mts`, qui appelle le module
   * avec un `fetch` injecté et compte ses invocations.
   */
  assert.ok(MIGRATION_P3B.includes("create or replace function public.marquer_appel_emis"));
  assert.ok(/set appel_emis = true/.test(MIGRATION_P3B));

  // 1. LA CONFIGURATION EST INTERROGÉE AVANT TOUTE CONSOMMATION.
  const garde = CORPS_POST.indexOf("if (!analyseConfiguree())");
  const appel = CORPS_POST.indexOf("await analyserPhotoRepas({");
  const marquage = CORPS_POST.indexOf("await marquerAppelEmis(");
  assert.ok(garde > 0, "la route interroge la configuration du fournisseur");
  assert.ok(garde < appel, "elle le fait avant l'appel");
  const blocGarde = CORPS_POST.slice(garde, appel);
  assert.ok(blocGarde.includes('statut: "failed"'), "le refus clôture en `failed`");
  assert.ok(blocGarde.includes('errorCode: "configuration_absente"'));
  assert.ok(
    !sansCommentaires(blocGarde).includes("marquerAppelEmis"),
    "aucun marquage sur le chemin du refus de configuration",
  );

  // 2. LE MARQUAGE VIT DANS LE RENDEZ-VOUS, PAS AVANT L'APPEL.
  const rendezVous = CORPS_POST.indexOf("avantEnvoi: async () => {");
  assert.ok(rendezVous > appel, "le rendez-vous est un argument de l'appel");
  assert.ok(marquage > rendezVous, "et le marquage est à l'intérieur");

  // 3. SON ÉCHEC ANNULE L'APPEL : un appel parti sans marquage échapperait au
  //    plafond, donc on préfère ne pas l'émettre.
  const blocRefus = CORPS_POST.slice(CORPS_POST.indexOf("if (!appel.ok && marquageRefuse)"));
  assert.ok(blocRefus.startsWith("if (!appel.ok && marquageRefuse)"), "le refus est distingué");
  assert.ok(blocRefus.slice(0, 400).includes('errorCode: "appel_non_emis"'));

  // 4. DANS LE MODULE SERVEUR : sérialisation, PUIS marquage, PUIS envoi.
  const serialisation = MODULE_FOURNISSEUR.indexOf("const corps = JSON.stringify(");
  const rdv = MODULE_FOURNISSEUR.indexOf("await demande.avantEnvoi()");
  const envoi = MODULE_FOURNISSEUR.indexOf("await executer(POINT_ENTREE");
  assert.ok(serialisation > 0 && rdv > 0 && envoi > 0);
  assert.ok(
    serialisation < rdv,
    "le corps est sérialisé AVANT le marquage : la fenêtre ne porte pas le JSON",
  );
  assert.ok(rdv < envoi, "et le marquage est le dernier acte avant l'envoi");
  // Rien ne doit s'intercaler : entre le rendez-vous et le `fetch`, pas d'await.
  const entreDeux = sansCommentaires(MODULE_FOURNISSEUR.slice(rdv, envoi));
  assert.ok(
    !/await (?!executer)/.test(entreDeux.replace("await demande.avantEnvoi()", "")),
    "aucune autre attente entre le marquage et l'envoi",
  );
  // La clé est lue avant le rendez-vous : pas de marquage sans clé.
  const lectureCle = MODULE_FOURNISSEUR.indexOf('code: "configuration_absente"');
  assert.ok(lectureCle > 0 && lectureCle < rdv, "la clé est contrôlée avant tout marquage");

  // 5. LES DEUX COMPTEURS RESTENT CE QU'ILS SONT.
  assert.equal(compteDansLePlafondTechnique(false), false);
  assert.equal(compteDansLePlafondTechnique(true), true);
  assert.equal(compteDansLeDroitJournalier("uncertain"), false);
  assert.equal(compteDansLeDroitJournalier("failed"), false);
  assert.equal(compteDansLeDroitJournalier("succeeded"), true);
});

/* ═══════════ 16 et 17 : L'IMAGE, DANS SES OCTETS ═══════════ */

/** Un PNG minimal, en-tête complet : signature, IHDR, dimensions. */
function pngDe(largeur: number, hauteur: number): Uint8Array {
  const o = new Uint8Array(64);
  o.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  o.set([0x00, 0x00, 0x00, 0x0d], 8);
  o.set([0x49, 0x48, 0x44, 0x52], 12);
  o.set([(largeur >>> 24) & 255, (largeur >>> 16) & 255, (largeur >>> 8) & 255, largeur & 255], 16);
  o.set([(hauteur >>> 24) & 255, (hauteur >>> 16) & 255, (hauteur >>> 8) & 255, hauteur & 255], 20);
  return o;
}

/** Un JPEG minimal : SOI, APP0, puis un SOF0 portant les dimensions. */
function jpegDe(largeur: number, hauteur: number): Uint8Array {
  const o = new Uint8Array(64);
  o.set([0xff, 0xd8], 0);
  // APP0 de longueur 4 (deux octets de longueur + deux de charge).
  o.set([0xff, 0xe0, 0x00, 0x04, 0x00, 0x00], 2);
  // SOF0 : longueur 17, précision 8, hauteur, largeur.
  o.set([0xff, 0xc0, 0x00, 0x11, 0x08], 8);
  o.set([(hauteur >>> 8) & 255, hauteur & 255], 13);
  o.set([(largeur >>> 8) & 255, largeur & 255], 15);
  return o;
}

/** Un WebP étendu (VP8X), dimensions sur 24 bits petit-boutiens. */
function webpDe(largeur: number, hauteur: number): Uint8Array {
  const o = new Uint8Array(64);
  o.set([0x52, 0x49, 0x46, 0x46], 0);
  o.set([0x57, 0x45, 0x42, 0x50], 8);
  o.set([0x56, 0x50, 0x38, 0x58], 12);
  const l = largeur - 1;
  const h = hauteur - 1;
  o.set([l & 255, (l >>> 8) & 255, (l >>> 16) & 255], 24);
  o.set([h & 255, (h >>> 8) & 255, (h >>> 16) & 255], 27);
  return o;
}

const BORNES = { grandCoteMax: 1920, petitCoteMax: 1080, petitCoteMin: 320 };

test("C-15 : les trois formats sont reconnus par leurs octets, et mesurés", () => {
  assert.equal(formatReel(jpegDe(1080, 1440)), "image/jpeg");
  assert.equal(formatReel(pngDe(1080, 1440)), "image/png");
  assert.equal(formatReel(webpDe(1080, 1440)), "image/webp");
  assert.deepEqual(dimensionsJpeg(jpegDe(1080, 1440)), { largeur: 1080, hauteur: 1440 });
  assert.deepEqual(dimensionsPng(pngDe(1080, 1440)), { largeur: 1080, hauteur: 1440 });
  assert.deepEqual(dimensionsWebp(webpDe(1080, 1440)), { largeur: 1080, hauteur: 1440 });
  const bon = inspecterImage(
    jpegDe(1080, 1440),
    { mime: "image/jpeg", largeur: 1080, hauteur: 1440 },
    BORNES,
  );
  assert.equal(bon.ok, true);
});

test("C-16 : un MIME mensonger est refusé — A-P3-05", () => {
  /*
   * ⚠️ LE DÉFAUT : `mime` n'était validé que contre un `z.enum`, c'est-à-dire
   * contre la DÉCLARATION du navigateur. Un client pouvait annoncer
   * `image/jpeg` et envoyer un PNG, ou du texte : un droit P1 était consommé
   * et l'appel partait, facturé.
   */
  const png = inspecterImage(
    pngDe(1080, 1440),
    { mime: "image/jpeg", largeur: 1080, hauteur: 1440 },
    BORNES,
  );
  assert.equal(png.ok, false);
  assert.equal(png.ok === false && png.refus, "format_contredit_la_declaration");

  // Du texte, déclaré image : refusé comme format inconnu.
  const texte = new TextEncoder().encode("ceci n'est pas une image du tout, pas du tout");
  const faux = inspecterImage(
    texte,
    { mime: "image/jpeg", largeur: 1080, hauteur: 1440 },
    BORNES,
  );
  assert.equal(faux.ok === false && faux.refus, "format_inconnu");

  // Un SVG est du texte : il tombe dans le même refus, et n'est jamais décodé.
  const svg = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"><rect/></svg>');
  const refusSvg = inspecterImage(svg, { mime: "image/png", largeur: 1080, hauteur: 1440 }, BORNES);
  assert.equal(refusSvg.ok === false && refusSvg.refus, "format_inconnu");

  // Trop court pour rien conclure : refusé aussi, jamais toléré.
  const court = inspecterImage(
    new Uint8Array(8),
    { mime: "image/png", largeur: 1080, hauteur: 1440 },
    BORNES,
  );
  assert.equal(court.ok === false && court.refus, "octets_insuffisants");
});

test("C-17 : des dimensions réelles au-delà du maximum sont refusées — A-P3-05", () => {
  // Le client annonce une sortie P2 plausible, l'image est énorme.
  const menteur = inspecterImage(
    pngDe(8000, 8000),
    { mime: "image/png", largeur: 1080, hauteur: 1440 },
    BORNES,
  );
  assert.equal(menteur.ok === false && menteur.refus, "dimensions_contredisent_la_declaration");

  // Déclaration honnête, mais hors bornes : refusé pour ce motif-là.
  const honnete = inspecterImage(
    pngDe(8000, 8000),
    { mime: "image/png", largeur: 8000, hauteur: 8000 },
    BORNES,
  );
  assert.equal(honnete.ok === false && honnete.refus, "dimensions_hors_bornes");

  // Un carré de 1920 : chaque côté est sous le maximum, le couple non.
  const carre = inspecterImage(
    jpegDe(1920, 1920),
    { mime: "image/jpeg", largeur: 1920, hauteur: 1920 },
    BORNES,
  );
  assert.equal(carre.ok === false && carre.refus, "dimensions_hors_bornes");

  // Trop petit : refusé également.
  const minuscule = inspecterImage(
    jpegDe(200, 200),
    { mime: "image/jpeg", largeur: 200, hauteur: 200 },
    BORNES,
  );
  assert.equal(minuscule.ok === false && minuscule.refus, "dimensions_hors_bornes");
});

test("C-18 : un JPEG forgé ne fait pas boucler le lecteur d'en-têtes", () => {
  // ⚠️ UN SEGMENT DE LONGUEUR NULLE ferait tourner une boucle naïve sans fin.
  const o = new Uint8Array(64);
  o.set([0xff, 0xd8], 0);
  o.set([0xff, 0xe0, 0x00, 0x00], 2); // longueur 0 : interdite
  assert.equal(dimensionsJpeg(o), null);
  // Un IHDR absent fait échouer la lecture PNG plutôt que de deviner.
  const png = pngDe(100, 100);
  png.set([0x00, 0x00, 0x00, 0x00], 12);
  assert.equal(dimensionsPng(png), null);
  // Des dimensions nulles sont refusées.
  assert.equal(dimensionsPng(pngDe(0, 100)), null);
  assert.equal(dimensionsJpeg(jpegDe(100, 0)), null);
});

test("C-19 : seule la TÊTE du base64 est décodée, pas l'image entière", () => {
  /*
   * ⚠️ DÉCODER 4 Mio POUR LIRE VINGT-QUATRE OCTETS doublerait l'empreinte
   * mémoire du serveur à chaque requête. La tête suffit, et la longueur est
   * ramenée à un multiple de quatre, sans quoi le dernier groupe échouerait.
   */
  const gros = Buffer.concat([
    Buffer.from(pngDe(1080, 1440)),
    Buffer.alloc(300_000, 7),
  ]).toString("base64");
  const tete = teteDecodee(gros);
  assert.ok(tete.length <= 4096 + 3, `tête trop longue : ${tete.length}`);
  assert.ok(tete.length >= 32);
  assert.equal(formatReel(tete), "image/png");
  assert.deepEqual(dimensionsPng(tete), { largeur: 1080, hauteur: 1440 });
  // Une chaîne vide ne lève pas.
  assert.equal(teteDecodee("").length, 0);
});

/* ═══════════ 18 : LE CORPS HTTP ═══════════ */

test("C-20 : le corps est lu SOUS BORNE, pas sur l'en-tête annoncé — A-P3-12", () => {
  /*
   * ⚠️ `content-length` EST DÉCLARATIF ET ABSENT EN TRANSFERT FRAGMENTÉ. La
   * rédaction précédente le lisait puis confiait le corps à `request.json()`,
   * qui n'a aucune borne : le corps entier passait en mémoire avant Zod.
   */
  assert.ok(!ROUTE_CODE.includes("parseJsonBody"), "la lecture non bornée doit avoir disparu");
  assert.ok(ROUTE_CODE.includes("async function lireCorpsBorne"));
  const lecteur = ROUTE_CODE.slice(ROUTE_CODE.indexOf("async function lireCorpsBorne"));
  assert.ok(lecteur.includes("flux.getReader()"), "le flux doit être lu, pas avalé");
  assert.ok(/total \+= value\.byteLength/.test(lecteur), "les octets doivent être comptés");
  assert.ok(/if \(total > maxOctets\)/.test(lecteur));
  assert.ok(lecteur.includes("lecteur.cancel()"), "le flux doit être abandonné au dépassement");
  assert.ok(lecteur.includes('return "trop_volumineux"'));
  // L'en-tête reste un raccourci, pas la garantie.
  assert.ok(lecteur.includes('request.headers.get("content-length")'));
  // Et la lecture vient APRÈS l'authentification.
  assert.ok(CORPS_POST.indexOf("supabase.auth.getUser()") < CORPS_POST.indexOf("lireCorpsBorne"));
});

/* ═══════════ 20 : CORRESPONDANCE AMBIGUË ═══════════ */

test("C-21 : un alias ambigu n'est PAS tranché — A-P3-09", () => {
  /*
   * ⚠️ `.find()` PRENAIT LE PREMIER, dans un ordre que PostgreSQL ne garantit
   * pas, et l'écran affichait « Valeurs du catalogue » — une étiquette de
   * confiance — sur des macros peut-être tirées de l'autre aliment.
   */
  const unAlias = {
    id: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
    name: "Escalope de dinde",
    nutritionUnit: "g",
    proteinPour100: 24,
    glucidePour100: 0,
    lipidePour100: 1,
    poidsPieceG: null,
    viaAlias: "escalope",
  };
  const autreAlias = { ...unAlias, id: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee", name: "Escalope de veau", proteinPour100: 21 };

  const seul = resoudreAliment(alimentVu({ libelle: "escalope" }), {
    parNom: [],
    parAlias: [unAlias],
    produits: [],
  });
  assert.equal(seul.origine, "alias", "un alias unique se résout normalement");
  assert.equal(seul.ambigu, false);

  const deux = resoudreAliment(alimentVu({ libelle: "escalope" }), {
    parNom: [],
    parAlias: [unAlias, autreAlias],
    produits: [],
  });
  assert.equal(deux.origine, "estimation", "deux alias : on ne tranche pas");
  assert.equal(deux.foodId, null, "aucun identifiant ne doit être choisi au hasard");
  assert.equal(deux.ambigu, true);
  assert.equal(deux.aVerifier, true);

  // Deux produits de même nom : même règle.
  const p1 = {
    id: "ffffffff-ffff-4fff-8fff-ffffffffffff",
    name: "Blanc de poulet",
    nutritionUnit: "g",
    proteinPour100: 19,
    glucidePour100: 1,
    lipidePour100: 2,
  };
  const deuxProduits = resoudreAliment(alimentVu(), {
    parNom: [],
    parAlias: [],
    produits: [p1, { ...p1, id: "99999999-9999-4999-8999-999999999999", proteinPour100: 22 }],
  });
  assert.equal(deuxProduits.origine, "estimation");
  assert.equal(deuxProduits.productId, null);
  assert.equal(deuxProduits.ambigu, true);
});

test("C-22 : la lecture des alias est bornée explicitement, pas seulement par la RLS — A-P3-10", () => {
  const lecture = lire("lib/supabase/resolution-aliments-photo.ts");
  const bloc = lecture.slice(lecture.indexOf('.from("food_aliases")'));
  const requete = bloc.slice(0, bloc.indexOf("/*") === -1 ? 600 : Math.min(600, bloc.indexOf("/*")));
  assert.ok(requete.includes('.is("food_catalog.owner_coach_id", null)'));
  assert.ok(requete.includes('.eq("food_catalog.status", "active")'));
  // Ordre déterministe sur les trois lectures.
  assert.ok((lecture.match(/\.order\(/g) ?? []).length >= 3, "les trois lectures doivent être ordonnées");
});

/* ═══════════ 21 : ÉTAT DÉJÀ ANALYSÉ ═══════════ */

test("C-23 : l'état « déjà analysée » est désormais atteignable — A-P3-13, puis B-04", () => {
  /*
   * ⚠️ ASSERTION RÉÉCRITE CONSCIEMMENT LE 10/12/2026 — RAISON ÉCRITE.
   *
   * La rédaction du 09/12 vérifiait que `analyseDejaFaite` TRAVERSAIT les
   * composants (`analyseDejaFaite={analyseDejaFaite === true}`, etc.). Elle
   * était verte, et c'était précisément le défaut B-04 trouvé par le second
   * audit : la propriété traversait tout, mais aucun appelant ne la
   * fournissait, et elle valait donc toujours `false`. Une assertion qui
   * vérifie le passage d'un fil sans vérifier qu'un courant y circule ne
   * prouve rien.
   *
   * Elle vérifie désormais la SOURCE de la valeur — la lecture en base dans
   * le hook — et la chaîne jusqu'au bouton. L'exécution réelle (états,
   * clics, remontage) est dans `scripts/tests/analyse-photo-b04.mts` et dans
   * le banc navigateur `analyse-photo-b04-navigateur.mts`.
   */
  const crochet = sansCommentaires(lire("hooks/useConsumedMeals.ts"));
  const page = sansCommentaires(lire("app/(student)/nutrition/[planId]/page.tsx"));
  const section = sansCommentaires(SECTION);
  const feuille = sansCommentaires(FEUILLE_ANALYSE);
  // 1. La valeur vient de la BASE : le hook lit `meal_photo_analyses`.
  assert.ok(crochet.includes("lireAnalysesPhotoDesRepas(supabase, ids)"));
  assert.ok(crochet.includes("etatsParRepas(ids, lignes, enregistrees)"));
  assert.ok(lire("lib/supabase/consumed-meals.ts").includes('.from("meal_photo_analyses")'));
  // 2. La page la FOURNIT — c'est le maillon qui manquait.
  assert.ok(page.includes("etat: consommation.etatAnalysePhoto,"));
  assert.ok(page.includes("debuter: consommation.debuterAnalysePhoto,"));
  // 3. La section l'interroge pour le conteneur visé, et choisit la feuille.
  assert.ok(section.includes("etatSelonSuivi(analysePhoto, conteneurCible)"));
  assert.ok(section.includes("!lancementAutorise(etatCible) && ("));
  assert.ok(section.includes("lancementAutorise(etatCible) && ("));
  assert.ok(section.includes("analysePhoto={analysePhoto}"), "transmise par StudentMealCard");
  // 4. La feuille ne montre « Lancer l'analyse » que si la base l'autorise.
  assert.ok(feuille.includes("const lancementInterdit = !lancementAutorise(etatExistant);"));
  const garde = feuille.indexOf("{lancementInterdit || photo === null ? (");
  const bouton = feuille.indexOf('data-action="lancer-analyse"');
  assert.ok(garde > 0 && bouton > garde, "le bouton est dans la branche « autorisé » du garde");
  // L'ancien booléen ne circule plus dans le code de la chaîne P3.
  assert.ok(!feuille.includes("analyseDejaFaite"));
  // Et le refus serveur reste la garantie, sans coût : le verdict tombe avant
  // le marquage et avant l'appel.
  assert.ok(MIGRATION_P3B.includes("row('deja_faite'"));
  const ordre = MIGRATION_P3B.indexOf("row('deja_faite'");
  assert.ok(ordre < MIGRATION_P3B.indexOf("insert into public.meal_photo_analyses"));
});

/* ═══════════ 24 : SÉCURITÉ RLS ET RPC ═══════════ */

test("C-24 : les cinq fonctions nouvelles suivent la convention de sécurité", () => {
  const fonctions = [
    "plafond_technique_analyses_photo()",
    "marquer_appel_emis(uuid)",
    "reprendre_analyses_orphelines(interval)",
    "abandonner_analyse_incertaine(uuid)",
    "enregistrer_analyse_photo(uuid, jsonb)",
  ];
  for (const f of fonctions) {
    assert.ok(
      MIGRATION_P3B.includes(`revoke execute on function public.${f} from public;`),
      `${f} : revoke public manquant`,
    );
    assert.ok(
      MIGRATION_P3B.includes(`revoke execute on function public.${f} from anon;`),
      `${f} : revoke anon manquant`,
    );
    assert.ok(
      MIGRATION_P3B.includes(`grant execute on function public.${f} to authenticated;`),
      `${f} : grant authenticated manquant`,
    );
  }
  // Toutes dérivent l'identité, aucune ne l'accepte en paramètre.
  const corpsSql = MIGRATION_P3B.slice(MIGRATION_P3B.indexOf("── 5. OUVERTURE"));
  assert.ok(!/p_student_id/.test(corpsSql), "aucun identifiant d'élève ne doit être reçu");
  assert.equal(
    (corpsSql.match(/public\.current_student_id\(\)/g) ?? []).length >= 5,
    true,
    "chaque fonction doit dériver l'élève",
  );
  // `security definer` et `search_path` sur chacune.
  const definer = (MIGRATION_P3B.match(/security definer/g) ?? []).length;
  const chemins = (MIGRATION_P3B.match(/set search_path to 'public', 'pg_temp'/g) ?? []).length;
  assert.ok(definer >= 6, `security definer : ${definer}`);
  assert.ok(chemins >= 6, `search_path : ${chemins}`);
  // Aucun privilège de table n'est élargi, aucune policy n'est touchée.
  assert.ok(!/create policy|drop policy|alter policy/.test(MIGRATION_P3B));
  assert.ok(!/grant (select|insert|update|delete|all)/i.test(MIGRATION_P3B));
  /*
   * Et aucun `service_role` nulle part — dans le CODE. Les commentaires de la
   * migration en parlent précisément pour dire qu'il n'est pas employé : une
   * assertion négative doit lire le code, pas la prose qui l'explique.
   */
  assert.ok(!/service_role/.test(sqlSansCommentaires(MIGRATION_P3B)));
});

test("C-25 : la migration corrective ne réécrit pas les précédentes", () => {
  // P1 et la correction A-01 restent intactes : l'historique ne bouge pas.
  assert.ok(MIGRATION_P1.includes("check (status in ('running', 'succeeded', 'failed'))"));
  assert.ok(!MIGRATION_P1.includes("uncertain"));
  assert.ok(!MIGRATION_P3.includes("uncertain"));
  // La nouvelle est rejouable : `create or replace`, `if exists`, `if not exists`.
  assert.ok(/drop constraint if exists/.test(MIGRATION_P3B));
  assert.ok(/drop index if exists/.test(MIGRATION_P3B));
  assert.ok(/add column if not exists/.test(MIGRATION_P3B));
  assert.ok(!/\bdrop table\b|\bdelete from\b|\btruncate\b/i.test(MIGRATION_P3B));
  // La signature d'`ouvrir_analyse_photo` ne change pas : l'ACL est conservée.
  assert.ok(
    MIGRATION_P3B.includes("create or replace function public.ouvrir_analyse_photo(\n  p_consumed_meal_id uuid,\n  p_idempotency_key text\n) returns public.verdict_analyse_photo"),
  );
});

test("C-26 : la charge envoyée au journal porte les macros POUR 100, et refuse l'invalide", () => {
  const catalogue = alimentAnalyse({ quantite: 150, quantiteEffective: 150 });
  const libre = alimentAnalyse({
    libelle: "curry maison",
    origine: "estimation",
    sourceType: "free",
    foodId: null,
    quantite: 200,
    quantiteEffective: 200,
    pour100: { proteines: 10, glucides: 20, lipides: 5 },
  });
  const bon = entreesPourJournal([catalogue, libre]);
  assert.equal(bon.ok, true);
  if (bon.ok) {
    assert.equal(bon.entrees.length, 2);
    assert.deepEqual(bon.entrees[0], {
      source_type: "catalog_food",
      food_id: catalogue.foodId,
      quantity: 150,
      unit: "g",
    });
    assert.equal(bon.entrees[1].protein_per_100, 10);
    assert.equal(bon.entrees[1].label, "curry maison");
    // ⚠️ AUCUNE MACRO DE PORTION : la RPC multiplie elle-même.
    assert.notEqual(bon.entrees[1].protein_per_100, 20);
  }
  // Un aliment non versable fait refuser TOUTE la charge, avant l'appel.
  const piece = alimentAnalyse({
    libelle: "oeuf",
    unite: "piece",
    quantiteEffective: null,
    grammesParUnite: null,
    sourceType: "free",
    foodId: null,
    origine: "estimation",
  });
  const mauvais = entreesPourJournal([catalogue, piece]);
  assert.equal(mauvais.ok, false);
  assert.deepEqual(mauvais.ok === false && mauvais.refuses, ["oeuf"]);
});
