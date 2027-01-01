/**
 * PRESCRIPTION D'INTENSITÉ — module PUR (lot R1).
 *
 * ════════════════════════════════════════════════════════════════════════
 * UNE PRESCRIPTION, PAS UN SECOND MOTEUR DE CHARGE
 * ════════════════════════════════════════════════════════════════════════
 * Ce module calcule la charge que le COACH prescrit quand il écrit « 80 % du
 * 1RM ». Il ne lit aucune séance passée, ne recommande rien, ne fait monter
 * ni baisser aucune charge : la surcharge progressive reste entièrement celle
 * de `lib/progression-automatique.ts`, dont ce fichier n'appelle aucune
 * fonction (seuls `versChargeEffective` et le type `UniteCharge` sont
 * empruntés à `lib/indicateurs-progression.ts`, sans modification). Il
 * n'écrit nulle part — ni `recommended_load`, ni état, ni payload : il rend
 * une valeur, l'appelant décide de l'afficher.
 *
 * Trois informations restent distinctes et ne sont jamais fusionnées ici :
 *   1. la charge prescrite (ce module) ;
 *   2. la charge recommandée par le moteur de progression (inchangé) ;
 *   3. la charge réellement effectuée (saisie de l'élève).
 *
 * ════════════════════════════════════════════════════════════════════════
 * L'ARRONDI AU QUART DE KILO NE VAUT QU'ICI
 * ════════════════════════════════════════════════════════════════════════
 * Décision R0 : multiple de 0,25 kg le plus proche, égalité à mi-chemin vers
 * le haut. ⚠️ Le moteur de surcharge, lui, interdit tout arrondi au pas de
 * matériel (`normaliserChargeKg`, arrondi à 0,1) : les deux règles coexistent
 * et ne se croisent pas. Rien dans ce fichier n'est appelé par ce moteur.
 *
 * ════════════════════════════════════════════════════════════════════════
 * HALTÈRES : ON NE CONVERTIT JAMAIS
 * ════════════════════════════════════════════════════════════════════════
 * Un record saisi « par haltère » produit une charge prescrite par haltère,
 * arrondie par haltère, affichée par haltère. La charge effective (doublée,
 * convention de `getEffectiveLoadKg`) est rendue À CÔTÉ, pour les calculs
 * internes, jamais à la place. Si l'exercice attend une autre unité que celle
 * du record, le calcul est REFUSÉ (`unite-incompatible`) : convertir ici
 * reviendrait à décider à la place du coach si « 30 kg » voulait dire la
 * paire ou chaque haltère.
 */
import { versChargeEffective, type UniteCharge } from "@/lib/indicateurs-progression";
import { estRpeSurLaGrille } from "@/lib/rpe";

import {
  REFERENCES_INTENSITE,
  chargeDeRecordValide,
  resoudreReference,
  type EntreeRecord,
  type ReferenceIntensite,
  type ReferenceResolue,
} from "@/lib/force/records";

/* ─── Vocabulaire ─── */

export const MODES_INTENSITE = ["pourcentage", "rpe", "rir"] as const;
export type ModeIntensite = (typeof MODES_INTENSITE)[number];

/**
 * La prescription d'un exercice. `valeurs` suit la convention déjà en place
 * pour le RPE cible (`prescribedRpeForSet`) : UNE valeur s'applique à toutes
 * les séries, PLUSIEURS valeurs se lisent série par série.
 */
export type PrescriptionIntensite =
  | { readonly mode: "pourcentage"; readonly valeurs: readonly number[]; readonly reference: ReferenceIntensite }
  | { readonly mode: "rpe"; readonly valeurs: readonly number[] }
  | { readonly mode: "rir"; readonly valeurs: readonly number[] };

/* ─── Bornes ─── */

/**
 * ⚠️ Bornes du pourcentage posées par ce lot : strictement au-dessus de 0,
 * au plus 100. Une charge au-delà du record de référence n'est pas une
 * prescription d'entraînement mais une tentative, et aucune règle n'a été
 * posée pour elle. À confirmer.
 */
export const POURCENTAGE_MIN_EXCLU = 0;
export const POURCENTAGE_MAX = 100;

