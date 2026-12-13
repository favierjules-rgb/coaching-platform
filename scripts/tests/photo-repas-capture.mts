/**
 * Harnais — PHOTO REPAS IA, LOT P2 : CAPTURE ET PRÉPARATION DE L'IMAGE.
 *
 * ────────────────────────────────────────────────────────────────────────────
 * CE QUI EST MESURÉ ICI, ET CE QUI NE PEUT PAS L'ÊTRE
 * ────────────────────────────────────────────────────────────────────────────
 * La règle de dimension est PURE : elle se mesure exactement, et c'est le
 * cœur du lot. Le décodage, l'orientation EXIF et l'encodage, eux, demandent
 * un vrai moteur de rendu — `createImageBitmap` et `<canvas>` n'existent pas
 * dans Node. Le codec est donc INJECTÉ, comme pour les images de recette :
 * ce fichier éprouve l'enchaînement et les refus avec une doublure, et un
 * banc Chromium séparé éprouve le codec réel.
 *
 * ⚠️ LE RESTE EST DU CÂBLAGE, ET C'EST LÀ QUE LES DÉFAUTS SE LOGENT : qu'aucun
 * appel d'IA n'existe, qu'aucun octet ne parte vers un bucket, qu'aucun droit
 * ne soit consommé, et qu'aucun `student_id` ne soit envoyé par le navigateur.
 *
 * Lancement : npm run test:photo-repas-capture
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import {
  CONSEILS_PRISE_DE_VUE,
} from "../../components/student/PhotoRepasSheet";
import {
  PHOTO_REPAS_BAREME_QUALITE,
  PHOTO_REPAS_GRAND_COTE_MAX,
  PHOTO_REPAS_MAX_SOURCE_OCTETS,
  PHOTO_REPAS_MIME_ENTREE,
  PHOTO_REPAS_MIME_SORTIE,
  PHOTO_REPAS_PETIT_COTE_MAX,
  PHOTO_REPAS_PETIT_COTE_MINIMAL,
  PHOTO_REPAS_POIDS_VISE_OCTETS,
  decrireRefusPhoto,
  dimensionsPhotoRepas,
  estCodeRefusPhoto,
  estMimeEntreeAccepte,
  jetonsVisuels,
  preparerPhotoRepas,
  validerSourcePhotoRepas,
  type CodeRefusPhoto,
} from "../../lib/nutrition/photo-repas-image";
import type { RecipeImageCodec } from "../../lib/nutrition/recipe-image-optimizer";

let passed = 0;
let failed = 0;
function test(nom: string, fn: () => void | Promise<void>): Promise<void> {
  return Promise.resolve()
    .then(fn)
    .then(() => {
      passed += 1;
      console.log(`ok - ${nom}`);
    })
    .catch((erreur) => {
      failed += 1;
      console.error(`ÉCHEC - ${nom}`);
      console.error(erreur);
    });
}

function lire(chemin: string): string {
  return readFileSync(new URL(chemin, import.meta.url), "utf8");
}
/** Les assertions négatives se lisent sur le CODE, jamais sur la prose. */
function sansCommentaires(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .split("\n")
    .filter((l) => !l.trim().startsWith("//") && !l.trim().startsWith("*"))
    .join("\n");
}

const FEUILLE = sansCommentaires(lire("../../components/student/PhotoRepasSheet.tsx"));
const MODULE = sansCommentaires(lire("../../lib/nutrition/photo-repas-image.ts"));
const SECTION = sansCommentaires(lire("../../components/student/ConsumedMealSection.tsx"));

/** Doublure de codec : ni canvas ni bitmap, seulement le contrat. */
function codecFactice(options: {
  largeur: number;
  hauteur: number;
  echecDecode?: boolean;
  echecEncode?: boolean;
  /** Octets rendus par qualité, pour éprouver le barème. */
  poids?: (qualite: number) => number;
}): RecipeImageCodec & { appels: { qualites: number[]; dims: { w: number; h: number }[]; liberations: number } } {
  const appels = { qualites: [] as number[], dims: [] as { w: number; h: number }[], liberations: 0 };
  return {
    appels,
    async decode() {
      if (options.echecDecode) throw new Error("décodage impossible");
      return { bitmap: null, width: options.largeur, height: options.hauteur };
    },
    async encode(_d, dims, mime, quality) {
      appels.qualites.push(quality);
      appels.dims.push({ w: dims.width, h: dims.height });
      if (options.echecEncode) return null;
      const octets = options.poids ? options.poids(quality) : 100;
      return { blob: new Blob([new Uint8Array(octets)], { type: mime }), type: mime };
    },
    release() {
      appels.liberations += 1;
    },
  };
}

