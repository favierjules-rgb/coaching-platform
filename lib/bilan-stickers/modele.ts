import type { BilanMusculaire } from "@/lib/bilan-muscles";
import { BODY_ZONES, BODY_ZONE_LABELS, type BodyZone } from "@/lib/muscle-heatmap";
import { formatDureeSeance, formatTonnageSeance, type BilanFinSeance } from "@/lib/session-completion";
import { muscleGroupOrder } from "@/lib/training-metrics";
import type { MuscleGroup } from "@/types";

/**
 * B3 — STICKERS DE BILAN : le MODÈLE, sans une ligne de dessin.
 *
 * Ce fichier ne calcule rien de neuf : il met en forme ce que rendent
 * `construireBilanFinSeance` et `construireBilanMusculaire` (B2). Il est pur
 * — ni DOM, ni canvas — et se teste dans Node (`scripts/tests/bilan-stickers.mts`).
 * Le dessin vit dans `rendu.ts`, qui ne lit que ce modèle.
 */

/* ═══ Format d'export ═══ */

/** Plein écran Instagram Stories, 9:16. */
export const LARGEUR_STICKER = 1080;
export const HAUTEUR_STICKER = 1920;

/**
 * Couleurs des DEUX exports PNG — et d'eux seuls.
 *
 * L'interface de l'app reste noir, blanc et gris (CLAUDE.md). L'orange est
 * une exception validée le 30/11/2026, limitée aux stickers téléchargés.
 *
 * ⚠️ AUCUN ORANGE SETH N'EST DÉFINI DANS LE DÉPÔT (mesuré : `--primary` vaut
 * #111111 / #f5f5f5, aucune teinte orange de marque dans app/globals.css ni
 * dans public/brand/). `#FF6B1A` est une valeur PROVISOIRE, à confirmer par le
 * propriétaire de la marque. Elle n'est écrite qu'ici.
 */
export const COULEURS_STICKER = {
  orange: "#FF6B1A",
  blanc: "#FFFFFF",
  /** Texte secondaire : blanc atténué, jamais un gris plat sur fond translucide. */
  blancAttenue: "rgba(255, 255, 255, 0.68)",
  /** La carte : noir translucide — la photo de l'élève doit se deviner dessous. */
  carte: "rgba(8, 8, 8, 0.62)",
  /** Liseré de la carte, à peine visible : il la détache d'une photo sombre. */
  lisere: "rgba(255, 255, 255, 0.10)",
} as const;

/**
 * PALETTE DE PERSONNALISATION — décision du 30/11/2026 : huit couleurs, au
 * choix de l'élève, qui REMPLACENT l'accent orange dans les deux PNG (et leur
 * aperçu) — jamais ailleurs dans l'app. Blanc, gris et fond ne changent pas.
 * La première est l'orange SETH par défaut : choisir rien = rendu validé.
 */
export const PALETTE_STICKER = [
  { id: "orange-seth", nom: "Orange SETH", hex: "#FF6B1A" },
  { id: "rouge", nom: "Rouge", hex: "#FF3B30" },
  { id: "bleu-electrique", nom: "Bleu électrique", hex: "#3478F6" },
  { id: "bleu-turquoise", nom: "Bleu turquoise", hex: "#00B8D9" },
  { id: "vert", nom: "Vert", hex: "#30B566" },
  { id: "violet", nom: "Violet", hex: "#9657E8" },
  { id: "rose", nom: "Rose", hex: "#F04F9B" },
  { id: "jaune", nom: "Jaune", hex: "#F5C542" },
] as const;
export type IdCouleurSticker = (typeof PALETTE_STICKER)[number]["id"];
export const COULEUR_STICKER_PAR_DEFAUT: IdCouleurSticker = "orange-seth";

// La couleur par défaut EST l'orange des stickers validés : une seule source.
if (PALETTE_STICKER[0].hex !== COULEURS_STICKER.orange) {
  throw new Error("La couleur par défaut de la palette doit être COULEURS_STICKER.orange.");
}