/** RPE prescrit : mêmes bornes que le RPE cible du constructeur (1 à 10). */
export const RPE_PRESCRIT_MIN = 1;
export const RPE_PRESCRIT_MAX = 10;

/**
 * RIR prescrit : 0 à 10, par pas de 0,5 — la même grille que le RPE, dont
 * il est le complément (RPE 8 ≈ RIR 2). Bornes confirmées par le
 * propriétaire du projet le 31/12/2026.
 */
export const RIR_PRESCRIT_MIN = 0;
export const RIR_PRESCRIT_MAX = 10;

/** Pas d'arrondi des charges calculées (décision R0). */
export const PAS_ARRONDI_KG = 0.25;

/* ─── Validation de la prescription ─── */

export type MotifPrescriptionInvalide =
  | "aucune-valeur"
  | "pourcentage-hors-bornes"
  | "rpe-hors-grille"
  | "rir-hors-grille"
  | "reference-inconnue";

function valeurValide(mode: ModeIntensite, valeur: number): boolean {
  switch (mode) {
    case "pourcentage":
      return Number.isFinite(valeur) && valeur > POURCENTAGE_MIN_EXCLU && valeur <= POURCENTAGE_MAX;
    case "rpe":
      return estRpeSurLaGrille(valeur) && valeur >= RPE_PRESCRIT_MIN && valeur <= RPE_PRESCRIT_MAX;
    case "rir":
      return estRpeSurLaGrille(valeur) && valeur >= RIR_PRESCRIT_MIN && valeur <= RIR_PRESCRIT_MAX;
    default: {
      const jamais: never = mode;
      return jamais;
    }
  }
}

const MOTIF_HORS_BORNES = {
  pourcentage: "pourcentage-hors-bornes",
  rpe: "rpe-hors-grille",
  rir: "rir-hors-grille",
} as const satisfies Record<ModeIntensite, MotifPrescriptionInvalide>;

export type ValidationLue = { readonly ok: true } | { readonly ok: false; readonly motif: MotifPrescriptionInvalide };

/** La prescription est-elle exploitable telle quelle ? Aucune valeur n'est corrigée ni écrêtée. */
export function validerPrescription(prescription: PrescriptionIntensite): ValidationLue {
  if (prescription.valeurs.length === 0) return { ok: false, motif: "aucune-valeur" };
  if (
    prescription.mode === "pourcentage" &&
    !(REFERENCES_INTENSITE as readonly string[]).includes(prescription.reference)
  ) {
    return { ok: false, motif: "reference-inconnue" };
  }
  for (const valeur of prescription.valeurs) {
    if (!valeurValide(prescription.mode, valeur)) return { ok: false, motif: MOTIF_HORS_BORNES[prescription.mode] };
  }
  return { ok: true };
}

/* ─── Lecture série par série ─── */

export type MotifSerie = "numero-de-serie-invalide" | "serie-hors-prescription";

export type IntensiteLue =
  | {
      readonly ok: true;
      readonly mode: ModeIntensite;
      readonly valeur: number;
      /** Présente seulement en mode pourcentage. */
      readonly reference: ReferenceIntensite | null;
    }
  | { readonly ok: false; readonly motif: MotifPrescriptionInvalide | MotifSerie };

/**
 * L'intensité PRESCRITE pour une série — ce que l'écran affichera à côté de
 * l'intensité réalisée, jamais à sa place.
 *
 * Plusieurs valeurs et une série au-delà de la liste : refus, et non « la
 * dernière valeur connue ». Prolonger une séquence serait une prescription
 * que le coach n'a pas écrite.
 */
export function intensitePrescrite(prescription: PrescriptionIntensite, numeroSerie: number): IntensiteLue {
  const validation = validerPrescription(prescription);
  if (!validation.ok) return validation;
  if (!Number.isInteger(numeroSerie) || numeroSerie < 1) return { ok: false, motif: "numero-de-serie-invalide" };
  const valeur =
    prescription.valeurs.length === 1 ? prescription.valeurs[0] : prescription.valeurs[numeroSerie - 1];
  if (valeur === undefined) return { ok: false, motif: "serie-hors-prescription" };
  return {
    ok: true,
    mode: prescription.mode,
    valeur,
    reference: prescription.mode === "pourcentage" ? prescription.reference : null,
  };
}

