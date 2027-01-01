/**
 * RECORDS DE FORCE — CORRESPONDANCE ENTRE LA TABLE ET LE MODULE PUR (lot R2).
 *
 * Module PUR : aucune requête. Il traduit une ligne de
 * `student_strength_records` (migration 20261231120000) en `EntreeRecord`
 * (lot R1), et une saisie en ligne à insérer — dans les deux sens, sans
 * jamais deviner.
 *
 * ⚠️ L'UNITÉ CHANGE D'ÉCRITURE, JAMAIS DE VALEUR. La base écrit
 * `par_haltere` (tiret bas) ; le module R1 réutilise le type existant
 * `UniteCharge` (`par-haltere`, tiret). Seul le mot est traduit : la charge
 * reste celle saisie, par haltère si elle a été saisie par haltère.
 *
 * ⚠️ UNE LIGNE ILLISIBLE EST REFUSÉE, PAS RÉPARÉE. Une valeur hors
 * vocabulaire, une charge hors bornes ou une date mal formée rend un refus
 * nommé : l'appelant l'écarte et le signale, il ne fait pas foi par défaut.
 *
 * ⚠️ `cree_par` ET `cree_le` NE SONT JAMAIS ENVOYÉS. La base les impose
 * (`auth.uid()`, `now()`) ; les envoyer laisserait croire qu'un client peut
 * les choisir.
 */
import { currentDate } from "@/lib/clock";
import type { UniteCharge } from "@/lib/indicateurs-progression";
import { jourParisien } from "@/lib/nutrition/droit-analyse";
import type { Database } from "@/types/supabase";

import {
  SOURCES_RECORD,
  STATUTS_RECORD,
  TYPES_RECORD,
  chargeDeRecordValide,
  type EntreeRecord,
  type SourceRecord,
  type StatutRecord,
  type TypeRecord,
} from "@/lib/force/records";

export type LigneRecord = Database["public"]["Tables"]["student_strength_records"]["Row"];
export type InsertionRecord = Database["public"]["Tables"]["student_strength_records"]["Insert"];

/* ─── Unités ─── */

export const UNITES_STOCKEES = ["totale", "par_haltere"] as const;
export type UniteStockee = (typeof UNITES_STOCKEES)[number];

const UNITE_DEPUIS_STOCKAGE = {
  totale: "totale",
  par_haltere: "par-haltere",
} as const satisfies Record<UniteStockee, UniteCharge>;

const UNITE_VERS_STOCKAGE = {
  totale: "totale",
  "par-haltere": "par_haltere",
} as const satisfies Record<UniteCharge, UniteStockee>;

export function uniteDepuisStockage(unite: UniteStockee): UniteCharge {
  return UNITE_DEPUIS_STOCKAGE[unite];
}

export function uniteVersStockage(unite: UniteCharge): UniteStockee {
  return UNITE_VERS_STOCKAGE[unite];
}

/* ─── Lecture d'une ligne ─── */

export type MotifLigneIllisible =
  | "type-inconnu"
  | "statut-inconnu"
  | "source-inconnue"
  | "unite-inconnue"
  | "charge-invalide"
  | "date-invalide"
  | "annulation-sans-cible";

export type EntreeLue =
  | { readonly ok: true; readonly entree: EntreeRecord }
  | { readonly ok: false; readonly motif: MotifLigneIllisible; readonly id: string };

const DATE_ISO = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Durcissement R2 (01/01/2027) : une date AAAA-MM-JJ qui existe au
 * calendrier. ⚠️ Mesuré : la forme seule laissait passer « 2026-02-30 »,
 * refusée ensuite par la base avec un message générique.
 */
export function dateCalendaireValide(texte: string): boolean {
  if (!DATE_ISO.test(texte)) return false;
  const [annee, mois, jour] = texte.split("-").map(Number);
  const date = new Date(Date.UTC(annee, mois - 1, jour));
  return date.getUTCFullYear() === annee && date.getUTCMonth() === mois - 1 && date.getUTCDate() === jour;
}

/**
 * La date du jour PARISIENNE (fuseau métier du projet), celle que la base
 * applique (`(now() at time zone 'Europe/Paris')::date`). Une date de
 * réalisation postérieure est refusée.
 */
export function dateDuJourRecords(instant: Date = currentDate()): string {
  return jourParisien(instant);
}

function dansLaListe<T extends string>(liste: readonly T[], valeur: unknown): valeur is T {
  return typeof valeur === "string" && (liste as readonly string[]).includes(valeur);
}

/**
 * Une ligne de la table → une entrée de l'historique R1, ou un refus nommé.
 *
 * `charge_kg` arrive en `number` par PostgREST pour un `numeric(7,2)` ; une
 * chaîne numérique est aussi acceptée, rien d'autre.
 */
