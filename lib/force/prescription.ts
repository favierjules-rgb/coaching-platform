/**
 * PRESCRIPTION D'UN EXERCICE DE FORCE — module PUR (lot R4).
 *
 * ════════════════════════════════════════════════════════════════════════
 * CE MODULE NE CALCULE AUCUNE CHARGE
 * ════════════════════════════════════════════════════════════════════════
 * Il lit, valide et range la prescription que le coach saisit dans le
 * constructeur, puis la confie aux fonctions du lot R1 :
 *   · `validerPrescription` et `intensitePrescrite` pour l'intensité ;
 *   · `calculerChargePrescrite` pour la charge (Epley depuis le 5RM en
 *     vigueur, distinction 1RM réel / estimé, arrondi au quart de kilo,
 *     unité par haltère ou totale, refus nommés) ;
 *   · `lireIntensiteRealisee` et `verifierIntensiteRealisee` pour la saisie
 *     de l'élève.
 * Aucune formule n'est recopiée ici. Le moteur de surcharge
 * (`lib/progression-automatique.ts`) n'est ni appelé ni modifié.
 *
 * ════════════════════════════════════════════════════════════════════════
 * DEUX FORMES
 * ════════════════════════════════════════════════════════════════════════
 * `PrescriptionForceTexte` est la forme ÉDITABLE, portée par `AdminExercise`
 * et `Exercise` : des listes en texte (« 75-80-82,5 »), même convention que
 * le RPE cible existant (`recommended_rpe`, « 8-8-9 ») — une valeur pour
 * toutes les séries, ou une valeur par série.
 *
 * `PrescriptionForce` est la forme LUE, validée, celle que la base stocke
 * (migration 20261231140000) et que l'écran de séance interprète.
 */
import {
  calculerChargePrescrite,
  intensitePrescrite,
  lireIntensiteRealisee,
  validerPrescription,
  verifierIntensiteRealisee,
  type ChargePrescrite,
  type ModeIntensite,
  type MotifIntensiteRealisee,
  type MotifSansCharge,
  type PrescriptionIntensite,
} from "@/lib/force/intensite";
import {
  REFERENCES_INTENSITE,
  chargeDeRecordValide,
  type EntreeRecord,
  type ReferenceIntensite,
} from "@/lib/force/records";
import { uniteDepuisStockage, uniteVersStockage, type UniteStockee } from "@/lib/force/stockage";
import type { UniteCharge } from "@/lib/indicateurs-progression";

/* ════════════════════════════════════════════════════════════════════════
 * I. LES DEUX FORMES
 * ════════════════════════════════════════════════════════════════════════ */

/**
 * Type de charge de l'exercice (colonne `type_charge`, NULL = externe) :
 *   · `externe`        — barre, haltères, machine : la charge saisie est la charge ;
 *   · `poids_du_corps` — aucune charge ajoutée : rien à saisir côté charge ;
 *   · `lest`           — poids du corps + lest : la charge saisie est le lest ;
 *   · `assistance`     — exercice assisté : la charge saisie est l'assistance.
 * Les trois grandeurs restent distinctes : un lest n'est pas une charge
 * externe, une assistance n'est pas une charge négative.
 */
export const TYPES_CHARGE = ["externe", "poids_du_corps", "lest", "assistance"] as const;
export type TypeCharge = (typeof TYPES_CHARGE)[number];

export const LIBELLES_TYPE_CHARGE = {
  externe: "Charge externe",
  poids_du_corps: "Poids du corps",
  lest: "Poids du corps + lest",
  assistance: "Assisté",
} as const satisfies Record<TypeCharge, string>;

export interface PrescriptionForceTexte {
  /** `null` : aucune intensité structurée (charges directes seules, ou rien). */
  readonly mode: ModeIntensite | null;
  /** Référence du pourcentage ; ignorée hors mode pourcentage. */
  readonly reference: ReferenceIntensite | null;
  /** Intensités en texte : « 80 », « 70-75-80 », « 8,5 ». */
  readonly intensites: string;
  /** Charges directes en kg, en texte : « » (aucune), « 100 », « 60-70-80 ». */
  readonly chargesDirectes: string;
  /** Unité de charge attendue ; `null` : celle du record fait foi. */
  readonly unite: UniteCharge | null;
  /** Type de charge ; absent = charge externe (forme antérieure à l'ajustement R4). */
  readonly typeCharge?: TypeCharge;
}

export interface PrescriptionForce {
  readonly intensite: PrescriptionIntensite | null;
  /** Charges directes — lest ou assistance selon `typeCharge`. */
  readonly chargesDirectesKg: readonly number[] | null;
  readonly unite: UniteCharge | null;
  readonly typeCharge: TypeCharge;
}

