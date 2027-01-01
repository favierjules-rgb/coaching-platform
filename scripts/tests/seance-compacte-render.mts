/**
 * LOT R6 — L'INTERFACE COMPACTE, MESURÉE DANS CHROMIUM.
 *
 *   npx tsx scripts/tests/seance-compacte-render.mts   (CHROME_PATH=… si besoin)
 *
 * Saisie rapide, saisie décimale, attente de la sortie du champ, retour sur
 * une carte, brouillon rouvert, dernière carte, mouvement réduit, couleurs
 * d'état calculées, une ligne par série sur 360 px, nom → démonstration,
 * cardio prérempli. Sans navigateur, le harnais le DIT et ne se déclare pas
 * vert : rien n'est alors vérifié.
 */
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import * as esbuild from "esbuild";
import type { Browser, Page } from "playwright-core";

const ICI = dirname(fileURLToPath(import.meta.url));
const RACINE = resolve(ICI, "..", "..");
const ENTREE = join(ICI, "seance-compacte-render", "entree.tsx");

function trouverNavigateur(): string | null {
  const candidats = [
    process.env.CHROME_PATH ?? "",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
  ];
  const depot = process.env.PLAYWRIGHT_BROWSERS_PATH;
  if (depot && existsSync(depot)) {
    for (const entree of readdirSync(depot)) if (entree.startsWith("chromium")) candidats.push(join(depot, entree, "chrome-linux", "chrome"));
  }
  return candidats.find((chemin) => chemin && existsSync(chemin)) ?? null;
}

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

const executable = trouverNavigateur();
if (!executable) {
  console.log("NON EXÉCUTÉ — aucun Chromium trouvé (CHROME_PATH). Rien n'a été vérifié.");
  process.exit(0);
}

const paquet = (
  await esbuild.build({
    entryPoints: [ENTREE], bundle: true, write: false, format: "esm", platform: "browser", target: "es2022", jsx: "automatic",
    tsconfig: join(RACINE, "tsconfig.json"), define: { "process.env.NODE_ENV": '"development"' },
    banner: { js: "globalThis.process ??= { env: {} };" }, logLevel: "silent",
  })
).outputFiles[0].text;
const postcss = (await import("postcss")).default;
const tailwind = (await import("@tailwindcss/postcss")).default;
const css = (
  await postcss([tailwind({ base: RACINE })]).process(readFileSync(join(RACINE, "app/globals.css"), "utf8"), {
    from: join(RACINE, "app/globals.css"), to: join(RACINE, "app/globals.css"),
  })
).css;
const PAGE = `<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><style>${css}</style></head><body><div id="racine"></div><script type="module" src="/paquet.js"></script></body></html>`;
const serveur: Server = createServer((requete, reponse) => {
  if ((requete.url ?? "/").startsWith("/paquet.js")) return void reponse.writeHead(200, { "content-type": "text/javascript; charset=utf-8" }).end(paquet);
  reponse.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(PAGE);
});
await new Promise<void>((ok) => serveur.listen(0, "127.0.0.1", ok));
const adresse = serveur.address();
const origine = `http://127.0.0.1:${typeof adresse === "object" && adresse ? adresse.port : 0}`;
const { chromium } = await import("playwright-core");
const navigateur: Browser = await chromium.launch({ executablePath: executable, args: ["--no-sandbox", "--disable-dev-shm-usage"] });

