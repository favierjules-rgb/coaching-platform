import {
  lireReponseAnalyse,
  type AlimentAnalyse,
} from "@/lib/nutrition/analyse-photo-client";
import type { StatutAnalyse } from "@/lib/nutrition/droit-analyse";

/**
 * ════════════════════════════════════════════════════════════════════════════
 * PHOTO REPAS IA — CORRECTION B-04 : L'ÉTAT D'ANALYSE D'UN REPAS, VU DE L'ÉCRAN
 * ════════════════════════════════════════════════════════════════════════════
 * Module PUR, sans réseau, importable par un composant client.
 *
 * ⚠️ DÉFAUT MESURÉ AVANT CETTE CORRECTION (audit final du 09/12/2026) : la
 * propriété `analyseDejaFaite` traversait `ConsumedMealSection`,
 * `StudentMealCard` et `AnalysePhotoSheet`, mais aucun appelant ne la
 * fournissait — elle valait donc toujours `false`. `lireAnalyseActive`
 * n'avait qu'une occurrence dans le dépôt : sa propre définition. L'écran
 * affichait « Lancer l'analyse » sur un repas déjà analysé, en cours
 * d'analyse ou bloqué par une tentative incertaine. Seule la base refusait.
 *
 * ⚠️ CE MODULE NE DÉCIDE D'AUCUN DROIT. Le droit reste dans
 * `ouvrir_analyse_photo`, sous verrou. Ce module traduit ce que la base dit
 * d'un repas en ce que l'écran a le droit d'afficher — et, au moindre doute,
 * il interdit l'affichage du bouton de lancement plutôt que de le permettre.
 */

/** Une ligne de `meal_photo_analyses`, telle que la RLS la laisse lire. */
export interface LigneAnalysePhoto {
  readonly id: string;
  readonly consumedMealId: string;
  readonly statut: StatutAnalyse;
  readonly errorCode: string | null;
  readonly result: unknown;
  readonly creeeLe: string;
  /** L'appel a-t-il pu partir ? Seul `false` prouve qu'il n'est pas parti. */
  readonly appelEmis: boolean;
}

/** Ce qu'une analyse réussie a produit, relu depuis la colonne `result`. */
export interface ResultatEnregistre {
  readonly aliments: readonly AlimentAnalyse[];
  readonly incertitudes: readonly string[];
}

/**
 * L'état d'analyse d'un repas. Liste NOMMÉE : un état ajouté sans traiter
 * chaque `switch` ne compile pas.
 *
 *   · `aucune`    — aucune tentative : le lancement est permis ;
 *   · `failed`    — la dernière tentative a échoué de façon CERTAINE, rien
 *                   n'a été facturé : le lancement est permis ;
 *   · `running`   — une tentative est en cours, soit lue en base
 *                   (`analyseId` connu), soit lancée depuis cet écran et pas
 *                   encore confirmée (`analyseId` nul) ;
 *   · `succeeded` — une analyse a réussi. `enregistree` dit si ses aliments
 *                   sont déjà au journal (une ligne `meal_entries` porte son
 *                   `analysis_id`) ;
 *   · `uncertain` — l'appel est parti sans réponse exploitable : le repas est
 *                   bloqué. (Rédaction antérieure : « jusqu'à l'abandon
 *                   explicite par l'élève » — périmée depuis le 12/12/2026 :
 *                   seul le serveur le libère, sur preuve `appel_emis = false`,
 *                   et une tentative marquée reste bloquée définitivement.) ;
 *   · `inconnu`   — l'état n'a pas pu être lu. ⚠️ FERMÉ PAR DÉFAUT : on
 *                   n'affiche pas de bouton qu'on ne sait pas légitime.
 */
export type EtatAnalyseRepas =
  | { readonly statut: "aucune" }
  | { readonly statut: "failed"; readonly analyseId: string; readonly errorCode: string | null }
  | { readonly statut: "running"; readonly analyseId: string | null }
  | {
      readonly statut: "succeeded";
      readonly analyseId: string;
      readonly enregistree: boolean;
      readonly resultat: ResultatEnregistre | null;
    }
  /**
   * ⚠️ `appelEmis` DÉCIDE DE CE QUE L'ÉCRAN PROPOSE (12/12/2026) : à `false`,
   * une vérification serveur peut libérer le repas ; à `true`, rien ne le
   * peut, et l'écran le dit. Dans les deux cas, AUCUN lancement.
   */
  | { readonly statut: "uncertain"; readonly analyseId: string; readonly appelEmis: boolean }
  | { readonly statut: "inconnu" };

export const ETAT_INCONNU: EtatAnalyseRepas = Object.freeze({ statut: "inconnu" });
export const ETAT_AUCUNE: EtatAnalyseRepas = Object.freeze({ statut: "aucune" });

/** Les statuts qui OCCUPENT un repas — miroir de l'index partiel P3b. */
const STATUT_OCCUPE = {
  running: true,
  succeeded: true,
  uncertain: true,
  failed: false,
} as const satisfies Record<StatutAnalyse, boolean>;

