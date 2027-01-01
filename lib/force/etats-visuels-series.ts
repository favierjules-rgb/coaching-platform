/**
 * ÉTATS DES SÉRIES (lot R6) — gris, vert, doré, et la MÊME règle pour la
 * coche, le passage automatique et la validation finale de la séance.
 *
 * Module PUR. Il ne calcule aucune charge et n'enregistre rien. Il part des
 * règles du lot R4 (`etatSerie`, `verifierSerieRealisee` : champs obligatoires
 * selon le mode — pourcentage, RPE, RIR — et le type de charge) et ajoute :
 *
 *   1. une LECTURE STRICTE des valeurs. ⚠️ Mesuré le 01/01/2027 : les règles
 *      R4 ne vérifient que la PRÉSENCE de la charge et des répétitions —
 *      « abc », « 0 », « -5 », « 8-10 » ou « machine 40 » passaient. Décision
 *      du propriétaire (01/01/2027) : validation numérique stricte, identique
 *      pour la coche, le passage automatique et la validation finale
 *      (`motifSerieIncomplete`, appelée aussi par
 *      `construireWorkoutFeedbackPayload`). Aucune conversion, aucune
 *      correction : une saisie illisible est refusée avec son motif.
 *   2. les SÉRIES DORÉES : par unité de charge, la première série terminée
 *      portant la charge la plus exigeante. Décisions du propriétaire :
 *        · poids du corps : aucune série dorée ;
 *        · assistance : la PLUS FAIBLE assistance est dorée (une assistance
 *          n'est jamais lue comme une charge externe positive) ;
 *        · charges totales et par haltère : comparées SÉPARÉMENT — une série
 *          dorée par unité présente, aucune conversion, aucun doublement ;
 *        · égalité dans une même unité : la première série terminée.
 *
 * Lecture d'une charge (alignée sur la détection des records, lot R5) : un
 * nombre de 1 à 4 chiffres, deux décimales au plus (point ou virgule),
 * strictement positif et au plus 1000, suivi ou non de « kg » ; pour une
 * charge externe, aussi « N kg / haltère ».
 * FORMATS HISTORIQUES LÉGITIMES — ceux que l'application écrit elle-même
 * (`chargeEnregistree`, lot R4) et que `parseLoad` lit avec leur sens :
 *   · lest « +10 kg » et assistance « assistance 20 kg », relus sur leur type ;
 *   · sur un exercice sans type de charge (charge externe), « Poids du corps »,
 *     « +10 kg » et « assistance 20 kg » restent valides : ils ont un sens
 *     établi, mais ne sont jamais comparés aux charges externes (pas d'or).
 * Restent refusés : texte libre (« machine 40 », « abc »), fourchettes
 * (« 60-70 kg », « 8-10 »), zéro et valeurs négatives.
 */
import { lireIntensiteRealisee } from "@/lib/force/intensite";
import {
  LIBELLES_SERIE_REFUSEE,
  etatSerie,
  verifierSerieRealisee,
  type ExigencesSerie,
  type MotifSerieRefusee,
  type SerieBrute,
  type TypeCharge,
} from "@/lib/force/prescription";

export type EtatVisuelSerie = "vide" | "incomplete" | "terminee" | "terminee-doree";

const CHARGE_MAX_KG = 1000;
const REPETITIONS_MAX = 999;
const NOMBRE = String.raw`(\d{1,4}(?:[.,]\d{1,2})?)`;
const CHARGE_TOTALE = new RegExp(`^${NOMBRE}\\s*(?:kg)?$`, "i");
const CHARGE_PAR_HALTERE = new RegExp(`^${NOMBRE}\\s*kg\\s*/\\s*halt[eè]re$`, "i");
const REPETITIONS = /^\d{1,3}$/;
/** Formats écrits par l'application, valides sur un exercice à charge externe, jamais comparés. */
const HISTORIQUES_EXTERNE = [
  /^poids du corps$/i,
  new RegExp(`^\\+\\s*${NOMBRE}\\s*kg$`, "i"),
  new RegExp(`^assistance\\s*${NOMBRE}\\s*kg$`, "i"),
] as const;

/** Une charge COMPARABLE : sa valeur et l'unité dans laquelle elle se compare. */
export type ChargeLue =
  | { readonly ok: true; readonly valeurKg: number; readonly unite: "totale" | "par_haltere" }
  | { readonly ok: false };

const PREFIXES = {
  externe: null,
  poids_du_corps: null,
  lest: /^\+\s*/,
  assistance: /^assistance\s*/i,
} as const satisfies Record<TypeCharge, RegExp | null>;

function valeurBornee(brut: string): number | null {
  const valeur = Number(brut.replace(",", "."));
  return valeur > 0 && valeur <= CHARGE_MAX_KG ? valeur : null;
}

/** La charge saisie, lue strictement pour ce type. Au poids du corps : jamais lue. */
export function lireChargeStricte(typeCharge: TypeCharge, brut: string): ChargeLue {
  if (typeCharge === "poids_du_corps") return { ok: false };
  const prefixe = PREFIXES[typeCharge];
  const texte = (prefixe ? brut.trim().replace(prefixe, "") : brut.trim()).trim();
  const totale = texte.match(CHARGE_TOTALE);
  const parHaltere = typeCharge === "externe" ? texte.match(CHARGE_PAR_HALTERE) : null;
  const trouve = totale ?? parHaltere;
  const valeurKg = trouve ? valeurBornee(trouve[1]) : null;
  if (valeurKg === null) return { ok: false };
  return { ok: true, valeurKg, unite: totale ? "totale" : "par_haltere" };
}

