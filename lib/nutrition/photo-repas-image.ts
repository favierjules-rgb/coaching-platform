import {
  browserRecipeImageCodec,
  type DecodedImage,
  type RecipeImageCodec,
} from "@/lib/nutrition/recipe-image-optimizer";
import type { ImageDimensions } from "@/lib/nutrition/recipe-image";

/**
 * PHOTO REPAS IA — LOT P2 : PRÉPARATION DE L'IMAGE AVANT ENVOI.
 *
 * ────────────────────────────────────────────────────────────────────────────
 * POURQUOI CE MODULE EXISTE ALORS QUE `recipe-image-optimizer` EXISTE DÉJÀ
 * ────────────────────────────────────────────────────────────────────────────
 * ⚠️ IL NE LE DUPLIQUE PAS : IL EN RÉUTILISE LE CODEC. `browserRecipeImageCodec`
 * reste le SEUL endroit du dépôt qui touche `createImageBitmap` et `<canvas>`,
 * et c'est lui qui applique l'orientation EXIF.
 *
 * Ce qui diffère, c'est le CONTRAT, et il diffère sur les trois points qui
 * comptent :
 *
 *   · la RÈGLE DE TAILLE. Une image de recette est bornée par un seul côté
 *     (`RECIPE_IMAGE_MAX_EDGE = 1400`) parce qu'elle s'affiche dans une carte
 *     4:3. Une photo de repas doit tenir dans une BOÎTE de 1920 × 1080, quelle
 *     que soit son orientation — décision de Jules, pour préserver la finesse
 *     d'analyse. Une borne à un seul côté laisserait passer un 4:3 en
 *     1920 × 1440, donc un petit côté à 1440 : hors contrat ;
 *   · la DESTINATION. Une image de recette part dans un bucket et y RESTE,
 *     d'où un plafond de stockage à 1 Mo. Une photo de repas ne part dans
 *     aucun bucket : elle transite, et sa taille n'est pas un coût de
 *     stockage mais un coût d'ANALYSE ;
 *   · les FORMATS DE SORTIE. La recette préfère WebP, plus léger. Ici le JPEG
 *     est imposé — voir plus bas.
 *
 * Fondre les deux contrats dans une fonction à paramètres aurait donné une
 * fonction que personne ne peut lire sans ouvrir ses deux appelants.
 *
 * ⚠️ AUCUN APPEL D'INTELLIGENCE ARTIFICIELLE DANS CE LOT. Ce module prépare
 * une image et s'arrête là. Aucune clé, aucun fournisseur, aucun envoi.
 */

/* ════════════════════════════════════════════════════════════════════════
 * I. LE CONTRAT DE TAILLE
 * ════════════════════════════════════════════════════════════════════════ */

/** Décision de Jules, 07/12/2026 : 1080p, proportions préservées. */
export const PHOTO_REPAS_GRAND_COTE_MAX = 1920;
export const PHOTO_REPAS_PETIT_COTE_MAX = 1080;

/**
 * Garde-fou d'entrée. Un iPhone récent produit 2 à 5 Mo en JPEG, davantage en
 * HEIC ; 25 Mo laisse large sans ouvrir la porte à un fichier aberrant.
 */
export const PHOTO_REPAS_MAX_SOURCE_OCTETS = 25 * 1024 * 1024;

/**
 * ⚠️ JPEG EN SORTIE, ET PAS WEBP — contrairement aux images de recette.
 * La documentation Vision d'Anthropic nomme les formats acceptés : JPEG, PNG,
 * GIF et WebP. WebP y figure, mais le JPEG est le format qu'un appareil photo
 * produit nativement, qu'aucune implémentation ne décode de travers, et dont
 * la compression est faite pour la photographie. Pour une photo d'assiette, le
 * WebP n'apporte rien que le barème de qualité ci-dessous ne donne déjà.
 */
export const PHOTO_REPAS_MIME_SORTIE = "image/jpeg";