/* ─── Arrondi ─── */

/**
 * Multiple de 0,25 kg le plus proche, égalité à mi-chemin vers le haut.
 *
 * ⚠️ L'EPSILON N'EST PAS DÉCORATIF — mesuré : 64,6 kg × 62,5 % vaut
 * exactement 40,375 kg, mais le calcul flottant rend 40,37499999999999.
 * Sans tolérance, l'égalité à mi-chemin tomberait vers le BAS (40,25) au lieu
 * du haut (40,5). L'epsilon (10⁻⁹ quart de kilo) est des millions de fois
 * plus petit que toute différence de charge réelle.
 */
const EPSILON_QUARTS = 1e-9;

export function arrondirAuQuartDeKg(kg: number): number {
  return Math.floor(kg / PAS_ARRONDI_KG + 0.5 + EPSILON_QUARTS) * PAS_ARRONDI_KG;
}

/* ─── Charge prescrite ─── */

export type MotifSansCharge =
  | "mode-sans-charge"
  | "exercice-non-identifie"
  | "record-manquant"
  | "unite-incompatible"
  | "charge-arrondie-nulle"
  | MotifPrescriptionInvalide
  | MotifSerie;

export interface ChargePrescrite {
  /** Charge à afficher, arrondie à 0,25 kg, dans l'unité `unite` (par haltère si `par-haltere`). */
  readonly chargeKg: number;
  /** Charge effective (paire d'haltères doublée) — pour les calculs internes, JAMAIS pour l'affichage. */
  readonly chargeEffectiveKg: number;
  readonly unite: UniteCharge;
  readonly pourcentage: number;
  readonly reference: ReferenceResolue;
}

export type ChargePrescriteLue =
  | { readonly ok: true; readonly charge: ChargePrescrite }
  | { readonly ok: false; readonly motif: MotifSansCharge };

export interface EntreeChargePrescrite {
  readonly prescription: PrescriptionIntensite;
  readonly numeroSerie: number;
  /** Identifiant de bibliothèque de l'exercice ; `null` pour un exercice en texte libre. */
  readonly exerciseLibraryId: string | null;
  /** Historique des records de l'élève (toutes entrées, ce module les interprète). */
  readonly records: readonly EntreeRecord[];
  /** Unité attendue par l'exercice, si elle est connue. Absente : celle du record fait foi. */
  readonly uniteAttendue?: UniteCharge;
  /** Date de la séance (AAAA-MM-JJ) : seuls les records réalisés jusqu'à ce jour comptent. */
  readonly aLaDate?: string;
}

/**
 * La charge prescrite d'une série, ou un refus nommé. JAMAIS de valeur
 * inventée : sans record, il n'y a pas de charge.
 *
 * L'ordre des gardes est significatif : un exercice en RPE ou en RIR répond
 * `mode-sans-charge` avant toute autre vérification — ce n'est pas une
 * erreur, c'est une prescription qui ne se traduit pas en kilos.
 */
export function calculerChargePrescrite(entree: EntreeChargePrescrite): ChargePrescriteLue {
  const { prescription } = entree;
  if (prescription.mode !== "pourcentage") return { ok: false, motif: "mode-sans-charge" };

  const intensite = intensitePrescrite(prescription, entree.numeroSerie);
  if (!intensite.ok) return intensite;

  if (!entree.exerciseLibraryId) return { ok: false, motif: "exercice-non-identifie" };

  const lue = resoudreReference(entree.records, entree.exerciseLibraryId, prescription.reference, entree.aLaDate);
  if (!lue.ok) return lue;
  const reference = lue.reference;

  if (entree.uniteAttendue !== undefined && entree.uniteAttendue !== reference.unite) {
    return { ok: false, motif: "unite-incompatible" };
  }

  // Le pourcentage s'applique dans l'unité du record : par haltère pour un
  // record par haltère. L'arrondi se fait donc PAR HALTÈRE.
  const chargeKg = arrondirAuQuartDeKg((reference.chargeKg * intensite.valeur) / 100);
  if (chargeKg <= 0) return { ok: false, motif: "charge-arrondie-nulle" };

  return {
    ok: true,
    charge: {
      chargeKg,
      chargeEffectiveKg: versChargeEffective(chargeKg, reference.unite),
      unite: reference.unite,
      pourcentage: intensite.valeur,
      reference,
    },
  };
}

