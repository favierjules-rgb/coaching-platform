import { weekDays } from "@/lib/admin";
import { currentDate } from "@/lib/clock";
import { progressionDuProgramme } from "@/lib/progression-programme";
import { semaineDepuis } from "@/lib/semaine-individuelle";
import type {
  AdminContentStatus,
  AdminProgram,
  AdminStudent,
  AdminWorkoutSession,
  Exercise,
  ProgramScheduleDay,
  ProgramStatus,
  TrainingProgram,
  WorkoutSession,
} from "@/types";

/**
 * Compose un AdminProgram Supabase réel (voir lib/supabase/programs.ts) vers
 * les types élève historiques (TrainingProgram / WorkoutSession /
 * ProgramScheduleDay) déjà consommés par les pages /entrainement et leurs
 * composants (TrainingProgramCard, NextSessionHighlight, ProgramWeekCalendar,
 * WeekAnalysisSection) — ces composants n'ont donc rien à changer.
 *
 * Les calculs dépendant du temps (semaine actuelle, repère « aujourd'hui »)
 * utilisent la date RÉELLE via `currentDate()` — correction du 26/07/2026 :
 * ils s'appuyaient jusqu'ici sur ADMIN_REFERENCE_DATE, une date de démo figée
 * au 2 juillet 2026, ce qui gelait la progression des semaines en production.
 * Le paramètre `reference` reste injectable pour garder les tests
 * déterministes.
 */

const STATUS_ADMIN_TO_STUDENT: Record<AdminContentStatus, ProgramStatus> = {
  brouillon: "à venir",
  actif: "actif",
  "archivé": "terminé",
};

/**
 * D'OÙ VIENT LA DATE QUI SERT D'ANCRE — la question, avant le calcul.
 *
 *  · `programme`   — `assignment.programStartDate`. La vérité : la date à
 *    laquelle CE programme commence pour CET élève, décidée par le coach.
 *  · `groupe`      — `program.groupStartDate`. Inchangé : une cohorte partage
 *    un calendrier, c'est le sens même du mode groupe.
 *  · `repli-suivi` — `student.startDate`. L'ANCIENNE ancre, conservée pour les
 *    affectations pas encore régularisées. Transitoire, et surtout NOMMÉE :
 *    c'est ce qui empêche le repli de redevenir la norme en silence.
 *  · `aucune`      — rien d'exploitable, semaine 1.
 */
export type OrigineAncre = "programme" | "groupe" | "repli-suivi" | "aucune";

export interface AncreDeSemaine {
  readonly origine: OrigineAncre;
  readonly date: string | null;
}

/**
 * L'ancre temporelle d'un programme, et d'où elle vient.
 *
 * ⚠️ RENDRE L'ORIGINE, PAS SEULEMENT LA DATE. Un calcul qui ne rendrait que la
 * date serait juste et muet : impossible de distinguer « le coach a fixé le
 * 17/08 » de « personne n'a rien fixé, on retombe sur la date d'inscription ».
 * C'est exactement la confusion qui a produit le défaut d'origine — une élève
 * ayant reçu son programme le jour même se voyait annoncer « Semaine 5 / 12 ».
 * L'interface admin peut désormais signaler le repli au lieu de le subir.
 */
/**
 * LE STRICT NÉCESSAIRE D'UN ÉLÈVE POUR ANCRER UNE SEMAINE.
 *
 * ⚠️ UNE DATE, ET RIEN D'AUTRE. Ces deux fonctions ne lisent que `startDate` —
 * le reste d'`AdminStudent` ne les intéresse pas. Exiger la fiche entière
 * obligeait les appelants qui n'ont qu'une date à fabriquer un faux élève : le
 * cron des rappels le fait encore, par un `as unknown as AdminStudent` dont le
 * commentaire dit précisément « la fonction ne lit que startDate ».
 *
 * `AdminStudent` satisfait ce type structurellement : aucun appelant existant
 * ne change. Ce qui change, c'est que les suivants n'auront plus à mentir sur
 * ce qu'ils ont.
 */
export type AncreEleve = Pick<AdminStudent, "startDate">;

export function ancreDeSemaine(program: AdminProgram, student: AncreEleve | null): AncreDeSemaine {
  if (program.programMode === "groupe") {
    return program.groupStartDate
      ? { origine: "groupe", date: program.groupStartDate }
      : { origine: "aucune", date: null };
  }
  if (program.programStartDate) {
    return { origine: "programme", date: program.programStartDate };
  }
  // ⚠️ LE REPLI N'EST PAS UN DÉFAUT DE CONCEPTION, C'EST UNE TRANSITION.
  // 14 affectations existaient sans date au moment de ce lot ; les faire
  // toutes retomber en « semaine 1 » du jour au lendemain serait une
  // régression visible pour des élèves qui s'entraînent. Le repli tient le
  // temps de la régularisation — et se voit, pendant ce temps.
  return student?.startDate
    ? { origine: "repli-suivi", date: student.startDate }
    : { origine: "aucune", date: null };
}