/**
 * Barème de qualité, essayé du plus beau au plus léger.
 *
 * ⚠️ IL S'ARRÊTE À 0,7 ET NE DESCEND PAS PLUS BAS. En dessous, les artefacts
 * de compression brouillent exactement ce qu'on demande au modèle de
 * distinguer : le grain d'un riz, la différence entre une sauce et un jus.
 * Économiser trois kilo-octets au prix de la reconnaissance serait un mauvais
 * échange — le coût d'analyse dépend du nombre de PIXELS, pas du poids du
 * fichier (⌈l/28⌉ × ⌈h/28⌉ jetons visuels).
 */
export const PHOTO_REPAS_BAREME_QUALITE = [0.85, 0.78, 0.7] as const;

/** Au-delà, on redescend d'un cran de qualité. Jamais un motif de refus. */
export const PHOTO_REPAS_POIDS_VISE_OCTETS = 900 * 1024;

/**
 * Les types acceptés À L'ENTRÉE.
 *
 * ⚠️ HEIC ET HEIF Y FIGURENT, ET CE N'EST PAS UNE FANTAISIE : c'est le format
 * par défaut de la pellicule iOS en mode « Haute efficacité ». Les refuser
 * rejetterait une photo sur deux prise depuis la galerie d'un iPhone. Safari
 * sait les décoder ; un navigateur qui ne sait pas échouera proprement au
 * décodage, avec le motif `decodage_impossible`, au lieu d'être refusé à tort
 * avant même d'avoir essayé.
 */
export const PHOTO_REPAS_MIME_ENTREE = [
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/heic",
  "image/heif",
] as const;

export type MimeEntreePhotoRepas = (typeof PHOTO_REPAS_MIME_ENTREE)[number];

export function estMimeEntreeAccepte(mime: string): mime is MimeEntreePhotoRepas {
  return (PHOTO_REPAS_MIME_ENTREE as readonly string[]).includes(mime);
}

/* ════════════════════════════════════════════════════════════════════════
 * II. LA RÈGLE DE DIMENSION — PURE, ET C'EST LE CŒUR DU LOT
 * ════════════════════════════════════════════════════════════════════════ */

/**
 * Les dimensions de sortie : la photo tient dans la boîte 1920 × 1080, quelle
 * que soit son orientation, sans déformation et sans agrandissement.
 *
 * ⚠️ TROIS PROPRIÉTÉS, ET CHACUNE A SA RAISON.
 *
 *   1. LA BOÎTE EST ORIENTÉE PAR L'IMAGE, pas par l'écran. On borne le GRAND
 *      côté à 1920 et le PETIT à 1080 : une photo verticale ressort donc en
 *      1080 × 1920 au plus, une horizontale en 1920 × 1080. Borner
 *      « largeur ≤ 1920, hauteur ≤ 1080 » laisserait une photo verticale
 *      sortir en 1080 × 1920 — même chose — mais raboterait à tort une
 *      verticale de 1200 × 1600.
 *
 *   2. UNE SEULE ÉCHELLE POUR LES DEUX CÔTÉS. `min` des deux rapports : c'est
 *      ce qui interdit la déformation. Deux échelles distinctes étireraient
 *      l'assiette, et une assiette ovale fausserait l'estimation des portions.
 *
 *   3. JAMAIS D'AGRANDISSEMENT. L'échelle est plafonnée à 1 : une photo déjà
 *      plus petite ressort INCHANGÉE. Agrandir n'ajoute aucune information,
 *      coûte des jetons visuels, et donnerait l'illusion d'une précision.
 *
 * Exemples mesurés par le banc :
 *   4032 × 3024 (4:3 iPhone)  → 1440 × 1080  (et non 1920 × 1440)
 *   3024 × 4032 (vertical)    → 1080 × 1440
 *   3840 × 2160 (16:9)        → 1920 × 1080
 *   1280 ×  720               → inchangée
 */