function fichier(mime: string, octets: number): File {
  return new File([new Uint8Array(Math.max(0, octets))], "repas.jpg", { type: mime });
}

/* ════════════════════════════════════════════════════════════════════════
 * I. LA RÈGLE DE DIMENSION
 * ════════════════════════════════════════════════════════════════════════ */

await test("DIM-01 : la boîte 1920 × 1080 s'applique au GRAND et au PETIT côté", () => {
  // ⚠️ LE CAS QUI PIÈGE : un 4:3 d'iPhone. Borner le seul grand côté donnerait
  // 1920 × 1440, donc un petit côté à 1440 — hors contrat.
  assert.deepEqual(dimensionsPhotoRepas({ width: 4032, height: 3024 }), { width: 1440, height: 1080 });
  assert.deepEqual(dimensionsPhotoRepas({ width: 3024, height: 4032 }), { width: 1080, height: 1440 });
  assert.deepEqual(dimensionsPhotoRepas({ width: 3840, height: 2160 }), { width: 1920, height: 1080 });
  assert.deepEqual(dimensionsPhotoRepas({ width: 3000, height: 3000 }), { width: 1080, height: 1080 });
});

await test("DIM-02 : aucune photo n'est AGRANDIE", () => {
  for (const d of [
    { width: 1280, height: 720 },
    { width: 800, height: 600 },
    { width: 1920, height: 1080 },
    { width: 640, height: 480 },
  ]) {
    assert.deepEqual(dimensionsPhotoRepas(d), d, `${d.width}×${d.height} doit rester inchangée`);
  }
});

await test("DIM-03 : les proportions sont conservées, jamais d'étirement", () => {
  const cas = [
    { width: 4032, height: 3024 }, { width: 3024, height: 4032 }, { width: 6000, height: 4000 },
    { width: 2560, height: 1440 }, { width: 5000, height: 1000 }, { width: 1000, height: 5000 },
  ];
  for (const source of cas) {
    const sortie = dimensionsPhotoRepas(source);
    const rapportSource = source.width / source.height;
    const rapportSortie = sortie.width / sortie.height;
    // Tolérance : l'arrondi au pixel entier, et rien de plus.
    assert.ok(
      Math.abs(rapportSource - rapportSortie) < 0.01,
      `${source.width}×${source.height} → ${sortie.width}×${sortie.height} : rapport ${rapportSortie.toFixed(4)} ≠ ${rapportSource.toFixed(4)}`,
    );
  }
});

await test("DIM-04 : la boîte est TOUJOURS respectée", () => {
  const cas = [
    { width: 8000, height: 8000 }, { width: 6000, height: 4000 }, { width: 4000, height: 6000 },
    { width: 5000, height: 1000 }, { width: 1000, height: 5000 }, { width: 4032, height: 3024 },
  ];
  for (const source of cas) {
    const s = dimensionsPhotoRepas(source);
    assert.ok(Math.max(s.width, s.height) <= PHOTO_REPAS_GRAND_COTE_MAX, `grand côté ${JSON.stringify(s)}`);
    assert.ok(Math.min(s.width, s.height) <= PHOTO_REPAS_PETIT_COTE_MAX, `petit côté ${JSON.stringify(s)}`);
  }
});

await test("DIM-05 : aucune dimension ne tombe à zéro", () => {
  for (const d of [{ width: 9000, height: 1 }, { width: 1, height: 9000 }, { width: 1, height: 1 }]) {
    const s = dimensionsPhotoRepas(d);
    assert.ok(s.width >= 1 && s.height >= 1, JSON.stringify(s));
  }
  assert.deepEqual(dimensionsPhotoRepas({ width: 0, height: 10 }), { width: 0, height: 0 });
});

await test("DIM-06 : le compte de jetons visuels suit la formule officielle", () => {
  // ⌈l/28⌉ × ⌈h/28⌉, vérifiée contre le tableau Anthropic dans le lot P0.
  assert.equal(jetonsVisuels({ width: 1920, height: 1080 }), 2691);
  assert.equal(jetonsVisuels({ width: 1000, height: 1000 }), 1296);
  // ⚠️ CE QUE LA BOÎTE FAIT GAGNER : un 4:3 sort en 1440 × 1080.
  assert.equal(jetonsVisuels(dimensionsPhotoRepas({ width: 4032, height: 3024 })), 2028);
  assert.equal(jetonsVisuels({ width: 0, height: 0 }), 0);
});