export function entreeDepuisLigne(ligne: LigneRecord): EntreeLue {
  const refus = (motif: MotifLigneIllisible): EntreeLue => ({ ok: false, motif, id: ligne.id });

  if (!dansLaListe<TypeRecord>(TYPES_RECORD, ligne.type_record)) return refus("type-inconnu");
  if (!dansLaListe<StatutRecord>(STATUTS_RECORD, ligne.statut)) return refus("statut-inconnu");
  if (!dansLaListe<SourceRecord>(SOURCES_RECORD, ligne.source)) return refus("source-inconnue");
  if (!dansLaListe<UniteStockee>(UNITES_STOCKEES, ligne.unite_charge)) return refus("unite-inconnue");

  const brute: unknown = ligne.charge_kg;
  const charge = typeof brute === "number" ? brute : typeof brute === "string" && brute.trim() !== "" ? Number(brute) : Number.NaN;
  if (!chargeDeRecordValide(charge)) return refus("charge-invalide");
  if (typeof ligne.realise_le !== "string" || !dateCalendaireValide(ligne.realise_le)) return refus("date-invalide");
  if (ligne.annule && !ligne.remplace_id) return refus("annulation-sans-cible");

  return {
    ok: true,
    entree: {
      id: ligne.id,
      exerciseLibraryId: ligne.exercise_library_id,
      type: ligne.type_record,
      chargeKg: charge,
      unite: uniteDepuisStockage(ligne.unite_charge),
      statut: ligne.statut,
      source: ligne.source,
      realiseLe: ligne.realise_le,
      creeLe: ligne.cree_le,
      remplaceId: ligne.remplace_id,
      annule: ligne.annule,
      // Absent tant que la migration complémentaire n'est pas appliquée.
      retablitId: ligne.retablit_id ?? null,
    },
  };
}

/** Lit un lot de lignes : les entrées valides d'un côté, les refus nommés de l'autre (jamais mélangés). */
export function entreesDepuisLignes(lignes: readonly LigneRecord[]): {
  readonly entrees: EntreeRecord[];
  readonly refus: Extract<EntreeLue, { ok: false }>[];
} {
  const entrees: EntreeRecord[] = [];
  const refus: Extract<EntreeLue, { ok: false }>[] = [];
  for (const ligne of lignes) {
    const lue = entreeDepuisLigne(ligne);
    if (lue.ok) entrees.push(lue.entree);
    else refus.push(lue);
  }
  return { entrees, refus };
}

/* ─── Préparation d'une insertion ─── */

/** Les seules sources qu'un client peut insérer (politique RLS du lot R2). */
export const SOURCES_SAISISSABLES = ["coach", "eleve"] as const satisfies readonly SourceRecord[];
export type SourceSaisissable = (typeof SOURCES_SAISISSABLES)[number];

export interface SaisieRecord {
  readonly studentId: string;
  readonly exerciseLibraryId: string;
  readonly type: TypeRecord;
  readonly chargeKg: number;
  readonly unite: UniteCharge;
  readonly statut: StatutRecord;
  readonly source: SourceSaisissable;
  readonly realiseLe: string;
  readonly motif?: string;
  /** Correction : l'entrée remplacée. */
  readonly remplaceId?: string;
}

export type MotifSaisieRefusee =
  | "charge-invalide"
  | "date-invalide"
  | "date-future"
  | "motif-trop-long"
  | "source-non-saisissable";

/** Longueur maximale du motif, identique à la contrainte SQL. */
export const MOTIF_MAX_CARACTERES = 500;

export type InsertionPreparee =
  | { readonly ok: true; readonly ligne: InsertionRecord }
  | { readonly ok: false; readonly motif: MotifSaisieRefusee };

/**
 * Une saisie (coach ou élève) → la ligne à insérer, contrôlée AVANT l'envoi
 * avec les mêmes bornes que la base : l'erreur est dite à l'écran, pas
 * découverte au retour du serveur. La base reste l'autorité (RLS, contraintes,
 * déclencheurs).
 */
export function preparerInsertion(saisie: SaisieRecord, aujourdhui: string = dateDuJourRecords()): InsertionPreparee {
  if (!dansLaListe<SourceSaisissable>(SOURCES_SAISISSABLES, saisie.source)) {
    return { ok: false, motif: "source-non-saisissable" };
  }
  if (!chargeDeRecordValide(saisie.chargeKg)) return { ok: false, motif: "charge-invalide" };
  if (!dateCalendaireValide(saisie.realiseLe)) return { ok: false, motif: "date-invalide" };
  // Comparaison de chaînes AAAA-MM-JJ : l'ordre lexical est l'ordre du calendrier.
  if (saisie.realiseLe > aujourdhui) return { ok: false, motif: "date-future" };
  const motif = saisie.motif ?? "";
  if ([...motif].length > MOTIF_MAX_CARACTERES) return { ok: false, motif: "motif-trop-long" };

  return {
    ok: true,
    ligne: {
      student_id: saisie.studentId,
      exercise_library_id: saisie.exerciseLibraryId,
      type_record: saisie.type,
      charge_kg: saisie.chargeKg,
      unite_charge: uniteVersStockage(saisie.unite),
      statut: saisie.statut,
      source: saisie.source,
      realise_le: saisie.realiseLe,
      motif,
      ...(saisie.remplaceId ? { remplace_id: saisie.remplaceId } : {}),
    },
  };
}

/**
 * L'annulation d'une entrée : la base recopie elle-même les valeurs de la
 * cible ; celles envoyées ici ne servent qu'à satisfaire la forme de la ligne.
 *
 * Durcissement R2 : si la cible est une CORRECTION (elle remplace une autre
 * entrée), la base transforme cette annulation en RÉTABLISSEMENT de la valeur
 * précédente (`annule = false`, `retablit_id`), sans rien modifier d'existant.
 */
export function preparerAnnulation(cible: EntreeRecord, studentId: string, source: SourceSaisissable, motif: string): InsertionPreparee {
  if ([...motif].length > MOTIF_MAX_CARACTERES) return { ok: false, motif: "motif-trop-long" };
  return {
    ok: true,
    ligne: {
      student_id: studentId,
      exercise_library_id: cible.exerciseLibraryId,
      type_record: cible.type,
      charge_kg: cible.chargeKg,
      unite_charge: uniteVersStockage(cible.unite),
      statut: cible.statut,
      source,
      realise_le: cible.realiseLe,
      remplace_id: cible.id,
      annule: true,
      motif,
    },
  };
}
