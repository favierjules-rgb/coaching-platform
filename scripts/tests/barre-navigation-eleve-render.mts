import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import esbuild from "esbuild";
import postcss from "postcss";
import tailwind from "@tailwindcss/postcss";
import type { Browser, BrowserContext, Page } from "playwright-core";

/**
 * BARRE DE NAVIGATION INFÉRIEURE DE L'ÉLÈVE — RENDU RÉEL DANS CHROMIUM.
 *
 * La vraie `StudentShell` et sa vraie barre, le vrai CSS Tailwind, quatre
 * largeurs de téléphone, la safe area du bas simulée par Chromium
 * (`Emulation.setSafeAreaInsetsOverride`), le défilement réel du document.
 * Seuls l'accès Supabase et le routeur de Next sont injectés (harnais :
 * `barre-navigation-eleve-render/`).
 *
 * Captures dans `SETH_APERCUS_DIR` (par défaut /tmp/barre-navigation-eleve).
 */

const RACINE = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const DOSSIER = join(RACINE, "scripts", "tests", "barre-navigation-eleve-render");
const SORTIE = process.env.SETH_APERCUS_DIR ?? "/tmp/barre-navigation-eleve";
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

const executable = [process.env.CHROMIUM_PATH, "/opt/pw-browsers/chromium", "/usr/bin/chromium", "/usr/bin/google-chrome"]
  .filter((c): c is string => Boolean(c))
  .find((c) => existsSync(c));
if (!executable) {
  console.error("Aucun navigateur trouvé. Pose CHROMIUM_PATH, ou installe Chromium.");
  process.exit(1);
}

/* ═══ Construction : la vraie coquille, le vrai CSS ═══ */

const substituts: esbuild.Plugin = {
  name: "substituts-barre",
  setup(build) {
    build.onResolve({ filter: /^@\/lib\/supabase\/browser$/ }, () => ({ path: join(DOSSIER, "reseau.ts") }));
    build.onResolve({ filter: /^@\/hooks\/useSupabase(MyAccess|AccessType)$/ }, () => ({ path: join(DOSSIER, "acces.ts") }));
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
    banner: { js: "globalThis.process ??= { env: {} };" },
    logLevel: "silent",
  })
).outputFiles[0].text;

const CSS_APP = (
  await postcss([tailwind({ base: RACINE })]).process(readFileSync(join(RACINE, "app/globals.css"), "utf8"), {
    from: join(RACINE, "app/globals.css"),
  })
).css;

const PAGE = `<!doctype html><html lang="fr"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><title>Barre élève</title>
<link rel="stylesheet" href="/app.css"></head>
<body class="bg-background font-body text-foreground antialiased"><div id="racine"></div>
<script type="module" src="/bundle.js"></script></body></html>`;

const serveur: Server = createServer((requete, reponse) => {
  const chemin = (requete.url ?? "/").split("?")[0];
  if (chemin === "/bundle.js") return void reponse.writeHead(200, { "content-type": "text/javascript; charset=utf-8" }).end(BUNDLE);
  if (chemin === "/app.css") return void reponse.writeHead(200, { "content-type": "text/css; charset=utf-8" }).end(CSS_APP);
  if (chemin.startsWith("/brand/") || chemin.endsWith(".svg") || chemin.endsWith(".png")) {
    const fichier = join(RACINE, "public", chemin);
    if (existsSync(fichier)) return void reponse.writeHead(200).end(readFileSync(fichier));
  }
  reponse.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(PAGE);
});
await new Promise<void>((ok) => serveur.listen(0, "127.0.0.1", ok));
const adresse = serveur.address();
const ORIGINE = `http://127.0.0.1:${typeof adresse === "object" && adresse ? adresse.port : 0}`;

const { chromium } = await import("playwright-core");
const navigateur: Browser = await chromium.launch({ executablePath: executable, args: ["--no-sandbox", "--disable-dev-shm-usage"] });

/* ═══ Outils ═══ */

type Acces = { type: "coaching" | "programme_seul"; autorise: boolean | null };
const LARGEURS = [
  [320, 568],
  [375, 667],
  [390, 844],
  [430, 932],
] as const;

