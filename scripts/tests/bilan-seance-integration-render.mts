import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, extname, join } from "node:path";
import { fileURLToPath } from "node:url";

import esbuild from "esbuild";
import postcss from "postcss";
import tailwind from "@tailwindcss/postcss";
import type { Browser, BrowserContext, Page } from "playwright-core";

import { CARDIO_RESULT_ENTRY_NAME } from "../../lib/cardio-feedback";
import type { AdminExerciseFeedbackEntry, AdminStudentFeedback, Exercise } from "../../types";

/**
 * B4 — LE BILAN DE SÉANCE, INTÉGRÉ, DANS UN VRAI NAVIGATEUR.
 *
 * CE QUI EST RÉEL
 *   `SessionFeedbackSection` tel qu'en production (avec ses hooks de
 *   brouillon, d'IndexedDB et de synchronisation), la carte de fin de séance,
 *   le bloc B4, le moteur B2, le rendu B3 et le CSS de l'app (Tailwind
 *   compilé depuis app/globals.css, déjà dépendance du projet).
 *
 * CE QUI EST INJECTÉ
 *   Le réseau (`bilan-seance-integration/reseau.ts`) et la lecture du retour
 *   enregistré (`bilan-seance-integration/retour.ts`), dans la forme exacte
 *   du vrai hook. Aucune base, aucun Supabase.
 *
 * CE QU'ELLE NE PEUT PAS PROUVER
 *   Safari iOS, le partage natif réel vers Instagram, et la RLS réelle de
 *   `exercise_library` (prouvée par les politiques existantes, non modifiées).
 *
 * PRÉREQUIS : Chromium, et les polices dans SETH_POLICES_DIR (défaut
 * /tmp/polices) — sinon « NON EXÉCUTÉ ».
 */

const RACINE = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const DOSSIER = join(RACINE, "scripts", "tests", "bilan-seance-integration");
const SORTIE = process.env.SETH_APERCUS_DIR ?? "/tmp/b4/apercus";
const POLICES = process.env.SETH_POLICES_DIR ?? "/tmp/polices";

