/**
 * ════════════════════════════════════════════════════════════════════════════
 * P3 — CE QUE L'IMAGE EST VRAIMENT — CORRECTION A-P3-05
 * ════════════════════════════════════════════════════════════════════════════
 * Module PUR : il reçoit des octets et rend un constat. Aucun décodage
 * d'image, aucune dépendance, aucune allocation proportionnelle au contenu.
 *
 * ⚠️ POURQUOI CE MODULE EXISTE. P3 validait `mime`, `largeur` et `hauteur
 * contre un schéma Zod — c'est-à-dire contre ce que le NAVIGATEUR déclare.
 * Un client pouvait annoncer `image/jpeg` en 1080 × 1440 et envoyer un PNG de
 * 8000 × 8000, ou du texte : le garde passait, un droit P1 était consommé, et
 * l'appel partait, facturé sur la vraie image — jusqu'à 4 784 jetons visuels
 * au lieu des 2 028 annoncés.
 *
 * ⚠️ ON LIT LES EN-TÊTES, ON NE DÉCODE RIEN. Les dimensions d'un JPEG vivent
 * dans son marqueur SOF, celles d'un PNG dans son IHDR (octets 16 à 23),
 * celles d'un WebP dans VP8/VP8L/VP8X. Les trois se lisent dans les premiers
 * kilo-octets. Décoder l'image entière coûterait la mémoire d'un bitmap —
 * 8000 × 8000 en RGBA, c'est 256 Mio — pour une information que l'en-tête
 * donne.
 */

/** Les formats que SETH accepte de transmettre. Liste NOMMÉE. */
export const FORMATS_ACCEPTES = ["image/jpeg", "image/png", "image/webp"] as const;
export type FormatAccepte = (typeof FORMATS_ACCEPTES)[number];

const FORMATS = {
  "image/jpeg": true,
  "image/png": true,
  "image/webp": true,
} satisfies Record<FormatAccepte, true>;

export function estFormatAccepte(valeur: string): valeur is FormatAccepte {
  return Object.prototype.hasOwnProperty.call(FORMATS, valeur);
}

/** Pourquoi une image est refusée. Liste NOMMÉE. */
export const REFUS_IMAGE = [
  "octets_insuffisants",
  "format_inconnu",
  "format_non_accepte",
  "format_contredit_la_declaration",
  "dimensions_illisibles",
  "dimensions_contredisent_la_declaration",
  "dimensions_hors_bornes",
] as const;
export type RefusImage = (typeof REFUS_IMAGE)[number];

const REFUS = {
  octets_insuffisants: true,
  format_inconnu: true,
  format_non_accepte: true,
  format_contredit_la_declaration: true,
  dimensions_illisibles: true,
  dimensions_contredisent_la_declaration: true,
  dimensions_hors_bornes: true,
} satisfies Record<RefusImage, true>;

export function estRefusImage(valeur: string): valeur is RefusImage {
  return Object.prototype.hasOwnProperty.call(REFUS, valeur);
}

export interface ImageInspectee {
  readonly format: FormatAccepte;
  readonly largeur: number;
  readonly hauteur: number;
}

export type ConstatImage =
  | { readonly ok: true; readonly image: ImageInspectee }
  | { readonly ok: false; readonly refus: RefusImage };

/* ═════════════════════ LECTURE DES SIGNATURES ═════════════════════ */

function commencePar(o: Uint8Array, octets: readonly number[]): boolean {
  if (o.length < octets.length) return false;
  for (let i = 0; i < octets.length; i += 1) if (o[i] !== octets[i]) return false;
  return true;
}

/**
 * Le format réel, d'après les octets de tête.
 *
 * ⚠️ `image/svg+xml` N'EST PAS RECONNU, ET C'EST VOULU : un SVG est du texte,
 * il n'a pas de signature binaire. Il tombe donc en `format_inconnu`, comme
 * tout autre contenu — un PDF, une archive, une phrase.
 */
