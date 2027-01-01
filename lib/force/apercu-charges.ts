/**
 * APERÇU COACH DES CHARGES PAR ÉLÈVE — module PUR (lot R4).
 *
 * Pour un exercice prescrit en pourcentage, la charge de CHAQUE élève
 * concerné, série par série, avec ce qui la fonde : référence, record source,
 * intensité, unité. Deux élèves ont des charges différentes parce que leurs
 * records diffèrent : le record source est donc toujours affiché à côté de la
 * charge, et l'écart entre élèves est énoncé.
 *
 * ⚠️ AUCUNE CHARGE N'EST CALCULÉE ICI : `chargeDeLaSerie` délègue à
 * `calculerChargePrescrite` (lot R1). Sans record compatible, la ligne de
 * l'élève dit pourquoi — jamais une charge de remplacement.
 */
import {
  LIBELLES_REFERENCE,
  chargeDeLaSerie,
  expliquerAbsenceDeCharge,
  formaterChargePrescrite,
  formaterNombre,
  libelleIntensiteSerie,
  lirePrescriptionForce,
  type ChargeSerieLue,
} from "@/lib/force/prescription";
import type { ExercicePrescrit } from "@/lib/force/prescription-seance";
import type { EntreeRecord } from "@/lib/force/records";
import type { UniteCharge } from "@/lib/indicateurs-progression";

export interface EleveApercu {
  readonly id: string;
  readonly nom: string;
  /** `null` : records illisibles pour cet élève (droits, erreur). */
  readonly records: readonly EntreeRecord[] | null;
}

export interface SerieApercu {
  readonly numeroSerie: number;
  readonly intensite: string | null;
  readonly charge: string | null;
  /** Charge numérique, pour comparer les élèves entre eux ; `null` sans charge. */
  readonly chargeKg: number | null;
}

export interface LigneApercu {
  readonly eleveId: string;
  readonly nom: string;
  readonly series: readonly SerieApercu[];
  /** « 1RM réel », « 1RM estimé (Epley depuis le 5RM) », « 5RM ». */
  readonly reference: string | null;
  /** « 1RM réel 120 kg du 01/09/2026 » ; pour le 1RM estimé, le 5RM source et l'estimation. */
  readonly recordSource: string | null;
  readonly unite: string | null;
  /** Pourquoi aucune charge — `null` si une charge existe. */
  readonly absence: string | null;
}

export interface ApercuCharges {
  readonly lignes: readonly LigneApercu[];
  /** Énoncé des écarts entre élèves, série par série ; `null` sans écart à expliquer. */
  readonly ecarts: readonly string[];
}

const LIBELLES_UNITE = {
  totale: "charge totale",
  "par-haltere": "par haltère",
} as const satisfies Record<UniteCharge, string>;

function dateFr(iso: string): string {
  const [annee, mois, jour] = iso.slice(0, 10).split("-");
  return jour && mois && annee ? `${jour}/${mois}/${annee}` : iso;
}

function source(lue: ChargeSerieLue): string | null {
  if (lue.origine === "directe") return "Charge fixée par le coach (identique pour tous les élèves)";
  if (lue.origine !== "calculee") return null;
  const { reference } = lue.charge;
  const origine = reference.origine;
  const statut = origine.statut === "reel" ? "réel" : "saisi estimé";
  const enregistre = `${origine.type === "1rm" ? "1RM" : "5RM"} ${formaterChargePrescrite(origine.chargeKg, origine.unite)} du ${dateFr(origine.realiseLe)} (${statut})`;
  return reference.reference === "1rm_estime"
    ? `${enregistre} → 1RM estimé ${formaterChargePrescrite(Math.round(reference.chargeKg * 100) / 100, reference.unite)}`
    : enregistre;
}

/**
 * L'aperçu d'un exercice pour une liste d'élèves. `null` quand l'exercice
 * n'est pas prescrit en pourcentage : sans calcul, il n'y a rien à comparer
 * (une charge directe est la même pour tous).
 */
export function apercuCharges(
  exercice: ExercicePrescrit,
  eleves: readonly EleveApercu[],
  aLaDate?: string,
): ApercuCharges | null {
  const lue = lirePrescriptionForce(exercice.prescriptionForce, { series: exercice.sets });
  if (!lue.ok || lue.prescription === null) return null;
  const prescription = lue.prescription;
  if (prescription.intensite?.mode !== "pourcentage") return null;
  const intensite = prescription.intensite;

  const lignes: LigneApercu[] = eleves.map((eleve) => {
    const lues: ChargeSerieLue[] = [];
    const series: SerieApercu[] = [];
    for (let numeroSerie = 1; numeroSerie <= exercice.sets; numeroSerie += 1) {
      const charge = chargeDeLaSerie({
        prescription,
        numeroSerie,
        exerciseLibraryId: exercice.libraryExerciseId ?? null,
        records: eleve.records,
        ...(aLaDate ? { aLaDate } : {}),
      });
      lues.push(charge);
      const kg = charge.origine === "calculee" ? charge.charge.chargeKg : charge.origine === "directe" ? charge.chargeKg : null;
      const unite = charge.origine === "calculee" ? charge.charge.unite : charge.origine === "directe" ? charge.unite : null;
      series.push({
        numeroSerie,
        intensite: libelleIntensiteSerie(intensite, numeroSerie),
        charge: kg !== null && unite !== null ? formaterChargePrescrite(kg, unite) : null,
        chargeKg: kg,
      });
    }
    const premiere = lues[0];
    const unite = premiere?.origine === "calculee" ? premiere.charge.unite : premiere?.origine === "directe" ? premiere.unite : null;
    return {
      eleveId: eleve.id,
      nom: eleve.nom,
      series,
      reference: LIBELLES_REFERENCE[intensite.reference],
      recordSource: premiere ? source(premiere) : null,
      unite: unite === null ? null : LIBELLES_UNITE[unite],
      absence: premiere ? expliquerAbsenceDeCharge(premiere, prescription) : null,
    };
  });

  const ecarts: string[] = [];
  for (let numeroSerie = 1; numeroSerie <= exercice.sets; numeroSerie += 1) {
    const valeurs = lignes
      .map((ligne) => ({ ligne, serie: ligne.series[numeroSerie - 1] }))
      .filter((v): v is { ligne: LigneApercu; serie: SerieApercu & { chargeKg: number } } => v.serie?.chargeKg != null);
    if (valeurs.length < 2) continue;
    const triees = [...valeurs].sort((a, b) => a.serie.chargeKg - b.serie.chargeKg);
    const bas = triees[0];
    const haut = triees[triees.length - 1];
    if (bas.serie.chargeKg === haut.serie.chargeKg) continue;
    ecarts.push(
      `Série ${numeroSerie} : de ${bas.serie.charge} (${bas.ligne.nom}) à ${haut.serie.charge} (${haut.ligne.nom}), soit ${formaterNombre(
        haut.serie.chargeKg - bas.serie.chargeKg,
      )} kg d'écart — même intensité, records différents.`,
    );
  }
  const unites = new Set(lignes.map((ligne) => ligne.unite).filter((u): u is string => u !== null));
  if (unites.size > 1) ecarts.push("Attention : les records ne sont pas tous dans la même unité (charge totale ou par haltère).");
  return { lignes, ecarts };
}