const CANDIDATS = [process.env.CHROMIUM_PATH, "/opt/pw-browsers/chromium", "/usr/bin/chromium", "/usr/bin/chromium-browser"].filter(
  (c): c is string => Boolean(c),
);
const executable = CANDIDATS.find((c) => existsSync(c) && statSync(c).isFile());
if (!executable) {
  console.log("NON EXÉCUTÉ — aucun Chromium trouvé (pose CHROMIUM_PATH). Rien n'a été vérifié.");
  process.exit(0);
}
if (!["BarlowCondensed-700.ttf", "BarlowCondensed-800.ttf", "DMSans-500.ttf", "DMSans-700.ttf"].every((f) => existsSync(join(POLICES, f)))) {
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

/* ═══ Construction : le vrai composant, le vrai CSS ═══ */

const substituts: esbuild.Plugin = {
  name: "substituts-b4",
  setup(build) {
    build.onResolve({ filter: /^@\/lib\/supabase\/browser$/ }, () => ({ path: join(DOSSIER, "reseau.ts") }));
    build.onResolve({ filter: /^@\/hooks\/useSupabaseWorkoutFeedback$/ }, () => ({ path: join(DOSSIER, "retour.ts") }));
  },
};
const construction = await esbuild.build({
  entryPoints: [join(DOSSIER, "entree.tsx")],
  bundle: true,
  write: false,
  format: "esm",
  platform: "browser",
  target: "es2022",
  jsx: "automatic",
  tsconfig: join(RACINE, "tsconfig.json"),
  plugins: [substituts],
  define: { "process.env.NODE_ENV": '"development"' },
  banner: { js: "globalThis.process ??= { env: {} };" },
  logLevel: "silent",
});
const BUNDLE = construction.outputFiles[0].text;

const CSS_APP = (
  await postcss([tailwind({ base: RACINE })]).process(readFileSync(join(RACINE, "app/globals.css"), "utf8"), {
    from: join(RACINE, "app/globals.css"),
  })
).css;
// Ce que `next/font` pose sur <html> dans l'app (app/layout.tsx), avec les mêmes fichiers de police.
const CSS_POLICES = [
  ["SethTitre", 700, "BarlowCondensed-700.ttf"],
  ["SethTitre", 800, "BarlowCondensed-800.ttf"],
  ["SethTexte", 500, "DMSans-500.ttf"],
  ["SethTexte", 700, "DMSans-700.ttf"],
]
  .map(([f, g, fichier]) => `@font-face{font-family:"${f}";font-weight:${g};src:url("/polices/${fichier}") format("truetype");}`)
  .join("");

const PAGE = `<!doctype html><html lang="fr" style="--font-barlow:'SethTitre', sans-serif;--font-dm-sans:'SethTexte', sans-serif">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>B4</title>
<style>${CSS_POLICES}</style><link rel="stylesheet" href="/app.css"></head>
<body class="bg-background font-body text-foreground antialiased"><main class="p-4"><div id="racine"></div></main>
<script type="module" src="/bundle.js"></script></body></html>`;

const MIME: Record<string, string> = { ".webp": "image/webp", ".svg": "image/svg+xml", ".ttf": "font/ttf", ".png": "image/png" };
const serveur: Server = createServer((requete, reponse) => {
  const chemin = decodeURIComponent((requete.url ?? "/").split("?")[0]);
  if (chemin === "/bundle.js") return void reponse.writeHead(200, { "content-type": "text/javascript; charset=utf-8" }).end(BUNDLE);
  if (chemin === "/app.css") return void reponse.writeHead(200, { "content-type": "text/css; charset=utf-8" }).end(CSS_APP);
  const fichier = chemin.startsWith("/polices/") ? join(POLICES, chemin.slice(9)) : join(RACINE, "public", chemin);
  if (chemin !== "/" && existsSync(fichier) && statSync(fichier).isFile()) {
    return void reponse.writeHead(200, { "content-type": MIME[extname(fichier)] ?? "application/octet-stream" }).end(readFileSync(fichier));
  }
  reponse.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(PAGE);
});
await new Promise<void>((ok) => serveur.listen(0, "127.0.0.1", ok));
const adresse = serveur.address();
const ORIGINE = `http://127.0.0.1:${typeof adresse === "object" && adresse ? adresse.port : 0}`;

/* ═══ Données : une séance réelle, saisie par l'élève ═══ */

const exercice = (id: string, name: string, libraryExerciseId: string | null, muscleGroup?: string): Exercise => ({
  id,
  name,
  sets: 3,
  reps: "8-10",
  restSeconds: 120,
  tempo: "",
  recommendedLoad: "",
  videoUrl: "",
  libraryExerciseId,
  ...(muscleGroup !== undefined ? { muscleGroup } : {}),
});

const EXERCICES: Exercise[] = [
  exercice("e-dc", "Développé couché", "lib-dc"),
  exercice("e-squat", "Squat", "lib-squat"),
  exercice("e-rowing", "Rowing barre", "lib-rowing"),
  exercice("e-tractions", "Tractions", "lib-tractions"),
];
const FICHES = [
  { id: "lib-dc", muscle_group: "pectoraux", secondary_muscles: ["triceps", "épaules"] },
  { id: "lib-squat", muscle_group: "quadriceps", secondary_muscles: ["fessiers"] },
  { id: "lib-rowing", muscle_group: "dos", secondary_muscles: ["biceps"] },
  { id: "lib-tractions", muscle_group: "dos", secondary_muscles: ["biceps"] },
  { id: "lib-dips", muscle_group: "triceps", secondary_muscles: ["pectoraux"] },
];

const series = (exerciseId: string, exerciseName: string, loadUsed: string, repsDone: string, extra: Partial<AdminExerciseFeedbackEntry> = {}) =>
  [1, 2, 3].map(
    (setNumber): AdminExerciseFeedbackEntry => ({ exerciseId, exerciseName, setNumber, loadUsed, repsDone, rpe: null, comment: "", ...extra }),
  );

const retour = (entries: AdminExerciseFeedbackEntry[], completed = true): AdminStudentFeedback =>
  ({
    id: "retour-1",
    studentId: "aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa",
    type: "entrainement",
    sessionId: "33333333-3333-4333-8333-777777777777",
    programId: "99999999-9999-4999-8999-999999999999",
    refLabel: "Haut du corps — force",
    date: "2026-11-30",
    completed,
    rpe: 8,
    pain: "",
    comment: "",
    exerciseEntries: entries,
    status: "a-traiter",
    coachReply: "",
    createdAt: "2026-11-30T10:00:00Z",
    updatedAt: "2026-11-30T10:00:00Z",
    durationMinutes: 68,
    sessionStatus: "done",
  }) as AdminStudentFeedback;

const CLASSIQUE = [
  ...series("e-dc", "Développé couché", "80 kg", "8"),
  ...series("e-squat", "Squat", "100 kg", "6"),
  ...series("e-rowing", "Rowing barre", "70 kg", "10"),
];

/* ═══ Outils ═══ */

const { chromium } = await import("playwright-core");
const navigateur: Browser = await chromium.launch({ executablePath: executable, args: ["--no-sandbox", "--disable-dev-shm-usage"] });

type ModePartage = "absent" | "ok" | "annule" | "refuse";

async function nouvellePage(options: { partage?: ModePartage } = {}): Promise<{ contexte: BrowserContext; page: Page }> {
  const contexte = await navigateur.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    acceptDownloads: true,
  });
  await contexte.grantPermissions(["clipboard-read", "clipboard-write"], { origin: ORIGINE });
  // Chaque PNG produit passe par `canvas.toBlob` : on les compte, pour
  // prouver qu'une image déjà faite n'est PAS refaite.
  await contexte.addInitScript(() => {
    const original = HTMLCanvasElement.prototype.toBlob;
    HTMLCanvasElement.prototype.toBlob = function (this: HTMLCanvasElement, ...args: Parameters<HTMLCanvasElement["toBlob"]>) {
      const w = window as unknown as { __TO_BLOB?: number };
      w.__TO_BLOB = (w.__TO_BLOB ?? 0) + 1;
      return original.apply(this, args);
    };
  });
  const mode = options.partage ?? "absent";
  if (mode !== "absent") {
    // Le partage natif de Safari / Chrome Android, simulé : on consigne EXACTEMENT
    // ce que la page lui passe, puis on rend l'issue demandée.
    await contexte.addInitScript((m: string) => {
      const nav = navigator as unknown as Record<string, unknown>;
      nav.canShare = (d: { files?: File[] }) => Boolean(d.files?.length);
      nav.share = async (d: Record<string, unknown> & { files: File[] }) => {
        const f = d.files[0];
        const octets = new Uint8Array(await f.arrayBuffer());
        (window as unknown as { __PARTAGE: unknown }).__PARTAGE = {
          cles: Object.keys(d).sort(),
          nombre: d.files.length,
          nom: f.name,
          type: f.type,
          octets: f.size,
          entete: Array.from(octets.slice(0, 26)),
        };
        if (m === "annule") throw new DOMException("Share canceled", "AbortError");
        if (m === "refuse") throw new DOMException("Not allowed", "NotAllowedError");
      };
    }, mode);
  }
  const page = await contexte.newPage();
  page.on("pageerror", (e) => console.error("  [page]", e.message));
  await page.goto(`${ORIGINE}/`);
  await page.waitForFunction(() => Boolean((window as unknown as { harnais?: unknown }).harnais));
  return { contexte, page };
}

interface Scenario {
  retour: AdminStudentFeedback | null;
  exercices?: Exercise[];
  fiches?: typeof FICHES;
  presentiel?: boolean;
  photoDemonstration?: string;
}
async function monter(page: Page, s: Scenario) {
  await page.evaluate(
    (sc) => {
      (window as unknown as { harnais: { monter: (x: unknown) => void } }).harnais.monter(sc);
    },
    {
      retour: s.retour,
      exercices: s.exercices ?? EXERCICES,
      fiches: s.fiches ?? FICHES,
      presentiel: s.presentiel ?? false,
      photoDemonstration: s.photoDemonstration,
    },
  );
}

