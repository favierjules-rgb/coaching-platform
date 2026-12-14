import {
  arrondirCalories,
  arrondirMacro,
  caloriesDepuisMacros,
  macrosDeLaPortion,
  estCodeEchecAnalyse,
  messageEchecAnalyse,
  type CodeEchecAnalyse,
} from "@/lib/nutrition/analyse-photo-contrat";
import {
  estOrigineResolution,
  type OrigineResolution,
  type SourceTypeEntree,
} from "@/lib/nutrition/analyse-photo-resolution";
import { estCodeVerdictOuverture, type CodeVerdictOuverture } from "@/lib/nutrition/droit-analyse";

/**
 * ════════════════════════════════════════════════════════════════════════════
 * P3 — CE QUE L'ÉCRAN REÇOIT, ET CE QU'IL EN FAIT
 * ════════════════════════════════════════════════════════════════════════════
 * Module PUR, importable par un composant client. Il ne contient ni clé, ni
 * appel au fournisseur : la seule requête qu'il décrit va vers la route SETH,
 * qui parle au fournisseur à sa place.
 *
 * ⚠️ TOUT CE QUI VIENT DU RÉSEAU EST RELU, PAS CRU. La réponse de notre
 * propre route est validée avant usage : une route corrigée un jour sans que
 * l'écran le soit ne doit pas afficher `undefined` dans un journal
 * alimentaire.
 */

/** Un aliment tel que la route le rend, après résolution côté serveur. */
export interface AlimentAnalyse {
  readonly libelle: string;
  readonly origine: OrigineResolution;
  readonly sourceType: SourceTypeEntree;
  readonly foodId: string | null;
  readonly productId: string | null;
  readonly quantite: number;
  readonly unite: "g" | "ml" | "piece";
  readonly quantiteEffective: number | null;
  /** Base de calcul figée par le serveur — correction A-P3-08. */
  readonly pour100: {
    readonly proteines: number;
    readonly glucides: number;
    readonly lipides: number;
  };
  readonly grammesParUnite: number | null;
  readonly proteines: number;
  readonly glucides: number;
  readonly lipides: number;
  readonly calories: number;
  readonly aVerifier: boolean;
  /** Plusieurs aliments portaient ce nom : on n'a pas tranché — A-P3-09. */
  readonly ambigu: boolean;
  readonly preparation: string;
  readonly ingredients: readonly string[];
}

export interface TotalAnalyse {
  readonly proteines: number;
  readonly glucides: number;
  readonly lipides: number;
  readonly calories: number;
}

export type ReponseAnalyse =
  | {
      readonly etat: "analysee";
      readonly analyseId: string;
      readonly aliments: readonly AlimentAnalyse[];
      readonly total: TotalAnalyse;
      readonly incertitudes: readonly string[];
    }
  | { readonly etat: "deja_lancee"; readonly analyseId: string }
  /**
   * ⚠️ ÉTAT PROPRE — CORRECTION A-P3-01. Un appel est parti chez le
   * fournisseur sans réponse exploitable : le repas est bloqué, aucun réessai
   * n'est proposé, et l'élève ne peut pas l'abandonner (décision du
   * 12/12/2026) : seul le serveur la résout, et seulement sur preuve que
   * l'appel n'était pas parti.
   */
  | { readonly etat: "incertaine"; readonly analyseId: string; readonly message: string }
  | { readonly etat: "refusee"; readonly code: CodeVerdictOuverture; readonly message: string }
  | { readonly etat: "echouee"; readonly code: CodeEchecAnalyse; readonly message: string }
  | { readonly etat: "indisponible"; readonly message: string };

/**
 * La clé d'idempotence d'une tentative.
 *
 * ⚠️ UNE CLÉ PAR PHOTO, PAS UNE PAR CLIC — c'est ce qui rend le double clic
 * inoffensif : le second envoi porte la même clé, la base reconnaît la
 * tentative et la route rend 202 sans rappeler le fournisseur. Elle change
 * quand l'élève reprend la photo, puisque c'est alors une autre demande.
 *
 * ⚠️ `crypto.randomUUID` EXISTE SUR SAFARI iOS DEPUIS LA 15.4 ET EXIGE UN
 * CONTEXTE SÉCURISÉ. En développement sur une IP du réseau local, le contexte
 * n'est PAS sécurisé : l'appel lèverait. Le repli n'est donc pas
 * décoratif — sans lui, la fonctionnalité serait intestable hors HTTPS.
 */
