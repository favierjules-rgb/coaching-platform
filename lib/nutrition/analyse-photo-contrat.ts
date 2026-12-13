import { z } from "zod";

/**
 * ════════════════════════════════════════════════════════════════════════════
 * P3 — LE CONTRAT DE SORTIE DU MODÈLE, ET CE QU'IL N'A PAS LE DROIT DE DIRE
 * ════════════════════════════════════════════════════════════════════════════
 * Module PUR : ni `fetch`, ni Supabase, ni `server-only`. Il décrit ce que le
 * modèle doit rendre, et il le vérifie. Testable sans réseau, et c'est
 * délibéré — les 20 contrôles de P3 s'appuient dessus.
 *
 * ⚠️ LE MODÈLE NE RENVOIE AUCUN IDENTIFIANT SUPABASE, ET LE SCHÉMA LE REFUSE.
 * Un `food_id` inventé par un modèle de langage serait accepté par PostgREST
 * si la ligne existait par hasard : l'élève se verrait attribuer un aliment
 * qui n'est pas le sien. Le schéma est donc `.strict()` et ne déclare AUCUN
 * champ d'identifiant. Toute clé inconnue est rejetée — y compris `food_id`,
 * `id` ou `product_id` qu'un modèle bavard ajouterait de lui-même.
 *
 * ⚠️ LE MODÈLE NE DÉCIDE PAS LES CALORIES. Il n'y a pas de champ `kcal` ici,
 * et ce n'est pas un oubli : SETH reste la source de vérité énergétique
 * (`caloriesDepuisMacros`). Un modèle qui annonce « 650 kcal » et des macros
 * qui en donnent 520 serait incohérent sans qu'on sache laquelle croire.
 */

/** Unités que le modèle peut employer. Liste NOMMÉE. */
export const UNITES_ANALYSE = ["g", "ml", "piece"] as const;
export type UniteAnalyse = (typeof UNITES_ANALYSE)[number];

/**
 * Le degré de certitude du modèle sur UN aliment. Liste NOMMÉE, jamais un
 * pourcentage : un modèle de langage ne calibre pas une probabilité, et
 * afficher « 73 % » donnerait une précision que rien ne soutient.
 */
export const CERTITUDES = ["sure", "probable", "incertaine"] as const;
export type Certitude = (typeof CERTITUDES)[number];

const CERTITUDES_CONNUES = {
  sure: true,
  probable: true,
  incertaine: true,
} satisfies Record<Certitude, true>;

export function estCertitude(valeur: string): valeur is Certitude {
  return Object.prototype.hasOwnProperty.call(CERTITUDES_CONNUES, valeur);
}

/**
 * ⚠️ BORNES VOLONTAIREMENT LARGES MAIS FINIES. Elles ne jugent pas la
 * plausibilité nutritionnelle — c'est le rôle du catalogue — elles bloquent
 * l'absurde et les valeurs non finies qui casseraient un calcul en aval :
 * 12 kg dans une assiette, ou 400 g de lipides pour 100 g d'aliment.
 */
export const QUANTITE_MAX = 5000;
export const MACRO_MAX_POUR_100 = 100;

const nombreFini = z.number().finite();

/** Un aliment vu sur la photo, tel que le modèle le décrit. */
export const alimentVuSchema = z
  .object({
    /** Le nom en français, tel qu'on le dirait à voix haute. */
    libelle: z.string().trim().min(1).max(120),
    /**
     * Les ingrédients distincts quand le plat est composé. Vide pour un
     * aliment simple. Sert à la résolution catalogue, jamais au calcul.
     */
    ingredients: z.array(z.string().trim().min(1).max(120)).max(20).default([]),
    /** Cuisson ou préparation reconnaissable, sinon chaîne vide. */
    preparation: z.string().trim().max(80).default(""),
    quantite: nombreFini.positive().max(QUANTITE_MAX),
    unite: z.enum(UNITES_ANALYSE),
    certitude: z.enum(CERTITUDES),
    /**
     * Macros POUR 100 g/ml, jamais pour la portion. Même convention que
     * `food_catalog.protein_per_100` : une seule convention dans tout le
     * projet, sinon une conversion oubliée fait un facteur dix.
     */
    proteinesPour100: nombreFini.min(0).max(MACRO_MAX_POUR_100),
    glucidesPour100: nombreFini.min(0).max(MACRO_MAX_POUR_100),
    lipidesPour100: nombreFini.min(0).max(MACRO_MAX_POUR_100),
  })
  .strict();

