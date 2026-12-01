/**
 * TEST D'INTÉGRATION — LE CYCLE RÉEL DU COOKIE DE SESSION.
 *
 * ════════════════════════════════════════════════════════════════════════
 * CE QU'IL ÉPROUVE, ET POURQUOI AUCUN TEST DE TEXTE NE LE REMPLACE
 * ════════════════════════════════════════════════════════════════════════
 * Tout le lot 2 repose sur UN fait : Supabase fait TOURNER le jeton de
 * renouvellement, et un jeton consommé qui n'est pas réécrit dans le cookie
 * rend la session irrécupérable. Ce fait est ici MESURÉ, avec la vraie
 * bibliothèque (`@supabase/ssr`), la vraie rotation, et les deux sémantiques
 * d'écriture de cookie du projet :
 *
 *   • celle d'un Route Handler — `cookies().set` aboutit ;
 *   • celle d'un Server Component — `cookies().set` lève, et
 *     `lib/supabase/server.ts` absorbe l'exception.
 *
 * Si `proxy.ts` disparaissait, le cas B resterait vrai et ce test continuerait
 * de dire pourquoi il ne faut pas que ça arrive — c'est le fait, pas le
 * câblage, qu'il surveille. Le câblage, lui, est éprouvé par
 * `scripts/tests/session-persistance.mts` (CABLAGE-06).
 *
 * ════════════════════════════════════════════════════════════════════════
 * ⚠️ AUCUN CONTACT AVEC SUPABASE
 * ════════════════════════════════════════════════════════════════════════
 * Le serveur d'authentification est un faux, sur `127.0.0.1` et un port
 * éphémère. Aucune variable d'environnement n'est lue, aucune clé n'est
 * employée, aucune requête ne sort de la machine. Le journal des appels reçus
 * est asserti : si une requête partait ailleurs, elle n'y figurerait pas et
 * les comptes seraient faux.
 *
 * ⚠️ CE QU'IL NE MODÉLISE PAS. Supabase tolère la réutilisation d'un jeton de
 * renouvellement pendant un court intervalle (10 s par défaut). Ce stub
 * applique la rotation SANS cet intervalle : il montre le mécanisme, pas le
 * délai de grâce. La valeur réelle du projet reste à confirmer.
 */

import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import { createServerClient } from "@supabase/ssr";

let passed = 0;
let failed = 0;
function test(nom: string, fn: () => void): void {
  try {
    fn();
    passed += 1;
    console.log(`ok - ${nom}`);
  } catch (erreur) {
    failed += 1;
    console.error(`ÉCHEC - ${nom}`);
    console.error(erreur);
  }
}

interface AppelRecu {
  methode: string;
  chemin: string;
  verdict: string;
}

const JOURNAL: AppelRecu[] = [];
const jetonsValides = new Set<string>(["refresh-INITIAL"]);
const jetonsConsommes = new Set<string>();
const accesValides = new Set<string>();

function jwt(expSecondes: number): string {
  const b = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
  return [
    b({ alg: "HS256", typ: "JWT" }),
    b({ sub: "u1", aud: "authenticated", role: "authenticated", exp: expSecondes }),
    "signature-non-verifiee",
  ].join(".");
}

const UTILISATEUR = {
  id: "u1",
  aud: "authenticated",
  role: "authenticated",
  email: "essai@local.invalid",
  app_metadata: {},
  user_metadata: {},
  created_at: "2026-01-01T00:00:00Z",
};