/*
 * ⚠️ ABSENCE TESTÉE PAR `locator(…).count()`, JAMAIS PAR `assert.equal(page.$(…), null)` :
 * mesuré pendant les contre-épreuves, quand l'élément EXISTE, l'assertion en
 * échec tente d'afficher le handle Playwright et la suite se fige au lieu
 * d'échouer.
 */
const NAV = "[data-barre-navigation-eleve]";
const MENU = "[data-barre-navigation-menu]";

async function ouvrir(
  chemin: string,
  options: { largeur?: number; hauteur?: number; acces?: Acces; safeArea?: number; reduit?: boolean } = {},
): Promise<{ contexte: BrowserContext; page: Page }> {
  const contexte = await navigateur.newContext({
    viewport: { width: options.largeur ?? 390, height: options.hauteur ?? 844 },
    deviceScaleFactor: 2,
    hasTouch: true,
    isMobile: (options.largeur ?? 390) < 1024,
    reducedMotion: options.reduit ? "reduce" : "no-preference",
  });
  const page = await contexte.newPage();
  if (options.safeArea !== undefined) {
    const cdp = await contexte.newCDPSession(page);
    await cdp.send("Emulation.setSafeAreaInsetsOverride" as never, { insets: { bottom: options.safeArea } } as never);
  }
  await page.addInitScript(
    ([c, a]) => {
      (window as unknown as { __CHEMIN: string }).__CHEMIN = c;
      (window as unknown as { __ACCES: unknown }).__ACCES = a;
    },
    [chemin, options.acces ?? { type: "coaching", autorise: true }] as const,
  );
  await page.goto(ORIGINE + "/");
  await page.waitForSelector("#dernier");
  return { contexte, page };
}

async function naviguer(page: Page, chemin: string) {
  await page.evaluate((c) => (window as unknown as { __naviguer: (c: string) => void }).__naviguer(c), chemin);
  await page.waitForFunction(() => true);
}

type Boite = { x: number; y: number; l: number; h: number };
const boite = (page: Page, selecteur: string): Promise<Boite | null> =>
  page.evaluate((s) => {
    const el = document.querySelector(s);
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return r.width === 0 && r.height === 0 ? null : { x: r.x, y: r.y, l: r.width, h: r.height };
  }, selecteur);

/** Les commandes de la barre, dans l'ordre : nom accessible, actif, cadenas, boîte. */
const commandes = (page: Page) =>
  page.$$eval(`${NAV} a, ${NAV} button`, (els) =>
    els.map((el) => {
      const r = el.getBoundingClientRect();
      return {
        nom: el.getAttribute("aria-label") ?? "",
        courant: el.getAttribute("aria-current"),
        actifVisuel: el.className.includes("bg-primary"),
        cadenas: el.querySelector("[data-cadenas]") !== null,
        x: r.x,
        y: r.y,
        l: r.width,
        h: r.height,
      };
    }),
  );

/**
 * Dimensions de la barre depuis le 01/12/2026 (demande : +15 à 20 % de
 * hauteur, zones tactiles un peu plus grandes). Avant : 56 px et 44 px.
 */
const HAUTEUR_UTILE = 66;
const HAUTEUR_AVANT = 56;
const ZONE_TACTILE = 52;

const STANDARD = ["Dashboard", "Entraînement", "Nutrition", "Progression", "Documents", "Plus"];

/* ═══ Présence et absence ═══ */

await test("R1. présente sur Dashboard, Entraînement, Nutrition, Progression, Documents (+ Rendez-vous, Profil, sous-pages)", async () => {
  const { contexte, page } = await ouvrir("/dashboard");
  for (const chemin of [
    "/dashboard",
    "/entrainement",
    "/nutrition",
    "/progression",
    "/documents",
    "/rendez-vous",
    "/profil",
    "/entrainement/prog-1",
    "/entrainement/historique",
    "/nutrition/courses",
    "/documents/doc-3",
  ]) {
    await naviguer(page, chemin);
    assert.ok(await boite(page, NAV), `${chemin} : barre absente`);
    assert.deepEqual(
      (await commandes(page)).map((c) => c.nom),
      STANDARD,
      chemin,
    );
  }
  await contexte.close();
});