type R6 = {
  monter: () => Promise<void>;
  monterBrouillonRouvert: () => Promise<void>;
  rail: () => { scrollLeft: number; offsets: number[]; kinds: string[] };
  appels: () => string[];
  etats: (c: number) => string[];
  couleursBordure: (c: number) => string[];
  geometrieSeries: (c: number) => { uneLigne: boolean; hauteurMin: number; deborde: boolean }[];
  dialogueVideoOuvert: () => boolean;
  monterCarteActions: (largeur: number) => Promise<void>;
  ligneActions: () => { libelles: string[]; hauts: number[]; deborde: boolean };
  monterCarteSeries: (largeur: number) => void;
  geometrieCarteSeries: () => GeometrieSerie[];
  actionTactile: () => string;
  largeurPage: () => { scrollWidth: number; innerWidth: number };
};
type GeometrieSerie = {
  cadreGauche: number; cadreDroite: number; chargeGauche: number; dernierDroite: number; champsBas: number;
  iconeGauche: number | null; iconeClasse: string; iconeDansLigne: boolean;
  repere: { haut: number; gauche: number; droite: number } | null;
};
const appel = <T,>(page: Page, methode: keyof R6, ...args: unknown[]) =>
  page.evaluate(([m, a]) => (window as unknown as { __r6: Record<string, (...x: unknown[]) => unknown> }).__r6[m as string](...(a as unknown[])), [methode, args] as const) as Promise<T>;

async function ouvrir(largeur: number, reduit = false): Promise<Page> {
  const contexte = await navigateur.newContext({ viewport: { width: largeur, height: 820 }, reducedMotion: reduit ? "reduce" : "no-preference" });
  const page = await contexte.newPage();
  page.on("pageerror", (e) => console.error("  [page]", e.message));
  await page.goto(origine);
  await page.waitForFunction(() => "__r6" in window);
  await appel(page, "monter");
  await page.waitForSelector("[data-rail-seance]");
  return page;
}
const carte = (page: Page, i: number) => page.locator("[data-rail-seance] > div").nth(i);
const champ = (page: Page, c: number, serie: number, colonne: number) =>
  carte(page, c).locator("[data-etat-serie]").nth(serie).locator("xpath=..").locator("input").nth(colonne);
const attendre = (ms: number) => new Promise((ok) => setTimeout(ok, ms));
async function railSur(page: Page, index: number, delai = 2000) {
  const debut = Date.now();
  for (;;) {
    const r = await appel<{ scrollLeft: number; offsets: number[] }>(page, "rail");
    if (Math.abs(r.scrollLeft - r.offsets[index]) <= 3) return;
    if (Date.now() - debut > delai) throw new Error(`rail attendu sur la carte ${index} (${r.offsets[index]} px), lu ${r.scrollLeft} px`);
    await attendre(50);
  }
}
/** Tape une suite de valeurs, « | » = touche Tab (un « \t » serait tapé tel quel). */
async function taper(page: Page, suite: string) {
  const morceaux = suite.split("|");
  for (let i = 0; i < morceaux.length; i += 1) {
    if (i > 0) await page.keyboard.press("Tab");
    if (morceaux[i]) await page.keyboard.type(morceaux[i], { delay: 0 });
  }
}
/** Retour de contrôle du 01/01/2027 : icône en fin de série, numéro collé aux champs, repère sous la série et centré. */
async function verifierSeries(page: Page, largeur: number) {
  await appel(page, "monterCarteSeries", largeur);
  const series = await appel<GeometrieSerie[]>(page, "geometrieCarteSeries");
  assert.equal(series.length, 2);
  series.forEach((s, i) => {
    const n = i + 1;
    assert.ok(s.iconeDansLigne && s.iconeGauche !== null && s.iconeGauche >= s.dernierDroite, `série ${n} : icône APRÈS le champ RPE (icône ${s.iconeGauche}, champ ${s.dernierDroite})`);
    assert.match(s.iconeClasse, i === 0 ? /lucide-check/ : /lucide-crown/, `série ${n} : ${i === 0 ? "coche" : "couronne"}`);
    const gauche = s.chargeGauche - s.cadreGauche;
    const droite = s.cadreDroite - s.dernierDroite;
    assert.ok(gauche <= 42, `série ${n} : ${gauche.toFixed(1)} px entre le bord et la charge (numéro compris)`);
    assert.ok(Math.abs(gauche - droite) <= 6, `série ${n} : champs centrés dans le cadre (gauche ${gauche.toFixed(1)} px, droite ${droite.toFixed(1)} px)`);
    assert.ok(s.repere, `série ${n} : repère « Dernières perfs »`);
    assert.ok(s.repere!.haut >= s.champsBas - 0.5, `série ${n} : repère SOUS les champs (${s.repere!.haut} / ${s.champsBas})`);
    const centreTexte = (s.repere!.gauche + s.repere!.droite) / 2;
    const centreChamps = (s.chargeGauche + s.dernierDroite) / 2;
    assert.ok(Math.abs(centreTexte - centreChamps) <= 2, `série ${n} : repère centré sur les champs (écart ${(centreTexte - centreChamps).toFixed(1)} px)`);
  });
}
const quitterLeChamp = (page: Page) => page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());

