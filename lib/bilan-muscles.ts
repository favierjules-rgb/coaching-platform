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
 * LE CLASSEMENT
 * ────────────────────────────────────────────────────────────────────────
 * Critère principal : le tonnage pondéré (tonnage de la série × coefficient).
 * Les séries non chiffrables (poids du corps, assisté…) n'ont pas de tonnage :
 * elles comptent en SÉRIES pondérées, qui départagent les ex aequo et
 * deviennent le critère quand AUCUNE série localisée n'est chiffrable.
 * Dernier départage : l'ordre fixe de `BODY_ZONES`, pour un résultat stable.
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
  /** Séries pondérées attribuées à la zone (chiffrables ou non). */
  series: number;
}

export type CritereClassement = "tonnage" | "series" | "aucun";

export interface BilanMusculaire {
  /** Toutes les zones sollicitées, de la plus à la moins sollicitée. */
  zones: ZoneSollicitee[];
  /** Au plus DEUX zones : les premières du classement. */
  dominants: BodyZone[];
  critere: CritereClassement;
  /** Part du tonnage qui n'a pu être placée sur aucune zone. */
  tonnageNonLocaliseKg: number;
  /** Séries pondérées non placées (aucune source, ou cardio/full-body/autre). */
  seriesNonLocalisees: number;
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

export const NOMBRE_DOMINANTS = 2;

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
    for (const { groupe, coefficient } of parts) {
      if (!estZone(groupe)) {
        seriesNonLocalisees += coefficient;
        tonnageNonLocaliseKg += (tonnage ?? 0) * coefficient;
        continue;
      }
      const zone = parZone.get(groupe) ?? { zone: groupe, tonnageKg: 0, series: 0 };
      zone.tonnageKg += (tonnage ?? 0) * coefficient;
      zone.series += coefficient;
      parZone.set(groupe, zone);
    }
  }

  const zones = [...parZone.values()].filter((z) => z.series > 0);
  const critere: CritereClassement = zones.some((z) => z.tonnageKg > 0) ? "tonnage" : zones.length > 0 ? "series" : "aucun";
  zones.sort(
    (a, b) =>
      (critere === "tonnage" ? b.tonnageKg - a.tonnageKg : 0) ||
      b.series - a.series ||
      BODY_ZONES.indexOf(a.zone) - BODY_ZONES.indexOf(b.zone),
  );

  // Un tonnage localisé nul ne domine rien quand le critère est le tonnage :
  // une zone touchée seulement au poids du corps reste sur la silhouette,
  // mais n'est pas annoncée comme muscle dominant devant une zone chargée.
  const classables = critere === "tonnage" ? zones.filter((z) => z.tonnageKg > 0) : zones;

  return {
    zones,
    dominants: classables.slice(0, NOMBRE_DOMINANTS).map((z) => z.zone),
    critere,
    tonnageNonLocaliseKg,
    seriesNonLocalisees,
    seriesNonChiffrees,
    partiel: seriesNonLocalisees > 1e-9 || seriesNonChiffrees > 0,
    sources,
  };
}