/** Nombre maximal de valeurs d'une liste — le schéma d'API borne `setNumber` à 50. */
export const VALEURS_MAX = 50;

/* ════════════════════════════════════════════════════════════════════════
 * II. LECTURE DES LISTES SAISIES
 * ════════════════════════════════════════════════════════════════════════ */

/**
 * Une valeur : entier ou décimal à deux chiffres au plus, virgule ou point.
 * Le tiret est le SÉPARATEUR : une valeur négative est inexprimable, et
 * aucune des quatre natures n'en admet.
 */
const MOTIF_VALEUR = /^\d{1,4}(?:[.,]\d{1,2})?$/;

export type ListeLue = { readonly ok: true; readonly valeurs: number[] | null } | { readonly ok: false };

/**
 * « 70-75-80 » → [70, 75, 80] ; « » → `null` (rien de saisi). Une forme
 * illisible est refusée en bloc : aucune valeur n'est devinée, aucune n'est
 * écrêtée. Les bornes de chaque nature sont vérifiées par `lirePrescriptionForce`.
 */
export function lireListe(texte: string): ListeLue {
  const brut = texte.trim();
  if (brut === "") return { ok: true, valeurs: null };
  const morceaux = brut.split("-").map((morceau) => morceau.trim());
  if (morceaux.length > VALEURS_MAX) return { ok: false };
  const valeurs: number[] = [];
  for (const morceau of morceaux) {
    if (!MOTIF_VALEUR.test(morceau)) return { ok: false };
    valeurs.push(Number(morceau.replace(",", ".")));
  }
  return { ok: true, valeurs };
}

/** 82.5 → « 82,5 » ; 80 → « 80 ». Réciproque exacte de `lireListe` pour deux décimales au plus. */
export function formaterNombre(valeur: number): string {
  return Number.isInteger(valeur) ? String(valeur) : String(Math.round(valeur * 100) / 100).replace(".", ",");
}

export function formaterListe(valeurs: readonly number[]): string {
  return valeurs.map(formaterNombre).join("-");
}

/* ════════════════════════════════════════════════════════════════════════
 * III. VALIDATION DE LA PRESCRIPTION
 * ════════════════════════════════════════════════════════════════════════ */

export type MotifPrescriptionForce =
  | "intensites-manquantes"
  | "intensites-illisibles"
  | "intensites-hors-bornes"
  | "intensites-sans-mode"
  | "reference-manquante"
  | "nombre-d-intensites"
  | "charges-illisibles"
  | "charges-hors-bornes"
  | "nombre-de-charges"
  | "unite-manquante"
  | "rpe-cible-en-double"
  | "pourcentage-hors-charge-externe"
  | "charges-poids-du-corps"
  | "unite-haltere-hors-charge-externe";

export const LIBELLES_MOTIF_PRESCRIPTION = {
  "intensites-manquantes": "Saisis au moins une intensité pour le mode choisi.",
  "intensites-illisibles": "Intensités illisibles : une valeur (« 80 ») ou une valeur par série (« 70-75-80 »).",
  "intensites-hors-bornes":
    "Intensité hors bornes : pourcentage de 0 exclu à 100 (deux décimales au plus), RPE de 1 à 10 et RIR de 0 à 10 par pas de 0,5.",
  "intensites-sans-mode": "Des intensités sont saisies sans mode : choisis pourcentage, RPE ou RIR.",
  "reference-manquante": "Choisis la référence du pourcentage : 1RM réel, 1RM estimé ou 5RM.",
  "nombre-d-intensites": "Une intensité pour toutes les séries, ou exactement une par série.",
  "charges-illisibles": "Charges directes illisibles : une valeur (« 100 ») ou une valeur par série (« 60-70-80 »).",
  "charges-hors-bornes": "Charge directe hors bornes : de 0 exclu à 1000 kg, deux décimales au plus.",
  "nombre-de-charges": "Une charge directe pour toutes les séries, ou exactement une par série.",
  "unite-manquante": "Précise l'unité des charges directes : charge totale ou par haltère.",
  "rpe-cible-en-double": "Un RPE cible libre est déjà saisi : il ne peut pas coexister avec un mode d'intensité.",
  "pourcentage-hors-charge-externe":
    "Un pourcentage de record ne s'applique qu'à une charge externe : les records ne décrivent ni le poids du corps, ni un lest, ni une assistance.",
  "charges-poids-du-corps": "Poids du corps sans charge ajoutée : aucune charge directe à saisir.",
  "unite-haltere-hors-charge-externe": "Un lest ou une assistance s'exprime en charge totale, pas par haltère.",
} as const satisfies Record<MotifPrescriptionForce, string>;

