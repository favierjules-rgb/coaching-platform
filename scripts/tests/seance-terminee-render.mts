import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import esbuild from "esbuild";
import type { Browser, Page } from "playwright-core";

/**
 * LE BOUTON « SÉANCE TERMINÉE » — LE VRAI FORMULAIRE, DANS CHROMIUM.
 *
 *   npm run test:seance-terminee-render
 *
 * ⚠️ CE QUE CE TEST VERROUILLE. Avant le 31/12/2026, `completed` partait à
 * `false` et seule la case « Séance terminée » le passait à `true`. Un retour
 * envoyé sans la case gardait ses séries, mais restait invisible pour les
 * repères « Dernières perfs », la surcharge progressive et la progression du
 * programme. Ici, on clique sur le bouton comme l'élève, et on lit ce qui part
 * réellement vers la route (`completed` compris), puis ce que la séance
 * suivante en fait.
 *
 * Réels : `SessionFeedbackSection` et ses composants, React, Chromium.
 * Injecté : le hook réseau (`seance-terminee-render/faux-feedback.ts`). Aucune
 * requête ne sort.
 *
 * ⚠️ AUCUNE TEMPORISATION. Chaque attente porte sur un signal réel du DOM
 * (bouton rendu, carte de fin affichée, message d'erreur, libellé).
 */