const BOUTON = "Partager mon retour";
const DIALOGUE = '[role="dialog"]';
const APERCU = `${DIALOGUE} img[alt^="Aperçu du sticker"]`;

async function ouvrir(page: Page) {
  await page.getByRole("button", { name: BOUTON }).click();
  await page.waitForSelector(DIALOGUE, { timeout: 10_000 });
}

/** Les octets de l'aperçu affiché : c'est le PNG même qui sera enregistré. */
async function octetsApercu(page: Page): Promise<Buffer> {
  await page.waitForSelector(APERCU, { timeout: 20_000 });
  const base64 = await page.$eval(APERCU, async (img) => {
    const octets = new Uint8Array(await (await fetch((img as HTMLImageElement).src)).arrayBuffer());
    let s = "";
    for (const o of octets) s += String.fromCharCode(o);
    return btoa(s);
  });
  return Buffer.from(base64, "base64");
}

function ihdr(png: Buffer) {
  assert.deepEqual([...png.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10], "signature PNG");
  return { largeur: png.readUInt32BE(16), hauteur: png.readUInt32BE(20), profondeur: png[24], typeCouleur: png[25] };
}

async function coinTransparent(page: Page, png: Buffer): Promise<number> {
  return page.evaluate(async (b64) => {
    const o = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const img = await createImageBitmap(new Blob([o], { type: "image/png" }), { premultiplyAlpha: "none" });
    const c = document.createElement("canvas");
    c.width = img.width;
    c.height = img.height;
    const ctx = c.getContext("2d")!;
    ctx.drawImage(img, 0, 0);
    return ctx.getImageData(0, 0, 1, 1).data[3];
  }, png.toString("base64"));
}

async function verifierPng(page: Page, png: Buffer) {
  assert.deepEqual(ihdr(png), { largeur: 1080, hauteur: 1920, profondeur: 8, typeCouleur: 6 });
  assert.equal(await coinTransparent(page, png), 0, "coin transparent");
}

/** Combien de pixels d'un PNG ont la teinte `hex` (toute luminosité). */
async function pixelsDeTeinte(page: Page, png: Buffer, hex: string): Promise<number> {
  return page.evaluate(
    async ({ b64, hex }) => {
      const o = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
      const img = await createImageBitmap(new Blob([o], { type: "image/png" }), { premultiplyAlpha: "none" });
      const c = document.createElement("canvas");
      c.width = img.width;
      c.height = img.height;
      const ctx = c.getContext("2d", { willReadFrequently: true })!;
      ctx.drawImage(img, 0, 0);
      const d = ctx.getImageData(0, 0, c.width, c.height).data;
      const a = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
      const n2 = a[0] ** 2 + a[1] ** 2 + a[2] ** 2;
      let n = 0;
      for (let i = 0; i < d.length; i += 16) {
        if (d[i + 3] < 230) continue;
        const p = [d[i], d[i + 1], d[i + 2]];
        if (Math.max(...p) - Math.min(...p) < 60) continue;
        const k = (p[0] * a[0] + p[1] * a[1] + p[2] * a[2]) / n2;
        if (k >= 0.35 && [0, 1, 2].every((ch) => Math.abs(p[ch] - Math.min(255, a[ch] * k)) <= 10)) n += 1;
      }
      return n;
    },
    { b64: png.toString("base64"), hex },
  );
}

async function choisir(page: Page, libelle: "Carte tonnage" | "Carte musculaire") {
  const avant = await page.$eval(APERCU, (img) => (img as HTMLImageElement).src).catch(() => "");
  await page.getByRole("tab", { name: libelle }).click();
  await page.waitForFunction(
    ([sel, ancien]) => {
      const img = document.querySelector(sel) as HTMLImageElement | null;
      return Boolean(img && img.src && img.src !== ancien);
    },
    [APERCU, avant] as const,
    { timeout: 20_000 },
  );
}

async function couleur(page: Page, nom: string) {
  const avant = await page.$eval(APERCU, (img) => (img as HTMLImageElement).src).catch(() => "");
  await page.getByRole("radio", { name: nom, exact: true }).click();
  await page.waitForFunction(
    ([sel, ancien]) => {
      const img = document.querySelector(sel) as HTMLImageElement | null;
      return Boolean(img && img.src && img.src !== ancien);
    },
    [APERCU, avant] as const,
    { timeout: 20_000 },
  );
}

async function design(page: Page, nom: "Avec carte" | "Transparent") {
  const avant = await page.$eval(APERCU, (img) => (img as HTMLImageElement).src).catch(() => "");
  await page.getByRole("radio", { name: nom, exact: true }).click();
  await page.waitForFunction(
    ([sel, ancien]) => {
      const img = document.querySelector(sel) as HTMLImageElement | null;
      return Boolean(img && img.src && img.src !== ancien);
    },
    [APERCU, avant] as const,
    { timeout: 20_000 },
  );
}

/** Alpha d'un pixel du PNG. (96, 960) : marge gauche de la carte, sans contenu. */
async function alphaEn(page: Page, png: Buffer, x: number, y: number): Promise<number> {
  return page.evaluate(
    async ({ b64, x, y }) => {
      const o = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
      const img = await createImageBitmap(new Blob([o], { type: "image/png" }), { premultiplyAlpha: "none" });
      const c = document.createElement("canvas");
      c.width = img.width;
      c.height = img.height;
      const ctx = c.getContext("2d", { willReadFrequently: true })!;
      ctx.drawImage(img, 0, 0);
      return ctx.getImageData(x, y, 1, 1).data[3];
    },
    { b64: png.toString("base64"), x, y },
  );
}
const PANNEAU: [number, number] = [96, 960];