export type PrescriptionForceLue =
  | { readonly ok: true; readonly prescription: PrescriptionForce | null }
  | { readonly ok: false; readonly motifs: readonly MotifPrescriptionForce[] };

export interface ContextePrescription {
  /** Nombre de séries de l'exercice. */
  readonly series: number;
  /** RPE cible libre existant (`recommended_rpe`), « » ou absent si aucun. */
  readonly rpeCibleLibre?: string | null;
}

function centiemesExacts(valeur: number): boolean {
  return Math.abs(valeur * 100 - Math.round(valeur * 100)) < 1e-9;
}

function nombreAccepte(nombre: number, series: number): boolean {
  return nombre === 1 || nombre === series;
}

/**
 * La prescription saisie est-elle enregistrable ? Tous les motifs sont rendus,
 * pour que le constructeur les affiche ensemble. `null` : aucune prescription
 * (forme absente, ou mode vide et aucune charge directe) — c'est l'état de
 * tout l'existant, il n'est pas une erreur.
 */
export function lirePrescriptionForce(
  texte: PrescriptionForceTexte | null | undefined,
  contexte: ContextePrescription,
): PrescriptionForceLue {
  if (!texte) return { ok: true, prescription: null };
  const motifs: MotifPrescriptionForce[] = [];

  let intensite: PrescriptionIntensite | null = null;
  const intensites = lireListe(texte.intensites);
  if (texte.mode === null) {
    if (!intensites.ok || intensites.valeurs !== null) motifs.push("intensites-sans-mode");
  } else if (!intensites.ok) {
    motifs.push("intensites-illisibles");
  } else if (intensites.valeurs === null) {
    motifs.push("intensites-manquantes");
  } else {
    const valeurs = intensites.valeurs;
    if (texte.mode === "pourcentage" && texte.reference === null) {
      motifs.push("reference-manquante");
    } else {
      const candidate: PrescriptionIntensite =
        texte.mode === "pourcentage"
          ? { mode: "pourcentage", valeurs, reference: texte.reference as ReferenceIntensite }
          : { mode: texte.mode, valeurs };
      const validation = validerPrescription(candidate);
      // Le lot R1 admet tout pourcentage fini ; la base le stocke au centième.
      const auCentieme = texte.mode !== "pourcentage" || valeurs.every(centiemesExacts);
      if (!validation.ok) {
        motifs.push(validation.motif === "reference-inconnue" ? "reference-manquante" : "intensites-hors-bornes");
      } else if (!auCentieme) {
        motifs.push("intensites-hors-bornes");
      } else {
        intensite = candidate;
      }
    }
    if (!nombreAccepte(valeurs.length, contexte.series)) motifs.push("nombre-d-intensites");
  }

  let chargesDirectesKg: number[] | null = null;
  const charges = lireListe(texte.chargesDirectes);
  if (!charges.ok) {
    motifs.push("charges-illisibles");
  } else if (charges.valeurs !== null) {
    if (!charges.valeurs.every((kg) => chargeDeRecordValide(kg) && centiemesExacts(kg))) {
      motifs.push("charges-hors-bornes");
    } else {
      chargesDirectesKg = charges.valeurs;
    }
    if (!nombreAccepte(charges.valeurs.length, contexte.series)) motifs.push("nombre-de-charges");
    if (texte.unite === null) motifs.push("unite-manquante");
  }

  if (texte.mode !== null && (contexte.rpeCibleLibre ?? "").trim() !== "") motifs.push("rpe-cible-en-double");

  const typeCharge: TypeCharge = texte.typeCharge ?? "externe";
  if (texte.mode === "pourcentage" && typeCharge !== "externe") motifs.push("pourcentage-hors-charge-externe");
  if (typeCharge === "poids_du_corps" && charges.ok && charges.valeurs !== null) motifs.push("charges-poids-du-corps");
  if ((typeCharge === "lest" || typeCharge === "assistance") && texte.unite === "par-haltere") {
    motifs.push("unite-haltere-hors-charge-externe");
  }

  if (motifs.length > 0) return { ok: false, motifs };
  if (intensite === null && chargesDirectesKg === null && typeCharge === "externe") return { ok: true, prescription: null };
  return { ok: true, prescription: { intensite, chargesDirectesKg, unite: texte.unite, typeCharge } };
}