/* ════════════════════════════════════════════════════════════════════════
 * II. LES REFUS
 * ════════════════════════════════════════════════════════════════════════ */

await test("VALID-01 : les types acceptés, et eux seuls", () => {
  for (const m of PHOTO_REPAS_MIME_ENTREE) assert.ok(estMimeEntreeAccepte(m), m);
  for (const m of ["image/gif", "image/svg+xml", "application/pdf", "", "text/plain", "video/mp4"]) {
    assert.ok(!estMimeEntreeAccepte(m), m);
  }
  // ⚠️ HEIC ET HEIF SONT ACCEPTÉS : c'est le format par défaut de la pellicule
  // iOS. Les refuser rejetterait une photo de galerie sur deux.
  assert.ok(estMimeEntreeAccepte("image/heic"));
  assert.ok(estMimeEntreeAccepte("image/heif"));
});

await test("VALID-02 : taille et vacuité", () => {
  assert.equal(validerSourcePhotoRepas("image/jpeg", 0), "fichier_vide");
  assert.equal(validerSourcePhotoRepas("image/jpeg", -5), "fichier_vide");
  assert.equal(validerSourcePhotoRepas("application/pdf", 1000), "type_non_supporte");
  assert.equal(validerSourcePhotoRepas("image/jpeg", PHOTO_REPAS_MAX_SOURCE_OCTETS + 1), "fichier_trop_volumineux");
  assert.equal(validerSourcePhotoRepas("image/jpeg", PHOTO_REPAS_MAX_SOURCE_OCTETS), null);
  assert.equal(validerSourcePhotoRepas("image/jpeg", 2_000_000), null);
});

await test("VALID-03 : chaque refus a un code nommé et un message sans jargon", () => {
  const codes: CodeRefusPhoto[] = [
    "aucun_fichier", "type_non_supporte", "fichier_trop_volumineux", "fichier_vide",
    "decodage_impossible", "image_trop_petite", "encodage_impossible",
  ];
  for (const c of codes) {
    assert.ok(estCodeRefusPhoto(c), c);
    const m = decrireRefusPhoto(c);
    assert.ok(m.length > 0 && m.endsWith("."), `${c} : message mal formé`);
    assert.ok(!/blob|mime|canvas|bitmap|codec|null/i.test(m), `${c} : message trop technique`);
  }
  for (const c of ["inconnu", "", "ERREUR"]) assert.ok(!estCodeRefusPhoto(c), c);
});

/* ════════════════════════════════════════════════════════════════════════
 * III. LA PRÉPARATION, AVEC UNE DOUBLURE DE CODEC
 * ════════════════════════════════════════════════════════════════════════ */

await test("PREP-01 : une photo valide ressort préparée, aux bonnes dimensions", async () => {
  const codec = codecFactice({ largeur: 4032, hauteur: 3024 });
  const r = await preparerPhotoRepas(fichier("image/jpeg", 3_000_000), "repas-1", codec);
  assert.ok(r.ok);
  if (!r.ok) return;
  assert.equal(r.largeur, 1440);
  assert.equal(r.hauteur, 1080);
  assert.equal(r.mime, PHOTO_REPAS_MIME_SORTIE);
  assert.equal(r.consumedMealId, "repas-1");
  assert.equal(r.octetsSource, 3_000_000);
  assert.equal(r.jetonsVisuels, 2028);
  assert.equal(codec.appels.liberations, 1, "le bitmap doit être libéré");
});

await test("PREP-02 : la sortie est du JPEG, et le codec reçoit les dimensions calculées", async () => {
  const codec = codecFactice({ largeur: 3840, hauteur: 2160 });
  await preparerPhotoRepas(fichier("image/jpeg", 5_000_000), "repas-2", codec);
  assert.deepEqual(codec.appels.dims[0], { w: 1920, h: 1080 });
});

