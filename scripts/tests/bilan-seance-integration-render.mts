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

async function nouvellePage(options: { partage?: boolean } = {}): Promise<{ contexte: BrowserContext; page: Page }> {
  const contexte = await navigateur.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    acceptDownloads: true,
  });
  await contexte.grantPermissions(["clipboard-read", "clipboard-write"], { origin: ORIGINE });
  if (options.partage) {
    await contexte.addInitScript(() => {
      const nav = navigator as unknown as Record<string, unknown>;
      nav.canShare = (d: { files?: File[] }) => Boolean(d.files?.length);
      nav.share = async (d: { files: File[] }) => {
        const f = d.files[0];
        (window as unknown as { __PARTAGE: unknown }).__PARTAGE = { nom: f.name, type: f.type, octets: f.size };
      };
    });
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
}
async function monter(page: Page, s: Scenario) {
  await page.evaluate((sc) => {
    (window as unknown as { harnais: { monter: (x: unknown) => void } }).harnais.monter(sc);
  }, { retour: s.retour, exercices: s.exercices ?? EXERCICES, fiches: s.fiches ?? FICHES, presentiel: s.presentiel ?? false });
}

const SECTION = 'section[aria-labelledby="bilan-stickers-titre"]';
const APERCU = `${SECTION} img[alt^="Aperçu du sticker"]`;

/** Les octets de l'aperçu affiché : c'est le PNG même qui sera téléchargé. */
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

async function choisir(page: Page, libelle: "Carte tonnage" | "Carte musculaire") {
  const avant = await page.$eval(APERCU, (img) => (img as HTMLImageElement).src).catch(() => "");
  await page.getByRole("radio", { name: libelle }).click();
  await page.waitForFunction(
    ([sel, ancien]) => {
      const img = document.querySelector(sel) as HTMLImageElement | null;
      return Boolean(img && img.src && img.src !== ancien);
    },
    [APERCU, avant] as const,
    { timeout: 20_000 },
  );
}

async function telecharger(page: Page, attendu: RegExp): Promise<Buffer> {
  const [telechargement] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Télécharger" }).click()]);
  assert.match(telechargement.suggestedFilename(), attendu);
  const chemin = join(SORTIE, `telecharge-${telechargement.suggestedFilename()}`);
  await telechargement.saveAs(chemin);
  return readFileSync(chemin);
}

async function capture(page: Page, nom: string) {
  await page.waitForTimeout(0);
  await page.locator("#racine").screenshot({ path: join(SORTIE, nom) });
}

/* ═══ Les cas ═══ */

await test("I1. séance classique : la carte de fin de séance, PUIS le bilan ; les deux PNG se téléchargent", async () => {
  const { contexte, page } = await nouvellePage();
  await monter(page, { retour: retour(CLASSIQUE) });
  await page.waitForSelector(APERCU, { timeout: 20_000 });
  // Le parcours existant est intact : titre de la carte, bouton de modification.
  assert.ok(await page.getByText("Séance terminée", { exact: false }).first().isVisible());
  assert.ok(await page.getByRole("button", { name: "Modifier mon retour" }).isVisible());
  // Ordre : la carte de fin de séance est au-dessus du bilan.
  const [yCarte, yBilan] = await page.evaluate((sel) => {
    const carte = [...document.querySelectorAll("h3")].find((h) => /séance terminée/i.test(h.textContent ?? ""))!;
    return [carte.getBoundingClientRect().top, document.querySelector(sel)!.getBoundingClientRect().top];
  }, SECTION);
  assert.ok(yCarte < yBilan);

  await verifierPng(page, await octetsApercu(page));
  await capture(page, "integration-1-tonnage.png");
  await verifierPng(page, await telecharger(page, /^seth-bilan-tonnage-\d{4}-\d{2}-\d{2}\.png$/));

  await choisir(page, "Carte musculaire");
  await verifierPng(page, await octetsApercu(page));
  await verifierPng(page, await telecharger(page, /^seth-bilan-anatomie-\d{4}-\d{2}-\d{2}\.png$/));
  await page.getByRole("radio", { name: "Sur une photo" }).click();
  await page.waitForTimeout(300);
  await capture(page, "integration-2-anatomie-photo.png");
  await contexte.close();
});