const RACINE = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const DOSSIER = join(RACINE, "scripts", "tests", "seance-terminee-render");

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
  name: "substituts-seance-terminee",
  setup(build) {
    build.onResolve({ filter: /^@\/hooks\/useSupabaseWorkoutFeedback$/ }, () => ({ path: join(DOSSIER, "faux-feedback.ts") }));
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

const PAGE = `<!doctype html><html lang="fr"><head><meta charset="utf-8"><title>Séance terminée</title></head>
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
const contexte = await navigateur.newContext({ viewport: { width: 1280, height: 900 } });

/* ═══ Outils ═══ */

type Corps = {
  completed: boolean;
  globalRpe: number | null;
  globalComment: string;
  durationMinutes?: number | null;
  exercises: { exerciseName: string; sets: { setNumber: number; loadUsed: string; repsDone: string }[] }[];
};
type Serveur = { corps: Corps[] };
type Harnais = {
  serveur: () => Serveur;
  regler: (r: Record<string, unknown>) => void;
  liberer: () => void;
  retourDuDernierEnvoi: () => Record<string, unknown> | null;
  monter: (seance?: 1 | 2) => Promise<void>;
};

const BOUTON = "form button[type='submit']";
const CARTE_FIN = "text=Ton coach recevra ton retour";
const ERREUR = "text=L'enregistrement a échoué";

async function atelier(reglages: Record<string, unknown> = {}, seance: 1 | 2 = 1): Promise<Page> {
  const page = await contexte.newPage();
  page.on("pageerror", (erreur) => console.error("  [page]", erreur.message));
  await page.goto(ORIGINE);
  await page.waitForFunction(() => "__harnais" in window);
  await page.evaluate(
    async ([r, s]) => {
      const h = (window as unknown as { __harnais: Harnais }).__harnais;
      h.regler(r as Record<string, unknown>);
      await h.monter(s as 1 | 2);
    },
    [reglages, seance] as const,
  );
  return page;
}

/** Le formulaire est prêt : brouillon lu (ou absent), champs actifs. */
async function pret(page: Page) {
  await page.waitForSelector(BOUTON);
  await page.waitForFunction(() => !document.querySelector("fieldset")?.disabled);
}

const serveur = (page: Page) => page.evaluate(() => (window as unknown as { __harnais: Harnais }).__harnais.serveur()) as Promise<Serveur>;

/**
 * Saisit charge et répétitions des séries d'un exercice, comme au clavier.
 * Les champs d'une série sont, dans l'ordre : charge, répétitions, RPE.
 */
async function saisirSeries(page: Page, exercice: string, series: [string, string][]) {
  const carte = page.locator("[data-rail-seance] > *", { hasText: exercice }).first();
  await carte.scrollIntoViewIfNeeded();
  const champs = carte.locator("input:not([type='file'])");
  for (const [i, [charge, reps]] of series.entries()) {
    await champs.nth(i * 3).fill(charge);
    await champs.nth(i * 3 + 1).fill(reps);
  }
}

async function remplirResume(page: Page, { rpe, duree, commentaire }: { rpe?: string; duree?: string; commentaire?: string }) {
  if (rpe) await page.selectOption("#global-rpe", rpe);
  if (duree) await page.fill("#duration-minutes", duree);
  if (commentaire) await page.fill("#global-comment", commentaire);
}

/* ═══ Scénarios ═══ */

await test("1. le résumé n'a plus de case « Séance terminée », le bouton porte ce libellé", async () => {
  const page = await atelier();
  await pret(page);
  assert.equal(await page.locator("[data-guide='seance-resume'] input[type='checkbox']").count(), 0,
    "aucune case à cocher dans le résumé de séance");
  assert.equal(await page.locator("[data-guide='seance-terminee']").count(), 0, "plus d'ancre de la case");
  assert.equal((await page.locator(BOUTON).textContent())?.trim(), "Séance terminée");
  assert.equal(await page.locator("text=Enregistrer mon retour").count(), 0, "l'ancien libellé a disparu");
  const classes = (await page.locator(BOUTON).getAttribute("class")) ?? "";
  for (const c of ["bg-primary", "uppercase", "min-h-[48px]", "font-bold", "tracking-widest"]) {
    assert.ok(classes.split(/\s+/).includes(c), `style conservé : ${c}`);
  }
  // Les autres champs du résumé sont toujours là.
  for (const champ of ["#global-rpe", "#duration-minutes", "#global-comment"]) {
    assert.equal(await page.locator(champ).count(), 1, `${champ} conservé`);
  }
  await page.close();
});

await test("2. séance remplie, plusieurs blocs et exercices : tout part, et la séance part TERMINÉE", async () => {
  const page = await atelier();
  await pret(page);
  await saisirSeries(page, "Développé couché", [["80", "8"], ["80", "7"]]);
  await saisirSeries(page, "Développé incliné haltères", [["26", "10"], ["26", "9"]]);
  await saisirSeries(page, "Dips", [["10", "12"], ["10", "10"]]);
  await remplirResume(page, { rpe: "8", duree: "65", commentaire: "Bonnes sensations" });
  await page.click(BOUTON);
  await page.waitForSelector(CARTE_FIN);
  const { corps } = await serveur(page);
  assert.equal(corps.length, 1, "un seul envoi");
  const c = corps[0];
  assert.equal(c.completed, true, "la séance est déclarée terminée sans aucune case");
  assert.equal(c.globalRpe, 8);
  assert.equal(c.globalComment, "Bonnes sensations");
  assert.equal(c.durationMinutes, 65);
  const parNom = new Map(c.exercises.map((e) => [e.exerciseName, e.sets.map((s) => `${s.loadUsed}x${s.repsDone}`)]));
  assert.deepEqual(parNom.get("Développé couché"), ["80x8", "80x7"]);
  assert.deepEqual(parNom.get("Développé incliné haltères"), ["26x10", "26x9"]);
  assert.deepEqual(parNom.get("Dips"), ["10x12", "10x10"], "le troisième bloc (après le cardio) part aussi");
  assert.equal(await page.locator("h3", { hasText: "Séance terminée" }).count(), 1, "la carte de fin dit « Séance terminée »");
  await page.close();
});

await test("3. sans RPE ni commentaire : la séance part terminée quand même", async () => {
  const page = await atelier();
  await pret(page);
  await saisirSeries(page, "Développé couché", [["60", "10"]]);
  await page.click(BOUTON);
  await page.waitForSelector(CARTE_FIN);
  const [c] = (await serveur(page)).corps;
  assert.equal(c.completed, true);
  assert.equal(c.globalRpe, null, "aucun RPE inventé");
  assert.equal(c.globalComment, "", "aucun commentaire inventé");
  await page.close();
});

await test("4. double clic : un seul envoi, bouton inactif pendant l'enregistrement", async () => {
  const page = await atelier({ mode: "retenu" });
  await pret(page);
  await saisirSeries(page, "Développé couché", [["70", "8"]]);
  // Deux validations dans le MÊME tour de boucle — un double tap plus rapide
  // que le rendu : seul le verrou synchrone peut en arrêter une.
  await page.evaluate(() => {
    const bouton = document.querySelector<HTMLButtonElement>("form button[type='submit']")!;
    const formulaire = bouton.form!;
    formulaire.requestSubmit(bouton);
    formulaire.requestSubmit(bouton);
  });
  await page.locator(BOUTON).dblclick({ force: true }).catch(() => {});
  await page.waitForFunction(() => document.querySelector("form button[type='submit']")?.textContent === "Enregistrement…");
  assert.equal(await page.locator(BOUTON).isDisabled(), true);
  await page.locator(BOUTON).click({ force: true }).catch(() => {});
  assert.equal((await serveur(page)).corps.length, 1, "un seul envoi malgré trois clics");
  await page.evaluate(() => (window as unknown as { __harnais: Harnais }).__harnais.liberer());
  await page.waitForSelector(CARTE_FIN);
  assert.equal((await serveur(page)).corps.length, 1);
  await page.close();
});

await test("5. erreur réseau : message, saisie conservée, et le second essai part terminé", async () => {
  const page = await atelier({ mode: "echec" });
  await pret(page);
  await saisirSeries(page, "Dips", [["5", "15"]]);
  await remplirResume(page, { commentaire: "à réessayer" });
  await page.click(BOUTON);
  await page.waitForSelector(ERREUR);
  assert.equal(await page.inputValue("#global-comment"), "à réessayer", "rien n'a été effacé");
  assert.equal((await page.locator(BOUTON).textContent())?.trim(), "Séance terminée", "le bouton est de nouveau disponible");
  await page.evaluate(() => (window as unknown as { __harnais: Harnais }).__harnais.regler({ mode: "succes" }));
  await page.click(BOUTON);
  await page.waitForSelector(CARTE_FIN);
  const { corps } = await serveur(page);
  assert.equal(corps.length, 2);
  assert.ok(corps.every((c) => c.completed === true), "les deux tentatives déclarent la séance terminée");
  await page.close();
});

await test("6. la séance suivante retrouve les performances (repères « Dernières perfs »)", async () => {
  const page = await atelier();
  await pret(page);
  await saisirSeries(page, "Développé couché", [["82,5", "8"], ["82,5", "7"]]);
  await page.click(BOUTON);
  await page.waitForSelector(CARTE_FIN);
  const precedent = await page.evaluate(() => (window as unknown as { __harnais: Harnais }).__harnais.retourDuDernierEnvoi());
  assert.ok(precedent);
  await page.close();

  // Séance suivante, avec l'historique tel que la base l'aurait rendu.
  const suivante = await atelier({ history: [precedent], existingFeedback: null, corps: [] }, 2);
  await pret(suivante);
  const reperes = suivante.locator("[aria-label='Dernières performances série 1']");
  await reperes.first().waitFor();
  assert.match((await reperes.first().textContent()) ?? "", /82,5/, "la charge de la séance précédente sert de repère");
  await suivante.close();

  // Contre-épreuve : le même historique NON terminé (ancien comportement, case
  // oubliée) ne donne aucun repère. C'est exactement le défaut corrigé.
  const nonTermine = { ...precedent, completed: false, performedAt: null };
  const sansCase = await atelier({ history: [nonTermine], existingFeedback: null, corps: [] }, 2);
  await pret(sansCase);
  assert.equal(await sansCase.locator("[aria-label='Dernières performances série 1']").count(), 0,
    "un retour non terminé n'alimente pas les repères");
  await sansCase.close();
});

await test("7. ancienne séance non terminée : consultable telle quelle, et « Modifier » la termine", async () => {
  const ancien = {
    id: "fb-ancien", studentId: "aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa", type: "entrainement",
    sessionId: "33333333-3333-4333-8333-111111111111", programId: null, refLabel: "Haut du corps A",
    date: "2026-11-02", performedAt: null, durationMinutes: null, completed: false, rpe: 7, pain: "",
    comment: "envoyé sans la case", status: "traite", coachReply: "Bien reçu",
    exerciseEntries: [{ exerciseId: "ex-1", exerciseName: "Développé couché", setNumber: 1, loadUsed: "75", repsDone: "8", rpe: null, exerciseRpe: null, comment: "" }],
  };
  const page = await atelier({ existingFeedback: ancien, history: [] });
  await page.waitForSelector(CARTE_FIN);
  assert.equal(await page.locator("h3", { hasText: "Retour envoyé" }).count(), 1, "l'ancien retour reste affiché tel qu'il a été enregistré");
  assert.equal((await serveur(page)).corps.length, 0, "consulter n'envoie rien");
  await page.getByRole("button", { name: "Modifier mon retour" }).click();
  await pret(page);
  assert.equal(await page.locator("[data-guide='seance-resume'] input[type='checkbox']").count(), 0);
  assert.equal(await page.inputValue("#global-comment"), "envoyé sans la case", "la saisie enregistrée est restaurée");
  await page.click(BOUTON);
  await page.waitForSelector(CARTE_FIN);
  const [c] = (await serveur(page)).corps;
  assert.equal(c.completed, true, "valider via « Séance terminée » termine la séance");
  await page.close();
});

await test("8. le code : une seule source pour `completed`, et c'est la constante", async () => {
  const sansProse = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/(^|[^:])\/\/.*$/gm, "$1 ");
  const code = sansProse(readFileSync(join(RACINE, "components/student/SessionFeedbackSection.tsx"), "utf8"));
  assert.doesNotMatch(code, /setCompleted|useState\(false\)[^;]*completed|checked=\{completed\}/, "plus d'état « completed » piloté par une case");
  assert.equal((code.match(/completed: SEANCE_TERMINEE/g) ?? []).length, 3,
    "brouillon, payload serveur et chemin mock portent tous la constante");
  assert.match(code, /const SEANCE_TERMINEE = true as const;/);
  assert.doesNotMatch(code, /b\.completed\)|existingFeedback\.completed \?\? false/, "ni le brouillon ni l'ancien retour ne la redescendent à false");
});

await contexte.close();
await navigateur.close();
serveurHttp.close();
console.log(`\n${réussis} réussi(s), ${échecs} échec(s)`);
process.exit(échecs > 0 ? 1 : 0);