console.log("\n── Téléphone 390 px ──");
{
  const page = await ouvrir(390);

  await test("R6-B01 — carte vierge : séries grises, bordure de la couleur neutre", async () => {
    assert.deepEqual(await appel(page, "etats", 0), ["vide", "vide"]);
  });

  await test("R6-B02 — saisie rapide au clavier : coche immédiate, la carte NE part PAS tant que le champ garde le focus", async () => {
    await champ(page, 0, 0, 0).click();
    await taper(page, "80|5||85|5");
    assert.deepEqual(await appel(page, "etats", 0), ["terminee", "terminee-doree"]);
    await attendre(500);
    assert.equal((await appel<{ scrollLeft: number }>(page, "rail")).scrollLeft, 0, "aucun saut pendant la saisie");
    await quitterLeChamp(page);
    await railSur(page, 1);
  });

  await test("R6-B03 — couleurs CALCULÉES sur TOUTE la série : cadre et fond verts, dorés, gris distincts", async () => {
    const [vert, dore] = await appel<string[]>(page, "couleursBordure", 0);
    const [gris] = await appel<string[]>(page, "couleursBordure", 2);
    assert.ok(vert && dore && gris && new Set([vert, dore, gris]).size === 3, `lu : vert ${vert}, doré ${dore}, gris ${gris}`);
    for (const couleurs of [vert, dore]) {
      const [haut, gauche, fond] = couleurs.split("|");
      assert.equal(haut, gauche, "même couleur en haut et à gauche : un cadre, pas un liseré");
      assert.notEqual(fond, "rgba(0, 0, 0, 0)", "la série entière est teintée");
    }
  });

  await test("R6-B04 — saisie décimale : « 82, » ne coche pas, « 82,5 » coche ; un RPE « 8, » ne coche pas", async () => {
    await champ(page, 1, 0, 1).click();
    await page.keyboard.type("5");
    await champ(page, 1, 0, 0).click();
    await page.keyboard.type("82,");
    assert.equal((await appel<string[]>(page, "etats", 1))[0], "incomplete");
    await page.keyboard.type("5");
    assert.equal((await appel<string[]>(page, "etats", 1))[0], "terminee-doree");
    await champ(page, 1, 1, 0).click();
    await taper(page, "80|5|8,");
    assert.equal((await appel<string[]>(page, "etats", 1))[1], "incomplete");
    await quitterLeChamp(page);
    await attendre(500);
    await railSur(page, 1);
    await champ(page, 1, 1, 2).click();
    await page.keyboard.press("End");
    await page.keyboard.type("5");
    assert.deepEqual(await appel(page, "etats", 1), ["terminee-doree", "terminee"]);
    await quitterLeChamp(page);
    await railSur(page, 2);
  });

  await test("R6-B05 — retour manuel sur une carte terminée : aucun nouveau saut", async () => {
    await page.getByRole("button", { name: "Carte précédente" }).click();
    await railSur(page, 1);
    await champ(page, 1, 0, 0).click();
    await quitterLeChamp(page);
    await attendre(600);
    await railSur(page, 1, 100);
  });

  await test("R6-B06 — dernière carte de musculation terminée : passage au cardio, jamais au-delà", async () => {
    await page.getByRole("button", { name: "Carte suivante" }).click();
    await railSur(page, 2);
    await champ(page, 2, 0, 0).click();
    await taper(page, "120|5||120|5");
    await quitterLeChamp(page);
    await railSur(page, 3);
    const r = await appel<{ kinds: string[] }>(page, "rail");
    assert.equal(r.kinds.at(-1), "cardio");
    assert.equal(r.kinds.length, 4, "une seule carte cardio");
    assert.ok(await page.getByRole("button", { name: "Carte suivante" }).isDisabled(), "la flèche suivante s'arrête à la dernière carte");
    assert.equal((await appel<string[]>(page, "appels")).at(-1), "smooth");
  });

  await test("R6-B07 — cardio : valeurs prescrites dans les champs, confirmées par « Bloc terminé »", async () => {
    // ⚠️ ADAPTÉ AU LOT R7 (autorisé le 01/01/2027) : un bloc détaillable se
    // saisit segment par segment — le champ de distance TOTALE (km, « 5,5 »)
    // est remplacé par la distance du segment « Continu », en mètres
    // (« 5500 »). La règle vérifiée est la même : prérempli en italique, puis
    // confirmé par « Bloc terminé ».
    const distance = carte(page, 3).getByLabel("Continu : distance réalisée en mètres", { exact: true });
    assert.equal(await distance.inputValue(), "5500");
    assert.match((await distance.getAttribute("class")) ?? "", /italic/);
    assert.equal(await carte(page, 3).locator("[data-cardio-prerempli]").count(), 1);
    await carte(page, 3).getByText("Bloc terminé", { exact: true }).click();
    assert.equal(await distance.inputValue(), "5500");
    assert.doesNotMatch((await distance.getAttribute("class")) ?? "", /italic/, "confirmée : plus une proposition");
    assert.equal(await carte(page, 3).locator("[data-cardio-prerempli]").count(), 0);
  });

  await test("R6-B08 — le NOM de l'exercice ouvre la démonstration dans la page", async () => {
    for (const cible of [2, 1, 0]) {
      await page.getByRole("button", { name: "Carte précédente" }).click();
      await railSur(page, cible);
    }
    await carte(page, 0).locator('[data-guide="seance-video"]').click();
    await page.waitForFunction(() => Boolean(document.querySelector('[role="dialog"]')), undefined, { timeout: 2000 });
    assert.equal(await appel(page, "dialogueVideoOuvert"), true);
  });

  await test("R6-B14 — aucun zoom au double toucher sur le parcours (touch-action: manipulation)", async () => {
    assert.equal(await appel(page, "actionTactile"), "manipulation");
  });

  await test("R6-B12 — validation finale = règle de la coche : « machine 40 » reste gris et l'envoi est refusé avec son motif", async () => {
    // Le lecteur vidéo ouvert en R6-B08 se ferme d'abord (Échap).
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => !document.querySelector('[role="dialog"]'), undefined, { timeout: 2000 });
    await champ(page, 2, 0, 0).fill("machine 40");
    assert.equal((await appel<string[]>(page, "etats", 2))[0], "incomplete");
    await page.locator('button[type="submit"]').click();
    await page.waitForFunction(() => document.body.innerText.includes("la charge doit être un nombre de kilos"), undefined, { timeout: 2000 });
    const texte = await page.evaluate(() => document.body.innerText);
    assert.ok(texte.includes("Série 1 incomplète — Soulevé de terre : la charge doit être un nombre de kilos"), "le motif nomme la série et l'exercice");
    assert.equal(await champ(page, 2, 0, 0).inputValue(), "machine 40", "la saisie reste intacte, rien n'est corrigé");
  });
  await test("R6-B13 — message explicite sous une série grise, masqué pendant la saisie de cette série", async () => {
    await champ(page, 2, 1, 0).fill("machine 40");
    const message = carte(page, 2).locator('[data-motif-serie="2"]');
    assert.equal(await message.isVisible(), false, "masqué tant que l'élève saisit dans la série");
    await quitterLeChamp(page);
    assert.equal(await message.isVisible(), true);
    assert.match(await message.innerText(), /^La charge doit être un nombre de kilos/);
    await champ(page, 2, 1, 0).fill("");
    await champ(page, 2, 1, 1).fill("");
    await quitterLeChamp(page);
  });

  await test("R6-B16 — séries remplies sur plusieurs cartes : la PAGE ne s'élargit jamais", async () => {
    const largeur = await appel<{ scrollWidth: number; innerWidth: number }>(page, "largeurPage");
    assert.ok(largeur.scrollWidth <= largeur.innerWidth + 1, `la page mesure ${largeur.scrollWidth} px pour ${largeur.innerWidth}`);
  });
  await page.context().close();
}