await test("R2. ABSENTE dans une séance ouverte, un plan alimentaire ouvert et ses recettes — et revient en sortant", async () => {
  const { contexte, page } = await ouvrir("/entrainement/seance/s-1");
  for (const chemin of ["/entrainement/seance/s-1", "/nutrition/plan-7", "/nutrition/plan-7/recettes"]) {
    await naviguer(page, chemin);
    assert.equal(await page.locator(NAV).count(), 0, `${chemin} : la barre ne doit pas exister`);
    const pb = await page.$eval("main", (m) => getComputedStyle(m).paddingBottom);
    assert.equal(pb, "24px", `${chemin} : marge d'origine (1,5rem)`);
    assert.equal(await page.locator("[data-espace-barre-navigation]").count(), 0, `${chemin} : aucun espace réservé`);
  }
  await naviguer(page, "/nutrition");
  assert.ok(await boite(page, NAV), "de retour sur /nutrition : la barre revient");
  await contexte.close();
});

await test("R3. au-delà de 1024 px : barre cachée (navigation latérale) ; à 1023 px : affichée", async () => {
  const large = await ouvrir("/dashboard", { largeur: 1024, hauteur: 800 });
  assert.equal(await boite(large.page, NAV), null, "1024 px : cachée");
  assert.equal(await large.page.$eval("main", (m) => getComputedStyle(m).paddingBottom), "40px", "marge lg d'origine");
  assert.equal(
    await large.page.$eval("[data-espace-barre-navigation]", (e) => getComputedStyle(e).display),
    "none",
    "aucun espace réservé au-delà de 1024 px",
  );
  await large.contexte.close();
  const etroit = await ouvrir("/dashboard", { largeur: 1023, hauteur: 800 });
  assert.ok(await boite(etroit.page, NAV), "1023 px : affichée");
  await etroit.contexte.close();
});

/* ═══ Géométrie, largeurs, contenu jamais masqué ═══ */

for (const [largeur, hauteur] of LARGEURS) {
  await test(`R4-${largeur}. ${largeur} px : six icônes ≥ 44 px, sans libellé, collée en bas ; le dernier élément reste visible`, async () => {
    const { contexte, page } = await ouvrir("/dashboard", { largeur, hauteur });
    const nav = (await boite(page, NAV))!;
    assert.equal(Math.round(nav.y + nav.h), hauteur, "collée au bas de l'écran");
    assert.equal(Math.round(nav.l), largeur, "pleine largeur");
    const c = await commandes(page);
    assert.equal(c.length, 6);
    for (const k of c) {
      assert.ok(k.l >= 44 && k.h >= 44, `${k.nom} : ${k.l}×${k.h}`);
      assert.ok(k.x >= 0 && k.x + k.l <= largeur, `${k.nom} : hors de l'écran`);
    }
    for (let i = 1; i < c.length; i++) assert.ok(c[i].x >= c[i - 1].x + c[i - 1].l, `${c[i].nom} chevauche ${c[i - 1].nom}`);
    assert.equal((await page.$eval(NAV, (n) => (n as HTMLElement).innerText)).trim(), "", "aucun libellé visible");
    // Tout en bas de la page, le dernier élément est au-dessus de la barre.
    await page.evaluate(() => window.scrollTo(0, document.scrollingElement!.scrollHeight));
    const dernier = (await boite(page, "#dernier"))!;
    const navApres = (await boite(page, NAV))!;
    assert.ok(dernier.y + dernier.h <= navApres.y - 16, `dernier élément ${dernier.y + dernier.h} / barre ${navApres.y}`);
    await page.screenshot({ path: join(SORTIE, `barre-${largeur}.png`) });
    await contexte.close();
  });
}

