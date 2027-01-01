/**
 * TOTAL SBD (SQUAT + BENCH PRESS + DEADLIFT) — module PUR (lot R3).
 *
 * Aucune requête : on donne l'historique des records d'un élève (R1) et les
 * exercices de la bibliothèque avec leur désignation SBD (R3), on reçoit deux
 * totaux DISTINCTS — réel et estimé — et leurs trois composantes.
 *
 * ════════════════════════════════════════════════════════════════════════
 * RÈGLES (décisions du propriétaire du 31/12/2026)
 * ════════════════════════════════════════════════════════════════════════
 *   · UN MOUVEMENT = L'EXERCICE DÉSIGNÉ, ET LUI SEUL. Aucune variante n'est
 *     rapprochée par son nom : « Front squat » non désigné ne compte pas.
 *   · LA COMPOSANTE EST LA CHARGE LA PLUS LOURDE parmi les entrées VALIDES
 *     (ni remplacées ni annulées — `entreesEnVigueur`, R1). ⚠️ C'est une
 *     règle propre au total SBD : la référence des prescriptions reste le
 *     record le plus RÉCENT (`recordEnVigueur`, R1). À égalité de charge,
 *     la plus récente l'emporte (résultat déterministe).
 *   · TOTAL RÉEL : seulement des 1RM de statut `reel`.
 *   · TOTAL ESTIMÉ — CHOIX A, confirmé le 31/12/2026 : EXCLUSIVEMENT Epley
 *     appliqué au 5RM EN VIGUEUR, c'est-à-dire la référence `1rm_estime` de
 *     R1 (`resoudreReference`), sans aucune règle propre à ce module. Un 1RM
 *     saisi avec le statut `estime` reste visible au profil et dans
 *     l'historique, mais n'entre JAMAIS dans ce total (ni dans les
 *     prescriptions). Jamais un 1RM réel non plus : les deux totaux ne se
 *     mélangent pas.
 *     ⚠️ « En vigueur » au sens de R1 : le 5RM valide le PLUS RÉCENT, alors
 *     que la composante réelle retient la charge la PLUS LOURDE. Les deux
 *     règles viennent de deux décisions distinctes du propriétaire.
 *   · UNITÉ : seules les charges `totale` entrent dans un total. Un record
 *     par haltère n'y est JAMAIS intégré, ni doublé pour l'y faire entrer.
 *   · UN MOUVEMENT MANQUANT REND LE TOTAL INCOMPLET : `totalKg` vaut `null`.
 *     Aucune valeur n'est remplacée par zéro ; la somme partielle est rendue
 *     à part, nommée comme telle, avec la liste des mouvements manquants.
 */
import {
  chargeDeRecordValide,
  entreesEnVigueur,
  resoudreReference,
  type EntreeRecord,
  type StatutRecord,
  type TypeRecord,
} from "@/lib/force/records";

/* ─── Vocabulaire ─── */

export const MOUVEMENTS_SBD = ["squat", "bench", "deadlift"] as const;
export type MouvementSbd = (typeof MOUVEMENTS_SBD)[number];

export const LIBELLES_MOUVEMENT_SBD = {
  squat: "Squat",
  bench: "Bench Press",
  deadlift: "Deadlift",
} as const satisfies Record<MouvementSbd, string>;

export function estMouvementSbd(valeur: unknown): valeur is MouvementSbd {
  return typeof valeur === "string" && (MOUVEMENTS_SBD as readonly string[]).includes(valeur);
}

/* ─── Désignations ─── */

/** Ce que le total lit d'un exercice de la bibliothèque. */
export interface ExerciceSbd {
  readonly id: string;
  readonly nom: string;
  readonly mouvementSbd: MouvementSbd | null;
  /** `true` si l'exercice est global (`coach_id` NULL). */
  readonly global: boolean;
  /**
   * `false` si l'exercice est ARCHIVÉ. Absent : actif. La désignation d'un
   * exercice archivé n'est ni retirée ni remplacée automatiquement ; le total
   * le dit (`exercice-archive`) et l'historique reste consultable.
   */
  readonly actif?: boolean;
}

