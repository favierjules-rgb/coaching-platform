/**
 * VUE DES RECORDS D'UN ÉLÈVE POUR LE PROFIL — module PUR (lot R3).
 *
 * Range l'historique (R1) en trois catégories affichables — 1RM réels,
 * 1RM estimés, 5RM — sans rien calculer qui n'existe déjà : la valeur de
 * référence d'une ligne est `recordEnVigueur` (R1, la plus récente), la
 * meilleure charge est `meilleureEntreeValide` (R3, la plus lourde, celle du
 * total SBD), l'historique est `historiqueDesRecords` (R1, complet).
 *
 * ⚠️ DEUX VALEURS PEUVENT COEXISTER SUR UNE LIGNE, ET L'ÉCRAN LES NOMME. La
 * référence (la plus récente, celle des prescriptions en pourcentage) et la
 * meilleure (la plus lourde, celle du total SBD) diffèrent après un record
 * plus léger saisi plus tard. Les montrer toutes deux évite qu'un coach lise
 * un chiffre dans le profil et un autre dans le total.
 *
 * ⚠️ L'ESTIMATION EPLEY D'UN 5RM EST AFFICHÉE COMME TELLE, JAMAIS RANGÉE
 * PARMI LES 1RM ESTIMÉS SAISIS : c'est un calcul, pas une saisie.
 */
import type { UniteCharge } from "@/lib/indicateurs-progression";

import {
  arrondirAuCentieme,
  estimerUnRmDepuisCinqRm,
  historiqueDesRecords,
  recordEnVigueur,
  type EntreeRecord,
  type StatutRecord,
  type TypeRecord,
} from "@/lib/force/records";
import { meilleureEntreeValide } from "@/lib/force/sbd";

export const CATEGORIES_RECORDS = ["unRmReels", "unRmEstimes", "cinqRm"] as const;
export type CategorieRecords = (typeof CATEGORIES_RECORDS)[number];

export const LIBELLES_CATEGORIE = {
  unRmReels: "1RM réels",
  unRmEstimes: "1RM estimés",
  cinqRm: "5RM",
} as const satisfies Record<CategorieRecords, string>;

const FILTRE_DE_CATEGORIE = {
  unRmReels: { type: "1rm", statut: "reel" },
  unRmEstimes: { type: "1rm", statut: "estime" },
  cinqRm: { type: "5rm", statut: undefined },
} as const satisfies Record<CategorieRecords, { readonly type: TypeRecord; readonly statut: StatutRecord | undefined }>;

/**
 * Nom affiché quand l'exercice n'est pas lisible. Mesuré : la politique
 * `exercise_library_select_active` ne laisse un élève lire que les exercices
 * ACTIFS ; un exercice archivé lui devient anonyme, mais ses records restent
 * affichés (l'archivage ne supprime rien).
 */
export const NOM_EXERCICE_INDISPONIBLE = "Exercice archivé ou indisponible";

export interface LigneRecordVue {
  readonly exerciseLibraryId: string;
  readonly nomExercice: string;
  /** L'exercice est connu comme ARCHIVÉ (lecture staff). Ses records restent consultables. */
  readonly exerciceArchive: boolean;
  /** La référence : l'entrée en vigueur (la plus récente) de la catégorie. */
  readonly reference: EntreeRecord;
  /** La plus lourde des entrées valides en charge totale, si elle diffère de la référence. */
  readonly meilleureSiDifferente: EntreeRecord | null;
  /** 5RM seulement : 1RM estimé par Epley depuis la référence, arrondi au centième ; `null` ailleurs. */
  readonly epleyDepuisCinqRm: number | null;
  /** Toutes les entrées de l'exercice et du type, corrections et annulations comprises, plus récente d'abord. */
  readonly historique: readonly EntreeRecord[];
}

export type VueRecords = Readonly<Record<CategorieRecords, readonly LigneRecordVue[]>>;

/** Libellé d'unité, jamais une conversion : « kg » ou « kg / haltère ». */
export function libelleUnite(unite: UniteCharge): string {
  switch (unite) {
    case "totale":
      return "kg";
    case "par-haltere":
      return "kg / haltère";
    default: {
      const jamais: never = unite;
      return jamais;
    }
  }
}

/** « 142,5 kg » ou « 24,25 kg / haltère » — la charge telle que saisie. */
export function chargeAffichee(chargeKg: number, unite: UniteCharge): string {
  const nombre = arrondirAuCentieme(chargeKg).toLocaleString("fr-FR", { maximumFractionDigits: 2 });
  return `${nombre} ${libelleUnite(unite)}`;
}

export function vueRecordsEleve(
  entrees: readonly EntreeRecord[],
  nomsParExercice: ReadonlyMap<string, string>,
  exercicesArchives: ReadonlySet<string> = new Set(),
): VueRecords {
  const exercices = [...new Set(entrees.map((e) => e.exerciseLibraryId))];
  const ligne = (categorie: CategorieRecords, exerciseLibraryId: string): LigneRecordVue | null => {
    const filtre = FILTRE_DE_CATEGORIE[categorie];
    const reference = recordEnVigueur(entrees, {
      exerciseLibraryId,
      type: filtre.type,
      ...(filtre.statut === undefined ? {} : { statut: filtre.statut }),
    });
    if (!reference) return null;
    const meilleure = meilleureEntreeValide(entrees, {
      exerciseLibraryId,
      type: filtre.type,
      ...(filtre.statut === undefined ? {} : { statut: filtre.statut }),
    });
    const epley = filtre.type === "5rm" ? estimerUnRmDepuisCinqRm(reference.chargeKg) : null;
    return {
      exerciseLibraryId,
      nomExercice: nomsParExercice.get(exerciseLibraryId) ?? NOM_EXERCICE_INDISPONIBLE,
      exerciceArchive: exercicesArchives.has(exerciseLibraryId),
      reference,
      meilleureSiDifferente: meilleure.ok && meilleure.entree.id !== reference.id ? meilleure.entree : null,
      epleyDepuisCinqRm: epley && epley.ok ? arrondirAuCentieme(epley.chargeKg) : null,
      historique: historiqueDesRecords(entrees, exerciseLibraryId, filtre.type),
    };
  };
  const categorie = (c: CategorieRecords) =>
    exercices
      .map((id) => ligne(c, id))
      .filter((l): l is LigneRecordVue => l !== null)
      .sort((a, b) => a.nomExercice.localeCompare(b.nomExercice, "fr"));
  return {
    unRmReels: categorie("unRmReels"),
    unRmEstimes: categorie("unRmEstimes"),
    cinqRm: categorie("cinqRm"),
  };
}
