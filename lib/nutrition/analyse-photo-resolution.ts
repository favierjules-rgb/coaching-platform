import {
  arrondirCalories,
  arrondirMacro,
  caloriesDepuisMacros,
  macrosDeLaPortion,
  type AlimentVu,
  type UniteAnalyse,
} from "@/lib/nutrition/analyse-photo-contrat";
import { normaliserPourRecherche } from "@/lib/nutrition/recherche-aliments";

/**
 * ════════════════════════════════════════════════════════════════════════════
 * P3 — RAPPROCHER CE QUE LE MODÈLE A VU DE CE QUE SETH CONNAÎT
 * ════════════════════════════════════════════════════════════════════════════
 * Module PUR : il reçoit les candidats déjà lus en base et décide. Aucune
 * requête ici, donc aucun mock de Supabase dans les tests — les 20 contrôles
 * de P3 lui passent des tableaux et lisent la décision.
 *
 * ⚠️ L'ORDRE DE PRIORITÉ EST UNE RÈGLE MÉTIER, PAS UNE OPTIMISATION :
 *   1. `food_catalog` — correspondance fiable sur la forme normalisée ;
 *   2. `food_aliases` — un autre nom du même aliment ;
 *   3. `food_products` — un produit commercial identifié ;
 *   4. l'estimation du modèle, et seulement si les trois précédentes échouent.
 *
 * ⚠️ LES VALEURS DU CATALOGUE PRIMENT TOUJOURS SUR CELLES DU MODÈLE. Dès
 * qu'un aliment est résolu, ses macros pour 100 viennent de la base : celles
 * du modèle sont écartées, pas moyennées. Un modèle qui annonce 31 g de
 * protéines pour un blanc de poulet que le catalogue donne à 23 g se trompe
 * de 35 %, et c'est le catalogue qui a mesuré.
 */

/** D'où viennent les macros retenues. Liste NOMMÉE. */
export const ORIGINES_RESOLUTION = ["catalogue", "alias", "produit", "estimation"] as const;
export type OrigineResolution = (typeof ORIGINES_RESOLUTION)[number];

const ORIGINES = {
  catalogue: true,
  alias: true,
  produit: true,
  estimation: true,
} satisfies Record<OrigineResolution, true>;

export function estOrigineResolution(valeur: string): valeur is OrigineResolution {
  return Object.prototype.hasOwnProperty.call(ORIGINES, valeur);
}

/**
 * ⚠️ `source_type` NE GAGNE AUCUNE VALEUR. La colonne dit d'où viennent les
 * macros ; la photo est un canal de saisie, tracé par `analysis_id`. Cette
 * table de correspondance est la raison pour laquelle aucune migration de
 * contrainte n'est nécessaire.
 */
export type SourceTypeEntree = "catalog_food" | "product" | "free";

export function sourceTypePour(origine: OrigineResolution): SourceTypeEntree {
  switch (origine) {
    case "catalogue":
    case "alias":
      return "catalog_food";
    case "produit":
      return "product";
    case "estimation":
      return "free";
    default: {
      const jamais: never = origine;
      return jamais;
    }
  }
}

/* ═════════════════════ LES CANDIDATS, TELS QUE LUS ═════════════════════ */

export interface CandidatCatalogue {
  readonly id: string;
  readonly name: string;
  readonly nutritionUnit: string;
  readonly proteinPour100: number;
  readonly glucidePour100: number;
  readonly lipidePour100: number;
  readonly poidsPieceG: number | null;
  /** Renseigné quand la correspondance vient d'un alias et non du nom. */
  readonly viaAlias?: string;
}

export interface CandidatProduit {
  readonly id: string;
  readonly name: string;
  readonly nutritionUnit: string;
  readonly proteinPour100: number;
  readonly glucidePour100: number;
  readonly lipidePour100: number;
}

