/**
 * RECORDS DE FORCE D'UN ÉLÈVE — module PUR (lot R1).
 *
 * Aucune requête, aucun état, aucune horloge implicite : on donne les
 * entrées, on reçoit une réponse ou un refus nommé. La table qui portera ces
 * entrées (`student_strength_records`, lot R2) N'EXISTE PAS encore ; ce module
 * décrit la forme que la couche d'accès devra lui donner.
 *
 * ════════════════════════════════════════════════════════════════════════
 * L'HISTORIQUE EST EN AJOUT SEULEMENT
 * ════════════════════════════════════════════════════════════════════════
 * Une entrée n'est jamais modifiée ni effacée. Corriger, c'est AJOUTER une
 * entrée qui nomme celle qu'elle remplace (`remplaceId`). Supprimer une
 * saisie erronée, c'est ajouter une entrée d'ANNULATION (`annule: true`) qui
 * nomme sa cible. Toute la chaîne reste lisible ; seul le calcul du record
 * « en vigueur » l'interprète.
 *
 * ⚠️ UNE CORRECTION EST RÉTROACTIVE. Elle corrige une erreur de saisie : la
 * valeur remplacée n'a jamais été vraie. Le record en vigueur à une date
 * passée se lit donc APRÈS application de toutes les corrections connues.
 *
 * ⚠️ LE RECORD EN VIGUEUR EST LE PLUS RÉCENT, PAS LE PLUS LOURD. Règle posée
 * par le plan validé (« le plus récent fait foi, sans écrasement ») : un
 * coach qui saisit un 1RM plus bas après une blessure doit voir les
 * pourcentages calculés sur cette valeur. Les anciennes entrées restent dans
 * l'historique.
 *
 * ════════════════════════════════════════════════════════════════════════
 * RÉEL ET ESTIMÉ NE SE MÉLANGENT JAMAIS
 * ════════════════════════════════════════════════════════════════════════
 * Le statut voyage avec chaque valeur. Un 1RM estimé par Epley porte toujours
 * `statut: "estime"`, même s'il est calculé depuis un 5RM réel : une
 * estimation ne devient jamais un record réel par calcul.
 */
import type { UniteCharge } from "@/lib/indicateurs-progression";

/* ─── Vocabulaire ─── */

export const TYPES_RECORD = ["1rm", "5rm"] as const;
export type TypeRecord = (typeof TYPES_RECORD)[number];

export const STATUTS_RECORD = ["reel", "estime"] as const;
export type StatutRecord = (typeof STATUTS_RECORD)[number];

export const SOURCES_RECORD = ["coach", "eleve", "detection_seance"] as const;
export type SourceRecord = (typeof SOURCES_RECORD)[number];

/** Nombre de répétitions qui définit chaque type de record. */
export const REPETITIONS_DU_TYPE = {
  "1rm": 1,
  "5rm": 5,
} as const satisfies Record<TypeRecord, number>;

/**
 * Une entrée de l'historique, telle que la couche d'accès (lot R2) devra la
 * fournir. Les dates sont des chaînes ISO : `realiseLe` au format AAAA-MM-JJ
 * (date métier de la performance), `creeLe` horodatage complet (ordre de
 * saisie, utilisé seulement pour départager deux entrées du même jour).
 */
export interface EntreeRecord {
  readonly id: string;
  readonly exerciseLibraryId: string;
  readonly type: TypeRecord;
  /** Charge dans l'unité de saisie (`unite`) — par haltère si `par-haltere`. */
  readonly chargeKg: number;
  readonly unite: UniteCharge;
  readonly statut: StatutRecord;
  readonly source: SourceRecord;
  readonly realiseLe: string;
  readonly creeLe: string;
  /** L'entrée que celle-ci corrige ou annule ; `null` pour une saisie neuve. */
  readonly remplaceId: string | null;
  /** `true` : cette entrée ANNULE sa cible, elle ne porte aucune valeur. */
  readonly annule: boolean;
  /**
   * Durcissement R2 (01/01/2027) — rétablissement : l'entrée dont cette
   * entrée reprend les valeurs, parce que la correction qu'elle remplace a été
   * annulée. Facultatif : absent des entrées antérieures et des fixtures R1.
   * Une entrée de rétablissement se lit comme une correction (elle remplace
   * `remplaceId` et porte une valeur) : aucune règle de calcul ne change.
   */
  readonly retablitId?: string | null;
}