await test("R5. défilement : le document défile, la barre reste fixe, la zone tactile est inchangée", async () => {
  const { contexte, page } = await ouvrir("/dashboard", { largeur: 375, hauteur: 667 });
  const avant = (await boite(page, NAV))!;
  const defile = await page.evaluate(() => {
    const s = document.scrollingElement!;
    s.scrollTop = 400;
    return { haut: s.scrollTop, total: s.scrollHeight, visible: s.clientHeight };
  });
  assert.ok(defile.total > defile.visible && defile.haut === 400, `défilement réel ${JSON.stringify(defile)}`);
  assert.deepEqual(await boite(page, NAV), avant, "la barre ne bouge pas");
  assert.equal(await page.$eval("main", (m) => getComputedStyle(m).touchAction), "pan-x pan-y", "touch-action d'origine");
  // Un vrai geste tactile (toucher, glisser vers le haut, relâcher), commencé
  // juste au-dessus de la barre : la page défile.
  // ⚠️ Pas `Input.synthesizeScrollGesture` : mesuré sur une page nue, son mode
  // « touch » ne fait défiler RIEN dans ce Chromium sans affichage (0 px),
  // alors que la suite d'événements tactiles ci-dessous défile (265 px).
  const cdp = await contexte.newCDPSession(page);
  const depart = await page.evaluate(() => document.scrollingElement!.scrollTop);
  const y0 = avant.y - 20;
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: 180, y: y0 }] });
  for (let i = 1; i <= 10; i++) {
    await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: 180, y: y0 - i * 20 }] });
  }
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await page.waitForFunction((d) => document.scrollingElement!.scrollTop > d, depart, { timeout: 5000 });
  assert.deepEqual(await boite(page, NAV), avant, "la barre ne bouge pas pendant le geste");
  await contexte.close();
});

await test("R6. safe area du bas (34 px, iPhone) : barre surélevée d'autant, contenu toujours dégagé", async () => {
  const { contexte, page } = await ouvrir("/dashboard", { largeur: 390, hauteur: 844, safeArea: 34 });
  const pb = await page.$eval(NAV, (n) => getComputedStyle(n).paddingBottom);
  assert.equal(pb, "34px", "la barre réserve la safe area");
  const c = await commandes(page);
  for (const k of c) assert.ok(k.y + k.h <= 844 - 34, `${k.nom} empiète sur la zone système`);
  assert.equal(await page.$eval("main", (m) => getComputedStyle(m).paddingBottom), "34px", "marge d'origine : max(1,5rem, safe area)");
  assert.equal(
    await page.$eval("[data-espace-barre-navigation]", (e) => getComputedStyle(e).height),
    `${HAUTEUR_UTILE + 34}px`,
    "espace réservé : barre + safe area",
  );
  await page.evaluate(() => window.scrollTo(0, document.scrollingElement!.scrollHeight));
  const dernier = (await boite(page, "#dernier"))!;
  const nav = (await boite(page, NAV))!;
  assert.ok(dernier.y + dernier.h <= nav.y - 16, "dernier élément au-dessus de la barre");
  await page.screenshot({ path: join(SORTIE, "barre-safe-area-34.png") });
  await contexte.close();
});

/* ═══ État actif ═══ */

await test("R7. état actif selon la route (aria-current + repère visuel), Plus actif sur Rendez-vous et Profil", async () => {
  const { contexte, page } = await ouvrir("/dashboard");
  const attendus: [string, string][] = [
    ["/dashboard", "Dashboard"],
    ["/entrainement/historique", "Entraînement"],
    ["/nutrition/courses", "Nutrition"],
    ["/progression", "Progression"],
    ["/documents/doc-3", "Documents"],
    ["/rendez-vous", "Plus"],
    ["/profil", "Plus"],
  ];
  for (const [chemin, actif] of attendus) {
    await naviguer(page, chemin);
    const c = await commandes(page);
    assert.deepEqual(
      c.filter((k) => k.actifVisuel).map((k) => k.nom),
      [actif],
      `${chemin} : repère visuel`,
    );
    const courants = c.filter((k) => k.courant === "page").map((k) => k.nom);
    assert.deepEqual(courants, actif === "Plus" ? [] : [actif], `${chemin} : aria-current`);
  }
  await contexte.close();
});

/* ═══ Menu Plus ═══ */

