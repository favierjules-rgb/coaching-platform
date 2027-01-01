/**
 * CE QUE L'ÉLÈVE VOIT DE LA PRESCRIPTION — module PUR (lot R4).
 *
 * Transforme la prescription d'un exercice et les records de l'élève en
 * textes prêts à afficher, série par série. La carte de séance n'a ainsi
 * rien à calculer : elle reçoit des chaînes et les place.
 *
 * ⚠️ AUCUNE CHARGE N'EST CALCULÉE ICI : `chargeDeLaSerie` délègue à
 * `calculerChargePrescrite` (lot R1). Ce module ne fait que formuler.
 */
import { intensitePrescrite, type ModeIntensite } from "@/lib/force/intensite";
import {
  EXIGENCES_PAR_DEFAUT,
  chargeDeLaSerie,
  expliquerAbsenceDeCharge,
  formaterChargePrescrite,
  formaterNombre,
  libelleIntensiteSerie,
  libelleOrigineCharge,
  lirePrescriptionForce,
  type ChargeSerieLue,
  type ExigencesSerie,
  type PrescriptionForceTexte,
  type TypeCharge,
} from "@/lib/force/prescription";
import { parseLoad } from "@/lib/training-metrics";
import type { EntreeRecord } from "@/lib/force/records";

export interface PrescriptionSerieAffichee {
  readonly numeroSerie: number;
  /** « 80 % du 1RM réel », « RPE 8 », « RIR 2 » ; `null` sans intensité. */
  readonly intensite: string | null;
  /** « 93,25 kg », « 24,5 kg / haltère » ; `null` sans charge. */
  readonly charge: string | null;
  /** D'où vient la charge (calculée depuis tel record, ou fixée par le coach). */
  readonly origine: string | null;
  /** Pourquoi aucune charge — `null` quand l'absence est normale (RPE ou RIR seuls). */
  readonly absence: string | null;
  /** Valeur cible brute pour les placeholders (« 8,5 »), selon le mode. */
  readonly rpeCible: string | null;
  readonly rirCible: string | null;
}

export interface PrescriptionExerciceAffichee {
  readonly mode: ModeIntensite | null;
  readonly series: readonly PrescriptionSerieAffichee[];
  /** Toutes les séries portent la même prescription : un seul énoncé suffit. */
  readonly uniforme: boolean;
  /** Le champ « RIR réalisé » remplace le champ RPE (prescription en RIR). */
  readonly champRir: boolean;
  /** Type de charge : décide du champ charge (absent au poids du corps, lest, assistance). */
  readonly typeCharge: TypeCharge;
  /** Prescription stockée illisible (ne devrait pas arriver sous les contraintes de la base). */
  readonly illisible: boolean;
}

export interface ExercicePrescrit {
  readonly sets: number;
  readonly libraryExerciseId?: string | null;
  readonly prescriptionForce?: PrescriptionForceTexte;
  readonly recommendedRpe?: string | null;
  readonly recommendedLoad?: string;
}

function valeurCible(lue: ReturnType<typeof intensitePrescrite>, mode: ModeIntensite): string | null {
  return lue.ok && lue.mode === mode ? formaterNombre(lue.valeur) : null;
}

/**
 * La prescription d'un exercice, formulée pour l'élève. `null` quand
 * l'exercice n'en porte pas : la carte reste alors exactement celle d'avant
 * le lot R4.
 */