export function estIdCouleurSticker(valeur: unknown): valeur is IdCouleurSticker {
  return PALETTE_STICKER.some((c) => c.id === valeur);
}

/** L'hexadécimal d'une couleur de la palette ; un identifiant inconnu rend l'orange SETH. */
export function hexCouleurSticker(id: string | null | undefined): string {
  return PALETTE_STICKER.find((c) => c.id === id)?.hex ?? COULEURS_STICKER.orange;
}

export const TYPES_STICKER = ["tonnage", "anatomie"] as const;
export type TypeSticker = (typeof TYPES_STICKER)[number];

export const LIBELLES_TYPE_STICKER = {
  tonnage: "Carte tonnage",
  anatomie: "Carte musculaire",
} as const satisfies Record<TypeSticker, string>;

/**
 * DESIGN DU PNG — choisi dans la fenêtre « Partager mon retour ».
 *   - « carte » : le design d'origine, panneau gris translucide (inchangé) ;
 *   - « transparent » : mêmes informations, SANS panneau ; une ombre portée
 *     sous chaque élément le garde lisible posé sur une photo.
 * Le fond du PNG est transparent dans les deux cas (canal alpha réel).
 */
export const DESIGNS_STICKER = ["carte", "transparent"] as const;
export type DesignSticker = (typeof DESIGNS_STICKER)[number];
export const DESIGN_STICKER_PAR_DEFAUT: DesignSticker = "carte";

export const LIBELLES_DESIGN_STICKER = {
  carte: "Avec carte",
  transparent: "Transparent",
} as const satisfies Record<DesignSticker, string>;

export function estDesignSticker(valeur: unknown): valeur is DesignSticker {
  return typeof valeur === "string" && (DESIGNS_STICKER as readonly string[]).includes(valeur);
}

/* ═══ Équivalences de tonnage ═══ */

export const ILLUSTRATIONS_EQUIVALENCE = [
  "piano",
  "girafe",
  "voiture",
  "hippopotame",
  "elephant",
  "t-rex",
  "camion",
  "maison",
  "avion",
  "baleine",
  "terre",
] as const;
export type IllustrationEquivalence = (typeof ILLUSTRATIONS_EQUIVALENCE)[number];

export interface ObjetDeReference {
  illustration: IllustrationEquivalence;
  /** Masse retenue, en kg. */
  masseKg: number;
  /** « un » / « une » → « d'un », « d'une » ; « la » → « de la ». */
  article: "un" | "une" | "la";
  singulier: string;
  pluriel: string;
  /** D'où vient la masse. */
  source: string;
}

const FIXEE_PAR_LE_COACH = "Masse fixée par le propriétaire du projet le 30/11/2026.";

/**
 * LES OBJETS DE COMPARAISON — masses fixées par le propriétaire du projet le
 * 30/11/2026, dans l'ordre croissant. Règle (même date) : un objet ne
 * s'affiche que si la séance a réellement soulevé au moins sa masse.
 *
 * ⚠️ Hippopotame : la masse fournie est une FOURCHETTE (1,6 à 3 t). La borne
 * BASSE est retenue : l'équivalence n'est jamais flatteuse. À confirmer.
 */