/* ─── Intensité réalisée ─── */

export type PourcentageRealiseLu =
  | { readonly ok: true; readonly pourcentage: number }
  | { readonly ok: false; readonly motif: "charge-invalide" | "unite-incompatible" };

/**
 * L'intensité RÉELLEMENT effectuée, en pourcentage de la référence — distincte
 * de l'intensité prescrite, jamais écrite à sa place.
 *
 * Non arrondie : l'arrondi d'affichage appartient à l'écran.
 */
export function pourcentageRealise(
  chargeRealiseeKg: number,
  uniteRealisee: UniteCharge,
  reference: ReferenceResolue,
): PourcentageRealiseLu {
  if (!chargeDeRecordValide(chargeRealiseeKg)) return { ok: false, motif: "charge-invalide" };
  if (uniteRealisee !== reference.unite) return { ok: false, motif: "unite-incompatible" };
  return { ok: true, pourcentage: (chargeRealiseeKg / reference.chargeKg) * 100 };
}

/* ─── Intensité réalisée exigée : RPE réalisé, RIR réalisé ─── */

/**
 * Ce que l'élève DOIT renseigner, en plus de la charge et des répétitions,
 * pour qu'une série soit validée. Décisions R0 complétées le 31/12/2026 :
 *
 *   · mode RPE         → RPE réalisé obligatoire ;
 *   · mode RIR         → RIR réalisé obligatoire, AUCUN RPE réalisé exigé ;
 *   · mode pourcentage → ni RPE ni RIR réalisé exigés (RPE facultatif).
 *
 * ⚠️ PRESCRIT ET RÉALISÉ SONT DEUX VALEURS DISTINCTES. Le RIR prescrit vit
 * dans `PrescriptionIntensite.valeurs` ; le RIR réalisé est une saisie de
 * l'élève (`IntensiteRealiseeSaisie.rirRealise`). Aucune fonction de ce
 * module ne recopie l'un dans l'autre : une prescription « RIR 2 » sans
 * RIR saisi reste une série NON validée.
 *
 * ⚠️ MESURÉ LE 31/12/2026 : le RIR réalisé n'a AUCUN stockage aujourd'hui.
 * `exercise_set_feedback` n'a qu'une colonne `rpe`, et ni le payload
 * (`lib/workout-feedback-payload.ts`), ni le schéma d'API
 * (`lib/api/schemas/workout-feedback.ts`), ni `types/supabase.ts` ne
 * contiennent de RIR. Ce module pose la règle ; la colonne, le payload et la
 * route relèvent des lots R2 et R5, sur autorisation.
 *
 * Les exercices SANS mode (prescription en texte libre, tout l'existant) ne
 * passent pas par ces règles : leur validation relève du lot R8.
 */
export const NATURES_INTENSITE_REALISEE = ["rpe", "rir"] as const;
export type NatureIntensiteRealisee = (typeof NATURES_INTENSITE_REALISEE)[number];

export const INTENSITE_REALISEE_EXIGEE = {
  pourcentage: null,
  rpe: "rpe",
  rir: "rir",
} as const satisfies Record<ModeIntensite, NatureIntensiteRealisee | null>;

/** Le RPE réellement ressenti est-il exigé pour valider une série ? */
export function rpeRealiseExige(mode: ModeIntensite): boolean {
  return INTENSITE_REALISEE_EXIGEE[mode] === "rpe";
}

/** Le RIR réellement constaté est-il exigé pour valider une série ? */
export function rirRealiseExige(mode: ModeIntensite): boolean {
  return INTENSITE_REALISEE_EXIGEE[mode] === "rir";
}

/** RPE réalisé : mêmes bornes que le RPE d'élève existant (1 à 10, pas de 0,5). */
export const RPE_REALISE_MIN = 1;
export const RPE_REALISE_MAX = 10;
/** RIR réalisé : mêmes bornes que le RIR prescrit (0 à 10, pas de 0,5), confirmées le 31/12/2026. */
export const RIR_REALISE_MIN = RIR_PRESCRIT_MIN;
export const RIR_REALISE_MAX = RIR_PRESCRIT_MAX;

