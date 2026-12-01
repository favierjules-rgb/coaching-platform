import { repartitionMusculaire, type PartMusculaire } from "@/lib/coefficients-musculaires";
import { BODY_ZONES, type BodyZone } from "@/lib/muscle-heatmap";
import { normalizeExerciseName } from "@/lib/previous-performance";
import { seriesRetenues, tonnageDeSerie } from "@/lib/session-completion";
import type { AdminExerciseFeedbackEntry, MuscleGroup } from "@/types";

/**
 * BILAN MUSCULAIRE D'UNE SÉANCE — quels muscles, et lesquels dominent.
 *
 * Fonction PURE : ni React, ni Supabase. Les données arrivent déjà lues sous
 * RLS par l'appelant (retour de l'élève, exercices de la séance, fiches de
 * banque actives — `exercise_library_select_active`). Aucun nouvel accès.
 *
 * ────────────────────────────────────────────────────────────────────────
 * UN SEUL MOTEUR
 * ────────────────────────────────────────────────────────────────────────
 * Les séries retenues et le tonnage de chaque série viennent de
 * `lib/session-completion.ts` (`seriesRetenues`, `tonnageDeSerie`) — ceux-là
 * mêmes qui font le total de la carte. La somme des parts musculaires d'une
 * séance est donc, par construction, le tonnage de la carte.
 *
 * ────────────────────────────────────────────────────────────────────────
 * D'OÙ VIENNENT LES MUSCLES D'UNE SÉRIE — dans cet ordre, sans repli inventé
 * ────────────────────────────────────────────────────────────────────────
 * 1. L'élève a REMPLACÉ l'exercice (`substituteExerciseName` non vide) :
 *    les muscles du REMPLAÇANT, lus sur sa fiche de banque
 *    (`substituteExerciseLibraryId`). Le nom est dérivé de cet identifiant par
 *    le trigger `enforce_exercise_feedback_substitution`, donc les deux vont
 *    ensemble. Fiche supprimée depuis (identifiant `null`, nom conservé) ou
 *    illisible : NON LOCALISÉ. On ne retombe JAMAIS sur le prescrit — ce
 *    serait attribuer à l'élève un exercice qu'il n'a pas fait.
 * 2. Sinon, l'exercice PRESCRIT, retrouvé par `exerciseId` (identifiant de la
 *    ligne d'exercice de la séance). Sans `exerciseId` (retours anciens), par
 *    nom normalisé — seulement si UN SEUL exercice de la séance porte ce nom.
 *    a. sa fiche de banque (`libraryExerciseId`) : principal + secondaires ;
 *    b. à défaut, son étiquette `muscleGroup` libre : principal seul (les
 *       groupes suivants d'une étiquette composée deviennent secondaires).
 * 3. Rien de tout cela : NON LOCALISÉ.
 *
 * ⚠️ PAS DE REPLI SUR LES GROUPES DE LA SÉANCE. La carte de chaleur, elle, y
 * retombe (`resolveExerciseMuscleGroups`) ; ici ce serait affirmer, par
 * exemple, que chaque exercice sans étiquette d'une séance « Pectoraux, dos »
 * travaille les deux — un classement inventé.
 *
 * ⚠️ PRIORITÉ À LA FICHE SUR L'ÉTIQUETTE DE LA LIGNE : seule la fiche porte
 * les muscles secondaires. Si le coach a surchargé l'étiquette d'une ligne
 * pour une séance précise, cette surcharge n'est pas lue quand une fiche
 * existe — à confirmer avec le coach.
 *
 * ────────────────────────────────────────────────────────────────────────
 * DEUX CALCULS SÉPARÉS (règle définitive du 01/12/2026)
 * ────────────────────────────────────────────────────────────────────────
 * - TONNAGE : tonnage de la série × coefficient de tonnage (0,60 / 0,40,
 *   `lib/coefficients-musculaires.ts`, fichier inchangé). Les secondaires
 *   reçoivent leur part de TONNAGE, comme avant.
 * - SÉRIES : chaque série réalisée compte 1 série pour le muscle PRINCIPAL,
 *   et rien d'autre. Les muscles secondaires ne reçoivent AUCUNE série : ni
 *   0,5, ni répartition, ni cumul indirect. Les coefficients du tonnage n'y
 *   entrent jamais : c'était la cause de « 3 + 3 séries d'épaules = 5 ».
 *
 * ⚠️ LE PRINCIPAL EST LA PREMIÈRE PART rendue par `repartitionMusculaire` :
 * c'est son contrat (« le PREMIER est le principal »), vérifié par les tests
 * C1, C2, C4 et C6 de `scripts/tests/bilan-muscles.mts`.
 *
 * ────────────────────────────────────────────────────────────────────────
 * LE CLASSEMENT
 * ────────────────────────────────────────────────────────────────────────
 * Critère principal : les séries attribuées comme muscle PRINCIPAL.
 * Ex aequo : le tonnage pondéré. Dernier départage : l'ordre fixe de
 * `BODY_ZONES`, pour un résultat stable. Une zone qui n'a été que secondaire
 * (0 série) n'est JAMAIS un muscle dominant et n'est pas colorée sur la
 * silhouette ; elle reste dans `zones` pour son tonnage.
 *
 * Seules les 12 zones dessinées sur le schéma (`BODY_ZONES`) sont classées.
 * « cardio », « full-body » et « autre » ne désignent pas un muscle : leur
 * part est comptée en non localisé, jamais placée sur la silhouette.
 */