export const OBJETS_DE_REFERENCE = {
  piano: { illustration: "piano", masseKg: 300, article: "un", singulier: "piano à queue", pluriel: "pianos à queue", source: FIXEE_PAR_LE_COACH },
  girafe: { illustration: "girafe", masseKg: 1_200, article: "une", singulier: "girafe adulte", pluriel: "girafes adultes", source: FIXEE_PAR_LE_COACH },
  voiture: { illustration: "voiture", masseKg: 1_500, article: "une", singulier: "voiture familiale", pluriel: "voitures familiales", source: FIXEE_PAR_LE_COACH },
  hippopotame: {
    illustration: "hippopotame",
    masseKg: 1_600,
    article: "un",
    singulier: "hippopotame",
    pluriel: "hippopotames",
    source: `${FIXEE_PAR_LE_COACH} Fourchette donnée : 1,6 à 3 t — borne basse retenue.`,
  },
  elephant: { illustration: "elephant", masseKg: 6_000, article: "un", singulier: "éléphant d'Afrique", pluriel: "éléphants d'Afrique", source: FIXEE_PAR_LE_COACH },
  "t-rex": { illustration: "t-rex", masseKg: 8_000, article: "un", singulier: "T-Rex", pluriel: "T-Rex", source: FIXEE_PAR_LE_COACH },
  camion: { illustration: "camion", masseKg: 19_000, article: "un", singulier: "camion en prise de masse", pluriel: "camions en prise de masse", source: FIXEE_PAR_LE_COACH },
  maison: { illustration: "maison", masseKg: 25_000, article: "la", singulier: "maison du coach", pluriel: "maisons du coach", source: `${FIXEE_PAR_LE_COACH} « Environ 25 tonnes ».` },
  avion: { illustration: "avion", masseKg: 42_000, article: "un", singulier: "Airbus A320", pluriel: "Airbus A320", source: FIXEE_PAR_LE_COACH },
  baleine: { illustration: "baleine", masseKg: 150_000, article: "une", singulier: "baleine bleue", pluriel: "baleines bleues", source: FIXEE_PAR_LE_COACH },
} as const satisfies Record<Exclude<IllustrationEquivalence, "terre">, ObjetDeReference>;

/**
 * « AU-DELÀ : PLANÈTE TERRE » — décision du 30/11/2026.
 *
 * ⚠️ La Terre pèse environ 6 × 10^21 tonnes : écrire « l'équivalent de la
 * Terre » serait faux. Au-delà de la baleine bleue, la carte montre donc la
 * Terre avec une phrase qui reste VRAIE (« Plus lourd qu'une baleine
 * bleue »). Formulation à confirmer.
 */
export const PALIER_AU_DELA = {
  illustration: "terre",
  apresKg: OBJETS_DE_REFERENCE.baleine.masseKg,
  phrase: "Plus lourd qu'une baleine bleue",
} as const;

export interface Equivalence {
  illustration: IllustrationEquivalence;
  /** Nombre ENTIER d'objets atteints, arrondi vers le bas. `null` au palier « au-delà ». */
  nombre: number | null;
  phrase: string;
}

/** La phrase, accordée : « d'un », « d'une », « de la », ou « de 2 … ». */
export function phraseEquivalence(objet: ObjetDeReference, nombre: number): string {
  if (nombre !== 1) return `L'équivalent de ${nombre} ${objet.pluriel}`;
  return objet.article === "la" ? `L'équivalent de la ${objet.singulier}` : `L'équivalent d'${objet.article} ${objet.singulier}`;
}

/**
 * L'objet le plus LOURD dont la masse est atteinte, et combien de fois —
 * jusqu'à la baleine bleue incluse. Strictement au-delà : le palier Terre.
 * `null` sous l'objet le plus léger, ou sans tonnage.
 */
export function choisirEquivalence(
  tonnageKg: number | null,
  objets: readonly ObjetDeReference[] = Object.values(OBJETS_DE_REFERENCE),
): Equivalence | null {
  if (tonnageKg === null || !Number.isFinite(tonnageKg) || tonnageKg <= 0) return null;
  if (tonnageKg > PALIER_AU_DELA.apresKg) {
    return { illustration: PALIER_AU_DELA.illustration, nombre: null, phrase: PALIER_AU_DELA.phrase };
  }
  let retenu: ObjetDeReference | null = null;
  for (const objet of objets) {
    if (!(objet.masseKg > 0) || tonnageKg < objet.masseKg) continue;
    if (!retenu || objet.masseKg > retenu.masseKg) retenu = objet;
  }
  if (!retenu) return null;
  const nombre = Math.floor(tonnageKg / retenu.masseKg);
  return { illustration: retenu.illustration, nombre, phrase: phraseEquivalence(retenu, nombre) };
}

