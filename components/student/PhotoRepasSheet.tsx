"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AlertTriangle, Camera, Images, Info, RotateCcw, X } from "lucide-react";

import { Loader } from "@/components/ui/Loader";
import {
  PHOTO_REPAS_MIME_ENTREE,
  decrireRefusPhoto,
  preparerPhotoRepas,
  type CodeRefusPhoto,
  type PhotoRepasPreparee,
} from "@/lib/nutrition/photo-repas-image";

/**
 * PHOTO REPAS IA — LOT P2 : LA CAPTURE.
 *
 * ════════════════════════════════════════════════════════════════════════
 * ⚠️ CE COMPOSANT NE DÉCLENCHE AUCUNE ANALYSE, ET N'EN SIMULE AUCUNE.
 * ════════════════════════════════════════════════════════════════════════
 * Aucun appel réseau, aucun téléversement, aucune consommation de droit. Il
 * prépare une image en mémoire et la remet à son appelant. Le branchement sur
 * l'analyse appartient à P3, et l'écran le DIT à l'élève plutôt que d'afficher
 * un faux « analyse en cours ».
 *
 * ════════════════════════════════════════════════════════════════════════
 * POURQUOI UN CHAMP DE FICHIER, ET NON `getUserMedia`
 * ════════════════════════════════════════════════════════════════════════
 * Le dépôt possède déjà une caméra en direct — `ScannerCodeBarres`, bâtie sur
 * `lib/scan/camera.ts` — et il aurait été tentant de la réemployer. C'est un
 * mauvais outil pour CE besoin, pour trois raisons mesurables :
 *
 *   1. LA QUALITÉ. `<input capture="environment">` ouvre l'appareil photo
 *      NATIF : pleine résolution du capteur, mise au point, HDR, stabilisation.
 *      Une capture `getUserMedia` dessinée dans un canvas rend le flux de
 *      PRÉVISUALISATION, bien plus pauvre. Pour distinguer un riz d'un
 *      boulgour, c'est exactement ce qu'on ne peut pas se permettre de perdre.
 *   2. LA GALERIE. Le même élément sert les deux sources demandées, sans
 *      second chemin de code.
 *   3. LES PERMISSIONS. Le système gère l'autorisation, la refuse ou l'accorde
 *      dans son propre écran. SETH n'a ni permission à demander ni flux à
 *      libérer, donc aucun état à inventer.
 *
 * ⚠️ CONSÉQUENCE ASSUMÉE, ET ÉCRITE PLUTÔT QUE TUE : « permission caméra
 * refusée » et « caméra indisponible » NE SONT PAS des états de cet écran.
 * Sur ce chemin, ils n'existent pas côté page — le système les traite, et
 * l'élève revient simplement sans fichier, ce qui est l'état `aucun_fichier`.
 * Les afficher aurait voulu dire inventer des situations que le code ne peut
 * pas observer.
 */

/*
 * ════════════════════════════════════════════════════════════════════════
 * ⚠️ POURQUOI UN PORTAIL VERS `document.body`, ET PAS UN RENDU EN PLACE
 * ════════════════════════════════════════════════════════════════════════
 * Rendue à l'endroit où elle est écrite, cette feuille vit DANS le `<main>`
 * de `StudentShell`, qui porte `touch-action: pan-x pan-y` depuis le
 * correctif de zoom du 01/12/2026. Les comportements autorisés étant
 * l'INTERSECTION des valeurs rencontrées de l'élément touché jusqu'au
 * document, le pincement y est donc refusé — y compris sur l'aperçu, où il
 * est exactement ce qu'il faut pour vérifier qu'une photo est nette avant de
 * la faire analyser. Défaut relevé à la relecture de P2, pas en production.
 *
 * ⚠️ ET LA NORME INTERDIT DE LE RÉAUTORISER PAR IMBRICATION : un descendant
 * ne peut pas rendre ce qu'un ancêtre a retiré. Mettre `touch-action:
 * manipulation` sur l'image ne servirait à rien — c'est précisément ce que
 * le contrôle E29 du lot P1 inscrit noir sur blanc.
 *
 * ⚠️ ET UN GESTE MAISON EST INTERDIT, LUI AUSSI. Le contrôle E19 de
 * `pwa-echelle-affichage.mts` ne laisse QU'UN SEUL fichier du dépôt écouter
 * le tactile — `components/pwa/TirerPourActualiser.tsx` — et refuse
 * `preventDefault` tactile partout. Écrire un pincement à la main ici
 * exigerait d'élargir une règle scellée, pour réimplémenter moins bien ce
 * que le navigateur fait déjà.
 *
 * Reste donc la TOPOLOGIE, et elle suffit : sorti par un portail vers
 * `document.body`, l'écran n'est plus un descendant du `<main>` restreint,
 * et le pincement redevient celui du navigateur. C'est exactement le
 * mécanisme qui préserve déjà le zoom des photos de progression et des PDF
 * (`components/shared/MediaModal.tsx`), et c'est sa TECHNIQUE qui est reprise
 * ici — pas sa mise en page : une feuille ancrée en bas sert mieux le pouce
 * qu'une carte centrée.
 */