/** Ce que le bilan lit d'une fiche de banque — rien de plus. */
export interface FicheMusculaire {
  muscleGroup: string;
  secondaryMuscles: readonly string[];
}

/** Ce que le bilan lit d'une ligne d'exercice de la séance — rien de plus. */
export interface ExerciceDeSeance {
  id: string;
  name: string;
  muscleGroup?: string | null;
  libraryExerciseId?: string | null;
}

export const SOURCES_MUSCLES = [
  "fiche-remplacant",
  "fiche-prescrit",
  "etiquette-prescrit",
  "remplacant-sans-fiche",
  "exercice-introuvable",
  "non-renseigne",
] as const;
export type SourceMuscles = (typeof SOURCES_MUSCLES)[number];

/** Les sources qui produisent une répartition ; les autres sont non localisées. */
export const SOURCE_LOCALISANTE = {
  "fiche-remplacant": true,
  "fiche-prescrit": true,
  "etiquette-prescrit": true,
  "remplacant-sans-fiche": false,
  "exercice-introuvable": false,
  "non-renseigne": false,
} as const satisfies Record<SourceMuscles, boolean>;

export interface MusclesDeSerie {
  source: SourceMuscles;
  parts: PartMusculaire[];
}

export interface ContexteMusculaire {
  exercicesSeance: readonly ExerciceDeSeance[];
  /** Fiches de banque lisibles, par identifiant. Une fiche absente = illisible. */
  fiches: ReadonlyMap<string, FicheMusculaire>;
}

function depuisFiche(source: SourceMuscles, fiche: FicheMusculaire): MusclesDeSerie {
  const parts = repartitionMusculaire(fiche.muscleGroup, fiche.secondaryMuscles);
  return parts.length > 0 ? { source, parts } : { source: "non-renseigne", parts: [] };
}

/** Retrouve la ligne prescrite d'une série, sans jamais deviner. */
function exercicePrescrit(
  entry: Pick<AdminExerciseFeedbackEntry, "exerciseId" | "exerciseName">,
  exercices: readonly ExerciceDeSeance[],
): ExerciceDeSeance | null {
  if (entry.exerciseId) return exercices.find((e) => e.id === entry.exerciseId) ?? null;
  const cle = normalizeExerciseName(entry.exerciseName);
  if (!cle) return null;
  const homonymes = exercices.filter((e) => normalizeExerciseName(e.name) === cle);
  return homonymes.length === 1 ? homonymes[0] : null;
}

/** Les muscles d'UNE série — voir l'ordre de résolution en tête de fichier. */
export function musclesDeSerie(
  entry: Pick<AdminExerciseFeedbackEntry, "exerciseId" | "exerciseName" | "substituteExerciseName" | "substituteExerciseLibraryId">,
  contexte: ContexteMusculaire,
): MusclesDeSerie {
  if (entry.substituteExerciseName?.trim()) {
    const fiche = entry.substituteExerciseLibraryId ? contexte.fiches.get(entry.substituteExerciseLibraryId) : undefined;
    return fiche ? depuisFiche("fiche-remplacant", fiche) : { source: "remplacant-sans-fiche", parts: [] };
  }

  const prescrit = exercicePrescrit(entry, contexte.exercicesSeance);
  if (!prescrit) return { source: "exercice-introuvable", parts: [] };

  const fiche = prescrit.libraryExerciseId ? contexte.fiches.get(prescrit.libraryExerciseId) : undefined;
  if (fiche) return depuisFiche("fiche-prescrit", fiche);

  const parts = repartitionMusculaire(prescrit.muscleGroup);
  return parts.length > 0 ? { source: "etiquette-prescrit", parts } : { source: "non-renseigne", parts: [] };
}

const ZONES: ReadonlySet<string> = new Set(BODY_ZONES);
const estZone = (groupe: MuscleGroup): groupe is MuscleGroup & BodyZone => ZONES.has(groupe);

export interface ZoneSollicitee {
  zone: BodyZone;
  /** Tonnage pondéré attribué à la zone, en kg (non arrondi). */
  tonnageKg: number;
  /**
   * Séries réalisées (chiffrables ou non) où la zone est le muscle PRINCIPAL.
   * Nombre entier. 0 pour une zone seulement secondaire.
   */
  series: number;
}

