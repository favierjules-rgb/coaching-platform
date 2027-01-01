/**
 * CARDIO — VALEURS PRESCRITES PRÉREMPLIES (lot R6). Module pur.
 *
 * Le cahier des charges R6 : les valeurs prescrites apparaissent directement
 * dans les champs ; l'élève qui a fait la prescription valide sans rien
 * ressaisir ; celui qui a fait autre chose corrige.
 *
 * ⚠️ PRÉREMPLIR N'EST PAS DÉCLARER. Une valeur affichée mais jamais confirmée
 * ne doit pas partir comme une réalisation : un élève qui n'a pas fait le
 * bloc et écrit seulement « pas fait » en commentaire n'a parcouru aucun
 * kilomètre. La règle retenue :
 *   · tant que les MESURES du brouillon (durée, distance, répétitions,
 *     dénivelé) sont vides, les champs MONTRENT la prescription, signalée
 *     comme « prérempli », mais le brouillon reste vide — rien n'est envoyé ;
 *   · cocher « Bloc terminé », ou modifier une mesure, CONFIRME : les mesures
 *     encore vides reçoivent la prescription, puis la modification s'applique.
 * Aucune conversion nouvelle : la prescription passe par `draftFromBlockResult`,
 * la fonction qui rouvre déjà un retour enregistré. Le format enregistré
 * (`realizedFromDraft`, `serializeCardioBlockResult`) n'est pas modifié.
 */
import {
  draftFromBlockResult,
  type CardioBlockDraft,
  type CardioBlockPrescribedSnapshot,
  type CardioBlockResult,
} from "@/lib/cardio-feedback";

/** Les champs de MESURE d'un brouillon, ceux que la prescription peut remplir. */
export const MESURES_CARDIO = ["hours", "minutes", "seconds", "distanceKm", "repetitionsDone", "elevation"] as const;
export type MesureCardio = (typeof MESURES_CARDIO)[number];

/** Les mesures prescrites, au format du brouillon (« 3,3 », « 25 »…). */
export function mesuresPrescrites(prescrit: CardioBlockPrescribedSnapshot): Pick<CardioBlockDraft, MesureCardio> {
  const resultat: CardioBlockResult = {
    version: 2,
    blockId: "",
    order: 0,
    title: "",
    prescribed: prescrit,
    completed: false,
    durationSeconds: prescrit.durationSeconds,
    distanceMeters: prescrit.distanceMeters,
    elevationGainMeters: prescrit.elevationGainMeters,
    repetitionsDone: prescrit.repetitions,
    rpe: null,
    pain: "",
    comment: "",
  };
  const brouillon = draftFromBlockResult(resultat);
  return {
    hours: brouillon.hours,
    minutes: brouillon.minutes,
    seconds: brouillon.seconds,
    distanceKm: brouillon.distanceKm,
    repetitionsDone: brouillon.repetitionsDone,
    elevation: brouillon.elevation,
  };
}

/** Aucune mesure saisie ni confirmée : les champs montrent la prescription, rien n'est envoyé. */
export function mesuresVierges(brouillon: CardioBlockDraft): boolean {
  return MESURES_CARDIO.every((champ) => brouillon[champ].trim() === "");
}

/** Ce que les champs de mesure AFFICHENT : la saisie, ou la prescription tant que tout est vierge. */
export function mesuresAffichees(
  brouillon: CardioBlockDraft,
  prescrit: CardioBlockPrescribedSnapshot,
): { readonly valeurs: Pick<CardioBlockDraft, MesureCardio>; readonly preremplies: boolean } {
  const prescrites = mesuresPrescrites(prescrit);
  const preremplies = mesuresVierges(brouillon) && MESURES_CARDIO.some((champ) => prescrites[champ] !== "");
  if (!preremplies) {
    return {
      valeurs: {
        hours: brouillon.hours,
        minutes: brouillon.minutes,
        seconds: brouillon.seconds,
        distanceKm: brouillon.distanceKm,
        repetitionsDone: brouillon.repetitionsDone,
        elevation: brouillon.elevation,
      },
      preremplies: false,
    };
  }
  return { valeurs: prescrites, preremplies: true };
}

/**
 * Le brouillon après une modification. Si les mesures étaient vierges et que
 * la modification CONFIRME (« Bloc terminé » coché, ou une mesure modifiée),
 * la prescription remplit d'abord les mesures, puis la modification
 * s'applique. Une modification qui ne confirme pas (RPE, douleur,
 * commentaire, « terminé » décoché) laisse les mesures vides.
 */
export function appliquerModificationCardio(
  brouillon: CardioBlockDraft,
  prescrit: CardioBlockPrescribedSnapshot,
  modification: Partial<CardioBlockDraft>,
): CardioBlockDraft {
  const confirme =
    modification.completed === true || MESURES_CARDIO.some((champ) => modification[champ] !== undefined);
  if (!confirme || !mesuresVierges(brouillon)) return { ...brouillon, ...modification };
  return { ...brouillon, ...mesuresPrescrites(prescrit), ...modification };
}

/**
 * Les paramètres PERTINENTS pour ce bloc. Prescrit, ou déjà saisi : affiché.
 * Rien de prescrit du tout (bloc libre) : durée et distance, comme avant.
 */
export function champsCardioPertinents(
  prescrit: CardioBlockPrescribedSnapshot,
  brouillon: CardioBlockDraft,
): { readonly duree: boolean; readonly distance: boolean; readonly repetitions: boolean; readonly denivele: boolean } {
  const rienDePrescrit = prescrit.durationSeconds === null && prescrit.distanceMeters === null;
  const dureeSaisie = brouillon.hours !== "" || brouillon.minutes !== "" || brouillon.seconds !== "";
  return {
    duree: rienDePrescrit || prescrit.durationSeconds !== null || dureeSaisie,
    distance: rienDePrescrit || prescrit.distanceMeters !== null || brouillon.distanceKm !== "",
    repetitions: prescrit.repetitions !== null || brouillon.repetitionsDone !== "",
    denivele: prescrit.elevationGainMeters !== null || brouillon.elevation !== "",
  };
}