await test("PREP-03 : aucun fichier, décodage impossible, image trop petite", async () => {
  const r1 = await preparerPhotoRepas(null, "r", codecFactice({ largeur: 10, hauteur: 10 }));
  assert.equal(r1.ok ? "" : r1.code, "aucun_fichier");

  const r2 = await preparerPhotoRepas(
    fichier("image/jpeg", 1000), "r", codecFactice({ largeur: 100, hauteur: 100, echecDecode: true }),
  );
  assert.equal(r2.ok ? "" : r2.code, "decodage_impossible");

  // ⚠️ Une vignette ne permet de distinguer ni aliment ni portion : la refuser
  // évite une estimation inventée et un droit consommé pour rien.
  const r3 = await preparerPhotoRepas(
    fichier("image/jpeg", 1000), "r",
    codecFactice({ largeur: 400, hauteur: PHOTO_REPAS_PETIT_COTE_MINIMAL - 1 }),
  );
  assert.equal(r3.ok ? "" : r3.code, "image_trop_petite");
});

await test("PREP-04 : le barème de qualité descend tant que la photo est lourde", async () => {
  // Trop lourde aux deux premiers crans, acceptable au troisième.
  const codec = codecFactice({
    largeur: 4000, hauteur: 3000,
    poids: (q) => (q >= 0.78 ? PHOTO_REPAS_POIDS_VISE_OCTETS + 1000 : 50_000),
  });
  const r = await preparerPhotoRepas(fichier("image/jpeg", 8_000_000), "r", codec);
  assert.ok(r.ok);
  if (!r.ok) return;
  assert.deepEqual(codec.appels.qualites, [...PHOTO_REPAS_BAREME_QUALITE]);
  assert.equal(r.qualite, 0.7);
});

await test("PREP-05 : rester lourde n'est PAS un refus", async () => {
  // ⚠️ Le coût d'analyse dépend des PIXELS, déjà bornés — pas des octets.
  const codec = codecFactice({
    largeur: 4000, hauteur: 3000, poids: () => PHOTO_REPAS_POIDS_VISE_OCTETS * 3,
  });
  const r = await preparerPhotoRepas(fichier("image/jpeg", 9_000_000), "r", codec);
  assert.ok(r.ok, "une photo lourde mais nette doit passer");
  if (!r.ok) return;
  assert.equal(r.qualite, 0.7, "le barème est allé jusqu'au bout");
});

await test("PREP-06 : un encodage impossible est un refus nommé", async () => {
  const codec = codecFactice({ largeur: 2000, hauteur: 1500, echecEncode: true });
  const r = await preparerPhotoRepas(fichier("image/jpeg", 1_000_000), "r", codec);
  assert.equal(r.ok ? "" : r.code, "encodage_impossible");
  assert.equal(codec.appels.liberations, 1, "le bitmap doit être libéré même en échec");
});

await test("PREP-07 : une photo déjà petite n'est pas dégradée", async () => {
  const codec = codecFactice({ largeur: 1280, hauteur: 720 });
  const r = await preparerPhotoRepas(fichier("image/jpeg", 300_000), "r", codec);
  assert.ok(r.ok);
  if (!r.ok) return;
  assert.equal(r.largeur, 1280);
  assert.equal(r.hauteur, 720);
});

/* ════════════════════════════════════════════════════════════════════════
 * IV. LE PÉRIMÈTRE DU LOT — CE QUI NE DOIT PAS S'Y TROUVER
 * ════════════════════════════════════════════════════════════════════════ */

await test("PERIMETRE-01 : AUCUN appel d'intelligence artificielle", () => {
  const interdits = [
    "anthropic", "ANTHROPIC_API_KEY", "openai", "claude-sonnet", "claude-haiku",
    "api.anthropic.com", "x-api-key", "messages.create",
  ];
  for (const source of [FEUILLE, MODULE, SECTION]) {
    for (const mot of interdits) {
      assert.ok(!source.toLowerCase().includes(mot.toLowerCase()), `« ${mot} » interdit en P2`);
    }
  }
});