export type AlimentVu = z.infer<typeof alimentVuSchema>;

/** La réponse complète attendue du modèle. */
export const analysePhotoSchema = z
  .object({
    /**
     * ⚠️ PEUT ÊTRE VIDE, ET C'EST UNE RÉPONSE VALIDE. Une photo floue, un
     * cadrage raté, une assiette vide : le modèle doit pouvoir dire « je ne
     * reconnais rien » au lieu d'inventer. Un tableau vide se traduit par
     * l'état « aucun aliment reconnu » côté écran, pas par une erreur.
     */
    aliments: z.array(alimentVuSchema).max(30),
    /**
     * Ce dont le modèle n'est pas sûr, en français, pour l'élève. Jamais un
     * message technique.
     */
    incertitudes: z.array(z.string().trim().min(1).max(300)).max(10).default([]),
  })
  .strict();

export type AnalysePhoto = z.infer<typeof analysePhotoSchema>;

/* ═════════════════════ LE CALCUL, CÔTÉ SETH ═════════════════════ */

/**
 * ⚠️ 4 / 4 / 9, ET SETH SEUL. Les facteurs d'Atwater sont appliqués ici et
 * nulle part ailleurs : aucune valeur énergétique venue du modèle n'est
 * reprise, parce qu'il n'en renvoie pas.
 */
export const KCAL_PAR_G_PROTEINE = 4;
export const KCAL_PAR_G_GLUCIDE = 4;
export const KCAL_PAR_G_LIPIDE = 9;

export function caloriesDepuisMacros(
  proteines: number,
  glucides: number,
  lipides: number,
): number {
  return (
    proteines * KCAL_PAR_G_PROTEINE +
    glucides * KCAL_PAR_G_GLUCIDE +
    lipides * KCAL_PAR_G_LIPIDE
  );
}

/**
 * Macros de la PORTION, depuis des macros pour 100 et une quantité.
 *
 * ⚠️ `piece` NE SE CONVERTIT PAS ICI. Une pièce n'a de poids que si le
 * catalogue le dit (`food_catalog.piece_weight_g`) : convertir au hasard
 * ferait d'un œuf 100 g. Cette fonction exige donc des grammes ou des
 * millilitres, et la résolution fournit le poids avant de l'appeler.
 */
export function macrosDeLaPortion(
  pour100: { readonly proteines: number; readonly glucides: number; readonly lipides: number },
  quantiteEnGrammesOuMl: number,
): { readonly proteines: number; readonly glucides: number; readonly lipides: number } {
  const facteur = quantiteEnGrammesOuMl / 100;
  return {
    proteines: pour100.proteines * facteur,
    glucides: pour100.glucides * facteur,
    lipides: pour100.lipides * facteur,
  };
}

/**
 * Arrondi d'affichage, à une décimale pour les macros.
 *
 * ⚠️ ARRONDIR À L'AFFICHAGE, PAS AU CALCUL. Arrondir chaque aliment avant de
 * sommer déplace le total : dix aliments arrondis à 0,5 g près peuvent faire
 * 5 g d'écart. Les macros entrent donc entières dans la somme, et l'arrondi
 * vient en dernier.
 */
export function arrondirMacro(valeur: number): number {
  return Math.round(valeur * 10) / 10;
}

