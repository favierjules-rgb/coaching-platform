import {
  analysePhotoSchema,
  type AnalysePhoto,
  type CodeEchecAnalyse,
} from "@/lib/nutrition/analyse-photo-contrat";

/**
 * ════════════════════════════════════════════════════════════════════════════
 * P3 — LE CONTRAT DU FOURNISSEUR, SA PART PURE
 * ════════════════════════════════════════════════════════════════════════════
 * ⚠️ SÉPARÉ DE `lib/anthropic/analyse-photo.ts` PARCE QUE CELUI-CI PORTE
 * `server-only`, ET QU'UN TEST NE PEUT PAS L'IMPORTER. `server-only` lève à
 * l'import hors d'un composant serveur : les 20 contrôles de P3 n'auraient
 * pas pu vérifier l'extraction du JSON, le calcul de coût ni la formule de
 * jetons visuels. Même division que `droit-analyse.ts` (pur) face à
 * `supabase/analyses-photo.ts` (serveur).
 *
 * Ce module ne fait AUCUN appel réseau. Il décrit, extrait et chiffre.
 *
 * ════════════════════════════════════════════════════════════════════════════
 * CE QUI A ÉTÉ VÉRIFIÉ SUR LA DOCUMENTATION, LE 08/12/2026
 * ════════════════════════════════════════════════════════════════════════════
 *   · identifiants de modèles   `claude-sonnet-5-5`, `claude-haiku-5-5`
 *   · tarifs                    Sonnet 5.5 : 2 $ / 10 $ par MTok ;
 *                               Haiku 5.5 : « à partir de » 0,10 $ / 0,50 $
 *   · jetons visuels            ⌈largeur / 28⌉ × ⌈hauteur / 28⌉
 *   · usage renvoyé             `usage.input_tokens`, `usage.output_tokens`
 *   · arrêt                     `stop_reason`, `"max_tokens"` si coupé
 *
 * ════════════════════════════════════════════════════════════════════════════
 * AJOUTÉ LE 12/12/2026 — RÉSERVE R-1 DE L'AUDIT INDÉPENDANT FINAL
 * ════════════════════════════════════════════════════════════════════════════
 * Relevé sur « Refusals and fallback » (platform.claude.com) :
 *   · un refus est une réponse HTTP 200 avec `stop_reason: "refusal"` ;
 *   · elle porte `stop_details` : `type` (`"refusal"`), `category`
 *     (`"cyber"`, `"cryptanalysis"`, `"bio"`, `"frontier_llm"`,
 *     `"reasoning_extraction"`, `"general_harms"` ou `null`) et
 *     `explanation` (texte « non stable », à afficher, pas à analyser) ;
 *   · `usage` est fourni même en cas de refus ;
 *   · facturation : voir `modele_refus` dans le contrat. Elle dépend de la
 *     catégorie et du moment du refus, et peut changer : SETH n'en déduit rien.
 */

/* ═════════════════════ CONFIGURATION ═════════════════════ */

/**
 * Les modèles comparables, par leur identifiant d'API RÉEL.
 *
 * ⚠️ IDENTIFIANTS RELEVÉS SUR LA DOCUMENTATION LE 08/12/2026, PAS DÉDUITS.
 * `claude-sonnet-5-5` et `claude-haiku-5-5` sont les deux modèles « Latest »
 * de leur gamme, tous deux acceptant l'image en entrée.
 */
export const MODELES_ANALYSE = ["claude-sonnet-5-5", "claude-haiku-5-5"] as const;
export type ModeleAnalyse = (typeof MODELES_ANALYSE)[number];

const MODELES = {
  "claude-sonnet-5-5": true,
  "claude-haiku-5-5": true,
} satisfies Record<ModeleAnalyse, true>;

export function estModeleAnalyse(valeur: string): valeur is ModeleAnalyse {
  return Object.prototype.hasOwnProperty.call(MODELES, valeur);
}

export const MODELE_PAR_DEFAUT: ModeleAnalyse = "claude-sonnet-5-5";

/**
 * Le modèle retenu, depuis l'environnement.
 *
 * ⚠️ UNE VALEUR INCONNUE NE PASSE PAS SILENCIEUSEMENT. Une faute de frappe
 * dans `ANTHROPIC_MODEL_ANALYSE_PHOTO` ferait échouer chaque appel en 404
 * côté fournisseur, après avoir ouvert un droit P1. On refuse donc avant, et
 * on le journalise.
 */
