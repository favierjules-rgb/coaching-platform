import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { build } from "esbuild";
import type { Browser, Page } from "playwright-core";

import { construireBilanMusculaire, type ContexteMusculaire } from "../../lib/bilan-muscles";
import {
  HAUTEUR_STICKER,
  LARGEUR_STICKER,
  PALETTE_STICKER,
  construireModeleSticker,
  ligneMusclesDominants,
  type DesignSticker,
  type ModeleSticker,
  type TypeSticker,
} from "../../lib/bilan-stickers/modele";
import { BACK_ZONES, FRONT_ZONES } from "../../lib/muscle-overlays";
import { construireBilanFinSeance } from "../../lib/session-completion";
import type { AdminExerciseFeedbackEntry, AdminStudentFeedback } from "../../types";

/**
 * B3 — LES DEUX STICKERS, RENDUS POUR DE VRAI DANS CHROMIUM.
 *
 * CE QUE CETTE SUITE PROUVE
 *   Le vrai code de rendu (`lib/bilan-stickers/rendu.ts`, empaqueté par
 *   esbuild, déjà dépendance du projet) tourne dans Chromium, sur les vrais
 *   assets de `public/`, avec un modèle calculé par le VRAI moteur B2. Le PNG
 *   produit par `canvas.toBlob` est ensuite :
 *     - relu octet par octet dans Node (en-tête PNG : 1080 × 1920, RGBA 8 bits) ;
 *     - redécodé par le navigateur (createImageBitmap) pour lire ses pixels :
 *       alpha nul hors de la carte, carte translucide, orange là où un muscle
 *       est sollicité et seulement là.
 *   Les aperçus sont écrits dans un dossier de contrôle pour être REGARDÉS.
 *
 * CE QU'ELLE NE PEUT PAS PROUVER
 *   - le rendu dans Safari iOS (WebKit) et le partage natif vers Instagram ;
 *   - que la composition est belle : ça se regarde, dans les aperçus.
 *
 * PRÉREQUIS (sinon : « NON EXÉCUTÉ », rien de vérifié)
 *   - un Chromium (CHROMIUM_PATH ou emplacements usuels) ;
 *   - les fichiers TTF de Barlow Condensed (500-800) et DM Sans (400-700) dans
 *     SETH_POLICES_DIR (défaut /tmp/polices) — l'app les reçoit de next/font,
 *     qui ne les place pas dans le dépôt.
 */

const RACINE = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const SORTIE = process.env.SETH_APERCUS_DIR ?? "/tmp/b3/apercus";
const POLICES = process.env.SETH_POLICES_DIR ?? "/tmp/polices";

const CANDIDATS = [
  process.env.CHROMIUM_PATH,
  "/opt/pw-browsers/chromium",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
  "/usr/bin/google-chrome",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
].filter((c): c is string => Boolean(c));
const executable = CANDIDATS.find((c) => existsSync(c) && statSync(c).isFile()) ?? null;
if (!executable) {
  console.log("NON EXÉCUTÉ — aucun Chromium trouvé (pose CHROMIUM_PATH). Rien n'a été vérifié.");
  process.exit(0);
}
const FICHIERS_POLICES = {
  "titre-700": "BarlowCondensed-700.ttf",
  "titre-800": "BarlowCondensed-800.ttf",
  "texte-500": "DMSans-500.ttf",
  "texte-700": "DMSans-700.ttf",
} as const;
if (!Object.values(FICHIERS_POLICES).every((f) => existsSync(join(POLICES, f)))) {
  console.log(`NON EXÉCUTÉ — polices absentes de ${POLICES}. Rien n'a été vérifié.`);
  process.exit(0);
}
mkdirSync(SORTIE, { recursive: true });

let réussis = 0;
let échecs = 0;
async function test(nom: string, fn: () => Promise<void>) {
  try {
    await fn();
    réussis += 1;
    console.log(`ok - ${nom}`);
  } catch (erreur) {
    échecs += 1;
    console.error(`ÉCHEC - ${nom}`);
    console.error(erreur);
  }
}

/* ═══ Un bilan réel, calculé par le moteur B2 ═══ */

let n = 0;
const serie = (exerciseId: string, exerciseName: string, loadUsed: string, repsDone: string): AdminExerciseFeedbackEntry => ({
  exerciseId,
  exerciseName,
  setNumber: (n += 1),
  loadUsed,
  repsDone,
  rpe: null,
  comment: "",
});
const trois = (id: string, nom: string, charge: string, reps: string) => [1, 2, 3].map(() => serie(id, nom, charge, reps));

const ENTREES = [
  ...trois("ex-dc", "Développé couché", "80 kg", "10"),
  ...trois("ex-squat", "Squat", "100 kg", "6"),
  ...trois("ex-rowing", "Rowing barre", "70 kg", "10"),
];
const CONTEXTE: ContexteMusculaire = {
  exercicesSeance: [
    { id: "ex-dc", name: "Développé couché", libraryExerciseId: "lib-dc" },
    { id: "ex-squat", name: "Squat", libraryExerciseId: "lib-squat" },
    { id: "ex-rowing", name: "Rowing barre", libraryExerciseId: "lib-rowing" },
  ],
  fiches: new Map([
    ["lib-dc", { muscleGroup: "pectoraux", secondaryMuscles: ["triceps", "épaules"] }],
    ["lib-squat", { muscleGroup: "quadriceps", secondaryMuscles: ["fessiers"] }],
    ["lib-rowing", { muscleGroup: "dos", secondaryMuscles: ["biceps"] }],
  ]),
};
const RETOUR = {
  id: "r1",
  studentId: "e1",
  type: "entrainement",
  sessionId: "s1",
  refLabel: "Séance",
  date: "2026-11-30",
  completed: true,
  rpe: null,
  pain: "",
  comment: "",
  exerciseEntries: ENTREES,
  status: "a-traiter",
  coachReply: "",
  createdAt: "",
  updatedAt: "",
  durationMinutes: 68,
} as unknown as AdminStudentFeedback;

const BILAN = construireBilanFinSeance({ feedback: RETOUR, historique: [] });
const MUSCLES = construireBilanMusculaire(ENTREES, CONTEXTE);
const MODELE = construireModeleSticker({ nomSeance: "Full body force — semaine 3", bilan: BILAN, muscles: MUSCLES });

/* ═══ Empaquetage du vrai code de rendu ═══ */