await test("I2. lecture des fiches : SEULES les fiches de la séance, SEULS les muscles, une fois", async () => {
  const { contexte, page } = await nouvellePage();
  await monter(page, { retour: retour(CLASSIQUE) });
  await page.waitForSelector(APERCU, { timeout: 20_000 });
  const lectures = await page.evaluate(() => (window as unknown as { __LECTURES_FICHES?: { colonnes: string; ids: string[] }[] }).__LECTURES_FICHES ?? []);
  assert.equal(lectures.length, 1, `lectures : ${JSON.stringify(lectures)}`);
  assert.equal(lectures[0].colonnes, "id, muscle_group, secondary_muscles");
  assert.deepEqual([...lectures[0].ids].sort(), ["lib-dc", "lib-rowing", "lib-squat", "lib-tractions"]);
  await contexte.close();
});

await test("I3. tonnage partiel : le bilan s'affiche, et le dit", async () => {
  const { contexte, page } = await nouvellePage();
  await monter(page, { retour: retour([...CLASSIQUE, ...series("e-tractions", "Tractions", "poids du corps", "10")]) });
  await page.waitForSelector(APERCU, { timeout: 20_000 });
  assert.ok(await page.getByText("Total minimum", { exact: false }).first().isVisible(), "la carte de fin de séance signale le plancher");
  assert.ok(await page.getByText("pas de charge chiffrable", { exact: false }).isVisible());
  await verifierPng(page, await octetsApercu(page));
  await contexte.close();
});

await test("I4. aucune charge chiffrable : les deux stickers existent quand même", async () => {
  const { contexte, page } = await nouvellePage();
  await monter(page, { retour: retour(series("e-tractions", "Tractions", "poids du corps", "8")) });
  await verifierPng(page, await octetsApercu(page));
  await choisir(page, "Carte musculaire");
  await verifierPng(page, await octetsApercu(page));
  await contexte.close();
});

await test("I5. exercice remplacé : la fiche du REMPLAÇANT est lue", async () => {
  const { contexte, page } = await nouvellePage();
  const remplace = series("e-dc", "Développé couché", "40 kg", "10", { substituteExerciseName: "Dips", substituteExerciseLibraryId: "lib-dips" });
  await monter(page, { retour: retour([...remplace, ...series("e-squat", "Squat", "100 kg", "6")]) });
  await page.waitForSelector(APERCU, { timeout: 20_000 });
  const ids = await page.evaluate(() => (window as unknown as { __LECTURES_FICHES: { ids: string[] }[] }).__LECTURES_FICHES.flatMap((l) => l.ids));
  assert.ok(ids.includes("lib-dips"), `fiches lues : ${ids}`);
  await verifierPng(page, await octetsApercu(page));
  await contexte.close();
});

await test("I6. séance avec cardio : les séries de musculation font le bilan", async () => {
  const { contexte, page } = await nouvellePage();
  const cardio: AdminExerciseFeedbackEntry = {
    exerciseId: "cardio-results",
    exerciseName: CARDIO_RESULT_ENTRY_NAME,
    setNumber: 1,
    loadUsed: "",
    repsDone: "",
    rpe: null,
    comment: "[]",
  };
  await monter(page, { retour: retour([...CLASSIQUE, cardio]) });
  await verifierPng(page, await octetsApercu(page));
  await contexte.close();
});