function demarrerFauxGoTrue(): Promise<{ serveur: Server; url: string }> {
  const serveur = createServer((req, res) => {
    let corps = "";
    req.on("data", (c) => (corps += c));
    req.on("end", () => {
      const chemin = req.url ?? "";
      const entree: AppelRecu = { methode: req.method ?? "", chemin, verdict: "" };
      JOURNAL.push(entree);
      const repondre = (code: number, obj: unknown) => {
        res.writeHead(code, { "content-type": "application/json" });
        res.end(JSON.stringify(obj));
      };

      if (chemin.startsWith("/auth/v1/token")) {
        const presente = (JSON.parse(corps || "{}") as { refresh_token?: string }).refresh_token ?? "";
        if (jetonsConsommes.has(presente)) {
          entree.verdict = "deja_utilise";
          return repondre(400, {
            code: 400,
            error_code: "refresh_token_already_used",
            msg: "Invalid Refresh Token: Already Used",
          });
        }
        if (!jetonsValides.has(presente)) {
          entree.verdict = "inconnu";
          return repondre(400, { code: 400, error_code: "refresh_token_not_found", msg: "Invalid Refresh Token" });
        }
        jetonsValides.delete(presente);
        jetonsConsommes.add(presente);
        const nouveau = `refresh-APRES-${jetonsConsommes.size}`;
        jetonsValides.add(nouveau);
        const exp = Math.floor(Date.now() / 1000) + 3600;
        const acces = jwt(exp);
        accesValides.add(acces);
        entree.verdict = `rotation:${presente}→${nouveau}`;
        return repondre(200, {
          access_token: acces,
          token_type: "bearer",
          expires_in: 3600,
          expires_at: exp,
          refresh_token: nouveau,
          user: UTILISATEUR,
        });
      }

      if (chemin.startsWith("/auth/v1/user")) {
        const porteur = (req.headers.authorization ?? "").replace(/^Bearer /, "");
        if (!accesValides.has(porteur)) {
          entree.verdict = "jeton_refuse";
          return repondre(401, { code: 401, error_code: "bad_jwt", msg: "invalid JWT: token is expired" });
        }
        entree.verdict = "utilisateur_rendu";
        return repondre(200, UTILISATEUR);
      }

      entree.verdict = "hors_modele";
      repondre(404, { msg: "non modelise" });
    });
  });
  return new Promise((resoudre) => {
    serveur.listen(0, "127.0.0.1", () => {
      const adresse = serveur.address();
      const port = typeof adresse === "object" && adresse ? adresse.port : 0;
      resoudre({ serveur, url: `http://127.0.0.1:${port}` });
    });
  });
}

/** Le cookie forgé : jeton d'accès expiré depuis 10 minutes. */
function cookieInitial(): string {
  const passe = Math.floor(Date.now() / 1000) - 600;
  const session = {
    access_token: jwt(passe),
    token_type: "bearer",
    expires_in: 3600,
    expires_at: passe,
    refresh_token: "refresh-INITIAL",
    user: UTILISATEUR,
  };
  return `base64-${Buffer.from(JSON.stringify(session)).toString("base64url")}`;
}

const NOM_COOKIE = "sb-127-auth-token";

interface Magasin {
  cookies: { name: string; value: string }[];
  ecritures: number;
  echecs: number;
}

/**
 * ⚠️ SÉMANTIQUE RECOPIÉE DE `lib/supabase/server.ts` : try/catch autour de
 * l'écriture, exception absorbée. C'est ce qui rend le cas B fidèle.
 */
function adaptateur(magasin: Magasin, ecritureAutorisee: boolean) {
  return {
    getAll: () => magasin.cookies,
    setAll: (liste: { name: string; value: string }[]) => {
      try {
        if (!ecritureAutorisee) throw new Error("cookies en lecture seule (Server Component)");
        for (const c of liste) {
          magasin.ecritures += 1;
          magasin.cookies = [{ name: c.name, value: c.value }];
        }
      } catch {
        magasin.echecs += 1;
      }
    },
  };
}

function jetonDuCookie(magasin: Magasin): string {
  const c = magasin.cookies.find((m) => m.name === NOM_COOKIE);
  if (!c) return "(absent)";
  try {
    const brut = Buffer.from(c.value.slice("base64-".length), "base64url").toString();
    return (JSON.parse(brut) as { refresh_token: string }).refresh_token;
  } catch {
    return "(illisible)";
  }
}

async function requete(url: string, magasin: Magasin, ecritureAutorisee: boolean) {
  const client = createServerClient(url, "cle-anon-factice", {
    cookies: adaptateur(magasin, ecritureAutorisee),
  });
  const { data, error } = await client.auth.getUser();
  return { utilisateur: data.user, error };
}

