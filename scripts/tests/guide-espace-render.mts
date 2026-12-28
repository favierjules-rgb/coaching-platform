import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import esbuild from "esbuild";
import type { Browser, BrowserContext, Page } from "playwright-core";

/**
 * L'INVITATION DE VISITE (« PLUS TARD ») — LE VRAI COMPOSANT, DANS CHROMIUM.
 *
 *   npm run test:guide-espace-render
 *
 * Réels : `GuideEspace`, `useInvitationsGuide`, `GuideDecouverte`, React, le
 * `localStorage` et les images d'animation du navigateur.
 * Injectés : le routeur de Next et le client Supabase
 * (`guide-espace-render/reseau.ts`). Le « serveur Auth » est une table tenue
 * ici, en mémoire : AUCUNE requête ne sort, ni vers Supabase ni ailleurs.
 *
 * ⚠️ UN « APPAREIL » = UN CONTEXTE CHROMIUM. Chaque contexte a son propre
 * `localStorage` : c'est exactement ce qui sépare deux appareils, deux
 * navigateurs ou deux origines (`sethcoaching.fr` et `www.sethcoaching.fr`).
 *
 * ⚠️ « ABSENT » SE CONSTATE APRÈS LA DÉCISION, PAS APRÈS UNE ATTENTE. On attend
 * la fin de la lecture du compte (`getUser:fin` ou `getUser:echec`), puis
 * quelques images d'animation — celles dans lesquelles `GuideEspace` décide.
 * Aucune temporisation en millisecondes.
 */

const RACINE = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const DOSSIER = join(RACINE, "scripts", "tests", "guide-espace-render");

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

/* ═══ Construction ═══ */