/* ═══ Zones anatomiques ═══ */

/**
 * Les 15 groupes reconnus et les 12 zones dessinées : la correspondance
 * EXPLICITE, vérifiée par le compilateur.
 *
 * Les 12 zones portent le même nom que leur groupe. Les trois autres
 * (`cardio`, `full-body`, `autre`) ne désignent aucun muscle précis : `null`,
 * donc jamais colorés.
 */
export const ZONE_DU_GROUPE = {
  pectoraux: "pectoraux",
  dos: "dos",
  "épaules": "épaules",
  biceps: "biceps",
  triceps: "triceps",
  quadriceps: "quadriceps",
  ischios: "ischios",
  fessiers: "fessiers",
  mollets: "mollets",
  abdos: "abdos",
  lombaires: "lombaires",
  "avant-bras": "avant-bras",
  cardio: null,
  "full-body": null,
  autre: null,
} as const satisfies Record<MuscleGroup, BodyZone | null>;

// Contrôle croisé à l'exécution : la liste ordonnée des groupes et celle des
// zones n'ont pas divergé de la table ci-dessus.
if (muscleGroupOrder.length !== Object.keys(ZONE_DU_GROUPE).length) {
  throw new Error("La taxonomie musculaire a changé : mettre à jour ZONE_DU_GROUPE.");
}

/* ═══ Le modèle d'un sticker ═══ */

export interface StatistiqueSticker {
  libelle: string;
  valeur: string;
}

export interface ModeleSticker {
  /** Nom de séance, tel que l'élève le connaît. Jamais vide (repli explicite). */
  nomSeance: string;
  /** « 4,3 t », « 860 kg » — `null` si rien n'est chiffrable. */
  tonnage: string | null;
  /** Le total est un PLANCHER : la carte dit « minimum ». */
  tonnagePartiel: boolean;
  tonnageKg: number | null;
  /** « 1 h 08 » — `null` si non renseignée. */
  duree: string | null;
  /** Au plus trois libellés (`NOMBRE_DOMINANTS`), du plus au moins sollicité. */
  dominants: string[];
  /**
   * Les mêmes muscles dominants, avec leurs SÉRIES (règle définitive du
   * 01/12/2026) : 1 par série réalisée où le muscle est PRINCIPAL, rien où il
   * est secondaire (une série de rowing = 1 dos, 0 biceps). Affichée sans
   * arrondi par `nombreSeriesAffiche`.
   */
  dominantsSeries: { libelle: string; series: number }[];
  /** Les zones à colorer : uniquement celles que B2 a localisées. */
  zonesSollicitees: BodyZone[];
  /** Le classement musculaire repose sur des données incomplètes. */
  musclesPartiels: boolean;
  equivalence: Equivalence | null;
}

export const NOM_SEANCE_PAR_DEFAUT = "Séance de musculation";

export function construireModeleSticker(input: {
  nomSeance: string | null | undefined;
  bilan: BilanFinSeance;
  muscles: BilanMusculaire;
  objets?: readonly ObjetDeReference[];
}): ModeleSticker {
  const { bilan, muscles } = input;
  const nom = (input.nomSeance ?? "").replace(/\s+/g, " ").trim();
  // L'ordre de BODY_ZONES est fixe : deux rendus du même bilan sont identiques.
  const sollicitees = new Set(muscles.zones.filter((z) => z.series > 0).map((z) => z.zone));
  return {
    nomSeance: nom || NOM_SEANCE_PAR_DEFAUT,
    tonnage: formatTonnageSeance(bilan.tonnageKg),
    tonnagePartiel: bilan.tonnagePartiel,
    tonnageKg: bilan.tonnageKg,
    duree: formatDureeSeance(bilan.dureeMinutes),
    dominants: muscles.dominants.map((zone) => BODY_ZONE_LABELS[zone]),
    dominantsSeries: muscles.dominants.map((zone) => ({
      libelle: BODY_ZONE_LABELS[zone],
      series: muscles.zones.find((z) => z.zone === zone)?.series ?? 0,
    })),
    zonesSollicitees: BODY_ZONES.filter((zone) => sollicitees.has(zone)),
    musclesPartiels: muscles.partiel,
    equivalence: choisirEquivalence(bilan.tonnageKg, input.objets),
  };
}