async function telecharger(page: Page, bouton: string, attendu: RegExp): Promise<Buffer> {
  const [telechargement] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: bouton, exact: true }).click(),
  ]);
  assert.match(telechargement.suggestedFilename(), attendu);
  const chemin = join(SORTIE, `telecharge-${telechargement.suggestedFilename()}`);
  await telechargement.saveAs(chemin);
  return readFileSync(chemin);
}

async function capturePage(page: Page, nom: string) {
  await page.screenshot({ path: join(SORTIE, nom) });
}

const NOM_TONNAGE = /^seth-bilan-tonnage-\d{4}-\d{2}-\d{2}\.png$/;
const NOM_ANATOMIE = /^seth-bilan-anatomie-\d{4}-\d{2}-\d{2}\.png$/;

/* ═══ Les cas ═══ */

await test("I1. fin de séance : un bouton DISCRET sous « Modifier mon retour », aucune grande section", async () => {
  const { contexte, page } = await nouvellePage();
  await monter(page, { retour: retour(CLASSIQUE) });
  const modifier = page.getByRole("button", { name: "Modifier mon retour" });
  await modifier.waitFor({ timeout: 10_000 });
  const partager = page.getByRole("button", { name: BOUTON });
  assert.ok(await partager.isVisible());
  const [bm, bp] = [await modifier.boundingBox(), await partager.boundingBox()];
  assert.ok(bm && bp && bp.y > bm.y + bm.height - 1, "sous « Modifier mon retour »");
  // Les deux boutons vivent dans la carte « Séance terminée ».
  assert.ok(
    await page.evaluate(() => {
      const b = [...document.querySelectorAll("button")].find((x) => x.textContent?.includes("Partager mon retour"))!;
      const carte = b.closest("div.rounded-card, section, article");
      return Boolean(carte?.textContent?.includes("Modifier mon retour"));
    }),
  );
  assert.equal(await page.getByText("Ton bilan de séance", { exact: false }).count(), 0, "plus de section permanente");
  assert.equal(await page.locator(DIALOGUE).count(), 0, "fermé par défaut");
  await capturePage(page, "integration-0-bouton.png");
  // Aucune fiche lue tant que l'élève n'ouvre pas le menu.
  assert.equal(await page.evaluate(() => (window as unknown as { __LECTURES_FICHES?: unknown[] }).__LECTURES_FICHES?.length ?? 0), 0);
  await contexte.close();
});

await test("I2. modale : s'ouvre au-dessus, la page NE DÉFILE PAS ; se ferme par ×, par l'extérieur, par Échap", async () => {
  const { contexte, page } = await nouvellePage();
  await monter(page, { retour: retour(CLASSIQUE) });
  await page.getByRole("button", { name: BOUTON }).scrollIntoViewIfNeeded();
  const defilement = await page.evaluate(() => window.scrollY);
  const largeurCorps = await page.evaluate(() => document.body.getBoundingClientRect().width);

  await ouvrir(page);
  await page.waitForSelector(APERCU, { timeout: 20_000 });
  assert.equal(await page.evaluate(() => window.scrollY), defilement, "la page n'a pas bougé à l'ouverture");
  assert.equal(await page.evaluate(() => document.body.getBoundingClientRect().width), largeurCorps, "aucun décalage horizontal");
  const boite = (await page.locator(DIALOGUE).boundingBox())!;
  assert.ok(boite.x >= 0 && boite.x + boite.width <= 390 && boite.y >= 0 && boite.y + boite.height <= 844, `boîte hors écran ${JSON.stringify(boite)}`);
  assert.ok(Math.abs(boite.x + boite.width / 2 - 195) <= 1, "centrée");
  assert.equal(await page.getAttribute(DIALOGUE, "aria-modal"), "true");
  // Le voile assombrit sans masquer : noir semi-transparent.
  const voile = await page.$eval("[data-partage-voile]", (v) => getComputedStyle(v).backgroundColor);
  // Tailwind v4 écrit la couleur en oklab : noir à 60 %, sous l'une ou l'autre forme.
  assert.match(voile, /^(rgba\(0, 0, 0, 0\.6\)|oklab\(0 0 0 \/ 0\.6\))$/);
  await capturePage(page, "integration-1-modale-tonnage.png");

  await page.getByRole("button", { name: "Fermer" }).click();
  assert.equal(await page.locator(DIALOGUE).count(), 0, "× ferme");
  assert.equal(await page.evaluate(() => window.scrollY), defilement, "la page n'a pas bougé à la fermeture");

  await ouvrir(page);
  await page.mouse.click(195, 20); // sur le voile, hors de la fenêtre
  assert.equal(await page.locator(DIALOGUE).count(), 0, "clic extérieur ferme");

  await ouvrir(page);
  await page.locator(DIALOGUE).click({ position: { x: 20, y: 20 } }); // DANS la fenêtre
  assert.equal(await page.locator(DIALOGUE).count(), 1, "un clic dans la fenêtre ne ferme pas");
  await page.keyboard.press("Escape");
  assert.equal(await page.locator(DIALOGUE).count(), 0, "Échap ferme");
  await contexte.close();
});

await test("I3. iPhone 390 px : tout tient, rien ne déborde, onglets et pastilles atteignables", async () => {
  const { contexte, page } = await nouvellePage();
  await monter(page, { retour: retour(CLASSIQUE) });
  await ouvrir(page);
  await page.waitForSelector(APERCU, { timeout: 20_000 });
  const debord = await page.$eval(DIALOGUE, (d) => {
    const r = d.getBoundingClientRect();
    return [...d.querySelectorAll("*")].filter((e) => {
      const b = e.getBoundingClientRect();
      return b.width > 0 && (b.left < r.left - 0.5 || b.right > r.right + 0.5);
    }).length;
  });
  assert.equal(debord, 0, "aucun élément ne sort de la fenêtre");
  assert.equal(await page.getByRole("tab").count(), 2);
  // ⚠️ Précisé le 01/12/2026 : 10 radios au total depuis le choix de design ;
  // chaque groupe est désormais compté séparément.
  assert.equal(await page.getByRole("radiogroup", { name: "Couleur du sticker" }).getByRole("radio").count(), 8);
  assert.equal(await page.getByRole("radiogroup", { name: "Design du sticker" }).getByRole("radio").count(), 2);
  for (const p of await page.getByRole("radio").all()) {
    const b = (await p.boundingBox())!;
    assert.ok(b.width >= 40 && b.height >= 40, "cible tactile ≥ 40 px");
  }
  await contexte.close();
});

