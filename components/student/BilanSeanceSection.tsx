"use client";

import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Share2, X } from "lucide-react";

import { BilanSeanceStickers, type CacheStickers } from "@/components/student/BilanSeanceStickers";
import { Loader } from "@/components/ui/Loader";
import { useFichesMusculaires } from "@/hooks/useFichesMusculaires";
import { construireBilanMusculaire, type ExerciceDeSeance } from "@/lib/bilan-muscles";
import { construireModeleSticker } from "@/lib/bilan-stickers/modele";
import { seriesRetenues, type BilanFinSeance } from "@/lib/session-completion";
import type { AdminStudentFeedback, Exercise } from "@/types";

/**
 * « PARTAGER MON RETOUR » — un bouton discret sous « Modifier mon retour »,
 * et un menu en fenêtre modale.
 *
 * Ce composant ne calcule rien lui-même : il assemble
 *   - le bilan de la carte de fin de séance (`construireBilanFinSeance`,
 *     calculé par le parent et passé tel quel) ;
 *   - le bilan musculaire B2 (`construireBilanMusculaire`), à partir des
 *     séries du retour, des exercices de la séance et des fiches de banque
 *     lues sous la RLS existante — À LA PREMIÈRE OUVERTURE seulement ;
 *   - le modèle B3 (`construireModeleSticker`), mémorisé.
 *
 * Les PNG déjà produits sont gardés (par carte et par couleur) tant que la
 * page vit : fermer puis rouvrir le menu ne régénère rien.
 *
 * Le parent ne le monte QUE pour un retour enregistré, confirmé par le
 * serveur, déclaré « séance terminée », hors mode présentiel. Sans aucune
 * série de musculation (séance 100 % cardio), il n'affiche rien.
 */

export interface BilanSeanceSectionProps {
  feedback: AdminStudentFeedback;
  bilan: BilanFinSeance;
  exercices: readonly Exercise[];
  nomSeance: string;
  /** Pour les tests : une photo d'exemple à proposer en fond d'aperçu. */
  photoDemonstration?: string | null;
}

/** Les identifiants de fiches à lire : prescrits ET remplaçants réellement faits. */
export function idsFichesDuBilan(feedback: AdminStudentFeedback, exercices: readonly Pick<Exercise, "libraryExerciseId">[]): string[] {
  const ids = new Set<string>();
  for (const e of exercices) if (e.libraryExerciseId) ids.add(e.libraryExerciseId);
  for (const entree of feedback.exerciseEntries) if (entree.substituteExerciseLibraryId) ids.add(entree.substituteExerciseLibraryId);
  return [...ids];
}

const FOCUSABLES = 'button:not([disabled]), [href], input, select, textarea, [tabindex]:not([tabindex="-1"])';