await test("I7. séance 100 % cardio : aucun sticker, un message clair", async () => {
  const { contexte, page } = await nouvellePage();
  const cardio: AdminExerciseFeedbackEntry = {
    exerciseId: "cardio-results",
    exerciseName: CARDIO_RESULT_ENTRY_NAME,
    setNumber: 1,
    loadUsed: "",
    repsDone: "",
    rpe: null,
    comment: "[]",
  };
  await monter(page, { retour: retour([cardio]), exercices: [] });
  await page.getByText("Aucune série de musculation", { exact: false }).waitFor({ timeout: 10_000 });
  assert.equal(await page.locator(SECTION).count(), 0);
  await contexte.close();
});

await test("I8. aucun muscle localisable : sticker généré, silhouettes grises, mention affichée", async () => {
  const { contexte, page } = await nouvellePage();
  const sansFiche = [exercice("e-x", "Exercice libre", null)];
  await monter(page, { retour: retour(series("e-x", "Exercice libre", "50 kg", "10")), exercices: sansFiche, fiches: [] });
  await verifierPng(page, await octetsApercu(page));
  assert.ok(await page.getByText("pas de muscle identifiable", { exact: false }).isVisible());
  await choisir(page, "Carte musculaire");
  assert.ok(await page.getByText("Aucun muscle n'a pu être localisé", { exact: false }).isVisible());
  // Aucune fiche à lire : aucune requête n'est partie.
  assert.equal(await page.evaluate(() => (window as unknown as { __LECTURES_FICHES?: unknown[] }).__LECTURES_FICHES?.length ?? 0), 0);
  await contexte.close();
});

await test("I9. retour NON déclaré « séance terminée » : pas de bilan, le reste inchangé", async () => {
  const { contexte, page } = await nouvellePage();
  await monter(page, { retour: retour(CLASSIQUE, false) });
  await page.getByText("Retour envoyé", { exact: false }).first().waitFor({ timeout: 10_000 });
  await page.waitForTimeout(500);
  assert.equal(await page.locator(SECTION).count(), 0);
  assert.equal(await page.getByText("Ton bilan de séance", { exact: false }).count(), 0);
  await contexte.close();
});

await test("I10. mode présentiel (écran du coach) : pas de bilan", async () => {
  const { contexte, page } = await nouvellePage();
  await monter(page, { retour: retour(CLASSIQUE), presentiel: true });
  await page.getByText("Séance terminée", { exact: false }).first().waitFor({ timeout: 10_000 });
  await page.waitForTimeout(500);
  assert.equal(await page.getByText("Ton bilan de séance", { exact: false }).count(), 0);
  await contexte.close();
});

await test("I11. aucun retour encore : le formulaire, pas de bilan", async () => {
  const { contexte, page } = await nouvellePage();
  await monter(page, { retour: null });
  await page.waitForTimeout(1500);
  assert.equal(await page.getByText("Ton bilan de séance", { exact: false }).count(), 0);
  await contexte.close();
});

await test("I12. rechargement après validation : le bilan revient, recalculé ; rien n'a été stocké", async () => {
  const { contexte, page } = await nouvellePage();
  await monter(page, { retour: retour(CLASSIQUE) });
  const avant = await octetsApercu(page);
  const stockage = await page.evaluate(() => Object.keys(localStorage));
  await page.reload();
  await page.waitForFunction(() => Boolean((window as unknown as { harnais?: unknown }).harnais));
  await monter(page, { retour: retour(CLASSIQUE) });
  const apres = await octetsApercu(page);
  assert.ok(avant.equals(apres), "le même retour donne le même PNG, octet pour octet");
  const ajouts = (await page.evaluate(() => Object.keys(localStorage))).filter((k) => !stockage.includes(k));
  assert.ok(!ajouts.some((k) => /bilan|sticker/i.test(k)), `clés ajoutées : ${ajouts}`);
  await contexte.close();
});