/** Bornes de validité d'une charge de record, en kg, dans l'unité de saisie. */
export const CHARGE_RECORD_MIN_EXCLUE_KG = 0;
/**
 * ⚠️ Borne haute posée par ce lot, pas par une donnée mesurée : elle refuse
 * les fautes de frappe (« 1800 » pour « 180 »). Elle devra être reprise
 * telle quelle par la contrainte SQL du lot R2. À confirmer.
 */
export const CHARGE_RECORD_MAX_KG = 1000;

export type MotifChargeRecordInvalide = "charge-invalide";

export function chargeDeRecordValide(chargeKg: number): boolean {
  return Number.isFinite(chargeKg) && chargeKg > CHARGE_RECORD_MIN_EXCLUE_KG && chargeKg <= CHARGE_RECORD_MAX_KG;
}

/* ─── Epley ─── */

export type EstimationLue =
  | { readonly ok: true; readonly chargeKg: number; readonly statut: "estime" }
  | { readonly ok: false; readonly motif: "charge-invalide" | "repetitions-invalides" };

/**
 * Formule d'Epley : 1RM = charge × (1 + répétitions / 30).
 *
 * ⚠️ AUCUN ARRONDI ICI. La valeur exacte (116,666… pour 100 kg × 5) est celle
 * qui sert aux calculs de pourcentage ; arrondir ici puis arrondir encore la
 * charge prescrite produirait un double arrondi. L'affichage passe par
 * `arrondirAuCentieme`.
 *
 * Seules des répétitions ENTIÈRES ≥ 1 sont acceptées : une demi-répétition
 * n'existe pas.
 */
export function estimerUnRmEpley(chargeKg: number, repetitions: number): EstimationLue {
  if (!chargeDeRecordValide(chargeKg)) return { ok: false, motif: "charge-invalide" };
  if (!Number.isInteger(repetitions) || repetitions < 1) return { ok: false, motif: "repetitions-invalides" };
  return { ok: true, chargeKg: chargeKg * (1 + repetitions / 30), statut: "estime" };
}

/** 1RM estimé depuis un 5RM : 5RM × (1 + 5/30). Décision R0 (Epley). */
export function estimerUnRmDepuisCinqRm(chargeCinqRmKg: number): EstimationLue {
  return estimerUnRmEpley(chargeCinqRmKg, REPETITIONS_DU_TYPE["5rm"]);
}

/** Arrondi d'AFFICHAGE au centième : 116,666… → 116,67. */
export function arrondirAuCentieme(valeur: number): number {
  return Math.round(valeur * 100) / 100;
}

/* ─── Historique et corrections ─── */

/**
 * Les entrées qui portent encore une valeur : ni remplacées par une autre,
 * ni elles-mêmes des annulations.
 *
 * Une référence `remplaceId` vers une entrée inconnue est ignorée (l'entrée
 * qui la porte reste valable) : ce module ne décide pas qu'une donnée
 * incomplète est fausse. Un cycle (A remplace B, B remplace A) laisse les
 * deux remplacées : aucune des deux ne peut faire foi.
 */
export function entreesEnVigueur(entrees: readonly EntreeRecord[]): EntreeRecord[] {
  const remplacees = new Set<string>();
  for (const entree of entrees) {
    if (entree.remplaceId !== null) remplacees.add(entree.remplaceId);
  }
  return entrees.filter((entree) => !entree.annule && !remplacees.has(entree.id));
}

/** Plus récente d'abord : date métier, puis ordre de saisie, puis identifiant. */
function plusRecenteDAbord(a: EntreeRecord, b: EntreeRecord): number {
  if (a.realiseLe !== b.realiseLe) return a.realiseLe < b.realiseLe ? 1 : -1;
  if (a.creeLe !== b.creeLe) return a.creeLe < b.creeLe ? 1 : -1;
  // Départage déterministe : deux appels sur les mêmes données rendent
  // toujours la même entrée, quel que soit l'ordre d'arrivée.
  return a.id < b.id ? 1 : a.id > b.id ? -1 : 0;
}

export interface FiltreRecord {
  readonly exerciseLibraryId: string;
  readonly type: TypeRecord;
  /** Absent : réel et estimé confondus. */
  readonly statut?: StatutRecord;
  /** AAAA-MM-JJ inclus. Absent : aucune limite. */
  readonly aLaDate?: string;
}

/**
 * Le record en vigueur pour un exercice, un type et éventuellement un statut,
 * ou `null`. Aucune valeur n'est jamais inventée.
 */