/** Charge acceptable pour ce type : comparable, ou format historique légitime (charge externe seulement). */
export function chargeValide(typeCharge: TypeCharge, brut: string): boolean {
  if (typeCharge === "poids_du_corps") return true;
  if (lireChargeStricte(typeCharge, brut).ok) return true;
  if (typeCharge !== "externe") return false;
  const texte = brut.trim();
  return HISTORIQUES_EXTERNE.some((forme) => {
    const trouve = texte.match(forme);
    return trouve !== null && (trouve[1] === undefined || valeurBornee(trouve[1]) !== null);
  });
}

/** Des répétitions réalisées lisibles : un entier de 1 à 999. */
export function repetitionsLisibles(brut: string): boolean {
  const texte = brut.trim();
  return REPETITIONS.test(texte) && Number(texte) >= 1 && Number(texte) <= REPETITIONS_MAX;
}

/* ─── Motif d'une série incomplète : la règle unique ─── */

export type MotifSerieIncomplete = MotifSerieRefusee | "charge-illisible" | "repetitions-illisibles";

export const LIBELLES_SERIE_INCOMPLETE = {
  ...LIBELLES_SERIE_REFUSEE,
  "charge-illisible": "la charge doit être un nombre de kilos (ex. 82,5 ou 24 kg / haltère)",
  "repetitions-illisibles": "les répétitions doivent être un nombre entier (ex. 8)",
} as const satisfies Record<MotifSerieIncomplete, string>;

/**
 * Pourquoi cette série ENTAMÉE n'est pas terminée — `null` si elle l'est.
 * Utilisée par la coche, le passage automatique ET la validation finale :
 * les trois ne peuvent pas diverger.
 */
export function motifSerieIncomplete(exigences: ExigencesSerie, serie: SerieBrute): MotifSerieIncomplete | null {
  const rpe = lireIntensiteRealisee(serie.rpe, "rpe");
  if (!rpe.ok) return "rpe-realise-invalide";
  const rir = lireIntensiteRealisee(serie.rir ?? "", "rir");
  if (!rir.ok) return "rir-realise-invalide";
  const verdict = verifierSerieRealisee(exigences, {
    loadUsed: serie.loadUsed,
    repsDone: serie.repsDone,
    rpe: rpe.valeur,
    rir: rir.valeur,
  });
  if (!verdict.ok) return verdict.motif;
  if (!repetitionsLisibles(serie.repsDone)) return "repetitions-illisibles";
  if (!chargeValide(exigences.typeCharge, serie.loadUsed)) return "charge-illisible";
  return null;
}

function etatStrict(exigences: ExigencesSerie, serie: SerieBrute): "vide" | "incomplete" | "terminee" {
  if (etatSerie(exigences, serie) === "vide") return "vide";
  return motifSerieIncomplete(exigences, serie) === null ? "terminee" : "incomplete";
}

/* ─── Séries dorées ─── */

/**
 * Sens « plus exigeant » par type : plus lourd pour une charge externe ou un
 * lest, MOINS assisté pour une assistance. Poids du corps : aucune
 * comparaison, aucune série dorée.
 */
const SENS_EXIGEANT = {
  externe: 1,
  lest: 1,
  assistance: -1,
  poids_du_corps: null,
} as const satisfies Record<TypeCharge, 1 | -1 | null>;

/** Les états de toutes les séries d'un exercice, dans l'ordre. */
export function etatsVisuelsSeries(exigences: ExigencesSerie, series: readonly SerieBrute[]): EtatVisuelSerie[] {
  const etats: EtatVisuelSerie[] = series.map((serie) => etatStrict(exigences, serie));
  const sens = SENS_EXIGEANT[exigences.typeCharge];
  if (sens === null) return etats;
  // Une meilleure série PAR UNITÉ : les valeurs de deux unités ne se comparent jamais.
  const meilleures = new Map<"totale" | "par_haltere", { readonly position: number; readonly valeur: number }>();
  series.forEach((serie, position) => {
    if (etats[position] !== "terminee") return;
    const lue = lireChargeStricte(exigences.typeCharge, serie.loadUsed);
    if (!lue.ok) return; // format historique non comparable : vert, jamais doré
    const valeur = sens * lue.valeurKg;
    const actuelle = meilleures.get(lue.unite);
    // Strictement plus exigeante : à égalité, la PREMIÈRE série garde l'or.
    if (actuelle === undefined || valeur > actuelle.valeur) meilleures.set(lue.unite, { position, valeur });
  });
  for (const { position } of meilleures.values()) etats[position] = "terminee-doree";
  return etats;
}

/** Toutes les séries terminées (vertes ou dorées) ? Aucune série : non. */
export function exerciceTermineVisuel(exigences: ExigencesSerie, series: readonly SerieBrute[]): boolean {
  return series.length > 0 && series.every((serie) => etatStrict(exigences, serie) === "terminee");
}