console.log("\n── Téléphone étroit 360 px ──");
{
  const page = await ouvrir(360);
  await test("R6-B09 — une ligne par série, champs ≥ 40 px de haut, aucun débordement", async () => {
    for (const ligne of await appel<{ uneLigne: boolean; hauteurMin: number; deborde: boolean }[]>(page, "geometrieSeries", 0)) {
      assert.ok(ligne.uneLigne, "libellé et champs sur une seule ligne");
      assert.ok(ligne.hauteurMin >= 40, `champ de ${ligne.hauteurMin} px`);
      assert.equal(ligne.deborde, false);
    }
    const page2 = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
    assert.ok(page2, "aucun défilement horizontal de la page");
  });
  await test("R6-B15 — « Importer », « Filmer » et « Remplacer » sur UNE ligne, sans débordement (carte de 340 px)", async () => {
    await appel(page, "monterCarteActions", 340);
    const ligne = await appel<{ libelles: string[]; hauts: number[]; deborde: boolean }>(page, "ligneActions");
    assert.ok(ligne.libelles.length >= 2 && ligne.libelles.includes("Importer") && ligne.libelles.includes("Remplacer"), `lu : ${JSON.stringify(ligne.libelles)}`);
    assert.equal(new Set(ligne.hauts).size, 1, `une seule ligne, lu : ${JSON.stringify(ligne.hauts)}`);
    assert.equal(ligne.deborde, false);
  });
  await test("R6-B17 — carte de 340 px : icône en fin de série (coche, couronne), numéro collé aux champs, « Dernières perfs » sous la série et centré", async () => {
    await verifierSeries(page, 340);
  });
  await page.context().close();
}