await test("R8. Plus : menu au-dessus de la barre, Rendez-vous et Profil, clavier, Échap, appui extérieur, navigation", async () => {
  const { contexte, page } = await ouvrir("/dashboard", { largeur: 375, hauteur: 667 });
  const plus = page.getByRole("button", { name: "Plus" });
  assert.equal(await plus.getAttribute("aria-expanded"), "false");
  await plus.click();
  assert.equal(await plus.getAttribute("aria-expanded"), "true");
  const menu = (await boite(page, MENU))!;
  const nav = (await boite(page, NAV))!;
  assert.ok(menu.y + menu.h <= nav.y, "au-dessus de la barre");
  assert.ok(menu.x >= 0 && menu.x + menu.l <= 375, "dans l'écran");
  assert.deepEqual(await page.getByRole("menuitem").allInnerTexts(), ["Rendez-vous", "Profil"]);
  assert.equal(await page.$eval(MENU, (m) => m.getAttribute("data-tiroir-ouvert")), "true", "le geste d'actualisation s'efface");
  assert.equal(await page.evaluate(() => document.activeElement?.textContent), "Rendez-vous", "focus sur la première entrée");
  await page.keyboard.press("ArrowDown");
  assert.equal(await page.evaluate(() => document.activeElement?.textContent), "Profil");
  await page.keyboard.press("ArrowDown");
  assert.equal(await page.evaluate(() => document.activeElement?.textContent), "Rendez-vous", "boucle");
  await page.screenshot({ path: join(SORTIE, "menu-plus-375.png") });
  await page.keyboard.press("Escape");
  assert.equal(await page.locator(MENU).count(), 0, "Échap ferme");
  assert.equal(await page.evaluate(() => document.activeElement?.getAttribute("aria-label")), "Plus", "focus rendu au bouton");
  await plus.click();
  await page.mouse.click(180, 200);
  assert.equal(await page.locator(MENU).count(), 0, "appui extérieur ferme");
  await plus.click();
  await page.getByRole("menuitem", { name: "Profil" }).click();
  await page.waitForFunction(() => (window as unknown as { __PUSH: string[] }).__PUSH.includes("/profil"));
  assert.equal(await page.locator(MENU).count(), 0, "fermé après la navigation");
  assert.deepEqual(
    (await commandes(page)).filter((k) => k.actifVisuel).map((k) => k.nom),
    ["Plus"],
  );
  await contexte.close();
});

await test("R9. une icône de la barre navigue vers la route existante", async () => {
  const { contexte, page } = await ouvrir("/dashboard");
  for (const [nom, route] of [
    ["Entraînement", "/entrainement"],
    ["Nutrition", "/nutrition"],
    ["Progression", "/progression"],
    ["Documents", "/documents"],
    ["Dashboard", "/dashboard"],
  ]) {
    await page.locator(NAV).getByRole("link", { name: nom, exact: true }).click();
    await page.waitForFunction((r) => (window as unknown as { __PUSH: string[] }).__PUSH.at(-1) === r, route);
  }
  await contexte.close();
});

await test("R10. menu Plus : apparition depuis son bouton, supprimée sous reduced-motion", async () => {
  const anime = await ouvrir("/dashboard");
  await anime.page.getByRole("button", { name: "Plus" }).click();
  const style = await anime.page.$eval(MENU, (m) => ({
    nom: getComputedStyle(m).animationName,
    origine: getComputedStyle(m).transformOrigin,
    // Dimensions de mise en page, pas celles du rendu en cours d'animation (mis à l'échelle).
    l: (m as HTMLElement).offsetWidth,
    h: (m as HTMLElement).offsetHeight,
  }));
  assert.equal(style.nom, "menu-plus-eleve-in");
  assert.equal(style.origine, `${style.l}px ${style.h}px`, "origine : coin bas droit, côté bouton");
  await anime.contexte.close();
  const reduit = await ouvrir("/dashboard", { reduit: true });
  await reduit.page.getByRole("button", { name: "Plus" }).click();
  assert.equal(await reduit.page.$eval(MENU, (m) => getComputedStyle(m).animationName), "none");
  await reduit.contexte.close();
});

/* ═══ Comptes ═══ */

await test("R11. compte « programme seul » : Entraînement et Plus → Profil, rien d'autre", async () => {
  const { contexte, page } = await ouvrir("/entrainement", { acces: { type: "programme_seul", autorise: false } });
  const c = await commandes(page);
  assert.deepEqual(
    c.map((k) => k.nom),
    ["Entraînement", "Plus"],
  );
  assert.ok(!c.some((k) => k.cadenas), "jamais de cadenas pour programme_seul");
  await page.getByRole("button", { name: "Plus" }).click();
  assert.deepEqual(await page.getByRole("menuitem").allInnerTexts(), ["Profil"]);
  await page.screenshot({ path: join(SORTIE, "programme-seul-390.png") });
  await contexte.close();
});