await test("I4. séance classique : les deux PNG, 1080 × 1920 RGBA transparents ; téléchargement sans partage natif", async () => {
  const { contexte, page } = await nouvellePage();
  await monter(page, { retour: retour(CLASSIQUE) });
  await ouvrir(page);
  await verifierPng(page, await octetsApercu(page));
  // Sans partage de fichier : le bouton principal TÉLÉCHARGE, et le dit.
  assert.equal(await page.getByRole("button", { name: "Enregistrer dans mes photos" }).count(), 0);
  await verifierPng(page, await telecharger(page, "Télécharger l'image", NOM_TONNAGE));
  await choisir(page, "Carte musculaire");
  await verifierPng(page, await octetsApercu(page));
  await verifierPng(page, await telecharger(page, "Télécharger l'image", NOM_ANATOMIE));
  await capturePage(page, "integration-2-modale-anatomie.png");
  await contexte.close();
});

await test("I5. partage natif : UN fichier PNG, `image/png`, nommé, sans texte ni lien ; transparence intacte", async () => {
  const { contexte, page } = await nouvellePage({ partage: "ok" });
  await monter(page, { retour: retour(CLASSIQUE) });
  await ouvrir(page);
  const png = await octetsApercu(page);
  await page.getByRole("button", { name: "Enregistrer dans mes photos" }).click();
  await page.getByText("C'est envoyé.").waitFor({ timeout: 10_000 });
  const p = await page.evaluate(() => (window as unknown as { __PARTAGE: Record<string, unknown> }).__PARTAGE);
  // Un texte ou une URL à côté du fichier fait disparaître « Enregistrer l'image » sur iOS.
  assert.deepEqual(p.cles, ["files"]);
  assert.equal(p.nombre, 1);
  assert.match(String(p.nom), NOM_TONNAGE);
  assert.equal(p.type, "image/png");
  assert.equal(p.octets, png.length);
  const entete = Buffer.from(p.entete as number[]);
  assert.deepEqual(ihdr(entete), { largeur: 1080, hauteur: 1920, profondeur: 8, typeCouleur: 6 });
  // Le téléchargement classique reste accessible à côté.
  assert.ok(await page.getByRole("button", { name: "Télécharger", exact: true }).isVisible());
  await contexte.close();
});

await test("I6. partage ANNULÉ par l'élève : rien n'est téléchargé, aucun message d'erreur", async () => {
  const { contexte, page } = await nouvellePage({ partage: "annule" });
  await monter(page, { retour: retour(CLASSIQUE) });
  await ouvrir(page);
  await octetsApercu(page);
  let telechargements = 0;
  page.on("download", () => (telechargements += 1));
  await page.getByRole("button", { name: "Enregistrer dans mes photos" }).click();
  await page.waitForFunction(() => Boolean((window as unknown as { __PARTAGE?: unknown }).__PARTAGE));
  await page.waitForTimeout(800);
  assert.equal(telechargements, 0);
  assert.equal((await page.locator('[aria-live="polite"]').last().textContent())?.trim(), "");
  await contexte.close();
});

await test("I7. partage REFUSÉ par le système : repli sur le téléchargement", async () => {
  const { contexte, page } = await nouvellePage({ partage: "refuse" });
  await monter(page, { retour: retour(CLASSIQUE) });
  await ouvrir(page);
  await octetsApercu(page);
  const [t] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Enregistrer dans mes photos" }).click()]);
  assert.match(t.suggestedFilename(), NOM_TONNAGE);
  await contexte.close();
});

const COULEURS = [
  ["Orange SETH", "#FF6B1A"],
  ["Rouge", "#FF3B30"],
  ["Bleu électrique", "#3478F6"],
  ["Bleu turquoise", "#00B8D9"],
  ["Vert", "#30B566"],
  ["Violet", "#9657E8"],
  ["Rose", "#F04F9B"],
  ["Jaune", "#F5C542"],
] as const;

await test("I8. les 8 couleurs : l'aperçu change aussitôt, les DEUX cartes prennent la même couleur", async () => {
  const { contexte, page } = await nouvellePage();
  await monter(page, { retour: retour(CLASSIQUE) });
  await ouvrir(page);
  await octetsApercu(page);
  for (const [nom, hex] of [...COULEURS.slice(1), COULEURS[0]]) {
    await couleur(page, nom);
    assert.equal(await page.getByRole("radio", { name: nom, exact: true }).getAttribute("aria-checked"), "true");
    const tonnage = await octetsApercu(page);
    await choisir(page, "Carte musculaire");
    const anatomie = await octetsApercu(page);
    await choisir(page, "Carte tonnage");
    for (const [carte, png] of [["tonnage", tonnage], ["anatomie", anatomie]] as const) {
      assert.ok((await pixelsDeTeinte(page, png, hex)) > 80, `${nom} absent de la carte ${carte}`);
      if (hex !== "#FF6B1A") assert.equal(await pixelsDeTeinte(page, png, "#FF6B1A"), 0, `${nom} : orange restant (${carte})`);
    }
    if (nom === "Bleu électrique") await capturePage(page, "integration-3-modale-bleu.png");
  }
  await contexte.close();
});

