/**
 * CARDIO — RÉALISATION SEGMENT PAR SEGMENT (lot R7). Module pur.
 *
 * Décisions du propriétaire (01/01/2027) :
 *   · chaque segment se corrige : durée, distance quand elle s'applique
 *     (prescrite, ou déjà saisie), RPE facultatif ;
 *   · un fractionné (`repeat_group`) se réalise répétition par répétition,
 *     15 au plus ; chaque récupération prescrite a sa durée réalisée
 *     (facultative), et sa distance seulement si une distance est prescrite ;
 *   · au-delà de 15 répétitions, ou pour un bloc en plusieurs séries, la
 *     saisie reste celle d'avant R7 (totaux) ;
 *   · le dénivelé reste au niveau du bloc ;
 *   · pente, cadence, allure, vitesse, fréquence cardiaque et puissance
 *     restent des consignes : aucune valeur réalisée.
 *
 * ⚠️ PRÉREMPLIR N'EST PAS DÉCLARER (même règle qu'en R6,
 * `lib/cardio-preremplissage.ts`). Tant qu'aucune ligne ne porte de mesure,
 * les champs MONTRENT la prescription mais le brouillon reste vide. « Bloc
 * terminé », ou la correction d'une mesure, CONFIRME : les lignes reçoivent la
 * prescription, puis la correction s'applique.
 *
 * ⚠️ LA PRESCRIPTION N'EST JAMAIS MODIFIÉE. Les lignes sont DÉRIVÉES des
 * segments à chaque rendu ; rien ici n'écrit dans un segment ni dans
 * `training_prescriptions`.
 *
 * Testé dans scripts/tests/cardio-series.mts et cardio-series-render.mts.
 */
import { cardioSegmentTypeLabels, formatDistanceMeters, formatDurationSeconds } from "@/lib/cardio";
import {
  cleSerieCardio,
  seriesRealiseesDepuisBrouillon,
  totauxDesSeries,
  totauxSaisis,
  type CardioBlockDraft,
  type CardioBlockPrescribedSnapshot,
  type CardioSerieBrouillon,
  type PhaseSerieCardio,
} from "@/lib/cardio-feedback";
import { mesuresPrescrites } from "@/lib/cardio-preremplissage";
import type { StudentSessionBlockView } from "@/lib/student-session-blocks";
import type { CardioSegmentType } from "@/types";

/** Décision du propriétaire : saisie détaillée jusqu'à 15 répétitions. */
export const REPETITIONS_DETAILLEES_MAX = 15;

/** Une ligne de réalisation, DÉRIVÉE de la prescription (jamais stockée telle quelle). */
export interface LigneCardioPrescrite {
  readonly cle: string;
  readonly segmentId: string;
  readonly segmentType: CardioSegmentType;
  readonly repetition: number | null;
  readonly phase: PhaseSerieCardio | null;
  readonly ordre: number;
  /** Libellé court, dans la ligne : « Réalisé », « Rép. 3 », « Récup. 3 ». */
  readonly libelle: string;
  /** Libellé complet, pour les lecteurs d'écran et les messages d'erreur. */
  readonly libelleComplet: string;
  readonly dureeSecondes: number | null;
  readonly distanceMetres: number | null;
}

/** Les lignes d'UN segment, pour l'affichage groupé. */
export interface GroupeCardioPrescrit {
  readonly segmentId: string;
  readonly titre: string;
  /** La prescription du segment, en clair : « 10 min », « 15 × 400 m · récup. 1 min 30 s ». */
  readonly resume: string;
  readonly lignes: readonly LigneCardioPrescrite[];
}

export type DetailCardio =
  | { readonly mode: "detaille"; readonly groupes: readonly GroupeCardioPrescrit[]; readonly lignes: readonly LigneCardioPrescrite[] }
  | { readonly mode: "totaux"; readonly message: string | null };

function resumeMesures(duree: number | undefined, distance: number | undefined): string {
  const parties: string[] = [];
  if (duree) parties.push(formatDurationSeconds(duree));
  if (distance) parties.push(formatDistanceMeters(distance));
  return parties.join(" · ");
}

/**
 * Le bloc se saisit-il segment par segment ? Si oui, ses lignes ; sinon, la
 * raison (un message seulement pour le fractionné de plus de 15 répétitions,
 * comme décidé ; le bloc en plusieurs séries garde son écran d'avant R7).
 */
