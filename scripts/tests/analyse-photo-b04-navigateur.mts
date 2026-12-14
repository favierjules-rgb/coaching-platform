/**
 * Banc NAVIGATEUR — B-04 : L'ÉTAT D'ANALYSE EXISTANTE, DANS UN VRAI CHROMIUM.
 *
 * ────────────────────────────────────────────────────────────────────────────
 * CE QUE CE BANC PROUVE
 * ────────────────────────────────────────────────────────────────────────────
 * Il monte le CODE RÉEL — `useConsumedMeals`, `ConsumedMealSection`,
 * `AnalysePhotoSheet`, `PhotoRepasSheet`, la préparation d'image P2 — dans
 * Chromium, et l'exerce par des CLICS : ouvrir la photo, choisir un fichier,
 * lancer, fermer, remonter la section, rouvrir, enregistrer, demander la
 * vérification d'une tentative incertaine. (L'abandon par l'élève n'existe
 * plus depuis le 12/12/2026 : B04N-13 à B04N-14 sont réécrits en conséquence.)
 *
 * Deux doublures seulement, et elles sont nommées :
 *   · `@/lib/supabase/browser` est remplacé AU BUNDLE par
 *     `analyse-photo-b04-render/supabase-factice.ts` — des tables en mémoire,
 *     qui comptent leurs lectures et leurs RPC ;
 *   · `/api/student/analyse-photo` est intercepté par Playwright : la réponse,
 *     son délai et l'état écrit « côté serveur » sont pilotés par le banc.
 * Aucun réseau sortant, aucune clé, aucun appel Anthropic, aucune base réelle.
 *
 * ⚠️ CE QU'IL NE PROUVE PAS : la RLS, les verrous SQL, le calcul des macros.
 * Ce sont des propriétés de la base, éprouvées sur PostgreSQL 17.12 par
 * `scripts/tests/sql/analyse-photo-banc-complet.sh` et
 * `scripts/tests/sql/analyse-photo-concurrence.sh`.
 *
 * Lancement : npm run test:analyse-photo-b04-navigateur
 * Navigateur : CHROME_PATH=… si la découverte automatique échoue.
 * Images : Python 3 + Pillow (même exigence que `photo-repas-navigateur.mts`).
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { build } from "esbuild";
import { chromium, type Page, type Route } from "playwright-core";

const ICI = dirname(fileURLToPath(import.meta.url));
const RACINE = resolve(ICI, "..", "..");
const DOSSIER = join(ICI, "analyse-photo-b04-render");
const REPAS = "11111111-1111-4111-8111-111111111111";
const ELEVE = "99999999-9999-4999-8999-999999999999";
const DATE = "2026-12-10";

function trouverNavigateur(): string | null {
  const candidats = [
    process.env.CHROME_PATH ?? "",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/Applications/Chromium.app/Contents/MacOS/Chromium",
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
  ];
  for (const depot of [process.env.PLAYWRIGHT_BROWSERS_PATH, "/opt/pw-browsers"]) {
    if (depot && existsSync(depot)) {
      for (const entree of readdirSync(depot)) {
        if (entree.startsWith("chromium")) {
          candidats.push(join(depot, entree, "chrome-linux", "chrome"));
          candidats.push(join(depot, entree, "chrome-linux64", "chrome"));
        }
      }
    }
  }
  return candidats.find((chemin) => chemin && existsSync(chemin)) ?? null;
}

let réussis = 0;
let échecs = 0;
function verifier(nom: string, attendu: unknown, obtenu: unknown): void {
  if (JSON.stringify(attendu) === JSON.stringify(obtenu)) {
    réussis += 1;
    console.log(`ok - ${nom}`);
  } else {
    échecs += 1;
    console.error(`ÉCHEC - ${nom}\n       attendu ${JSON.stringify(attendu)}  obtenu ${JSON.stringify(obtenu)}`);
  }
}

/* ── Un `result` tel que la route l'écrit : mêmes fonctions qu'elle. ── */
const { resoudreAliment, totalDuRepas } = await import("../../lib/nutrition/analyse-photo-resolution");
function resultatEnBase(): unknown {
  const aliment = resoudreAliment(
    {
      libelle: "blanc de poulet",
      ingredients: [],
      preparation: "grillé",
      quantite: 150,
      unite: "g",
      certitude: "sure",
      proteinesPour100: 31,
      glucidesPour100: 0,
      lipidesPour100: 3.6,
    },
    {
      parNom: [
        {
          id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
          name: "Blanc de poulet",
          nutritionUnit: "g",
          proteinPour100: 23,
          glucidePour100: 0,
          lipidePour100: 1.5,
          poidsPieceG: null,
        },
      ],
      parAlias: [],
      produits: [],
    },
  );
  return JSON.parse(JSON.stringify({ aliments: [aliment], total: totalDuRepas([aliment]), incertitudes: [] }));
}