export function modeleConfigure(): ModeleAnalyse {
  const brut = process.env.ANTHROPIC_MODEL_ANALYSE_PHOTO;
  if (brut === undefined || brut.trim() === "") return MODELE_PAR_DEFAUT;
  const valeur = brut.trim();
  if (!estModeleAnalyse(valeur)) {
    console.error(
      `[AnalysePhoto] ANTHROPIC_MODEL_ANALYSE_PHOTO inconnu — repli sur ${MODELE_PAR_DEFAUT}.`,
    );
    return MODELE_PAR_DEFAUT;
  }
  return valeur;
}

/** 45 s : au-delà, l'élève a déjà rangé son téléphone. */
export const DELAI_MAX_MS = 45_000;

/** Assez pour trente aliments décrits ; borne le coût de sortie. */
export const JETONS_SORTIE_MAX = 2_000;


/* ═════════════════════ LA CONSIGNE ═════════════════════ */

/**
 * ⚠️ LA CONSIGNE INTERDIT EXPLICITEMENT D'INVENTER, ET C'EST SA RAISON
 * D'ÊTRE. Un modèle à qui l'on demande « liste les aliments » en liste
 * toujours, même sur une photo floue. On lui donne donc le droit de rendre un
 * tableau vide, et on le lui répète.
 *
 * ⚠️ AUCUN IDENTIFIANT N'EST DEMANDÉ. Le modèle ne sait rien du catalogue
 * SETH ; lui demander un `food_id` reviendrait à lui demander d'inventer.
 */
export const CONSIGNE_SYSTEME = [
  "Tu analyses la photo d'un repas pour une application de nutrition.",
  "",
  "Tu réponds UNIQUEMENT par un objet JSON, sans texte avant ni après, sans bloc de code.",
  "",
  "Forme exacte attendue :",
  '{"aliments":[{"libelle":"","ingredients":[],"preparation":"","quantite":0,"unite":"g",',
  '"certitude":"sure","proteinesPour100":0,"glucidesPour100":0,"lipidesPour100":0}],',
  '"incertitudes":[]}',
  "",
  "Règles impératives :",
  "- `libelle` : le nom courant en français, au singulier, sans marque commerciale.",
  "- `ingredients` : les composants distincts quand le plat est composé, sinon un tableau vide.",
  "- `preparation` : la cuisson ou la préparation SI elle est reconnaissable, sinon une chaîne vide.",
  "- `quantite` : l'estimation du poids ou du volume visible. `unite` vaut g, ml ou piece.",
  "- `certitude` vaut sure, probable ou incertaine. Emploie incertaine dès que tu hésites.",
  "- Les trois macronutriments sont donnés POUR 100 g ou 100 ml, jamais pour la portion.",
  "- Ne donne AUCUNE valeur énergétique : les calories sont calculées par l'application.",
  "- N'invente AUCUN identifiant, AUCUN code, AUCUNE référence de base de données.",
  "- Si la photo ne permet pas de reconnaître un aliment, ne le devine pas : rends",
  "  `aliments` vide et explique pourquoi dans `incertitudes`.",
  "- Si tu reconnais le plat mais pas la quantité, emploie certitude incertaine.",
  "- `incertitudes` : des phrases courtes en français, destinées à l'utilisateur.",
].join("\n");

/* ═════════════════════ L'USAGE ═════════════════════ */

export interface UsageJetons {
  readonly jetonsEntree: number;
  readonly jetonsSortie: number;
}

/* ═════════════════════ LECTURE DE LA RÉPONSE ═════════════════════ */

export function lireUsage(brut: object): UsageJetons {
  const usage = (brut as { usage?: unknown }).usage;
  if (usage === null || typeof usage !== "object") {
    return { jetonsEntree: 0, jetonsSortie: 0 };
  }
  const entree = (usage as { input_tokens?: unknown }).input_tokens;
  const sortie = (usage as { output_tokens?: unknown }).output_tokens;
  return {
    jetonsEntree: typeof entree === "number" && Number.isFinite(entree) ? entree : 0,
    jetonsSortie: typeof sortie === "number" && Number.isFinite(sortie) ? sortie : 0,
  };
}

/**
 * Les détails d'un refus du modèle, tels que le fournisseur les rend dans
 * `stop_details` — conservés pour l'audit, jamais interprétés.
 *
 * ⚠️ LISTE NOMMÉE DE TROIS CHAMPS, PAS UNE COPIE DE L'OBJET. `stop_details`
 * peut aussi porter `fallback_credit_token`, un jeton de crédit utilisable
 * pour une relance : il n'est NI lu NI conservé — SETH ne relance jamais un
 * refus, et un jeton n'a rien à faire dans une ligne lisible par l'élève.
 * `recommended_model` n'est pas lu non plus : SETH ne bascule pas de modèle.
 */