await test("R12. abonnement expiré : cadenas sur les quatre rubriques payantes, nom accessible explicite", async () => {
  const { contexte, page } = await ouvrir("/dashboard", { acces: { type: "coaching", autorise: false } });
  const c = await commandes(page);
  assert.deepEqual(
    c.filter((k) => k.cadenas).map((k) => k.nom.split(" (")[0]),
    ["Entraînement", "Nutrition", "Progression", "Documents"],
  );
  for (const k of c.filter((x) => x.cadenas)) assert.match(k.nom, /\(accès verrouillé — abonnement requis\)$/);
  assert.equal(c[0].nom, "Dashboard", "Dashboard n'est pas payant");
  await page.screenshot({ path: join(SORTIE, "abonnement-expire-390.png") });
  await contexte.close();
  const ok = await ouvrir("/dashboard");
  assert.ok(!(await commandes(ok.page)).some((k) => k.cadenas), "abonnement actif : aucun cadenas");
  await ok.contexte.close();
});

await test("R13. le menu burger est inchangé et coexiste : il s'ouvre par-dessus la barre", async () => {
  const { contexte, page } = await ouvrir("/dashboard", { largeur: 390, hauteur: 844 });
  await page.getByRole("button", { name: "Ouvrir le menu" }).click();
  const tiroir = await page.$eval("[data-tiroir-ouvert]:not([data-barre-navigation-menu])", (t) => Number(getComputedStyle(t).zIndex));
  const barre = await page.$eval(NAV, (n) => Number(getComputedStyle(n).zIndex));
  assert.ok(tiroir > barre, `tiroir ${tiroir} au-dessus de la barre ${barre}`);
  assert.equal(await page.locator("[data-tiroir-ouvert] nav a").count(), 7, "les 7 liens du burger");
  await contexte.close();
});


/* ═══ Hauteur de la barre (01/12/2026) ═══ */