await test("I13. fiches illisibles : message d'erreur, Réessayer, puis le bilan", async () => {
  const { contexte, page } = await nouvellePage();
  await page.evaluate(() => {
    (window as unknown as { __FICHES_EN_PANNE: boolean }).__FICHES_EN_PANNE = true;
  });
  await monter(page, { retour: retour(CLASSIQUE) });
  await page.getByText("n'ont pas pu être chargés", { exact: false }).waitFor({ timeout: 10_000 });
  assert.equal(await page.locator(SECTION).count(), 0, "aucun sticker sur une lecture échouée");
  await capture(page, "integration-3-erreur.png");
  await page.evaluate(() => {
    (window as unknown as { __FICHES_EN_PANNE: boolean }).__FICHES_EN_PANNE = false;
  });
  await page.getByRole("button", { name: "Réessayer" }).click();
  await verifierPng(page, await octetsApercu(page));
  await contexte.close();
});

await test("I14. copie dans le presse-papiers : un PNG", async () => {
  const { contexte, page } = await nouvellePage();
  await monter(page, { retour: retour(CLASSIQUE) });
  await octetsApercu(page);
  await page.getByRole("button", { name: "Copier" }).click();
  await page.getByText("Copié", { exact: false }).waitFor({ timeout: 10_000 });
  const types = await page.evaluate(async () => (await navigator.clipboard.read()).flatMap((i) => [...i.types]));
  assert.ok(types.includes("image/png"), `types : ${types}`);
  await contexte.close();
});

await test("I15. partage natif (quand le navigateur sait partager un fichier) : le PNG part, nommé", async () => {
  const { contexte, page } = await nouvellePage({ partage: true });
  await monter(page, { retour: retour(CLASSIQUE) });
  const png = await octetsApercu(page);
  await page.getByRole("button", { name: "Partager" }).click();
  await page.getByText("Image partagée.", { exact: false }).waitFor({ timeout: 10_000 });
  const partage = await page.evaluate(() => (window as unknown as { __PARTAGE: { nom: string; type: string; octets: number } }).__PARTAGE);
  assert.match(partage.nom, /^seth-bilan-tonnage-\d{4}-\d{2}-\d{2}\.png$/);
  assert.equal(partage.type, "image/png");
  assert.equal(partage.octets, png.length);
  await contexte.close();
});

await test("I16. sans partage natif : pas de bouton Partager (le téléchargement reste)", async () => {
  const { contexte, page } = await nouvellePage();
  await monter(page, { retour: retour(CLASSIQUE) });
  await octetsApercu(page);
  const partageNatif = await page.evaluate(() => typeof navigator.canShare === "function");
  if (!partageNatif) assert.equal(await page.getByRole("button", { name: "Partager" }).count(), 0);
  assert.ok(await page.getByRole("button", { name: "Télécharger" }).isEnabled());
  await contexte.close();
});

await test("I17. modèle mémorisé : l'aperçu n'est pas régénéré quand le parent se re-rend", async () => {
  const { contexte, page } = await nouvellePage();
  await monter(page, { retour: retour(CLASSIQUE) });
  await octetsApercu(page);
  const src = await page.$eval(APERCU, (img) => (img as HTMLImageElement).src);
  // Des rendus SANS changement de données : redimensionnement, puis
  // bascules d'aperçu (état local du composant de stickers).
  for (const largeur of [380, 400, 390]) {
    await page.setViewportSize({ width: largeur, height: 844 });
    await page.waitForTimeout(400);
  }
  await page.getByRole("radio", { name: "Sur une photo" }).click();
  await page.getByRole("radio", { name: "Transparence" }).click();
  await page.waitForTimeout(800);
  assert.equal(await page.$eval(APERCU, (img) => (img as HTMLImageElement).src), src);
  await contexte.close();
});

await navigateur.close();
serveur.close();
writeFileSync(join(SORTIE, "LISEZMOI.txt"), "Aperçus du harnais B4 — scripts/tests/bilan-seance-integration-render.mts\n");
console.log(`\nAperçus écrits dans ${SORTIE}`);
console.log(`${réussis} réussis, ${échecs} échecs`);
if (échecs > 0) process.exit(1);