const paquet = await build({
  stdin: {
    contents: `
      import { genererSticker } from "@/lib/bilan-stickers/rendu";
      window.SethStickers = { genererSticker };
    `,
    resolveDir: RACINE,
    loader: "ts",
  },
  bundle: true,
  format: "iife",
  platform: "browser",
  target: "es2022",
  write: false,
  absWorkingDir: RACINE,
  tsconfig: join(RACINE, "tsconfig.json"),
  logLevel: "silent",
});
const CODE = paquet.outputFiles[0].text;

const HOTE = "http://seth.test";
const POLICES_CSS = (Object.entries(FICHIERS_POLICES) as [string, string][])
  .map(([cle, fichier]) => {
    const [role, graisse] = cle.split("-");
    return `@font-face{font-family:"${role === "titre" ? "SethTitre" : "SethTexte"}";font-weight:${graisse};src:url("/polices/${fichier}") format("truetype");}`;
  })
  .join("");
const RESSOURCES = { polices: { titre: "'SethTitre', sans-serif", texte: "'SethTexte', sans-serif" } };

const TYPES_MIME: Record<string, string> = { webp: "image/webp", svg: "image/svg+xml", ttf: "font/ttf", js: "text/javascript" };

async function preparer(page: Page) {
  // tsx compile les fonctions nommées passées à page.evaluate avec un appel à
  // `__name` (conservation des noms) : on le fournit, neutre, à la page.
  await page.addInitScript(() => {
    (globalThis as unknown as { __name: <T>(f: T) => T }).__name = (f) => f;
  });
  await page.route(`${HOTE}/**`, async (route) => {
    const chemin = new URL(route.request().url()).pathname;
    if (chemin === "/") {
      return route.fulfill({
        contentType: "text/html",
        body: `<!doctype html><html><head><style>${POLICES_CSS}</style></head><body><script src="/paquet.js"></script></body></html>`,
      });
    }
    if (chemin === "/paquet.js") return route.fulfill({ contentType: "text/javascript", body: CODE });
    const fichier = chemin.startsWith("/polices/") ? join(POLICES, chemin.slice(9)) : join(RACINE, "public", chemin);
    if (!existsSync(fichier)) return route.fulfill({ status: 404, body: "" });
    return route.fulfill({ contentType: TYPES_MIME[fichier.split(".").pop() ?? ""] ?? "application/octet-stream", body: readFileSync(fichier) });
  });
  await page.goto(`${HOTE}/`);
}

interface Rendu {
  octets: Buffer;
  rapport: {
    accent: string;
    design: string;
    carte: { x: number; y: number; l: number; h: number };
    textes: { role: string; texte: string; taille: number; x: number; y: number; l: number; h: number }[];
    logo: { x: number; y: number; l: number; h: number };
    illustration: { cle: string; x: number; y: number; l: number; h: number } | null;
    figures: { vue: string; x: number; y: number; l: number; h: number; zonesColorees: string[] }[];
    polices: { titre: boolean; texte: boolean };
  };
}

async function rendre(page: Page, type: TypeSticker, modele: ModeleSticker, accent?: string, design?: DesignSticker): Promise<Rendu> {
  const resultat = await page.evaluate(
    async ({ type, modele, ressources }) => {
      type Generateur = (t: string, m: unknown, r: unknown) => Promise<{ blob: Blob; rapport: unknown }>;
      const { blob, rapport } = await (window as unknown as { SethStickers: { genererSticker: Generateur } }).SethStickers.genererSticker(
        type,
        modele,
        ressources,
      );
      const octets = new Uint8Array(await blob.arrayBuffer());
      let binaire = "";
      for (let i = 0; i < octets.length; i += 1) binaire += String.fromCharCode(octets[i]);
      return { base64: btoa(binaire), rapport };
    },
    { type, modele, ressources: { ...RESSOURCES, ...(accent ? { accent } : {}), ...(design ? { design } : {}) } },
  );
  return { octets: Buffer.from(resultat.base64, "base64"), rapport: resultat.rapport as Rendu["rapport"] };
}

/** Relit le PNG dans le navigateur et rend les pixels demandés [r, g, b, a]. */
async function pixels(page: Page, png: Buffer, points: readonly (readonly [number, number])[]): Promise<number[][]> {
  return page.evaluate(
    async ({ base64, points }) => {
      const octets = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
      const image = await createImageBitmap(new Blob([octets], { type: "image/png" }), { premultiplyAlpha: "none", colorSpaceConversion: "none" });
      const c = document.createElement("canvas");
      c.width = image.width;
      c.height = image.height;
      const ctx = c.getContext("2d", { willReadFrequently: true })!;
      ctx.drawImage(image, 0, 0);
      const d = ctx.getImageData(0, 0, c.width, c.height).data;
      return points.map(([x, y]) => {
        const i = (Math.round(y) * c.width + Math.round(x)) * 4;
        return [d[i], d[i + 1], d[i + 2], d[i + 3]];
      });
    },
    { base64: png.toString("base64"), points },
  );
}

/** Statistiques sur une région : nombre de pixels transparents / orange / opaques. */
async function region(page: Page, png: Buffer, r: { x: number; y: number; l: number; h: number }) {
  return page.evaluate(
    async ({ base64, r }) => {
      const octets = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
      const image = await createImageBitmap(new Blob([octets], { type: "image/png" }), { premultiplyAlpha: "none", colorSpaceConversion: "none" });
      const c = document.createElement("canvas");
      c.width = image.width;
      c.height = image.height;
      const ctx = c.getContext("2d", { willReadFrequently: true })!;
      ctx.drawImage(image, 0, 0);
      const d = ctx.getImageData(Math.round(r.x), Math.round(r.y), Math.max(1, Math.round(r.l)), Math.max(1, Math.round(r.h))).data;
      let total = 0;
      let transparents = 0;
      let orange = 0;
      let blancs = 0;
      let alphaMax = 0;
      for (let i = 0; i < d.length; i += 4) {
        total += 1;
        const [rr, gg, bb, aa] = [d[i], d[i + 1], d[i + 2], d[i + 3]];
        alphaMax = Math.max(alphaMax, aa);
        if (aa === 0) transparents += 1;
        if (aa > 200 && rr > 180 && rr - bb > 120 && gg > 40 && gg < 170) orange += 1;
        if (aa > 200 && rr > 230 && gg > 230 && bb > 230) blancs += 1;
      }
      return { total, transparents, orange, blancs, alphaMax };
    },
    { base64: png.toString("base64"), r },
  );
}

