"use client";

import { useEffect, useState } from "react";
import { Copy, Download, Share } from "lucide-react";

import { Loader } from "@/components/ui/Loader";
import {
  COULEUR_STICKER_PAR_DEFAUT,
  DESIGNS_STICKER,
  DESIGN_STICKER_PAR_DEFAUT,
  LIBELLES_DESIGN_STICKER,
  LIBELLES_TYPE_STICKER,
  PALETTE_STICKER,
  TYPES_STICKER,
  estIdCouleurSticker,
  hexCouleurSticker,
  type DesignSticker,
  type IdCouleurSticker,
  type ModeleSticker,
  type TypeSticker,
} from "@/lib/bilan-stickers/modele";
import {
  copierPng,
  famillesPolicesDeLaPage,
  genererSticker,
  nomFichierSticker,
  partagerOuTelecharger,
  telechargerPng,
} from "@/lib/bilan-stickers/rendu";

/**
 * LE CONTENU DU MENU « PARTAGER MON RETOUR » — onglets, aperçu, couleurs,
 * enregistrement.
 *
 * L'INTERFACE RESTE MONOCHROME (CLAUDE.md). Les seules couleurs affichées
 * sont celles du PNG lui-même et les huit pastilles du choix de couleur,
 * qui montrent ce qu'elles sélectionnent.
 *
 * ENREGISTRER DANS PHOTOS — ce que le web permet, et rien de plus :
 * Safari (iOS 15+) et Chrome Android savent partager un FICHIER. Le bouton
 * principal ouvre alors la feuille de partage du système avec le vrai PNG
 * (`image/png`, transparence intacte) ; c'est l'élève qui choisit
 * « Enregistrer l'image » (iOS) ou Photos / Enregistrer (Android). Un site
 * ne peut pas écrire seul dans la photothèque : aucune permission Photos
 * n'est demandée, et aucun texte ne promet le contraire. Sans partage de
 * fichier (ordinateur, navigateur ancien), le même bouton télécharge.
 *
 * Les PNG produits sont gardés en mémoire par (carte, couleur, design) dans
 * `cache`, fourni par le parent : rouvrir le menu, revenir à une carte, une
 * couleur ou un design déjà vus ne régénère rien.
 *
 * DESIGN « Avec carte » (d'origine) ou « Transparent » (sans panneau, ombre
 * portée pour la lisibilité sur photo) : un choix de plus, rien de retiré.
 */

/** Une image prête : le PNG, son URL d'aperçu, et ce que le navigateur sait en faire. */
export interface StickerPret {
  blob: Blob;
  url: string;
  partageable: boolean;
}
export type CacheStickers = Map<string, StickerPret>;

/** Mémorisée sur l'appareil, jamais en base : un choix d'affichage, pas une donnée. */
export const CLE_COULEUR_STICKER = "seth:bilan-sticker:couleur";

function lireCouleurMemorisee(): IdCouleurSticker {
  try {
    const valeur = window.localStorage.getItem(CLE_COULEUR_STICKER);
    return estIdCouleurSticker(valeur) ? valeur : COULEUR_STICKER_PAR_DEFAUT;
  } catch {
    return COULEUR_STICKER_PAR_DEFAUT;
  }
}

function memoriserCouleur(id: IdCouleurSticker) {
  try {
    window.localStorage.setItem(CLE_COULEUR_STICKER, id);
  } catch {
    // Stockage refusé (navigation privée, quota) : le choix vaut pour cette visite.
  }
}

/**
 * ⚠️ AUCUNE PHOTO DE SALLE ADAPTÉE DANS LE DÉPÔT (mesuré le 30/11/2026) :
 * `public/brand/` ne contient que des photos du coach (course, piste, salle
 * avec le coach au premier plan) ou de transformations d'élèves — exclues.
 * L'aperçu « sur une photo » est donc masqué tant qu'aucune image n'est
 * fournie. Pour l'activer : déposer l'image (droits vérifiés) dans
 * `public/brand/` et renseigner son chemin ici.
 */
export const PHOTO_DEMONSTRATION_SALLE: string | null = null;

const FOND_DAMIER = {
  backgroundImage: "repeating-conic-gradient(#d4d4d4 0% 25%, #a3a3a3 0% 50%)",
  backgroundSize: "20px 20px",
} as const;