export function BilanSeanceSection({ feedback, bilan, exercices, nomSeance, photoDemonstration }: BilanSeanceSectionProps) {
  const [ouvert, setOuvert] = useState(false);
  const [dejaOuvert, setDejaOuvert] = useState(false);
  const idTitre = useId();
  const boite = useRef<HTMLDivElement>(null);
  const fermeture = useRef<HTMLButtonElement>(null);
  const declencheur = useRef<HTMLButtonElement>(null);

  // Une clé de contenu : la liste d'exercices du parent est reconstruite à
  // chaque rendu, mais son CONTENU ne change pas.
  const cleExercices = exercices.map((e) => `${e.id}|${e.name}|${e.muscleGroup ?? ""}|${e.libraryExerciseId ?? ""}`).join("§");
  const exercicesDeSeance = useMemo<ExerciceDeSeance[]>(
    () =>
      cleExercices
        ? cleExercices.split("§").map((ligne) => {
            const [id, name, muscleGroup, libraryExerciseId] = ligne.split("|");
            return { id, name, muscleGroup: muscleGroup || null, libraryExerciseId: libraryExerciseId || null };
          })
        : [],
    [cleExercices],
  );

  const ids = useMemo(() => idsFichesDuBilan(feedback, exercicesDeSeance), [feedback, exercicesDeSeance]);
  const { etat, reessayer } = useFichesMusculaires(ids, dejaOuvert);

  const fiches = etat.phase === "pret" ? etat.fiches : null;
  const modele = useMemo(() => {
    if (!fiches) return null;
    const muscles = construireBilanMusculaire(feedback.exerciseEntries, { exercicesSeance: exercicesDeSeance, fiches });
    return construireModeleSticker({ nomSeance, bilan, muscles });
  }, [fiches, feedback.exerciseEntries, exercicesDeSeance, nomSeance, bilan]);

  // Un cache PAR MODÈLE : un retour modifié donne d'autres images.
  const { images: cache } = useMemo<{ modele: typeof modele; images: CacheStickers }>(() => ({ modele, images: new Map() }), [modele]);
  useEffect(
    () => () => {
      for (const { url } of cache.values()) URL.revokeObjectURL(url);
    },
    [cache],
  );

  const fermer = useCallback(() => setOuvert(false), []);

  useEffect(() => {
    if (!ouvert) return;
    // La page ne bouge pas : sur ordinateur, retirer la barre de défilement
    // décalerait le contenu ; on compense exactement sa largeur.
    const corps = document.body;
    const avant = { overflow: corps.style.overflow, paddingRight: corps.style.paddingRight };
    const barre = window.innerWidth - document.documentElement.clientWidth;
    corps.style.overflow = "hidden";
    if (barre > 0) corps.style.paddingRight = `${barre}px`;

    function auClavier(evenement: KeyboardEvent) {
      if (evenement.key === "Escape") {
        evenement.stopPropagation();
        fermer();
        return;
      }
      if (evenement.key !== "Tab" || !boite.current) return;
      // Piège à focus : la tabulation tourne DANS la fenêtre.
      const cibles = Array.from(boite.current.querySelectorAll<HTMLElement>(FOCUSABLES));
      if (cibles.length === 0) return;
      const premier = cibles[0];
      const dernier = cibles[cibles.length - 1];
      if (evenement.shiftKey && document.activeElement === premier) {
        evenement.preventDefault();
        dernier.focus();
      } else if (!evenement.shiftKey && document.activeElement === dernier) {
        evenement.preventDefault();
        premier.focus();
      }
    }
    document.addEventListener("keydown", auClavier, true);
    // `preventScroll` : donner le focus ne fait pas défiler la page derrière.
    fermeture.current?.focus({ preventScroll: true });
    const retour = declencheur.current;

    return () => {
      document.removeEventListener("keydown", auClavier, true);
      corps.style.overflow = avant.overflow;
      corps.style.paddingRight = avant.paddingRight;
      retour?.focus({ preventScroll: true });
    };
  }, [ouvert, fermer]);

  // AUCUNE SÉRIE DE MUSCULATION (séance 100 % cardio, ou rien de saisi) :
  // rien à partager, donc pas de bouton.
  if (seriesRetenues(feedback.exerciseEntries).series.length === 0) return null;

  return (
    <>
      <button
        ref={declencheur}
        type="button"
        aria-haspopup="dialog"
        onClick={() => {
          setDejaOuvert(true);
          setOuvert(true);
        }}
        className="pressable mx-auto mt-2 flex min-h-[44px] items-center gap-2 px-4 text-xs uppercase tracking-widest text-muted-foreground underline-offset-4 transition-colors hover:text-foreground hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
      >
        <Share2 size={14} aria-hidden="true" />
        Partager mon retour
      </button>

      {ouvert &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            className="animate-fade-in fixed inset-0 z-[100] flex items-center justify-center overscroll-contain bg-black/60 p-4"
            // Le clic sur le VOILE ferme ; un clic dans la fenêtre ne remonte pas.
            onClick={fermer}
            data-partage-voile
          >
            <div
              ref={boite}
              role="dialog"
              aria-modal="true"
              aria-labelledby={idTitre}
              onClick={(evenement) => evenement.stopPropagation()}
              className="flex max-h-[calc(100dvh-2rem)] w-full max-w-[380px] flex-col overflow-hidden rounded-card border border-border bg-card shadow-soft"
            >
              <div className="flex items-center justify-between gap-3 px-4 pb-1 pt-3">
                <h2 id={idTitre} className="font-heading text-sm font-bold uppercase text-foreground">
                  Partager mon retour
                </h2>
                <button
                  ref={fermeture}
                  type="button"
                  onClick={fermer}
                  aria-label="Fermer"
                  className="pressable flex h-9 w-9 shrink-0 items-center justify-center rounded-control text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
                >
                  <X size={18} aria-hidden="true" />
                </button>
              </div>
              <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-4 pt-2">
                {modele ? (
                  <>
                    <BilanSeanceStickers modele={modele} cache={cache} photoDemonstration={photoDemonstration} />
                    {modele.musclesPartiels && (
                      <p className="mt-1 text-center text-[11px] text-muted-foreground">
                        Certaines séries n&apos;ont pas de muscle identifiable ou pas de charge chiffrable : elles ne comptent
                        pas dans les muscles dominants.
                      </p>
                    )}
                  </>
                ) : etat.phase === "erreur" ? (
                  <div className="py-6 text-center">
                    <p role="alert" className="text-sm text-muted-foreground">
                      Les muscles travaillés n&apos;ont pas pu être chargés. Vérifie ta connexion puis réessaie.
                    </p>
                    <button
                      type="button"
                      onClick={reessayer}
                      className="pressable mt-3 min-h-[44px] rounded-control border border-border px-5 text-xs font-bold uppercase tracking-widest text-foreground hover:bg-surface-soft focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
                    >
                      Réessayer
                    </button>
                  </div>
                ) : (
                  <div className="flex min-h-[200px] items-center justify-center" aria-busy="true">
                    <Loader variante="ligne" libelle="Préparation du bilan de séance…" />
                  </div>
                )}
              </div>
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}
