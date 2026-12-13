/**
 * Harnais NAVIGATEUR — PHOTO REPAS IA, LOT P2 : LE CODEC RÉEL.
 *
 * ────────────────────────────────────────────────────────────────────────────
 * POURQUOI CE BANC EXISTE EN PLUS DE `photo-repas-capture.mts`
 * ────────────────────────────────────────────────────────────────────────────
 * Le banc Node éprouve la RÈGLE de dimension — pure, donc mesurable
 * exactement — avec une doublure de codec. Il ne peut rien dire du décodage
 * réel : `createImageBitmap` et `<canvas>` n'existent pas dans Node.
 *
 * ⚠️ ET C'EST PRÉCISÉMENT LÀ QUE SE LOGE LE DÉFAUT LE PLUS COURANT DES PHOTOS
 * DE TÉLÉPHONE : l'ORIENTATION EXIF. Un iPhone tenu verticalement enregistre
 * très souvent l'image COUCHÉE, avec une balise disant « tourne-moi ». Un
 * décodage qui ignore la balise produit une photo à plat, que le modèle
 * analysera de travers. Ce banc fabrique une image portant la balise 6 et
 * vérifie qu'elle ressort REDRESSÉE.
 *
 * Il n'ajoute aucune dépendance : `playwright-core` et `esbuild` sont déjà des
 * devDependencies du dépôt, et il réemploie la découverte de navigateur de
 * `seance-carousel-render.mts`.
 *
 * Lancement : npm run test:photo-repas-navigateur
 * Navigateur : CHROME_PATH=… si la découverte automatique échoue.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { chromium } from "playwright-core";

const ICI = dirname(fileURLToPath(import.meta.url));
const RACINE = resolve(ICI, "..", "..");
const ENTREE = join(ICI, "photo-repas-render", "entree.ts");

function trouverNavigateur(): string | null {
  const candidats = [
    process.env.CHROME_PATH ?? "",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/Applications/Chromium.app/Contents/MacOS/Chromium",
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
  ];
  const depot = process.env.PLAYWRIGHT_BROWSERS_PATH;
  if (depot && existsSync(depot)) {
    for (const entree of readdirSync(depot)) {
      if (entree.startsWith("chromium")) {
        candidats.push(join(depot, entree, "chrome-linux", "chrome"));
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

const navigateur = trouverNavigateur();
if (navigateur === null) {
  console.error("Aucun Chromium trouvé. Posez CHROME_PATH, ou installez Google Chrome / Chromium.");
  process.exit(2);
}

const TMP = mkdtempSync(join(tmpdir(), "photo-repas-"));
try {
  /* ── 1. Le bundle du module RÉEL ────────────────────────────────────── */
  execFileSync(
    join(RACINE, "node_modules", ".bin", "esbuild"),
    [ENTREE, "--bundle", "--format=iife", `--outfile=${join(TMP, "banc.js")}`, `--alias:@=${RACINE}`, "--log-level=error"],
    { stdio: "inherit" },
  );
  writeFileSync(join(TMP, "page.html"), '<!doctype html><meta charset="utf-8"><script src="banc.js"></script>');

  /* ── 2. Les images d'essai, fabriquées ici ──────────────────────────── */
  // ⚠️ GÉNÉRÉES, JAMAIS VERSIONNÉES : une photo de repas réelle serait une
  // donnée personnelle, et six JPEG de 240 ko n'ont rien à faire dans un
  // dépôt. Le damier suffit : ce qu'on mesure, ce sont des DIMENSIONS.
  const script = `
from PIL import Image
S = ${JSON.stringify(TMP)}
def damier(w, h):
    im = Image.new("RGB", (w, h)); px = im.load()
    for y in range(0, h, 64):
        for x in range(0, w, 64):
            c = (230, 90, 40) if ((x // 64 + y // 64) % 2) else (30, 30, 40)
            for yy in range(y, min(y + 64, h)):
                for xx in range(x, min(x + 64, w)): px[xx, yy] = c
    return im
for n, (w, h) in {"p4x3": (4032, 3024), "p3x4": (3024, 4032), "p16x9": (3840, 2160),
                  "petite": (1280, 720), "vignette": (300, 300)}.items():
    damier(w, h).save(f"{S}/{n}.jpg", "JPEG", quality=88)
im = damier(4032, 3024); ex = im.getexif(); ex[274] = 6
im.save(f"{S}/exif6.jpg", "JPEG", quality=88, exif=ex.tobytes())
`;
  try {
    execFileSync("python3", ["-c", script], { stdio: "pipe" });
  } catch {
    console.error("Python 3 avec Pillow est requis pour fabriquer les images d'essai (pip install pillow).");
    process.exit(2);
  }

  /* ── 3. Le navigateur ───────────────────────────────────────────────── */
  const nav = await chromium.launch({ executablePath: navigateur });
  const page = await nav.newPage();
  page.on("pageerror", (e) => console.error("ERREUR PAGE:", e.message));
  // ⚠️ `file://` NE SUFFIT PAS : `fetch` y est refusé par Chromium. On sert
  // donc le dossier temporaire en HTTP, sur la boucle locale uniquement.
  const serveur = (await import("node:http")).createServer(async (req, res) => {
    const { readFileSync: lire } = await import("node:fs");
    try {
      const nom = (req.url ?? "/").split("?")[0].replace(/^\//, "") || "page.html";
      res.end(lire(join(TMP, nom)));
    } catch {
      res.statusCode = 404;
      res.end();
    }
  });
  await new Promise<void>((ok) => serveur.listen(0, "127.0.0.1", ok));
  const port = (serveur.address() as { port: number }).port;
  await page.goto(`http://127.0.0.1:${port}/page.html`);

  type Sortie = {
    vuesDecodees: { largeur: number; hauteur: number } | null;
    resultat: { ok: boolean; largeur?: number; hauteur?: number; mime?: string; octets?: number; qualite?: number; jetons?: number; code?: string };
  };
  const preparer = (fichier: string, mime: string): Promise<Sortie> =>
    page.evaluate(
      ([u, m]) => window.bancPhoto.preparer(u, m, "repas.jpg") as Promise<Sortie>,
      [`http://127.0.0.1:${port}/${fichier}`, mime],
    );

  console.log("── LA BOÎTE 1920 × 1080, SUR LE CODEC RÉEL");
  let r = await preparer("p4x3.jpg", "image/jpeg");
  verifier("NAV-01 4032×3024 → 1440×1080 (boîte, pas grand côté seul)", [1440, 1080], [r.resultat.largeur, r.resultat.hauteur]);
  verifier("NAV-02 la sortie est du JPEG", "image/jpeg", r.resultat.mime);
  verifier("NAV-03 jetons visuels conformes à ⌈l/28⌉×⌈h/28⌉", 2028, r.resultat.jetons);
  r = await preparer("p3x4.jpg", "image/jpeg");
  verifier("NAV-04 3024×4032 (vertical) → 1080×1440", [1080, 1440], [r.resultat.largeur, r.resultat.hauteur]);
  r = await preparer("p16x9.jpg", "image/jpeg");
  verifier("NAV-05 3840×2160 (16:9) → 1920×1080", [1920, 1080], [r.resultat.largeur, r.resultat.hauteur]);
  r = await preparer("petite.jpg", "image/jpeg");
  verifier("NAV-06 1280×720 reste INCHANGÉE", [1280, 720], [r.resultat.largeur, r.resultat.hauteur]);
  r = await preparer("vignette.jpg", "image/jpeg");
  verifier("NAV-07 300×300 refusée, trop petite", "image_trop_petite", r.resultat.code);

  console.log("── ORIENTATION EXIF");
  r = await preparer("exif6.jpg", "image/jpeg");
  verifier("NAV-08 EXIF 6 : décodée REDRESSÉE en 3024×4032", [3024, 4032], [r.vuesDecodees?.largeur, r.vuesDecodees?.hauteur]);
  verifier("NAV-09 …et préparée en 1080×1440, pas en 1440×1080", [1080, 1440], [r.resultat.largeur, r.resultat.hauteur]);

  console.log("── POIDS ET REFUS");
  r = await preparer("p4x3.jpg", "image/jpeg");
  const poids = r.resultat.octets ?? 0;
  verifier("NAV-10 le poids reste raisonnable", true, poids > 0 && poids < 900 * 1024);
  console.log(`       (mesuré : ${Math.round(poids / 1024)} ko, qualité ${r.resultat.qualite})`);
  r = await page.evaluate(() => window.bancPhoto.preparer("data:text/plain,abc", "text/plain", "x.txt") as Promise<Sortie>);
  verifier("NAV-11 un fichier non image est refusé", "type_non_supporte", r.resultat.code);

  serveur.close();
  await nav.close();
} finally {
  rmSync(TMP, { recursive: true, force: true });
}

console.log(`\n${réussis} test(s) réussi(s), ${échecs} échec(s).`);
if (échecs > 0) process.exit(1);