/* ════════════════════════════════════════════════════════════════════════
 * IV. ALLER-RETOUR AVEC LA BASE
 * ════════════════════════════════════════════════════════════════════════ */

/**
 * Le champ `prescription_force` envoyé à `save_training_session_blocks`.
 * `null` RETIRE la prescription ; l'ABSENCE de la clé la conserve (client
 * antérieur au lot R4) — c'est l'appelant qui décide d'émettre la clé.
 */
export interface PrescriptionForceRpc {
  readonly mode: ModeIntensite | null;
  readonly reference: ReferenceIntensite | null;
  readonly valeurs: readonly number[] | null;
  readonly charges_directes_kg: readonly number[] | null;
  readonly charge_unite: UniteStockee | null;
  /** `null` = charge externe. */
  readonly type_charge: Exclude<TypeCharge, "externe"> | null;
}

export function versRpc(prescription: PrescriptionForce | null): PrescriptionForceRpc | null {
  if (prescription === null) return null;
  const { intensite } = prescription;
  return {
    mode: intensite?.mode ?? null,
    reference: intensite?.mode === "pourcentage" ? intensite.reference : null,
    valeurs: intensite?.valeurs ?? null,
    charges_directes_kg: prescription.chargesDirectesKg,
    charge_unite: prescription.unite === null ? null : uniteVersStockage(prescription.unite),
    type_charge: prescription.typeCharge === "externe" ? null : prescription.typeCharge,
  };
}

/** Colonnes R4 de `workout_exercises` — toutes absentes avant la migration. */
export interface ColonnesPrescriptionForce {
  intensite_mode?: string | null;
  intensite_reference?: string | null;
  intensite_valeurs?: readonly number[] | null;
  charges_directes_kg?: readonly number[] | null;
  charge_unite?: string | null;
  type_charge?: string | null;
}

const MODES = ["pourcentage", "rpe", "rir"] as const satisfies readonly ModeIntensite[];
const UNITES = ["totale", "par_haltere"] as const satisfies readonly UniteStockee[];
const TYPES_STOCKES = ["poids_du_corps", "lest", "assistance"] as const satisfies readonly TypeCharge[];

function dans<T extends string>(liste: readonly T[], valeur: unknown): valeur is T {
  return typeof valeur === "string" && (liste as readonly string[]).includes(valeur);
}

/**
 * Ligne de `workout_exercises` → forme éditable. `undefined` quand la ligne
 * ne porte aucune prescription — ou quand les colonnes n'existent pas encore
 * (base sans la migration R4, `select("*")` ne les rend pas).
 *
 * Les valeurs numériques arrivent de PostgREST en nombres ; une valeur hors
 * vocabulaire (impossible sous les contraintes de la migration) est ignorée
 * plutôt que devinée.
 */
export function depuisColonnes(ligne: ColonnesPrescriptionForce): PrescriptionForceTexte | undefined {
  const mode = dans(MODES, ligne.intensite_mode) ? ligne.intensite_mode : null;
  const charges = Array.isArray(ligne.charges_directes_kg) ? ligne.charges_directes_kg.map(Number) : null;
  const typeCharge: TypeCharge = dans(TYPES_STOCKES, ligne.type_charge) ? ligne.type_charge : "externe";
  if (mode === null && charges === null && typeCharge === "externe") return undefined;
  const valeurs = Array.isArray(ligne.intensite_valeurs) ? ligne.intensite_valeurs.map(Number) : [];
  return {
    mode,
    reference: dans(REFERENCES_INTENSITE, ligne.intensite_reference) ? ligne.intensite_reference : null,
    intensites: formaterListe(valeurs),
    chargesDirectes: charges === null ? "" : formaterListe(charges),
    unite: dans(UNITES, ligne.charge_unite) ? uniteDepuisStockage(ligne.charge_unite) : null,
    typeCharge,
  };
}

/* ════════════════════════════════════════════════════════════════════════
 * V. LA CHARGE PRESCRITE D'UNE SÉRIE
 * ════════════════════════════════════════════════════════════════════════ */

export type MotifAucuneCharge =
  | MotifSansCharge
  | "aucune-prescription"
  | "records-indisponibles";

export type ChargeSerieLue =
  | { readonly origine: "directe"; readonly chargeKg: number; readonly unite: UniteCharge; readonly typeCharge: TypeCharge }
  | { readonly origine: "calculee"; readonly charge: ChargePrescrite }
  | { readonly origine: "aucune"; readonly motif: MotifAucuneCharge };