export type Designations = Readonly<Record<MouvementSbd, ExerciceSbd | null>>;

export type DesignationsLues =
  | { readonly ok: true; readonly designations: Designations }
  | {
      readonly ok: false;
      readonly motif: "designation-ambigue" | "designation-non-globale";
      readonly mouvement: MouvementSbd;
    };

/**
 * Les exercices désignés, un par mouvement au plus.
 *
 * La base l'impose déjà (index unique, contrainte « global »). Ce module ne
 * fait pas confiance à une donnée qu'il n'a pas vérifiée : deux exercices pour
 * le même mouvement, ou un exercice privé désigné, rendent un REFUS nommé —
 * jamais un choix arbitraire de l'un des deux.
 */
export function lireDesignations(exercices: readonly ExerciceSbd[]): DesignationsLues {
  const trouves: Record<MouvementSbd, ExerciceSbd | null> = { squat: null, bench: null, deadlift: null };
  for (const exercice of exercices) {
    const mouvement = exercice.mouvementSbd;
    if (mouvement === null) continue;
    if (!exercice.global) return { ok: false, motif: "designation-non-globale", mouvement };
    if (trouves[mouvement] !== null) return { ok: false, motif: "designation-ambigue", mouvement };
    trouves[mouvement] = exercice;
  }
  return { ok: true, designations: trouves };
}

/* ─── Meilleure entrée valide ─── */

export type MotifComposanteManquante = "mouvement-non-designe" | "exercice-archive" | "record-manquant" | "unite-par-haltere";

export type MeilleureLue =
  | { readonly ok: true; readonly entree: EntreeRecord }
  | { readonly ok: false; readonly motif: "record-manquant" | "unite-par-haltere" };

/** Plus lourde d'abord ; à égalité, la plus récente (date métier, saisie, identifiant). */
function plusLourdeDAbord(a: EntreeRecord, b: EntreeRecord): number {
  if (a.chargeKg !== b.chargeKg) return b.chargeKg - a.chargeKg;
  if (a.realiseLe !== b.realiseLe) return a.realiseLe < b.realiseLe ? 1 : -1;
  if (a.creeLe !== b.creeLe) return a.creeLe < b.creeLe ? 1 : -1;
  return a.id < b.id ? 1 : a.id > b.id ? -1 : 0;
}

/**
 * L'entrée valide la plus lourde, en charge TOTALE, pour un exercice et un
 * type (et un statut s'il est donné). Si seules des entrées par haltère
 * existent, le refus le dit (`unite-par-haltere`) au lieu de « manquant ».
 */
export function meilleureEntreeValide(
  entrees: readonly EntreeRecord[],
  filtre: { readonly exerciseLibraryId: string; readonly type: TypeRecord; readonly statut?: StatutRecord },
): MeilleureLue {
  const candidates = entreesEnVigueur(entrees)
    .filter((e) => e.exerciseLibraryId === filtre.exerciseLibraryId)
    .filter((e) => e.type === filtre.type)
    .filter((e) => filtre.statut === undefined || e.statut === filtre.statut)
    .filter((e) => chargeDeRecordValide(e.chargeKg));
  const enTotale = candidates.filter((e) => e.unite === "totale").sort(plusLourdeDAbord);
  if (enTotale.length > 0) return { ok: true, entree: enTotale[0] };
  if (candidates.length > 0) return { ok: false, motif: "unite-par-haltere" };
  return { ok: false, motif: "record-manquant" };
}

/* ─── Composantes et totaux ─── */

export const NATURES_TOTAL = ["reel", "estime"] as const;
export type NatureTotal = (typeof NATURES_TOTAL)[number];

export type ProvenanceComposante = "1rm-reel" | "epley-depuis-5rm";