/** Les étapes, nommées. Aucune n'évoque une analyse. */
type Etape = "choix" | "preparation" | "apercu" | "refus";

export interface PhotoRepasSheetProps {
  readonly titreRepas: string;
  /** Identifiant STABLE du repas — `consumed_meals.id`. Jamais un `student_id`. */
  readonly consumedMealId: string;
  readonly onFermer: () => void;
  /**
   * Appelé quand l'élève valide sa photo. ⚠️ Ne consomme aucun droit et
   * n'écrit rien : c'est P3 qui ouvrira une tentative, côté serveur.
   */
  readonly onPhotoPrete: (photo: PhotoRepasPreparee) => void;
  /**
   * Vrai si ce repas a DÉJÀ une analyse réussie, d'après P1. L'écran le dit et
   * se ferme à la validation. ⚠️ Cette valeur vient du serveur ; elle n'est
   * jamais comptée côté navigateur.
   */
  readonly analyseDejaFaite?: boolean;
}

/** Conseils de prise de vue. Liste NOMMÉE, affichée, jamais bloquante. */
export const CONSEILS_PRISE_DE_VUE: readonly string[] = [
  "Placez l'assiette entièrement dans le cadre.",
  "Photographiez légèrement au-dessus du repas.",
  "Préférez une bonne lumière et évitez les ombres portées.",
  "Tenez l'appareil stable : une photo nette change tout.",
  "N'empilez pas les aliments, les portions deviennent indevinables.",
  "Laissez visibles les accompagnements et les sauces.",
  "Si vous le pouvez, posez un repère de taille connue à côté — une fourchette suffit.",
];