export function dimensionsPhotoRepas(source: ImageDimensions): ImageDimensions {
  const { width, height } = source;
  if (width <= 0 || height <= 0) return { width: 0, height: 0 };

  const grandCote = Math.max(width, height);
  const petitCote = Math.min(width, height);

  const echelle = Math.min(
    PHOTO_REPAS_GRAND_COTE_MAX / grandCote,
    PHOTO_REPAS_PETIT_COTE_MAX / petitCote,
    1,
  );
  if (echelle >= 1) return { width, height };

  // `max(1, …)` : une image d'un pixel de haut ne doit pas tomber à zéro.
  return {
    width: Math.max(1, Math.round(width * echelle)),
    height: Math.max(1, Math.round(height * echelle)),
  };
}

/** Jetons visuels facturés par Anthropic pour ces dimensions. */
export function jetonsVisuels(dims: ImageDimensions): number {
  if (dims.width <= 0 || dims.height <= 0) return 0;
  return Math.ceil(dims.width / 28) * Math.ceil(dims.height / 28);
}

/* ════════════════════════════════════════════════════════════════════════
 * III. LES REFUS, NOMMÉS
 * ════════════════════════════════════════════════════════════════════════ */

export type CodeRefusPhoto =
  | "aucun_fichier"
  | "type_non_supporte"
  | "fichier_trop_volumineux"
  | "fichier_vide"
  | "decodage_impossible"
  | "image_trop_petite"
  | "encodage_impossible";

const REFUS = {
  aucun_fichier: true,
  type_non_supporte: true,
  fichier_trop_volumineux: true,
  fichier_vide: true,
  decodage_impossible: true,
  image_trop_petite: true,
  encodage_impossible: true,
} satisfies Record<CodeRefusPhoto, true>;

export function estCodeRefusPhoto(valeur: string): valeur is CodeRefusPhoto {
  return Object.prototype.hasOwnProperty.call(REFUS, valeur);
}

/**
 * ⚠️ EN DESSOUS, LA PHOTO N'EST PAS EXPLOITABLE. Une vignette de 200 px ne
 * permet de distinguer ni un aliment ni une portion ; l'accepter produirait
 * une estimation inventée et consommerait un droit d'analyse pour rien.
 */
export const PHOTO_REPAS_PETIT_COTE_MINIMAL = 320;

export function decrireRefusPhoto(code: CodeRefusPhoto): string {
  switch (code) {
    case "aucun_fichier":
      return "Aucune photo n'a été sélectionnée.";
    case "type_non_supporte":
      return "Ce format d'image n'est pas pris en charge. Utilisez une photo JPEG, PNG ou WebP.";
    case "fichier_trop_volumineux":
      return "Cette photo est trop lourde. Reprenez-la ou choisissez-en une autre.";
    case "fichier_vide":
      return "Ce fichier est vide.";
    case "decodage_impossible":
      return "Cette photo n'a pas pu être lue. Reprenez-la ou choisissez-en une autre.";
    case "image_trop_petite":
      return "Cette photo est trop petite pour distinguer les aliments. Rapprochez-vous et reprenez-la.";
    case "encodage_impossible":
      return "La photo n'a pas pu être préparée. Réessayez.";
    default: {
      const jamais: never = code;
      return jamais;
    }
  }
}

/* ════════════════════════════════════════════════════════════════════════
 * IV. LA PRÉPARATION
 * ════════════════════════════════════════════════════════════════════════ */

/**
 * Ce que la capture remet à P3. ⚠️ Rien d'autre ne doit s'y ajouter : surtout
 * pas un `student_id`. L'identité de l'élève est résolue par la base, depuis
 * le jeton — voir la clôture d'A-02 dans docs/lot-p1-droits-analyse-photo.md.
 */
export interface PhotoRepasPreparee {
  readonly ok: true;
  readonly blob: Blob;
  readonly mime: string;
  readonly largeur: number;
  readonly hauteur: number;
  readonly octets: number;
  readonly octetsSource: number;
  readonly qualite: number;
  readonly jetonsVisuels: number;
  /** L'identifiant STABLE du repas, celui de `consumed_meals`. */
  readonly consumedMealId: string;
}