/** En-tête PNG lu dans Node : signature, IHDR, dimensions, profondeur, type de couleur. */
function lireIhdr(png: Buffer) {
  assert.deepEqual([...png.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10], "signature PNG");
  assert.equal(png.subarray(12, 16).toString("ascii"), "IHDR");
  return { largeur: png.readUInt32BE(16), hauteur: png.readUInt32BE(20), profondeur: png[24], typeCouleur: png[25] };
}

/** Un point INTÉRIEUR d'une zone : le centre de la boîte de ses contours, s'il est dedans, sinon le plus proche. */
async function pointInterieur(page: Page, paths: string[]): Promise<[number, number]> {
  return page.evaluate((paths) => {
    const ctx = document.createElement("canvas").getContext("2d")!;
    const p2 = paths.map((d) => new Path2D(d));
    const nombres = paths.join(" ").match(/-?\d+(\.\d+)?/g)!.map(Number);
    // Recherche en grille fine dans une boîte large ; on garde le point le plus « profond ».
    let meilleur: [number, number] = [0, 0];
    let profondeur = -1;
    const max = Math.max(...nombres.filter((v) => v > 0 && v < 1000));
    for (let y = 0; y < Math.min(960, max + 1); y += 3) {
      for (let x = 0; x < 420; x += 3) {
        if (!p2.some((p) => ctx.isPointInPath(p, x, y))) continue;
        let r = 0;
        while (r < 40 && [[r, 0], [-r, 0], [0, r], [0, -r]].every(([dx, dy]) => p2.some((p) => ctx.isPointInPath(p, x + dx, y + dy)))) r += 1;
        if (r > profondeur) {
          profondeur = r;
          meilleur = [x, y];
        }
      }
    }
    return meilleur;
  }, paths);
}

/** Aucun texte n'en recouvre un autre (boîtes consignées par le rendu). */
function sansChevauchement(textes: Rendu["rapport"]["textes"]) {
  for (let i = 0; i < textes.length; i += 1) {
    for (let j = i + 1; j < textes.length; j += 1) {
      const a = textes[i];
      const b = textes[j];
      const disjoints = a.x + a.l <= b.x || b.x + b.l <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y;
      assert.ok(disjoints, `« ${a.texte} » chevauche « ${b.texte} »`);
    }
  }
}

const { chromium } = await import("playwright-core");
const navigateur: Browser = await chromium.launch({ executablePath: executable, headless: true });
const page = await navigateur.newPage({ viewport: { width: 1200, height: 900 } });
await preparer(page);

const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");
const rendus: Partial<Record<TypeSticker, Rendu>> = {};

/* ═══ Les deux PNG ═══ */

for (const type of ["tonnage", "anatomie"] as const) {
  await test(`P1-${type}. PNG réel : 1080 × 1920, RGBA 8 bits`, async () => {
    const rendu = await rendre(page, type, MODELE);
    rendus[type] = rendu;
    writeFileSync(join(SORTIE, `sticker-${type}.png`), rendu.octets);
    const ihdr = lireIhdr(rendu.octets);
    assert.deepEqual(ihdr, { largeur: LARGEUR_STICKER, hauteur: HAUTEUR_STICKER, profondeur: 8, typeCouleur: 6 });
  });

  await test(`P2-${type}. tout ce qui est HORS de la carte est transparent (alpha = 0)`, async () => {
    const { octets, rapport } = rendus[type]!;
    const c = rapport.carte;
    const coins = await pixels(page, octets, [
      [0, 0],
      [LARGEUR_STICKER - 1, 0],
      [0, HAUTEUR_STICKER - 1],
      [LARGEUR_STICKER - 1, HAUTEUR_STICKER - 1],
    ]);
    for (const p of coins) assert.equal(p[3], 0, `coin ${p}`);
    // Les quatre bandes extérieures, entièrement : pas un seul pixel opaque.
    for (const bande of [
      { x: 0, y: 0, l: LARGEUR_STICKER, h: c.y - 2 },
      { x: 0, y: c.y + c.h + 2, l: LARGEUR_STICKER, h: HAUTEUR_STICKER - (c.y + c.h + 2) },
      { x: 0, y: c.y, l: c.x - 2, h: c.h },
      { x: c.x + c.l + 2, y: c.y, l: LARGEUR_STICKER - (c.x + c.l + 2), h: c.h },
    ]) {
      const r = await region(page, octets, bande);
      assert.equal(r.transparents, r.total, `bande ${JSON.stringify(bande)} : ${r.total - r.transparents} pixels non transparents`);
    }
    // Les coins ARRONDIS de la carte eux-mêmes sont transparents : aucun rectangle autour.
    const [coinArrondi] = await pixels(page, octets, [[c.x + 4, c.y + 4]]);
    assert.equal(coinArrondi[3], 0, "coin arrondi de la carte");
  });

  await test(`P3-${type}. la carte est un noir SEMI-transparent`, async () => {
    const { octets, rapport } = rendus[type]!;
    const c = rapport.carte;
    // Dans la marge intérieure gauche, à mi-hauteur : ni texte, ni image.
    const [p] = await pixels(page, octets, [[c.x + 24, c.y + c.h / 2]]);
    assert.ok(p[3] >= 140 && p[3] <= 180, `alpha de carte ${p[3]} (attendu ≈ 158)`);
    assert.ok(p[0] < 20 && p[1] < 20 && p[2] < 20, `couleur de carte ${p}`);
  });

  await test(`P4-${type}. polices réellement chargées, textes DANS la carte`, async () => {
    const { rapport } = rendus[type]!;
    assert.deepEqual(rapport.polices, { titre: true, texte: true });
    const c = rapport.carte;
    for (const t of rapport.textes) {
      assert.ok(t.x >= c.x + 64 - 0.5 && t.x + t.l <= c.x + c.l - 64 + 0.5, `« ${t.texte} » déborde horizontalement`);
      assert.ok(t.y >= c.y + 64 - 0.5 && t.y + t.h <= c.y + c.h - 64 + 0.5, `« ${t.texte} » déborde verticalement`);
    }
    assert.ok(rapport.logo.x >= c.x + 64 && rapport.logo.y >= c.y + 64);
    sansChevauchement(rapport.textes);
  });
}

/** La ligne compacte des muscles, telle que dessinée. */
function ligneMuscles(rapport: Rendu["rapport"]) {
  return rapport.textes.filter((t) => t.role === "muscles-ligne").map((t) => t.texte);
}
const LIGNE_ATTENDUE = ligneMusclesDominants(MODELE.dominantsSeries);