/**
 * Relit la colonne `result` d'une analyse réussie.
 *
 * ⚠️ MÊME LECTEUR QUE LA RÉPONSE DE LA ROUTE, ET C'EST VOULU : la route écrit
 * `{ aliments, total, incertitudes }` dans `result` et rend ces mêmes clés à
 * l'écran. Relire l'une avec le lecteur de l'autre garantit qu'un résultat
 * rouvert plus tard s'affiche exactement comme il s'est affiché la première
 * fois — et qu'une colonne altérée est refusée, pas devinée.
 */
export function lireResultatEnregistre(
  analyseId: string,
  result: unknown,
): ResultatEnregistre | null {
  if (result === null || typeof result !== "object" || Array.isArray(result)) return null;
  const relu = lireReponseAnalyse(200, {
    ...(result as Record<string, unknown>),
    etat: "analysee",
    analyseId,
  });
  if (relu.etat !== "analysee") return null;
  return { aliments: relu.aliments, incertitudes: relu.incertitudes };
}

/**
 * L'état d'UN repas, à partir de TOUTES ses tentatives.
 *
 * ⚠️ UNE TENTATIVE QUI OCCUPE LE REPAS L'EMPORTE TOUJOURS sur un échec plus
 * récent. L'index partiel garantit qu'il y en a au plus une ; si la base en
 * rendait deux malgré tout, l'état serait incohérent et on le dit
 * (`inconnu`) plutôt que d'en choisir une au hasard.
 */
export function etatDepuisLignes(
  lignes: readonly LigneAnalysePhoto[],
  analysesEnregistrees: ReadonlySet<string>,
): EtatAnalyseRepas {
  const occupantes = lignes.filter((l) => STATUT_OCCUPE[l.statut]);
  if (occupantes.length > 1) return ETAT_INCONNU;
  const occupante = occupantes[0];
  if (occupante !== undefined) {
    switch (occupante.statut) {
      case "running":
        return { statut: "running", analyseId: occupante.id };
      case "succeeded":
        return {
          statut: "succeeded",
          analyseId: occupante.id,
          enregistree: analysesEnregistrees.has(occupante.id),
          resultat: lireResultatEnregistre(occupante.id, occupante.result),
        };
      case "uncertain":
        return { statut: "uncertain", analyseId: occupante.id, appelEmis: occupante.appelEmis };
      case "failed":
        // Inatteignable : `failed` n'occupe pas le repas. Le compilateur
        // l'exige malgré tout, et on reste fermé par défaut.
        return ETAT_INCONNU;
      default: {
        const jamais: never = occupante.statut;
        return jamais;
      }
    }
  }
  const echecs = lignes
    .filter((l) => l.statut === "failed")
    .sort((a, b) => (a.creeeLe < b.creeeLe ? 1 : a.creeeLe > b.creeeLe ? -1 : 0));
  const dernier = echecs[0];
  if (dernier !== undefined) {
    return { statut: "failed", analyseId: dernier.id, errorCode: dernier.errorCode };
  }
  return ETAT_AUCUNE;
}

/**
 * Les états de tous les repas lus.
 *
 * ⚠️ SEULS LES REPAS EFFECTIVEMENT INTERROGÉS REÇOIVENT UN ÉTAT. Un repas
 * absent de `repasLus` n'est pas « sans analyse » : il n'a pas été demandé.
 * `etatPour` le rendra `inconnu`.
 */
export function etatsParRepas(
  repasLus: readonly string[],
  lignes: readonly LigneAnalysePhoto[],
  analysesEnregistrees: ReadonlySet<string>,
): ReadonlyMap<string, EtatAnalyseRepas> {
  const parRepas = new Map<string, LigneAnalysePhoto[]>();
  for (const id of repasLus) parRepas.set(id, []);
  for (const ligne of lignes) parRepas.get(ligne.consumedMealId)?.push(ligne);
  const etats = new Map<string, EtatAnalyseRepas>();
  for (const [id, siennes] of parRepas) etats.set(id, etatDepuisLignes(siennes, analysesEnregistrees));
  return etats;
}

/**
 * L'état d'un repas pour l'écran, en tenant compte des lancements locaux.
 *
 * ⚠️ UN LANCEMENT LOCAL L'EMPORTE SUR LA BASE, ET SEULEMENT DANS UN SENS. Entre
 * l'appui sur « Lancer » et la relecture qui suit la réponse, la base peut
 * encore dire `aucune` ou `failed` (la ligne n'est pas encore écrite) : sans
 * ce verrou, refermer puis rouvrir la feuille pendant l'appel ferait
 * réapparaître le bouton. Le verrou ne fait que RETIRER un droit d'affichage,
 * il n'en accorde jamais.
 */
export function etatPour(
  etats: ReadonlyMap<string, EtatAnalyseRepas> | null,
  lancementsLocaux: ReadonlySet<string>,
  consumedMealId: string,
): EtatAnalyseRepas {
  if (lancementsLocaux.has(consumedMealId)) return { statut: "running", analyseId: null };
  if (etats === null) return ETAT_INCONNU;
  return etats.get(consumedMealId) ?? ETAT_INCONNU;
}