/**
 * Sépare « 4,3 t » en nombre et unité, pour dessiner l'unité en orange.
 * Le texte vient de `formatTonnageSeance` : toujours « <nombre> <unité> ».
 */
export function decouperTonnage(tonnage: string): { nombre: string; unite: string } {
  const espace = tonnage.lastIndexOf(" ");
  return espace < 0 ? { nombre: tonnage, unite: "" } : { nombre: tonnage.slice(0, espace), unite: tonnage.slice(espace + 1) };
}

/** Les statistiques de la ligne du bas — une valeur absente n'a pas de case. */
export function statistiquesSticker(modele: ModeleSticker, type: TypeSticker): StatistiqueSticker[] {
  const stats: StatistiqueSticker[] = [];
  if (type === "anatomie" && modele.tonnage) {
    stats.push({ libelle: modele.tonnagePartiel ? "Tonnage min." : "Tonnage", valeur: modele.tonnage });
  }
  if (modele.duree) stats.push({ libelle: "Durée", valeur: modele.duree });
  return stats;
}

/**
 * L'AFFICHAGE d'un nombre de séries — la seule règle, partagée par
 * `formaterSeries` et `ligneMusclesDominants`.
 *
 * AUCUN ARRONDI (décision du 01/12/2026) : 6 → « 6 », 1,5 → « 1,5 »,
 * 7,25 → « 7,25 ». Virgule décimale française. Le moteur actuel ne produit
 * que des entiers ; une décimale éventuelle est montrée, jamais ramenée à
 * l'entier voisin.
 *
 * ⚠️ Deux décimales au plus : seulement pour ne pas afficher le bruit des
 * flottants (mesuré : 0,1 + 0,2 s'écrirait « 0,30000000000000004 »).
 */
export function nombreSeriesAffiche(series: number): string {
  if (!(series > 0)) return "0";
  return series.toLocaleString("fr-FR", { useGrouping: false, maximumFractionDigits: 2 });
}

/** « 12 séries », « 1 série », « 1,5 série » (singulier en dessous de 2). */
export function formaterSeries(series: number): string {
  const nombre = nombreSeriesAffiche(series);
  return series < 2 ? `${nombre} série` : `${nombre} séries`;
}

/** Un muscle de la ligne compacte : le nombre, puis le nom. */
export interface SegmentMuscle {
  nombre: string;
  nom: string;
}

/**
 * LA LIGNE COMPACTE DES MUSCLES DOMINANTS — « 5 Dos / 6 Triceps ».
 * Nombre avant le nom, aucun mot « série », séparateur « / ». Décision du
 * 30/11/2026 (B6) : même présentation sur les deux cartes.
 */
export const SEPARATEUR_MUSCLES = " / ";

export function segmentsMuscles(dominants: readonly { libelle: string; series: number }[]): SegmentMuscle[] {
  return dominants.map((m) => ({ nombre: nombreSeriesAffiche(m.series), nom: m.libelle }));
}

export function ligneMusclesDominants(dominants: readonly { libelle: string; series: number }[]): string {
  return segmentsMuscles(dominants)
    .map((s) => `${s.nombre} ${s.nom}`)
    .join(SEPARATEUR_MUSCLES);
}