export interface DetailsRefus {
  /** `stop_details.type` — `"refusal"` dans la documentation. */
  readonly type: string | null;
  /** `stop_details.category` — `null` est une valeur documentée et normale. */
  readonly categorie: string | null;
  /** `stop_details.explanation`, bornée à `EXPLICATION_REFUS_MAX` caractères. */
  readonly explication: string | null;
}

/** Une explication est une phrase ; 1 000 caractères suffisent largement. */
export const EXPLICATION_REFUS_MAX = 1_000;

/** `stop_details` d'une réponse, ou `null` s'il est absent ou n'est pas un objet. */
export function lireDetailsRefus(brut: object): DetailsRefus | null {
  const details = (brut as { stop_details?: unknown }).stop_details;
  if (details === null || typeof details !== "object" || Array.isArray(details)) return null;
  const champ = (nom: "type" | "category" | "explanation"): string | null => {
    const valeur = (details as Record<string, unknown>)[nom];
    return typeof valeur === "string" ? valeur : null;
  };
  const explication = champ("explanation");
  return {
    type: champ("type"),
    categorie: champ("category"),
    explication: explication === null ? null : explication.slice(0, EXPLICATION_REFUS_MAX),
  };
}

/**
 * La forme écrite dans `meal_photo_analyses.details_refus`.
 *
 * ⚠️ LES CLÉS SONT CELLES DU FOURNISSEUR (`type`, `category`, `explanation`),
 * à dessein : c'est une trace d'audit, elle doit se comparer telle quelle à
 * la documentation et au support du fournisseur.
 */
export function detailsRefusJsonb(details: DetailsRefus): {
  type: string | null;
  category: string | null;
  explanation: string | null;
} {
  return { type: details.type, category: details.categorie, explanation: details.explication };
}

export function lireStopReason(brut: object): string | null {
  const valeur = (brut as { stop_reason?: unknown }).stop_reason;
  return typeof valeur === "string" ? valeur : null;
}

/**
 * Le premier bloc de texte de la réponse.
 *
 * ⚠️ `content` EST UN TABLEAU DE BLOCS, pas une chaîne. Lire `content` comme
 * du texte donnerait « [object Object] » et un échec incompréhensible.
 */
export function lireTexte(brut: object): string | null {
  const contenu = (brut as { content?: unknown }).content;
  if (!Array.isArray(contenu)) return null;
  for (const bloc of contenu) {
    if (bloc === null || typeof bloc !== "object") continue;
    const type = (bloc as { type?: unknown }).type;
    const texte = (bloc as { text?: unknown }).text;
    if (type === "text" && typeof texte === "string") return texte;
  }
  return null;
}

/**
 * Extrait et valide l'analyse depuis le texte rendu.
 *
 * ⚠️ UN MODÈLE ENCADRE PARFOIS SON JSON D'UN BLOC ```json, malgré la
 * consigne. On retire cet enrobage AVANT de parser, plutôt que de compter
 * sur l'obéissance : c'est un échec constaté chez tous les fournisseurs.
 * En revanche on ne « répare » rien d'autre — un JSON réellement invalide
 * reste un échec nommé.
 */
export function extraireAnalyse(texte: string): AnalysePhoto | null {
  const nettoye = texte
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/, "")
    .trim();

  let objet: unknown;
  try {
    objet = JSON.parse(nettoye);
  } catch {
    return null;
  }
  const verdict = analysePhotoSchema.safeParse(objet);
  return verdict.success ? verdict.data : null;
}

/* ═════════════════════ LE COÛT ═════════════════════ */

/**
 * Tarifs relevés sur la documentation le 08/12/2026, en dollars par million
 * de jetons.
 *
 * ⚠️ LE TARIF HAIKU EST ÉCRIT « À PARTIR DE » SUR LA DOCUMENTATION, pas comme
 * un prix unique. L'estimation le concernant est donc un MINORANT, et le dire
 * fait partie du résultat : annoncer un coût ferme serait une invention.
 */
export const TARIFS_USD_PAR_MTOK = {
  "claude-sonnet-5-5": { entree: 2, sortie: 10, ferme: true },
  "claude-haiku-5-5": { entree: 0.1, sortie: 0.5, ferme: false },
} satisfies Record<ModeleAnalyse, { entree: number; sortie: number; ferme: boolean }>;

export interface CoutEstime {
  readonly usd: number;
  /** Faux quand le tarif publié est un « à partir de » : la valeur minore. */
  readonly ferme: boolean;
}