/**
 * Numéro de semaine "actuelle" du programme.
 *
 * ⚠️ L'ANCRE N'EST PLUS `students.start_date` POUR UN PROGRAMME INDIVIDUEL.
 * Cette colonne est le début du SUIVI, et vaut son propre `created_at` dans
 * 11 cas sur 15 en production : elle ne dit rien du programme. La date de
 * début vit désormais sur l'AFFECTATION — voir `ancreDeSemaine`.
 *
 * La formule, elle, était juste et ne change pas : `floor(jours / 7) + 1`. Elle
 * vit désormais dans `semaineDepuis` (lib/semaine-individuelle.ts), partagée
 * avec la carte admin — voir le commentaire dans le corps ci-dessous.
 */
export function computeCurrentWeekNumber(
  program: AdminProgram,
  student: AncreEleve | null,
  reference: Date = currentDate(),
): number {
  if (program.status !== "actif") {
    return 1;
  }

  const { date: referenceDate } = ancreDeSemaine(program, student);
  if (!referenceDate) {
    return 1;
  }

  /*
   * ⚠️ LA FORMULE N'EST PLUS ÉCRITE ICI — ELLE VIT DANS
   * lib/semaine-individuelle.ts, ET NULLE PART AILLEURS.
   *
   * La carte admin doit calculer la même semaine à partir d'un résumé de
   * programme, sans `AdminProgram` ni `AdminStudent`. La recopier là-bas aurait
   * reproduit exactement le défaut que ce chantier a fermé : la fiche élève
   * refaisait `floor(jours/7)+1` à la main pendant que l'élève passait par
   * cette fonction, et les deux ont divergé. `semaineDepuis` porte les deux
   * gardes (NaN, date future) et la formule ; ce qui reste ici est la seule
   * chose qui dépende du PROGRAMME : sa borne haute.
   *
   * `null` couvre les deux cas sans réponse — date illisible et début futur —
   * et rend 1, à l'identique du comportement d'avant l'extraction.
   */
  const weekNumber = semaineDepuis(referenceDate, reference);
  if (weekNumber === null) {
    return 1;
  }
  return Math.min(Math.max(program.durationWeeks, 1), Math.max(1, weekNumber));
}

/**
 * Planning des 7 jours d'une semaine donnée du programme.
 *
 * ⚠️ `semaineCourante` DÉCIDE SI « AUJOURD'HUI » A LE DROIT D'EXISTER DANS CE
 * BLOC. C'est le correctif C-min. La page de détail d'un programme empile les
 * 12 semaines et appelait cette fonction une fois par semaine, sans jamais
 * dire laquelle était la bonne : `isToday` se posait donc sur le mardi de la
 * semaine 1, de la 2, de la 3… et des douze à la fois. Douze « aujourd'hui »
 * simultanés, ce qui donnait l'impression d'un calendrier qui défile.
 *
 * ⚠️ PARAMÈTRE OPTIONNEL, ET C'EST DÉLIBÉRÉ. Omis, le repère reste posé —
 * comportement historique, préservé pour les appels qui ne construisent qu'UNE
 * semaine (le bandeau élève, la carte de programme) et pour lesquels la
 * question ne se pose pas. Le rendre obligatoire aurait forcé à réécrire des
 * appelants corrects, et c'est un autre chantier.
 */
export function buildScheduleForWeek(
  program: AdminProgram,
  weekNumber: number,
  reference: Date = currentDate(),
  semaineCourante?: number,
): ProgramScheduleDay[] {
  // getDay() : 0 = dimanche .. 6 = samedi -> réindexé pour matcher weekDays (0 = lundi .. 6 = dimanche).
  const jsWeekday = reference.getDay();
  const todayIndex = (jsWeekday + 6) % 7;
  const semaineAffichee = semaineCourante === undefined || semaineCourante === weekNumber;
  const sessionsForWeek = program.sessions.filter((s) => s.weekNumber === weekNumber);

  return weekDays.map((day, index) => {
    const session = sessionsForWeek.find((s) => s.day === day && !s.isRestDay);
    return {
      day,
      isToday: semaineAffichee && index === todayIndex,
      sessionId: session ? session.id : null,
    };
  });
}

