/**
 * LOGO SETH DES STICKERS — lu depuis `public/brand/logo/logo-complet-blanc.svg`.
 *
 * Le fichier n'est pas dessiné comme une <img> : ses chemins sont extraits et
 * rejoués en `Path2D`. Raison mesurée : le SVG n'a ni `width` ni `height`
 * (seulement un `viewBox`), et le dessin d'un tel SVG dans un canvas varie
 * selon les navigateurs. Des chemins vectoriels, eux, se dessinent nets à
 * n'importe quelle taille, partout.
 *
 * Analyse PURE (expressions régulières, pas de DOMParser) : testable dans Node.
 */

export const URL_LOGO_STICKER = "/brand/logo/logo-complet-blanc.svg";

export interface LogoVectoriel {
  viewBox: { x: number; y: number; largeur: number; hauteur: number };
  chemins: string[];
}

/** Extrait le viewBox et les attributs `d`. Lève une erreur si le fichier ne s'y prête pas. */
export function extraireLogo(svg: string): LogoVectoriel {
  const vb = /viewBox="([^"]+)"/.exec(svg);
  if (!vb) throw new Error("Logo SETH : viewBox introuvable");
  const [x, y, largeur, hauteur] = vb[1].trim().split(/[\s,]+/).map(Number);
  if (![x, y, largeur, hauteur].every(Number.isFinite) || largeur <= 0 || hauteur <= 0) {
    throw new Error("Logo SETH : viewBox illisible");
  }
  const chemins = [...svg.matchAll(/<path\b[^>]*\sd="([^"]+)"/g)].map((m) => m[1]);
  if (chemins.length === 0) throw new Error("Logo SETH : aucun chemin");
  // Seuls des chemins : une forme d'un autre type serait silencieusement perdue.
  const autres = svg.match(/<(rect|circle|ellipse|polygon|polyline|line|text|image|use)\b/g);
  if (autres) throw new Error(`Logo SETH : formes non prises en charge (${[...new Set(autres)].join(", ")})`);
  return { viewBox: { x, y, largeur, hauteur }, chemins };
}