export function coutEstime(modele: ModeleAnalyse, usage: UsageJetons): CoutEstime {
  const tarif = TARIFS_USD_PAR_MTOK[modele];
  const usd =
    (usage.jetonsEntree / 1_000_000) * tarif.entree +
    (usage.jetonsSortie / 1_000_000) * tarif.sortie;
  return { usd, ferme: tarif.ferme };
}

/**
 * Jetons visuels d'une image, par la formule documentée.
 *
 * ⚠️ `⌈largeur / 28⌉ × ⌈hauteur / 28⌉`, RELEVÉE SUR LA DOCUMENTATION, pas
 * estimée. Pour 1080 × 1440 — la mesure réelle relevée sur l'iPhone de Jules
 * — cela donne 39 × 52 = 2 028 jetons visuels.
 */
export function jetonsVisuels(largeur: number, hauteur: number): number {
  return Math.ceil(largeur / 28) * Math.ceil(hauteur / 28);
}

/* ═════════════════════ CLASSER CE QUI REVIENT ═════════════════════ */

/**
 * ⚠️ CES DEUX FONCTIONS SONT ICI, ET PAS DANS LE MODULE D'APPEL, POUR ÊTRE
 * TESTABLES. Le module d'appel porte `server-only`, dont le paquet LÈVE à
 * l'import hors d'un rendu serveur : une suite de tests ne peut pas
 * l'importer. Laisser la classification là-bas aurait rendu invérifiables le
 * délai dépassé, la panne fournisseur et la réponse illisible — soit trois
 * des vingt contrôles exigés. Le module d'appel ne garde donc que le `fetch`.
 */

/** Le code d'échec correspondant à une exception de `fetch`. */
export function classerErreurReseau(nomErreur: string): CodeEchecAnalyse {
  if (nomErreur === "AbortError" || nomErreur === "TimeoutError") {
    return "fournisseur_delai_depasse";
  }
  return "fournisseur_indisponible";
}

/**
 * Les rejets HTTP 4xx tenus pour CERTAINS : la requête a été refusée avant
 * tout traitement par le modèle — 13/12/2026.
 *
 * ⚠️ LISTE NOMMÉE, PAS UNE RÈGLE SUR TOUS LES 4xx. Relevé sur « Claude API
 * errors » (platform.claude.com, 13/12/2026) :
 *   · 400 `invalid_request_error` — format ou contenu invalide, ou plafond de
 *     dépense atteint ;
 *   · 401 `authentication_error`, 402 `billing_error`,
 *     403 `permission_error` — la requête n'est pas autorisée ;
 *   · 404 `not_found_error` — la ressource (modèle) n'existe pas ;
 *   · 413 `request_too_large` — corps refusé pour sa taille.
 * La page ne dit RIEN de la facturation d'une erreur : « non facturé » reste
 * une hypothèse (à confirmer). Elle repose sur la nature du rejet (aucun
 * travail du modèle possible), pas sur un texte.
 *
 * Hors liste, et donc INCERTAINS :
 *   · 408 — délai dépassé ; la page ne le cite que dans la logique de relance
 *     des SDK. Sémantique voisine du 504 `timeout_error` : l'appel a pu
 *     commencer → `fournisseur_delai_depasse` ;
 *   · 409 `conflict_error` — « conflit avec l'état courant d'une ressource ».
 *     Rien n'établit qu'une création de message en conflit n'a pas été
 *     traitée → `fournisseur_etat_inconnu` ;
 *   · tout autre 4xx non documenté (422, 451…) → `fournisseur_etat_inconnu`.
 * Dans tous ces cas la tentative est déjà comptée au registre technique.
 */
export const REFUS_CERTAINS_4XX = [400, 401, 402, 403, 404, 413] as const;
export type RefusCertain4xx = (typeof REFUS_CERTAINS_4XX)[number];

const REFUS_CERTAINS = {
  400: true,
  401: true,
  402: true,
  403: true,
  404: true,
  413: true,
} satisfies Record<RefusCertain4xx, true>;

export function estRefusCertain4xx(statutHttp: number): statutHttp is RefusCertain4xx {
  return Object.prototype.hasOwnProperty.call(REFUS_CERTAINS, statutHttp);
}

export type InterpretationReponse =
  | { readonly ok: true; readonly analyse: AnalysePhoto; readonly usage: UsageJetons }
  | {
      readonly ok: false;
      readonly code: CodeEchecAnalyse;
      readonly usage: UsageJetons | null;
      /** Renseigné seulement pour `modele_refus`, et seulement si `stop_details` est lisible. */
      readonly detailsRefus: DetailsRefus | null;
    };