await test("T1. tonnage : nom, chiffre, DURÉE et muscles dominants AVEC leurs séries", async () => {
  const { rapport } = rendus.tonnage!;
  const roles = Object.fromEntries(rapport.textes.map((t) => [t.role, t.texte]));
  assert.equal(roles["nom-seance"], "FULL BODY FORCE — SEMAINE 3");
  assert.equal(roles.tonnage, MODELE.tonnage);
  assert.equal(roles["stat-libelle-0"], "DURÉE");
  assert.equal(roles["stat-valeur-0"], MODELE.duree);
  // Règle définitive du 01/12/2026 : 1 série par série réalisée, au muscle
  // PRINCIPAL seul. Développé, squat, rowing : 3 séries chacun → pectoraux 3,
  // quadriceps 3, dos 3 (triceps, épaules, fessiers, biceps : 0) ; ex aequo
  // départagés au tonnage pondéré : pectoraux 2400 × 0,6 = 1440 ; dos
  // 2100 × 0,6 = 1260 ; quadriceps 1800 × 0,6 = 1080.
  // ⚠️ Attendu modifié le 01/12/2026 : avant, « 2 Pectoraux / 2 Dos ».
  assert.equal(LIGNE_ATTENDUE, "3 Pectoraux / 3 Dos / 3 Quadriceps");
  assert.deepEqual(ligneMuscles(rapport), [LIGNE_ATTENDUE], "une SEULE ligne");
  assert.equal(roles["muscles-libelle"], "MUSCLES DOMINANTS");
});

await test("T1b. anatomie : tonnage, DURÉE et les mêmes muscles avec leurs séries", async () => {
  const { rapport } = rendus.anatomie!;
  const roles = Object.fromEntries(rapport.textes.map((t) => [t.role, t.texte]));
  assert.equal(roles["stat-valeur-0"], MODELE.tonnage);
  assert.equal(roles["stat-libelle-1"], "DURÉE");
  assert.equal(roles["stat-valeur-1"], MODELE.duree);
  assert.deepEqual(ligneMuscles(rapport), [LIGNE_ATTENDUE], "la même ligne que la carte tonnage");
  // Le bloc muscles est SOUS les silhouettes, au-dessus de la légende.
  const bas = rapport.figures[0].y + rapport.figures[0].h;
  const nom = rapport.textes.find((t) => t.role === "muscles-ligne")!;
  const legende = rapport.textes.find((t) => t.role === "legende-sollicites")!;
  assert.ok(nom.y > bas && nom.y < legende.y);
});

await test("T2. sous 300 kg : illustration NEUTRE, « Soulevé pendant la séance » seul", async () => {
  const modele = construireModeleSticker({ nomSeance: "Mobilité", bilan: { ...BILAN, tonnageKg: 250 }, muscles: MUSCLES });
  assert.equal(modele.equivalence, null);
  const { rapport, octets } = await rendre(page, "tonnage", modele);
  writeFileSync(join(SORTIE, "equivalence-00-aucune-250-kg.png"), octets);
  assert.equal(rapport.illustration?.cle, "neutre");
  assert.ok(!rapport.textes.some((t) => t.role === "equivalence"));
  assert.equal(rapport.textes.find((t) => t.role === "legende-tonnage")?.texte, "SOULEVÉ PENDANT LA SÉANCE");
  const r = await region(page, octets, rapport.illustration!);
  assert.ok(r.blancs > 5000 && r.orange > 1000, `illustration réellement dessinée (${r.blancs} blancs, ${r.orange} orange)`);
});

/** Rend un tonnage et vérifie l'illustration, sa place et la phrase sous le chiffre. */
async function verifierEquivalence(nomFichier: string, tonnageKg: number, cle: string, phrase: string) {
  const modele = construireModeleSticker({ nomSeance: "Jambes lourdes", bilan: { ...BILAN, tonnageKg }, muscles: MUSCLES });
  assert.equal(modele.equivalence?.illustration, cle);
  const { octets, rapport } = await rendre(page, "tonnage", modele);
  writeFileSync(join(SORTIE, nomFichier), octets);
  const ill = rapport.illustration!;
  const c = rapport.carte;
  assert.equal(ill.cle, cle);
  assert.ok(ill.x >= c.x + 64 && ill.x + ill.l <= c.x + c.l - 64 && ill.y > c.y && ill.y + ill.h < c.y + c.h);
  const r = await region(page, octets, ill);
  assert.ok(r.blancs > 1500 && r.orange > 200, `${cle} : ${r.blancs} blancs, ${r.orange} orange`);
  const eq = rapport.textes.find((t) => t.role === "equivalence")!;
  assert.equal(eq.texte, phrase);
  const legende = rapport.textes.find((t) => t.role === "legende-tonnage")!;
  assert.ok(eq.y >= legende.y + legende.h, "la phrase vient APRÈS « Soulevé pendant la séance »");
  sansChevauchement(rapport.textes);
}

await test("T3. les 11 paliers, rendus pour de vrai, chacun à un tonnage réaliste", async () => {
  const cas: [number, string, string][] = [
    [340, "piano", "L'équivalent d'un piano à queue"],
    [1_250, "girafe", "L'équivalent d'une girafe adulte"],
    [1_540, "voiture", "L'équivalent d'une voiture familiale"],
    [3_400, "hippopotame", "L'équivalent de 2 hippopotames"],
    [6_300, "elephant", "L'équivalent d'un éléphant d'Afrique"],
    [17_300, "t-rex", "L'équivalent de 2 T-Rex"],
    [19_800, "camion", "L'équivalent d'un camion en prise de masse"],
    [26_000, "maison", "L'équivalent de la maison du coach"],
    [86_000, "avion", "L'équivalent de 2 Airbus A320"],
    [151_000, "terre", "Plus lourd qu'une baleine bleue"],
    [150_000, "baleine", "L'équivalent d'une baleine bleue"],
  ];
  for (const [i, [kg, cle, phrase]] of cas.entries()) {
    await verifierEquivalence(`equivalence-${String(i + 1).padStart(2, "0")}-${cle}.png`, kg, cle, phrase);
  }
});

await test("T4. nom de séance très long : réduit puis tronqué « … », jamais débordant", async () => {
  const modele = { ...MODELE, nomSeance: "Séance haut du corps hypertrophie avec superséries et travail excentrique lent semaine 12" };
  const { rapport } = await rendre(page, "tonnage", modele);
  const nom = rapport.textes.find((t) => t.role === "nom-seance")!;
  assert.equal(nom.taille, 48);
  assert.ok(nom.texte.endsWith("…"));
  assert.ok(nom.x + nom.l <= rapport.carte.x + rapport.carte.l - 64 + 0.5);
});