console.log("\n── Tablette 768 px (grille ≥ sm) ──");
{
  const page = await ouvrir(768);
  await test("R6-B18 — carte de 560 px : mêmes garanties avec la grille large", async () => {
    await verifierSeries(page, 560);
  });
  await test("R6-B19 — « Importer », « Filmer » et « Remplacer » sur UNE ligne en grand écran (carte de 560 px)", async () => {
    await appel(page, "monterCarteActions", 560);
    const ligne = await appel<{ libelles: string[]; hauts: number[]; deborde: boolean }>(page, "ligneActions");
    assert.ok(ligne.libelles.length >= 2 && ligne.libelles.includes("Importer") && ligne.libelles.includes("Remplacer"), `lu : ${JSON.stringify(ligne.libelles)}`);
    assert.equal(new Set(ligne.hauts).size, 1, `une seule ligne, lu : ${JSON.stringify(ligne.hauts)}`);
    assert.equal(ligne.deborde, false);
  });
  await page.context().close();
}

console.log("\n── R8 : passage automatique, touche Entrée, défilement vertical ──");
/** Deux images peintes : le signal que React a rendu et que les effets ont tourné (aucune attente arbitraire). */
const deuxImages = (page: Page) =>
  page.evaluate(() => new Promise<void>((ok) => requestAnimationFrame(() => requestAnimationFrame(() => ok()))));
{
  await test("R8-C1 — UN seul déplacement du rail par transition, même après de nouvelles saisies", async () => {
    const page = await ouvrir(390);
    await champ(page, 0, 0, 0).click();
    await taper(page, "80|5||85|5");
    await quitterLeChamp(page);
    await railSur(page, 1);
    assert.deepEqual(await appel(page, "appels"), ["smooth"], "un déplacement, un seul");
    // Nouveaux rendus (saisie dans la carte suivante) : aucune nouvelle transition.
    await champ(page, 1, 0, 0).click();
    await page.keyboard.type("7");
    await deuxImages(page);
    await quitterLeChamp(page);
    await deuxImages(page);
    assert.deepEqual(await appel(page, "appels"), ["smooth"], "aucun second déclenchement");
    assert.equal((await appel<{ scrollLeft: number; offsets: number[] }>(page, "rail")).scrollLeft, (await appel<{ offsets: number[] }>(page, "rail")).offsets[1]);
    await page.context().close();
  });
  await test("R8-C2 — le passage automatique ne fait JAMAIS défiler la page verticalement", async () => {
    const page = await ouvrir(390);
    await champ(page, 0, 0, 0).click();
    await taper(page, "80|5||85|5");
    // Page défilée par l'élève (le formulaire est plus haut que l'écran).
    const hauteurs = await page.evaluate(() => [document.documentElement.scrollHeight, window.innerHeight]);
    assert.ok(hauteurs[0] > hauteurs[1] + 150, `page défilable (${hauteurs.join(" / ")})`);
    await page.evaluate(() => window.scrollTo(0, 150));
    const avant = await page.evaluate(() => window.scrollY);
    assert.equal(avant, 150);
    await quitterLeChamp(page);
    await railSur(page, 1);
    await deuxImages(page);
    assert.equal(await page.evaluate(() => window.scrollY), avant, "la page n'a pas bougé verticalement");
    await page.context().close();
  });
  await test("R8-C3 — touche Entrée inchangée : soumission native du formulaire (validation de la séance), aucun passage de carte", async () => {
    const page = await ouvrir(390);
    await page.evaluate(() => {
      const f = window as unknown as { __soumissions: number };
      f.__soumissions = 0;
      document.addEventListener("submit", () => { f.__soumissions += 1; }, true);
    });
    await champ(page, 0, 0, 0).click();
    await page.keyboard.type("80");
    await page.keyboard.press("Enter");
    await page.waitForSelector("[role=alert]");
    assert.equal(await page.evaluate(() => (window as unknown as { __soumissions: number }).__soumissions), 1, "une soumission, comme tout formulaire");
    assert.match((await page.locator("[role=alert]").allInnerTexts()).join(" "), /Série 1 incomplète — Squat/, "la validation de la séance répond, rien n'est enregistré");
    assert.deepEqual(await appel(page, "appels"), [], "Entrée ne déplace pas le rail");
    assert.equal((await appel<{ scrollLeft: number }>(page, "rail")).scrollLeft, 0);
    await page.context().close();
  });
}

console.log("\n── Mouvement réduit ──");
{
  const page = await ouvrir(390, true);
  await test("R6-B10 — prefers-reduced-motion : le passage automatique saute sans glisser", async () => {
    await champ(page, 0, 0, 0).click();
    await taper(page, "80|5||85|5");
    await quitterLeChamp(page);
    await railSur(page, 1);
    assert.equal((await appel<string[]>(page, "appels")).at(-1), "auto");
  });
  await test("R6-B11 — brouillon rouvert déjà rempli : aucun défilement automatique", async () => {
    await appel(page, "monterBrouillonRouvert");
    assert.deepEqual(await appel(page, "appels"), []);
    assert.equal((await appel<{ scrollLeft: number }>(page, "rail")).scrollLeft, 0);
  });
  await page.context().close();
}

await navigateur.close();
serveur.close();
console.log(`\n${réussis} réussis, ${échecs} échecs`);
process.exit(échecs === 0 ? 0 : 1);