/**
 * Interprète une réponse du fournisseur, sans réseau.
 *
 * L'ordre compte : un corps illisible se constate avant l'usage, une sortie
 * coupée avant le parsage — un JSON tronqué serait toujours invalide, et
 * `reponse_non_conforme` ne dirait pas la vraie cause.
 */
export function interpreterReponseFournisseur(
  statutHttp: number,
  corps: unknown,
): InterpretationReponse {
  /*
   * ⚠️ LE CODE HTTP EST LU, PAS SEULEMENT SON SUCCÈS — CORRECTION ISSUE DE
   * L'AUDIT. La première rédaction recevait un booléen : un 429 et un 503
   * donnaient le même `fournisseur_indisponible`, donc la même conclusion sur
   * la facturation. Or ce n'est pas la même chose :
   *   · 429 et 4xx nommés (`REFUS_CERTAINS_4XX`) — la requête est REJETÉE :
   *                   l'échec est certain, et on SUPPOSE que rien n'est
   *                   facturé (hypothèse non établie par la documentation
   *                   consultée, « à confirmer ») ; 408, 409 et les autres 4xx
   *                   sont incertains depuis le 13/12/2026 ;
   *   · 5xx          — le fournisseur a reçu la requête et est tombé : le
   *                   modèle a pu tourner, l'issue est INCONNUE.
   * `statutPourEchec` traduit ensuite ces codes en `failed` ou `uncertain`.
   */
  if (statutHttp === 429) {
    return { ok: false, code: "fournisseur_cadence", usage: null, detailsRefus: null };
  }
  /*
   * ⚠️ PLUS AUCUNE RÈGLE SUR « TOUS LES 4xx » — 13/12/2026. Seuls les rejets
   * nommés dans `REFUS_CERTAINS_4XX` libèrent le repas. 408 est un délai,
   * 409 et les 4xx non documentés sont d'issue inconnue : état prudent.
   */
  if (statutHttp === 408) {
    return { ok: false, code: "fournisseur_delai_depasse", usage: null, detailsRefus: null };
  }
  if (estRefusCertain4xx(statutHttp)) {
    return { ok: false, code: "fournisseur_refus", usage: null, detailsRefus: null };
  }
  if (statutHttp >= 400 && statutHttp < 500) {
    return { ok: false, code: "fournisseur_etat_inconnu", usage: null, detailsRefus: null };
  }
  if (statutHttp >= 500) {
    return { ok: false, code: "fournisseur_indisponible", usage: null, detailsRefus: null };
  }
  if (corps === null || typeof corps !== "object") {
    return { ok: false, code: "reponse_illisible", usage: null, detailsRefus: null };
  }
  const usage = lireUsage(corps);
  const arret = lireStopReason(corps);
  if (arret === "max_tokens") {
    return { ok: false, code: "reponse_interrompue", usage, detailsRefus: null };
  }
  /*
   * ⚠️ `refusal` ET `pause_turn` SONT NOMMÉS — CORRECTION A-P3-14. Ils
   * tombaient auparavant en `reponse_illisible` ou `reponse_non_conforme`,
   * si bien que `error_code` ne distinguait pas « le modèle a refusé » de
   * « le modèle a mal répondu ». Le message rendu à l'élève n'était pas le
   * bon, et le diagnostic était aveugle.
   *
   * ⚠️ ET LE REFUS DU MODÈLE A SON PROPRE CODE — 12/12/2026, RÉSERVE R-1. Il
   * rendait `fournisseur_refus`, le code des rejets HTTP 4xx, donc
   * `refus_certain`, donc `failed` : le repas était libéré et une relance
   * possible, alors que ce refus peut être facturé. `modele_refus` vaut
   * `inconnu` : la tentative passe à `uncertain`, le repas reste bloqué.
   * `usage` ET `stop_details` sont rendus pour être conservés.
   */
  if (arret === "refusal") {
    return { ok: false, code: "modele_refus", usage, detailsRefus: lireDetailsRefus(corps) };
  }
  if (arret === "pause_turn") {
    return { ok: false, code: "reponse_interrompue", usage, detailsRefus: null };
  }
  const texte = lireTexte(corps);
  if (texte === null) {
    return { ok: false, code: "reponse_illisible", usage, detailsRefus: null };
  }
  const analyse = extraireAnalyse(texte);
  if (analyse === null) {
    return { ok: false, code: "reponse_non_conforme", usage, detailsRefus: null };
  }
  return { ok: true, analyse, usage };
}