export type Composante =
  | {
      readonly mouvement: MouvementSbd;
      readonly etat: "present";
      /** Charge EXACTE en kg (totale) ; l'arrondi d'affichage appartient à l'écran. */
      readonly chargeKg: number;
      readonly provenance: ProvenanceComposante;
      /** L'entrée d'où vient la valeur (le 5RM pour Epley). */
      readonly origine: EntreeRecord;
      readonly exercice: ExerciceSbd;
    }
  | {
      readonly mouvement: MouvementSbd;
      readonly etat: "manquant";
      readonly motif: MotifComposanteManquante;
      readonly exercice: ExerciceSbd | null;
    };

export interface TotalSbd {
  readonly nature: NatureTotal;
  readonly composantes: Readonly<Record<MouvementSbd, Composante>>;
  /** Vrai seulement si les trois mouvements sont présents. */
  readonly complet: boolean;
  /** La somme des trois, ou `null` si un mouvement manque — JAMAIS complétée par zéro. */
  readonly totalKg: number | null;
  /** Somme des seules composantes présentes, à n'afficher que nommée « partielle ». */
  readonly sommePartielleKg: number;
  readonly mouvementsManquants: readonly MouvementSbd[];
}

function composante(entrees: readonly EntreeRecord[], mouvement: MouvementSbd, exercice: ExerciceSbd | null, nature: NatureTotal): Composante {
  if (exercice === null) return { mouvement, etat: "manquant", motif: "mouvement-non-designe", exercice: null };
  if (exercice.actif === false) return { mouvement, etat: "manquant", motif: "exercice-archive", exercice };
  const exerciseLibraryId = exercice.id;
  switch (nature) {
    case "reel": {
      const lue = meilleureEntreeValide(entrees, { exerciseLibraryId, type: "1rm", statut: "reel" });
      if (!lue.ok) return { mouvement, etat: "manquant", motif: lue.motif, exercice };
      return { mouvement, etat: "present", chargeKg: lue.entree.chargeKg, provenance: "1rm-reel", origine: lue.entree, exercice };
    }
    case "estime": {
      // CHOIX A : la référence `1rm_estime` de R1, telle quelle (Epley depuis
      // le 5RM en vigueur). Aucun 1RM saisi « estimé » n'est consulté.
      const lue = resoudreReference(entrees, exerciseLibraryId, "1rm_estime");
      if (!lue.ok) return { mouvement, etat: "manquant", motif: "record-manquant", exercice };
      // Un 5RM par haltère ne devient jamais une charge totale par calcul.
      if (lue.reference.unite !== "totale") return { mouvement, etat: "manquant", motif: "unite-par-haltere", exercice };
      return { mouvement, etat: "present", chargeKg: lue.reference.chargeKg, provenance: "epley-depuis-5rm", origine: lue.reference.origine, exercice };
    }
    default: {
      const jamais: never = nature;
      return jamais;
    }
  }
}

/** Le total SBD d'une nature donnée. Les deux natures se calculent séparément, jamais l'une avec l'autre. */
export function totalSbd(entrees: readonly EntreeRecord[], designations: Designations, nature: NatureTotal): TotalSbd {
  const composantes = {
    squat: composante(entrees, "squat", designations.squat, nature),
    bench: composante(entrees, "bench", designations.bench, nature),
    deadlift: composante(entrees, "deadlift", designations.deadlift, nature),
  } satisfies Record<MouvementSbd, Composante>;
  const presentes = MOUVEMENTS_SBD.map((m) => composantes[m]).filter(
    (c): c is Extract<Composante, { etat: "present" }> => c.etat === "present",
  );
  const mouvementsManquants = MOUVEMENTS_SBD.filter((m) => composantes[m].etat === "manquant");
  const sommePartielleKg = presentes.reduce((somme, c) => somme + c.chargeKg, 0);
  const complet = mouvementsManquants.length === 0;
  return { nature, composantes, complet, totalKg: complet ? sommePartielleKg : null, sommePartielleKg, mouvementsManquants };
}

/** Les deux totaux, côte à côte mais indépendants. */
export function totauxSbd(entrees: readonly EntreeRecord[], designations: Designations): Readonly<Record<NatureTotal, TotalSbd>> {
  return { reel: totalSbd(entrees, designations, "reel"), estime: totalSbd(entrees, designations, "estime") };
}