export interface EntreeChargeSerie {
  readonly prescription: PrescriptionForce | null;
  readonly numeroSerie: number;
  readonly exerciseLibraryId: string | null;
  /** `null` : records non disponibles (hors ligne sans copie locale, migration absente, erreur). */
  readonly records: readonly EntreeRecord[] | null;
  /** Date de la séance (AAAA-MM-JJ) : seuls les records réalisés jusqu'à ce jour comptent. */
  readonly aLaDate?: string;
}

/**
 * La charge que le coach attend pour une série, et D'OÙ elle vient.
 *
 * Priorité : la charge DIRECTE saisie par le coach ; sinon, en mode
 * pourcentage, la charge calculée par `calculerChargePrescrite` (lot R1) ;
 * sinon aucune, avec un motif. Jamais de charge inventée, jamais de record
 * créé.
 */
export function chargeDeLaSerie(entree: EntreeChargeSerie): ChargeSerieLue {
  const { prescription, numeroSerie } = entree;
  if (prescription === null) return { origine: "aucune", motif: "aucune-prescription" };

  if (prescription.chargesDirectesKg !== null && prescription.unite !== null) {
    const liste = prescription.chargesDirectesKg;
    const chargeKg = liste.length === 1 ? liste[0] : liste[numeroSerie - 1];
    if (!Number.isInteger(numeroSerie) || numeroSerie < 1) return { origine: "aucune", motif: "numero-de-serie-invalide" };
    if (chargeKg === undefined) return { origine: "aucune", motif: "serie-hors-prescription" };
    return { origine: "directe", chargeKg, unite: prescription.unite, typeCharge: prescription.typeCharge };
  }

  if (prescription.intensite === null) return { origine: "aucune", motif: "aucune-prescription" };
  if (prescription.intensite.mode !== "pourcentage") return { origine: "aucune", motif: "mode-sans-charge" };
  if (entree.records === null) return { origine: "aucune", motif: "records-indisponibles" };

  const lue = calculerChargePrescrite({
    prescription: prescription.intensite,
    numeroSerie,
    exerciseLibraryId: entree.exerciseLibraryId,
    records: entree.records,
    ...(prescription.unite !== null ? { uniteAttendue: prescription.unite } : {}),
    ...(entree.aLaDate !== undefined ? { aLaDate: entree.aLaDate } : {}),
  });
  return lue.ok ? { origine: "calculee", charge: lue.charge } : { origine: "aucune", motif: lue.motif };
}

/* ════════════════════════════════════════════════════════════════════════
 * VI. LIBELLÉS
 * ════════════════════════════════════════════════════════════════════════ */

export const LIBELLES_REFERENCE = {
  "1rm_reel": "1RM réel",
  "1rm_estime": "1RM estimé (Epley depuis le 5RM)",
  "5rm": "5RM",
} as const satisfies Record<ReferenceIntensite, string>;

export const LIBELLES_MODE = {
  pourcentage: "Pourcentage",
  rpe: "RPE",
  rir: "RIR",
} as const satisfies Record<ModeIntensite, string>;

/**
 * 93.25 → « 93,25 kg » ; par haltère → « 24,5 kg / haltère » (format de saisie
 * de l'application) ; lest → « Lest +10 kg » ; assistance → « Assistance 20 kg ».
 */
export function formaterChargePrescrite(chargeKg: number, unite: UniteCharge, typeCharge: TypeCharge = "externe"): string {
  const texte = formaterNombre(chargeKg);
  switch (typeCharge) {
    case "lest":
      return `Lest +${texte} kg`;
    case "assistance":
      return `Assistance ${texte} kg`;
    case "externe":
    case "poids_du_corps":
      return unite === "par-haltere" ? `${texte} kg / haltère` : `${texte} kg`;
    default: {
      const jamais: never = typeCharge;
      return jamais;
    }
  }
}

/** « 80 % du 1RM réel » ; « RPE 8 » ; « RIR 2 » ; `null` sans intensité pour cette série. */
export function libelleIntensiteSerie(intensite: PrescriptionIntensite | null, numeroSerie: number): string | null {
  if (intensite === null) return null;
  const lue = intensitePrescrite(intensite, numeroSerie);
  if (!lue.ok) return null;
  const valeur = formaterNombre(lue.valeur);
  switch (lue.mode) {
    case "pourcentage":
      return `${valeur} % du ${LIBELLES_REFERENCE[lue.reference ?? "1rm_reel"]}`;
    case "rpe":
      return `RPE ${valeur}`;
    case "rir":
      return `RIR ${valeur}`;
    default: {
      const jamais: never = lue.mode;
      return jamais;
    }
  }
}