const substituts: esbuild.Plugin = {
  name: "substituts-guide-espace",
  setup(build) {
    build.onResolve({ filter: /^@\/lib\/supabase\/browser$/ }, () => ({ path: join(DOSSIER, "reseau.ts") }));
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

const PAGE = `<!doctype html><html lang="fr"><head><meta charset="utf-8"><title>Invitation de visite</title></head>
<body><div id="racine"></div><script type="module" src="/bundle.js"></script></body></html>`;

const serveurHttp: Server = createServer((requete, reponse) => {
  const chemin = (requete.url ?? "/").split("?")[0];
  if (chemin === "/bundle.js") return void reponse.writeHead(200, { "content-type": "text/javascript; charset=utf-8" }).end(BUNDLE);
  // Page neutre, sans l'application : sert à préparer l'appareil (session, réglages).
  if (chemin === "/vide") return void reponse.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end("<!doctype html><title>vide</title>");
  reponse.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(PAGE);
});
await new Promise<void>((ok) => serveurHttp.listen(0, "127.0.0.1", ok));
const adresse = serveurHttp.address();
const ORIGINE = `http://127.0.0.1:${typeof adresse === "object" && adresse ? adresse.port : 0}`;

const { chromium } = await import("playwright-core");
const navigateur: Browser = await chromium.launch({ executablePath: executable, args: ["--no-sandbox", "--disable-dev-shm-usage"] });

/* ═══ Le « serveur Auth » : une table de métadonnées par compte ═══ */

type Meta = Record<string, unknown>;
const comptes = new Map<string, Meta>();
/** Chaque écriture reçue : quel compte (celui de la session), quelles clés. */
const ecritures: { compte: string; cles: string[] }[] = [];

function invitationsDe(compte: string): Record<string, string> {
  return (comptes.get(compte)?.guide_invitations as Record<string, string> | undefined) ?? {};
}

/* ═══ Outils ═══ */

type Reglages = { horsLigne?: boolean; ecrituresRefusees?: boolean; retenirGetUser?: boolean };
const INVITATION = '[aria-labelledby="invitation-guide-titre"]';
const VISITE = '[aria-labelledby="guide-titre"]';

/** Un appareil : un contexte Chromium, donc un `localStorage` à lui. */
async function appareil(): Promise<BrowserContext> {
  const contexte = await navigateur.newContext({ viewport: { width: 390, height: 844 } });
  await contexte.exposeFunction("__serveurLire", (id: string) => comptes.get(id) ?? null);
  await contexte.exposeFunction("__serveurEcrire", (id: string, donnees: Meta) => {
    // Fusion des clés de premier niveau, comme `UpdateUserMetaData` (supabase/auth).
    const suivant: Meta = { ...(comptes.get(id) ?? {}) };
    for (const [cle, valeur] of Object.entries(donnees)) {
      if (valeur === null) delete suivant[cle];
      else suivant[cle] = valeur;
    }
    comptes.set(id, suivant);
    ecritures.push({ compte: id, cles: Object.keys(donnees) });
    return suivant;
  });
  await contexte.addInitScript(() => {
    const w = window as unknown as { __CHEMIN: string; __APPELS: string[]; __AUTH: Reglages };
    w.__CHEMIN = decodeURIComponent(location.hash.slice(1)) || "/dashboard";
    w.__APPELS = [];
    w.__AUTH = JSON.parse(sessionStorage.getItem("__reglages") ?? "{}");
    w.__AUTH.horsLigne ??= false;
    w.__AUTH.ecrituresRefusees ??= false;
    w.__AUTH.retenirGetUser ??= false;
  });
  return contexte;
}

/** Ouvre une page à `chemin`, avec ces réglages réseau, et attend la décision. */
async function ouvrir(contexte: BrowserContext, chemin: string, reglages: Reglages = {}): Promise<Page> {
  const page = await contexte.newPage();
  await page.goto(`${ORIGINE}/vide`);
  await page.evaluate((r) => sessionStorage.setItem("__reglages", JSON.stringify(r)), reglages);
  await page.goto(`${ORIGINE}/#${encodeURIComponent(chemin)}`);
  if (!reglages.retenirGetUser) await decision(page);
  return page;
}

/** Recharge la page (actualisation réelle du navigateur). */
async function actualiser(page: Page): Promise<void> {
  await page.reload();
  await decision(page);
}

/**
 * La décision de `GuideEspace` est prise : compte lu (avec ou sans serveur),
 * puis quelques images d'animation, puis les écritures en cours terminées.
 */
async function decision(page: Page): Promise<void> {
  await page.waitForFunction(() => {
    const appels = (window as unknown as { __APPELS: string[] }).__APPELS;
    return appels.includes("getUser:fin") || appels.includes("getUser:echec") || appels.includes("getUser:sans-session");
  });
  await page.evaluate(async () => {
    for (let i = 0; i < 6; i++) await new Promise((ok) => requestAnimationFrame(() => ok(null)));
  });
}

/** Connexion : la session enregistrée reçoit le compte tel que le serveur le connaît. */
async function connecter(contexte: BrowserContext, compte: string): Promise<void> {
  const page = await contexte.newPage();
  await page.goto(`${ORIGINE}/vide`);
  await page.evaluate(
    ([id, meta]) => localStorage.setItem("sb-faux-session", JSON.stringify({ user: { id, user_metadata: meta } })),
    [compte, comptes.get(compte) ?? {}] as const,
  );
  await page.close();
}

async function deconnecter(contexte: BrowserContext): Promise<void> {
  const page = await contexte.newPage();
  await page.goto(`${ORIGINE}/vide`);
  await page.evaluate(() => localStorage.removeItem("sb-faux-session"));
  await page.close();
}

/** Navigation côté client (comme un `<Link>`), sans recharger la page. */
async function naviguer(page: Page, chemin: string): Promise<void> {
  await page.evaluate((c) => (window as unknown as { __naviguer: (c: string) => void }).__naviguer(c), chemin);
  await page.waitForFunction((c) => document.querySelector("h1")?.textContent === `Page ${c}`, chemin);
  await page.evaluate(async () => {
    for (let i = 0; i < 6; i++) await new Promise((ok) => requestAnimationFrame(() => ok(null)));
  });
}

const nombre = (page: Page, selecteur: string) => page.locator(selecteur).count();
const appels = (page: Page) => page.evaluate(() => (window as unknown as { __APPELS: string[] }).__APPELS.slice());
async function ecrituresTerminees(page: Page): Promise<void> {
  // Signal réel : chaque `updateUser` lancé a reçu sa réponse du « serveur ».
  await page.waitForFunction(() => {
    const a = (window as unknown as { __APPELS: string[] }).__APPELS;
    return a.filter((x) => x.startsWith("updateUser:[")).length === a.filter((x) => x === "updateUser:fin").length;
  });
}

/* ═══ Scénarios ═══ */

const appareilA = await appareil();

await test("1. premier utilisateur : l'invitation apparaît", async () => {
  // Comme en Production (relevé du 28/12) : une clé déjà présente dans les métadonnées.
  comptes.set("alice", { email_verified: true });
  await connecter(appareilA, "alice");
  const page = await ouvrir(appareilA, "/dashboard");
  await page.locator(INVITATION).waitFor();
  assert.equal(await nombre(page, INVITATION), 1);
  await ecrituresTerminees(page);
  assert.ok(invitationsDe("alice").dashboard, "proposée = enregistrée au compte dès l'affichage");
  assert.equal(comptes.get("alice")?.email_verified, true, "les autres clés des métadonnées sont conservées");
  await page.close();
});

await test("2. « Plus tard » : l'invitation disparaît", async () => {
  // L'invitation du tableau de bord est déjà au compte : on prend un espace neuf.
  const page = await ouvrir(appareilA, "/progression");
  await page.locator(INVITATION).waitFor();
  await page.getByRole("button", { name: "Plus tard" }).click();
  assert.equal(await nombre(page, INVITATION), 0);
  await ecrituresTerminees(page);
  assert.ok(invitationsDe("alice").progression, "le report est au compte");
  await page.close();
});

await test("3. actualisation : l'invitation ne revient pas", async () => {
  const page = await ouvrir(appareilA, "/progression");
  assert.equal(await nombre(page, INVITATION), 0);
  await actualiser(page);
  assert.equal(await nombre(page, INVITATION), 0);
  assert.ok(!(await appels(page)).some((a) => a.startsWith("updateUser:[")), "et rien n'est réécrit");
  await page.close();
});

await test("4a. déconnexion / reconnexion sur le même appareil : elle ne revient pas", async () => {
  await deconnecter(appareilA);
  await connecter(appareilA, "alice");
  const page = await ouvrir(appareilA, "/progression");
  assert.equal(await nombre(page, INVITATION), 0);
  await page.close();
});

await test("4b. reconnexion sur un AUTRE appareil (autre navigateur, autre origine) : elle ne revient pas", async () => {
  const appareilB = await appareil();
  await connecter(appareilB, "alice");
  const page = await ouvrir(appareilB, "/progression");
  assert.equal(await nombre(page, INVITATION), 0, "progression reportée sur A");
  await naviguer(page, "/dashboard");
  assert.equal(await nombre(page, INVITATION), 0, "dashboard proposé sur A");
  await appareilB.close();
});

await test("5. deuxième utilisateur sur le même appareil : son état est indépendant", async () => {
  const avantAlice = JSON.stringify(invitationsDe("alice"));
  await deconnecter(appareilA);
  await connecter(appareilA, "bob");
  const page = await ouvrir(appareilA, "/progression");
  await page.locator(INVITATION).waitFor();
  assert.equal(await nombre(page, INVITATION), 1, "bob voit l'invitation qu'alice avait reportée");
  await page.getByRole("button", { name: "Plus tard" }).click();
  await ecrituresTerminees(page);
  assert.ok(invitationsDe("bob").progression, "le report de bob est au compte de bob");
  assert.equal(JSON.stringify(invitationsDe("alice")), avantAlice, "et le compte d'alice n'a pas bougé");
  assert.ok(ecritures.every((e) => e.cles.length === 1 && e.cles[0] === "guide_invitations"),
    "aucune autre clé des métadonnées n'est jamais écrite");
  await page.close();
});

await test("6. les autres visites : proposées normalement, « Faire la visite guidée » lance la visite", async () => {
  // bob a reporté « progression » seulement : « documents » doit être proposée.
  const page = await ouvrir(appareilA, "/documents");
  await page.locator(INVITATION).waitFor();
  await page.getByRole("button", { name: "Faire la visite guidée" }).click();
  assert.equal(await nombre(page, INVITATION), 0);
  await page.locator(VISITE).waitFor();
  assert.equal(await nombre(page, VISITE), 1, "la visite de l'espace s'ouvre, inchangée");
  await page.getByRole("button", { name: "Quitter la visite guidée" }).first().click();
  assert.equal(await nombre(page, VISITE), 0);
  // Retour sur la page reportée : rien.
  await naviguer(page, "/progression");
  assert.equal(await nombre(page, INVITATION), 0);
  await page.close();
});

await test("7. chargement : rien n'est proposé tant que le compte n'est pas lu", async () => {
  const appareilC = await appareil();
  // carol n'a rien reporté : l'invitation doit attendre la lecture, puis venir.
  await connecter(appareilC, "carol");
  const page = await ouvrir(appareilC, "/dashboard", { retenirGetUser: true });
  await page.waitForFunction(() => (window as unknown as { __APPELS: string[] }).__APPELS.includes("getUser"));
  await page.evaluate(async () => {
    for (let i = 0; i < 10; i++) await new Promise((ok) => requestAnimationFrame(() => ok(null)));
  });
  assert.equal(await nombre(page, '[data-guide]') > 0, true, "les ancres de la page sont là");
  assert.equal(await nombre(page, INVITATION), 0, "mais l'invitation attend le compte");
  await page.evaluate(() => {
    const w = window as unknown as { __AUTH: Reglages; __libererGetUser: () => void };
    w.__AUTH.retenirGetUser = false;
    w.__libererGetUser();
  });
  await page.locator(INVITATION).waitFor();
  await ecrituresTerminees(page);
  await page.close();

  // dave a déjà reporté : pendant ET après le chargement, rien.
  comptes.set("dave", { guide_invitations: { dashboard: "2026-12-01T00:00:00.000Z" } });
  await deconnecter(appareilC);
  await connecter(appareilC, "dave");
  const page2 = await ouvrir(appareilC, "/dashboard", { retenirGetUser: true });
  await page2.waitForFunction(() => (window as unknown as { __APPELS: string[] }).__APPELS.includes("getUser"));
  await page2.evaluate(async () => {
    for (let i = 0; i < 10; i++) await new Promise((ok) => requestAnimationFrame(() => ok(null)));
  });
  assert.equal(await nombre(page2, INVITATION), 0, "pendant le chargement");
  await page2.evaluate(() => {
    const w = window as unknown as { __AUTH: Reglages; __libererGetUser: () => void };
    w.__AUTH.retenirGetUser = false;
    w.__libererGetUser();
  });
  await decision(page2);
  assert.equal(await nombre(page2, INVITATION), 0, "après le chargement");
  await appareilC.close();
});

await test("8. hors ligne : le compte enregistré sur l'appareil suffit à ne pas reproposer", async () => {
  const appareilD = await appareil();
  comptes.set("erin", { guide_invitations: { dashboard: "2026-12-01T00:00:00.000Z" } });
  await connecter(appareilD, "erin");
  const page = await ouvrir(appareilD, "/dashboard", { horsLigne: true });
  assert.ok((await appels(page)).includes("getSession"), "repli sur la session enregistrée");
  assert.equal(await nombre(page, INVITATION), 0);
  // Une invitation montrée hors ligne se ferme ; elle ne peut pas être écrite au compte.
  await naviguer(page, "/documents");
  await page.locator(INVITATION).waitFor();
  await page.getByRole("button", { name: "Plus tard" }).click();
  assert.equal(await nombre(page, INVITATION), 0);
  assert.equal(invitationsDe("erin").documents, undefined, "limite documentée : rien n'a pu être écrit hors ligne");
  await appareilD.close();
});

await test("9. reprise de l'ancienne mémoire de l'appareil : une fois, pour le premier compte", async () => {
  const appareilE = await appareil();
  const prep = await appareilE.newPage();
  await prep.goto(`${ORIGINE}/vide`);
  await prep.evaluate(() => {
    localStorage.setItem("guide-invitation-dashboard", "1");
    localStorage.setItem("guide-espace-progression", "1");
  });
  await prep.close();
  await connecter(appareilE, "frank");
  const page = await ouvrir(appareilE, "/dashboard");
  assert.equal(await nombre(page, INVITATION), 0, "ce que l'appareil avait déjà proposé ne revient pas");
  await ecrituresTerminees(page);
  assert.ok(invitationsDe("frank").dashboard && invitationsDe("frank").progression, "repris au compte de frank");
  const local = await page.evaluate(() => ({
    invitation: localStorage.getItem("guide-invitation-dashboard"),
    visite: localStorage.getItem("guide-espace-progression"),
    verrou: localStorage.getItem("guide-invitations-reprises"),
  }));
  assert.deepEqual(local, { invitation: null, visite: "1", verrou: "1" },
    "clé d'invitation retirée, « visite faite » conservée, verrou posé");
  await page.close();

  await deconnecter(appareilE);
  await connecter(appareilE, "gina");
  const page2 = await ouvrir(appareilE, "/progression");
  await page2.locator(INVITATION).waitFor();
  assert.equal(await nombre(page2, INVITATION), 1, "gina n'hérite pas des visites de frank");
  await ecrituresTerminees(page2);
  assert.equal(invitationsDe("gina").dashboard, undefined, "ni de ses invitations");
  await appareilE.close();
});

await test("10. une session changée entre lecture et écriture n'écrit jamais sur l'autre compte", async () => {
  const appareilF = await appareil();
  await connecter(appareilF, "henri");
  const page = await ouvrir(appareilF, "/dashboard", { ecrituresRefusees: false });
  await page.locator(INVITATION).waitFor();
  await ecrituresTerminees(page);
  // La session passe à « iris » sans recharger : la prochaine proposition ne doit rien écrire.
  await page.evaluate(() =>
    localStorage.setItem("sb-faux-session", JSON.stringify({ user: { id: "iris", user_metadata: {} } })),
  );
  await page.getByRole("button", { name: "Plus tard" }).click();
  await naviguer(page, "/documents");
  await page.locator(INVITATION).waitFor();
  await ecrituresTerminees(page);
  assert.equal(comptes.get("iris"), undefined, "rien n'a été écrit sur le compte d'iris");
  assert.equal(invitationsDe("henri").documents, undefined, "ni, sans session, sur celui d'henri");
  // Le changement de compte est détecté : plus rien n'est proposé avec la mémoire d'henri.
  await page.getByRole("button", { name: "Plus tard" }).click();
  await naviguer(page, "/progression");
  assert.equal(await nombre(page, INVITATION), 0, "aucune invitation tant que la mémoire n'est pas celle de la session");
  assert.equal(comptes.get("iris"), undefined);
  await appareilF.close();
});

await test("12. écriture refusée par le serveur : l'invitation se ferme, et « Plus tard » réessaie", async () => {
  const appareilG = await appareil();
  comptes.set("jade", { email_verified: true });
  await connecter(appareilG, "jade");
  const page = await ouvrir(appareilG, "/dashboard", { ecrituresRefusees: true });
  await page.locator(INVITATION).waitFor();
  await ecrituresTerminees(page);
  assert.equal(invitationsDe("jade").dashboard, undefined, "rien d'écrit : le serveur a refusé");
  // Le serveur accepte de nouveau : « Plus tard » relance l'écriture de l'affichage.
  await page.evaluate(() => {
    (window as unknown as { __AUTH: Reglages }).__AUTH.ecrituresRefusees = false;
  });
  await page.getByRole("button", { name: "Plus tard" }).click();
  assert.equal(await nombre(page, INVITATION), 0);
  await ecrituresTerminees(page);
  assert.ok(invitationsDe("jade").dashboard, "le report est écrit au second essai");
  assert.equal(comptes.get("jade")?.email_verified, true);
  await actualiser(page);
  assert.equal(await nombre(page, INVITATION), 0, "et tient après actualisation");
  await appareilG.close();
});

await test("13. session expirée (déconnexion ailleurs) : rien n'est écrit, nulle part", async () => {
  const appareilH = await appareil();
  await connecter(appareilH, "karl");
  const page = await ouvrir(appareilH, "/dashboard");
  await page.locator(INVITATION).waitFor();
  await ecrituresTerminees(page);
  const avant = ecritures.length;
  await page.evaluate(() => localStorage.removeItem("sb-faux-session"));
  await page.getByRole("button", { name: "Plus tard" }).click();
  await naviguer(page, "/documents");
  await page.locator(INVITATION).waitFor();
  await ecrituresTerminees(page);
  assert.equal(ecritures.length, avant, "aucune écriture sans session");
  assert.equal(invitationsDe("karl").documents, undefined);
  await appareilH.close();
});

await test("11. le code n'a qu'une façon d'écrire : la session courante, une seule clé", async () => {
  const sansProse = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/(^|[^:])\/\/.*$/gm, "$1 ");
  const hook = sansProse(readFileSync(join(RACINE, "hooks/useInvitationsGuide.ts"), "utf8"));
  assert.equal((hook.match(/updateUser\(/g) ?? []).length, 1, "un seul appel d'écriture");
  assert.match(hook, /updateUser\(\{\s*data: \{ \[CLE_METADONNEES_INVITATIONS\]: fusion \},\s*\}\)/,
    "il n'écrit que la clé guide_invitations");
  assert.doesNotMatch(hook, /service_role|auth\.admin|createSupabaseAdmin|supabase\/admin/,
    "aucun accès d'administration");
  assert.doesNotMatch(hook, /\.from\(/, "aucune table de la base");
});

await appareilA.close();
await navigateur.close();
serveurHttp.close();
console.log(`\n${réussis} réussi(s), ${échecs} échec(s)`);
process.exit(échecs > 0 ? 1 : 0);