export function recordEnVigueur(entrees: readonly EntreeRecord[], filtre: FiltreRecord): EntreeRecord | null {
  const candidates = entreesEnVigueur(entrees)
    .filter((entree) => entree.exerciseLibraryId === filtre.exerciseLibraryId)
    .filter((entree) => entree.type === filtre.type)
    .filter((entree) => filtre.statut === undefined || entree.statut === filtre.statut)
    .filter((entree) => filtre.aLaDate === undefined || entree.realiseLe <= filtre.aLaDate)
    .filter((entree) => chargeDeRecordValide(entree.chargeKg))
    .sort(plusRecenteDAbord);
  return candidates[0] ?? null;
}

/**
 * L'historique complet d'un exercice et d'un type, plus récent d'abord,
 * annulations et entrées remplacées COMPRISES — c'est la traçabilité
 * demandée, pas une vue filtrée.
 */
export function historiqueDesRecords(
  entrees: readonly EntreeRecord[],
  exerciseLibraryId: string,
  type: TypeRecord,
): EntreeRecord[] {
  return entrees
    .filter((entree) => entree.exerciseLibraryId === exerciseLibraryId && entree.type === type)
    .sort(plusRecenteDAbord);
}

/* ─── Référence de calcul ─── */

export const REFERENCES_INTENSITE = ["1rm_reel", "1rm_estime", "5rm"] as const;
export type ReferenceIntensite = (typeof REFERENCES_INTENSITE)[number];

export interface ReferenceResolue {
  readonly reference: ReferenceIntensite;
  /** Charge de référence EXACTE (non arrondie), dans `unite`. */
  readonly chargeKg: number;
  readonly unite: UniteCharge;
  readonly statut: StatutRecord;
  /** L'entrée de l'historique d'où provient la valeur. */
  readonly origine: EntreeRecord;
}

export type ReferenceLue =
  | { readonly ok: true; readonly reference: ReferenceResolue }
  | { readonly ok: false; readonly motif: "record-manquant" };

/**
 * La charge de référence d'un exercice pour un mode de calcul donné.
 *
 *   · `1rm_reel`   → le 1RM en vigueur de statut RÉEL, et lui seul. Un 1RM
 *                    estimé, même plus récent, ne le remplace jamais.
 *   · `1rm_estime` → Epley appliqué au 5RM en vigueur (réel ou estimé) :
 *                    « 1RM estimé à partir du 5RM », texte du cahier des
 *                    charges. Le résultat est TOUJOURS `estime`.
 *   · `5rm`        → le 5RM en vigueur, avec son propre statut.
 *
 * ⚠️ UN 1RM SAISI AVEC LE STATUT « ESTIMÉ » N'EST UTILISÉ PAR AUCUNE DES TROIS
 * RÉFÉRENCES. Le cahier des charges définit le 1RM estimé comme dérivé du
 * 5RM ; utiliser aussi une saisie manuelle demanderait une règle de priorité
 * qui n'a pas été posée. À confirmer.
 */
export function resoudreReference(
  entrees: readonly EntreeRecord[],
  exerciseLibraryId: string,
  reference: ReferenceIntensite,
  aLaDate?: string,
): ReferenceLue {
  const date = aLaDate === undefined ? {} : { aLaDate };
  switch (reference) {
    case "1rm_reel": {
      const origine = recordEnVigueur(entrees, { exerciseLibraryId, type: "1rm", statut: "reel", ...date });
      if (!origine) return { ok: false, motif: "record-manquant" };
      return {
        ok: true,
        reference: { reference, chargeKg: origine.chargeKg, unite: origine.unite, statut: "reel", origine },
      };
    }
    case "1rm_estime": {
      const origine = recordEnVigueur(entrees, { exerciseLibraryId, type: "5rm", ...date });
      if (!origine) return { ok: false, motif: "record-manquant" };
      const estimation = estimerUnRmDepuisCinqRm(origine.chargeKg);
      // Non atteignable : `recordEnVigueur` n'a gardé que des charges valides.
      // La garde rend le type vrai sans affirmation non nulle.
      if (!estimation.ok) return { ok: false, motif: "record-manquant" };
      return {
        ok: true,
        reference: { reference, chargeKg: estimation.chargeKg, unite: origine.unite, statut: "estime", origine },
      };
    }
    case "5rm": {
      const origine = recordEnVigueur(entrees, { exerciseLibraryId, type: "5rm", ...date });
      if (!origine) return { ok: false, motif: "record-manquant" };
      return {
        ok: true,
        reference: { reference, chargeKg: origine.chargeKg, unite: origine.unite, statut: origine.statut, origine },
      };
    }
    default: {
      const jamais: never = reference;
      return jamais;
    }
  }
}