/** JJ/MM/AAAA depuis AAAA-MM-JJ. */
function dateFr(iso: string): string {
  const [annee, mois, jour] = iso.slice(0, 10).split("-");
  return jour && mois && annee ? `${jour}/${mois}/${annee}` : iso;
}

/**
 * D'où vient la charge affichée — pour qu'une charge calculée reste
 * identifiable comme calculée depuis un record et une intensité donnés.
 */
export function libelleOrigineCharge(lue: ChargeSerieLue): string | null {
  switch (lue.origine) {
    case "directe":
      return lue.typeCharge === "lest"
        ? "Lest fixé par le coach"
        : lue.typeCharge === "assistance"
          ? "Assistance fixée par le coach"
          : "Charge fixée par le coach";
    case "calculee": {
      const { charge } = lue;
      const reference = charge.reference;
      const base =
        reference.reference === "1rm_estime"
          ? `1RM estimé ${formaterChargePrescrite(Math.round(reference.chargeKg * 100) / 100, reference.unite)} (Epley depuis le 5RM de ${formaterChargePrescrite(reference.origine.chargeKg, reference.unite)} du ${dateFr(reference.origine.realiseLe)})`
          : `${LIBELLES_REFERENCE[reference.reference]} ${formaterChargePrescrite(reference.chargeKg, reference.unite)} du ${dateFr(reference.origine.realiseLe)}`;
      return `Calculée : ${formaterNombre(charge.pourcentage)} % du ${base}, arrondie au quart de kilo`;
    }
    case "aucune":
      return null;
    default: {
      const jamais: never = lue;
      return jamais;
    }
  }
}

const LIBELLES_ABSENCE = {
  "mode-sans-charge": null,
  "aucune-prescription": null,
  "exercice-non-identifie":
    "Charge non calculable : cet exercice n'est pas rattaché à la bibliothèque, aucun record ne peut lui correspondre.",
  "record-manquant": "Charge non calculable : aucun record enregistré pour cette référence.",
  "unite-incompatible":
    "Charge non calculable : le record est dans une autre unité (par haltère ou totale) que celle prescrite.",
  "charge-arrondie-nulle": "Charge non calculable : le pourcentage donne une charge nulle après arrondi.",
  "records-indisponibles": "Charge non calculable : tes records ne sont pas disponibles sur cet appareil pour le moment.",
  "aucune-valeur": "Charge non calculable : la prescription ne contient aucune intensité.",
  "pourcentage-hors-bornes": "Charge non calculable : pourcentage hors bornes.",
  "rpe-hors-grille": null,
  "rir-hors-grille": null,
  "reference-inconnue": "Charge non calculable : référence inconnue.",
  "numero-de-serie-invalide": null,
  "serie-hors-prescription": "Aucune intensité prescrite pour cette série.",
} as const satisfies Record<MotifAucuneCharge, string | null>;

const MANQUANT_PAR_REFERENCE = {
  "1rm_reel": "Charge non calculable : aucun 1RM réel enregistré pour cet exercice.",
  "1rm_estime": "Charge non calculable : aucun 5RM enregistré pour cet exercice (le 1RM estimé se calcule depuis le 5RM).",
  "5rm": "Charge non calculable : aucun 5RM enregistré pour cet exercice.",
} as const satisfies Record<ReferenceIntensite, string>;

/**
 * Pourquoi aucune charge n'est affichée — `null` quand l'absence est normale
 * (prescription en RPE ou RIR sans charge directe, exercice sans prescription).
 */
export function expliquerAbsenceDeCharge(lue: ChargeSerieLue, prescription: PrescriptionForce | null): string | null {
  if (lue.origine !== "aucune") return null;
  if (lue.motif === "record-manquant" && prescription?.intensite?.mode === "pourcentage") {
    return MANQUANT_PAR_REFERENCE[prescription.intensite.reference];
  }
  return LIBELLES_ABSENCE[lue.motif];
}

/* ════════════════════════════════════════════════════════════════════════
 * VII. LA SÉRIE RÉALISÉE
 * ════════════════════════════════════════════════════════════════════════ */

export type MotifSerieRefusee =
  | "charge-manquante"
  | "lest-manquant"
  | "assistance-manquante"
  | "repetitions-manquantes"
  | MotifIntensiteRealisee;