await test("T5. tonnage non chiffrable : aucune valeur inventée", async () => {
  const modele = { ...MODELE, tonnage: null, tonnageKg: null };
  const { rapport, octets } = await rendre(page, "tonnage", modele);
  writeFileSync(join(SORTIE, "controle-tonnage-non-chiffrable.png"), octets);
  assert.equal(rapport.textes.find((t) => t.role === "tonnage")?.texte, "Tonnage non chiffrable");
  assert.ok(!rapport.textes.some((t) => /\d+ ?(kg|t)\b/.test(t.texte)));
});

await test("T6. ligne des muscles : 2 et 3 muscles, noms longs, les deux cartes — une ligne, aucun « série », rien ne déborde", async () => {
  const cas: { nom: string; dominants: { libelle: string; series: number }[] }[] = [
    // ⚠️ Entrées entières depuis le 01/12/2026 (l'affichage n'arrondit plus) ; avant 5,2 / 5,6.
    { nom: "deux", dominants: [{ libelle: "Dos", series: 5 }, { libelle: "Triceps", series: 6 }] },
    // Demi-séries : montrées telles quelles, jamais arrondies.
    { nom: "demi-series", dominants: [{ libelle: "Épaules", series: 1.5 }, { libelle: "Biceps", series: 2.5 }, { libelle: "Dos", series: 1 }] },
    {
      nom: "trois-longs",
      dominants: [
        { libelle: "Quadriceps", series: 12 },
        { libelle: "Avant-bras", series: 10.6 },
        { libelle: "Pectoraux", series: 9.4 },
      ],
    },
    // Trop large au corps normal : la ligne RÉDUIT, sans rien couper.
    {
      nom: "reduite",
      dominants: [
        { libelle: "Quadriceps", series: 12 },
        { libelle: "Avant-bras", series: 11 },
        { libelle: "Pectoraux", series: 10 },
        { libelle: "Lombaires", series: 9 },
      ],
    },
    // Au-delà de toute étiquette réelle : le repli « … » doit tenir dans la carte.
    {
      nom: "extreme",
      dominants: [
        { libelle: "Muscle au nom vraiment très très long", series: 12 },
        { libelle: "Un deuxième nom démesurément long", series: 11 },
        { libelle: "Et encore un troisième", series: 10 },
      ],
    },
  ];
  for (const c of cas) {
    const modele = { ...MODELE, dominantsSeries: c.dominants, dominants: c.dominants.map((d) => d.libelle) };
    for (const type of ["tonnage", "anatomie"] as const) {
      const { rapport, octets } = await rendre(page, type, modele);
      writeFileSync(join(SORTIE, `muscles-${c.nom}-${type}.png`), octets);
      const lignes = rapport.textes.filter((t) => t.role === "muscles-ligne");
      assert.equal(lignes.length, 1, `${c.nom}/${type} : une seule ligne`);
      const l = lignes[0];
      if (c.nom === "extreme") assert.ok(l.texte.endsWith("…"), l.texte);
      else assert.equal(l.texte, ligneMusclesDominants(c.dominants));
      if (c.nom === "demi-series") assert.equal(l.texte, "1,5 Épaules / 2,5 Biceps / 1 Dos");
      // Réduite au PLUS GRAND corps qui tient (36 px mesuré), pas d'un coup au minimum.
      if (c.nom === "reduite") assert.ok(l.taille < 52 && l.taille > 30, `corps ${l.taille}`);
      assert.ok(!rapport.textes.some((t) => /s[ée]rie/i.test(t.texte)), `${c.nom}/${type} : « série » présent`);
      const carte = rapport.carte;
      assert.ok(l.x >= carte.x + 64 - 0.5 && l.x + l.l <= carte.x + carte.l - 64 + 0.5, `${c.nom}/${type} : déborde (${l.x + l.l})`);
      sansChevauchement(rapport.textes);
      assert.deepEqual(lireIhdr(octets), { largeur: 1080, hauteur: 1920, profondeur: 8, typeCouleur: 6 });
      // Nombres et noms en BLANC : aucun pixel d'accent sur la ligne.
      assert.equal(await compterTeinte(page, octets, { x: l.x, y: l.y - 4, l: l.l, h: l.h + 12 }, rapport.accent), 0, `${c.nom}/${type} : accent sur la ligne`);
      const r = await region(page, octets, { x: l.x, y: l.y, l: l.l, h: l.h });
      assert.ok(r.blancs > 200, `${c.nom}/${type} : texte blanc absent`);
    }
  }
  assert.equal(ligneMusclesDominants(cas[0].dominants), "5 Dos / 6 Triceps");
});

/* ═══ Couleurs ═══ */

/**
 * Pixels opaques et saturés dont la couleur est un multiple de `hex` (même
 * teinte, toute luminosité), à 10 près par canal.
 */
async function compterTeinte(page: Page, png: Buffer, r: { x: number; y: number; l: number; h: number }, hex: string): Promise<number> {
  return page.evaluate(
    async ({ base64, r, hex }) => {
      const octets = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
      const image = await createImageBitmap(new Blob([octets], { type: "image/png" }), { premultiplyAlpha: "none", colorSpaceConversion: "none" });
      const c = document.createElement("canvas");
      c.width = image.width;
      c.height = image.height;
      const ctx = c.getContext("2d", { willReadFrequently: true })!;
      ctx.drawImage(image, 0, 0);
      const d = ctx.getImageData(Math.round(r.x), Math.round(r.y), Math.round(r.l), Math.round(r.h)).data;
      const a = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
      const n2 = a[0] ** 2 + a[1] ** 2 + a[2] ** 2;
      let compte = 0;
      for (let i = 0; i < d.length; i += 4) {
        if (d[i + 3] < 230) continue;
        const p = [d[i], d[i + 1], d[i + 2]];
        if (Math.max(...p) - Math.min(...p) < 60) continue;
        const k = (p[0] * a[0] + p[1] * a[1] + p[2] * a[2]) / n2;
        if (k < 0.35) continue;
        if ([0, 1, 2].every((ch) => Math.abs(p[ch] - Math.min(255, a[ch] * k)) <= 10)) compte += 1;
      }
      return compte;
    },
    { base64: png.toString("base64"), r, hex },
  );
}