export interface PhotoRepasRefusee {
  readonly ok: false;
  readonly code: CodeRefusPhoto;
}

export type ResultatPhotoRepas = PhotoRepasPreparee | PhotoRepasRefusee;

/** Contrôles qui ne demandent ni décodage ni canvas : purs, donc testables. */
export function validerSourcePhotoRepas(
  mime: string,
  octets: number,
): CodeRefusPhoto | null {
  if (octets <= 0) return "fichier_vide";
  if (!estMimeEntreeAccepte(mime)) return "type_non_supporte";
  if (octets > PHOTO_REPAS_MAX_SOURCE_OCTETS) return "fichier_trop_volumineux";
  return null;
}

/**
 * Prépare la photo : décodage orienté, mise à l'échelle, ré-encodage.
 *
 * ⚠️ LE CODEC EST INJECTÉ, comme pour les images de recette. C'est ce qui rend
 * cette fonction testable hors navigateur, et c'est aussi ce qui garantit
 * qu'il n'existe qu'une implémentation de `createImageBitmap` dans le dépôt.
 *
 * ⚠️ RIEN N'EST TÉLÉVERSÉ, RIEN N'EST ÉCRIT. Aucun bucket, aucune table,
 * aucune requête. Le `Blob` rendu vit en mémoire et meurt avec la page.
 */
export async function preparerPhotoRepas(
  fichier: File | Blob | null,
  consumedMealId: string,
  codec: RecipeImageCodec = browserRecipeImageCodec,
): Promise<ResultatPhotoRepas> {
  if (fichier === null) return { ok: false, code: "aucun_fichier" };

  const mime = (fichier as File).type ?? "";
  const refus = validerSourcePhotoRepas(mime, fichier.size);
  if (refus !== null) return { ok: false, code: refus };

  let decodee: DecodedImage;
  try {
    decodee = await codec.decode(fichier);
  } catch {
    return { ok: false, code: "decodage_impossible" };
  }

  try {
    if (decodee.width <= 0 || decodee.height <= 0) {
      return { ok: false, code: "decodage_impossible" };
    }
    if (Math.min(decodee.width, decodee.height) < PHOTO_REPAS_PETIT_COTE_MINIMAL) {
      return { ok: false, code: "image_trop_petite" };
    }

    const dims = dimensionsPhotoRepas({ width: decodee.width, height: decodee.height });

    let derniere: { blob: Blob; qualite: number } | null = null;
    for (const qualite of PHOTO_REPAS_BAREME_QUALITE) {
      const encodee = await codec.encode(decodee, dims, PHOTO_REPAS_MIME_SORTIE, qualite);
      if (encodee === null || encodee.type !== PHOTO_REPAS_MIME_SORTIE) continue;
      derniere = { blob: encodee.blob, qualite };
      if (encodee.blob.size <= PHOTO_REPAS_POIDS_VISE_OCTETS) break;
    }

    if (derniere === null) return { ok: false, code: "encodage_impossible" };

    // ⚠️ DÉPASSER LE POIDS VISÉ N'EST PAS UN REFUS. Le coût d'analyse dépend
    // des PIXELS, pas des octets, et les pixels sont déjà bornés. Refuser ici
    // perdrait une photo parfaitement exploitable pour une raison qui ne coûte
    // rien à personne.
    return {
      ok: true,
      blob: derniere.blob,
      mime: PHOTO_REPAS_MIME_SORTIE,
      largeur: dims.width,
      hauteur: dims.height,
      octets: derniere.blob.size,
      octetsSource: fichier.size,
      qualite: derniere.qualite,
      jetonsVisuels: jetonsVisuels(dims),
      consumedMealId,
    };
  } finally {
    codec.release?.(decodee);
  }
}