export const LIBELLES_SERIE_REFUSEE = {
  "charge-manquante": "indique la charge utilisée",
  "lest-manquant": "indique le lest utilisé",
  "assistance-manquante": "indique l'assistance utilisée",
  "repetitions-manquantes": "indique les répétitions réalisées",
  "rpe-realise-manquant": "indique le RPE réellement ressenti (prescription en RPE)",
  "rir-realise-manquant": "indique le RIR réellement constaté (prescription en RIR) — un RPE ne le remplace pas",
  "rpe-realise-invalide": "le RPE va de 1 à 10 par pas de 0,5",
  "rir-realise-invalide": "le RIR va de 0 à 10 par pas de 0,5",
} as const satisfies Record<MotifSerieRefusee, string>;

export interface SerieSaisie {
  readonly loadUsed: string;
  readonly repsDone: string;
  /** Déjà lu (`null` = non saisi). */
  readonly rpe: number | null;
  readonly rir: number | null;
}

/** Ce qu'une série exige, d'après la prescription de son exercice. */
export interface ExigencesSerie {
  /** `null` : aucune intensité réalisée exigée. */
  readonly mode: ModeIntensite | null;
  readonly typeCharge: TypeCharge;
}

/** Exigences d'un exercice SANS prescription structurée : charge externe, aucune intensité. */
export const EXIGENCES_PAR_DEFAUT: ExigencesSerie = { mode: null, typeCharge: "externe" };

const MOTIF_CHARGE_MANQUANTE = {
  externe: "charge-manquante",
  poids_du_corps: null,
  lest: "lest-manquant",
  assistance: "assistance-manquante",
} as const satisfies Record<TypeCharge, MotifSerieRefusee | null>;

/**
 * Une série ENTAMÉE est-elle complète ?
 *
 *   · charge : exigée, sauf au poids du corps (lest ou assistance pour ces types) ;
 *   · répétitions : toujours ;
 *   · pourcentage → rien de plus ; RPE → RPE réalisé ; RIR → RIR réalisé.
 *
 * La règle d'intensité réalisée est celle du lot R1 (`verifierIntensiteRealisee`) :
 * un RPE ne valide jamais une prescription en RIR, et le RIR prescrit n'est
 * jamais recopié dans le RIR réalisé.
 */
export function verifierSerieRealisee(
  exigences: ExigencesSerie,
  serie: SerieSaisie,
): { readonly ok: true } | { readonly ok: false; readonly motif: MotifSerieRefusee } {
  const motifCharge = MOTIF_CHARGE_MANQUANTE[exigences.typeCharge];
  if (motifCharge !== null && serie.loadUsed.trim() === "") return { ok: false, motif: motifCharge };
  if (serie.repsDone.trim() === "") return { ok: false, motif: "repetitions-manquantes" };
  if (exigences.mode === null) {
    // Aucune intensité exigée, mais une saisie présente doit rester valide.
    return verifierIntensiteRealisee("pourcentage", { rpeRealise: serie.rpe, rirRealise: serie.rir });
  }
  return verifierIntensiteRealisee(exigences.mode, { rpeRealise: serie.rpe, rirRealise: serie.rir });
}

/* ─── État visuel d'une série ─── */

export type EtatSerie = "vide" | "incomplete" | "terminee";

/** Les champs bruts d'une série, tels que l'élève les a tapés. */
export interface SerieBrute {
  readonly loadUsed: string;
  readonly repsDone: string;
  readonly rpe: string;
  readonly rir?: string;
}

/**
 * L'état VISUEL d'une série : `terminee` dès que tous ses champs obligatoires
 * sont renseignés et valides, `incomplete` si elle est entamée sans l'être,
 * `vide` si rien n'est saisi. Aucune validation manuelle : l'état se déduit
 * de la saisie, à chaque frappe. Au poids du corps, le champ charge n'existe
 * pas et n'est jamais lu.
 */
export function etatSerie(exigences: ExigencesSerie, serie: SerieBrute): EtatSerie {
  const charge = exigences.typeCharge === "poids_du_corps" ? "" : serie.loadUsed.trim();
  const rir = (serie.rir ?? "").trim();
  if (charge === "" && serie.repsDone.trim() === "" && serie.rpe.trim() === "" && rir === "") return "vide";
  const rpe = lireIntensiteRealisee(serie.rpe, "rpe");
  const rirLu = lireIntensiteRealisee(serie.rir ?? "", "rir");
  if (!rpe.ok || !rirLu.ok) return "incomplete";
  const verdict = verifierSerieRealisee(exigences, {
    loadUsed: serie.loadUsed,
    repsDone: serie.repsDone,
    rpe: rpe.valeur,
    rir: rirLu.valeur,
  });
  return verdict.ok ? "terminee" : "incomplete";
}