export interface CandidatsPourAliment {
  readonly parNom: readonly CandidatCatalogue[];
  readonly parAlias: readonly CandidatCatalogue[];
  readonly produits: readonly CandidatProduit[];
}

/* ═════════════════════ LA DÉCISION ═════════════════════ */

/**
 * Une correspondance est FIABLE quand la forme normalisée du libellé vu est
 * exactement celle du candidat.
 *
 * ⚠️ ÉGALITÉ, PAS SIMILARITÉ, ET C'EST MESURÉ : `pg_trgm` n'est pas installée
 * dans ce projet — la migration `20260831090000` le dit explicitement et la
 * recherche existante (`searchCatalogFoods`) fonctionne par `like`. Accepter
 * une correspondance approchée ici reviendrait à inventer une fiabilité que
 * rien ne soutient, et à attribuer les macros d'un aliment à un autre.
 * Une correspondance seulement partielle reste donc NON RÉSOLUE, ce que
 * l'élève peut corriger.
 */
export function correspondanceFiable(libelleVu: string, nomCandidat: string): boolean {
  const vu = normaliserPourRecherche(libelleVu);
  if (vu === "") return false;
  return vu === normaliserPourRecherche(nomCandidat);
}

export interface AlimentResolu {
  readonly libelle: string;
  readonly origine: OrigineResolution;
  readonly sourceType: SourceTypeEntree;
  /** `food_catalog.id` quand `origine` vaut catalogue ou alias, sinon null. */
  readonly foodId: string | null;
  /** `food_products.id` quand `origine` vaut produit, sinon null. */
  readonly productId: string | null;
  readonly quantite: number;
  readonly unite: UniteAnalyse;
  /** Poids réel en g/ml employé pour le calcul, `null` si indéterminable. */
  readonly quantiteEffective: number | null;
  /**
   * ⚠️ LA BASE DE CALCUL, TRANSMISE À L'ÉCRAN — CORRECTION A-P3-08.
   * `pour100` et `grammesParUnite` sont posés une fois ici et ne changent
   * plus. L'écran recalcule donc une quantité corrigée DEPUIS LA BASE, et non
   * par un rapport à la quantité précédente : il n'y a plus de division par
   * une quantité que l'élève vient de vider, donc plus de `Infinity`.
   */
  readonly pour100: {
    readonly proteines: number;
    readonly glucides: number;
    readonly lipides: number;
  };
  /** Grammes ou millilitres pour UNE unité, `null` si indéterminable. */
  readonly grammesParUnite: number | null;
  readonly proteines: number;
  readonly glucides: number;
  readonly lipides: number;
  readonly calories: number;
  /**
   * ⚠️ VRAI DÈS QUE L'ÉLÈVE DOIT REGARDER. Trois cas : le modèle s'est dit
   * incertain, aucune correspondance fiable n'a été trouvée, ou la quantité
   * est en pièces sans poids connu. L'écran en fait un état, pas un détail.
   */
  readonly aVerifier: boolean;
  /**
   * ⚠️ VRAI QUAND PLUSIEURS ALIMENTS PORTAIENT CE NOM. L'écran doit le dire :
   * « plusieurs aliments correspondent » n'est pas « aliment inconnu », et
   * l'élève choisira mieux s'il sait pourquoi on ne tranche pas.
   */
  readonly ambigu: boolean;
  readonly preparation: string;
  readonly ingredients: readonly string[];
}

/**
 * Résout UN aliment vu, contre les candidats déjà lus.
 *
 * ⚠️ UNE PIÈCE SANS POIDS RESTE SANS MACROS. `piece_weight_g` est nullable
 * dans `food_catalog` : sans lui, « 2 pièces » ne se convertit pas en
 * grammes. Plutôt que de deviner, la fonction rend des macros à zéro et
 * `aVerifier: true` — l'élève fournira la quantité. Inventer 100 g par pièce
 * ferait d'un abricot le poids d'une pomme de terre.
 */
