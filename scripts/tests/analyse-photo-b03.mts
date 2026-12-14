/**
 * B-03 — LE PLAFOND TECHNIQUE NE SE CONSOMME PAS SANS APPEL POSSIBLE.
 *
 * ⚠️ CETTE SUITE EXÉCUTE LE CODE SERVEUR, elle ne lit pas son texte. Chaque
 * cas appelle réellement `analyseConfiguree()` ou `analyserPhotoRepas()` avec
 * un `fetchImpl` injecté qui COMPTE SES APPELS : une assertion « zéro appel
 * émis » est donc une mesure, pas une lecture de source.
 *
 * ⚠️ AUCUN APPEL RÉSEAU N'EST POSSIBLE ICI : le `fetchImpl` injecté est la
 * seule porte de sortie du module, et il est toujours local. Le seul `fetch`
 * global que ce fichier pourrait atteindre n'est jamais utilisé puisque
 * `fetchImpl` est fourni dans tous les cas.
 *
 * Défaut reproduit avant correction (mesure du 10/12/2026) : la route posait
 * `appel_emis` AVANT que `analyserPhotoRepas` ne lise `ANTHROPIC_API_KEY`.
 * Sans clé configurée — l'état réel du projet à ce jour — vingt tentatives
 * épuisaient le plafond technique d'un élève sans qu'un octet ne soit parti.
 *
 * Exécution : NODE_OPTIONS="--conditions=react-server" npx tsx …
 * (`lib/anthropic/analyse-photo.ts` ouvre par `import "server-only"`.)
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { analyseConfiguree, analyserPhotoRepas } from "../../lib/anthropic/analyse-photo";
import { etatFournisseur, statutPourEchec } from "../../lib/nutrition/analyse-photo-contrat";

const ROUTE = readFileSync("app/api/student/analyse-photo/route.ts", "utf8");

/** Une image minuscule mais valide en base64 : le contenu n'a aucune importance,
 *  aucun cas de cette suite n'atteint le fournisseur. */
const DEMANDE = {
  imageBase64: Buffer.from([0xff, 0xd8, 0xff, 0xe0]).toString("base64"),
  mime: "image/jpeg" as const,
  largeur: 800,
  hauteur: 600,
};

/** Un `fetch` qui refuse de servir et compte combien de fois on l'a sollicité. */
function fetchCompteur() {
  const etat = { appels: 0 };
  const impl = (async (...args: unknown[]) => {
    etat.appels += 1;
    void args;
    throw new Error("ce test ne doit jamais atteindre le réseau");
  }) as unknown as typeof fetch;
  return { etat, impl };
}

/** Un `fetch` qui répond un refus 400 : le fournisseur a bien été joint. */
function fetchRefus() {
  const etat = { appels: 0 };
  const impl = (async () => {
    etat.appels += 1;
    return new Response(JSON.stringify({ error: { message: "non" } }), { status: 400 });
  }) as unknown as typeof fetch;
  return { etat, impl };
}

/** Rend l'environnement à son état d'origine, quoi qu'il arrive. */
function avecEnvironnement<T>(
  valeurs: Readonly<Record<string, string | undefined>>,
  corps: () => T,
): T {
  const anciens = new Map<string, string | undefined>();
  for (const [nom, valeur] of Object.entries(valeurs)) {
    anciens.set(nom, process.env[nom]);
    if (valeur === undefined) delete process.env[nom];
    else process.env[nom] = valeur;
  }
  try {
    return corps();
  } finally {
    for (const [nom, valeur] of anciens) {
      if (valeur === undefined) delete process.env[nom];
      else process.env[nom] = valeur;
    }
  }
}

/* ═════════════ 1 à 4 : LA CONFIGURATION, MESURÉE ═════════════ */