/** Toutes les séries de l'exercice sont-elles terminées ? (Aucune série : non.) */
export function exerciceTermine(exigences: ExigencesSerie, series: readonly SerieBrute[]): boolean {
  return series.length > 0 && series.every((serie) => etatSerie(exigences, serie) === "terminee");
}

/* ─── Charge réalisée : la forme enregistrée selon le type ─── */

const NOMBRE_SEUL = /^(\d+(?:[.,]\d+)?)\s*(?:kg)?$/i;

/**
 * Le texte de charge ENREGISTRÉ (`exercise_set_feedback.load_used`) selon le
 * type de charge, dans le vocabulaire que l'application lit déjà
 * (`parseLoad`, lib/training-metrics.ts) :
 *   · poids du corps → « Poids du corps » (rien n'est demandé à l'élève) ;
 *   · lest           → « +10 kg » (lu comme une charge additionnelle) ;
 *   · assistance     → « assistance 20 kg » (lu comme assisté, jamais comme une charge) ;
 *   · externe        → la saisie telle quelle.
 * Une saisie qui n'est pas un simple nombre est conservée telle quelle :
 * rien n'est deviné. Idempotente : relire puis renvoyer ne change rien.
 */
export function chargeEnregistree(typeCharge: TypeCharge, brut: string): string {
  const texte = brut.trim();
  switch (typeCharge) {
    case "externe":
      return brut;
    case "poids_du_corps":
      return "Poids du corps";
    case "lest": {
      const nombre = texte.replace(/^\+\s*/, "").match(NOMBRE_SEUL);
      return nombre ? `+${nombre[1]} kg` : brut;
    }
    case "assistance": {
      const nombre = texte.replace(/^assistance\s*/i, "").match(NOMBRE_SEUL);
      return nombre ? `assistance ${nombre[1]} kg` : brut;
    }
    default: {
      const jamais: never = typeCharge;
      return jamais;
    }
  }
}

/** Le RIR saisi → valeur, ou refus (0 à 10 par pas de 0,5). Délègue au lot R1. */
export function lireRirSaisi(brut: string | undefined): { readonly ok: true; readonly rir: number | null } | { readonly ok: false } {
  const lue = lireIntensiteRealisee(brut ?? "", "rir");
  return lue.ok ? { ok: true, rir: lue.valeur } : { ok: false };
}

/* ════════════════════════════════════════════════════════════════════════
 * VIII. LA PRESCRIPTION FIGÉE DANS UN RETOUR
 * ════════════════════════════════════════════════════════════════════════ */

/** Clés R4 de `prescribed_snapshot` (build_prescribed_snapshot) — absentes si l'exercice n'en portait pas. */
export interface PrescriptionFigee {
  readonly intensiteMode?: string | null;
  readonly intensiteReference?: string | null;
  readonly intensiteValeurs?: readonly number[] | null;
  readonly chargesDirectesKg?: readonly number[] | null;
  readonly chargeUnite?: string | null;
  readonly typeCharge?: string | null;
}

/**
 * « 70-75-80 % du 1RM réel · charges fixées 60-70-80 kg » — la prescription
 * TELLE QU'ELLE ÉTAIT au moment de la séance, distincte du réalisé.
 * `null` si le snapshot n'en porte pas.
 */
export function resumePrescriptionFigee(figee: PrescriptionFigee): string | null {
  const texte = depuisColonnes({
    intensite_mode: figee.intensiteMode ?? null,
    intensite_reference: figee.intensiteReference ?? null,
    intensite_valeurs: figee.intensiteValeurs ?? null,
    charges_directes_kg: figee.chargesDirectesKg ?? null,
    charge_unite: figee.chargeUnite ?? null,
    type_charge: figee.typeCharge ?? null,
  });
  if (!texte) return null;
  const morceaux: string[] = [];
  const typeCharge = texte.typeCharge ?? "externe";
  if (typeCharge !== "externe") morceaux.push(LIBELLES_TYPE_CHARGE[typeCharge]);
  if (texte.mode === "pourcentage") {
    morceaux.push(`${texte.intensites} % du ${texte.reference ? LIBELLES_REFERENCE[texte.reference] : "record"}`);
  } else if (texte.mode !== null) {
    morceaux.push(`${LIBELLES_MODE[texte.mode]} cible ${texte.intensites}`);
  }
  if (texte.chargesDirectes !== "") {
    const nature = typeCharge === "lest" ? "lest" : typeCharge === "assistance" ? "assistance" : "charges fixées";
    morceaux.push(`${nature} ${texte.chargesDirectes} kg${texte.unite === "par-haltere" ? " / haltère" : ""}`);
  }
  return morceaux.join(" · ");
}