/** Les kcal s'affichent entières : une demi-calorie n'a aucun sens pratique. */
export function arrondirCalories(valeur: number): number {
  return Math.round(valeur);
}

/* ═════════════════════ LES REFUS, NOMMÉS ═════════════════════ */

/**
 * Pourquoi une analyse n'a pas pu aboutir. Liste NOMMÉE, épuisée au
 * compilateur. Ces codes sont ceux écrits dans
 * `meal_photo_analyses.error_code` par `cloturer_analyse_photo`.
 */
export const CODES_ECHEC_ANALYSE = [
  "image_invalide",
  "image_trop_lourde",
  "dimensions_invalides",
  "fournisseur_indisponible",
  /** Délai dépassé : minuteur de 45 s, ou HTTP 408 depuis le 13/12/2026. */
  "fournisseur_delai_depasse",
  "reponse_illisible",
  "reponse_non_conforme",
  "reponse_interrompue",
  "configuration_absente",
  /* ── Ajoutés le 09/12/2026, corrections A-P3-02, A-P3-05 et A-P3-14 ── */
  /** L'image ne contient pas ce que le client a déclaré (octets inspectés). */
  "image_incoherente",
  /**
   * Le fournisseur a rejeté la REQUÊTE : HTTP 4xx nommé dans
   * `REFUS_CERTAINS_4XX` (400, 401, 402, 403, 404, 413) depuis le 13/12/2026 ;
   * avant, tout 4xx autre que 429.
   *
   * ⚠️ RESTREINT LE 12/12/2026 (réserve R-1 de l'audit indépendant final).
   * Ce code couvrait aussi le refus du MODÈLE sur une réponse HTTP 200
   * (`stop_reason = refusal`), classé à tort comme non facturé. Ce cas a
   * désormais son propre code, `modele_refus`. « 4xx non facturé » reste une
   * hypothèse : aucune page de la documentation consultée ne l'établit.
   */
  "fournisseur_refus",
  /** Le fournisseur a refusé la cadence : HTTP 429. Rejet certain ; « non facturé » est supposé, à confirmer. */
  "fournisseur_cadence",
  /** Reprise d'orpheline : la requête n'était PAS partie. Échec certain. */
  "appel_non_emis",
  /**
   * La requête était partie, issue inconnue : reprise d'orpheline, exception
   * après marquage — et, depuis le 13/12/2026, réponse HTTP 409 ou 4xx que la
   * documentation du fournisseur ne range pas parmi les rejets avant
   * traitement (voir `interpreterReponseFournisseur`).
   */
  "fournisseur_etat_inconnu",
  /**
   * Une tentative incertaine résolue PAR LE SERVEUR, sur preuve que l'appel
   * n'était pas parti (`appel_emis = false`) — 12/12/2026. Remplace
   * `incertaine_abandonnee` : l'élève ne peut plus abandonner lui-même une
   * tentative incertaine.
   */
  "incertaine_resolue_non_emis",
  /**
   * Le MODÈLE a refusé : réponse HTTP 200 avec `stop_reason = "refusal"` —
   * 12/12/2026, réserve R-1 de l'audit indépendant final.
   *
   * ⚠️ CE REFUS PEUT ÊTRE FACTURÉ. Documentation relevée le 12/12/2026
   * (platform.claude.com, « Refusals and fallback ») : un refus avant toute
   * sortie est facturé pour les catégories `bio`, `frontier_llm` et
   * `reasoning_extraction`, pas pour les autres ni pour une catégorie `null` ;
   * un refus en cours de flux facture l'entrée et la sortie déjà émise ; et
   * « les catégories facturées peuvent changer ». SETH n'applique donc AUCUNE
   * règle de facturation : il conserve `usage` et `stop_details`, et traite
   * la tentative comme ayant pu être facturée.
   */
  "modele_refus",
] as const;
export type CodeEchecAnalyse = (typeof CODES_ECHEC_ANALYSE)[number];