export function nouvelleCleIdempotence(): string {
  const aleatoire = globalThis.crypto;
  if (aleatoire !== undefined && typeof aleatoire.randomUUID === "function") {
    try {
      return `photo-${aleatoire.randomUUID()}`;
    } catch {
      // Contexte non sécurisé : on retombe sur le second mécanisme.
    }
  }
  if (aleatoire !== undefined && typeof aleatoire.getRandomValues === "function") {
    const octets = new Uint8Array(16);
    aleatoire.getRandomValues(octets);
    return `photo-${[...octets].map((o) => o.toString(16).padStart(2, "0")).join("")}`;
  }
  // Dernier recours : horloge et compteur. Suffisant pour une clé par photo.
  compteurDeSecours += 1;
  return `photo-${Date.now().toString(36)}-${compteurDeSecours.toString(36)}`;
}

let compteurDeSecours = 0;

/** Le base64 d'un blob, sans le préfixe `data:` que la route refuse. */
export async function base64DuBlob(blob: Blob): Promise<string> {
  const tampon = await blob.arrayBuffer();
  const octets = new Uint8Array(tampon);
  let binaire = "";
  // ⚠️ PAR TRANCHES : `String.fromCharCode(...octets)` sur 900 Kio dépasse la
  // taille maximale d'arguments et lève `RangeError` sur iOS.
  const TRANCHE = 8192;
  for (let i = 0; i < octets.length; i += TRANCHE) {
    binaire += String.fromCharCode(...octets.subarray(i, i + TRANCHE));
  }
  return btoa(binaire);
}

/* ═════════════════════ RELECTURE DE LA RÉPONSE ═════════════════════ */

function estObjet(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === "object";
}

function nombre(v: unknown): number {
  return typeof v === "number" && Number.isFinite(v) ? v : 0;
}

function texte(v: unknown): string {
  return typeof v === "string" ? v : "";
}

function lirePour100(brut: unknown): {
  readonly proteines: number;
  readonly glucides: number;
  readonly lipides: number;
} {
  if (!estObjet(brut)) return { proteines: 0, glucides: 0, lipides: 0 };
  return {
    proteines: nombre(brut.proteines),
    glucides: nombre(brut.glucides),
    lipides: nombre(brut.lipides),
  };
}

/** Relit un aliment rendu par la route. Rend `null` si la forme ne tient pas. */
export function lireAliment(brut: unknown): AlimentAnalyse | null {
  if (!estObjet(brut)) return null;
  const libelle = texte(brut.libelle).trim();
  const origine = texte(brut.origine);
  const unite = texte(brut.unite);
  if (libelle === "" || !estOrigineResolution(origine)) return null;
  if (unite !== "g" && unite !== "ml" && unite !== "piece") return null;
  const sourceType = texte(brut.sourceType);
  if (sourceType !== "catalog_food" && sourceType !== "product" && sourceType !== "free") {
    return null;
  }
  return {
    libelle,
    origine,
    sourceType,
    foodId: typeof brut.foodId === "string" ? brut.foodId : null,
    productId: typeof brut.productId === "string" ? brut.productId : null,
    quantite: nombre(brut.quantite),
    unite,
    quantiteEffective:
      typeof brut.quantiteEffective === "number" && Number.isFinite(brut.quantiteEffective)
        ? brut.quantiteEffective
        : null,
    pour100: lirePour100(brut.pour100),
    grammesParUnite:
      typeof brut.grammesParUnite === "number" &&
      Number.isFinite(brut.grammesParUnite) &&
      brut.grammesParUnite > 0
        ? brut.grammesParUnite
        : null,
    proteines: nombre(brut.proteines),
    glucides: nombre(brut.glucides),
    lipides: nombre(brut.lipides),
    calories: nombre(brut.calories),
    aVerifier: brut.aVerifier === true,
    ambigu: brut.ambigu === true,
    preparation: texte(brut.preparation),
    ingredients: Array.isArray(brut.ingredients) ? brut.ingredients.map(texte) : [],
  };
}