export function resoudreAliment(
  vu: AlimentVu,
  candidats: CandidatsPourAliment,
): AlimentResolu {
  /*
   * ⚠️ UN SEUL CANDIDAT, OU AUCUN — CORRECTION A-P3-09, le 09/12/2026.
   *
   * La rédaction précédente employait `.find()` : avec plusieurs candidats de
   * même forme normalisée, elle prenait le PREMIER, dans un ordre que
   * PostgreSQL ne garantit pas, et l'écran affichait « Valeurs du catalogue »
   * — une étiquette de confiance — sur des macros peut-être tirées de l'autre.
   *
   * `food_catalog.slug` étant unique dans l'espace global, la voie par NOM ne
   * peut pas être ambiguë. Mais `food_aliases` n'est unique que sur
   * `(food_id, alias_normalise)` : un même alias peut désigner plusieurs
   * aliments. Et `food_products` n'a aucune contrainte d'unicité de nom.
   *
   * Une pluralité n'est donc PAS tranchée : l'aliment reste non résolu, à
   * vérifier par l'élève, ce qui est exactement le rôle de `aVerifier`.
   */
  const parNom = seulCandidat(
    candidats.parNom.filter((c) => correspondanceFiable(vu.libelle, c.name)),
  );
  const parAlias =
    parNom === undefined
      ? seulCandidat(
          candidats.parAlias.filter(
            (c) => c.viaAlias !== undefined && correspondanceFiable(vu.libelle, c.viaAlias),
          ),
        )
      : undefined;
  const produit =
    parNom === undefined && parAlias === undefined
      ? seulCandidat(candidats.produits.filter((p) => correspondanceFiable(vu.libelle, p.name)))
      : undefined;
  const ambigu =
    parNom === undefined &&
    parAlias === undefined &&
    produit === undefined &&
    aPlusieursCandidats(vu, candidats);

  const retenu = parNom ?? parAlias ?? null;
  const origine: OrigineResolution =
    parNom !== undefined
      ? "catalogue"
      : parAlias !== undefined
        ? "alias"
        : produit !== undefined
          ? "produit"
          : "estimation";

  const pour100 =
    retenu !== null
      ? {
          proteines: retenu.proteinPour100,
          glucides: retenu.glucidePour100,
          lipides: retenu.lipidePour100,
        }
      : produit !== undefined
        ? {
            proteines: produit.proteinPour100,
            glucides: produit.glucidePour100,
            lipides: produit.lipidePour100,
          }
        : {
            proteines: vu.proteinesPour100,
            glucides: vu.glucidesPour100,
            lipides: vu.lipidesPour100,
          };

  const quantiteEffective = quantiteEnGrammesOuMl(vu, retenu);

  const macros =
    quantiteEffective === null
      ? { proteines: 0, glucides: 0, lipides: 0 }
      : macrosDeLaPortion(pour100, quantiteEffective);

  /*
   * ⚠️ MACROS EXACTES ICI, ARRONDI À L'AFFICHAGE — DÉFAUT CORRIGÉ LE
   * 08/12/2026, ATTRAPÉ PAR LE CONTRÔLE P3-26. La première rédaction
   * arrondissait chaque aliment AVANT que `totalDuRepas` ne les somme, ce
   * que l'en-tête de `analyse-photo-contrat.ts` interdit en propres termes
   * (« arrondir à l'affichage, pas au calcul »). Mesure du défaut : dix
   * aliments à 0,04 g de protéines donnaient un total de 0 g au lieu de
   * 0,4 g, chacun ayant été ramené à 0 avant la somme. Les champs portent
   * donc la valeur exacte ; `arrondirMacro` est appliqué par l'affichage et
   * par le total.
   */
  const { proteines, glucides, lipides } = macros;

  return {
    libelle: retenu?.name ?? produit?.name ?? vu.libelle,
    origine,
    sourceType: sourceTypePour(origine),
    foodId: retenu?.id ?? null,
    productId: produit?.id ?? null,
    quantite: vu.quantite,
    unite: vu.unite,
    quantiteEffective,
    pour100,
    grammesParUnite: grammesParUnite(vu, retenu),
    proteines,
    glucides,
    lipides,
    /*
     * ⚠️ CALCULÉES SUR LES MACROS EXACTES, PUIS ARRONDIES. Partir des macros
     * affichées ferait dépendre l'énergie d'un arrondi d'affichage : dix
     * aliments arrondis à 0,05 g près déplaceraient le total de plusieurs
     * kilocalories sans qu'aucune ligne ne paraisse fausse.
     */
    calories: arrondirCalories(caloriesDepuisMacros(proteines, glucides, lipides)),
    aVerifier:
      vu.certitude === "incertaine" ||
      origine === "estimation" ||
      quantiteEffective === null ||
      ambigu,
    ambigu,
    preparation: vu.preparation,
    ingredients: vu.ingredients,
  };
}