export type CritereClassement = "series" | "aucun";

export interface BilanMusculaire {
  /**
   * Les zones qui ont reçu des séries (principal) ou du tonnage (principal ou
   * secondaire), de la plus à la moins sollicitée.
   */
  zones: ZoneSollicitee[];
  /** Au plus `NOMBRE_DOMINANTS` zones, toutes avec au moins 1 série. */
  dominants: BodyZone[];
  critere: CritereClassement;
  /** Part du tonnage qui n'a pu être placée sur aucune zone. */
  tonnageNonLocaliseKg: number;
  /**
   * Séries réalisées dont le muscle PRINCIPAL n'a pu être placé (aucune
   * source, ou cardio/full-body/autre). Nombre entier.
   * Invariant : Σ zones.series + seriesNonLocalisees = séries faites.
   */
  seriesNonLocalisees: number;
  /**
   * Mentions de muscles SECONDAIRES hors des 12 zones (ex. « trapèzes ») :
   * leur part de TONNAGE n'a pas pu être placée. Sans effet sur les séries.
   */
  secondairesNonLocalises: number;
  /** Séries retenues dont le tonnage n'est pas chiffrable. */
  seriesNonChiffrees: number;
  /**
   * Le classement repose sur des données incomplètes : une part non
   * localisée, ou des séries non chiffrables. L'interface doit le dire.
   */
  partiel: boolean;
  /** Combien de séries retenues relèvent de chaque source. */
  sources: Record<SourceMuscles, number>;
}

function sourcesAZero(): Record<SourceMuscles, number> {
  return {
    "fiche-remplacant": 0,
    "fiche-prescrit": 0,
    "etiquette-prescrit": 0,
    "remplacant-sans-fiche": 0,
    "exercice-introuvable": 0,
    "non-renseigne": 0,
  } satisfies Record<SourceMuscles, number>;
}

export const NOMBRE_DOMINANTS = 3;

/** Construit le bilan musculaire d'un retour de séance. */
export function construireBilanMusculaire(
  entries: readonly AdminExerciseFeedbackEntry[],
  contexte: ContexteMusculaire,
): BilanMusculaire {
  const { series } = seriesRetenues(entries);
  const parZone = new Map<BodyZone, ZoneSollicitee>();
  const sources = sourcesAZero();
  let tonnageNonLocaliseKg = 0;
  let seriesNonLocalisees = 0;
  let secondairesNonLocalises = 0;
  let seriesNonChiffrees = 0;

  for (const entry of series) {
    const tonnage = tonnageDeSerie(entry);
    if (tonnage === null) seriesNonChiffrees += 1;
    const { source, parts } = musclesDeSerie(entry, contexte);
    sources[source] += 1;

    if (parts.length === 0) {
      seriesNonLocalisees += 1;
      tonnageNonLocaliseKg += tonnage ?? 0;
      continue;
    }
    parts.forEach(({ groupe, coefficient }, rang) => {
      const principal = rang === 0;
      // TONNAGE : coefficient de tonnage, pour toutes les parts.
      // SÉRIES : 1 pour le principal, rien pour les secondaires.
      if (!estZone(groupe)) {
        tonnageNonLocaliseKg += (tonnage ?? 0) * coefficient;
        if (principal) seriesNonLocalisees += 1;
        else secondairesNonLocalises += 1;
        return;
      }
      const zone = parZone.get(groupe) ?? { zone: groupe, tonnageKg: 0, series: 0 };
      zone.tonnageKg += (tonnage ?? 0) * coefficient;
      if (principal) zone.series += 1;
      parZone.set(groupe, zone);
    });
  }

  // Une zone seulement secondaire au poids du corps n'a ni série ni tonnage :
  // elle n'apporte rien et n'est pas listée.
  const zones = [...parZone.values()].filter((z) => z.series > 0 || z.tonnageKg > 0);
  const critere: CritereClassement = zones.some((z) => z.series > 0) ? "series" : "aucun";
  zones.sort(
    (a, b) =>
      b.series - a.series ||
      b.tonnageKg - a.tonnageKg ||
      BODY_ZONES.indexOf(a.zone) - BODY_ZONES.indexOf(b.zone),
  );

  return {
    zones,
    dominants: zones
      .filter((z) => z.series > 0)
      .slice(0, NOMBRE_DOMINANTS)
      .map((z) => z.zone),
    critere,
    tonnageNonLocaliseKg,
    seriesNonLocalisees,
    secondairesNonLocalises,
    seriesNonChiffrees,
    partiel: seriesNonLocalisees > 0 || secondairesNonLocalises > 0 || seriesNonChiffrees > 0,
    sources,
  };
}