await test("PERIMETRE-02 : AUCUN téléversement, AUCUN stockage durable", () => {
  for (const source of [FEUILLE, MODULE]) {
    assert.ok(!/\.storage\b/.test(source), "aucun accès au Storage");
    assert.ok(!/\.upload\(/.test(source), "aucun téléversement");
    assert.ok(!/fetch\(/.test(source), "aucune requête réseau");
    assert.ok(!/\.from\(["']/.test(source), "aucune table visée");
  }
  // L'aperçu vit en mémoire, et il est libéré.
  assert.match(FEUILLE, /URL\.createObjectURL\(/);
  assert.match(FEUILLE, /URL\.revokeObjectURL\(/);
});

await test("PERIMETRE-03 : AUCUN droit consommé, AUCUNE analyse ouverte", () => {
  for (const source of [FEUILLE, MODULE, SECTION]) {
    assert.ok(!/ouvrir_analyse_photo|ouvrirAnalysePhoto/.test(source), "P2 n'ouvre aucune tentative");
    assert.ok(!/cloturer_analyse_photo|cloturerAnalysePhoto/.test(source), "P2 n'en clôt aucune");
    assert.ok(!/meal_photo_analyses/.test(source), "P2 n'écrit pas dans la table P1");
  }
});

await test("PERIMETRE-04 : aucun `student_id` fourni par le navigateur", () => {
  // ⚠️ CLÔTURE D'A-02 : l'identité se résout côté base, depuis le jeton.
  // Un `student_id` voyageant depuis le navigateur rouvrirait exactement la
  // faille que P1 a fermée.
  for (const source of [FEUILLE, MODULE, SECTION]) {
    assert.ok(!/student_id|studentId/.test(source), "aucun student_id ne doit circuler");
  }
  assert.ok(!/service_role|SERVICE_ROLE/.test(FEUILLE + MODULE + SECTION));
  // Ce qui circule, c'est l'identifiant STABLE du repas.
  assert.match(FEUILLE, /consumedMealId/);
});

await test("PERIMETRE-05 : aucun faux état d'analyse", () => {
  // ⚠️ Mesuré sur le CODE : la prose du fichier explique justement pourquoi
  // ces états n'existent pas, et une lecture du texte brut mentirait.
  assert.ok(!/Analyse en cours|Analyse terminée|analyse réussie/i.test(FEUILLE));
  assert.match(FEUILLE, /Préparation de la photo/);
});

await test("PERIMETRE-06 : aucune dépendance ajoutée", () => {
  const paquet = JSON.parse(lire("../../package.json")) as { dependencies: Record<string, string> };
  const attendues = [
    "@supabase/ssr", "@supabase/supabase-js", "jspdf", "lucide-react", "maplibre-gl",
    "next", "react", "react-dom", "resend", "server-only", "stripe", "web-push", "zod", "zxing-wasm",
  ];
  assert.deepEqual(Object.keys(paquet.dependencies).sort(), [...attendues].sort());
});

/* ════════════════════════════════════════════════════════════════════════
 * V. LE PARCOURS, LU DANS LE CODE
 * ════════════════════════════════════════════════════════════════════════ */

await test("UI-01 : les deux sources existent, appareil ET galerie", () => {
  assert.match(FEUILLE, /capture="environment"/);
  assert.match(FEUILLE, /data-source="appareil"/);
  assert.match(FEUILLE, /data-source="galerie"/);
  /*
   * ⚠️ ASSERTION CORRIGÉE APRÈS ÉCHEC, LE 07/12/2026. La première version
   * découpait « les 400 caractères avant data-source="galerie" » et y
   * trouvait le `capture` du champ APPAREIL, qui le précède. Le test était
   * en tort, pas le code. On découpe maintenant chaque élément `<input …/>`
   * et on vérifie le bon.
   */
  const champs = [...FEUILLE.matchAll(/<input[\s\S]*?\/>/g)].map((m) => m[0]);
  const appareil = champs.find((c) => c.includes('data-source="appareil"'));
  const galerie = champs.find((c) => c.includes('data-source="galerie"'));
  assert.ok(appareil && galerie, "les deux champs doivent exister");
  assert.match(appareil!, /capture="environment"/);
  assert.ok(!/capture=/.test(galerie!), "le champ galerie ne doit pas porter `capture`");
  // Et les deux acceptent la même liste de types.
  for (const c of [appareil!, galerie!]) assert.match(c, /accept=\{accept\}/);
});

await test("UI-02 : la reprise est illimitée et gratuite", () => {
  assert.match(FEUILLE, /Reprendre la photo/);
  // ⚠️ SANS CETTE REMISE À ZÉRO, reprendre DEUX FOIS la même photo ne
  // déclenche aucun événement : le navigateur juge la valeur inchangée.
  assert.match(FEUILLE, /evenement\.target\.value = "";/);
  // Rien dans le chemin de reprise ne compte ni ne débite.
  assert.ok(!/droit|credit|quota|debit/i.test(FEUILLE.slice(FEUILLE.indexOf("function reprendre"), FEUILLE.indexOf("function reprendre") + 300)));
});

await test("UI-03 : les sept conseils de prise de vue sont présents", () => {
  assert.equal(CONSEILS_PRISE_DE_VUE.length, 7);
  for (const attendu of ["cadre", "au-dessus", "lumière", "nette", "empilez", "sauces", "repère"]) {
    assert.ok(
      CONSEILS_PRISE_DE_VUE.some((c) => c.toLowerCase().includes(attendu)),
      `conseil manquant : ${attendu}`,
    );
  }
  // Aide NON bloquante : repliée par défaut.
  assert.match(FEUILLE, /<details/);
});

await test("UI-04 : chaque étape est nommée, et aucune n'évoque une analyse", () => {
  const etapes = [...FEUILLE.matchAll(/data-etape="([a-z]+)"/g)].map((m) => m[1]).sort();
  assert.deepEqual([...new Set(etapes)], ["apercu", "choix", "preparation", "refus"]);
});

await test("UI-05 : la feuille est une modale accessible", () => {
  assert.match(FEUILLE, /role="dialog"/);
  assert.match(FEUILLE, /aria-modal="true"/);
  assert.match(FEUILLE, /aria-label=\{`Photographier \$\{titreRepas\}`\}/);
  assert.match(FEUILLE, /aria-label="Fermer"/);
});

await test("ZOOM-01 : la feuille sort par un PORTAIL vers document.body", () => {
  /*
   * ⚠️ C'EST LA TOPOLOGIE QUI REND LE PINCEMENT, ET RIEN D'AUTRE. Rendue en
   * place, la feuille vit dans le `<main>` porteur de
   * `touch-action: pan-x pan-y`, et l'aperçu ne se pince plus. La norme
   * interdisant à un descendant de réautoriser ce qu'un ancêtre a retiré, la
   * seule issue est d'en sortir — comme `MediaModal` le fait déjà pour les
   * photos de progression et les PDF.
   */
  assert.match(FEUILLE, /createPortal\(/);
  assert.match(FEUILLE, /document\.body,\s*\n\s*\);/);
  assert.match(FEUILLE, /import \{ createPortal \} from "react-dom";/);
  // Garde de rendu serveur : `document` n'existe pas côté serveur.
  assert.match(FEUILLE, /typeof document === "undefined"/);
});

await test("ZOOM-02 : aucun geste tactile maison n'a été ajouté", () => {
  /*
   * ⚠️ E19 de pwa-echelle-affichage.mts ne laisse QU'UN fichier écouter le
   * tactile. Réimplémenter un pincement ici aurait exigé d'élargir une règle
   * scellée, pour faire moins bien que le navigateur.
   */
  assert.ok(!/addEventListener\(\s*["']touch/.test(FEUILLE), "aucun écouteur tactile");
  assert.ok(!/onTouch(Start|Move|End)=/.test(FEUILLE), "aucune prop tactile");
  assert.ok(!/gesturestart|gesturechange|gestureend/.test(FEUILLE), "aucun geste WebKit");
  assert.ok(!/preventDefault/.test(FEUILLE), "aucun preventDefault");
  assert.ok(!/touch-action/.test(FEUILLE), "aucun touch-action posé ici");
  assert.ok(!/visualViewport/.test(FEUILLE), "aucune échelle forcée");
});

await test("ZOOM-03 : les safe areas sont reprises, la feuille étant hors coquille", () => {
  // Sortie du `<main>`, elle ne bénéficie plus de son rembourrage : sans
  // cela, le bouton du bas passerait sous la barre d'accueil d'un iPhone.
  assert.match(FEUILLE, /pb-\[max\(1\.25rem,env\(safe-area-inset-bottom\)\)\]/);
});

await test("ZOOM-04 : le défilement de la feuille est préservé", () => {
  assert.match(FEUILLE, /min-h-0 flex-1 overflow-y-auto/);
  // Et la fermeture comme la reprise sont toujours là.
  assert.match(FEUILLE, /aria-label="Fermer"/);
  assert.match(FEUILLE, /Reprendre la photo/);
});

await test("ZOOM-05 : les autres modales ne sont pas touchées", () => {
  // ⚠️ `MediaModal` garde son portail et sa mise en page ; on a repris sa
  // TECHNIQUE, pas son fichier.
  const media = sansCommentaires(lire("../../components/shared/MediaModal.tsx"));
  assert.match(media, /createPortal\(/);
  assert.match(media, /document\.body,/);
  // `AddFoodSheet` n'a PAS été converti : hors périmètre de ce correctif.
  const feuilleAliments = sansCommentaires(lire("../../components/student/AddFoodSheet.tsx"));
  assert.ok(!/createPortal/.test(feuilleAliments), "AddFoodSheet ne doit pas avoir changé");
});

await test("CABLAGE-01 : l'action est offerte sur les repas prescrits ET libres", () => {
  // ⚠️ `ConsumedMealSection` sert les deux : `cibleFigée` distingue un repas
  // prescrit d'un repas libre, et le bouton n'en dépend pas.
  assert.match(SECTION, /data-action="photographier-repas"/);
  assert.match(SECTION, /Photographier mon repas/);
  const bouton = SECTION.slice(SECTION.indexOf('data-action="photographier-repas"') - 300, SECTION.indexOf("Photographier mon repas"));
  assert.ok(!/cibleFigée|cibleFigee/.test(bouton), "le bouton ne doit pas dépendre du type de repas");
});

await test("CABLAGE-02 : l'identifiant du repas vient du MÊME chemin que l'ajout d'aliment", () => {
  assert.match(SECTION, /async function ouvrirPhoto\(\)/);
  assert.match(SECTION, /onOuvrirConteneur\(\)/);
  // Deux appels : celui de l'ajout, celui de la photo. Pas un troisième chemin.
  assert.equal((SECTION.match(/await onOuvrirConteneur\(\)/g) ?? []).length, 2);
  assert.match(SECTION, /consumedMealId=\{conteneurCible\}/);
});

await test("CABLAGE-03 : valider la photo ne crée rien en base", () => {
  /*
   * ⚠️ ASSERTION MISE À JOUR LE 08/12/2026, SCIEMMENT ET AVEC SA RAISON.
   *
   * Rédaction P2 : `assert.match(SECTION, /onPhotoPrete=\{\(\) =>
   * setPhotoOuverte\(false\)\}/)` — « la photo prête ne fait que refermer la
   * feuille ». C'était vrai tant qu'aucune analyse n'existait, et c'est
   * devenu faux avec P3 : la photo est désormais confiée à
   * `AnalysePhotoSheet`.
   *
   * CE QUE CE CONTRÔLE DOIT PROTÉGER N'A PAS CHANGÉ : la photo prête ne doit
   * déclencher AUCUNE écriture. L'assertion n'est donc pas supprimée, elle est
   * réécrite sur le fait réel, et elle est devenue plus exigeante — elle
   * vérifie en plus que la feuille d'analyse ne part pas d'elle-même.
   */
  // La photo prête est RANGÉE dans un état, elle ne part nulle part.
  assert.match(SECTION, /onPhotoPrete=\{\(preparee\) => \{/);
  assert.match(SECTION, /setPhotoAAnalyser\(preparee\)/);

  // Aucune écriture au moment où la photo devient prête : les trois RPC du
  // journal ne sont câblées QUE sur la feuille d'analyse, après validation.
  const bloc = SECTION.slice(
    SECTION.indexOf("onPhotoPrete="),
    SECTION.indexOf("<AnalysePhotoSheet"),
  );
  for (const interdit of ["onAjouterCatalogue(", "onAjouterProduit(", "onAjouterManuel(", "fetch("]) {
    assert.ok(!bloc.includes(interdit), `${interdit} ne doit pas suivre la photo prête`);
  }

  // Et l'analyse ne se lance QUE sur une action explicite : aucun `useEffect`
  // ne la déclenche au montage, ce qui serait payant à chaque photo.
  const FEUILLE_ANALYSE = readFileSync(
    new URL("../../components/student/AnalysePhotoSheet.tsx", import.meta.url),
    "utf8",
  );
  assert.ok(!/useEffect/.test(FEUILLE_ANALYSE), "aucun effet ne doit lancer l'analyse");
  assert.match(FEUILLE_ANALYSE, /data-action="lancer-analyse"/);
  assert.match(FEUILLE_ANALYSE, /onClick=\{\(\) => void lancer\(\)\}/);
});

console.log(`\n${passed} test(s) réussi(s), ${failed} échec(s).`);
if (failed > 0) process.exit(1);