const ECHECS = {
  image_invalide: true,
  image_trop_lourde: true,
  dimensions_invalides: true,
  fournisseur_indisponible: true,
  fournisseur_delai_depasse: true,
  reponse_illisible: true,
  reponse_non_conforme: true,
  reponse_interrompue: true,
  configuration_absente: true,
  image_incoherente: true,
  fournisseur_refus: true,
  fournisseur_cadence: true,
  appel_non_emis: true,
  fournisseur_etat_inconnu: true,
  incertaine_resolue_non_emis: true,
  modele_refus: true,
} satisfies Record<CodeEchecAnalyse, true>;

export function estCodeEchecAnalyse(valeur: string): valeur is CodeEchecAnalyse {
  return Object.prototype.hasOwnProperty.call(ECHECS, valeur);
}

/** Message destiné à l'élève. Aucun détail technique, aucun nom de fournisseur. */
export function messageEchecAnalyse(code: CodeEchecAnalyse): string {
  switch (code) {
    case "image_invalide":
      return "Cette image n'a pas pu être lue. Reprenez la photo.";
    case "image_trop_lourde":
      return "Cette image est trop lourde. Reprenez la photo.";
    case "dimensions_invalides":
      return "Les dimensions de cette image ne conviennent pas. Reprenez la photo.";
    case "fournisseur_indisponible":
      return "L'analyse est momentanément indisponible. Réessayez dans un instant.";
    case "fournisseur_delai_depasse":
      return "L'analyse a mis trop de temps. Réessayez.";
    case "reponse_illisible":
    case "reponse_non_conforme":
    case "reponse_interrompue":
      return "L'analyse n'a pas abouti. Réessayez.";
    case "configuration_absente":
      return "L'analyse n'est pas disponible pour le moment.";
    case "image_incoherente":
      return "Cette image ne correspond pas à ce qui était annoncé. Reprenez la photo.";
    case "fournisseur_refus":
      return "L'analyse de cette photo n'a pas été acceptée. Essayez une autre prise.";
    case "fournisseur_cadence":
      return "Trop d'analyses en même temps. Réessayez dans un instant.";
    case "appel_non_emis":
      return "L'analyse n'a pas pu être lancée. Vous pouvez réessayer.";
    case "fournisseur_etat_inconnu":
      return "Le résultat de cette analyse est inconnu. Vérifiez votre journal avant d'en relancer une.";
    case "incertaine_resolue_non_emis":
      return "Cette analyse n'était pas partie. Vous pouvez en relancer une.";
    case "modele_refus":
      return "L'analyse de cette photo a été refusée. Elle a pu être comptée : ce repas ne peut plus être analysé par photo. Ajoutez les aliments à la main.";
    default: {
      const jamais: never = code;
      return jamais;
    }
  }
}

/**
 * ⚠️ AUCUN DE CES ÉCHECS NE CONSOMME DÉFINITIVEMENT UN DROIT. P1 compte le
 * plafond sur `status in ('running', 'succeeded')` : une tentative passée à
 * `failed` sort du compte. L'élève peut donc réessayer — ce qui est la règle
 * voulue, un échec technique n'étant pas de sa faute. Le coût fournisseur,
 * lui, a pu être engagé : c'est pourquoi la clé d'idempotence existe.
 */
export const ECHEC_LIBERE_LE_DROIT = true;

/* ═════════════════════ CERTAIN, OU INCERTAIN ? ═════════════════════ */

