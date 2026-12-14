/**
 * Banc NAVIGATEUR — LOT 2 : LA CASE « ACCÈS PHOTO IA » DE /admin/eleves.
 *
 * ────────────────────────────────────────────────────────────────────────────
 * CE QUE CE BANC PROUVE
 * ────────────────────────────────────────────────────────────────────────────
 * Il monte le CODE RÉEL — `useAccesPhotoIa` et `CaseAccesPhotoIa` — dans
 * Chromium et l'exerce par des CLICS : état initial (ligne absente, vraie,
 * fausse), activation, désactivation, refus de la base, erreur réseau, double
 * clic pendant l'écriture, écriture concurrente d'un autre écran, élève
 * `programme_seul`, lecture impossible.
 *
 * Une seule doublure, nommée : `@/lib/supabase/browser` est remplacé AU BUNDLE
 * par `acces-photo-ia-render/supabase-factice.ts`. Aucun réseau, aucune base.
 *
 * ⚠️ CE QU'IL NE PROUVE PAS : QUI peut écrire. C'est une propriété de la base
 * (`definir_acces_photo_ia`), éprouvée sur PostgreSQL 17.12 par
 * scripts/tests/sql/analyse-photo-autorisations.sh. Ni l'affichage
 * conditionnel par rôle de `app/admin/eleves/page.tsx` (`peutGererPhotoIa`),
 * qui n'est pas monté ici.
 *
 * Lancement : npm run test:acces-photo-ia-navigateur
 */
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { build } from "esbuild";
import { chromium, type Page } from "playwright-core";

const ICI = dirname(fileURLToPath(import.meta.url));
const RACINE = resolve(ICI, "..", "..");
const DOSSIER = join(ICI, "acces-photo-ia-render");

const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const C = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const P = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const ELEVES = [
  { id: A, nom: "Élève A", accessType: "coaching" },
  { id: B, nom: "Élève B", accessType: "coaching" },
  { id: C, nom: "Élève C", accessType: "coaching" },
  { id: P, nom: "Élève P", accessType: "programme_seul" },
];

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

function magasin(options: {
  lignes?: Record<string, boolean>;
  lectureEnEchec?: boolean;
  reponses?: string[];
  retenir?: boolean;
  ecritureConcurrente?: Record<string, boolean>;
} = {}) {
  return {
    lignes: options.lignes ?? {},
    lectureEnEchec: options.lectureEnEchec ?? false,
    lectures: 0,
    appelsRpc: [] as { id: string; autorise: boolean }[],
    reponses: options.reponses ?? [],
    retenir: options.retenir ?? false,
    ...(options.ecritureConcurrente ? { ecritureConcurrente: options.ecritureConcurrente } : {}),
  };
}

const navigateur = trouverNavigateur();
if (navigateur === null) {
  console.error("Aucun Chromium trouvé. Posez CHROME_PATH, ou installez Google Chrome / Chromium.");
  process.exit(2);
}