function analyse(id: string, status: string, extra: Record<string, unknown> = {}) {
  return {
    id,
    consumed_meal_id: REPAS,
    status,
    error_code: null,
    result: null,
    created_at: "2026-12-10T10:00:00.000Z",
    ...extra,
  };
}

/** LOT 2 — l'identifiant `auth` de l'élève du banc (distinct de son `students.id`). */
const UTILISATEUR = "88888888-8888-4888-8888-888888888888";

function magasin(
  analyses: unknown[],
  options: {
    entrees?: unknown[];
    echec?: string[];
    /** LOT 2 — `undefined` : aucune ligne d'autorisation. Par défaut : accès accordé. */
    acces?: boolean | undefined;
    accessType?: "coaching" | "programme_seul";
  } = {},
) {
  const acces = "acces" in options ? options.acces : true;
  return {
    utilisateurId: UTILISATEUR,
    tables: {
      students: [{ id: ELEVE, user_id: UTILISATEUR, access_type: options.accessType ?? "coaching" }],
      photo_ia_autorisations: acces === undefined ? [] : [{ student_id: ELEVE, autorise: acces }],
      consumed_meals: [
        {
          id: REPAS,
          student_id: ELEVE,
          consumed_on: DATE,
          kind: "student",
          prescribed_meal_id: null,
          slot_key: null,
          label: "Collation",
          position: 0,
          target_kcal: null,
          target_protein_g: null,
          target_carb_g: null,
          target_fat_g: null,
        },
      ],
      meal_entries: options.entrees ?? [],
      planned_meals: [],
      planned_meal_items: [],
      meal_photo_analyses: analyses,
    },
    lecturesEnEchec: options.echec ?? [],
    lectures: [],
    appelsRpc: [],
  };
}

const navigateur = trouverNavigateur();
if (navigateur === null) {
  console.error("Aucun Chromium trouvé. Posez CHROME_PATH, ou installez Google Chrome / Chromium.");
  process.exit(2);
}