for (const [largeur, hauteur] of LARGEURS) {
  for (const type of ["coaching", "programme_seul"] as const) {
    await test(`R14-${largeur}-${type}. barre plus haute (+15 à 20 %), zones 52 px, répartition inchangée, rien de masqué`, async () => {
      const { contexte, page } = await ouvrir(type === "coaching" ? "/dashboard" : "/entrainement", {
        largeur,
        hauteur,
        acces: { type, autorise: true },
      });
      const mesures = await page.$eval(NAV, (n) => {
        const ul = n.querySelector("ul")!.getBoundingClientRect();
        return {
          nav: n.getBoundingClientRect().height,
          ul: { x: ul.x, l: ul.width, h: ul.height },
          cellules: Array.from(n.querySelectorAll("li")).map((li) => {
            const r = li.getBoundingClientRect();
            return r.x + r.width / 2;
          }),
        };
      });
      // Hauteur : 66 px utiles (+17,9 %), dans la fourchette demandée.
      assert.equal(mesures.ul.h, HAUTEUR_UTILE);
      const hausse = (mesures.ul.h - HAUTEUR_AVANT) / HAUTEUR_AVANT;
      assert.ok(hausse >= 0.15 && hausse <= 0.2, `hausse ${Math.round(hausse * 1000) / 10} %`);
      assert.equal(mesures.nav, HAUTEUR_UTILE + 1, "hauteur utile + bordure supérieure (1 px)");
      // Zones tactiles agrandies, toutes identiques, centrées dans la barre.
      const c = await commandes(page);
      assert.deepEqual(
        c.map((k) => k.nom),
        type === "coaching" ? STANDARD : ["Entraînement", "Plus"],
      );
      for (const k of c) {
        assert.equal(k.l, ZONE_TACTILE, `${k.nom} : largeur`);
        assert.equal(k.h, ZONE_TACTILE, `${k.nom} : hauteur`);
        assert.ok(k.x >= 0 && k.x + k.l <= largeur, `${k.nom} : hors de l'écran`);
      }
      // Répartition horizontale INCHANGÉE : chaque icône au centre de sa part
      // égale de la barre (flex-1), comme avant ; aucune ne chevauche sa voisine.
      const part = (mesures.ul.l - 8) / c.length; // px-1 : 4 px de chaque côté
      c.forEach((k, i) => {
        const attendu = mesures.ul.x + 4 + part * (i + 0.5);
        assert.ok(Math.abs(k.x + k.l / 2 - attendu) < 0.6, `${k.nom} : centre ${k.x + k.l / 2} au lieu de ${attendu}`);
      });
      for (let i = 1; i < c.length; i++) assert.ok(c[i].x >= c[i - 1].x + c[i - 1].l, `${c[i].nom} chevauche ${c[i - 1].nom}`);
      // Icônes de même taille qu'avant (22 px).
      assert.ok(
        (await page.$$eval(`${NAV} svg:not([data-cadenas])`, (s) => s.map((x) => x.getBoundingClientRect().width))).every((w) => w === 22),
        "icônes 22 px",
      );
      // Espace réservé suivant la nouvelle hauteur, et dernier élément dégagé.
      assert.equal(await page.$eval("[data-espace-barre-navigation]", (e) => getComputedStyle(e).height), `${HAUTEUR_UTILE}px`);
      await page.evaluate(() => window.scrollTo(0, document.scrollingElement!.scrollHeight));
      const dernier = (await boite(page, "#dernier"))!;
      const nav = (await boite(page, NAV))!;
      assert.ok(dernier.y + dernier.h <= nav.y - 16, `dernier élément ${dernier.y + dernier.h} / barre ${nav.y}`);
      // Menu Plus : toujours au-dessus de la barre, même écart qu'avant (7 px).
      await page.getByRole("button", { name: "Plus" }).click();
      const menu = await page.$eval(MENU, (m) => {
        const r = m.getBoundingClientRect();
        return { bas: r.bottom, x: r.x, l: r.width };
      });
      assert.ok(Math.abs(nav.y - menu.bas - 7) < 1, `écart menu/barre ${nav.y - menu.bas} px`);
      assert.ok(menu.x >= 0 && menu.x + menu.l <= largeur, "menu dans l'écran");
      assert.deepEqual(
        await page.getByRole("menuitem").allInnerTexts(),
        type === "coaching" ? ["Rendez-vous", "Profil"] : ["Profil"],
      );
      await page.screenshot({ path: join(SORTIE, `hauteur-${type}-${largeur}.png`) });
      await contexte.close();
    });
  }
}

await test("R15. safe area 34 px avec la nouvelle hauteur : barre 66 + 34, contenu et menu dégagés", async () => {
  const { contexte, page } = await ouvrir("/dashboard", { largeur: 390, hauteur: 844, safeArea: 34 });
  assert.equal(await page.$eval(NAV, (n) => n.getBoundingClientRect().height), HAUTEUR_UTILE + 1 + 34);
  for (const k of await commandes(page)) assert.ok(k.y + k.h <= 844 - 34, `${k.nom} empiète sur la zone système`);
  await page.getByRole("button", { name: "Plus" }).click();
  const menuBas = await page.$eval(MENU, (m) => m.getBoundingClientRect().bottom);
  const nav = (await boite(page, NAV))!;
  assert.ok(menuBas <= nav.y, "menu au-dessus de la barre");
  await contexte.close();
});

await test("R16. au-delà de 1024 px : aucune barre ni espace, navigation latérale inchangée", async () => {
  const { contexte, page } = await ouvrir("/dashboard", { largeur: 1280, hauteur: 800 });
  assert.equal(await boite(page, NAV), null);
  assert.equal(await page.$eval("[data-espace-barre-navigation]", (e) => getComputedStyle(e).display), "none");
  assert.equal(await page.$eval("main", (m) => getComputedStyle(m).paddingBottom), "40px");
  await contexte.close();
});

await navigateur.close();
serveur.close();
console.log(`\n${réussis} réussis, ${échecs} échecs`);
console.log(`Captures : ${SORTIE}`);
if (échecs > 0) process.exit(1);