const BORNES_REALISEES = {
  rpe: { min: RPE_REALISE_MIN, max: RPE_REALISE_MAX },
  rir: { min: RIR_REALISE_MIN, max: RIR_REALISE_MAX },
} as const satisfies Record<NatureIntensiteRealisee, { min: number; max: number }>;

function realiseeValide(nature: NatureIntensiteRealisee, valeur: number): boolean {
  const { min, max } = BORNES_REALISEES[nature];
  return estRpeSurLaGrille(valeur) && valeur >= min && valeur <= max;
}

/**
 * Formes de saisie acceptées : entier ou demi-point, virgule OU point.
 * `10,5` est structurellement inexprimable. Le RIR admet 0 ; le RPE non
 * (bornes vérifiées ensuite, par nature).
 */
const MOTIF_SAISIE_REALISEE = /^(?:10(?:[.,]0)?|[0-9](?:[.,][05])?)$/;

export type SaisieRealiseeLue = { readonly ok: true; readonly valeur: number | null } | { readonly ok: false };

/**
 * Texte saisi par l'élève → valeur réalisée. `""` (ou espaces) = non saisi
 * (`null`) ; une forme hors grille ou hors bornes est REFUSÉE, jamais
 * écrêtée ni arrondie.
 */
export function lireIntensiteRealisee(brut: string, nature: NatureIntensiteRealisee): SaisieRealiseeLue {
  const texte = brut.trim();
  if (texte === "") return { ok: true, valeur: null };
  if (!MOTIF_SAISIE_REALISEE.test(texte)) return { ok: false };
  const valeur = Number(texte.replace(",", "."));
  return realiseeValide(nature, valeur) ? { ok: true, valeur } : { ok: false };
}

/** Ce que l'élève a réellement saisi pour une série — jamais la prescription. */
export interface IntensiteRealiseeSaisie {
  readonly rpeRealise: number | null;
  readonly rirRealise: number | null;
}

export type MotifIntensiteRealisee =
  | "rpe-realise-manquant"
  | "rir-realise-manquant"
  | "rpe-realise-invalide"
  | "rir-realise-invalide";

export type IntensiteRealiseeVerifiee =
  | { readonly ok: true }
  | { readonly ok: false; readonly motif: MotifIntensiteRealisee };

/**
 * L'intensité réalisée d'une série satisfait-elle le mode de prescription ?
 *
 * Une valeur FACULTATIVE peut être absente ; si elle est présente, elle doit
 * être valide (une saisie illisible n'est jamais tolérée silencieusement,
 * comme le RPE d'aujourd'hui, refusé à l'envoi par
 * `construireWorkoutFeedbackPayload`). La valeur obligatoire est vérifiée
 * en premier, pour que le motif rendu soit celui qui bloque la validation.
 */
export function verifierIntensiteRealisee(
  mode: ModeIntensite,
  saisie: IntensiteRealiseeSaisie,
): IntensiteRealiseeVerifiee {
  const exigee = INTENSITE_REALISEE_EXIGEE[mode];
  const valeurs = { rpe: saisie.rpeRealise, rir: saisie.rirRealise } as const satisfies Record<
    NatureIntensiteRealisee,
    number | null
  >;
  const manquant = { rpe: "rpe-realise-manquant", rir: "rir-realise-manquant" } as const satisfies Record<
    NatureIntensiteRealisee,
    MotifIntensiteRealisee
  >;
  const invalide = { rpe: "rpe-realise-invalide", rir: "rir-realise-invalide" } as const satisfies Record<
    NatureIntensiteRealisee,
    MotifIntensiteRealisee
  >;

  if (exigee !== null && valeurs[exigee] === null) return { ok: false, motif: manquant[exigee] };
  const ordre: readonly NatureIntensiteRealisee[] =
    exigee === null ? NATURES_INTENSITE_REALISEE : [exigee, ...NATURES_INTENSITE_REALISEE.filter((n) => n !== exigee)];
  for (const nature of ordre) {
    const valeur = valeurs[nature];
    if (valeur !== null && !realiseeValide(nature, valeur)) return { ok: false, motif: invalide[nature] };
  }
  return { ok: true };
}
