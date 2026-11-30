import { normalizeMuscleGroups } from "@/lib/training-metrics";
import type { MuscleGroup } from "@/types";

/**
 * COEFFICIENTS MUSCULAIRES — LA source de vérité unique.
 *
 * ────────────────────────────────────────────────────────────────────────
 * UNE CONVENTION DE RÉPARTITION, PAS UNE MESURE
 * ────────────────────────────────────────────────────────────────────────
 * Ces parts disent comment le bilan de séance RÉPARTIT le volume d'une série
 * entre les muscles déclarés de l'exercice. Elles ne prétendent pas mesurer
 * l'activation réelle d'un muscle : aucune donnée EMG, aucune biomécanique.
 * Un développé couché ne sollicite pas « 60 % de pectoraux » ; on décide de
 * compter 60 % de son volume au muscle principal, et c'est tout.
 *
 * Convention validée le 30/11/2026 :
 *   - muscle principal : 0,60 ;
 *   - 0,40 partagés À PARTS ÉGALES entre les muscles secondaires ;
 *   - aucun muscle secondaire : 1,00 au muscle principal.
 *
 * La somme des parts d'un exercice vaut 1, à l'arrondi flottant près : c'est
 * vérifié par `scripts/tests/bilan-muscles.mts`, pas seulement promis ici.
 */
export const PART_MUSCLE_PRINCIPAL = 0.6;
export const PART_MUSCLES_SECONDAIRES = 0.4;

export interface PartMusculaire {
  groupe: MuscleGroup;
  coefficient: number;
}

/**
 * Répartit un exercice entre ses muscles.
 *
 * Les libellés passent par `normalizeMuscleGroups` (lib/training-metrics.ts),
 * le normaliseur déjà utilisé par les métriques et la carte de chaleur : la
 * banque stocke `muscle_group` en texte libre sans contrainte (mesuré :
 * `asMuscleGroup` ne fait qu'un transtypage), une valeur hors taxonomie
 * devient donc « autre » au lieu d'être crue sur parole.
 *
 * ⚠️ Un libellé principal composé (« Pectoraux, triceps ») rend plusieurs
 * groupes : le PREMIER est le principal, les suivants rejoignent les
 * secondaires. C'est la convention déjà en place dans
 * `resolveExerciseMuscleGroup` (« premier MuscleGroup d'un exercice »).
 *
 * Un secondaire identique au principal, ou répété, n'est compté qu'une fois :
 * sinon un muscle recevrait deux parts pour une seule déclaration.
 *
 * Rend une liste vide si AUCUN principal n'est déclaré (libellé vide) : pas de
 * répartition inventée.
 */
export function repartitionMusculaire(
  principal: string | null | undefined,
  secondaires: readonly string[] = [],
): PartMusculaire[] {
  if (!principal || !principal.trim()) return [];
  const [groupePrincipal, ...autresDuPrincipal] = normalizeMuscleGroups(principal);

  const groupesSecondaires: MuscleGroup[] = [];
  const candidats = [...autresDuPrincipal, ...secondaires.flatMap((libelle) => (libelle.trim() ? normalizeMuscleGroups(libelle) : []))];
  for (const groupe of candidats) {
    if (groupe === groupePrincipal || groupesSecondaires.includes(groupe)) continue;
    groupesSecondaires.push(groupe);
  }

  if (groupesSecondaires.length === 0) return [{ groupe: groupePrincipal, coefficient: 1 }];
  const partSecondaire = PART_MUSCLES_SECONDAIRES / groupesSecondaires.length;
  return [
    { groupe: groupePrincipal, coefficient: PART_MUSCLE_PRINCIPAL },
    ...groupesSecondaires.map((groupe) => ({ groupe, coefficient: partSecondaire })),
  ];
}
