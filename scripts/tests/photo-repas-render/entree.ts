/**
 * Point d'entrée du banc navigateur — LOT P2.
 *
 * Expose le module RÉEL de préparation d'image à la page, pour que le banc
 * l'exerce avec le VRAI codec : `createImageBitmap` et `<canvas>`, donc
 * l'orientation EXIF réelle. Aucun appel réseau sortant, aucune clé.
 */
import { dimensionsPhotoRepas, preparerPhotoRepas } from "@/lib/nutrition/photo-repas-image";
import { browserRecipeImageCodec } from "@/lib/nutrition/recipe-image-optimizer";

declare global {
  interface Window {
    bancPhoto: {
      preparer: (url: string, mime: string, nom: string) => Promise<unknown>;
      dimensionsPhotoRepas: typeof dimensionsPhotoRepas;
    };
  }
}

window.bancPhoto = {
  async preparer(url, mime, nom) {
    const blob = await (await fetch(url)).blob();
    const fichier = new File([blob], nom, { type: mime });

    /*
     * ⚠️ SONDE FACULTATIVE. Elle sert à VOIR ce que le décodage orienté rend,
     * avant toute mise à l'échelle — c'est ainsi qu'on observe l'effet d'une
     * balise EXIF. Elle est enveloppée dans un `try` parce qu'un fichier non
     * image y lève une exception, et que ce cas doit être refusé par le
     * MODULE, pas par la sonde.
     */
    let vuesDecodees: { largeur: number; hauteur: number } | null = null;
    try {
      const bitmap = await createImageBitmap(fichier, { imageOrientation: "from-image" });
      vuesDecodees = { largeur: bitmap.width, hauteur: bitmap.height };
      bitmap.close();
    } catch {
      vuesDecodees = null;
    }

    const r = await preparerPhotoRepas(fichier, "repas-banc", browserRecipeImageCodec);
    return {
      vuesDecodees,
      resultat: r.ok
        ? {
            ok: true, largeur: r.largeur, hauteur: r.hauteur, mime: r.mime,
            octets: r.octets, qualite: r.qualite, jetons: r.jetonsVisuels,
          }
        : { ok: false, code: r.code },
    };
  },
  dimensionsPhotoRepas,
};