const TMP = mkdtempSync(join(tmpdir(), "banc-b04-"));
try {
  /* ── 1. Le bundle du code RÉEL, une seule doublure ───────────────────── */
  await build({
    entryPoints: [join(DOSSIER, "entree.tsx")],
    bundle: true,
    format: "iife",
    outfile: join(TMP, "banc.js"),
    jsx: "automatic",
    alias: { "@": RACINE },
    define: { "process.env.NODE_ENV": '"production"' },
    logLevel: "error",
    plugins: [
      {
        name: "supabase-factice",
        setup(b) {
          // ⚠️ LA SEULE SUBSTITUTION. Tout autre module est celui du dépôt.
          b.onResolve({ filter: /^@\/lib\/supabase\/browser$/ }, () => ({
            path: join(DOSSIER, "supabase-factice.ts"),
          }));
        },
      },
    ],
  });
  const bundle = readFileSync(join(TMP, "banc.js"), "utf8");
  // ⚠️ esbuild échappe les caractères non ASCII : on cherche donc les chemins
  // de modules qu'il inscrit en commentaire, pas une phrase accentuée.
  verifier(
    "B04N-00 la doublure Supabase est dans le bundle, le vrai client n'y est pas",
    [true, false],
    [bundle.includes("analyse-photo-b04-render/supabase-factice.ts"), bundle.includes("lib/supabase/browser.ts")],
  );

  writeFileSync(join(TMP, "page.html"), '<!doctype html><meta charset="utf-8"><body><script src="banc.js"></script></body>');
  execFileSync(
    "python3",
    [
      "-c",
      `from PIL import Image\nim = Image.new("RGB", (1600, 1200), (200, 120, 60))\nim.save(${JSON.stringify(join(TMP, "repas.jpg"))}, "JPEG", quality=85)`,
    ],
    { stdio: "pipe" },
  );

  const serveur = createServer((req, res) => {
    try {
      const nom = (req.url ?? "/").split("?")[0].replace(/^\//, "") || "page.html";
      res.end(readFileSync(join(TMP, nom)));
    } catch {
      res.statusCode = 404;
      res.end();
    }
  });
  await new Promise<void>((ok) => serveur.listen(0, "127.0.0.1", ok));
  const port = (serveur.address() as { port: number }).port;

  const nav = await chromium.launch({ executablePath: navigateur });

  /** Une page neuve, un magasin neuf, un compteur d'appels à la route. */
  async function ouvrir(m: ReturnType<typeof magasin>) {
    const page = await nav.newPage();
    const erreurs: string[] = [];
    page.on("pageerror", (e) => erreurs.push(e.message));
    const appelsRoute = { n: 0 };
    await page.goto(`http://127.0.0.1:${port}/page.html`);
    await page.evaluate((mm) => window.bancB04.demarrer(mm as never), m);
    await page.waitForSelector('#banc[data-chargement="non"]');
    return { page, erreurs, appelsRoute };
  }
  const visible = (page: Page, sel: string) => page.locator(sel).count().then((n) => n > 0);
  const etape = (page: Page) =>
    page.locator('[role="dialog"] [data-etape]').first().getAttribute("data-etape");
  const boutonLancer = (page: Page) => visible(page, '[data-action="lancer-analyse"]');
  async function ouvrirPhoto(page: Page) {
    await page.click('[data-action="photographier-repas"]');
    await page.waitForSelector('[role="dialog"]');
  }
  async function fermer(page: Page) {
    await page.click('[role="dialog"] button[aria-label="Fermer"]');
    await page.waitForSelector('[role="dialog"]', { state: "detached" });
  }
  async function remonter(page: Page) {
    await page.click("#remonter");
  }
  async function choisirPhoto(page: Page) {
    await page.setInputFiles('input[data-source="galerie"]', join(TMP, "repas.jpg"));
    await page.waitForSelector('[data-etape="apercu"]');
    await page.click("text=Utiliser cette photo");
    await page.waitForSelector('[aria-label="Analyser Collation"] [data-etape]');
  }
  const lire = <T,>(page: Page, f: () => T) => page.evaluate(f);

  /* ── 2. AUCUNE ANALYSE : la capture, puis le bouton ─────────────────── */
  console.log("── AUCUNE TENTATIVE");
  {
    const { page, erreurs } = await ouvrir(magasin([]));
    verifier("B04N-01 la lecture d'état a bien eu lieu", true, (await lire(page, () => window.bancSupabase.lectures)).includes("meal_photo_analyses"));
    await ouvrirPhoto(page);
    verifier("B04N-02 sans analyse, la CAPTURE s'ouvre", "choix", await etape(page));
    await choisirPhoto(page);
    verifier("B04N-03 photo prête : étape « prete »", "prete", await etape(page));
    verifier("B04N-04 « Lancer l'analyse » est offert", true, await boutonLancer(page));
    verifier("B04N-05 aucune erreur de page", [], erreurs);
    await page.close();
  }

  /* ── 3. LES QUATRE STATUTS, À L'OUVERTURE ───────────────────────────── */
  console.log("── LES STATUTS EXISTANTS");
  const casStatut: [string, unknown[], { entrees?: unknown[]; echec?: string[] }, string, boolean][] = [
    ["running", [analyse("a-run", "running")], {}, "attente", false],
    ["succeeded, à enregistrer", [analyse("a-ok", "succeeded", { result: resultatEnBase() })], {}, "resultat", false],
    [
      "succeeded, déjà au journal",
      [analyse("a-ok", "succeeded", { result: resultatEnBase() })],
      { entrees: [{ id: "e1", consumed_meal_id: REPAS, analysis_id: "a-ok", source_type: "catalog_food", food_id: null, product_id: null, label: "Blanc de poulet", quantity: 150, unit: "g", protein_g: 1, carb_g: 1, fat_g: 1, note: null, created_at: "2026-12-10T11:00:00.000Z" }] },
      "deja_enregistree",
      false,
    ],
    ["uncertain", [analyse("a-inc", "uncertain")], {}, "incertaine", false],
    ["lecture impossible", [analyse("a-run", "running")], { echec: ["meal_photo_analyses"] }, "etat_inconnu", false],
  ];
  for (const [nom, lignes, opts, attendue, lancer] of casStatut) {
    const { page, erreurs } = await ouvrir(magasin(lignes, opts));
    await ouvrirPhoto(page);
    verifier(`B04N-S ${nom} → la feuille d'analyse s'ouvre sur « ${attendue} »`, attendue, await etape(page));
    verifier(`B04N-S ${nom} → pas de capture proposée`, false, await visible(page, 'input[data-source="galerie"]'));
    verifier(`B04N-S ${nom} → « Lancer l'analyse » ABSENT`, lancer, await boutonLancer(page));
    verifier(`B04N-S ${nom} → « Réessayer » ABSENT`, false, await visible(page, '[data-action="reessayer-analyse"]'));
    // ⚠️ LE REMONTAGE : fermer, remonter la section ENTIÈRE, rouvrir.
    await fermer(page);
    await remonter(page);
    await ouvrirPhoto(page);
    verifier(`B04N-R ${nom} → après remontage, toujours « ${attendue} »`, attendue, await etape(page));
    verifier(`B04N-R ${nom} → après remontage, toujours pas de lancement`, false, await boutonLancer(page));
    verifier(`B04N-S ${nom} → aucune erreur de page`, [], erreurs);
    await page.close();
  }

  /* ── 4. ÉCHEC CERTAIN : la capture redevient possible ───────────────── */
  console.log("── ÉCHEC CERTAIN");
  {
    const { page } = await ouvrir(magasin([analyse("a-ko", "failed", { error_code: "configuration_absente" })]));
    await ouvrirPhoto(page);
    verifier("B04N-06 après un échec certain, la capture s'ouvre", "choix", await etape(page));
    await choisirPhoto(page);
    verifier("B04N-07 …et « Lancer l'analyse » est offert", true, await boutonLancer(page));
    verifier("B04N-08 …avec la mention de l'échec précédent", true, await visible(page, "text=a échoué sans être facturée"));
    await page.close();
  }

  /* ── 5. RÉSULTAT EXISTANT → ENREGISTRER → « déjà enregistrée » ───────── */
  console.log("── RÉSULTAT EXISTANT, PUIS ENREGISTREMENT");
  {
    const { page } = await ouvrir(magasin([analyse("a-ok", "succeeded", { result: resultatEnBase() })]));
    await ouvrirPhoto(page);
    verifier("B04N-09 le résultat existant est affiché", true, await visible(page, '[role="dialog"] >> text=Blanc de poulet'));
    await page.click('[data-action="valider-analyse"]');
    await page.waitForSelector('[role="dialog"]', { state: "detached" });
    const rpc = await lire(page, () => window.bancSupabase.appelsRpc.map((a) => [a.nom, a.args.p_analyse_id]));
    verifier("B04N-10 l'enregistrement vise l'analyse EXISTANTE", [["enregistrer_analyse_photo", "a-ok"]], rpc);
    await ouvrirPhoto(page);
    verifier("B04N-11 rouvert : « déjà enregistrée », relu en base", "deja_enregistree", await etape(page));
    verifier("B04N-12 …sans lancement", false, await boutonLancer(page));
    await page.close();
  }

  /* ── 6. INCERTAINE → ABANDON → capture rouverte ─────────────────────── */
  /*
   * ⚠️ SECTION RÉÉCRITE LE 12/12/2026 — RAISON ÉCRITE. Elle éprouvait l'abandon
   * d'une tentative incertaine par l'élève (B04N-13, B04N-14). Décision
   * définitive : un étudiant ne transforme jamais lui-même une tentative
   * `uncertain` en `failed`. Elle éprouve désormais l'inverse : aucun chemin
   * d'abandon, la tentative persiste à la fermeture et au remontage, et la
   * seule issue est une vérification SERVEUR, offerte uniquement quand la base
   * dit que l'appel n'a pas été marqué.
   */
  const estRouteAnalyse = (u: URL) => u.pathname === "/api/student/analyse-photo";
  const estRouteResolution = (u: URL) => u.pathname === "/api/student/analyse-photo/resolution";

  console.log("── INCERTAINE, APPEL MARQUÉ : RIEN NE LA LIBÈRE");
  {
    const { page } = await ouvrir(magasin([analyse("a-inc", "uncertain", { appel_emis: true })]));
    const appels = { analyse: 0, resolution: 0 };
    await page.route(estRouteAnalyse, async (r: Route) => { appels.analyse += 1; await r.abort(); });
    await page.route(estRouteResolution, async (r: Route) => { appels.resolution += 1; await r.abort(); });
    await ouvrirPhoto(page);
    verifier("B04N-13 incertaine marquée : aucun bouton d'abandon", false, await visible(page, '[data-action="abandonner-analyse"]'));
    verifier("B04N-13 b …ni de vérification (rien ne peut prouver le non-envoi)", false, await visible(page, '[data-action="verifier-analyse-incertaine"]'));
    verifier("B04N-13 c …l'écran le dit", true, await visible(page, '[data-etat="incertaine-definitive"]'));
    // Fermer, remonter la section, relire la base, rouvrir : trois fois.
    for (let i = 0; i < 3; i += 1) {
      await fermer(page);
      await remonter(page);
      await page.click("#relire");
      await page.waitForSelector('#banc[data-chargement="non"]');
      await ouvrirPhoto(page);
    }
    verifier("B04N-14 après 3 fermetures, remontages et relectures : toujours incertaine", "incertaine", await etape(page));
    verifier("B04N-14 b …jamais de lancement, jamais de capture", [false, false],
      [await boutonLancer(page), await visible(page, 'input[data-source="galerie"]')]);
    verifier("B04N-14 c aucun appel à l'analyse, aucune demande de résolution, aucune RPC", [0, 0, []],
      [appels.analyse, appels.resolution, await lire(page, () => window.bancSupabase.appelsRpc.map((a) => a.nom))]);
    verifier("B04N-14 d la tentative est intacte en base", "uncertain",
      await lire(page, () => window.bancSupabase.tables.meal_photo_analyses[0].status));
    await page.close();
  }

  console.log("── INCERTAINE, APPEL JAMAIS MARQUÉ : VÉRIFICATION SERVEUR");
  {
    const { page } = await ouvrir(magasin([analyse("a-nm", "uncertain", { appel_emis: false })]));
    const appels = { analyse: 0, resolution: 0, corps: "" };
    await page.route(estRouteAnalyse, async (r: Route) => { appels.analyse += 1; await r.abort(); });
    await page.route(estRouteResolution, async (r: Route) => {
      appels.resolution += 1;
      appels.corps = r.request().postData() ?? "";
      // Ce que fait la base sur preuve : `uncertain` → `failed`, appel_emis intact.
      await page.evaluate(() => {
        const a = window.bancSupabase.tables.meal_photo_analyses[0];
        a.status = "failed";
        a.error_code = "incertaine_resolue_non_emis";
      });
      await r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ verdict: "resolue_non_emis" }) });
    });
    await ouvrirPhoto(page);
    verifier("B04N-15a incertaine non marquée : la vérification est offerte, pas l'abandon", [true, false],
      [await visible(page, '[data-action="verifier-analyse-incertaine"]'), await visible(page, '[data-action="abandonner-analyse"]')]);
    await page.click('[data-action="verifier-analyse-incertaine"]');
    await page.waitForSelector('input[data-source="galerie"]', { state: "attached" });
    verifier("B04N-15b la demande ne porte QUE l'identifiant de la tentative", { analyseId: "a-nm" }, JSON.parse(appels.corps || "{}"));
    verifier("B04N-15c une seule vérification, AUCUN appel à l'analyse", [1, 0], [appels.resolution, appels.analyse]);
    verifier("B04N-15d résolue sur preuve : la capture redevient possible", "choix", await etape(page));
    verifier("B04N-15e appel_emis inchangé (toujours faux)", false,
      await lire(page, () => window.bancSupabase.tables.meal_photo_analyses[0].appel_emis));
    await page.close();
  }

  console.log("── LE SERVEUR REFUSE : LE REPAS RESTE BLOQUÉ");
  {
    // Cas limite : l'écran croyait l'appel non marqué, la base dit le contraire.
    const { page } = await ouvrir(magasin([analyse("a-ref", "uncertain", { appel_emis: false })]));
    await page.route(estRouteResolution, async (r: Route) => {
      await page.evaluate(() => { window.bancSupabase.tables.meal_photo_analyses[0].appel_emis = true; });
      await r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ verdict: "refusee_appel_emis" }) });
    });
    await ouvrirPhoto(page);
    await page.click('[data-action="verifier-analyse-incertaine"]');
    await page.waitForSelector('[data-etat="incertaine-definitive"]');
    verifier("B04N-15f refus serveur : toujours incertaine, désormais définitive, sans lancement", ["incertaine", false, false],
      [await etape(page), await boutonLancer(page), await visible(page, '[data-action="verifier-analyse-incertaine"]')]);
    await page.close();
  }

  /* ── 7. LE VERROU DE LANCEMENT, PENDANT L'APPEL ─────────────────────── */
  console.log("── PENDANT L'APPEL : FERMER, REMONTER, ROUVRIR");
  {
    const { page, appelsRoute } = await ouvrir(magasin([]));
    let liberer: () => void = () => {};
    const libere = new Promise<void>((ok) => (liberer = ok));
    await page.route("**/api/student/analyse-photo", async (route: Route) => {
      appelsRoute.n += 1;
      // ⚠️ PIRE CAS : la base n'a encore RIEN écrit pendant l'appel. Seul le
      // verrou local peut alors empêcher le bouton de réapparaître.
      await libere;
      await page.evaluate(
        (r) => {
          window.bancSupabase.tables.meal_photo_analyses.push({
            id: "a-new", consumed_meal_id: "11111111-1111-4111-8111-111111111111", status: "succeeded",
            error_code: null, result: r, created_at: "2026-12-10T12:00:00.000Z",
          });
        },
        resultatEnBase(),
      );
      const corps = { etat: "analysee", analyseId: "a-new", ...(resultatEnBase() as object) };
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(corps) });
    });
    await ouvrirPhoto(page);
    await choisirPhoto(page);
    await page.click('[data-action="lancer-analyse"]');
    await page.waitForSelector('[data-etape="en_cours"]');
    // ⚠️ PAS DE DÉLAI FIXE : on attend la CONDITION — la requête a atteint la
    // route — en interrogeant le compteur, avec une borne de 10 s.
    for (let essai = 0; appelsRoute.n === 0 && essai < 200; essai += 1) {
      await page.waitForTimeout(50);
    }
    verifier("B04N-15 l'appel est parti une fois", 1, appelsRoute.n);
    await fermer(page);
    await remonter(page);
    await page.click("#relire"); // la base dit encore « aucune »
    await ouvrirPhoto(page);
    verifier("B04N-16 pendant l'appel, rouvrir montre l'ATTENTE", "attente", await etape(page));
    verifier("B04N-17 …et JAMAIS « Lancer l'analyse »", false, await boutonLancer(page));
    verifier("B04N-18 …ni la capture", false, await visible(page, 'input[data-source="galerie"]'));
    liberer();
    await page.waitForFunction(() => window.bancSupabase.tables.meal_photo_analyses.length === 1);
    await page.click('[data-action="actualiser-analyse"]');
    await page.waitForSelector('[data-etape="resultat"]');
    verifier("B04N-19 après la réponse : le résultat, relu en base", "resultat", await etape(page));
    verifier("B04N-20 un seul appel au total", 1, appelsRoute.n);
    await page.close();
  }

  /* ── 8. ÉCHEC CERTAIN RENDU PAR LA ROUTE : « Réessayer » après relecture ─ */
  console.log("── RÉPONSES DE LA ROUTE");
  {
    const { page } = await ouvrir(magasin([]));
    await page.route("**/api/student/analyse-photo", async (route: Route) => {
      await page.evaluate(() => {
        window.bancSupabase.tables.meal_photo_analyses.push({
          id: "a-ko", consumed_meal_id: "11111111-1111-4111-8111-111111111111", status: "failed",
          error_code: "configuration_absente", result: null, created_at: "2026-12-10T12:00:00.000Z",
        });
      });
      await route.fulfill({
        status: 503,
        contentType: "application/json",
        body: JSON.stringify({ code: "configuration_absente", etat: "echouee", analyseId: "a-ko", error: "x" }),
      });
    });
    await ouvrirPhoto(page);
    await choisirPhoto(page);
    await page.click('[data-action="lancer-analyse"]');
    await page.waitForSelector('[data-action="reessayer-analyse"]');
    verifier("B04N-21 échec certain : « Réessayer » offert après relecture", true, await visible(page, '[data-action="reessayer-analyse"]'));
    await page.close();
  }
  {
    // Réponse ILLISIBLE alors que la base dit `uncertain` : l'écran se range à la base.
    const { page } = await ouvrir(magasin([]));
    await page.route("**/api/student/analyse-photo", async (route: Route) => {
      await page.evaluate(() => {
        window.bancSupabase.tables.meal_photo_analyses.push({
          id: "a-inc", consumed_meal_id: "11111111-1111-4111-8111-111111111111", status: "uncertain",
          error_code: "fournisseur_etat_inconnu", result: null, created_at: "2026-12-10T12:00:00.000Z",
        });
      });
      await route.fulfill({ status: 500, contentType: "text/html", body: "<html>passerelle</html>" });
    });
    await ouvrirPhoto(page);
    await choisirPhoto(page);
    await page.click('[data-action="lancer-analyse"]');
    await page.waitForSelector('[data-etape="incertaine"]');
    verifier("B04N-22 issue illisible : l'écran suit la base (incertaine)", "incertaine", await etape(page));
    verifier("B04N-23 …sans « Réessayer »", false, await visible(page, '[data-action="reessayer-analyse"]'));
    await page.close();
  }
  {
    const { page } = await ouvrir(magasin([]));
    await page.route("**/api/student/analyse-photo", async (route: Route) => {
      await page.evaluate(() => {
        window.bancSupabase.tables.meal_photo_analyses.push({
          id: "a-run", consumed_meal_id: "11111111-1111-4111-8111-111111111111", status: "running",
          error_code: null, result: null, created_at: "2026-12-10T12:00:00.000Z",
        });
      });
      await route.fulfill({ status: 202, contentType: "application/json", body: JSON.stringify({ etat: "deja_lancee", analyseId: "a-run" }) });
    });
    await ouvrirPhoto(page);
    await choisirPhoto(page);
    await page.click('[data-action="lancer-analyse"]');
    await page.waitForSelector('[data-etape="attente"]');
    verifier("B04N-24 202 « déjà lancée » : attente, pas de relance", false, await boutonLancer(page));
    await page.close();
  }

  /* ── 8. RÉSERVE R-5 (12/12/2026) : « ACTUALISER » DEMANDE LA REPRISE ───
   * ⚠️ AJOUTÉ POUR LA RÉSERVE R-5 DE L'AUDIT INDÉPENDANT FINAL. La route
   * `reprise` est interceptée : le banc joue ce que fait la base après cinq
   * minutes (non marquée → `failed`, marquée → `uncertain`). Ce qui est
   * mesuré ici, c'est l'ÉCRAN : la reprise est demandée AVANT la relecture,
   * une fois, sans corps ; son échec n'empêche pas la relecture ; aucun appel
   * à l'analyse n'est émis. Les règles SQL de la reprise sont éprouvées sur
   * PostgreSQL par `analyse-photo-banc-final.sh`. */
  const estRouteReprise = (u: URL) => u.pathname === "/api/student/analyse-photo/reprise";
  const cliquerActualiser = async (page: Page) => {
    await page.click('[data-action="actualiser-analyse"]');
    await page.waitForFunction(() => {
      const b = document.querySelector('[data-action="actualiser-analyse"]');
      return b === null || !(b as HTMLButtonElement).disabled;
    });
  };

  console.log("── RUNNING ORPHELINE NON MARQUÉE : « ACTUALISER » DEMANDE LA REPRISE (R-5)");
  {
    const { page, erreurs } = await ouvrir(magasin([analyse("a-orph", "running", { appel_emis: false })]));
    const appels = { analyse: 0, reprise: 0, methode: "", corps: null as string | null, lecturesALaReprise: -1 };
    await page.route(estRouteAnalyse, async (r: Route) => { appels.analyse += 1; await r.abort(); });
    await page.route(estRouteReprise, async (r: Route) => {
      appels.reprise += 1;
      appels.methode = r.request().method();
      appels.corps = r.request().postData();
      appels.lecturesALaReprise = await page.evaluate(() => window.bancSupabase.lectures.length);
      await page.evaluate(() => {
        const a = window.bancSupabase.tables.meal_photo_analyses[0];
        a.status = "failed";
        a.error_code = "appel_non_emis";
      });
      await r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ reprises: 1 }) });
    });
    await ouvrirPhoto(page);
    verifier("B04N-25a running : l'écran attend", "attente", await etape(page));
    const lecturesAvantClic = await lire(page, () => window.bancSupabase.lectures.length);
    await cliquerActualiser(page);
    verifier("B04N-25b une seule demande de reprise, en POST, sans corps", [1, "POST", null],
      [appels.reprise, appels.methode, appels.corps]);
    verifier("B04N-25c la reprise précède la relecture (aucune lecture entre le clic et la reprise)",
      lecturesAvantClic, appels.lecturesALaReprise);
    verifier("B04N-25d la relecture a bien eu lieu après la reprise", true,
      (await lire(page, () => window.bancSupabase.lectures.length)) > lecturesAvantClic);
    // Même issue que B04N-15d : un repas libéré par la base rouvre la capture.
    verifier("B04N-25e repas libéré par la base : la capture redevient possible", ["choix", true],
      [await etape(page), await visible(page, 'input[data-source="galerie"]')]);
    verifier("B04N-25f aucun appel à l'analyse", 0, appels.analyse);
    verifier("B04N-25g aucune erreur de page", [], erreurs);
    await page.close();
  }

  console.log("── RUNNING ORPHELINE MARQUÉE : LA REPRISE LA BLOQUE DÉFINITIVEMENT (R-5)");
  {
    const { page, erreurs } = await ouvrir(magasin([analyse("a-orph-m", "running", { appel_emis: true })]));
    const appels = { analyse: 0, reprise: 0 };
    await page.route(estRouteAnalyse, async (r: Route) => { appels.analyse += 1; await r.abort(); });
    await page.route(estRouteReprise, async (r: Route) => {
      appels.reprise += 1;
      await page.evaluate(() => {
        const a = window.bancSupabase.tables.meal_photo_analyses[0];
        a.status = "uncertain";
        a.error_code = "fournisseur_etat_inconnu";
      });
      await r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ reprises: 1 }) });
    });
    await ouvrirPhoto(page);
    await cliquerActualiser(page);
    verifier("B04N-26a marquée : incertaine définitive, ni lancement, ni vérification", ["incertaine", true, false, false],
      [await etape(page), await visible(page, '[data-etat="incertaine-definitive"]'), await boutonLancer(page),
        await visible(page, '[data-action="verifier-analyse-incertaine"]')]);
    verifier("B04N-26b une reprise, aucun appel à l'analyse", [1, 0], [appels.reprise, appels.analyse]);
    verifier("B04N-26c appel_emis intact", true,
      await lire(page, () => window.bancSupabase.tables.meal_photo_analyses[0].appel_emis));
    verifier("B04N-26d aucune erreur de page", [], erreurs);
    await page.close();
  }

  console.log("── REPRISE IMPOSSIBLE (RÉSEAU PUIS 503) : LA RELECTURE A LIEU QUAND MÊME (R-4, R-5)");
  for (const [nom, repondre] of [
    ["coupure réseau", (r: Route) => r.abort()],
    ["503 indisponible", (r: Route) => r.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: "Service indisponible." }) })],
  ] as const) {
    const { page, erreurs } = await ouvrir(magasin([analyse("a-orph-x", "running", { appel_emis: false })]));
    const appels = { analyse: 0, reprise: 0 };
    await page.route(estRouteAnalyse, async (r: Route) => { appels.analyse += 1; await r.abort(); });
    await page.route(estRouteReprise, async (r: Route) => { appels.reprise += 1; await repondre(r); });
    await ouvrirPhoto(page);
    const lecturesAvantClic = await lire(page, () => window.bancSupabase.lectures.length);
    await cliquerActualiser(page);
    verifier(`B04N-27 ${nom} : la relecture a lieu`, true,
      (await lire(page, () => window.bancSupabase.lectures.length)) > lecturesAvantClic);
    verifier(`B04N-27 ${nom} : toujours en attente, sans lancement ni réessai`, ["attente", false, false],
      [await etape(page), await boutonLancer(page), await visible(page, '[data-action="reessayer-analyse"]')]);
    verifier(`B04N-27 ${nom} : une reprise demandée, aucun appel à l'analyse`, [1, 0], [appels.reprise, appels.analyse]);
    verifier(`B04N-27 ${nom} : la tentative est intacte`, "running",
      await lire(page, () => window.bancSupabase.tables.meal_photo_analyses[0].status));
    verifier(`B04N-27 ${nom} : aucune erreur de page`, [], erreurs);
    await page.close();
  }

  /* ── LOT 2 : L'ACCÈS PHOTO IA COMMANDE LE BOUTON ─────────────────────── */
  console.log("── ACCÈS PHOTO IA (LOT 2)");
  const casAcces: [string, Parameters<typeof magasin>[1], boolean][] = [
    ["accès accordé", { acces: true }, true],
    ["accès désactivé par le coach", { acces: false }, false],
    ["aucune ligne d'autorisation (défaut)", { acces: undefined }, false],
    ["élève programme_seul, ligne vraie", { acces: true, accessType: "programme_seul" }, false],
    ["lecture de l'autorisation impossible", { echec: ["photo_ia_autorisations"] }, false],
    ["lecture de l'élève impossible", { echec: ["students"] }, false],
  ];
  for (const [nom, opts, attendu] of casAcces) {
    const { page, erreurs } = await ouvrir(magasin([], opts));
    verifier(`B04N-A ${nom} → bouton « Photographier mon repas » ${attendu ? "présent" : "ABSENT"}`,
      attendu, await visible(page, '[data-action="photographier-repas"]'));
    verifier(`B04N-A ${nom} → « Ajouter un aliment » toujours présent`, true, await visible(page, "text=Ajouter un aliment"));
    verifier(`B04N-A ${nom} → aucune RPC appelée`, 0, (await lire(page, () => window.bancSupabase.appelsRpc.length)));
    verifier(`B04N-A ${nom} → aucune erreur de page`, [], erreurs);
    await page.close();
  }

  await nav.close();
  serveur.close();
} finally {
  rmSync(TMP, { recursive: true, force: true });
}

console.log(`\n${réussis} test(s) réussi(s), ${échecs} échec(s).`);
if (échecs > 0) process.exit(1);
