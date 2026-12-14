import "server-only";

import {
  classerErreurReseau,
  estModeleAnalyse,
  interpreterReponseFournisseur,
  modeleConfigure,
  CONSIGNE_SYSTEME,
  DELAI_MAX_MS,
  JETONS_SORTIE_MAX,
  type DetailsRefus,
  type ModeleAnalyse,
  type UsageJetons,
} from "@/lib/nutrition/analyse-photo-fournisseur";
import type { AnalysePhoto, CodeEchecAnalyse } from "@/lib/nutrition/analyse-photo-contrat";

const POINT_ENTREE = "https://api.anthropic.com/v1/messages";

/**
 * ⚠️ VERSION RELEVÉE SUR LA DOCUMENTATION LE 08/12/2026 : les exemples
 * officiels envoient `anthropic-version: 2026-10-21`. La page de référence de
 * `POST /v1/messages` la marque « optional » alors que la page d'aperçu la
 * marque requise — les deux ne se réconcilient pas, donc on l'envoie.
 */
const VERSION_API = "2026-10-21";

/**
 * ════════════════════════════════════════════════════════════════════════════
 * P3 — L'APPEL AU FOURNISSEUR, ET RIEN D'AUTRE
 * ════════════════════════════════════════════════════════════════════════════
 * `server-only` : importer ce module depuis un composant client casse la
 * compilation. C'est la garantie que `ANTHROPIC_API_KEY` ne peut pas partir
 * dans un paquet navigateur — pas une promesse, une erreur de build.
 *
 * ⚠️ AUCUNE DÉPENDANCE AJOUTÉE. L'appel passe par `fetch`, déjà présent dans
 * le runtime Node de Next. Le SDK officiel n'apporterait ici qu'un typage que
 * Zod fournit déjà, au prix d'un paquet de plus à auditer.
 *
 * ⚠️ CE MODULE NE DÉCIDE RIEN DU MÉTIER. Il n'ouvre ni ne clôture de droit,
 * ne touche pas à Supabase, ne connaît pas l'élève. Il reçoit des octets et
 * rend soit une analyse conforme au contrat, soit un code d'échec NOMMÉ.
 *
 * ════════════════════════════════════════════════════════════════════════════
 * CE QUI A ÉTÉ VÉRIFIÉ SUR LA DOCUMENTATION, LE 08/12/2026
 * ════════════════════════════════════════════════════════════════════════════
 *   · point d'entrée           `POST https://api.anthropic.com/v1/messages`
 *   · authentification         `Authorization: Bearer <clé>` ; `x-api-key`
 *                              est décrit comme repli hérité
 *   · version                  `anthropic-version: 2026-10-21`
 *   · bloc image base64        `{ type: "image", source: { type: "base64",
 *                              media_type, data } }`
 *   · types acceptés           image/jpeg, image/png, image/gif, image/webp
 *   · taille maximale          10 Mo en base64 sur l'API Claude
 *   · dimensions maximales     8000 × 8000 px
 *   · jetons visuels           ⌈largeur / 28⌉ × ⌈hauteur / 28⌉
 *   · usage renvoyé            `usage.input_tokens`, `usage.output_tokens`
 *   · arrêt                    `stop_reason`, valeur `"max_tokens"` quand la
 *                              sortie a été coupée
 *
 * ⚠️ À CONFIRMER, ET VOLONTAIREMENT PAS UTILISÉ. La documentation décrit une
 * sortie structurée (`output_config.format` de type
 * `{ type: "json_schema", schema }`). Elle n'a pas pu être essayée faute de
 * clé, et un champ mal formé ferait échouer chaque appel en 400. Le JSON est
 * donc exigé par la consigne puis VALIDÉ par Zod, ce qui protège de toute
 * façon contre une réponse non conforme. Passer à la sortie structurée est
 * une amélioration à faire une fois un appel réel observé.
 */

/* ═════════════════════ LE RÉSULTAT ═════════════════════ */

/* `UsageJetons` vient du module pur : une seule définition dans le projet. */
export type { UsageJetons };

export type ResultatAppel =
  | {
      readonly ok: true;
      readonly analyse: AnalysePhoto;
      readonly modele: ModeleAnalyse;
      readonly usage: UsageJetons;
    }
  | {
      readonly ok: false;
      readonly code: CodeEchecAnalyse;
      readonly modele: ModeleAnalyse;
      /** Renseigné dès que le fournisseur a répondu, même en échec. */
      readonly usage: UsageJetons | null;
      /**
       * `stop_details` d'un refus du modèle (`modele_refus`), pour l'audit —
       * 12/12/2026, réserve R-1. `null` pour tout autre échec.
       */
      readonly detailsRefus: DetailsRefus | null;
    };

/* ═════════════════════ L'APPEL ═════════════════════ */