export function prescriptionAffichee(
  exercice: ExercicePrescrit,
  records: readonly EntreeRecord[] | null,
  aLaDate?: string,
): PrescriptionExerciceAffichee | null {
  if (!exercice.prescriptionForce) return null;
  const lue = lirePrescriptionForce(exercice.prescriptionForce, { series: exercice.sets });
  if (!lue.ok) {
    return { mode: null, series: [], uniforme: true, champRir: false, typeCharge: "externe", illisible: true };
  }
  const prescription = lue.prescription;
  if (prescription === null) return null;

  const series: PrescriptionSerieAffichee[] = [];
  for (let numeroSerie = 1; numeroSerie <= exercice.sets; numeroSerie += 1) {
    const charge: ChargeSerieLue = chargeDeLaSerie({
      prescription,
      numeroSerie,
      exerciseLibraryId: exercice.libraryExerciseId ?? null,
      records,
      ...(aLaDate ? { aLaDate } : {}),
    });
    const intensite = prescription.intensite ? intensitePrescrite(prescription.intensite, numeroSerie) : null;
    series.push({
      numeroSerie,
      intensite: libelleIntensiteSerie(prescription.intensite, numeroSerie),
      charge:
        charge.origine === "directe"
          ? formaterChargePrescrite(charge.chargeKg, charge.unite, charge.typeCharge)
          : charge.origine === "calculee"
            ? formaterChargePrescrite(charge.charge.chargeKg, charge.charge.unite)
            : null,
      origine: libelleOrigineCharge(charge),
      absence: expliquerAbsenceDeCharge(charge, prescription),
      rpeCible: intensite ? valeurCible(intensite, "rpe") : null,
      rirCible: intensite ? valeurCible(intensite, "rir") : null,
    });
  }

  const cle = (s: PrescriptionSerieAffichee) => JSON.stringify([s.intensite, s.charge, s.origine, s.absence]);
  const premiere = series[0];
  const uniforme = premiere === undefined || series.every((s) => cle(s) === cle(premiere));
  const mode = prescription.intensite?.mode ?? null;
  return { mode, series, uniforme, champRir: mode === "rir", typeCharge: prescription.typeCharge, illisible: false };
}

/** « 93,25 kg · 80 % du 1RM réel » — les morceaux présents seulement. */
export function enonceSerie(serie: PrescriptionSerieAffichee): string | null {
  const morceaux = [serie.charge, serie.intensite].filter((m): m is string => m !== null);
  return morceaux.length > 0 ? morceaux.join(" · ") : null;
}

/* ─── Records disponibles pour le calcul ─── */

/**
 * Les records de l'élève tels que l'écran de séance les reçoit. Sérialisable :
 * c'est aussi la forme copiée dans le snapshot hors ligne.
 */
export type RecordsPourPrescription =
  | { readonly etat: "disponibles"; readonly entrees: readonly EntreeRecord[] }
  | { readonly etat: "indisponibles"; readonly raison: string };

/** Une séance a-t-elle besoin des records pour afficher ses charges ? */
export function seanceAvecPourcentage(exercices: readonly { readonly prescriptionForce?: PrescriptionForceTexte }[]): boolean {
  return exercices.some((exercice) => exercice.prescriptionForce?.mode === "pourcentage");
}

/* ─── Exigences d'une série, pour l'état visuel ─── */

/**
 * Ce qu'une série de cet exercice exige pour être TERMINÉE (coche) :
 *   · exercice prescrit → son mode et son type de charge ;
 *   · exercice sans prescription → charge externe et répétitions, sauf si la
 *     charge conseillée se lit « poids du corps » dans le vocabulaire existant
 *     de `parseLoad` : seules les répétitions sont alors attendues.
 * L'état visuel ne bloque rien : seule la prescription structurée est exigée à
 * l'envoi (`construireWorkoutFeedbackPayload`).
 */
export function exigencesDeLExercice(exercice: ExercicePrescrit): ExigencesSerie {
  if (exercice.prescriptionForce) {
    return { mode: exercice.prescriptionForce.mode, typeCharge: exercice.prescriptionForce.typeCharge ?? "externe" };
  }
  if (parseLoad(exercice.recommendedLoad ?? "").loadType === "bodyweight") {
    return { mode: null, typeCharge: "poids_du_corps" };
  }
  return EXIGENCES_PAR_DEFAUT;
}