test("B03-01 : clé absente — configuration refusée, aucun appel, aucun marquage", async () => {
  await avecEnvironnement(
    { ANTHROPIC_API_KEY: undefined, ANTHROPIC_MODEL_ANALYSE_PHOTO: undefined },
    async () => {
      assert.equal(analyseConfiguree(), false, "sans clé, la configuration est refusée");
      const { etat, impl } = fetchCompteur();
      let marquages = 0;
      const r = await analyserPhotoRepas({
        ...DEMANDE,
        fetchImpl: impl,
        avantEnvoi: async () => {
          marquages += 1;
          return true;
        },
      });
      assert.equal(r.ok, false);
      assert.equal(r.ok === false && r.code, "configuration_absente");
      assert.equal(etat.appels, 0, "aucun appel réseau");
      // ⚠️ LE CŒUR DE B-03 : le rendez-vous de marquage n'est même pas atteint.
      assert.equal(marquages, 0, "aucun marquage du plafond technique");
      // Et l'échec libère le repas, puisque rien n'est parti.
      assert.equal(etatFournisseur("configuration_absente"), "non_emis");
      assert.equal(statutPourEchec("configuration_absente"), "failed");
    },
  );
});

test("B03-02 : clé vide ou blanche — même refus, aucun marquage", async () => {
  for (const vide of ["", " ", "\t\n  "]) {
    await avecEnvironnement(
      { ANTHROPIC_API_KEY: vide, ANTHROPIC_MODEL_ANALYSE_PHOTO: undefined },
      async () => {
        assert.equal(analyseConfiguree(), false, `« ${JSON.stringify(vide)} » n'est pas une clé`);
        const { etat, impl } = fetchCompteur();
        let marquages = 0;
        const r = await analyserPhotoRepas({
          ...DEMANDE,
          fetchImpl: impl,
          avantEnvoi: async () => {
            marquages += 1;
            return true;
          },
        });
        assert.equal(r.ok === false && r.code, "configuration_absente");
        assert.equal(etat.appels, 0);
        assert.equal(marquages, 0);
      },
    );
  }
});

test("B03-03 : configuration invalide — un modèle inconnu est refusé", () => {
  avecEnvironnement(
    { ANTHROPIC_API_KEY: "clef-de-test-sans-valeur", ANTHROPIC_MODEL_ANALYSE_PHOTO: "claude-nexistepas-9" },
    () => {
      // ⚠️ `modeleConfigure()` se replie silencieusement sur le modèle par
      // défaut ; une faute de frappe passerait donc inaperçue et facturerait
      // un modèle que personne n'a choisi. `analyseConfiguree()` la voit.
      assert.equal(analyseConfiguree(), false);
    },
  );
  // Un modèle vide ou absent n'est PAS une erreur : le défaut s'applique.
  avecEnvironnement(
    { ANTHROPIC_API_KEY: "clef-de-test-sans-valeur", ANTHROPIC_MODEL_ANALYSE_PHOTO: "" },
    () => {
      assert.equal(analyseConfiguree(), true);
    },
  );
});

test("B03-04 : configuration valide — le prédicat accepte, et ne révèle rien", () => {
  avecEnvironnement(
    { ANTHROPIC_API_KEY: "clef-de-test-sans-valeur", ANTHROPIC_MODEL_ANALYSE_PHOTO: "claude-sonnet-5-5" },
    () => {
      const r: boolean = analyseConfiguree();
      assert.equal(r, true);
      // ⚠️ CONTRE-ÉPREUVE DE DISCRÉTION : le retour est un booléen nu. Il ne
      // peut donc porter ni la clé, ni sa longueur, ni son préfixe.
      assert.equal(typeof r, "boolean");
    },
  );
  avecEnvironnement(
    { ANTHROPIC_API_KEY: "clef-de-test-sans-valeur", ANTHROPIC_MODEL_ANALYSE_PHOTO: undefined },
    () => {
      assert.equal(analyseConfiguree(), true, "sans modèle explicite, le défaut s'applique");
    },
  );
});

/* ═════════════ 5 à 7 : LE RENDEZ-VOUS DE MARQUAGE ═════════════ */

test("B03-05 : marquage refusé au plafond — aucun appel n'est émis", async () => {
  await avecEnvironnement({ ANTHROPIC_API_KEY: "clef-de-test-sans-valeur" }, async () => {
    const { etat, impl } = fetchRefus();
    let marquages = 0;
    const r = await analyserPhotoRepas({
      ...DEMANDE,
      fetchImpl: impl,
      // Ce que rend `marquer_appel_emis` quand le 20e appel du jour est déjà posé.
      avantEnvoi: async () => {
        marquages += 1;
        return false;
      },
    });
    assert.equal(r.ok, false);
    assert.equal(r.ok === false && r.code, "appel_non_emis");
    assert.equal(marquages, 1, "le marquage a bien été tenté");
    assert.equal(etat.appels, 0, "mais rien n'est parti");
    assert.equal(statutPourEchec("appel_non_emis"), "failed", "le repas est libéré");
  });
});