/** Relit la réponse complète, quel que soit le code HTTP. */
export function lireReponseAnalyse(statut: number, brut: unknown): ReponseAnalyse {
  const corps = estObjet(brut) ? brut : {};
  const code = texte(corps.code);

  if (statut === 200 && texte(corps.etat) === "analysee") {
    const analyseId = texte(corps.analyseId);
    const aliments = Array.isArray(corps.aliments)
      ? corps.aliments.map(lireAliment).filter((a): a is AlimentAnalyse => a !== null)
      : [];
    const total = estObjet(corps.total) ? corps.total : {};
    if (analyseId === "") return { etat: "indisponible", message: MESSAGE_GENERIQUE };
    return {
      etat: "analysee",
      analyseId,
      aliments,
      total: {
        proteines: nombre(total.proteines),
        glucides: nombre(total.glucides),
        lipides: nombre(total.lipides),
        calories: nombre(total.calories),
      },
      incertitudes: Array.isArray(corps.incertitudes)
        ? corps.incertitudes.map(texte).filter((s) => s !== "")
        : [],
    };
  }
  if (statut === 202) {
    return { etat: "deja_lancee", analyseId: texte(corps.analyseId) };
  }
  if (texte(corps.etat) === "incertaine") {
    return {
      etat: "incertaine",
      analyseId: texte(corps.analyseId),
      message: texte(corps.error) || MESSAGE_INCERTAIN,
    };
  }
  if (statut === 409 && estCodeVerdictOuverture(code)) {
    return { etat: "refusee", code, message: texte(corps.error) || MESSAGE_GENERIQUE };
  }
  /*
   * ⚠️ LOT 2 (13/12/2026) — la route refuse l'élève non autorisé en 403, AVANT
   * toute ouverture. C'est un refus définitif, pas une indisponibilité : le
   * lire comme `indisponible` inviterait à réessayer une demande qui ne peut
   * pas aboutir.
   */
  if (statut === 403 && code === "non_autorise") {
    return { etat: "refusee", code, message: texte(corps.error) || MESSAGE_GENERIQUE };
  }
  if (estCodeEchecAnalyse(code)) {
    return { etat: "echouee", code, message: messageEchecAnalyse(code) };
  }
  return { etat: "indisponible", message: texte(corps.error) || MESSAGE_GENERIQUE };
}

export const MESSAGE_GENERIQUE = "L'analyse n'a pas abouti. Réessayez.";

export const MESSAGE_INCERTAIN =
  "Une analyse de ce repas est partie sans réponse. Elle a pu être facturée : ce repas ne peut plus être analysé par photo. Ajoutez les aliments à la main.";

/* ═════════════════════ CORRECTION PAR L'ÉLÈVE ═════════════════════ */

/**
 * Recalcule un aliment après correction de sa quantité.
 *
 * ⚠️ LES MACROS POUR 100 SONT RECONSTITUÉES DEPUIS LA PORTION, et c'est la
 * seule information disponible côté écran : la route rend les macros de la
 * portion, pas celles du catalogue. Quand la quantité effective est inconnue
 * (une pièce sans poids), aucun recalcul n'est possible et la correction ne
 * change que la quantité affichée — l'élève devra choisir des grammes.
 */
export function corrigerQuantite(
  aliment: AlimentAnalyse,
  nouvelleQuantite: number,
): AlimentAnalyse {
  /*
   * ⚠️ RECALCUL DEPUIS LA BASE, PLUS AUCUNE DIVISION — CORRECTION A-P3-08.
   *
   * Rédaction précédente : `facteur = nouvelleQuantite / aliment.quantite`.
   * Le champ de saisie étant un `<input type="number">`, le vider donne
   * `Number("") === 0` ; la séquence « vider puis saisir 100 » calculait donc
   * `100 / 0 = Infinity`. L'écran affichait « Infinity kcal » et la validation
   * envoyait soit des macros nulles (`100 / Infinity === 0`), soit un `null`
   * que la RPC refusait — sans que rien ne le signale.
   *
   * La base (`pour100`, `grammesParUnite`) est figée par le serveur à la
   * résolution et ne change jamais. Toute quantité se recalcule donc
   * directement, quelle que soit la suite d'éditions, et une quantité nulle
   * donne proprement des macros nulles au lieu d'un infini.
   */
  const quantite = Number.isFinite(nouvelleQuantite) && nouvelleQuantite > 0 ? nouvelleQuantite : 0;
  const parUnite = aliment.grammesParUnite;
  const quantiteEffective = parUnite === null ? null : quantite * parUnite;
  const macros =
    quantiteEffective === null || quantiteEffective <= 0
      ? { proteines: 0, glucides: 0, lipides: 0 }
      : macrosDeLaPortion(aliment.pour100, quantiteEffective);
  return {
    ...aliment,
    quantite,
    quantiteEffective,
    proteines: macros.proteines,
    glucides: macros.glucides,
    lipides: macros.lipides,
    calories: arrondirCalories(
      caloriesDepuisMacros(macros.proteines, macros.glucides, macros.lipides),
    ),
  };
}

/** Le total d'une liste corrigée. Même règle d'arrondi que côté serveur. */
export function totalCorrige(aliments: readonly AlimentAnalyse[]): TotalAnalyse {
  const proteines = aliments.reduce((s, a) => s + a.proteines, 0);
  const glucides = aliments.reduce((s, a) => s + a.glucides, 0);
  const lipides = aliments.reduce((s, a) => s + a.lipides, 0);
  return {
    proteines: arrondirMacro(proteines),
    glucides: arrondirMacro(glucides),
    lipides: arrondirMacro(lipides),
    calories: arrondirCalories(caloriesDepuisMacros(proteines, glucides, lipides)),
  };
}