/** Plus proche multiple de l'accent (relief conservé) : écart résiduel par canal. */
function ecartALaTeinte(p: number[], hex: string): number {
  const a = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const k = (p[0] * a[0] + p[1] * a[1] + p[2] * a[2]) / (a[0] ** 2 + a[1] ** 2 + a[2] ** 2);
  return Math.max(...[0, 1, 2].map((c) => Math.abs(p[c] - Math.min(255, a[c] * k))));
}

await test("K1. les 8 couleurs : accent remplacé partout, blanc, gris et carte inchangés", async () => {
  const modele = construireModeleSticker({ nomSeance: "Dos biceps", bilan: { ...BILAN, tonnageKg: 8_400 }, muscles: MUSCLES });
  const reference = { tonnage: await rendre(page, "tonnage", modele), anatomie: await rendre(page, "anatomie", modele) };
  const zone = (vue: 0 | 1, nom: string) => {
    const z = (vue === 0 ? FRONT_ZONES : BACK_ZONES).filter((x) => x.zone === nom).flatMap((x) => x.paths);
    return pointInterieur(page, z);
  };
  const [pecs, mollets] = [await zone(0, "pectoraux"), await zone(1, "mollets")];
  const versSticker = (r: Rendu, vue: 0 | 1, [sx, sy]: [number, number]) => {
    const f = r.rapport.figures[vue];
    const t = vue === 0 ? { l: 396, h: 956 } : { l: 410, h: 958 };
    return [f.x + (sx * f.l) / t.l, f.y + (sy * f.h) / t.h] as const;
  };
  const [pRefCarte, pRefMollets] = await pixels(page, reference.anatomie.octets, [
    [reference.anatomie.rapport.carte.x + 24, reference.anatomie.rapport.carte.y + 300],
    versSticker(reference.anatomie, 1, mollets),
  ]);

  for (const couleur of PALETTE_STICKER) {
    const t = await rendre(page, "tonnage", modele, couleur.hex);
    const a = await rendre(page, "anatomie", modele, couleur.hex);
    writeFileSync(join(SORTIE, `couleur-${couleur.id}-tonnage.png`), t.octets);
    writeFileSync(join(SORTIE, `couleur-${couleur.id}-anatomie.png`), a.octets);
    assert.equal(t.rapport.accent, couleur.hex);
    assert.equal(a.rapport.accent, couleur.hex);
    // Format et transparence inchangés.
    for (const r of [t, a]) assert.deepEqual(lireIhdr(r.octets), { largeur: 1080, hauteur: 1920, profondeur: 8, typeCouleur: 6 });

    // Illustration : la partie accent prend la couleur choisie, le BLANC ne bouge pas.
    const ill = t.rapport.illustration!;
    const [refIll, ilCouleur] = [await region(page, reference.tonnage.octets, ill), await region(page, t.octets, ill)];
    assert.equal(ilCouleur.blancs, refIll.blancs, `${couleur.nom} : le blanc de l'illustration a changé`);
    // Muscles sollicités : la teinte choisie, relief compris.
    const [pPecs, pMollets, pCarte] = await pixels(page, a.octets, [versSticker(a, 0, pecs), versSticker(a, 1, mollets), [a.rapport.carte.x + 24, a.rapport.carte.y + 300]]);
    assert.ok(ecartALaTeinte(pPecs, couleur.hex) <= 14, `${couleur.nom} : pectoraux ${pPecs}`);
    assert.deepEqual(pMollets, pRefMollets, `${couleur.nom} : mollets non sollicités modifiés`);
    assert.deepEqual(pCarte, pRefCarte, `${couleur.nom} : fond de carte modifié`);
    // Aucune trace de l'orange SETH quand une autre couleur est choisie.
    if (couleur.id !== "orange-seth") {
      for (const r of [t, a]) {
        const restes = await compterTeinte(page, r.octets, r.rapport.carte, "#FF6B1A");
        assert.equal(restes, 0, `${couleur.nom} : ${restes} pixels encore orange SETH`);
      }
    }
    assert.ok((await compterTeinte(page, t.octets, t.rapport.carte, couleur.hex)) > 1500, `${couleur.nom} absent de la carte tonnage`);
  }
});

/* ═══ Anatomie ═══ */

const ZONES_ATTENDUES = new Set(MODELE.zonesSollicitees);

await test("A1. seules les zones localisées par B2 sont colorées, vue par vue", async () => {
  const { rapport } = rendus.anatomie!;
  const attendu = (zones: typeof FRONT_ZONES) => [...new Set(zones.filter((z) => ZONES_ATTENDUES.has(z.zone)).map((z) => z.zone))].sort();
  assert.deepEqual([...rapport.figures[0].zonesColorees].sort(), attendu(FRONT_ZONES));
  assert.deepEqual([...rapport.figures[1].zonesColorees].sort(), attendu(BACK_ZONES));
  assert.ok(ZONES_ATTENDUES.has("pectoraux") && !ZONES_ATTENDUES.has("mollets"));
});

async function couleurDeZone(rendu: Rendu, vue: 0 | 1, zone: string) {
  const zones = vue === 0 ? FRONT_ZONES : BACK_ZONES;
  const tailleSource = vue === 0 ? { l: 396, h: 956 } : { l: 410, h: 958 };
  const paths = zones.filter((z) => z.zone === zone).flatMap((z) => z.paths);
  const [sx, sy] = await pointInterieur(page, paths);
  const f = rendu.rapport.figures[vue];
  const [p] = await pixels(page, rendu.octets, [[f.x + (sx * f.l) / tailleSource.l, f.y + (sy * f.h) / tailleSource.h]]);
  return p;
}
const estOrange = (p: number[]) => p[3] > 200 && p[0] - p[2] > 90 && p[0] > p[1];
const estGris = (p: number[]) => p[3] > 200 && Math.abs(p[0] - p[1]) <= 10 && Math.abs(p[1] - p[2]) <= 10;

await test("A2. pixel : pectoraux (sollicités) en ORANGE, mollets (non sollicités) en GRIS", async () => {
  const rendu = rendus.anatomie!;
  const pecs = await couleurDeZone(rendu, 0, "pectoraux");
  assert.ok(estOrange(pecs), `pectoraux ${pecs}`);
  const dos = await couleurDeZone(rendu, 1, "dos");
  assert.ok(estOrange(dos), `dos ${dos}`);
  const mollets = await couleurDeZone(rendu, 1, "mollets");
  assert.ok(estGris(mollets), `mollets ${mollets}`);
  const abdos = await couleurDeZone(rendu, 0, "abdos");
  assert.ok(estGris(abdos), `abdos ${abdos}`);
});

