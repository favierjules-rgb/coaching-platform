"use client";

import { useEffect, useRef, useState } from "react";
import { Copy, Download, Share2 } from "lucide-react";

import { Loader } from "@/components/ui/Loader";
import { LIBELLES_TYPE_STICKER, TYPES_STICKER, type ModeleSticker, type TypeSticker } from "@/lib/bilan-stickers/modele";
import {
  copierPng,
  famillesPolicesDeLaPage,
  genererSticker,
  nomFichierSticker,
  partagerOuTelecharger,
  telechargerPng,
} from "@/lib/bilan-stickers/rendu";

/**
 * « TON BILAN DE SÉANCE » — choisir un sticker, le voir, l'emporter.
 *
 * L'INTERFACE RESTE MONOCHROME (CLAUDE.md) : l'orange n'existe que dans le
 * PNG produit, qui s'affiche ici tel quel. Aucune classe de couleur n'est
 * ajoutée à l'app.
 *
 * Le PNG est fabriqué dans le navigateur (`lib/bilan-stickers/rendu.ts`) :
 * rien n'est envoyé ni stocké. La photographie de démonstration n'est qu'un
 * FOND D'APERÇU, posé en CSS sous l'image : elle n'entre jamais dans le PNG
 * téléchargé ou partagé.
 *
 * Optionnel et non bloquant : une erreur de génération s'affiche ici, sans
 * rien empêcher d'autre dans la page.
 *
 * ⚠️ B3 : composant livré, PAS ENCORE BRANCHÉ. Le calcul du modèle (lecture
 * des fiches de banque sous RLS, puis `construireModeleSticker`) et son
 * insertion après l'envoi du retour relèvent de B4.
 */

/** Photo de la marque, déjà servie par l'app — fond d'aperçu uniquement. */
const PHOTO_DEMONSTRATION = "/brand/backgrounds/programmes.webp";

type FondApercu = "damier" | "photo";
type Etat =
  | { phase: "generation" }
  | { phase: "pret"; blob: Blob; url: string }
  | { phase: "erreur"; message: string };

const FOND_DAMIER = {
  backgroundImage: "repeating-conic-gradient(#d4d4d4 0% 25%, #a3a3a3 0% 50%)",
  backgroundSize: "24px 24px",
} as const;