async function main() {
  const { serveur, url } = await demarrerFauxGoTrue();
  try {
    /* ─── CAS A : Route Handler — l'écriture aboutit ─────────────────────── */
    const magasinA: Magasin = { cookies: [{ name: NOM_COOKIE, value: cookieInitial() }], ecritures: 0, echecs: 0 };
    const a1 = await requete(url, magasinA, true);
    const jetonApresA1 = jetonDuCookie(magasinA);
    const a2 = await requete(url, magasinA, true);

    test("INTEG-01 : écriture possible ⇒ la session est renouvelée et REPARÉE", () => {
      assert.equal(a1.error, null, "la première requête doit réussir");
      assert.equal(a1.utilisateur?.email, "essai@local.invalid");
      assert.equal(magasinA.ecritures, 1, "le cookie renouvelé doit être écrit");
      assert.equal(magasinA.echecs, 0);
      assert.notEqual(jetonApresA1, "refresh-INITIAL", "le jeton doit avoir tourné dans le cookie");
    });

    test("INTEG-02 : et la requête suivante passe sans renouveler", () => {
      assert.equal(a2.error, null);
      assert.equal(a2.utilisateur?.email, "essai@local.invalid");
      const rotations = JOURNAL.filter((e) => e.verdict.startsWith("rotation:")).length;
      assert.equal(rotations, 1, "une seule rotation pour deux requêtes");
    });

    /* ─── CAS B : Server Component — l'écriture est avalée ───────────────── */
    jetonsValides.clear();
    jetonsConsommes.clear();
    accesValides.clear();
    jetonsValides.add("refresh-INITIAL");
    JOURNAL.length = 0;

    const magasinB: Magasin = { cookies: [{ name: NOM_COOKIE, value: cookieInitial() }], ecritures: 0, echecs: 0 };
    const b1 = await requete(url, magasinB, false);
    const jetonApresB1 = jetonDuCookie(magasinB);
    const b2 = await requete(url, magasinB, false);
    const b3 = await requete(url, magasinB, false);

    test("INTEG-03 : écriture impossible ⇒ la première requête PASSE, et le cookie ne bouge pas", () => {
      assert.equal(b1.error, null, "la première requête réussit — c'est ce qui trompe");
      assert.equal(magasinB.ecritures, 0);
      assert.ok(magasinB.echecs >= 1, "l'échec d'écriture doit avoir eu lieu");
      assert.equal(jetonApresB1, "refresh-INITIAL", "le cookie garde le jeton DÉJÀ CONSOMMÉ");
    });

    test("INTEG-04 : la requête SUIVANTE échoue en refresh_token_already_used", () => {
      /*
       * ⚠️ LE FAIT QUI JUSTIFIE TOUT LE LOT. Sans proxy.ts, c'est l'état dans
       * lequel l'application se trouvait après chaque expiration de jeton :
       * une session morte que plus aucune lecture serveur ne pouvait réparer.
       */
      assert.ok(b2.error, "la seconde requête doit échouer");
      assert.equal((b2.error as { code?: string }).code, "refresh_token_already_used");
      assert.equal(b2.utilisateur, null);
    });

    test("INTEG-05 : et l'échec se répète — rien ne s'en sort côté serveur", () => {
      assert.ok(b3.error, "la troisième requête échoue aussi");
      assert.equal(jetonDuCookie(magasinB), "refresh-INITIAL", "le cookie mort reste en place");
      // La suppression du cookie tentée par `_removeSession` échoue elle aussi.
      assert.ok(magasinB.echecs >= 2, `échecs d'écriture attendus ≥ 2, obtenu ${magasinB.echecs}`);
    });

    test("INTEG-06 : aucune requête n'est partie ailleurs que vers le faux serveur", () => {
      assert.ok(JOURNAL.length > 0, "le journal ne peut pas être vide");
      assert.equal(JOURNAL.filter((e) => e.verdict === "hors_modele").length, 0);
      for (const e of JOURNAL) {
        assert.ok(
          e.chemin.startsWith("/auth/v1/"),
          `chemin inattendu : ${e.chemin} — aucune requête ne doit sortir du modèle`,
        );
      }
    });
  } finally {
    serveur.close();
  }

  console.log(`\n${passed} test(s) réussi(s), ${failed} échec(s).`);
  if (failed > 0) process.exit(1);
}

await main();