export function BilanSeanceStickers({
  modele,
  cache,
  photoDemonstration = PHOTO_DEMONSTRATION_SALLE,
}: {
  modele: ModeleSticker;
  cache: CacheStickers;
  photoDemonstration?: string | null;
}) {
  const [type, setType] = useState<TypeSticker>("tonnage");
  const [couleur, setCouleur] = useState<IdCouleurSticker>(lireCouleurMemorisee);
  const [design, setDesign] = useState<DesignSticker>(DESIGN_STICKER_PAR_DEFAUT);
  const [surPhoto, setSurPhoto] = useState(false);
  const [message, setMessage] = useState("");
  const [erreurs, setErreurs] = useState<ReadonlySet<string>>(new Set());
  // Incrémenté quand une image arrive dans le cache : force le rendu.
  const [, setArrivees] = useState(0);

  const cle = `${type}|${couleur}|${design}`;
  const pret = cache.get(cle) ?? null;
  const enErreur = erreurs.has(cle);

  useEffect(() => {
    if (cache.has(cle) || erreurs.has(cle)) return;
    let annule = false;
    genererSticker(type, modele, { polices: famillesPolicesDeLaPage(), accent: hexCouleurSticker(couleur), design })
      .then(({ blob }) => {
        if (annule || cache.has(cle)) return;
        const fichier = new File([blob], nomFichierSticker(type), { type: "image/png" });
        cache.set(cle, {
          blob,
          url: URL.createObjectURL(blob),
          partageable: typeof navigator.canShare === "function" && navigator.canShare({ files: [fichier] }),
        });
        setArrivees((n) => n + 1);
      })
      .catch(() => {
        if (!annule) setErreurs((e) => new Set(e).add(cle));
      });
    return () => {
      annule = true;
    };
  }, [cle, cache, erreurs, type, couleur, design, modele]);

  const peutCopier = typeof ClipboardItem !== "undefined" && typeof navigator.clipboard?.write === "function";
  const nomFichier = nomFichierSticker(type);

  async function enregistrer() {
    if (!pret) return;
    setMessage("");
    // Aucun `await` AVANT l'appel au partage : Safari exige que `share()`
    // parte directement du geste de l'élève (activation transitoire).
    const issue = await partagerOuTelecharger(pret.blob, nomFichier);
    setMessage(issue === "partage" ? "C'est envoyé." : issue === "telecharge" ? "Image téléchargée." : "");
  }

  const pastilleActive = "ring-2 ring-foreground ring-offset-2 ring-offset-card";

  return (
    <div className="flex flex-col gap-4">
      <div role="tablist" aria-label="Type de carte" className="grid grid-cols-2 gap-1 rounded-control border border-border p-1">
        {TYPES_STICKER.map((t) => (
          <button
            key={t}
            type="button"
            role="tab"
            aria-selected={type === t}
            onClick={() => {
              setType(t);
              setMessage("");
            }}
            className={`min-h-[40px] rounded-control px-2 text-[11px] font-bold uppercase tracking-widest focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 ${
              type === t ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground"
            }`}
          >
            {LIBELLES_TYPE_STICKER[t]}
          </button>
        ))}
      </div>

      <div
        className="relative mx-auto aspect-[9/16] h-[min(46dvh,400px)] overflow-hidden rounded-panel border border-border"
        style={surPhoto && photoDemonstration ? undefined : FOND_DAMIER}
      >
        {surPhoto && photoDemonstration && (
          // Fond d'aperçu SEULEMENT : un élément frère, sous l'image du sticker.
          // eslint-disable-next-line @next/next/no-img-element
          <img src={photoDemonstration} alt="" aria-hidden="true" className="absolute inset-0 h-full w-full object-cover" />
        )}
        {pret ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={pret.url}
            alt={`Aperçu du sticker « ${LIBELLES_TYPE_STICKER[type]} » (${LIBELLES_DESIGN_STICKER[design].toLocaleLowerCase("fr-FR")}) de la séance ${modele.nomSeance}`}
            className="absolute inset-0 h-full w-full"
          />
        ) : enErreur ? (
          <p role="alert" className="absolute inset-x-3 top-1/2 -translate-y-1/2 rounded-control bg-card/90 p-3 text-center text-xs text-foreground">
            L&apos;image n&apos;a pas pu être préparée.
          </p>
        ) : (
          <div className="absolute inset-0 flex items-center justify-center">
            <Loader variante="ligne" libelle="Préparation du sticker…" />
          </div>
        )}
      </div>

      {photoDemonstration && (
        <div role="radiogroup" aria-label="Fond de l'aperçu" className="-mt-2 flex justify-center gap-4 text-xs text-muted-foreground">
          {[false, true].map((photo) => (
            <button
              key={String(photo)}
              type="button"
              role="radio"
              aria-checked={surPhoto === photo}
              onClick={() => setSurPhoto(photo)}
              className={`min-h-[36px] px-2 underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 ${
                surPhoto === photo ? "font-bold text-foreground underline" : "hover:text-foreground"
              }`}
            >
              {photo ? "Sur une photo" : "Transparence"}
            </button>
          ))}
        </div>
      )}
      {surPhoto && photoDemonstration && (
        <p className="-mt-3 text-center text-[11px] text-muted-foreground/80">Photo d&apos;exemple : elle n&apos;est pas dans l&apos;image.</p>
      )}

      <div role="radiogroup" aria-label="Design du sticker" className="grid grid-cols-2 gap-1 rounded-control border border-border p-1">
        {DESIGNS_STICKER.map((d) => (
          <button
            key={d}
            type="button"
            role="radio"
            aria-checked={design === d}
            onClick={() => {
              setDesign(d);
              setMessage("");
            }}
            className={`min-h-[40px] rounded-control px-2 text-[11px] font-bold uppercase tracking-widest focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 ${
              design === d ? "bg-foreground/10 text-foreground" : "text-muted-foreground hover:text-foreground"
            }`}
          >
            {LIBELLES_DESIGN_STICKER[d]}
          </button>
        ))}
      </div>

      <div role="radiogroup" aria-label="Couleur du sticker" className="grid grid-cols-8 justify-items-center gap-1">
        {PALETTE_STICKER.map((c) => (
          <button
            key={c.id}
            type="button"
            role="radio"
            aria-checked={couleur === c.id}
            aria-label={c.nom}
            title={c.nom}
            onClick={() => {
              setCouleur(c.id);
              memoriserCouleur(c.id);
              setMessage("");
            }}
            className="flex h-10 w-10 items-center justify-center rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
          >
            <span
              aria-hidden="true"
              className={`block h-7 w-7 rounded-full transition-transform duration-150 motion-reduce:transition-none ${couleur === c.id ? `${pastilleActive} scale-110` : ""}`}
              style={{ backgroundColor: c.hex }}
            />
          </button>
        ))}
      </div>

      <button
        type="button"
        disabled={!pret}
        onClick={enregistrer}
        className="pressable flex min-h-[48px] w-full items-center justify-center gap-2 rounded-control bg-primary px-4 text-xs font-bold uppercase tracking-widest text-primary-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 disabled:cursor-not-allowed disabled:opacity-40"
      >
        {pret?.partageable !== false ? <Share size={16} aria-hidden="true" /> : <Download size={16} aria-hidden="true" />}
        {pret?.partageable === false ? "Télécharger l'image" : "Enregistrer dans mes photos"}
      </button>

      {(pret?.partageable || peutCopier) && (
        <div className="-mt-2 flex justify-center gap-5 text-xs text-muted-foreground">
          {pret?.partageable && (
            <button
              type="button"
              onClick={() => {
                if (!pret) return;
                telechargerPng(pret.blob, nomFichier);
                setMessage("Image téléchargée.");
              }}
              className="flex min-h-[40px] items-center gap-1.5 px-1 underline-offset-4 hover:text-foreground hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
            >
              <Download size={14} aria-hidden="true" />
              Télécharger
            </button>
          )}
          {peutCopier && (
            <button
              type="button"
              disabled={!pret}
              onClick={async () => {
                if (!pret) return;
                setMessage((await copierPng(pret.blob)) ? "Copié : colle-le dans ta story." : "La copie n'est pas disponible ici.");
              }}
              className="flex min-h-[40px] items-center gap-1.5 px-1 underline-offset-4 hover:text-foreground hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 disabled:opacity-40"
            >
              <Copy size={14} aria-hidden="true" />
              Copier
            </button>
          )}
        </div>
      )}

      {type === "anatomie" && modele.zonesSollicitees.length === 0 && (
        <p className="-mt-2 text-center text-xs text-muted-foreground">Aucun muscle n&apos;a pu être localisé : les silhouettes restent grises.</p>
      )}
      <p aria-live="polite" className="-mt-2 min-h-[1rem] text-center text-xs text-muted-foreground">
        {message}
      </p>
    </div>
  );
}
