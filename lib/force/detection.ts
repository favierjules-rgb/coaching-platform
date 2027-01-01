/**
 * RECORDS DÉTECTÉS EN SÉANCE — ce que l'élève et le coach en voient (lot R5).
 *
 * Module PUR : il reçoit les lignes de `student_strength_records` liées à un
 * retour (et les lignes qui les corrigent ou les annulent), et rend des
 * textes. La détection elle-même vit dans la base (`detecter_records_retour`).
 *
 * ⚠️ RÉEL ET ESTIMÉ RESTENT DISTINCTS. Un 1RM réel vient d'une répétition
 * unique ; un 5RM réel de cinq répétitions. Le 1RM ESTIMÉ n'est jamais un
 * record détecté : il est affiché à côté d'un nouveau 5RM, calculé par la
 * règle du lot R1 (Epley), et nommé « estimé ».
 */
import { entreeDepuisLigne, uniteDepuisStockage, type LigneRecord } from "@/lib/force/stockage";
import { arrondirAuCentieme, entreesEnVigueur, estimerUnRmDepuisCinqRm, type TypeRecord } from "@/lib/force/records";
import { chargeAffichee } from "@/lib/force/vue-records";
import { resolvePrescription } from "@/lib/workout-history";

export interface RecordDetecteAffiche {
  readonly id: string;
  readonly exerciseLibraryId: string;
  readonly nomExercice: string;
  readonly type: TypeRecord;
  /** « Nouveau 1RM réel » ou « Nouveau 5RM réel ». */
  readonly titre: string;
  /** « 100 kg », « 24 kg / haltère » — jamais doublée. */
  readonly charge: string;
  readonly repetitions: 1 | 5;
  /** JJ/MM/AAAA, date de la séance. */
  readonly date: string;
  /** Pour un 5RM : le 1RM ESTIMÉ qui en découle (Epley, lot R1) ; `null` sinon. */
  readonly unRmEstime: string | null;
}

const TITRES = {
  "1rm": "Nouveau 1RM réel",
  "5rm": "Nouveau 5RM réel",
} as const satisfies Record<TypeRecord, string>;

const REPETITIONS = { "1rm": 1, "5rm": 5 } as const satisfies Record<TypeRecord, 1 | 5>;

function dateFr(iso: string): string {
  const [annee, mois, jour] = iso.slice(0, 10).split("-");
  return jour && mois && annee ? `${jour}/${mois}/${annee}` : iso;
}

/**
 * Les records détectés depuis CE retour et toujours valables (ni annulés, ni
 * corrigés depuis — règle `entreesEnVigueur` du lot R1). `noms` : identifiant
 * de bibliothèque → nom affiché ; à défaut, « Exercice ».
 */
export function recordsDetectesAffiches(
  lignes: readonly LigneRecord[],
  workoutFeedbackId: string,
  noms: Readonly<Record<string, string>>,
): RecordDetecteAffiche[] {
  const entrees = lignes.map(entreeDepuisLigne).flatMap((lue) => (lue.ok ? [lue.entree] : []));
  const valables = new Set(entreesEnVigueur(entrees).map((entree) => entree.id));
  return lignes
    .filter(
      (ligne) =>
        ligne.source === "detection_seance" &&
        ligne.workout_feedback_id === workoutFeedbackId &&
        !ligne.annule &&
        valables.has(ligne.id),
    )
    .map((ligne) => {
      const type = ligne.type_record as TypeRecord;
      const unite = uniteDepuisStockage(ligne.unite_charge as "totale" | "par_haltere");
      const charge = Number(ligne.charge_kg);
      const estimation = type === "5rm" ? estimerUnRmDepuisCinqRm(charge) : null;
      return {
        id: ligne.id,
        exerciseLibraryId: ligne.exercise_library_id,
        nomExercice: noms[ligne.exercise_library_id] ?? "Exercice",
        type,
        titre: TITRES[type],
        charge: chargeAffichee(charge, unite),
        repetitions: REPETITIONS[type],
        date: dateFr(ligne.realise_le),
        unRmEstime: estimation?.ok ? chargeAffichee(arrondirAuCentieme(estimation.chargeKg), unite) : null,
      };
    })
    .sort((a, b) => a.nomExercice.localeCompare(b.nomExercice, "fr") || a.type.localeCompare(b.type));
}

/**
 * Identifiant de bibliothèque → nom, depuis un retour enregistré : le nom
 * RÉALISÉ d'un remplacement (fiche de banque du remplaçant) ; pour les
 * exercices prescrits, l'appelant peut compléter avec la séance.
 */
export function nomsDesExercicesDuRetour(
  feedback: {
    readonly prescribedSnapshot?: unknown;
    readonly exerciseEntries: readonly {
      readonly substituteExerciseLibraryId?: string | null;
      readonly substituteExerciseName?: string | null;
    }[];
  },
  exercicesPrescrits: readonly { readonly libraryExerciseId?: string | null; readonly name: string }[] = [],
): Record<string, string> {
  const noms: Record<string, string> = {};
  // La photographie du prescrit (lot historique) porte l'identifiant de
  // bibliothèque et le nom de chaque exercice au moment de la séance.
  const snapshot = resolvePrescription(feedback.prescribedSnapshot, false).snapshot;
  for (const bloc of snapshot?.blocks ?? []) {
    for (const exercice of bloc.exercises) {
      if (exercice.exerciseLibraryId) noms[exercice.exerciseLibraryId] = exercice.name;
    }
  }
  for (const exercice of exercicesPrescrits) {
    if (exercice.libraryExerciseId) noms[exercice.libraryExerciseId] = exercice.name;
  }
  for (const entree of feedback.exerciseEntries) {
    if (entree.substituteExerciseLibraryId && entree.substituteExerciseName) {
      noms[entree.substituteExerciseLibraryId] = entree.substituteExerciseName;
    }
  }
  return noms;
}
