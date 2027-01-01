import { useState } from "react";
import { Check, Crown, PlayCircle } from "lucide-react";

import { VideoPlayerModal } from "@/components/shared/VideoPlayerModal";
import {
  ExerciseSubstitutionPicker,
  type ChargeurRemplacants,
} from "@/components/student/ExerciseSubstitutionPicker";
import { formaterDuree } from "@/lib/duree";
import {
  ExerciseVideoField,
  type DeposeurVideo,
  type ResolveurUrlVideo,
} from "@/components/student/ExerciseVideoField";
import {
  comparerALaReference,
  conseilSerieSuivante,
  formaterChargeUtilisateur,
  formaterEcartReps,
  libelleCharge,
  libelleConseilSerieSuivante,
  libelleEcartCharge,
  libelleEcartReps,
  texteEcartCharge,
  type ContexteComparaison,
  type Indicateurs,
} from "@/lib/indicateurs-progression";
import {
  formatPreviousSetLabel,
  resolveSetPlaceholders,
  type PreviousExercisePerf,
} from "@/lib/previous-performance";
import { LIBELLES_TYPE_CHARGE } from "@/lib/force/prescription";
import type { EtatVisuelSerie } from "@/lib/force/etats-visuels-series";
import { enonceSerie, type PrescriptionExerciceAffichee } from "@/lib/force/prescription-seance";
import { formatRpeFr } from "@/lib/rpe";
import { videoLisible } from "@/lib/video/source";
import type { Exercise, ExerciseFeedback, ExerciseSubstituteOption } from "@/types";

interface ExerciseFeedbackCardProps {
  exercise: Exercise;
  index: number;
  feedback: ExerciseFeedback;
  /**
   * Dernière performance passée du même exercice
   * (feat/student-previous-set-performance) — repères VISUELS uniquement :
   * ligne « Dernières perfs » + placeholders. Jamais écrite dans l'état du
   * formulaire ni dans le payload. Optionnelle : null/absente = aucun repère.
   */
  previous?: PreviousExercisePerf | null;
  /**
   * Indicateurs de progression automatique de CET exercice, déjà calculés
   * par le moteur du lot A (voir lib/indicateurs-progression.ts).
   *
   * ⚠️ LA CARTE NE CALCULE RIEN. Elle reçoit la recommandation et la
   * référence, elle les affiche. Aucune règle de charge, aucune borne de
   * plage, aucun incrément ne doit apparaître dans ce fichier.
   *
   * `null`/absente = aucun indicateur : progression désactivée, plage
   * prescrite ambiguë, ou pas de référence à l'occurrence précédente. Le
   * formulaire reste alors EXACTEMENT celui d'avant ce chantier.
   */
  indicateurs?: Indicateurs | null;
  /**
   * CONTEXTE DE COMPARAISON IMMÉDIATE — indépendant du réglage ON/OFF.
   *
   * ⚠️ CE N'EST PAS `indicateurs`, ET LA DIFFÉRENCE EST LE LOT 2. `indicateurs`
   * porte la RECOMMANDATION (que prescrire la prochaine fois), et n'existe que
   * si la progression automatique est activée. `comparaison` porte la
   * COMPARAISON (ce que cette série vaut face à la référence) : elle s'affiche
   * même progression désactivée, parce qu'un écart de charge constaté n'est pas
   * une recommandation.
   *
   * `null`/absente = aucune comparaison : plage prescrite inexploitable, ou
   * appelant qui n'a rien à voir avec la progression (récapitulatif, démo).
   */
  comparaison?: ContexteComparaison | null;
  /**
   * Option B : le RPE se saisit PAR SÉRIE (champ `rpe` de chaque ligne).
   * L'ancien sélecteur RPE d'exercice a été retiré — le RPE global
   * historique n'est plus une saisie, seulement une mention honnête.
   */
  onSetChange: (
    setNumber: number,
    field: "loadUsed" | "repsDone" | "rpe" | "rir",
    value: string,
  ) => void;
  /**
   * PRESCRIPTION D'INTENSITÉ (lot R4), déjà formulée par
   * `prescriptionAffichee` (lib/force/prescription-seance.ts).
   *
   * ⚠️ LA CARTE NE CALCULE TOUJOURS RIEN : elle reçoit des textes. `null` ou
   * absente = exercice sans prescription structurée, et la carte est alors
   * exactement celle d'avant le lot R4.
   */
  prescriptionForce?: PrescriptionExerciceAffichee | null;
  /**
   * ÉTAT VISUEL de chaque série (lots R4 et R6), dans l'ordre de
   * `feedback.sets`, déjà déduit de la saisie par `etatsVisuelsSeries` :
   * gris tant que la série n'est pas complète et lisible, vert une fois
   * terminée, doré pour la première série terminée à la charge la plus lourde.
   * Aucune validation manuelle. Absent : aucun indicateur (récapitulatif,
   * démonstration).
   */
  etatsSeries?: readonly EtatVisuelSerie[] | null;
  /**
   * Lot R6 — POURQUOI une série entamée reste grise, dans l'ordre de
   * `feedback.sets` (`LIBELLES_SERIE_INCOMPLETE`, même règle que la
   * validation finale). Affiché sous la série, masqué tant que l'élève y
   * saisit encore. Absent : aucun message.
   */
  motifsSeries?: readonly (string | null)[] | null;
  onCommentChange: (value: string) => void;
  /**
   * Remplacement (F3) : SEULS le nom affiché et la vidéo changent. La
   * prescription — séries, répétitions, RPE cible, repos, tempo — est celle
   * de `exercise`, toujours, et n'est jamais recalculée. `null` = aucun
   * remplacement.
   */
  /** Sans réseau : l'ajout de vidéo n'est pas monté (F4/F5 restent online-only). */
  horsLigne?: boolean;
  substitute?: ExerciseSubstituteOption | null;
  onSubstituteChange?: (option: ExerciseSubstituteOption | null) => void;
  /** Injectable pour les tests — voir ExerciseSubstitutionPicker. */
  chargerRemplacants?: ChargeurRemplacants;
  /**
   * Vidéo de technique (F4) : CHEMIN dans le bucket privé, jamais une URL.
   * Le champ n'apparaît que si l'appelant fournit `onVideoChange` ET
   * `studentId` — même règle que le remplacement : le récapitulatif et le
   * chemin mock n'ont pas de quoi déposer un fichier, ils n'affichent donc
   * pas un bouton qui ne mènerait nulle part.
   */
  studentId?: string | null;
  videoPath?: string | null;
  onVideoChange?: (chemin: string | null) => void;
  /** Injectables pour les tests — ni réseau, ni Supabase, ni caméra. */
  deposerVideo?: DeposeurVideo;
  resoudreUrlVideo?: ResolveurUrlVideo;
}