function toEleveExercise(exercise: AdminWorkoutSession["exercises"][number]): Exercise {
  return {
    id: exercise.id,
    name: exercise.name,
    sets: exercise.sets,
    reps: exercise.reps,
    restSeconds: exercise.restSeconds,
    tempo: exercise.tempo,
    recommendedLoad: exercise.recommendedLoad,
    // RPE cible prescrit — placeholder RPE des séries côté élève.
    recommendedRpe: exercise.recommendedRpe ?? "",
    videoUrl: exercise.videoUrl,
    muscleGroup: exercise.muscleGroup,
    // feat/student-previous-set-performance : propagée pour la recherche de
    // la dernière performance (le chemin blocks[] la transporte déjà via
    // AdminExercise ; ce chemin legacy la perdait).
    libraryExerciseId: exercise.libraryExerciseId ?? null,
    // Prescription d'intensité (lot R4) — propagée telle quelle, absente si
    // l'exercice n'en porte pas.
    ...(exercise.prescriptionForce ? { prescriptionForce: exercise.prescriptionForce } : {}),
  };
}

export function toEleveWorkoutSession(session: AdminWorkoutSession): WorkoutSession {
  return {
    id: session.id,
    programId: session.programId,
    day: session.day,
    // Occurrence programmée : `day` seul ne suffit pas, il faut la semaine.
    // Sans elle, la progression automatique n'a aucune référence (voir
    // lib/occurrence-programmee.ts).
    weekNumber: session.weekNumber,
    name: session.name,
    muscleGroups: session.muscleGroup,
    durationMinutes: session.durationMinutes,
    warmup: session.warmup,
    coachNotes: session.coachNotes,
    exercises: session.exercises.map(toEleveExercise),
    // V3 étape 5 : transmis tels quels pour l'affichage cardio élève, voir
    // components/student/CardioBlocksSection.tsx.
    sessionType: session.sessionType,
    cardioBlocks: session.cardioBlocks,
    // Multi-blocs : liste canonique déjà composée par lib/supabase/programs.ts
    // (couleurs/ordre réels). Propagée au bord élève pour l'affichage des cartes
    // de séance et de la carte de chaleur musculaire — jamais recomposée depuis
    // exercises[]/cardioBlocks[] dans les composants.
    blocks: session.blocks,
    bannerUrl: session.bannerUrl,
  };
}

/**
 * ⚠️ LA PROGRESSION NE SE COMPTE PLUS EN SEMAINES — voir
 * lib/progression-programme.ts.
 *
 * Jusqu'au 24/09/2026, `progressPercent` valait
 * `min(weekNumber, durationWeeks) / durationWeeks`, c'est-à-dire le TEMPS
 * ÉCOULÉ : la barre avançait toute seule, sans qu'aucune séance soit faite. Un
 * élève qui n'avait rien ouvert depuis six semaines lisait « 50 % ».
 *
 * `seancesTerminees` est l'ensemble des identifiants de séances que l'élève a
 * VALIDÉES. Il est optionnel, et son absence ne fait pas revenir l'ancienne
 * formule : elle met `progressionConnue` à `false`, et l'écran se tait. Une
 * barre à zéro et une barre inconnue ne disent pas la même chose.
 */
export function toEleveTrainingProgram(
  program: AdminProgram,
  weekNumber: number,
  reference: Date = currentDate(),
  seancesTerminees?: ReadonlySet<string> | null,
): TrainingProgram {
  const weekNumbers = Array.from(new Set(program.sessions.map((s) => s.weekNumber))).sort((a, b) => a - b);
  const referenceWeek = weekNumbers.includes(weekNumber) ? weekNumber : (weekNumbers[0] ?? weekNumber);
  const sessionsPerWeek = program.sessions.filter((s) => s.weekNumber === referenceWeek && !s.isRestDay).length;
  const progressionConnue = seancesTerminees !== undefined && seancesTerminees !== null;
  const progressPercent = progressionDuProgramme({
    seances: program.sessions,
    seancesTerminees: seancesTerminees ?? new Set<string>(),
  }).pourcentage;

  return {
    id: program.id,
    name: program.name,
    goal: program.goal,
    level: program.level,
    durationWeeks: program.durationWeeks,
    status: STATUS_ADMIN_TO_STUDENT[program.status],
    sessionsPerWeek,
    // ⚠️ `currentWeek` RESTE LA SEMAINE CALENDAIRE. Elle décide quelles séances
    // afficher aujourd'hui, et `computeCurrentWeekNumber` n'est pas touché. La
    // semaine de PROGRESSION est une autre question, posée ailleurs.
    currentWeek: weekNumber,
    progressPercent,
    progressionConnue,
    schedule: buildScheduleForWeek(program, weekNumber, reference),
    bannerUrl: program.bannerUrl,
  };
}