await test("A3. le fond clair des images d'origine a disparu : aucun rectangle blanc", async () => {
  const { rapport, octets } = rendus.anatomie!;
  for (const f of rapport.figures) {
    // Coin haut-gauche de la boîte de la figure : c'était le fond #F3F1EF.
    const [p] = await pixels(page, octets, [[f.x + 3, f.y + 3]]);
    assert.ok(p[0] < 20 && p[1] < 20 && p[2] < 20, `fond résiduel ${p} (${f.vue})`);
    const r = await region(page, octets, f);
    assert.equal(r.blancs, 0, `${r.blancs} pixels blancs purs dans la ${f.vue}`);
  }
});

await test("A6. le CRÂNE de la vue de dos est entier : gris opaque, pas le fond de la carte", async () => {
  const { rapport, octets } = rendus.anatomie!;
  const dos = rapport.figures[1];
  // Points relevés sur l'image d'origine, dans la partie claire du crâne.
  for (const [sx, sy] of [
    [190, 34],
    [205, 30],
    [180, 55],
  ] as const) {
    const [p] = await pixels(page, octets, [[dos.x + (sx * dos.l) / 410, dos.y + (sy * dos.h) / 958]]);
    assert.ok(estGris(p) && p[0] > 100, `crâne (${sx}, ${sy}) : ${p}`);
  }
});

await test("A4. aucun muscle sollicité : AUCUN pixel orange sur les silhouettes", async () => {
  const modele = { ...MODELE, zonesSollicitees: [] };
  const { rapport, octets } = await rendre(page, "anatomie", modele);
  writeFileSync(join(SORTIE, "controle-anatomie-aucune-zone.png"), octets);
  for (const f of rapport.figures) {
    assert.deepEqual(f.zonesColorees, []);
    const r = await region(page, octets, f);
    assert.equal(r.orange, 0, `${r.orange} pixels orange dans la ${f.vue}`);
  }
});

await test("A5. les silhouettes sont entières et dans la carte, côte à côte", async () => {
  const { rapport } = rendus.anatomie!;
  const [face, dos] = rapport.figures;
  const c = rapport.carte;
  for (const f of rapport.figures) assert.ok(f.x >= c.x + 64 && f.x + f.l <= c.x + c.l - 64 && f.y > c.y && f.y + f.h < c.y + c.h);
  assert.ok(face.x + face.l < dos.x, "pas de chevauchement");
  assert.ok(Math.abs(face.y - dos.y) < 0.5 && Math.abs(face.h - dos.h) < 0.5, "même hauteur, même ligne");
});


/* ═══ Design TRANSPARENT — mêmes informations, sans panneau ═══ */

/** Compose le PNG sur un fond uni (dans le navigateur) et compte les pixels sombres d'une région. */
async function sombresSurFond(page: Page, png: Buffer, fond: string, r: { x: number; y: number; l: number; h: number }): Promise<number> {
  return page.evaluate(
    async ({ base64, fond, r }) => {
      const octets = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
      const image = await createImageBitmap(new Blob([octets], { type: "image/png" }));
      const c = document.createElement("canvas");
      c.width = 1080;
      c.height = 1920;
      const ctx = c.getContext("2d", { willReadFrequently: true })!;
      ctx.fillStyle = fond;
      ctx.fillRect(0, 0, 1080, 1920);
      ctx.drawImage(image, 0, 0);
      const d = ctx.getImageData(Math.round(r.x), Math.round(r.y), Math.round(r.l), Math.round(r.h)).data;
      let n = 0;
      for (let i = 0; i < d.length; i += 4) if (0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2] < 110) n += 1;
      return n;
    },
    { base64: png.toString("base64"), fond, r },
  );
}

const rendusTransparents: Partial<Record<TypeSticker, Rendu>> = {};

for (const type of ["tonnage", "anatomie"] as const) {
  await test(`V1-${type}. transparent : PNG réel 1080 × 1920, RGBA 8 bits (canal alpha)`, async () => {
    const rendu = await rendre(page, type, MODELE, undefined, "transparent");
    rendusTransparents[type] = rendu;
    writeFileSync(join(SORTIE, `sticker-${type}-transparent.png`), rendu.octets);
    assert.equal(rendu.rapport.design, "transparent");
    assert.equal(rendus[type]!.rapport.design, "carte", "le design par défaut reste la carte");
    assert.deepEqual(lireIhdr(rendu.octets), { largeur: LARGEUR_STICKER, hauteur: HAUTEUR_STICKER, profondeur: 8, typeCouleur: 6 });
  });

  await test(`V2-${type}. transparent : AUCUN panneau — là où la carte était grise, alpha = 0`, async () => {
    const t = rendusTransparents[type]!;
    const c = t.rapport.carte;
    assert.deepEqual(c, rendus[type]!.rapport.carte, "même gabarit");
    const point: [number, number] = [c.x + 24, c.y + c.h / 2];
    const [avecCarte] = await pixels(page, rendus[type]!.octets, [point]);
    const [sansCarte] = await pixels(page, t.octets, [point]);
    assert.ok(avecCarte[3] >= 140, `témoin : la carte est bien là dans le design d'origine (${avecCarte[3]})`);
    assert.equal(sansCarte[3], 0, `pixel de panneau ${sansCarte}`);
    // La marge gauche ENTIÈRE de la carte (16 px, loin de tout contenu) : rien.
    const marge = await region(page, t.octets, { x: c.x, y: c.y, l: 16, h: c.h });
    assert.equal(marge.transparents, marge.total, `${marge.total - marge.transparents} pixels non transparents dans la marge`);
    // Hors du gabarit, comme pour la carte : tout est transparent.
    const dessus = await region(page, t.octets, { x: 0, y: 0, l: LARGEUR_STICKER, h: c.y - 2 });
    assert.equal(dessus.transparents, dessus.total);
    // Et dans le gabarit, la majorité des pixels est transparente (carte : aucun).
    const dedans = await region(page, t.octets, c);
    const dedansCarte = await region(page, rendus[type]!.octets, c);
    assert.ok(dedans.transparents / dedans.total > 0.4, `${Math.round((100 * dedans.transparents) / dedans.total)} % transparents`);
    assert.ok(dedansCarte.transparents / dedansCarte.total < 0.02, "témoin : la carte d'origine couvre son gabarit");
  });

  await test(`V3-${type}. transparent : MÊMES informations, mêmes places que la carte`, async () => {
    const a = rendus[type]!.rapport;
    const b = rendusTransparents[type]!.rapport;
    assert.deepEqual(b.textes, a.textes);
    assert.deepEqual(b.logo, a.logo);
    assert.deepEqual(b.illustration, a.illustration);
    assert.deepEqual(b.figures, a.figures);
    assert.equal(b.accent, a.accent);
  });

  await test(`V4-${type}. transparent : couleurs d'accent et blancs conservés`, async () => {
    const a = rendus[type]!;
    const b = rendusTransparents[type]!;
    const zone = type === "tonnage" ? a.rapport.illustration! : a.rapport.figures[0];
    const accentA = await compterTeinte(page, a.octets, zone, a.rapport.accent);
    const accentB = await compterTeinte(page, b.octets, zone, b.rapport.accent);
    assert.ok(accentA > 500, `témoin accent ${accentA}`);
    assert.ok(accentB >= accentA * 0.97, `accent : ${accentB} contre ${accentA}`);
    const nom = a.rapport.textes.find((t) => t.role === "nom-seance")!;
    const blancA = await region(page, a.octets, nom);
    const blancB = await region(page, b.octets, nom);
    assert.ok(blancB.blancs >= blancA.blancs * 0.97, `blancs : ${blancB.blancs} contre ${blancA.blancs}`);
  });

  await test(`V5-${type}. transparent : LISIBLE sur une photo blanche — l'ombre détoure le texte blanc`, async () => {
    const t = rendusTransparents[type]!;
    for (const role of ["nom-seance", "muscles-ligne"]) {
      const boite = t.rapport.textes.find((x) => x.role === role)!;
      const r = { x: boite.x - 8, y: boite.y - 8, l: boite.l + 16, h: boite.h + 16 };
      const sombres = await sombresSurFond(page, t.octets, "#ffffff", r);
      // Sans ombre, un texte blanc sur fond blanc ne laisse AUCUN pixel sombre.
      // Seuil 2 % de la boîte : mesuré à 0,5 % avec les deux seules premières
      // ombres (libellés illisibles à l'œil), ≈ 5 % avec les trois.
      assert.ok(sombres > 0.02 * r.l * r.h, `${role} : ${sombres} pixels sombres sur ${Math.round(r.l * r.h)}`);
    }
  });
}