/**
 * L'écran peut-il proposer de LANCER une analyse sur ce repas ?
 *
 * ⚠️ VRAI DANS DEUX CAS SEULEMENT : aucune tentative, ou un échec CERTAIN.
 * C'est la règle « une nouvelle tentative uniquement après un échec certain ».
 */
export function lancementAutorise(etat: EtatAnalyseRepas): boolean {
  switch (etat.statut) {
    case "aucune":
    case "failed":
      return true;
    case "running":
    case "succeeded":
    case "uncertain":
    case "inconnu":
      return false;
    default: {
      const jamais: never = etat;
      return jamais;
    }
  }
}

/** Les étapes de la feuille d'analyse. Liste NOMMÉE, partagée avec l'écran. */
export type EtapeAnalyse =
  | "prete"
  | "en_cours"
  | "resultat"
  | "echec"
  | "refus"
  | "incertaine"
  | "attente"
  | "deja_enregistree"
  | "etat_inconnu";

/**
 * L'étape à laquelle la feuille S'OUVRE, déduite de la base.
 *
 * ⚠️ C'EST CETTE FONCTION QUI REND LE REMONTAGE INOFFENSIF : la feuille ne
 * garde aucune mémoire d'un montage à l'autre, elle repart de l'état lu. Un
 * repas analysé rouvre sur son résultat, un repas en cours sur l'attente, un
 * repas incertain sur l'écran incertain (vérification serveur si l'appel
 * n'est pas marqué, état définitif sinon ; l'abandon par l'élève n'existe plus
 * depuis le 12/12/2026) — jamais sur « Lancer l'analyse ».
 */
export function etapeInitiale(etat: EtatAnalyseRepas): EtapeAnalyse {
  switch (etat.statut) {
    case "aucune":
    case "failed":
      return "prete";
    case "running":
      return "attente";
    case "succeeded":
      return !etat.enregistree && etat.resultat !== null ? "resultat" : "deja_enregistree";
    case "uncertain":
      return "incertaine";
    case "inconnu":
      return "etat_inconnu";
    default: {
      const jamais: never = etat;
      return jamais;
    }
  }
}

/** L'identifiant de la tentative à retenir à l'ouverture, s'il y en a une. */
export function analyseIdInitial(etat: EtatAnalyseRepas): string | null {
  switch (etat.statut) {
    case "succeeded":
    case "uncertain":
      return etat.analyseId;
    case "running":
      return etat.analyseId;
    case "aucune":
    case "failed":
    case "inconnu":
      return null;
    default: {
      const jamais: never = etat;
      return jamais;
    }
  }
}

/**
 * Ce que l'écran reçoit pour suivre l'analyse photo d'un repas — B-04.
 *
 * ⚠️ QUATRE FONCTIONS, AUCUNE VALEUR FIGÉE. `etat` est interrogée au rendu
 * avec l'identifiant du conteneur, qui peut naître pendant l'ouverture de la
 * feuille : une valeur passée d'avance serait celle d'avant sa création.
 */
export interface SuiviAnalysePhoto {
  readonly etat: (consumedMealId: string) => EtatAnalyseRepas;
  readonly debuter: (consumedMealId: string) => void;
  readonly terminer: (consumedMealId: string) => Promise<EtatAnalyseRepas>;
  readonly actualiser: (consumedMealId: string) => Promise<EtatAnalyseRepas>;
  /**
   * LOT 2 (13/12/2026) — l'élève a-t-il accès à Photo IA ? Sans accès, le
   * bouton « Photographier mon repas » n'est pas affiché. AFFICHAGE
   * SEULEMENT : la route (403) et la base (`non_autorise`) protègent.
   */
  readonly accesAutorise: boolean;
}

/** Le bouton photo n'existe que si un suivi est fourni ET que l'accès est accordé. */
export function boutonPhotoVisible(suivi: SuiviAnalysePhoto | undefined): boolean {
  return suivi !== undefined && suivi.accesAutorise === true;
}

/** L'état d'un repas quand aucun suivi n'est fourni : FERMÉ. */
export function etatSelonSuivi(
  suivi: SuiviAnalysePhoto | undefined,
  consumedMealId: string | null,
): EtatAnalyseRepas {
  if (suivi === undefined || consumedMealId === null) return ETAT_INCONNU;
  return suivi.etat(consumedMealId);
}

/** Relit et lève le verrou ; sans suivi, l'état reste FERMÉ. */
export function terminerSelon(
  suivi: SuiviAnalysePhoto | undefined,
  consumedMealId: string,
): Promise<EtatAnalyseRepas> {
  return suivi === undefined ? Promise.resolve(ETAT_INCONNU) : suivi.terminer(consumedMealId);
}

/** Relit sans toucher au verrou ; sans suivi, l'état reste FERMÉ. */
export function actualiserSelon(
  suivi: SuiviAnalysePhoto | undefined,
  consumedMealId: string,
): Promise<EtatAnalyseRepas> {
  return suivi === undefined ? Promise.resolve(ETAT_INCONNU) : suivi.actualiser(consumedMealId);
}