export function PhotoRepasSheet({
  titreRepas,
  consumedMealId,
  onFermer,
  onPhotoPrete,
  analyseDejaFaite = false,
}: PhotoRepasSheetProps) {
  const [etape, setEtape] = useState<Etape>("choix");
  const [refus, setRefus] = useState<CodeRefusPhoto | null>(null);
  const [photo, setPhoto] = useState<PhotoRepasPreparee | null>(null);
  const [apercuUrl, setApercuUrl] = useState<string | null>(null);
  const [conseilsOuverts, setConseilsOuverts] = useState(false);
  const [nombreDePrises, setNombreDePrises] = useState(0);

  const champAppareil = useRef<HTMLInputElement>(null);
  const champGalerie = useRef<HTMLInputElement>(null);

  /**
   * ⚠️ UNE URL D'OBJET DOIT ÊTRE RÉVOQUÉE, SINON LE BLOB RESTE EN MÉMOIRE
   * jusqu'au rechargement de la page. Avec des reprises illimitées — ce que
   * l'écran promet — une fuite par prise finirait par se voir sur un
   * téléphone. On révoque à chaque remplacement ET au démontage.
   */
  const remplacerApercu = useCallback((url: string | null) => {
    setApercuUrl((precedente) => {
      if (precedente !== null) URL.revokeObjectURL(precedente);
      return url;
    });
  }, []);

  useEffect(
    () => () => {
      setApercuUrl((precedente) => {
        if (precedente !== null) URL.revokeObjectURL(precedente);
        return null;
      });
    },
    [],
  );

  const traiterFichier = useCallback(
    async (fichier: File | null) => {
      if (fichier === null) {
        setRefus("aucun_fichier");
        setEtape("refus");
        return;
      }
      setEtape("preparation");
      setRefus(null);

      const resultat = await preparerPhotoRepas(fichier, consumedMealId);
      if (!resultat.ok) {
        remplacerApercu(null);
        setPhoto(null);
        setRefus(resultat.code);
        setEtape("refus");
        return;
      }
      remplacerApercu(URL.createObjectURL(resultat.blob));
      setPhoto(resultat);
      setNombreDePrises((n) => n + 1);
      setEtape("apercu");
    },
    [consumedMealId, remplacerApercu],
  );

  /**
   * ⚠️ `value = ""` APRÈS CHAQUE LECTURE, ET C'EST INDISPENSABLE. Sans cela,
   * reprendre DEUX FOIS la même photo ne déclenche aucun `change` — le
   * navigateur considère que la valeur n'a pas changé — et l'élève croit que
   * le bouton est cassé. Défaut classique des champs de fichier.
   */
  function surSelection(evenement: React.ChangeEvent<HTMLInputElement>) {
    const fichier = evenement.target.files?.[0] ?? null;
    evenement.target.value = "";
    void traiterFichier(fichier);
  }

  function reprendre() {
    remplacerApercu(null);
    setPhoto(null);
    setRefus(null);
    setEtape("choix");
  }

  const accept = PHOTO_REPAS_MIME_ENTREE.join(",");

  // ⚠️ Sans ce garde, le rendu serveur échoue : `document` n'y existe pas.
  // Même précaution que `MediaModal`.
  if (typeof document === "undefined") return null;

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Photographier ${titreRepas}`}
      className="modal-overlay-fade-in fixed inset-0 z-50 flex items-end justify-center bg-black/70 sm:items-center sm:p-4"
    >
      <div className="modal-content-scale-in flex max-h-[92vh] w-full max-w-full flex-col overflow-hidden rounded-t-card border border-border bg-card shadow-soft sm:max-w-lg sm:rounded-card">
        <div className="flex items-start justify-between gap-4 border-b border-border p-5 pb-4">
          <div className="min-w-0">
            <h3 className="font-heading text-base font-bold uppercase text-foreground">
              Photographier mon repas
            </h3>
            <p className="mt-0.5 truncate text-xs text-muted-foreground">{titreRepas}</p>
          </div>
          <button
            type="button"
            onClick={onFermer}
            aria-label="Fermer"
            className="pressable flex min-h-11 min-w-11 items-center justify-center rounded-control border border-border text-muted-foreground transition-colors hover:border-primary hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
          >
            <X size={18} aria-hidden="true" />
          </button>
        </div>

        {/* ⚠️ `pb-[max(…, env(safe-area-inset-bottom))]` : sorti du `<main>`,
            cet écran ne bénéficie plus du rembourrage de la coquille. Sans
            lui, le bouton du bas passerait sous la barre d'accueil d'un
            iPhone. Même convention qu'`AddFoodSheet`. */}
        <div className="min-h-0 flex-1 overflow-y-auto p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))]">
          {analyseDejaFaite ? (
            <p
              data-etat="deja-analyse"
              className="rounded-control border border-border bg-surface-soft/40 p-4 text-sm text-muted-foreground"
            >
              Ce repas a déjà été analysé. Vous pouvez corriger les aliments à la main dans la
              liste du repas.
            </p>
          ) : null}

          {etape === "choix" ? (
            <div data-etape="choix" className="flex flex-col gap-3">
              <button
                type="button"
                onClick={() => champAppareil.current?.click()}
                disabled={analyseDejaFaite}
                className="pressable inline-flex min-h-[56px] w-full items-center justify-center gap-2 rounded-control bg-primary px-5 py-3 text-xs font-bold uppercase tracking-widest text-primary-foreground transition-colors hover:bg-primary-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 disabled:cursor-not-allowed disabled:opacity-40"
              >
                <Camera size={18} aria-hidden="true" />
                Prendre une photo
              </button>
              <button
                type="button"
                onClick={() => champGalerie.current?.click()}
                disabled={analyseDejaFaite}
                className="pressable inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-control border border-border py-3 text-xs font-bold uppercase tracking-widest text-foreground transition-colors hover:border-primary/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 disabled:cursor-not-allowed disabled:opacity-40"
              >
                <Images size={18} aria-hidden="true" />
                Choisir dans ma galerie
              </button>

              {/* ⚠️ AIDE DISCRÈTE ET NON BLOQUANTE : repliée par défaut, un
                  élève pressé passe outre sans la lire. */}
              <details
                open={conseilsOuverts}
                onToggle={(e) => setConseilsOuverts((e.target as HTMLDetailsElement).open)}
                className="rounded-control border border-border bg-surface-soft/40"
              >
                <summary className="flex min-h-11 cursor-pointer items-center gap-2 px-4 py-3 text-xs uppercase tracking-widest text-muted-foreground">
                  <Info size={16} aria-hidden="true" />
                  Réussir sa photo
                </summary>
                <ul className="flex flex-col gap-2 px-4 pb-4 text-sm text-muted-foreground">
                  {CONSEILS_PRISE_DE_VUE.map((conseil) => (
                    <li key={conseil} className="flex gap-2">
                      <span aria-hidden="true">·</span>
                      <span>{conseil}</span>
                    </li>
                  ))}
                </ul>
              </details>
            </div>
          ) : null}

          {etape === "preparation" ? (
            <div data-etape="preparation" className="flex flex-col items-center gap-3 py-10">
              <Loader />
              {/* ⚠️ « Préparation », jamais « Analyse » : rien n'est analysé ici. */}
              <p className="text-sm text-muted-foreground">Préparation de la photo…</p>
            </div>
          ) : null}

          {etape === "apercu" && photo !== null && apercuUrl !== null ? (
            <div data-etape="apercu" className="flex flex-col gap-4">
              {/* eslint-disable-next-line @next/next/no-img-element -- blob local temporaire, hors next/image (aucune URL stable) */}
              <img
                src={apercuUrl}
                alt={`Aperçu de la photo de ${titreRepas}`}
                data-apercu-photo="repas"
                className="max-h-[50vh] w-full rounded-control bg-surface-soft object-contain"
              />
              <p className="text-xs text-muted-foreground">
                Pincez pour agrandir et vérifier la netteté. {photo.largeur} × {photo.hauteur} pixels · {Math.round(photo.octets / 1024)} ko
                {nombreDePrises > 1 ? ` · ${nombreDePrises} prises` : ""}
              </p>
              <div className="flex flex-col gap-2">
                <button
                  type="button"
                  onClick={() => onPhotoPrete(photo)}
                  className="pressable inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-control bg-primary px-5 py-3 text-xs font-bold uppercase tracking-widest text-primary-foreground transition-colors hover:bg-primary-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
                >
                  Utiliser cette photo
                </button>
                {/* ⚠️ LA REPRISE EST AUSSI VISIBLE QUE LA VALIDATION, et
                    gratuite : aucun droit n'est consommé tant que l'analyse
                    n'est pas lancée, et elle ne l'est pas dans ce lot. */}
                <button
                  type="button"
                  onClick={reprendre}
                  className="pressable inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-control border border-border py-3 text-xs font-bold uppercase tracking-widest text-foreground transition-colors hover:border-primary/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
                >
                  <RotateCcw size={16} aria-hidden="true" />
                  Reprendre la photo
                </button>
              </div>
            </div>
          ) : null}

          {etape === "refus" && refus !== null ? (
            <div data-etape="refus" data-refus={refus} className="flex flex-col gap-4">
              <p className="flex items-start gap-2 rounded-control border border-border bg-surface-soft/40 p-4 text-sm text-muted-foreground">
                <AlertTriangle size={18} className="mt-0.5 shrink-0 text-amber-400" aria-hidden="true" />
                <span role="status">{decrireRefusPhoto(refus)}</span>
              </p>
              <button
                type="button"
                onClick={reprendre}
                className="pressable inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-control bg-primary px-5 py-3 text-xs font-bold uppercase tracking-widest text-primary-foreground transition-colors hover:bg-primary-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
              >
                <RotateCcw size={16} aria-hidden="true" />
                Réessayer
              </button>
            </div>
          ) : null}

          {/* ⚠️ DIT À L'ÉLÈVE CE QUI SE PASSE VRAIMENT. L'analyse n'existe pas
              encore ; prétendre le contraire serait un faux état. */}
          <p className="mt-5 text-xs leading-relaxed text-muted-foreground">
            L&apos;estimation nutritionnelle automatique arrive prochainement. Pour l&apos;instant,
            vous pouvez ajouter vos aliments à la main dans le repas.
          </p>
        </div>

        {/* Les deux sources. `capture` ouvre l'appareil natif ; sans lui, la galerie. */}
        <input
          ref={champAppareil}
          type="file"
          accept={accept}
          capture="environment"
          onChange={surSelection}
          className="hidden"
          data-source="appareil"
          aria-hidden="true"
          tabIndex={-1}
        />
        <input
          ref={champGalerie}
          type="file"
          accept={accept}
          onChange={surSelection}
          className="hidden"
          data-source="galerie"
          aria-hidden="true"
          tabIndex={-1}
        />
      </div>
    </div>,
    document.body,
  );
}