export function formatReel(octets: Uint8Array): FormatAccepte | null {
  // JPEG : SOI, deux octets.
  if (commencePar(octets, [0xff, 0xd8, 0xff])) return "image/jpeg";
  // PNG : signature de huit octets.
  if (commencePar(octets, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "image/png";
  // WebP : « RIFF » …… « WEBP ».
  if (
    commencePar(octets, [0x52, 0x49, 0x46, 0x46]) &&
    octets.length >= 12 &&
    octets[8] === 0x57 &&
    octets[9] === 0x45 &&
    octets[10] === 0x42 &&
    octets[11] === 0x50
  ) {
    return "image/webp";
  }
  return null;
}

function lireUint32BE(o: Uint8Array, i: number): number {
  return ((o[i] << 24) | (o[i + 1] << 16) | (o[i + 2] << 8) | o[i + 3]) >>> 0;
}

function lireUint16BE(o: Uint8Array, i: number): number {
  return (o[i] << 8) | o[i + 1];
}

function lireUint24LE(o: Uint8Array, i: number): number {
  return o[i] | (o[i + 1] << 8) | (o[i + 2] << 16);
}

/** PNG : l'IHDR est le premier bloc, largeur et hauteur aux octets 16 à 23. */
export function dimensionsPng(o: Uint8Array): { largeur: number; hauteur: number } | null {
  if (o.length < 24) return null;
  // Le bloc doit bien être « IHDR » : un PNG tronqué ou bricolé ne passe pas.
  if (!(o[12] === 0x49 && o[13] === 0x48 && o[14] === 0x44 && o[15] === 0x52)) return null;
  const largeur = lireUint32BE(o, 16);
  const hauteur = lireUint32BE(o, 20);
  if (largeur === 0 || hauteur === 0) return null;
  return { largeur, hauteur };
}

/**
 * JPEG : on parcourt les marqueurs jusqu'au premier SOF.
 *
 * ⚠️ LE PARCOURS EST BORNÉ DE TROIS FAÇONS — longueur du tampon, nombre de
 * marqueurs, et longueur de segment non nulle. Un fichier forgé avec un
 * segment de longueur 0 ferait tourner une boucle naïve indéfiniment.
 */
export function dimensionsJpeg(o: Uint8Array): { largeur: number; hauteur: number } | null {
  if (o.length < 4) return null;
  let i = 2;
  let marqueursLus = 0;
  while (i + 9 < o.length && marqueursLus < 256) {
    if (o[i] !== 0xff) {
      i += 1;
      continue;
    }
    const type = o[i + 1];
    // Marqueurs sans segment : padding, RSTn, SOI, EOI.
    if (type === 0xff || type === 0x01 || (type >= 0xd0 && type <= 0xd9)) {
      i += 2;
      continue;
    }
    const longueur = lireUint16BE(o, i + 2);
    if (longueur < 2) return null;
    // SOF0..SOF15, hors DHT (0xc4), JPGn (0xc8) et DAC (0xcc).
    const estSof = type >= 0xc0 && type <= 0xcf && type !== 0xc4 && type !== 0xc8 && type !== 0xcc;
    if (estSof) {
      if (i + 9 >= o.length) return null;
      const hauteur = lireUint16BE(o, i + 5);
      const largeur = lireUint16BE(o, i + 7);
      if (largeur === 0 || hauteur === 0) return null;
      return { largeur, hauteur };
    }
    i += 2 + longueur;
    marqueursLus += 1;
  }
  return null;
}

/** WebP : trois variantes de bloc, trois encodages des dimensions. */
export function dimensionsWebp(o: Uint8Array): { largeur: number; hauteur: number } | null {
  if (o.length < 30) return null;
  const bloc = String.fromCharCode(o[12], o[13], o[14], o[15]);
  if (bloc === "VP8 ") {
    // Bitstream simple : 0x9d012a, puis deux entiers 14 bits petit-boutiens.
    if (!(o[23] === 0x9d && o[24] === 0x01 && o[25] === 0x2a)) return null;
    const l = (o[26] | (o[27] << 8)) & 0x3fff;
    const h = (o[28] | (o[29] << 8)) & 0x3fff;
    if (l === 0 || h === 0) return null;
    return { largeur: l, hauteur: h };
  }
  if (bloc === "VP8L") {
    // Sans perte : signature 0x2f, puis 14 bits de largeur-1 et 14 de hauteur-1.
    if (o[20] !== 0x2f) return null;
    const bits = o[21] | (o[22] << 8) | (o[23] << 16) | (o[24] << 24);
    const l = (bits & 0x3fff) + 1;
    const h = ((bits >> 14) & 0x3fff) + 1;
    return { largeur: l, hauteur: h };
  }
  if (bloc === "VP8X") {
    // Étendu : largeur-1 et hauteur-1 sur 24 bits petit-boutiens.
    const l = lireUint24LE(o, 24) + 1;
    const h = lireUint24LE(o, 27) + 1;
    return { largeur: l, hauteur: h };
  }
  return null;
}

/* ═════════════════════ LE CONSTAT ═════════════════════ */

export interface BornesImage {
  readonly grandCoteMax: number;
  readonly petitCoteMax: number;
  readonly petitCoteMin: number;
}

/**
 * Inspecte les octets, et confronte le constat à la déclaration du client.
 *
 * ⚠️ TROIS REFUS DISTINCTS, PAS UN SEUL. « Ce n'est pas une image », « ce
 * n'est pas le format annoncé » et « ce ne sont pas les dimensions annoncées »
 * sont trois fautes différentes : les confondre rendrait le journal
 * inexploitable le jour où un navigateur se mettrait à mentir de bonne foi.
 */
export function inspecterImage(
  octets: Uint8Array,
  declare: { readonly mime: string; readonly largeur: number; readonly hauteur: number },
  bornes: BornesImage,
): ConstatImage {
  if (octets.length < 32) return { ok: false, refus: "octets_insuffisants" };

  const format = formatReel(octets);
  if (format === null) return { ok: false, refus: "format_inconnu" };
  if (!estFormatAccepte(format)) return { ok: false, refus: "format_non_accepte" };
  if (format !== declare.mime) return { ok: false, refus: "format_contredit_la_declaration" };

  const mesure =
    format === "image/jpeg"
      ? dimensionsJpeg(octets)
      : format === "image/png"
        ? dimensionsPng(octets)
        : dimensionsWebp(octets);

  if (mesure === null) return { ok: false, refus: "dimensions_illisibles" };

  if (mesure.largeur !== declare.largeur || mesure.hauteur !== declare.hauteur) {
    return { ok: false, refus: "dimensions_contredisent_la_declaration" };
  }

  const grand = Math.max(mesure.largeur, mesure.hauteur);
  const petit = Math.min(mesure.largeur, mesure.hauteur);
  if (grand > bornes.grandCoteMax || petit > bornes.petitCoteMax || petit < bornes.petitCoteMin) {
    return { ok: false, refus: "dimensions_hors_bornes" };
  }

  return { ok: true, image: { format, largeur: mesure.largeur, hauteur: mesure.hauteur } };
}

/**
 * Décode SEULEMENT la tête d'un base64, pour l'inspection.
 *
 * ⚠️ 4 Kio SUFFISENT ET C'EST LA RAISON D'ÊTRE DE CETTE FONCTION : les
 * dimensions vivent dans les premiers octets, et décoder 4 Mio pour lire
 * vingt-quatre octets doublerait l'empreinte mémoire du serveur à chaque
 * requête. La longueur est ramenée à un multiple de quatre, sans quoi le
 * décodage du dernier groupe échouerait.
 */
export function teteDecodee(base64: string, octetsVoulus = 4096): Uint8Array {
  const caracteres = Math.min(base64.length, Math.ceil((octetsVoulus * 4) / 3));
  const tranche = base64.slice(0, caracteres - (caracteres % 4));
  if (tranche === "") return new Uint8Array(0);
  const binaire = Buffer.from(tranche, "base64");
  return new Uint8Array(binaire);
}