/**
 * Carte d'exercice du retour de séance — refonte visuelle
 * feat/student-training-apple-ui (AUCUN changement de données ni de logique :
 * mêmes props, mêmes handlers, mêmes placeholders, mêmes règles de priorité).
 *
 * Structure : en-tête (numéro, nom, résumé de la prescription) → séparation
 * discrète → « Retour élève » (mention honnête d'un ancien RPE global,
 * séries, commentaire). Lot R6 : le NOM ouvre la démonstration (plus de
 * bouton séparé), marges resserrées.
 *
 * « Dernières perfs » : pour chaque série, la ligne est posée AU-DESSUS du
 * groupe de champs de CETTE série, alignée sur les colonnes de saisie et
 * centrée (desktop/tablette) — plus jamais collée à gauche sous le titre.
 * Style secondaire discret, jamais confondable avec une valeur saisie.
 *
 * Grille des séries (lot R6) : une ligne par série à toutes les tailles —
 * [libellé | charge | reps | RPE ou RIR] ; ≥ sm, la colonne libellé est fixe
 * et le RPE plus étroit. `min-w-0` partout : aucun débordement horizontal.
 */
/**
 * LOT R6 — COULEUR D'ÉTAT D'UNE SÉRIE, sur TOUTE la série (cadre et fond
 * léger), pas sur un liseré. Gris : vide ou incomplète ; vert : terminée ;
 * doré : série la plus exigeante de son unité. Seule exception volontaire au
 * monochrome : le repère demandé par le cahier des charges R6. Transition de
 * couleur courte, coupée si l'utilisateur demande moins de mouvement.
 */
// Lot R6 — colonnes d'UNE série, partagées par la ligne des champs et par
// les lignes de repère (prescription, dernières perfs) : [numéro | charge |
// reps | RPE ou RIR | icône de validation]. Le numéro n'a plus que la place
// de ses chiffres (l'icône est passée en fin de ligne) ; la dernière colonne
// existe même vide, pour que toutes les séries restent alignées.
const COLONNES_SERIE =
  "grid-cols-[1.25rem_minmax(0,1.3fr)_minmax(0,1.1fr)_minmax(0,0.8fr)_1rem] gap-1.5 sm:grid-cols-[1.5rem_1fr_1fr_84px_1.25rem] sm:gap-2";

