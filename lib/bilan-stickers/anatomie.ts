/**
 * ANATOMIE DES STICKERS — traitement PUR des pixels des silhouettes existantes.
 *
 * ⚠️ LES ASSETS NE SONT PAS UTILISABLES TELS QUELS SUR UNE CARTE NOIRE
 * (mesuré le 30/11/2026) : `body-front-premium.webp` (396 × 956) et
 * `body-back-premium.webp` (410 × 958) sont en RGB SANS canal alpha, sur un
 * fond clair opaque (≈ #F3F1EF), et les muscles y sont rouges. Posés tels
 * quels, ils feraient deux rectangles blancs sur la carte, et le rouge
 * brouillerait le code « orange = sollicité, gris = non sollicité ».
 *
 * On ne les redessine pas : on les TRAITE à la volée, à chaque rendu, depuis
 * les fichiers d'origine.
 *   1. Détourage — le fond est retrouvé par REMPLISSAGE depuis les bords de
 *      l'image (pixels clairs et peu saturés, connexes au bord). Un tendon
 *      clair à l'INTÉRIEUR du corps n'est pas connexe au bord : il reste.
 *   2. Niveaux de gris — la luminance de chaque pixel est conservée, donc le
 *      relief des muscles aussi.
 *   3. Orange — uniquement là où le masque des zones sollicitées (tracé par
 *      le coach, `lib/muscle-overlays.ts`) le demande, à la même luminance.
 *
 * Aucune dépendance au DOM : ces fonctions prennent et rendent des tableaux
 * d'octets RGBA, et se testent dans Node.
 */

export interface PixelsRgba {
  largeur: number;
  hauteur: number;
  /** RGBA, 4 octets par pixel, ligne par ligne — la forme de `ImageData.data`. */
  donnees: Uint8ClampedArray;
}

/** Un pixel appartient-il au fond ? Clair ET peu saturé. */
export const SEUIL_LUMINANCE_FOND = 200;
export const SEUIL_SATURATION_FOND = 16;

function luminance(r: number, g: number, b: number): number {
  return 0.299 * r + 0.587 * g + 0.114 * b;
}

function ressembleAuFond(d: Uint8ClampedArray, i: number): boolean {
  const r = d[i];
  const g = d[i + 1];
  const b = d[i + 2];
  return luminance(r, g, b) >= SEUIL_LUMINANCE_FOND && Math.max(r, g, b) - Math.min(r, g, b) <= SEUIL_SATURATION_FOND;
}

/** Une zone où aucun pixel ne peut être pris pour du fond (repère pixel de l'image). */
export interface EllipseProtegee {
  cx: number;
  cy: number;
  rx: number;
  ry: number;
}

/**
 * ⚠️ LE CRÂNE DE LA VUE DE DOS EST DE LA COULEUR DU FOND (mesuré le
 * 30/11/2026) : sur `body-back-premium.webp`, le haut du crâne, chauve et
 * éclairé, vaut (241, 240, 236), (245, 244, 237), (240, 239, 235)… pour un fond
 * à (243, 241, 239). Aucun seuil de couleur ne les sépare : le remplissage
 * emportait la moitié du crâne (signalé par le propriétaire du projet).
 *
 * Le contour du crâne, relevé à la main sur l'image agrandie, est protégé :
 * centre (205, 62), rayons 41 × 42 px — du sommet (y ≈ 20) aux oreilles
 * (x ≈ 164 et 246). La vue de face n'en a pas besoin : son crâne est foncé.
 */
export const PROTECTIONS_ANATOMIE = {
  face: [],
  dos: [{ cx: 205, cy: 62, rx: 41, ry: 42 }],
} as const satisfies Record<"face" | "dos", readonly EllipseProtegee[]>;

function protege(x: number, y: number, protections: readonly EllipseProtegee[]): boolean {
  return protections.some((e) => ((x - e.cx) / e.rx) ** 2 + ((y - e.cy) / e.ry) ** 2 <= 1);
}

/**
 * Masque du fond : 1 = fond (connexe au bord), 0 = silhouette.
 * Remplissage 4-connexe, itératif (pile explicite) : aucune récursion profonde.
 * Le remplissage ne franchit jamais une zone protégée.
 */