await test("I9. couleur MÉMORISÉE sur l'appareil : retrouvée après rechargement ; valeur corrompue → orange", async () => {
  const { contexte, page } = await nouvellePage();
  await monter(page, { retour: retour(CLASSIQUE) });
  await ouvrir(page);
  await octetsApercu(page);
  await couleur(page, "Vert");
  assert.equal(await page.evaluate(() => localStorage.getItem("seth:bilan-sticker:couleur")), "vert");
  await page.reload();
  await page.waitForFunction(() => Boolean((window as unknown as { harnais?: unknown }).harnais));
  await monter(page, { retour: retour(CLASSIQUE) });
  await ouvrir(page);
  assert.equal(await page.getByRole("radio", { name: "Vert", exact: true }).getAttribute("aria-checked"), "true");
  assert.ok((await pixelsDeTeinte(page, await octetsApercu(page), "#30B566")) > 80);

  await page.evaluate(() => localStorage.setItem("seth:bilan-sticker:couleur", "turquoise-fluo"));
  await page.reload();
  await page.waitForFunction(() => Boolean((window as unknown as { harnais?: unknown }).harnais));
  await monter(page, { retour: retour(CLASSIQUE) });
  await ouvrir(page);
  assert.equal(await page.getByRole("radio", { name: "Orange SETH", exact: true }).getAttribute("aria-checked"), "true");
  await contexte.close();
});

await test("I10. lecture des fiches : à la PREMIÈRE ouverture, une fois, seules les colonnes musculaires", async () => {
  const { contexte, page } = await nouvellePage();
  await monter(page, { retour: retour(CLASSIQUE) });
  await ouvrir(page);
  await octetsApercu(page);
  await page.keyboard.press("Escape");
  await ouvrir(page);
  await octetsApercu(page);
  const lectures = await page.evaluate(() => (window as unknown as { __LECTURES_FICHES?: { colonnes: string; ids: string[] }[] }).__LECTURES_FICHES ?? []);
  assert.equal(lectures.length, 1, `lectures : ${JSON.stringify(lectures)}`);
  assert.equal(lectures[0].colonnes, "id, muscle_group, secondary_muscles");
  assert.deepEqual([...lectures[0].ids].sort(), ["lib-dc", "lib-rowing", "lib-squat", "lib-tractions"]);
  await contexte.close();
});

await test("I11. rouvrir le menu, revenir à une carte ou à une couleur : AUCUNE régénération", async () => {
  const { contexte, page } = await nouvellePage();
  await monter(page, { retour: retour(CLASSIQUE) });
  await ouvrir(page);
  await octetsApercu(page);
  const src = await page.$eval(APERCU, (img) => (img as HTMLImageElement).src);
  await couleur(page, "Rose");
  await page.getByRole("radio", { name: "Orange SETH", exact: true }).click();
  await page.waitForFunction(([sel, s]) => (document.querySelector(sel) as HTMLImageElement | null)?.src === s, [APERCU, src] as const);
  const produits = await page.evaluate(() => (window as unknown as { __TO_BLOB: number }).__TO_BLOB);
  assert.equal(produits, 2, "deux images faites : tonnage orange, tonnage rose");
  await page.keyboard.press("Escape");
  for (const largeur of [380, 400, 390]) await page.setViewportSize({ width: largeur, height: 844 });
  await ouvrir(page);
  await page.waitForSelector(APERCU);
  assert.equal(await page.$eval(APERCU, (img) => (img as HTMLImageElement).src), src, "même image, même URL : rien n'a été refait");
  await page.getByRole("radio", { name: "Rose", exact: true }).click();
  await page.getByRole("radio", { name: "Orange SETH", exact: true }).click();
  await page.waitForTimeout(600);
  assert.equal(await page.evaluate(() => (window as unknown as { __TO_BLOB: number }).__TO_BLOB), produits, "aucun nouveau PNG");
  await contexte.close();
});

await test("I12. tonnage partiel : le menu le dit", async () => {
  const { contexte, page } = await nouvellePage();
  await monter(page, { retour: retour([...CLASSIQUE, ...series("e-tractions", "Tractions", "poids du corps", "10")]) });
  await ouvrir(page);
  await verifierPng(page, await octetsApercu(page));
  assert.ok(await page.getByText("pas de charge chiffrable", { exact: false }).isVisible());
  await contexte.close();
});

await test("I13. aucune charge chiffrable : les deux stickers existent quand même", async () => {
  const { contexte, page } = await nouvellePage();
  await monter(page, { retour: retour(series("e-tractions", "Tractions", "poids du corps", "8")) });
  await ouvrir(page);
  await verifierPng(page, await octetsApercu(page));
  await choisir(page, "Carte musculaire");
  await verifierPng(page, await octetsApercu(page));
  await contexte.close();
});

await test("I14. exercice remplacé : la fiche du REMPLAÇANT est lue", async () => {
  const { contexte, page } = await nouvellePage();
  const remplace = series("e-dc", "Développé couché", "40 kg", "10", { substituteExerciseName: "Dips", substituteExerciseLibraryId: "lib-dips" });
  await monter(page, { retour: retour([...remplace, ...series("e-squat", "Squat", "100 kg", "6")]) });
  await ouvrir(page);
  await octetsApercu(page);
  const ids = await page.evaluate(() => (window as unknown as { __LECTURES_FICHES: { ids: string[] }[] }).__LECTURES_FICHES.flatMap((l) => l.ids));
  assert.ok(ids.includes("lib-dips"), `fiches lues : ${ids}`);
  await contexte.close();
});

const CARDIO: AdminExerciseFeedbackEntry = {
  exerciseId: "cardio-results",
  exerciseName: CARDIO_RESULT_ENTRY_NAME,
  setNumber: 1,
  loadUsed: "",
  repsDone: "",
  rpe: null,
  comment: "[]",
};

await test("I15. séance avec cardio : les séries de musculation font le bilan", async () => {
  const { contexte, page } = await nouvellePage();
  await monter(page, { retour: retour([...CLASSIQUE, CARDIO]) });
  await ouvrir(page);
  await verifierPng(page, await octetsApercu(page));
  await contexte.close();
});