/**
 * Ce que l'on sait de l'appel fournisseur derrière un code d'échec.
 *
 *   · `non_emis`        — la requête n'est jamais partie. Rien n'est facturé,
 *                         le repas est libéré, l'élève peut réessayer ;
 *   · `refus_certain`   — le fournisseur a REJETÉ la requête : HTTP 429 ou
 *                         4xx nommé (`REFUS_CERTAINS_4XX`). On suppose qu'aucun travail n'a été fait
 *                         ni facturé — hypothèse que la documentation
 *                         consultée n'établit pas (« à confirmer ») ;
 *   · `inconnu`         — la requête est partie et nous n'avons pas de réponse
 *                         exploitable. Elle a pu être traitée ET facturée.
 *
 * ⚠️ CORRIGÉ LE 12/12/2026 — RÉSERVE R-1 DE L'AUDIT INDÉPENDANT FINAL. La
 * rédaction précédente rangeait le « refus explicite » du modèle (HTTP 200,
 * `stop_reason = refusal`) dans `refus_certain` et affirmait que « rien ne
 * sera facturé pour lui ». C'était faux : la documentation du fournisseur
 * facture certains refus (voir `modele_refus`). Ce refus est désormais
 * `inconnu` : la tentative a consommé le plafond technique, le repas reste
 * bloqué, et aucune relance n'est proposée ni faite.
 *
 * ⚠️ C'EST CETTE FONCTION QUI CHOISIT ENTRE `failed` ET `uncertain`, et son
 * parti pris est assumé : au moindre doute, `inconnu`. Classer à tort un appel
 * perdu en « certain » rouvrirait le repas et ferait payer deux fois ; classer
 * à tort un appel non parti en « inconnu » bloque un repas que le serveur
 * libère sur preuve (`appel_emis = false`) — l'élève ne peut plus le faire
 * lui-même depuis le 12/12/2026. La seconde erreur se répare, la première se
 * facture.
 *
 * ⚠️ UNE RÉPONSE HTTP 5xx EST `inconnu`, PAS `refus_certain` : le fournisseur
 * a reçu la requête, et rien ne dit que le modèle n'a pas tourné avant la
 * panne. Seuls les refus 4xx NOMMÉS — requête rejetée avant tout travail —
 * sont certains ; 408, 409 et les 4xx non documentés sont `inconnu` depuis le
 * 13/12/2026.
 */
export type EtatFournisseur = "non_emis" | "refus_certain" | "inconnu";

export function etatFournisseur(code: CodeEchecAnalyse): EtatFournisseur {
  switch (code) {
    // Refusés par SETH, avant tout envoi.
    case "image_invalide":
    case "image_trop_lourde":
    case "dimensions_invalides":
    case "image_incoherente":
    case "configuration_absente":
    case "appel_non_emis":
    // Résolue par le serveur sur preuve : `appel_emis` était faux.
    case "incertaine_resolue_non_emis":
      return "non_emis";
    // Le fournisseur a REJETÉ la requête (HTTP 429 ou 4xx nommé).
    case "fournisseur_cadence":
    case "fournisseur_refus":
      return "refus_certain";
    // La requête est partie, l'issue n'est pas établie.
    case "fournisseur_indisponible":
    case "fournisseur_delai_depasse":
    case "reponse_illisible":
    case "reponse_non_conforme":
    case "reponse_interrompue":
    case "fournisseur_etat_inconnu":
    // Le MODÈLE a refusé sur HTTP 200 : l'appel est parti et a pu être facturé.
    case "modele_refus":
      return "inconnu";
    default: {
      const jamais: never = code;
      return jamais;
    }
  }
}

/**
 * Le statut à écrire en base pour ce code d'échec.
 *
 * ⚠️ `reponse_non_conforme` ET `reponse_illisible` MÈNENT À `uncertain`, ce
 * qui peut surprendre : la réponse est bien arrivée, donc l'issue semble
 * connue. Mais elle est arrivée ET FACTURÉE, et nous n'avons pas pu en tirer
 * le résultat. Relancer sur le même repas paierait une seconde fois le même
 * travail. ⚠️ Depuis le 12/12/2026, l'élève ne peut plus abandonner une
 * tentative incertaine : seul le serveur la résout, et seulement sur preuve
 * que l'appel n'était pas parti.
 */
export function statutPourEchec(code: CodeEchecAnalyse): "failed" | "uncertain" {
  return etatFournisseur(code) === "inconnu" ? "uncertain" : "failed";
}
