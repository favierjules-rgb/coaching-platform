"use client";

import { useMemo } from "react";

import { BilanSeanceStickers } from "@/components/student/BilanSeanceStickers";
import { Loader } from "@/components/ui/Loader";
import { useFichesMusculaires } from "@/hooks/useFichesMusculaires";
import { construireBilanMusculaire, type ExerciceDeSeance } from "@/lib/bilan-muscles";
import { construireModeleSticker } from "@/lib/bilan-stickers/modele";
import { seriesRetenues, type BilanFinSeance } from "@/lib/session-completion";
import type { AdminStudentFeedback, Exercise } from "@/types";

/**
 * B4 — LE BILAN DE SÉANCE, BRANCHÉ SUR UN RETOUR ENREGISTRÉ.
 *
 * Ce composant ne calcule rien lui-même : il assemble
 *   - le bilan de la carte de fin de séance (`construireBilanFinSeance`,
 *     déjà calculé par le parent et passé tel quel) ;
 *   - le bilan musculaire B2 (`construireBilanMusculaire`), à partir des
 *     séries du retour, des exercices de la séance et des fiches de banque
 *     lues sous la RLS existante ;
 *   - le modèle B3 (`construireModeleSticker`), mémorisé : les PNG ne sont
 *     régénérés que si le retour, la séance ou les fiches changent.
 *
 * Le parent ne le monte QUE pour un retour enregistré, confirmé par le
 * serveur, et déclaré « séance terminée » (voir SessionFeedbackSection).
 */

export interface BilanSeanceSectionProps {
  feedback: AdminStudentFeedback;
  bilan: BilanFinSeance;
  exercices: readonly Exercise[];
  nomSeance: string;
}

/** Les identifiants de fiches à lire : prescrits ET remplaçants réellement faits. */
export function idsFichesDuBilan(feedback: AdminStudentFeedback, exercices: readonly Pick<Exercise, "libraryExerciseId">[]): string[] {
  const ids = new Set<string>();
  for (const e of exercices) if (e.libraryExerciseId) ids.add(e.libraryExerciseId);
  for (const entree of feedback.exerciseEntries) if (entree.substituteExerciseLibraryId) ids.add(entree.substituteExerciseLibraryId);
  return [...ids];
}

const CADRE = "rounded-card border border-border bg-card p-5 text-left";

export function BilanSeanceSection({ feedback, bilan, exercices, nomSeance }: BilanSeanceSectionProps) {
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
  const { etat, reessayer } = useFichesMusculaires(ids);

  const fiches = etat.phase === "pret" ? etat.fiches : null;
  const modele = useMemo(() => {
    if (!fiches) return null;
    const muscles = construireBilanMusculaire(feedback.exerciseEntries, { exercicesSeance: exercicesDeSeance, fiches });
    return construireModeleSticker({ nomSeance, bilan, muscles });
  }, [fiches, feedback.exerciseEntries, exercicesDeSeance, nomSeance, bilan]);

  // AUCUNE SÉRIE DE MUSCULATION (séance 100 % cardio, ou rien de saisi) :
  // aucun sticker de musculation n'a de sens. On le dit, sans rien générer.
  if (seriesRetenues(feedback.exerciseEntries).series.length === 0) {
    return (
      <section aria-label="Bilan de séance" className={CADRE}>
        <h3 className="font-heading text-base font-bold uppercase text-foreground">Ton bilan de séance</h3>
        <p className="mt-1 text-sm text-muted-foreground">
          Aucune série de musculation n&apos;a été saisie : pas de sticker à générer pour cette séance.
        </p>
      </section>
    );
  }

  if (etat.phase === "chargement") {
    return (
      <section aria-label="Bilan de séance" aria-busy="true" className={CADRE}>
        <h3 className="font-heading text-base font-bold uppercase text-foreground">Ton bilan de séance</h3>
        <Loader variante="ligne" libelle="Préparation du bilan de séance…" />
      </section>
    );
  }

  if (etat.phase === "erreur" || !modele) {
    return (
      <section aria-label="Bilan de séance" className={CADRE}>
        <h3 className="font-heading text-base font-bold uppercase text-foreground">Ton bilan de séance</h3>
        <p role="alert" className="mt-1 text-sm text-muted-foreground">
          Les muscles travaillés n&apos;ont pas pu être chargés. Vérifie ta connexion puis réessaie.
        </p>
        <button
          type="button"
          onClick={reessayer}
          className="pressable mt-3 min-h-[44px] rounded-control border border-border px-5 text-xs font-bold uppercase tracking-widest text-foreground hover:bg-surface-soft focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
        >
          Réessayer
        </button>
      </section>
    );
  }

  return (
    <div>
      <BilanSeanceStickers modele={modele} />
      {modele.musclesPartiels && (
        <p className="mt-2 px-1 text-xs text-muted-foreground">
          Certaines séries n&apos;ont pas de muscle identifiable ou pas de charge chiffrable : elles ne sont pas
          prises en compte dans les muscles dominants.
        </p>
      )}
    </div>
  );
}