await test("V6. transparent, TROIS muscles réels (S5) : une ligne, rien ne déborde, sur les deux cartes", async () => {
  const modele = {
    ...MODELE,
    dominantsSeries: [
      { libelle: "Biceps", series: 5 },
      { libelle: "Dos", series: 4 },
      { libelle: "Pectoraux", series: 4 },
    ],
  };
  for (const design of ["carte", "transparent"] as const) {
    for (const type of ["tonnage", "anatomie"] as const) {
      const { rapport, octets } = await rendre(page, type, modele, undefined, design);
      writeFileSync(join(SORTIE, `trois-muscles-${type}-${design}.png`), octets);
      const [l] = rapport.textes.filter((t) => t.role === "muscles-ligne");
      assert.equal(l.texte, "5 Biceps / 4 Dos / 4 Pectoraux");
      assert.ok(l.taille >= 44, `${type}/${design} : corps ${l.taille} (lisible)`);
      const c = rapport.carte;
      assert.ok(l.x >= c.x + 64 - 0.5 && l.x + l.l <= c.x + c.l - 64 + 0.5, `${type}/${design} : déborde`);
      sansChevauchement(rapport.textes);
    }
  }
});

/* ═══ Aperçus : damier et photographie de démonstration ═══ */

const PHOTO = "/brand/backgrounds/programmes.webp";

await test("D1. aperçus sur damier et sur photo — la photo n'entre JAMAIS dans le PNG", async () => {
  for (const [type, design] of [
    ["tonnage", "carte"],
    ["anatomie", "carte"],
    ["tonnage", "transparent"],
    ["anatomie", "transparent"],
  ] as const) {
    const rendu = design === "carte" ? rendus[type]! : rendusTransparents[type]!;
    const suffixe = design === "carte" ? "" : "-transparent";
    const empreinte = sha(rendu.octets);
    const apercus = await page.evaluate(
      async ({ base64, photo }) => {
        const octets = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
        const sticker = await createImageBitmap(new Blob([octets], { type: "image/png" }));
        const sortie = async (fond: (ctx: CanvasRenderingContext2D) => Promise<void> | void) => {
          const c = document.createElement("canvas");
          c.width = 1080;
          c.height = 1920;
          const ctx = c.getContext("2d")!;
          await fond(ctx);
          ctx.drawImage(sticker, 0, 0);
          return c.toDataURL("image/png").split(",")[1];
        };
        const damier = await sortie((ctx) => {
          for (let y = 0; y < 1920; y += 40) for (let x = 0; x < 1080; x += 40) {
            ctx.fillStyle = (x / 40 + y / 40) % 2 === 0 ? "#cfcfcf" : "#9a9a9a";
            ctx.fillRect(x, y, 40, 40);
          }
        });
        const surPhoto = await sortie(async (ctx) => {
          const img = new Image();
          img.src = photo;
          await img.decode();
          const echelle = Math.max(1080 / img.naturalWidth, 1920 / img.naturalHeight);
          const l = img.naturalWidth * echelle;
          const h = img.naturalHeight * echelle;
          ctx.drawImage(img, (1080 - l) / 2, (1920 - h) / 2, l, h);
        });
        return { damier, surPhoto };
      },
      { base64: rendu.octets.toString("base64"), photo: PHOTO },
    );
    writeFileSync(join(SORTIE, `apercu-${type}${suffixe}-damier.png`), Buffer.from(apercus.damier, "base64"));
    writeFileSync(join(SORTIE, `apercu-${type}${suffixe}-photo.png`), Buffer.from(apercus.surPhoto, "base64"));
    // Le sticker est intact, et son coin est toujours transparent : la photo
    // n'a été posée QUE dans l'aperçu.
    assert.equal(sha(rendu.octets), empreinte);
    const [coin] = await pixels(page, rendu.octets, [[0, 0]]);
    assert.equal(coin[3], 0);
    const [coinApercu] = await pixels(page, Buffer.from(apercus.surPhoto, "base64"), [[0, 0]]);
    assert.equal(coinApercu[3], 255, "l'aperçu, lui, est opaque");
  }
});

await navigateur.close();
console.log(`\nAperçus écrits dans ${SORTIE}`);
console.log(`${réussis} réussis, ${échecs} échecs`);
if (échecs > 0) process.exit(1);