const TMP = mkdtempSync(join(tmpdir(), "banc-acces-photo-ia-"));
try {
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
  verifier(
    "ACN-00 la doublure est dans le bundle, le vrai client n'y est pas",
    [true, false],
    [bundle.includes("acces-photo-ia-render/supabase-factice.ts"), bundle.includes("lib/supabase/browser.ts")],
  );
  writeFileSync(join(TMP, "page.html"), '<!doctype html><meta charset="utf-8"><body><script src="banc.js"></script></body>');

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

  async function ouvrir(m: ReturnType<typeof magasin>) {
    const page = await nav.newPage();
    const erreurs: string[] = [];
    page.on("pageerror", (e) => erreurs.push(e.message));
    await page.goto(`http://127.0.0.1:${port}/page.html`);
    await page.evaluate(([mm, ee]) => window.bancAccesPhotoIa.demarrer(mm as never, ee as never), [m, ELEVES] as const);
    await page.waitForSelector('#banc[data-chargement="non"]');
    return { page, erreurs };
  }
  const caseDe = (page: Page, id: string) => page.locator(`[data-photo-ia="${id}"] input[data-action="acces-photo-ia"]`);
  const etatCase = async (page: Page, id: string) => [await caseDe(page, id).isChecked(), await caseDe(page, id).isDisabled()];
  const texte = (page: Page, id: string) => page.locator(`[data-photo-ia="${id}"] [role="status"]`).textContent();
  const lire = <T,>(page: Page, f: () => T) => page.evaluate(f);
  /** Attend la fin de l'écriture : la case redevient cliquable. */
  const finEcriture = (page: Page, id: string) =>
    page.waitForSelector(`[data-photo-ia="${id}"] input[data-action="acces-photo-ia"]:not([disabled])`);

  /* ── 1. ÉTAT INITIAL ───────────────────────────────────────────────── */
  {
    const { page, erreurs } = await ouvrir(magasin({ lignes: { [B]: true, [C]: false, [P]: true } }));
    verifier("ACN-01 sans ligne → décochée, modifiable", [false, false], await etatCase(page, A));
    verifier("ACN-02 ligne vraie → cochée", [true, false], await etatCase(page, B));
    verifier("ACN-03 ligne fausse → décochée", [false, false], await etatCase(page, C));
    verifier("ACN-04 programme_seul, même avec ligne vraie → décochée et NON activable", [false, true], await etatCase(page, P));
    verifier("ACN-05 programme_seul → explication affichée", true,
      (await page.locator(`[data-photo-ia="${P}"]`).textContent())?.includes("Réservée aux élèves en coaching"));
    verifier("ACN-06 une seule lecture groupée, aucune écriture", [1, 0],
      [await lire(page, () => window.bancAcces.lectures), await lire(page, () => window.bancAcces.appelsRpc.length)]);
    verifier("ACN-07 libellé accessible par élève", 1, await page.getByLabel("Accès Photo IA pour Élève A").count());
    verifier("ACN-08 aucune erreur de page", [], erreurs);
    await page.close();
  }

  /* ── 2. ACTIVER PUIS DÉSACTIVER ────────────────────────────────────── */
  {
    const { page, erreurs } = await ouvrir(magasin());
    await caseDe(page, A).click();
    await finEcriture(page, A);
    verifier("ACN-10 activer : RPC (A, true)", [{ id: A, autorise: true }], await lire(page, () => window.bancAcces.appelsRpc));
    verifier("ACN-11 activer : cochée, ligne écrite en base", [true, [[A, true]]],
      [await caseDe(page, A).isChecked(), await lire(page, () => Object.entries(window.bancAcces.lignes))]);
    verifier("ACN-12 activer : message de succès", "Accès Photo IA mis à jour.", await texte(page, A));
    await caseDe(page, A).click();
    await finEcriture(page, A);
    verifier("ACN-13 désactiver : décochée, ligne conservée à false", [false, [[A, false]]],
      [await caseDe(page, A).isChecked(), await lire(page, () => Object.entries(window.bancAcces.lignes))]);
    verifier("ACN-14 les autres cases n'ont pas bougé", [[false, false], [false, false]], [await etatCase(page, B), await etatCase(page, C)]);
    verifier("ACN-15 aucune erreur de page", [], erreurs);
    await page.close();
  }

  /* ── 3. REFUS ET ERREURS : RETOUR À L'ÉTAT PRÉCÉDENT ───────────────── */
  for (const [nom, reponse, message] of [
    ["refus de la base (non_autorise)", "non_autorise", "Vous ne pouvez pas modifier l'accès Photo IA de cet élève."],
    ["refus programme_seul", "programme_seul", "Photo IA est réservée aux élèves en coaching."],
    ["erreur réseau", "erreur", "L'accès Photo IA n'a pas pu être mis à jour. Réessayez."],
    ["réponse inconnue", "inattendu", "L'accès Photo IA n'a pas pu être mis à jour. Réessayez."],
  ] as const) {
    const { page, erreurs } = await ouvrir(magasin({ reponses: [reponse] }));
    await caseDe(page, A).click();
    await finEcriture(page, A);
    verifier(`ACN-20 ${nom} → la case revient décochée`, false, await caseDe(page, A).isChecked());
    verifier(`ACN-21 ${nom} → message d'erreur`, message, await texte(page, A));
    verifier(`ACN-22 ${nom} → message marqué comme erreur`, true,
      ((await page.locator(`[data-photo-ia="${A}"] [role="status"]`).getAttribute("class")) ?? "").includes("text-destructive"));
    verifier(`ACN-23 ${nom} → aucune erreur de page`, [], erreurs);
    await page.close();
  }
  {
    // Refus d'une DÉSACTIVATION : la case revient cochée.
    const { page } = await ouvrir(magasin({ lignes: { [B]: true }, reponses: ["non_autorise"] }));
    await caseDe(page, B).click();
    await finEcriture(page, B);
    verifier("ACN-24 désactivation refusée → la case revient cochée", true, await caseDe(page, B).isChecked());
    await page.close();
  }

  /* ── 4. DOUBLE CLIC ET CONCURRENCE ─────────────────────────────────── */
  {
    const { page, erreurs } = await ouvrir(magasin({ retenir: true }));
    await caseDe(page, A).click();
    // ⚠️ On attend l'ÉCRITURE (le statut), pas la désactivation : une case
    // restée active doit échouer ACN-30, pas suspendre le banc.
    await page.waitForSelector(`[data-photo-ia="${A}"] [role="status"]:has-text("Enregistrement…")`);
    verifier("ACN-30 pendant l'écriture : case désactivée, état optimiste coché", [true, true], await etatCase(page, A));
    verifier("ACN-31 pendant l'écriture : « Enregistrement… »", "Enregistrement…", await texte(page, A));
    // ⚠️ Un second clic FORCÉ, sur la case désactivée, puis un clic par script.
    await caseDe(page, A).click({ force: true });
    await page.evaluate((id) => {
      (document.querySelector(`[data-photo-ia="${id}"] input`) as HTMLInputElement).click();
    }, A);
    verifier("ACN-32 double clic : une seule RPC partie", 1, await lire(page, () => window.bancAcces.appelsRpc.length));
    // Une autre case reste utilisable pendant ce temps.
    verifier("ACN-33 les autres élèves restent modifiables", false, await caseDe(page, B).isDisabled());
    await page.evaluate(() => window.libererRpc());
    await finEcriture(page, A);
    verifier("ACN-34 après libération : cochée, une seule RPC au total", [true, 1],
      [await caseDe(page, A).isChecked(), await lire(page, () => window.bancAcces.appelsRpc.length)]);
    verifier("ACN-35 aucune erreur de page", [], erreurs);
    await page.close();
  }
  {
    // Un autre écran désactive A juste après notre écriture : la base fait foi.
    const { page } = await ouvrir(magasin({ ecritureConcurrente: { [A]: false } }));
    await caseDe(page, A).click();
    await finEcriture(page, A);
    verifier("ACN-36 écriture concurrente → la case montre la valeur RELUE (décochée)", false, await caseDe(page, A).isChecked());
    verifier("ACN-37 deux lectures : initiale puis relecture après écriture", 2, await lire(page, () => window.bancAcces.lectures));
    await page.close();
  }

  /* ── 5. LECTURE IMPOSSIBLE ─────────────────────────────────────────── */
  {
    const { page, erreurs } = await ouvrir(magasin({ lectureEnEchec: true, lignes: { [B]: true } }));
    verifier("ACN-40 lecture impossible → toutes les cases décochées et désactivées",
      [[false, true], [false, true], [false, true], [false, true]],
      [await etatCase(page, A), await etatCase(page, B), await etatCase(page, C), await etatCase(page, P)]);
    verifier("ACN-41 lecture impossible → alerte affichée", true,
      (await page.locator('[role="alert"]').count()) >= 1);
    await caseDe(page, B).click({ force: true });
    verifier("ACN-42 lecture impossible → aucun clic ne part en écriture", 0, await lire(page, () => window.bancAcces.appelsRpc.length));
    verifier("ACN-43 aucune erreur de page", [], erreurs);
    await page.close();
  }

  await nav.close();
  serveur.close();
} finally {
  rmSync(TMP, { recursive: true, force: true });
}

console.log(`\n${réussis} test(s) réussi(s), ${échecs} échec(s).`);
if (échecs > 0) process.exit(1);