/**
 * La configuration du fournisseur est-elle utilisable ?
 *
 * ⚠️ CE PRÉDICAT NE RÉVÈLE RIEN — CORRECTION B-03 DU 10/12/2026. Il rend un
 * booléen : ni la valeur de la clé, ni sa longueur, ni son préfixe. Il existe
 * pour que la route puisse refuser AVANT de marquer l'appel comme émis.
 *
 * Le défaut mesuré : la route marquait `appel_emis` puis appelait
 * `analyserPhotoRepas`, qui lisait seulement alors la clé et rendait
 * `configuration_absente` sans rien envoyer. Dans l'état actuel du projet —
 * aucune clé configurée — les vingt premières tentatives d'un élève
 * consommaient donc tout son plafond technique sans qu'un appel ne parte.
 *
 * ⚠️ IL NE VALIDE PAS LA CLÉ AUPRÈS DU FOURNISSEUR, et ne peut pas : seul un
 * appel réel le dirait, et un appel est précisément ce qu'on cherche à ne pas
 * faire pour rien. Il vérifie ce qui est vérifiable sans réseau : présence,
 * non-vacuité, et modèle connu.
 */
export function analyseConfiguree(): boolean {
  const cle = process.env.ANTHROPIC_API_KEY;
  if (cle === undefined || cle.trim() === "") return false;
  const brut = process.env.ANTHROPIC_MODEL_ANALYSE_PHOTO;
  if (brut !== undefined && brut.trim() !== "" && !estModeleAnalyse(brut.trim())) {
    // ⚠️ UN MODÈLE INCONNU EST UNE CONFIGURATION INVALIDE, pas un détail :
    // `modeleConfigure()` se replie sur Sonnet, mais une faute de frappe doit
    // se voir avant de dépenser, pas après.
    return false;
  }
  return true;
}

export interface DemandeAnalyse {
  readonly imageBase64: string;
  readonly mime: string;
  readonly largeur: number;
  readonly hauteur: number;
  /** Injectable pour les tests : aucun test automatisé n'appelle le réseau. */
  readonly fetchImpl?: typeof fetch;
  readonly signal?: AbortSignal;
  /**
   * Dernier acte avant l'envoi réseau — CORRECTION B-03.
   *
   * ⚠️ APPELÉ APRÈS LA CONSTRUCTION DU CORPS, JUSTE AVANT LE `fetch`, et c'est
   * tout l'intérêt : la fenêtre entre « l'appel est compté » et « l'appel part »
   * se réduit à l'invocation de `fetch` elle-même. La sérialisation JSON d'un
   * base64 de plusieurs mégaoctets, elle, a lieu AVANT.
   *
   * Rendre `false` annule l'envoi : la fonction rend alors `appel_non_emis`,
   * et rien n'est parti.
   *
   * ⚠️ OBLIGATOIRE DEPUIS LE 12/12/2026 — RÉSERVE R-2 DE L'AUDIT INDÉPENDANT
   * FINAL. Le champ était optionnel, et la sonde d'audit a mesuré qu'un appel
   * sans `avantEnvoi` invoquait `fetch` une fois, sans marquage. Or toute la
   * résolution des tentatives incertaines repose sur « `appel_emis = false` ⇒
   * rien n'est parti ». Le type l'exige donc, et `analyserPhotoRepas` le
   * vérifie aussi à l'exécution (un appelant JavaScript, un `as never` ou un
   * objet construit dynamiquement échappent au compilateur). Seul `true`
   * strict autorise l'envoi : une valeur « vraie » d'un autre type l'annule.
   */
  readonly avantEnvoi: () => Promise<boolean>;
}