export function masqueDuFond(source: PixelsRgba, protections: readonly EllipseProtegee[] = []): Uint8Array {
  const { largeur, hauteur, donnees } = source;
  const fond = new Uint8Array(largeur * hauteur);
  const pile: number[] = [];
  const pousser = (x: number, y: number) => {
    const p = y * largeur + x;
    if (fond[p] === 1 || !ressembleAuFond(donnees, p * 4) || protege(x, y, protections)) return;
    fond[p] = 1;
    pile.push(p);
  };
  for (let x = 0; x < largeur; x += 1) {
    pousser(x, 0);
    pousser(x, hauteur - 1);
  }
  for (let y = 0; y < hauteur; y += 1) {
    pousser(0, y);
    pousser(largeur - 1, y);
  }
  while (pile.length > 0) {
    const p = pile.pop() as number;
    const x = p % largeur;
    const y = (p - x) / largeur;
    if (x > 0) pousser(x - 1, y);
    if (x < largeur - 1) pousser(x + 1, y);
    if (y > 0) pousser(x, y - 1);
    if (y < hauteur - 1) pousser(x, y + 1);
  }
  return fond;
}

export interface TeintesAnatomie {
  /** Orange des zones sollicitées, en [r, g, b]. */
  orange: readonly [number, number, number];
}

/** Gris d'un muscle non sollicité : relief conservé, jamais blanc, jamais noir. */
function gris(l: number): number {
  return 46 + l * 0.52;
}

/** Facteur d'éclairage de l'orange : le relief se lit aussi dans la zone colorée. */
function eclairage(l: number): number {
  return Math.min(1.08, 0.42 + (l / 255) * 0.72);
}

/**
 * Silhouette détourée, en gris, avec les zones sollicitées en orange.
 *
 * `sollicite` : un octet par pixel (0 → 255), l'alpha du masque des zones
 * sollicitées rasterisé à la taille de l'image (bords anti-crénelés compris).
 * Le fond devient transparent ; le pixel de silhouette qui touche le fond
 * reçoit un alpha intermédiaire, pour un bord lisse et non crénelé.
 */
export function colorerSilhouette(
  source: PixelsRgba,
  sollicite: Uint8Array | null,
  teintes: TeintesAnatomie,
  protections: readonly EllipseProtegee[] = [],
): PixelsRgba {
  const { largeur, hauteur, donnees } = source;
  const fond = masqueDuFond(source, protections);
  const sortie = new Uint8ClampedArray(donnees.length);
  const [or, og, ob] = teintes.orange;

  for (let p = 0; p < largeur * hauteur; p += 1) {
    const i = p * 4;
    if (fond[p] === 1) continue; // reste transparent (0, 0, 0, 0)

    const l = luminance(donnees[i], donnees[i + 1], donnees[i + 2]);
    const g = gris(l);
    const part = sollicite ? sollicite[p] / 255 : 0;
    const k = eclairage(l);
    sortie[i] = g + (or * k - g) * part;
    sortie[i + 1] = g + (og * k - g) * part;
    sortie[i + 2] = g + (ob * k - g) * part;

    // Bord : un voisin de fond → alpha selon l'écart au fond (lissage).
    const x = p % largeur;
    const y = (p - x) / largeur;
    const auBord =
      (x > 0 && fond[p - 1] === 1) ||
      (x < largeur - 1 && fond[p + 1] === 1) ||
      (y > 0 && fond[p - largeur] === 1) ||
      (y < hauteur - 1 && fond[p + largeur] === 1);
    sortie[i + 3] = auBord ? Math.max(90, Math.min(255, (255 - l) * 4)) : 255;
  }
  return { largeur, hauteur, donnees: sortie };
}

/** Hexadécimal « #RRGGBB » → [r, g, b]. */
export function hexEnRgb(hex: string): [number, number, number] {
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
  if (!m) throw new Error(`Couleur hexadécimale invalide : ${hex}`);
  return [parseInt(m[1], 16), parseInt(m[2], 16), parseInt(m[3], 16)];
}