/**
 * Les macros POUR 100 d'un aliment, reconstituées pour `ajouter_aliment_manuel`.
 *
 * ⚠️ LA RPC MANUELLE ATTEND DES VALEURS POUR 100 g/ml, pas celles de la
 * portion : `ajouter_aliment_manuel` multiplie elle-même par la quantité.
 * Lui passer les macros de la portion ferait un facteur égal à la quantité
 * divisée par cent — pour 150 g, une erreur de 50 %.
 */
export function macrosPour100(aliment: AlimentAnalyse): {
  readonly proteines: number;
  readonly glucides: number;
  readonly lipides: number;
} | null {
  /*
   * ⚠️ LA BASE EST LUE, PLUS RECONSTITUÉE. La rédaction précédente
   * remontait des macros de la portion vers celles des cent grammes par une
   * division — donc exposée au même zéro que `corrigerQuantite`. Le serveur
   * transmet désormais `pour100` ; il n'y a plus rien à reconstituer.
   */
  const effective = aliment.quantiteEffective;
  if (effective === null || effective <= 0) return null;
  const base = aliment.pour100;
  if (
    !Number.isFinite(base.proteines) ||
    !Number.isFinite(base.glucides) ||
    !Number.isFinite(base.lipides)
  ) {
    return null;
  }
  return base;
}

/**
 * L'aliment peut-il être versé au journal en l'état ?
 *
 * ⚠️ UNE PIÈCE SANS POIDS NE PEUT PAS, et il faut le dire plutôt que d'écrire
 * zéro. `ajouter_aliment_manuel` n'accepte que `g` et `ml` (MANUAL_UNITS), et
 * `meal_entries_quantity_positive` refuse une quantité nulle.
 */
export function versableAuJournal(aliment: AlimentAnalyse): boolean {
  if (aliment.quantite <= 0) return false;
  if (aliment.sourceType === "free") {
    return aliment.quantiteEffective !== null && (aliment.unite === "g" || aliment.unite === "ml");
  }
  return aliment.unite === "g" || aliment.unite === "ml" || aliment.unite === "piece";
}

/* ═════════════════════ LA CHARGE POUR LE JOURNAL ═════════════════════ */

/** Une entrée telle que `enregistrer_analyse_photo` l'attend. */
export interface EntreeJournal {
  readonly source_type: "catalog_food" | "product" | "free";
  readonly food_id?: string;
  readonly product_id?: string;
  readonly label?: string;
  readonly quantity: number;
  readonly unit: string;
  readonly protein_per_100?: number;
  readonly carb_per_100?: number;
  readonly fat_per_100?: number;
}

/**
 * Traduit les aliments corrigés en charge pour la RPC transactionnelle.
 *
 * ⚠️ UN ALIMENT NON VERSABLE FAIT ÉCHOUER TOUTE LA TRADUCTION, et c'est
 * voulu : la RPC écrit tout ou rien, donc l'écran doit refuser AVANT d'appeler
 * plutôt que de laisser la transaction annuler le reste. L'élève corrige, puis
 * valide à nouveau — sans risque de doublon, puisque la RPC est neutre au
 * rejeu.
 *
 * ⚠️ LES MACROS ENVOYÉES SONT CELLES POUR 100, jamais celles de la portion :
 * `ajouter_aliment_manuel` multiplie elle-même par la quantité. Lui passer la
 * portion ferait, pour 150 g, une erreur de 50 %.
 */
export function entreesPourJournal(
  aliments: readonly AlimentAnalyse[],
): { readonly ok: true; readonly entrees: readonly EntreeJournal[] } | {
  readonly ok: false;
  readonly refuses: readonly string[];
} {
  const refuses = aliments.filter((a) => !versableAuJournal(a)).map((a) => a.libelle);
  if (refuses.length > 0) return { ok: false, refuses };

  const entrees: EntreeJournal[] = [];
  for (const a of aliments) {
    if (a.sourceType === "catalog_food" && a.foodId !== null) {
      entrees.push({
        source_type: "catalog_food",
        food_id: a.foodId,
        quantity: a.quantite,
        unit: a.unite,
      });
      continue;
    }
    if (a.sourceType === "product" && a.productId !== null) {
      entrees.push({
        source_type: "product",
        product_id: a.productId,
        quantity: a.quantite,
        unit: a.unite,
      });
      continue;
    }
    const base = macrosPour100(a);
    if (base === null || (a.unite !== "g" && a.unite !== "ml")) {
      return { ok: false, refuses: [a.libelle] };
    }
    entrees.push({
      source_type: "free",
      label: a.libelle,
      quantity: a.quantite,
      unit: a.unite,
      protein_per_100: base.proteines,
      carb_per_100: base.glucides,
      fat_per_100: base.lipides,
    });
  }
  return { ok: true, entrees };
}