export async function analyserPhotoRepas(demande: DemandeAnalyse): Promise<ResultatAppel> {
  const modele = modeleConfigure();
  /*
   * ⚠️ GARDE D'EXÉCUTION — RÉSERVE R-2. Le type rend `avantEnvoi`
   * obligatoire, mais un type ne protège que le code compilé. Sans
   * rendez-vous de marquage, rien n'est construit ni envoyé.
   */
  if (typeof demande.avantEnvoi !== "function") {
    console.error("[AnalysePhoto] appel refusé : aucun marquage préalable fourni.");
    return { ok: false, code: "appel_non_emis", modele, usage: null, detailsRefus: null };
  }
  const cle = process.env.ANTHROPIC_API_KEY;
  if (cle === undefined || cle.trim() === "") {
    // ⚠️ La clé n'est ni journalisée, ni renvoyée, ni mesurée en longueur.
    console.error("[AnalysePhoto] ANTHROPIC_API_KEY absente : aucun appel tenté.");
    return { ok: false, code: "configuration_absente", modele, usage: null, detailsRefus: null };
  }

  const executer = demande.fetchImpl ?? fetch;
  const horloge = new AbortController();
  const minuteur = setTimeout(() => horloge.abort(), DELAI_MAX_MS);

  try {
    /*
     * ⚠️ LE CORPS EST SÉRIALISÉ AVANT LE RENDEZ-VOUS — CORRECTION B-03. Un
     * base64 de plusieurs mégaoctets passé à `JSON.stringify` n'est pas
     * gratuit : le faire après le marquage allongerait d'autant la fenêtre
     * pendant laquelle un appel est compté sans être parti.
     */
    const corps = JSON.stringify({
        model: modele,
        max_tokens: JETONS_SORTIE_MAX,
        system: CONSIGNE_SYSTEME,
        messages: [
          {
            role: "user",
            content: [
              {
                type: "image",
                source: {
                  type: "base64",
                  media_type: demande.mime,
                  data: demande.imageBase64,
                },
              },
              { type: "text", text: "Analyse ce repas." },
            ],
          },
        ],
    });

    /*
     * ⚠️ LE MARQUAGE A LIEU ICI, ET NULLE PART AILLEURS. Tout est prêt : il ne
     * reste que l'invocation de `fetch`. Un refus (plafond technique atteint,
     * ou marquage impossible) arrête tout AVANT que quoi que ce soit ne parte.
     */
    {
      let autorise: unknown;
      try {
        autorise = await demande.avantEnvoi();
      } catch {
        /*
         * ⚠️ UNE EXCEPTION ICI N'EST PAS UNE PANNE FOURNISSEUR, et la
         * distinction n'est pas cosmétique : `fournisseur_indisponible` vaut
         * `inconnu`, donc `uncertain`, donc un repas bloqué que seul le
         * serveur peut libérer, sur preuve (l'abandon par l'élève n'existe
         * plus depuis le 12/12/2026). Or rien n'est parti : `fetch` n'a pas
         * encore été invoqué. Le code honnête est `appel_non_emis`, qui vaut
         * `non_emis` et libère le repas.
         *
         * ⚠️ LE COMPTEUR TECHNIQUE, LUI, A PEUT-ÊTRE ÉTÉ CONSOMMÉ : si la
         * transaction de marquage a été validée puis la réponse perdue, le
         * booléen `appel_emis` est posé. On l'assume, c'est le sens
         * conservateur : surcompter coûte une tentative à l'élève,
         * sous-compter coûte de l'argent à SETH sans borne.
         */
        console.error("[AnalysePhoto] marquage impossible : aucun appel émis.");
        return { ok: false, code: "appel_non_emis", modele, usage: null, detailsRefus: null };
      }
      // ⚠️ `true` STRICT — réserve R-2 : `1`, `"oui"` ou un objet n'autorisent rien.
      if (autorise !== true) {
        return { ok: false, code: "appel_non_emis", modele, usage: null, detailsRefus: null };
      }
    }

    const reponse = await executer(POINT_ENTREE, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${cle}`,
        "anthropic-version": VERSION_API,
      },
      body: corps,
      /*
       * ⚠️ LES DEUX SIGNAUX SONT COMPOSÉS — CORRECTION A-P3-11. La rédaction
       * précédente écrivait `demande.signal ?? horloge.signal` : dès qu'un
       * appelant fournissait son propre signal, le minuteur de 45 s avortait
       * un contrôleur qui n'était plus attaché au `fetch`, et le délai
       * maximal disparaissait sans bruit. `AbortSignal.any` respecte les deux.
       */
      signal:
        demande.signal === undefined
          ? horloge.signal
          : AbortSignal.any([demande.signal, horloge.signal]),
    });

    const brut: unknown = reponse.ok ? await reponse.json().catch(() => null) : null;
    const interpretation = interpreterReponseFournisseur(reponse.status, brut);
    if (!reponse.ok) {
      // ⚠️ LE CORPS D'ERREUR DU FOURNISSEUR N'EST PAS RELAYÉ. Il peut contenir
      // des détails d'implémentation ; l'écran n'a besoin que du code.
      console.error(`[AnalysePhoto] fournisseur HTTP ${reponse.status}`);
    }
    if (!interpretation.ok) {
      return {
        ok: false,
        code: interpretation.code,
        modele,
        usage: interpretation.usage,
        detailsRefus: interpretation.detailsRefus,
      };
    }
    return { ok: true, analyse: interpretation.analyse, modele, usage: interpretation.usage };
  } catch (erreur) {
    const nom = erreur instanceof Error ? erreur.name : "";
    const code = classerErreurReseau(nom);
    if (code === "fournisseur_indisponible") {
      console.error("[AnalysePhoto] échec réseau vers le fournisseur");
    }
    return { ok: false, code, modele, usage: null, detailsRefus: null };
  } finally {
    clearTimeout(minuteur);
  }
}