test("B03-06 : exception AVANT envoi — classée `appel_non_emis`, pas `uncertain`", async () => {
  await avecEnvironnement({ ANTHROPIC_API_KEY: "clef-de-test-sans-valeur" }, async () => {
    const { etat, impl } = fetchRefus();
    const r = await analyserPhotoRepas({
      ...DEMANDE,
      fetchImpl: impl,
      avantEnvoi: async () => {
        throw new Error("Supabase injoignable");
      },
    });
    assert.equal(r.ok === false && r.code, "appel_non_emis");
    assert.equal(etat.appels, 0, "`fetch` n'a pas été invoqué");
    /*
     * ⚠️ CONTRE-ÉPREUVE : sans le `try` autour du rendez-vous, cette exception
     * tomberait dans le `catch` général, `classerErreurReseau("Error")`
     * rendrait `fournisseur_indisponible`, donc `uncertain`, donc un repas
     * bloqué alors que rien n'était parti. L'assertion suivante distingue
     * précisément les deux issues.
     */
    assert.equal(statutPourEchec("appel_non_emis"), "failed");
    assert.equal(statutPourEchec("fournisseur_indisponible"), "uncertain");
  });
});

test("B03-07 : exception APRÈS marquage — l'appel est compté et l'issue reste inconnue", async () => {
  await avecEnvironnement({ ANTHROPIC_API_KEY: "clef-de-test-sans-valeur" }, async () => {
    const { etat, impl } = fetchCompteur(); // celui-ci lève DANS le fetch
    let marquages = 0;
    const r = await analyserPhotoRepas({
      ...DEMANDE,
      fetchImpl: impl,
      avantEnvoi: async () => {
        marquages += 1;
        return true;
      },
    });
    assert.equal(marquages, 1, "le marquage a eu lieu");
    assert.equal(etat.appels, 1, "et l'envoi a bien été tenté");
    assert.equal(r.ok === false && r.code, "fournisseur_indisponible");
    /*
     * ⚠️ ICI LE MARQUAGE N'EST PAS ANNULÉ, ET C'EST VOULU : la requête est
     * partie, le fournisseur a pu la traiter et la facturer. Le plafond
     * technique doit donc l'avoir comptée, et le repas rester `uncertain`.
     */
    assert.equal(statutPourEchec("fournisseur_indisponible"), "uncertain");
    assert.equal(etatFournisseur("fournisseur_indisponible"), "inconnu");
  });
});

/* ═════════════ 8 : L'ORDRE DANS LA ROUTE, MESURÉ SUR SON TEXTE ═════════════ */

test("B03-08 : la route refuse sur configuration AVANT d'ouvrir le rendez-vous", () => {
  /*
   * ⚠️ CE SEUL TEST EST UNE VÉRIFICATION DE TEXTE, PAS UNE EXÉCUTION, et c'est
   * dit : exécuter `POST` exigerait un Supabase joignable, ce que ce lot
   * interdit. Les sept cas ci-dessus, eux, exécutent bel et bien le module.
   */
  const garde = ROUTE.indexOf("if (!analyseConfiguree())");
  const appel = ROUTE.indexOf("await analyserPhotoRepas({");
  const marquage = ROUTE.indexOf("await marquerAppelEmis(");
  assert.ok(garde > 0, "la route interroge la configuration");
  assert.ok(garde < appel, "elle le fait avant l'appel");
  assert.ok(marquage > appel, "et le marquage vit DANS le rendez-vous passé à l'appel");
  // Le marquage est bien à l'intérieur de `avantEnvoi`.
  const rendezVous = ROUTE.indexOf("avantEnvoi: async () => {");
  assert.ok(rendezVous > 0 && rendezVous < marquage);
  // Le refus de configuration clôture en `failed` avec le bon code.
  const blocGarde = ROUTE.slice(garde, appel);
  assert.ok(blocGarde.includes('statut: "failed"'));
  assert.ok(blocGarde.includes('errorCode: "configuration_absente"'));
  assert.ok(!blocGarde.includes("marquerAppelEmis"), "aucun marquage dans ce chemin");
});