/** Un candidat s'il est SEUL, `undefined` s'il n'y en a pas ou s'il y en a plusieurs. */
function seulCandidat<T>(candidats: readonly T[]): T | undefined {
  return candidats.length === 1 ? candidats[0] : undefined;
}

/** Y avait-il plusieurs prétendants, toutes sources confondues ? */
function aPlusieursCandidats(vu: AlimentVu, candidats: CandidatsPourAliment): boolean {
  const n = (liste: readonly { name: string }[]) =>
    liste.filter((c) => correspondanceFiable(vu.libelle, c.name)).length;
  const alias = candidats.parAlias.filter(
    (c) => c.viaAlias !== undefined && correspondanceFiable(vu.libelle, c.viaAlias),
  ).length;
  return n(candidats.parNom) > 1 || alias > 1 || n(candidats.produits) > 1;
}

/**
 * La quantité en g/ml, ou `null` quand elle est indéterminable.
 *
 * `g` et `ml` passent tels quels. `piece` exige `piece_weight_g`, qui
 * n'existe que sur un aliment du catalogue.
 */
/**
 * Combien de grammes ou de millilitres vaut UNE unité de cet aliment.
 *
 * ⚠️ `1` POUR `g` ET `ml`, le poids de la pièce pour `piece`, `null` quand il
 * est inconnu. C'est cette valeur, figée à la résolution, qui permet à l'écran
 * de recalculer sans jamais diviser par la quantité courante.
 */
export function grammesParUnite(
  vu: AlimentVu,
  candidat: CandidatCatalogue | null,
): number | null {
  if (vu.unite === "g" || vu.unite === "ml") return 1;
  const poids = candidat?.poidsPieceG ?? null;
  if (poids === null || poids <= 0) return null;
  return poids;
}

export function quantiteEnGrammesOuMl(
  vu: AlimentVu,
  candidat: CandidatCatalogue | null,
): number | null {
  if (vu.unite === "g" || vu.unite === "ml") return vu.quantite;
  const poids = candidat?.poidsPieceG ?? null;
  if (poids === null || poids <= 0) return null;
  return vu.quantite * poids;
}

/** Le total du repas, somme des aliments résolus. */
export function totalDuRepas(aliments: readonly AlimentResolu[]): {
  readonly proteines: number;
  readonly glucides: number;
  readonly lipides: number;
  readonly calories: number;
} {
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
 * ⚠️ AUCUN ALIMENT N'EST CRÉÉ DANS LE CATALOGUE. Cette fonction n'existe pas
 * par oubli : un aliment non résolu devient une entrée `free`, dont
 * l'instantané vit dans `meal_entries` et nulle part ailleurs. Écrire dans
 * `food_catalog` à partir d'une photo polluerait le catalogue partagé de
 * tous les élèves avec des estimations de modèle.
 */
export const JAMAIS_DE_CREATION_CATALOGUE = true;