export function BilanSeanceStickers({ modele }: { modele: ModeleSticker }) {
  const [type, setType] = useState<TypeSticker>("tonnage");
  const [fond, setFond] = useState<FondApercu>("damier");
  const [etat, setEtat] = useState<Etat>({ phase: "generation" });
  const [message, setMessage] = useState("");
  const [peutPartager, setPeutPartager] = useState(false);
  const [peutCopier, setPeutCopier] = useState(false);
  const urlCourante = useRef<string | null>(null);

  useEffect(() => {
    let annule = false;
    genererSticker(type, modele, { polices: famillesPolicesDeLaPage() })
      .then(({ blob }) => {
        if (annule) return;
        if (urlCourante.current) URL.revokeObjectURL(urlCourante.current);
        const url = URL.createObjectURL(blob);
        urlCourante.current = url;
        const fichier = new File([blob], nomFichierSticker(type), { type: "image/png" });
        setPeutPartager(typeof navigator.canShare === "function" && navigator.canShare({ files: [fichier] }));
        setPeutCopier(typeof ClipboardItem !== "undefined" && Boolean(navigator.clipboard?.write));
        setEtat({ phase: "pret", blob, url });
      })
      .catch(() => {
        if (!annule) setEtat({ phase: "erreur", message: "L'image n'a pas pu être préparée. Réessaie dans un instant." });
      });
    return () => {
      annule = true;
    };
  }, [type, modele]);

  useEffect(
    () => () => {
      if (urlCourante.current) URL.revokeObjectURL(urlCourante.current);
    },
    [],
  );

  const pret = etat.phase === "pret" ? etat : null;
  const bouton =
    "pressable flex min-h-[48px] flex-1 items-center justify-center gap-2 rounded-control border border-border px-4 text-xs font-bold uppercase tracking-widest text-foreground hover:bg-surface-soft focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 disabled:cursor-not-allowed disabled:opacity-40";

  return (
    <section aria-labelledby="bilan-stickers-titre" className="rounded-card border border-border bg-card p-5 text-left">
      <h3 id="bilan-stickers-titre" className="font-heading text-base font-bold uppercase text-foreground">
        Ton bilan de séance
      </h3>
      <p className="mt-1 text-sm text-muted-foreground">Un sticker transparent à poser sur ta photo, dans ta story.</p>

      <div role="radiogroup" aria-label="Type de carte" className="mt-4 grid grid-cols-2 gap-2">
        {TYPES_STICKER.map((t) => (
          <button
            key={t}
            type="button"
            role="radio"
            aria-checked={type === t}
            onClick={() => {
              if (t === type) return;
              // L'état d'attente se pose ICI, au clic : l'effet ne fait que générer.
              setEtat({ phase: "generation" });
              setMessage("");
              setType(t);
            }}
            className={`pressable min-h-[48px] rounded-control border px-3 text-xs font-bold uppercase tracking-widest focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 ${
              type === t ? "border-primary bg-primary text-primary-foreground" : "border-border text-foreground hover:bg-surface-soft"
            }`}
          >
            {LIBELLES_TYPE_STICKER[t]}
          </button>
        ))}
      </div>

      <div
        className="relative mx-auto mt-4 aspect-[9/16] w-full max-w-[280px] overflow-hidden rounded-panel border border-border"
        style={fond === "damier" ? FOND_DAMIER : undefined}
      >
        {fond === "photo" && (
          // Fond d'aperçu SEULEMENT : un élément frère, sous l'image du sticker.
          // eslint-disable-next-line @next/next/no-img-element
          <img src={PHOTO_DEMONSTRATION} alt="" aria-hidden="true" className="absolute inset-0 h-full w-full object-cover" />
        )}
        {pret ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={pret.url}
            alt={`Aperçu du sticker « ${LIBELLES_TYPE_STICKER[type]} » de la séance ${modele.nomSeance}`}
            className="absolute inset-0 h-full w-full"
          />
        ) : etat.phase === "generation" ? (
          <div className="absolute inset-0 flex items-center justify-center">
            <Loader variante="ligne" libelle="Préparation du sticker…" />
          </div>
        ) : null}
      </div>

      <div role="radiogroup" aria-label="Fond de l'aperçu" className="mt-3 flex justify-center gap-4 text-xs text-muted-foreground">
        {(["damier", "photo"] as const).map((f) => (
          <button
            key={f}
            type="button"
            role="radio"
            aria-checked={fond === f}
            onClick={() => setFond(f)}
            className={`min-h-[44px] px-2 underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 ${
              fond === f ? "font-bold text-foreground underline" : "hover:text-foreground"
            }`}
          >
            {f === "damier" ? "Transparence" : "Sur une photo"}
          </button>
        ))}
      </div>
      {fond === "photo" && (
        <p className="text-center text-[11px] text-muted-foreground/80">Photo de démonstration : elle n&apos;est pas incluse dans l&apos;image.</p>
      )}
      {type === "anatomie" && modele.zonesSollicitees.length === 0 && (
        <p className="mt-2 text-center text-xs text-muted-foreground">
          Aucun muscle n&apos;a pu être localisé pour cette séance : les silhouettes restent grises.
        </p>
      )}

      {etat.phase === "erreur" && (
        <p role="alert" className="mt-3 text-center text-sm text-foreground">
          {etat.message}
        </p>
      )}

      <div className="mt-4 flex flex-wrap gap-2">
        {peutPartager && (
          <button
            type="button"
            disabled={!pret}
            className={bouton}
            onClick={async () => {
              if (!pret) return;
              const issue = await partagerOuTelecharger(pret.blob, nomFichierSticker(type));
              setMessage(issue === "telecharge" ? "Image téléchargée." : issue === "partage" ? "Image partagée." : "");
            }}
          >
            <Share2 size={16} aria-hidden="true" />
            Partager
          </button>
        )}
        <button
          type="button"
          disabled={!pret}
          className={bouton}
          onClick={() => {
            if (!pret) return;
            telechargerPng(pret.blob, nomFichierSticker(type));
            setMessage("Image téléchargée.");
          }}
        >
          <Download size={16} aria-hidden="true" />
          Télécharger
        </button>
        {peutCopier && (
          <button
            type="button"
            disabled={!pret}
            className={bouton}
            onClick={async () => {
              if (!pret) return;
              setMessage((await copierPng(pret.blob)) ? "Copié : colle-le dans ta story." : "La copie n'est pas disponible ici.");
            }}
          >
            <Copy size={16} aria-hidden="true" />
            Copier
          </button>
        )}
      </div>
      <p aria-live="polite" className="mt-2 min-h-[1.25rem] text-center text-xs text-muted-foreground">
        {message}
      </p>
    </section>
  );
}