await test("I16. séance 100 % cardio : pas de bouton de partage", async () => {
  const { contexte, page } = await nouvellePage();
  await monter(page, { retour: retour([CARDIO]), exercices: [] });
  await page.getByRole("button", { name: "Modifier mon retour" }).waitFor({ timeout: 10_000 });
  assert.equal(await page.getByRole("button", { name: BOUTON }).count(), 0);
  await contexte.close();
});

await test("I17. aucun muscle localisable : sticker généré, silhouettes grises, mention affichée", async () => {
  const { contexte, page } = await nouvellePage();
  await monter(page, { retour: retour(series("e-x", "Exercice libre", "50 kg", "10")), exercices: [exercice("e-x", "Exercice libre", null)], fiches: [] });
  await ouvrir(page);
  await verifierPng(page, await octetsApercu(page));
  assert.ok(await page.getByText("pas de muscle identifiable", { exact: false }).isVisible());
  await choisir(page, "Carte musculaire");
  assert.ok(await page.getByText("Aucun muscle n'a pu être localisé", { exact: false }).isVisible());
  assert.equal(await page.evaluate(() => (window as unknown as { __LECTURES_FICHES?: unknown[] }).__LECTURES_FICHES?.length ?? 0), 0);
  await contexte.close();
});

await test("I18. pas de partage : retour non terminé, mode présentiel, aucun retour", async () => {
  for (const s of [{ retour: retour(CLASSIQUE, false) }, { retour: retour(CLASSIQUE), presentiel: true }, { retour: null }] as Scenario[]) {
    const { contexte, page } = await nouvellePage();
    await monter(page, s);
    await page.waitForTimeout(1200);
    assert.equal(await page.getByRole("button", { name: BOUTON }).count(), 0, JSON.stringify({ presentiel: s.presentiel, termine: s.retour?.completed }));
    await contexte.close();
  }
});

await test("I19. rechargement après validation : même PNG, recalculé ; seule la couleur est stockée", async () => {
  const { contexte, page } = await nouvellePage();
  await monter(page, { retour: retour(CLASSIQUE) });
  await ouvrir(page);
  const avant = await octetsApercu(page);
  const cles = await page.evaluate(() => Object.keys(localStorage));
  await page.reload();
  await page.waitForFunction(() => Boolean((window as unknown as { harnais?: unknown }).harnais));
  await monter(page, { retour: retour(CLASSIQUE) });
  await ouvrir(page);
  assert.ok(avant.equals(await octetsApercu(page)), "même retour, même PNG");
  const ajouts = (await page.evaluate(() => Object.keys(localStorage))).filter((k) => !cles.includes(k));
  assert.ok(!ajouts.some((k) => /bilan|sticker/i.test(k) && k !== "seth:bilan-sticker:couleur"), `clés ajoutées : ${ajouts}`);
  await contexte.close();
});

await test("I20. fiches illisibles : message d'erreur DANS le menu, Réessayer, puis le bilan", async () => {
  const { contexte, page } = await nouvellePage();
  await page.evaluate(() => {
    (window as unknown as { __FICHES_EN_PANNE: boolean }).__FICHES_EN_PANNE = true;
  });
  await monter(page, { retour: retour(CLASSIQUE) });
  await ouvrir(page);
  await page.getByText("n'ont pas pu être chargés", { exact: false }).waitFor({ timeout: 10_000 });
  assert.equal(await page.locator(APERCU).count(), 0, "aucun sticker sur une lecture échouée");
  await capturePage(page, "integration-4-erreur.png");
  await page.evaluate(() => {
    (window as unknown as { __FICHES_EN_PANNE: boolean }).__FICHES_EN_PANNE = false;
  });
  await page.getByRole("button", { name: "Réessayer" }).click();
  await verifierPng(page, await octetsApercu(page));
  await contexte.close();
});

await test("I21. copie dans le presse-papiers : un PNG", async () => {
  const { contexte, page } = await nouvellePage();
  await monter(page, { retour: retour(CLASSIQUE) });
  await ouvrir(page);
  await octetsApercu(page);
  await page.getByRole("button", { name: "Copier" }).click();
  await page.getByText("Copié", { exact: false }).waitFor({ timeout: 10_000 });
  const types = await page.evaluate(async () => (await navigator.clipboard.read()).flatMap((i) => [...i.types]));
  assert.ok(types.includes("image/png"), `types : ${types}`);
  await contexte.close();
});


/* ═══ Design transparent ═══ */

await test("I23. design TRANSPARENT : choix ajouté, « Avec carte » par défaut, les DEUX cartes sans panneau, en couleur", async () => {
  const { contexte, page } = await nouvellePage();
  await monter(page, { retour: retour(CLASSIQUE) });
  await ouvrir(page);
  const groupe = page.getByRole("radiogroup", { name: "Design du sticker" });
  assert.deepEqual(await groupe.getByRole("radio").allInnerTexts(), ["AVEC CARTE", "TRANSPARENT"], "deux designs");
  assert.equal(await page.getByRole("radio", { name: "Avec carte", exact: true }).getAttribute("aria-checked"), "true");
  const tonnageCarte = await octetsApercu(page);
  assert.ok((await alphaEn(page, tonnageCarte, ...PANNEAU)) >= 140, "témoin : panneau présent dans le design d'origine");

  await design(page, "Transparent");
  assert.equal(await page.getByRole("radio", { name: "Transparent", exact: true }).getAttribute("aria-checked"), "true");
  assert.match((await page.$eval(APERCU, (img) => (img as HTMLImageElement).alt)), /\(transparent\)/);
  const tonnageTransparent = await octetsApercu(page);
  await verifierPng(page, tonnageTransparent);
  assert.equal(await alphaEn(page, tonnageTransparent, ...PANNEAU), 0, "carte tonnage : aucun panneau");
  assert.ok((await pixelsDeTeinte(page, tonnageTransparent, "#FF6B1A")) > 80, "accent conservé (tonnage)");
  await capturePage(page, "integration-5-modale-transparent-tonnage.png");

  await choisir(page, "Carte musculaire");
  const anatomieTransparent = await octetsApercu(page);
  await verifierPng(page, anatomieTransparent);
  assert.equal(await alphaEn(page, anatomieTransparent, ...PANNEAU), 0, "carte musculaire : aucun panneau");
  assert.ok((await pixelsDeTeinte(page, anatomieTransparent, "#FF6B1A")) > 80, "accent conservé (musculaire)");
  await capturePage(page, "integration-6-modale-transparent-anatomie.png");

  // Couleur choisie : appliquée au design transparent aussi.
  await couleur(page, "Bleu électrique");
  const bleu = COULEURS.find(([n]) => n === "Bleu électrique")![1];
  const anatomieBleue = await octetsApercu(page);
  assert.equal(await alphaEn(page, anatomieBleue, ...PANNEAU), 0);
  assert.ok((await pixelsDeTeinte(page, anatomieBleue, bleu)) > 80, "couleur choisie appliquée");
  await contexte.close();
});

