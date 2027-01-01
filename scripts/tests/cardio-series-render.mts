import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import esbuild from "esbuild";
import type { Browser, Page } from "playwright-core";

/**
 * LOT R7 — CARDIO SEGMENT PAR SEGMENT, LE VRAI FORMULAIRE, DANS CHROMIUM.
 *
 *   CHROME_PATH=… npx tsx scripts/tests/cardio-series-render.mts
 *
 * Une séance 100 % cardio (le cardio est le SEUL bloc) : lignes préremplies,
 * « Bloc terminé », correction d'une répétition, envoi par le bouton
 * « Séance terminée » (le même `handleSubmit` que toute séance), puis hors
 * ligne : brouillon dans IndexedDB, application fermée et rouverte, outbox.
 *
 * ⚠️ AUCUNE TEMPORISATION ARBITRAIRE. Les attentes portent sur un signal
 * réel : un élément du DOM, ou le contenu relu d'IndexedDB (le brouillon
 * s'écrit après le différé de l'autosave, on attend qu'il SOIT écrit).
 */

const RACINE = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const DOSSIER = join(RACINE, "scripts", "tests", "cardio-series-render");
const FAUX = join(RACINE, "scripts", "tests", "seance-terminee-render", "faux-feedback.ts");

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

const executable = [process.env.CHROMIUM_PATH, process.env.CHROME_PATH, "/opt/pw-browsers/chromium", "/usr/bin/chromium", "/usr/bin/google-chrome", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"]
  .filter((c): c is string => Boolean(c))
  .find((c) => existsSync(c));
if (!executable) {
  console.error("Aucun navigateur trouvé. Pose CHROMIUM_PATH, ou installe Chromium.");
  process.exit(1);
}

const substituts: esbuild.Plugin = {
  name: "substituts-cardio-series",
  setup(build) {
    build.onResolve({ filter: /^@\/hooks\/useSupabaseWorkoutFeedback$/ }, () => ({ path: FAUX }));
  },
};
const BUNDLE = (
  await esbuild.build({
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
    // Aucune variable Supabase : `createSupabaseBrowserClient()` rend `null`.
    banner: { js: "globalThis.process ??= { env: {} };" },
    logLevel: "silent",
  })
).outputFiles[0].text;

// Les vraies classes Tailwind de l'application : les mesures de mise en page
// (R7-C4) portent sur le rendu réel, pas sur un HTML sans style.
const postcss = (await import("postcss")).default;
const tailwind = (await import("@tailwindcss/postcss")).default;
const CSS = (
  await postcss([tailwind({ base: RACINE })]).process(readFileSync(join(RACINE, "app/globals.css"), "utf8"), {
    from: join(RACINE, "app/globals.css"), to: join(RACINE, "app/globals.css"),
  })
).css;
const PAGE = `<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Cardio R7</title><style>${CSS}</style></head>
<body><div id="racine"></div><script type="module" src="/bundle.js"></script></body></html>`;
const serveurHttp: Server = createServer((requete, reponse) => {
  if ((requete.url ?? "/").startsWith("/bundle.js")) {
    return void reponse.writeHead(200, { "content-type": "text/javascript; charset=utf-8" }).end(BUNDLE);
  }
  reponse.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(PAGE);
});
await new Promise<void>((ok) => serveurHttp.listen(0, "127.0.0.1", ok));
const adresse = serveurHttp.address();
const ORIGINE = `http://127.0.0.1:${typeof adresse === "object" && adresse ? adresse.port : 0}`;

const { chromium } = await import("playwright-core");
const navigateur: Browser = await chromium.launch({ executablePath: executable, args: ["--no-sandbox", "--disable-dev-shm-usage"] });

type Corps = { completed: boolean; exercises: { exerciseName: string; comment: string; sets: unknown[] }[] };
const h = <T,>(page: Page, fn: string, ...args: unknown[]) =>
  page.evaluate(([f, a]) => (window as unknown as { __harnais: Record<string, (...x: unknown[]) => unknown> }).__harnais[f as string](...(a as unknown[])), [fn, args] as const) as Promise<T>;

const BLOC = "44444444-dddd-4ddd-8ddd-000000000001";
const FRACTIONNE = "5e9a0000-0000-4000-8000-000000000002";
const BOUTON = "button:has-text('Séance terminée')";
const CARTE_FIN = "text=Ton coach recevra ton retour";
const ATTENTE = "text=Synchronisation en attente";
const champ = (page: Page, nom: string) => page.getByLabel(nom, { exact: true });
let compteur = 0;

async function atelier(largeur: number, source: "supabase" | "offline", nomBase = `seth-offline-idb-tests-cardio-r7-${process.pid}-${(compteur += 1)}`) {
  const contexte = await navigateur.newContext({ viewport: { width: largeur, height: 860 } });
  const page = await contexte.newPage();
  page.on("pageerror", (erreur) => console.error("  [page]", erreur.message));
  await page.goto(ORIGINE);
  await page.waitForFunction(() => "__harnais" in window);
  await h(page, "monter", { nomBase, source });
  await pret(page);
  return { page, nomBase };
}
async function pret(page: Page) {
  await page.waitForSelector(BOUTON);
  await page.waitForFunction(() => !document.querySelector("fieldset")?.disabled);
  await page.waitForSelector("[data-cardio-series]");
}
const entreeCardio = (corps: Corps | { exercises: Corps["exercises"] }) => {
  const entree = corps.exercises.find((e) => e.exerciseName === "Cardio · Résultats");
  return entree ? (JSON.parse(entree.comment) as Record<string, unknown> & { series?: Record<string, unknown>[] }) : null;
};

await test("R7-C1 — séance 100 % cardio : prérempli, « Bloc terminé », correction d'une répétition, envoi par « Séance terminée »", async () => {
  const { page } = await atelier(390, "supabase");
  assert.equal(await page.locator("[data-cardio-ligne]").count(), 12, "1 + 5 répétitions + 5 récupérations + 1");
  const rep2 = champ(page, "400 m — répétition 2 : distance réalisée en mètres");
  assert.equal(await rep2.inputValue(), "400");
  assert.match((await rep2.getAttribute("class")) ?? "", /italic/, "prérempli : une proposition");
  await page.getByText("Bloc terminé", { exact: true }).click();
  assert.doesNotMatch((await rep2.getAttribute("class")) ?? "", /italic/, "validé : plus une proposition");
  await rep2.fill("390");
  await page.getByLabel("400 m — répétition 4 : RPE réalisé (facultatif)").selectOption("9");
  // Affichage arrondi par le formateur existant (`formatDistanceMeters`) ;
  // la valeur exacte (1 990 m) est vérifiée dans l'envoi ci-dessous.
  assert.match(await page.locator("[data-cardio-total]").innerText(), /Total réalisé : 20 min · 2\.0 km · 5 rép\./);
  await page.click(BOUTON);
  await page.waitForSelector(CARTE_FIN);
  const { corps } = await h<{ corps: Corps[] }>(page, "serveur");
  assert.equal(corps.length, 1, "un seul envoi");
  assert.equal(corps[0].completed, true);
  assert.equal(corps[0].exercises.length, 1, "le cardio est le seul bloc");
  const r = entreeCardio(corps[0])!;
  assert.equal(r.version, 2);
  assert.equal(r.completed, true);
  assert.equal(r.durationSeconds, 600 + 5 * 60 + 300, "récupérations comprises");
  assert.equal(r.distanceMeters, 4 * 400 + 390);
  assert.equal(r.repetitionsDone, 5);
  assert.equal(r.series?.length, 12);
  // ⚠️ Adapté (protection autorisée le 01/01/2027) : une mesure vide n'est plus écrite — clé ABSENTE au lieu de `null`.
  assert.deepEqual(r.series?.[3], { segmentId: FRACTIONNE, repetition: 2, phase: "effort", distanceMeters: 390 });
  assert.equal(r.series?.[7]?.rpe, 9, "RPE de la répétition 4");
  assert.deepEqual((r.prescribed as Record<string, unknown>).distanceMeters, 2000, "le prescrit reste le prescrit");
  await page.context().close();
});

await test("R7-C2 — rien de confirmé : le prérempli NE part PAS", async () => {
  const { page } = await atelier(390, "supabase");
  await page.click(BOUTON);
  await page.waitForSelector(CARTE_FIN);
  const { corps } = await h<{ corps: Corps[] }>(page, "serveur");
  assert.equal(corps.length, 1);
  assert.equal(entreeCardio(corps[0]), null, "aucune réalisation cardio déclarée");
  await page.context().close();
});

await test("R7-C3 — hors ligne : brouillon écrit, application fermée puis rouverte, correction retrouvée, retour mis dans l'outbox", async () => {
  const { page, nomBase } = await atelier(390, "offline");
  await page.getByText("Bloc terminé", { exact: true }).click();
  await champ(page, "400 m — récupération 3 : secondes réalisées").fill("15");
  // Signal réel : le brouillon relu dans IndexedDB porte la correction.
  const cle = `${FRACTIONNE}#3#recuperation`;
  await page.waitForFunction(
    async ([n, b, k]) => {
      const etat = await (window as unknown as { __harnais: { etatDepot: (x: string) => Promise<{ brouillon: { blockDrafts?: Record<string, { series?: Record<string, { secondes: string }> }> } | null }> } }).__harnais.etatDepot(n);
      return etat.brouillon?.blockDrafts?.[b]?.series?.[k]?.secondes === "15";
    },
    [nomBase, BLOC, cle] as const,
    { timeout: 10_000, polling: 100 },
  );
  await h(page, "demonter");
  await h(page, "monter", { nomBase, source: "offline" });
  await pret(page);
  const recup3 = champ(page, "400 m — récupération 3 : secondes réalisées");
  await page.waitForFunction(
    (nom) => (document.querySelector(`input[aria-label="${nom}"]`) as HTMLInputElement | null)?.value === "15",
    "400 m — récupération 3 : secondes réalisées",
  );
  assert.doesNotMatch((await recup3.getAttribute("class")) ?? "", /italic/, "rouvert : une saisie, pas un prérempli");
  assert.equal(await page.getByLabel("Bloc terminé").isChecked(), true);
  await page.click(BOUTON);
  await page.waitForSelector(ATTENTE);
  const etat = await h<{ operation: { exercises: Corps["exercises"] } | null }>(page, "etatDepot", nomBase);
  const r = entreeCardio(etat.operation!)!;
  assert.equal(r.series?.length, 12);
  assert.equal(r.series?.find((s) => s.repetition === 3 && s.phase === "recuperation")?.durationSeconds, 75);
  assert.equal(r.durationSeconds, 1200 + 15);
  assert.deepEqual(await h(page, "requetes"), [], "aucune requête réseau hors ligne");
  await page.context().close();
});

await test("R7-C4 — téléphone 360 px : lignes sur une rangée, champs ≥ 40 px, aucun débordement", async () => {
  const { page } = await atelier(360, "supabase");
  const mesure = await page.evaluate(() => {
    const lignes = Array.from(document.querySelectorAll<HTMLElement>("[data-cardio-ligne]"));
    return {
      debordements: lignes.filter((l) => l.scrollWidth > l.clientWidth + 1).length,
      rangees: lignes.filter((l) => new Set(Array.from(l.querySelectorAll("input, select")).map((c) => Math.round(c.getBoundingClientRect().top))).size !== 1).length,
      hauteurMin: Math.min(...lignes.flatMap((l) => Array.from(l.querySelectorAll("input, select")).map((c) => c.getBoundingClientRect().height))),
      page: document.documentElement.scrollWidth - window.innerWidth,
    };
  });
  assert.equal(mesure.debordements, 0);
  assert.equal(mesure.rangees, 0, "chaque ligne tient sur une rangée");
  assert.ok(mesure.hauteurMin >= 40, `champ de ${mesure.hauteurMin} px`);
  assert.ok(mesure.page <= 0, `la page dépasse de ${mesure.page} px`);
  await page.context().close();
});

await test("R7-C5 — commentaire : 2 000 caractères au plus (un 2 001ᵉ n'entre pas), compteur visible", async () => {
  const { page } = await atelier(390, "supabase");
  const commentaire = page.locator("[data-guide='seance-cardio-validation'] textarea[id^='cardio-'][id$='-comment']");
  await commentaire.fill("c".repeat(2001));
  assert.equal((await commentaire.inputValue()).length, 2000, "le formulaire borne la saisie à 2 000");
  assert.equal(await page.locator("[data-cardio-compteur]").innerText(), "2000 / 2000");
  await page.getByText("Bloc terminé", { exact: true }).click();
  await page.click(BOUTON);
  await page.waitForSelector(CARTE_FIN);
  const { corps } = await h<{ corps: Corps[] }>(page, "serveur");
  assert.equal((entreeCardio(corps[0])!.comment as string).length, 2000, "2 000 caractères acceptés et envoyés");
  await page.context().close();
});

await test("R7-C6 — bloc trop long : refusé AVANT l'envoi, message sous le bloc, rien d'envoyé, rien d'effacé", async () => {
  const { page } = await atelier(390, "supabase");
  await page.getByText("Bloc terminé", { exact: true }).click();
  await page.selectOption("select[id$='-pain']", "légère");
  const detail = page.locator("input[id$='-pain-detail']");
  await detail.fill("g".repeat(9500));
  await page.click(BOUTON);
  await page.waitForSelector("[data-guide='seance-cardio-validation'] [role='alert']");
  assert.match(await page.locator("[data-guide='seance-cardio-validation'] [role='alert']").innerText(), /^Ce bloc est trop long pour être enregistré \(\d/);
  const { corps } = await h<{ corps: Corps[] }>(page, "serveur");
  assert.equal(corps.length, 0, "aucun envoi tenté");
  assert.equal((await detail.inputValue()).length, 9500, "la saisie est intacte");
  assert.equal(await champ(page, "400 m — répétition 2 : distance réalisée en mètres").inputValue(), "400", "les lignes sont intactes");
  await page.context().close();
});

await navigateur.close();
serveurHttp.close();
console.log(`\n${réussis} réussis, ${échecs} échecs`);
process.exit(échecs === 0 ? 0 : 1);