export function detailCardio(block: StudentSessionBlockView): DetailCardio {
  if (block.kind !== "cardio") return { mode: "totaux", message: null };
  if ((block.rounds ?? 1) > 1) return { mode: "totaux", message: null };
  if (block.segments.length === 0) return { mode: "totaux", message: null };

  const segments = [...block.segments].sort((a, b) => a.order - b.order);
  // Même lecture du nombre de répétitions que les totaux prescrits
  // (`cardioPrescribedTotals`) : les deux ne peuvent pas diverger.
  const repetitionsDe = (segment: (typeof segments)[number]) => Math.max(1, segment.repetitions ?? 1);
  const tropLong = segments.find(
    (segment) => segment.segmentType === "repeat_group" && repetitionsDe(segment) > REPETITIONS_DETAILLEES_MAX,
  );
  if (tropLong) {
    return {
      mode: "totaux",
      message:
        `Fractionné de ${repetitionsDe(tropLong)} répétitions : au-delà de ${REPETITIONS_DETAILLEES_MAX}, ` +
        "la saisie répétition par répétition n'est pas proposée. Indique les totaux réalisés ci-dessous.",
    };
  }

  const lignes: LigneCardioPrescrite[] = [];
  const groupes: GroupeCardioPrescrit[] = [];
  for (const segment of segments) {
    const titre = segment.title.trim() || cardioSegmentTypeLabels[segment.segmentType];
    const duree = segment.durationSeconds ?? null;
    const distance = segment.distanceMeters ?? null;
    const lignesDuSegment: LigneCardioPrescrite[] = [];
    if (segment.segmentType === "repeat_group") {
      const repetitions = repetitionsDe(segment);
      const recupDuree = segment.recoveryDurationSeconds ?? null;
      const recupDistance = segment.recoveryDistanceMeters ?? null;
      const avecRecuperation = recupDuree !== null || recupDistance !== null;
      for (let repetition = 1; repetition <= repetitions; repetition += 1) {
        lignesDuSegment.push({
          cle: cleSerieCardio(segment.id, repetition, "effort"),
          segmentId: segment.id, segmentType: segment.segmentType, repetition, phase: "effort",
          ordre: lignes.length + lignesDuSegment.length,
          libelle: `Rép. ${repetition}`,
          libelleComplet: `${titre} — répétition ${repetition}`,
          dureeSecondes: duree, distanceMetres: distance,
        });
        if (avecRecuperation) {
          lignesDuSegment.push({
            cle: cleSerieCardio(segment.id, repetition, "recuperation"),
            segmentId: segment.id, segmentType: segment.segmentType, repetition, phase: "recuperation",
            ordre: lignes.length + lignesDuSegment.length,
            libelle: `Récup. ${repetition}`,
            libelleComplet: `${titre} — récupération ${repetition}`,
            dureeSecondes: recupDuree, distanceMetres: recupDistance,
          });
        }
      }
      const effort = resumeMesures(segment.durationSeconds, segment.distanceMeters);
      const recup = resumeMesures(segment.recoveryDurationSeconds, segment.recoveryDistanceMeters);
      groupes.push({
        segmentId: segment.id,
        titre,
        resume: `${repetitions} × ${effort || "effort"}${recup ? ` · récup. ${recup}` : ""}`,
        lignes: lignesDuSegment,
      });
    } else {
      lignesDuSegment.push({
        cle: cleSerieCardio(segment.id, null, null),
        segmentId: segment.id, segmentType: segment.segmentType, repetition: null, phase: null,
        ordre: lignes.length,
        libelle: "Réalisé",
        libelleComplet: titre,
        dureeSecondes: duree, distanceMetres: distance,
      });
      groupes.push({ segmentId: segment.id, titre, resume: resumeMesures(segment.durationSeconds, segment.distanceMeters), lignes: lignesDuSegment });
    }
    lignes.push(...lignesDuSegment);
  }
  return { mode: "detaille", groupes, lignes };
}

/**
 * Le formulaire montre-t-il les lignes ? Oui pour un bloc détaillable, sauf si
 * l'élève a déjà saisi des TOTAUX (brouillon d'avant R7) : ils restent à
 * l'écran tels quels, rien n'est perdu.
 */
export function modeDetaille(detail: DetailCardio | undefined, brouillon: CardioBlockDraft): detail is Extract<DetailCardio, { mode: "detaille" }> {
  return detail !== undefined && detail.mode === "detaille" && (brouillon.series !== undefined || !totauxSaisis(brouillon));
}

/** Aucune ligne ne porte de mesure (le RPE seul ne déclare aucune mesure). */
export function seriesVierges(brouillon: CardioBlockDraft): boolean {
  return Object.values(brouillon.series ?? {}).every(
    (ligne) => ligne.minutes.trim() === "" && ligne.secondes.trim() === "" && ligne.distanceM.trim() === "",
  );
}

function ligneVide(ligne: LigneCardioPrescrite): CardioSerieBrouillon {
  return {
    segmentId: ligne.segmentId, repetition: ligne.repetition, phase: ligne.phase, ordre: ligne.ordre,
    libelle: ligne.libelleComplet, minutes: "", secondes: "", distanceM: "", rpe: "",
  };
}