const CADRE_ETAT = {
  vide: "border-border/60",
  incomplete: "border-border/60",
  terminee: "border-emerald-500/50 bg-emerald-500/10",
  "terminee-doree": "border-amber-400/60 bg-amber-400/10",
} as const satisfies Record<EtatVisuelSerie, string>;
const TEXTE_ETAT = {
  vide: "text-muted-foreground",
  incomplete: "text-muted-foreground",
  terminee: "text-emerald-700 dark:text-emerald-400",
  "terminee-doree": "text-amber-700 dark:text-amber-400",
} as const satisfies Record<EtatVisuelSerie, string>;

export function ExerciseFeedbackCard({
  exercise,
  index,
  feedback,
  previous,
  indicateurs = null,
  comparaison = null,
  onSetChange,
  onCommentChange,
  substitute = null,
  onSubstituteChange,
  chargerRemplacants,
  studentId = null,
  videoPath = null,
  onVideoChange,
  deposerVideo,
  resoudreUrlVideo,
  horsLigne = false,
  prescriptionForce = null,
  etatsSeries = null,
  motifsSeries = null,
}: ExerciseFeedbackCardProps) {
  // Lot R4 : le type de charge décide de la cellule charge (absente au poids du corps).
  const typeCharge = prescriptionForce && !prescriptionForce.illisible ? prescriptionForce.typeCharge : "externe";
  const chargeSpeciale = typeCharge === "lest" || typeCharge === "assistance";
  // Lot R4 : un seul énoncé quand toutes les séries portent la même
  // prescription, une ligne par série sinon — jamais de valeur répétée inutilement.
  const premiereSerie = prescriptionForce?.series[0] ?? null;
  const enonceCommun = prescriptionForce?.uniforme && premiereSerie ? enonceSerie(premiereSerie) : null;
  const detailCommun = prescriptionForce?.uniforme && premiereSerie ? (premiereSerie.origine ?? premiereSerie.absence) : null;
  // Le nom et la vidéo RÉELLEMENT réalisés. Tout le reste vient de
  // `exercise` : c'est la prescription, elle ne bouge pas.
  const nomAffiche = substitute?.name ?? exercise.name;
  const videoAffichee = (substitute ? substitute.videoUrl || substitute.alternativeVideoUrl : exercise.videoUrl).trim();
  // L'ouverture du lecteur est un état LOCAL à la carte : elle ne remonte
  // pas dans l'état de la séance, ne change pas la route et ne provoque
  // aucune nouvelle révision du brouillon.
  const [lecteurOuvert, setLecteurOuvert] = useState(false);
  // Lot R6 : marge intérieure resserrée sur téléphone (une série tient sur une
  // ligne), hauteur de champ inchangée pour le pouce.
  const champ =
    "w-full min-w-0 rounded-control border border-border bg-background px-2 py-2.5 text-sm placeholder:text-sm sm:px-3 text-foreground transition-colors placeholder:text-muted-foreground/60 focus:border-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/30";
  // Badge d'indicateur : COIN SUPÉRIEUR GAUCHE de la cellule, hors du flux,
  // et `pointer-events-none` pour qu'un pouce qui vise le champ ne tombe
  // jamais sur le badge. Aucune taille en px figée (invariant vérifié par
  // scripts/tests/student-training-ui.mts, test 28) : uniquement l'échelle
  // Tailwind, pour que le zoom 150 % reste utilisable.
  const badge =
    "pointer-events-none absolute -left-1 -top-1.5 z-10 rounded-full bg-card px-1 text-xs font-semibold leading-tight";
  const badgeVert = `${badge} text-emerald-600 dark:text-emerald-400`;
  const badgeRouge = `${badge} text-red-600 dark:text-red-400`;
  // Un écart de charge à la BAISSE est un FAIT, pas un verdict : il s'affiche
  // en gris. Le peindre en rouge conclurait « c'est mauvais » alors que
  // l'élève a peut-être allégé pour tenir la fourchette prescrite — c'est
  // exactement la conclusion naïve que la règle du lot 2 interdit.
  const badgeNeutre = `${badge} text-muted-foreground`;
  // DEUXIÈME EMPLACEMENT, COIN SUPÉRIEUR DROIT de la cellule CHARGE. Il
  // existe parce que cette cellule porte deux informations de natures
  // différentes : à gauche ce qui s'est PASSÉ (écart face à la référence), à
  // droite ce qu'il faut FAIRE à cette série (conseil issu de la précédente).
  // Les superposer au même coin les rendrait illisibles.
  const badgeConseil =
    "pointer-events-none absolute -right-1 -top-1.5 z-10 rounded-full bg-card px-1 text-xs font-semibold leading-tight";

  // Lot R6 : placeholders calculés AVANT le rendu, pour savoir ce que les
  // séries affichent déjà — le résumé sous le titre ne répète que le reste.
  const placeholdersParSerie = feedback.sets.map((set, position) => {
    const previousSet = previous?.sets[set.setNumber] ?? null;
    // PRIORITÉ DE LA RECOMMANDATION (lot 3) : quand la progression
    // automatique est active, la cible calculée passe devant la
    // prescription du coach DANS LES PLACEHOLDERS — jamais dans
    // `value`, jamais dans l'état, jamais dans le payload. Progression
    // désactivée : `indicateurs` vaut null, la prescription est
    // strictement intacte.
    // Lot R4 : la prescription de CETTE série alimente les placeholders
    // par le chemin existant — charge prescrite à la place de la charge
    // conseillée, RPE cible de la série en mode RPE. La priorité de
    // `resolveSetPlaceholders` est inchangée.
    const prescriptionSerie = prescriptionForce?.series[position] ?? null;
    const exercicePourPlaceholders = prescriptionSerie
      ? {
          ...exercise,
          recommendedLoad: prescriptionSerie.charge ?? exercise.recommendedLoad,
          recommendedRpe: prescriptionSerie.rpeCible ?? exercise.recommendedRpe,
        }
      : exercise;
    const placeholdersCalcules = resolveSetPlaceholders(
      exercicePourPlaceholders,
      previousSet,
      set.setNumber,
      indicateurs
        ? {
            load: formaterChargeUtilisateur(indicateurs.recommandation.chargeKg, indicateurs.unite),
            reps: String(indicateurs.recommandation.reps),
          }
        : null,
    );
    // Lot R4 : lest ou assistance — le placeholder nomme ce que le champ
    // reçoit, sauf quand la recommandation automatique s'affiche
    // (priorité de `resolveSetPlaceholders` inchangée).
    const placeholders =
      chargeSpeciale && !placeholdersCalcules.load.startsWith("Reco")
        ? {
            ...placeholdersCalcules,
            load: prescriptionSerie?.charge ?? (typeCharge === "lest" ? "Lest (kg)" : "Assistance (kg)"),
          }
        : placeholdersCalcules;
    return { prescriptionSerie, placeholders };
  });
  // Le remplacement (F3), monté seul ou dans la ligne d'actions vidéo (lot R6).
  const remplacement = onSubstituteChange
    ? (dansLigne: boolean) => (
        <div data-guide="seance-remplacement" className={dansLigne ? "max-w-full" : undefined}>
          <ExerciseSubstitutionPicker
            libraryExerciseId={exercise.libraryExerciseId ?? null}
            substitute={substitute}
            onChoose={onSubstituteChange}
            onReset={() => onSubstituteChange(null)}
            dansLigne={dansLigne}
            {...(chargerRemplacants ? { chargerRemplacants } : {})}
          />
        </div>
      )
    : null;

  return (
    /* ANCRES DE VISITE GUIDÉE — POSÉES SUR TOUTES LES CARTES, PAS SUR UNE.
       Le guide cherche sa cible avec `querySelector`, qui rend le PREMIER
       élément dans l'ordre du document : poser l'attribut partout revient donc
       à désigner le premier exercice de musculation affiché, sans que cette
       carte ait à savoir si elle est la première. Conditionner sur un index
       aurait supposé que la numérotation commence à zéro sur un exercice de
       musculation — faux dès qu'une séance commence par du cardio.

       `renderStrengthExercise` ne monte cette carte que pour la MUSCULATION :
       une séance uniquement cardio n'en rend aucune, les ancres n'existent pas,
       et le guide saute proprement ces étapes. C'est la dégradation voulue. */
    <div data-guide="seance-exercice" className="rounded-card border border-border bg-card p-3 shadow-soft sm:p-5">
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex items-baseline gap-2.5">
            <span className="font-heading text-xs font-semibold text-primary">
              {String(index + 1).padStart(2, "0")}
            </span>
            {/* Lot R6 : le NOM ouvre la démonstration. Le bouton garde sa
                zone tactile de 44 px (min-h-11) sans grandir la carte : la
                marge négative la reprend. `type="button"` : ce bouton vit
                dans le formulaire de séance et ne doit jamais l'envoyer. */}
            <h3 className="min-w-0 text-base font-semibold leading-snug tracking-tight text-foreground">
              {videoLisible(videoAffichee) ? (
                <button
                  type="button"
                  data-guide="seance-video"
                  onClick={() => setLecteurOuvert(true)}
                  className="pressable -my-2.5 inline-flex min-h-11 items-center gap-1.5 rounded-control text-left transition-colors hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
                >
                  <span className="min-w-0 underline decoration-border underline-offset-4">{nomAffiche}</span>
                  <PlayCircle size={16} aria-hidden="true" className="flex-shrink-0 text-muted-foreground" />
                  <span className="sr-only">Voir la démo</span>
                </button>
              ) : (
                nomAffiche
              )}
            </h3>
          </div>
          {substitute && (
            <p className="text-xs leading-snug text-muted-foreground/80">
              À la place de {exercise.name}
            </p>
          )}
          <p
            data-guide="seance-prescription"
            className="mt-1 text-sm leading-snug text-muted-foreground"
          >
            {/* Lot R6 : SEULEMENT ce que les séries n'affichent pas déjà. Le
                nombre de séries se lit aux lignes ; répétitions, charge
                conseillée et RPE cible ne sont répétés ici que si un
                placeholder de série ne les montre pas. */}
            {[
              feedback.sets.length === exercise.sets ? null : `${exercise.sets} séries`,
              exercise.reps.trim() && !placeholdersParSerie.every((p) => p.placeholders.reps === `Reps (${exercise.reps.trim()})`)
                ? `${exercise.reps} reps`
                : null,
              `${formaterDuree(exercise.restSeconds)} de repos`,
              exercise.tempo ? `tempo ${exercise.tempo}` : null,
              exercise.recommendedLoad.trim() &&
              !placeholdersParSerie.every((p) => p.placeholders.load === `Charge (${exercise.recommendedLoad.trim()})`)
                ? `charge conseillée ${exercise.recommendedLoad}`
                : null,
              (exercise.recommendedRpe ?? "").trim() && !placeholdersParSerie.every((p) => p.placeholders.rpe !== "RPE")
                ? `RPE cible ${exercise.recommendedRpe}`
                : null,
            ]
              .filter(Boolean)
              .join(" · ")}
          </p>
          {prescriptionForce?.illisible && (
            <p data-prescription-force="illisible" className="mt-1 text-sm text-destructive">
              Prescription d&apos;intensité illisible : demande à ton coach de la vérifier.
            </p>
          )}
          {prescriptionForce && !prescriptionForce.illisible && (
            <div data-prescription-force={prescriptionForce.uniforme ? "commune" : "par-serie"} className="mt-1">
              {typeCharge !== "externe" && (
                <p data-type-charge={typeCharge} className="text-xs uppercase tracking-wide text-muted-foreground">
                  {LIBELLES_TYPE_CHARGE[typeCharge]}
                </p>
              )}
              <p className="text-sm font-medium leading-snug text-foreground">
                {enonceCommun ? `Prescrit : ${enonceCommun}` : prescriptionForce.uniforme ? null : "Prescription série par série ci-dessous"}
              </p>
              {detailCommun && <p className="text-xs leading-snug text-muted-foreground">{detailCommun}</p>}
            </div>
          )}
        </div>
        {videoLisible(videoAffichee) ? (
          <VideoPlayerModal
            ouvert={lecteurOuvert}
            onFermer={() => setLecteurOuvert(false)}
            titre={exercise.name}
            url={videoAffichee}
          />
        ) : (
          <span
            title="Aucune vidéo disponible"
            className="inline-flex flex-shrink-0 cursor-not-allowed items-center gap-1 text-xs text-muted-foreground/50"
          >
            <PlayCircle size={14} aria-hidden="true" />
            Aucune vidéo
          </span>
        )}
      </div>

      <div className="mt-3 border-t border-border/70 pt-3">
        <span className="mb-2 block text-xs font-semibold uppercase tracking-wide text-foreground">
          Retour élève
        </span>

        {previous?.exerciseRpe != null && (
          // Ancien retour (pré-option B) : le RPE n'existait qu'au niveau de
          // l'exercice — affiché UNE fois, avec un libellé honnête, jamais
          // recopié dans les lignes ou placeholders de série.
          <p className="mb-2 text-xs leading-tight text-muted-foreground/70">
            Dernières perfs — RPE global de l&apos;exercice : {formatRpeFr(previous.exerciseRpe)}
          </p>
        )}

        <div className="mb-3 flex flex-col gap-2">
          {feedback.sets.map((set, position) => {
            // Correspondance par INDEX de série (ancienne série N → série N).
            // PRIORITÉ champ par champ inchangée : charge/reps = prescription
            // sinon dernière perf sinon neutre ; RPE = prescription (RPE
            // CIBLE) sinon « RPE » — le RPE passé reste UNIQUEMENT dans la
            // ligne « Dernières perfs ». La saisie réelle (value) masque tout.
            const previousSet = previous?.sets[set.setNumber] ?? null;
            const previousLabel = formatPreviousSetLabel(previousSet);
            const { prescriptionSerie, placeholders } = placeholdersParSerie[position];
            const enonceDeSerie =
              prescriptionSerie && prescriptionForce && !prescriptionForce.uniforme ? enonceSerie(prescriptionSerie) : null;
            const detailDeSerie =
              prescriptionSerie && prescriptionForce && !prescriptionForce.uniforme
                ? (prescriptionSerie.origine ?? prescriptionSerie.absence)
                : null;
            const etatSerieCourante = etatsSeries?.[position] ?? null;
            const motifCourant = etatSerieCourante === "incomplete" ? (motifsSeries?.[position] ?? null) : null;
            // COMPARAISON IMMÉDIATE de CETTE série (lot 2) — indépendante du
            // réglage ON/OFF. `null` dès qu'il n'y a rien à comparer : pas de
            // référence, charge ou répétitions non saisies ou illisibles.
            const comparee = comparaison
              ? comparerALaReference(comparaison, { chargeSaisie: set.loadUsed, repsSaisies: set.repsDone })
              : null;
            // L'écart de répétitions n'existe QU'À CHARGE ÉGALE — la règle est
            // portée par `comparerALaReference`, pas par cette carte. Un écart
            // nul reste masqué : un badge « 0 » n'apprendrait rien.
            const ecart = comparee?.ecartReps ?? null;
            // LE CONSEIL EST PORTÉ PAR LA SÉRIE SUIVANTE : celui affiché ici
            // vient des répétitions de la série PRÉCÉDENTE. La série 1 n'en
            // porte donc aucun — il n'y a rien avant elle.
            const precedente = position > 0 ? feedback.sets[position - 1] : null;
            const conseil =
              comparaison && precedente ? conseilSerieSuivante(comparaison, precedente.repsDone) : null;
            return (
              <div
                key={set.setNumber}
                data-serie-cadre={set.setNumber}
                className={`group flex flex-col gap-1 rounded-control border px-1.5 py-1.5 transition-colors duration-150 motion-reduce:transition-none sm:px-2 ${etatSerieCourante ? CADRE_ETAT[etatSerieCourante] : "border-transparent"}`}
              >
                {(enonceDeSerie || detailDeSerie) && (
                  <div className={`grid ${COLONNES_SERIE}`}>
                    <span data-prescription-serie={set.setNumber} className="col-span-3 col-start-2 block min-w-0 text-center text-xs leading-snug">
                      {enonceDeSerie && <span className="font-medium text-foreground">Prescrit : {enonceDeSerie}</span>}
                      {enonceDeSerie && detailDeSerie && " — "}
                      {detailDeSerie && <span className="text-muted-foreground">{detailDeSerie}</span>}
                    </span>
                  </div>
                )}
                <div
                  {...(position === 0 ? { "data-guide": "seance-serie" } : {})}
                  // Lot R6 : UNE LIGNE PAR SÉRIE, même sur téléphone —
                  // [numéro | charge | reps | RPE ou RIR | icône].
                  // Colonnes ÉTROITES et FIXES aux deux bouts : toutes les
                  // lignes s'alignent, et la charge garde la place de son repère.
                  className={`grid ${COLONNES_SERIE} items-center`}
                >
                  <span
                    {...(etatSerieCourante ? { "data-etat-serie": etatSerieCourante } : {})}
                    className={`inline-flex items-center gap-0.5 whitespace-nowrap text-sm font-semibold tabular-nums ${etatSerieCourante ? TEXTE_ETAT[etatSerieCourante] : "text-muted-foreground"}`}
                  >
                    {/* Lot R6 : le numéro seul à l'écran ; « Série » reste lu
                        par les lecteurs d'écran. */}
                    <span className="sr-only">Série </span>
                    {set.setNumber}
                    {/* Lots R4 et R6 — l'état est lu avec le numéro ; l'icône
                        visible est en fin de ligne (dernière colonne). */}
                    {(etatSerieCourante === "terminee" || etatSerieCourante === "terminee-doree") && (
                      <span className="sr-only">
                        {etatSerieCourante === "terminee-doree" ? "terminée, charge la plus lourde" : "terminée"}
                      </span>
                    )}
                    {etatSerieCourante === "incomplete" && <span className="sr-only">à compléter</span>}
                  </span>
                  {/* CELLULE CHARGE — DEUX INFORMATIONS, DEUX COINS.
                      À GAUCHE : l'écart de charge face à la référence, verdict
                      ✓/✕ compris quand il est pertinent.
                      À DROITE : la flèche de conseil, portée par CETTE série et
                      déduite de la PRÉCÉDENTE.
                      Le `relative` est posé sur une enveloppe dédiée :
                      l'`input` lui-même reste intact, mêmes classes, même
                      comportement de saisie. */}
                  <div className="relative min-w-0">
                    {comparee && comparee.ecartChargeKg !== 0 && (
                      <span
                        aria-label={libelleEcartCharge(comparee, comparaison?.unite ?? "totale", set.setNumber)}
                        className={
                          comparee.tenue === "tenue"
                            ? badgeVert
                            : comparee.tenue === "insuffisante"
                              ? badgeRouge
                              : badgeNeutre
                        }
                      >
                        {texteEcartCharge(comparee, comparaison?.unite ?? "totale")}
                      </span>
                    )}
                    {conseil && (
                      <span
                        aria-label={libelleConseilSerieSuivante(conseil, set.setNumber)}
                        className={
                          conseil === "monter"
                            ? `${badgeConseil} text-emerald-600 dark:text-emerald-400`
                            : `${badgeConseil} text-red-600 dark:text-red-400`
                        }
                      >
                        {conseil === "monter" ? "↑" : "↓"}
                      </span>
                    )}
                    {typeCharge === "poids_du_corps" ? (
                      // Lot R4 : au poids du corps sans lest, aucune charge n'est
                      // demandée — ni champ, ni « 0 kg » artificiel.
                      <span
                        data-champ-charge="poids-du-corps"
                        className="block w-full min-w-0 truncate rounded-control border border-dashed border-border px-2 py-2.5 text-sm text-muted-foreground sm:px-3"
                      >
                        Poids du corps
                      </span>
                    ) : (
                    <input
                      {...(position === 0 ? { "data-guide": "seance-charge" } : {})}
                      // Lot R4 : lest ou assistance — le MÊME champ, nommé pour ce
                      // qu'il reçoit ; l'enregistrement les distingue d'une charge
                      // externe (`chargeEnregistree`).
                      {...(chargeSpeciale
                        ? { "data-champ-charge": typeCharge, inputMode: "decimal" as const }
                        : {})}
                      value={set.loadUsed}
                      onChange={(event) =>
                        onSetChange(set.setNumber, "loadUsed", event.target.value)
                      }
                      // Le placeholder montre la cible (« Reco 47 kg ») ; ce
                      // libellé dit en plus le SENS — ce que la flèche de
                      // charge disait avant le lot 2, désormais porté par le
                      // champ lui-même. Sans recommandation, aucun libellé
                      // n'est posé : le champ est exactement celui d'avant.
                      {...(chargeSpeciale
                        ? { "aria-label": `${typeCharge === "lest" ? "Lest" : "Assistance"} série ${set.setNumber} (kg)` }
                        : indicateurs
                          ? { "aria-label": libelleCharge(indicateurs) }
                          : {})}
                      placeholder={placeholders.load}
                      className={champ}
                    />
                    )}
                  </div>
                  {/* CELLULE RÉPÉTITIONS — l'écart +N / -N, sans plafond. */}
                  <div className="relative min-w-0">
                    {ecart !== null && (
                      <span
                        aria-label={libelleEcartReps(ecart, set.setNumber)}
                        className={ecart > 0 ? badgeVert : badgeRouge}
                      >
                        {formaterEcartReps(ecart)}
                      </span>
                    )}
                    <input
                      {...(position === 0 ? { "data-guide": "seance-reps" } : {})}
                      value={set.repsDone}
                      onChange={(event) =>
                        onSetChange(set.setNumber, "repsDone", event.target.value)
                      }
                      placeholder={placeholders.reps}
                      className={champ}
                    />
                  </div>
                  {prescriptionForce?.champRir ? (
                    // Lot R4 : prescription en RIR → le RIR RÉALISÉ se saisit
                    // ici, à la place du RPE. Champ vide au départ : le RIR
                    // prescrit n'est qu'un placeholder, jamais une valeur.
                    <input
                      data-champ="rir"
                      value={set.rir ?? ""}
                      onChange={(event) => onSetChange(set.setNumber, "rir", event.target.value)}
                      inputMode="decimal"
                      aria-label={`RIR réalisé série ${set.setNumber} (0 à 10, par pas de 0,5)`}
                      placeholder={prescriptionSerie?.rirCible ? `RIR ${prescriptionSerie.rirCible}` : "RIR"}
                      className={`${champ} text-center sm:text-left`}
                    />
                  ) : (
                  <input
                    {...(position === 0 ? { "data-guide": "seance-rpe-serie" } : {})}
                    value={set.rpe}
                    onChange={(event) =>
                      onSetChange(set.setNumber, "rpe", event.target.value)
                    }
                    // `decimal` et non `numeric` : sur iOS, le clavier
                    // `numeric` n'expose NI point NI virgule — le demi-point
                    // aurait été insaisissable au doigt.
                    inputMode="decimal"
                    aria-label={`RPE série ${set.setNumber} (1 à 10, par pas de 0,5)`}
                    placeholder={placeholders.rpe}
                    className={`${champ} text-center sm:text-left`}
                  />
                  )}
                  {/* Lot R6 — icône de validation EN FIN de série, derrière le
                      RPE ou le RIR : coche verte pour une série terminée,
                      petite couronne dorée pour la série la plus lourde. Elle
                      apparaît d'elle-même, sans action ni animation. La
                      cellule existe même vide : les colonnes restent alignées. */}
                  <span
                    aria-hidden="true"
                    data-icone-serie={set.setNumber}
                    className={`flex items-center justify-center ${etatSerieCourante ? TEXTE_ETAT[etatSerieCourante] : ""}`}
                  >
                    {etatSerieCourante === "terminee" && <Check size={14} />}
                    {etatSerieCourante === "terminee-doree" && <Crown size={14} />}
                  </span>
                </div>
                {previousLabel && (
                  // Lot R6 : SOUS la série, mêmes colonnes que les champs et
                  // centré sur eux — la colonne du numéro et celle de l'icône
                  // restent vides, le texte ne se décale jamais. Retour à la
                  // ligne propre (leading-snug, jamais de débordement).
                  <div className={`grid ${COLONNES_SERIE}`}>
                    <span
                      aria-label={`Dernières performances série ${set.setNumber}`}
                      className="col-span-3 col-start-2 block min-w-0 text-center text-xs leading-snug text-muted-foreground/70"
                    >
                      Dernières perfs : {previousLabel}
                    </span>
                  </div>
                )}
                {/* Lot R6 — message explicite : pourquoi la série reste grise
                    (même règle que la validation finale). Masqué tant que
                    l'élève saisit dans CETTE série, pour ne pas le couper. */}
                {motifCourant && (
                  <p data-motif-serie={set.setNumber} className="text-xs leading-snug text-muted-foreground group-focus-within:hidden">
                    {motifCourant.charAt(0).toUpperCase() + motifCourant.slice(1)}.
                  </p>
                )}
              </div>
            );
          })}
        </div>

        <input
          data-guide="seance-commentaire-exercice"
          value={feedback.comment}
          onChange={(event) => onCommentChange(event.target.value)}
          placeholder="Commentaire exercice (optionnel)"
          className={champ}
        />

        {/* Le remplacement vit sous le retour de l'exercice, jamais dans
            l'en-tête : c'est une action de séance, pas une information de
            prescription. Absent quand l'appelant ne gère pas le
            remplacement (chemin mock, récapitulatif). */}
        {/* La vidéo vit au même endroit que le remplacement, et pour la
            même raison : c'est une action de séance posée SOUS le retour de
            l'exercice, jamais une information de prescription. */}
        {/* Lot R6 : « Importer », « Filmer » et le remplacement sur UNE
            ligne. Le remplacement est confié au champ vidéo, qui le pose à
            côté de ses propres boutons sans le connaître. */}
        {onVideoChange && studentId && (
          <ExerciseVideoField
            studentId={studentId}
            videoPath={videoPath}
            onChange={onVideoChange}
            {...(deposerVideo ? { deposer: deposerVideo } : {})}
            {...(resoudreUrlVideo ? { resoudreUrl: resoudreUrlVideo } : {})}
            horsLigne={horsLigne}
            {...(remplacement ? { actionsSupplementaires: remplacement(true) } : {})}
          />
        )}

        {remplacement && !(onVideoChange && studentId) && remplacement(false)}
      </div>
    </div>
  );
}