await test("I24. design transparent : retour au design d'origine et aux images déjà vues SANS régénération", async () => {
  const { contexte, page } = await nouvellePage();
  await monter(page, { retour: retour(CLASSIQUE) });
  await ouvrir(page);
  await octetsApercu(page);
  const srcCarte = await page.$eval(APERCU, (img) => (img as HTMLImageElement).src);
  await design(page, "Transparent");
  const srcTransparent = await page.$eval(APERCU, (img) => (img as HTMLImageElement).src);
  await design(page, "Avec carte");
  assert.equal(await page.$eval(APERCU, (img) => (img as HTMLImageElement).src), srcCarte, "même image pour (tonnage, orange, carte)");
  await design(page, "Transparent");
  assert.equal(await page.$eval(APERCU, (img) => (img as HTMLImageElement).src), srcTransparent, "même image pour (tonnage, orange, transparent)");
  assert.equal(await page.evaluate(() => (window as unknown as { __TO_BLOB: number }).__TO_BLOB), 2, "deux PNG seulement");
  await contexte.close();
});

await test("I25. design transparent : partage natif, téléchargement et copie livrent CE PNG, alpha intact", async () => {
  const partage = await nouvellePage({ partage: "ok" });
  await monter(partage.page, { retour: retour(CLASSIQUE) });
  await ouvrir(partage.page);
  await octetsApercu(partage.page);
  await design(partage.page, "Transparent");
  const png = await octetsApercu(partage.page);
  await partage.page.getByRole("button", { name: "Enregistrer dans mes photos" }).click();
  await partage.page.getByText("C'est envoyé.").waitFor({ timeout: 10_000 });
  const p = await partage.page.evaluate(() => (window as unknown as { __PARTAGE: Record<string, unknown> }).__PARTAGE);
  assert.deepEqual(p.cles, ["files"]);
  assert.equal(p.type, "image/png");
  assert.match(String(p.nom), NOM_TONNAGE);
  assert.equal(p.octets, png.length, "le fichier partagé est le PNG transparent affiché");
  await partage.contexte.close();

  const { contexte, page } = await nouvellePage();
  await monter(page, { retour: retour(CLASSIQUE) });
  await ouvrir(page);
  await octetsApercu(page);
  await design(page, "Transparent");
  const affiche = await octetsApercu(page);
  const telecharge = await telecharger(page, "Télécharger l'image", NOM_TONNAGE);
  assert.ok(telecharge.equals(affiche), "le fichier téléchargé est octet pour octet l'aperçu");
  await verifierPng(page, telecharge);
  assert.equal(await alphaEn(page, telecharge, ...PANNEAU), 0, "téléchargé : aucun panneau");

  await page.getByRole("button", { name: "Copier" }).click();
  await page.getByText("Copié", { exact: false }).waitFor({ timeout: 10_000 });
  const copie = await page.evaluate(async () => {
    const [item] = await navigator.clipboard.read();
    const o = new Uint8Array(await (await item.getType("image/png")).arrayBuffer());
    let s = "";
    for (const x of o) s += String.fromCharCode(x);
    return btoa(s);
  });
  const pngCopie = Buffer.from(copie, "base64");
  await verifierPng(page, pngCopie);
  assert.equal(await alphaEn(page, pngCopie, ...PANNEAU), 0, "copié : aucun panneau, alpha intact");
  await contexte.close();
});

await test("I22. photo d'exemple : posée SOUS l'image, jamais dans le PNG ; masquée sans photo configurée", async () => {
  // Sans photo (configuration actuelle de l'app) : pas de bascule.
  const sans = await nouvellePage();
  await monter(sans.page, { retour: retour(CLASSIQUE) });
  await ouvrir(sans.page);
  await octetsApercu(sans.page);
  assert.equal(await sans.page.getByRole("radio", { name: "Sur une photo" }).count(), 0);
  await sans.contexte.close();

  // Avec une photo injectée (TEST uniquement : aucune photo de salle n'est encore fournie).
  const { contexte, page } = await nouvellePage();
  await monter(page, { retour: retour(CLASSIQUE), photoDemonstration: "/brand/backgrounds/connexion.webp" });
  await ouvrir(page);
  const png = await octetsApercu(page);
  await page.getByRole("radio", { name: "Sur une photo" }).click();
  await page.waitForSelector(`${DIALOGUE} img[src$="connexion.webp"]`);
  await capturePage(page, "integration-5-modale-photo.png");
  // Le PNG affiché est le même, octet pour octet, et son coin reste transparent.
  assert.ok(png.equals(await octetsApercu(page)));
  assert.equal(await coinTransparent(page, png), 0);
  await contexte.close();
});

await navigateur.close();
serveur.close();
writeFileSync(join(SORTIE, "LISEZMOI.txt"), "Aperçus du harnais B5 — scripts/tests/bilan-seance-integration-render.mts\n");
console.log(`\nAperçus écrits dans ${SORTIE}`);
console.log(`${réussis} réussis, ${échecs} échecs`);
if (échecs > 0) process.exit(1);