/** La prescription d'une ligne au format du brouillon (« 1 », « 30 », « 400 »). */
function lignePrescrite(ligne: LigneCardioPrescrite, rpe: string): CardioSerieBrouillon {
  const duree = ligne.dureeSecondes;
  return {
    ...ligneVide(ligne),
    minutes: duree !== null ? String(Math.floor(duree / 60)) : "",
    secondes: duree !== null && duree % 60 !== 0 ? String(duree % 60) : "",
    distanceM: ligne.distanceMetres !== null ? String(ligne.distanceMetres) : "",
    rpe,
  };
}

/** Toutes les lignes, remplies par la prescription ; les RPE déjà choisis sont gardés. */
function lignesConfirmees(lignes: readonly LigneCardioPrescrite[], existantes: CardioBlockDraft["series"]): Record<string, CardioSerieBrouillon> {
  return Object.fromEntries(lignes.map((ligne) => [ligne.cle, lignePrescrite(ligne, existantes?.[ligne.cle]?.rpe ?? "")]));
}

/** Ce que les lignes AFFICHENT : la saisie, ou la prescription tant que rien n'est confirmé. */
export function seriesAffichees(
  brouillon: CardioBlockDraft,
  lignes: readonly LigneCardioPrescrite[],
): { readonly valeurs: Readonly<Record<string, CardioSerieBrouillon>>; readonly preremplies: boolean } {
  const preremplies =
    seriesVierges(brouillon) && lignes.some((ligne) => ligne.dureeSecondes !== null || ligne.distanceMetres !== null);
  if (preremplies) return { valeurs: lignesConfirmees(lignes, brouillon.series), preremplies };
  return {
    valeurs: Object.fromEntries(lignes.map((ligne) => [ligne.cle, brouillon.series?.[ligne.cle] ?? ligneVide(ligne)])),
    preremplies,
  };
}

/** Le champ distance d'une ligne : prescrit, ou déjà saisi. */
export function distanceApplicable(ligne: LigneCardioPrescrite, affichee: CardioSerieBrouillon | undefined): boolean {
  return ligne.distanceMetres !== null || (affichee?.distanceM.trim() ?? "") !== "";
}

/**
 * Confirmation par le BLOC (« Bloc terminé » coché, ou dénivelé modifié) :
 * lignes encore vierges → remplies par la prescription, dénivelé prescrit
 * compris. Toute autre modification s'applique telle quelle.
 */
export function appliquerModificationBlocDetaille(
  brouillon: CardioBlockDraft,
  prescrit: CardioBlockPrescribedSnapshot,
  lignes: readonly LigneCardioPrescrite[],
  modification: Partial<CardioBlockDraft>,
): CardioBlockDraft {
  const confirme = modification.completed === true || modification.elevation !== undefined;
  if (!confirme || !seriesVierges(brouillon) || brouillon.elevation.trim() !== "") return { ...brouillon, ...modification };
  return {
    ...brouillon,
    series: lignesConfirmees(lignes, brouillon.series),
    elevation: mesuresPrescrites(prescrit).elevation,
    ...modification,
  };
}

/**
 * Correction d'UNE ligne. Corriger une mesure confirme : si rien n'était
 * confirmé, toutes les lignes reçoivent d'abord la prescription (et le
 * dénivelé prescrit), puis la correction s'applique. Le RPE seul ne confirme
 * rien.
 */
export function appliquerModificationLigne(
  brouillon: CardioBlockDraft,
  prescrit: CardioBlockPrescribedSnapshot,
  lignes: readonly LigneCardioPrescrite[],
  cle: string,
  modification: Partial<Pick<CardioSerieBrouillon, "minutes" | "secondes" | "distanceM" | "rpe">>,
): CardioBlockDraft {
  const ligne = lignes.find((candidate) => candidate.cle === cle);
  if (!ligne) return brouillon;
  const confirme = modification.minutes !== undefined || modification.secondes !== undefined || modification.distanceM !== undefined;
  let series = brouillon.series ?? {};
  let elevation = brouillon.elevation;
  if (confirme && seriesVierges(brouillon) && brouillon.elevation.trim() === "") {
    series = lignesConfirmees(lignes, brouillon.series);
    elevation = mesuresPrescrites(prescrit).elevation;
  }
  const actuelle = series[cle] ?? ligneVide(ligne);
  return { ...brouillon, elevation, series: { ...series, [cle]: { ...actuelle, ...modification } } };
}

/** Totaux des valeurs affichées (prévues ou réalisées) ; `null` si une valeur est illisible. */
export function totauxAffiches(valeurs: Readonly<Record<string, CardioSerieBrouillon>>): ReturnType<typeof totauxDesSeries> | null {
  const lues = seriesRealiseesDepuisBrouillon(valeurs);
  return lues.error === null ? totauxDesSeries(lues.series) : null;
}
