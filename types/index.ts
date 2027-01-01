import type { LucideIcon } from "lucide-react";

import type { PrescriptionForceTexte } from "@/lib/force/prescription";

export interface NavLink {
  label: string;
  href: string;
}

export interface MethodPillar {
  icon: LucideIcon;
  title: string;
  description: string;
}

export interface Transformation {
  id: string;
  name: string;
  duration: string;
  goal: string;
  quote: string;
}

/**
 * Photo avant/après réelle (chantier pages publiques, section Transformations
 * — juillet 2026, témoignages ajoutés le 20/07/2026) : distinct de
 * `Transformation` ci-dessus, qui reste un type de mock non utilisé ici.
 * `image` pointe vers le collage avant/après complet (une seule photo par
 * entrée, pas de recadrage), `quote` est le témoignage rédigé par Jules pour
 * cette personne — identique sur les deux entrées d'une même personne quand
 * elle apparaît avec deux photos, exactement comme weightBefore/weightAfter.
 */
export interface TransformationPhoto {
  id: string;
  name: string;
  weightBefore: string;
  weightAfter: string;
  quote: string;
  image: string;
  alt: string;
}

export interface NewsletterGoalOption {
  value: string;
  label: string;
}

/* ─── Authentification (Supabase Auth) ───
 * Types côté application pour l'authentification et les rôles, distincts
 * du schéma SQL brut (voir supabase/schema.sql, table `profiles`, et
 * types/supabase.ts pour la forme exacte des lignes retournées par le
 * client Supabase) — lib/supabase/auth.ts fait la conversion entre les
 * deux (snake_case DB -> camelCase ici).
 */
export type UserRole = "admin" | "coach" | "student";

/** Correspond à une ligne de la table Supabase `profiles`. */
export interface AuthProfile {
  id: string;
  userId: string;
  role: UserRole;
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  createdAt: string;
  updatedAt: string;
}

export type CoachingStatus = "actif" | "pause" | "terminé";

export interface StudentProfile {
  id: string;
  firstName: string;
  lastName: string;
  goal: string;
  level: string;
  startDate: string;
  weekNumber: number;
  age: number;
  heightCm: number;
  currentWeightKg: number;
  targetWeightKg: number;
  trainingFrequencyPerWeek: number;
  trainingLocation: string;
  coachingStatus: CoachingStatus;
}

export type ProgramStatus = "actif" | "terminé" | "à venir";

export interface ProgramScheduleDay {
  day: string;
  isToday?: boolean;
  sessionId: string | null;
}

export interface TrainingProgram {
  id: string;
  name: string;
  goal: string;
  level: string;
  durationWeeks: number;
  status: ProgramStatus;
  sessionsPerWeek: number;
  currentWeek: number;
  progressPercent: number;
  /**
   * `false` = la progression n'est PAS connue, et l'écran ne doit pas
   * l'afficher.
   *
   * ⚠️ POURQUOI UN DRAPEAU PLUTÔT QU'UN `number | null`. Les programmes de
   * démonstration (data/student.ts) portent un `progressPercent` écrit à la
   * main ; rendre le champ nullable aurait obligé à réécrire ces littéraux et
   * tous les composants qui les lisent. Absent = comportement d'avant,
   * `false` = on se tait. Un 0 % affiché par défaut annoncerait « tu n'as rien
   * fait » à quelqu'un dont on n'a simplement pas encore lu les séances.
   */
  progressionConnue?: boolean;
  schedule: ProgramScheduleDay[];
  /** Photo bannière (V3, chantier module Programmation étape 4) — voir AdminProgram.bannerUrl. */
  bannerUrl?: string | null;
}

export interface UpcomingSession {
  id: string;
  name: string;
  day: string;
  time: string;
  durationMinutes: number;
  exerciseCount: number;
}

export interface Exercise {
  id: string;
  name: string;
  sets: number;
  reps: string;
  restSeconds: number;
  tempo: string;
  recommendedLoad: string;
  videoUrl: string;
  /**
   * Groupe musculaire ciblé par cet exercice précis (voir MuscleGroup dans
   * lib/training-metrics.ts). Optionnel : si absent, l'analyse de charge
   * retombe sur le muscleGroups de la séance parente.
   */
  muscleGroup?: string;
  /**
   * Identité STABLE de l'exercice dans la banque (`exercise_library`) —
   * feat/student-previous-set-performance : clé de correspondance prioritaire
   * pour retrouver la dernière performance passée du même exercice (le nom
   * normalisé n'est que le fallback). Optionnelle/null : exercice créé en
   * texte libre, séance mock ou antérieure à la banque.
   */
  libraryExerciseId?: string | null;
  /**
   * RPE CIBLE prescrit par le coach ("8" ou séquence "8-8-9" — voir
   * AdminExercise.recommendedRpe). Le placeholder RPE des séries suit
   * EXCLUSIVEMENT : saisie élève > cette prescription > « RPE » — le RPE
   * historique reste cantonné à la ligne « Dernières perfs ».
   */
  recommendedRpe?: string | null;
  /**
   * Prescription d'intensité structurée (lot R4) — voir
   * `lib/force/prescription.ts`. Absente : exercice sans prescription
   * structurée, c'est-à-dire tout l'existant.
   */
  prescriptionForce?: PrescriptionForceTexte;
}

export interface WorkoutSession {
  id: string;
  programId: string;
  day: string;
  /**
   * Numéro de semaine de la séance dans le programme — identique à
   * `program_weeks.week_number` et à `AdminWorkoutSession.weekNumber`.
   *
   * Avec `day`, il forme l'OCCURRENCE PROGRAMMÉE de la séance, qui est la
   * clé de la progression automatique : la référence de charge est le même
   * jour, la semaine précédente (voir lib/occurrence-programmee.ts).
   *
   * OPTIONNEL : les séances de démonstration et les snapshots hors ligne
   * écrits avant ce chantier ne le portent pas. Absent, aucun indicateur de
   * progression ne s'affiche — jamais une occurrence devinée.
   */
  weekNumber?: number;
  name: string;
  muscleGroups: string;
  durationMinutes: number;
  warmup: string;
  exercises: Exercise[];
  coachNotes: string;
  /**
   * Type de séance et blocs cardio (V3), passés tels quels depuis
   * AdminWorkoutSession par toEleveWorkoutSession (voir
   * lib/training-schedule.ts) — réutilise directement SessionType/
   * AdminCardioBlock plutôt que dupliquer ces types côté élève. Optionnels
   * pour rester compatibles avec les séances mock/anciennes qui n'ont pas ce
   * champ ; voir components/student/CardioBlocksSection.tsx pour l'affichage.
   */
  sessionType?: SessionType;
  cardioBlocks?: AdminCardioBlock[];
  /**
   * Liste canonique ordonnée des blocs de la séance (chantier multi-blocs).
   * Propagée telle quelle depuis AdminWorkoutSession.blocks — déjà composée par
   * lib/supabase/programs.ts (couleurs, ordre, exercices/prescriptions réels).
   * SOURCE d'affichage élève (cartes de séance, carte de chaleur musculaire) :
   * les composants ne reconstruisent JAMAIS l'affichage depuis
   * exercises[]/cardioBlocks[]. Optionnel pour rester compatible avec les
   * séances mock/anciennes.
   */
  blocks?: TrainingBlock[];
  /** Photo bannière (V3, chantier module Programmation étape 4) — voir AdminWorkoutSession.bannerUrl. */
  bannerUrl?: string | null;
}

/**
 * Retour élève pour une série d'un exercice. Forme prête pour une future
 * table Supabase `exercise_set_feedback` (une ligne par série renseignée).
 */
export interface ExerciseSetFeedback {
  studentId: string;
  sessionId: string;
  exerciseId: string;
  setNumber: number;
  loadUsed: string;
  repsDone: string;
  /**
   * RPE de LA série, valeur de champ ("" = non saisi) — chantier
   * feat/student-previous-set-performance (option B) : le RPE se saisit
   * désormais par série et s'enregistre dans exercise_set_feedback.rpe.
   */
  rpe: string;
  /**
   * RIR RÉALISÉ de la série (lot R4), valeur de champ (« » ou absent = non
   * saisi). Distinct du RIR prescrit, jamais prérempli avec lui. Absent des
   * brouillons antérieurs au lot R4 : lu comme « ».
   */
  rir?: string;
}

/**
 * Retour élève pour un exercice complet de la séance (regroupe les séries
 * + le ressenti sur cet exercice). Correspond à une future table Supabase
 * `exercise_feedback`, liée à `exercise_set_feedback` par exerciseId.
 */
export interface ExerciseFeedback {
  studentId: string;
  sessionId: string;
  exerciseId: string;
  exerciseName: string;
  sets: ExerciseSetFeedback[];
  rpe: number | null;
  comment: string;
}

/**
 * Retour élève global pour une séance entière. Correspond à une future
 * table Supabase `workout_feedback`, liée à `exercise_feedback` par
 * sessionId + studentId. Persisté en mock dans le même localStorage que le
 * reste de l'espace admin (voir AdminStudentFeedback plus bas, converti
 * depuis ce type au moment de l'envoi) pour que le retour saisi par
 * l'élève apparaisse immédiatement dans /admin/retours.
 */
export interface StudentWorkoutFeedback {
  id: string;
  studentId: string;
  sessionId: string;
  programId: string | null;
  completed: boolean;
  exercises: ExerciseFeedback[];
  globalRpe: number | null;
  globalComment: string;
  pain: string;
  submittedAt: string;
}

export type MealPlanStatus = "actif" | "ancien" | "prochain";

export interface MealPlan {
  id: string;
  name: string;
  goal: string;
  calories: number;
  protein: number;
  carbs: number;
  fat: number;
  status: MealPlanStatus;
}

export type MealSlot =
  | "Petit déjeuner"
  | "Collation matin"
  | "Midi"
  | "Collation après-midi"
  | "Dîner"
  | "Compléments";

export interface Meal {
  slot: MealSlot;
  name: string;
  calories: number;
  protein: number;
  carbs: number;
  fat: number;
}

export interface HydrationAndSupplements {
  waterTarget: string;
  supplements: string[];
  tipOfTheDay: string;
}

export type DocumentCategory = "nutrition" | "entrainement" | "administratif";
export type DocumentType = "pdf" | "vidéo" | "lien" | "guide" | "image" | "texte";
/** "global" : visible de tout élève actif dès publié, sans assignation. "assigned" : visible seulement des élèves assignés. */
export type DocumentVisibility = "global" | "assigned";

export interface DocumentItem {
  id: string;
  title: string;
  description: string;
  type: DocumentType;
  category: DocumentCategory;
  addedAt: string;
}

export interface WeightEntry {
  month: string;
  kg: number;
}

export interface CoachNotification {
  id: string;
  message: string;
  time: string;
  unread: boolean;
}

export type BodyMeasurementUnit = "cm" | "kg";

export type BodyMeasurementType =
  | "poids"
  | "cou"
  | "epaules"
  | "poitrine"
  | "taille"
  | "nombril"
  | "hanches"
  | "bras-droit"
  | "bras-gauche"
  | "avant-bras-droit"
  | "avant-bras-gauche"
  | "cuisse-droite"
  | "cuisse-gauche"
  | "mollet-droit"
  | "mollet-gauche";

/**
 * Une mensuration suivie dans le temps. `id` correspond au futur
 * measurementId d'une table Supabase `body_measurement` (une ligne par type
 * de mensuration et par élève, mise à jour à chaque relevé).
 */
export interface BodyMeasurement {
  id: string;
  studentId: string;
  type: BodyMeasurementType;
  unit: BodyMeasurementUnit;
  startValue: number;
  currentValue: number;
  note: string;
  lastUpdatedAt: string;
}

/**
 * Mesure personnalisée définie librement par l'élève (ex: "Tour de
 * cheville"). Correspond à une future table Supabase `custom_measurement`,
 * distincte de `body_measurement` car le type/l'unité ne sont pas fixés à
 * l'avance.
 */
export interface CustomMeasurement {
  id: string;
  studentId: string;
  name: string;
  unit: string;
  startValue: number;
  currentValue: number;
  note: string;
  lastUpdatedAt: string;
}

/**
 * Un relevé daté d'une mensuration (préréglée ou personnalisée). Complète
 * BodyMeasurement/CustomMeasurement — qui ne gardent que la valeur de
 * départ et la valeur actuelle — par un vrai journal chronologique, pour
 * l'affichage "Historique" et une future table Supabase `measurement_log`.
 * `key` vaut le BodyMeasurementType pour une mensuration préréglée, ou l'id
 * de la CustomMeasurement pour une mesure personnalisée.
 */
export interface MeasurementLogEntry {
  id: string;
  studentId: string;
  key: string;
  label: string;
  value: number;
  unit: string;
  measuredAt: string;
  note: string;
  createdAt: string;
}

export interface FoodPreferences {
  studentId: string;
  liked: string[];
  disliked: string[];
  intolerances: string[];
  allergies: string[];
  diet: string;
  mealsPerDay: number;
  mealTimes: string[];
  socialConstraints: string;
  updatedAt: string;
}

export interface SportPreferences {
  studentId: string;
  mainGoal: string;
  sports: string[];
  equipment: string[];
  location: string;
  sessionsPerWeek: number;
  preferredExercises: string[];
  exercisesToAvoid: string[];
  weeklyAvailability: string[];
  updatedAt: string;
}

/* ─── Budget calorique hebdomadaire (Nutrition) ───
 * Types préparés pour une future persistance Supabase : chaque enregistrement
 * porte déjà ses clés de liaison (studentId, planId, dayId, weekStartDate).
 */

export type NutritionGoalType =
  | "perte-de-poids"
  | "maintien"
  | "prise-de-masse"
  | "performance";

export interface MacroTarget {
  calories: number;
  protein: number;
  carbs: number;
  fat: number;
}

export interface MacroActual {
  calories: number;
  protein: number;
  carbs: number;
  fat: number;
}

export interface MealFoodItem {
  name: string;
  quantity: string;
}

export interface PlannedMeal {
  id: string;
  planId: string;
  dayId: string;
  slot: MealSlot;
  name: string;
  items: MealFoodItem[];
  macros: MacroTarget;
  coachNotes: string;
}

export type NutritionDayStatus = "non-commence" | "en-cours" | "valide";

/**
 * Saisie manuelle de l'élève pour une journée. Forme prête pour une future
 * table Supabase `actual_daily_intake` (une ligne par journée validée).
 */
export interface ActualDailyIntake {
  studentId: string;
  planId: string;
  dayId: string;
  macros: MacroActual;
  comment: string;
  hunger: string;
  energy: string;
  digestion: string;
  validatedAt: string;
}

export interface NutritionDay {
  id: string;
  planId: string;
  weekStartDate: string;
  day: string;
  isToday?: boolean;
  status: NutritionDayStatus;
  target: MacroTarget;
  meals: PlannedMeal[];
  actual: ActualDailyIntake | null;
}

/**
 * Plan alimentaire complet, avec sa semaine type (Lundi → Dimanche).
 * Correspond à une future table Supabase `nutrition_plan`, reliée à
 * `nutrition_day` par planId.
 */
export interface NutritionPlan {
  id: string;
  studentId: string;
  name: string;
  goalType: NutritionGoalType;
  dailyTarget: MacroTarget;
  weeklyTargetCalories: number;
  status: MealPlanStatus;
  shoppingList: string[];
  days: NutritionDay[];
}

/**
 * Vue calculée du budget calorique de la semaine. Pourrait correspondre à
 * une vue matérialisée Supabase (`weekly_nutrition_summary`) recalculée à
 * chaque validation de journée.
 */
export interface WeeklyNutritionSummary {
  studentId: string;
  planId: string;
  weekStartDate: string;
  weeklyTargetCalories: number;
  consumedCalories: number;
  remainingCalories: number;
  daysValidated: number;
  daysRemaining: number;
  recommendedDailyAverage: number;
}

export type NutritionAdjustmentTone =
  | "no-data"
  | "on-track"
  | "over"
  | "under"
  | "week-complete";

/**
 * Recommandation affichée dans la carte "Ajustement semaine", dérivée du
 * WeeklyNutritionSummary. Porte ses propres clés de liaison pour pouvoir,
 * plus tard, journaliser les recommandations envoyées à l'élève.
 */
export interface NutritionAdjustment {
  studentId: string;
  planId: string;
  weekStartDate: string;
  tone: NutritionAdjustmentTone;
  message: string;
  summary: WeeklyNutritionSummary;
}

/* ─── Bibliothèque de documents ───
 * Types préparés pour une future persistance Supabase : DocumentResource
 * correspondrait à une table `document_resource`, StudentDocumentAccess à
 * une table de liaison `student_document_access` (clé composite
 * studentId + documentId) qui porte le viewedAt par élève — un même
 * document assigné à plusieurs élèves peut donc être "nouveau" pour l'un
 * et "consulté" pour l'autre.
 */

/** Dérivé de StudentDocumentAccess.viewedAt : jamais consulté vs consulté. */
export type DocumentStatus = "nouveau" | "consulté";

export interface DocumentResource {
  id: string;
  title: string;
  description: string;
  type: DocumentType;
  category: DocumentCategory;
  createdAt: string;
  important: boolean;
  assignedStudentIds: string[];
  previewContent: string;
  fileUrl?: string;
  videoUrl?: string;
  externalUrl?: string;
  relatedDocumentIds: string[];
  /**
   * Niveau de déblocage progressif (voir DocumentDistributionMode côté
   * admin) : level 1 dispo dès le début du coaching, puis un niveau de
   * plus tous les `unlockIntervalWeeks` (voir lib/documents.ts).
   */
  level: number;
  distributionMode: DocumentDistributionMode;
}

export interface StudentDocumentAccess {
  studentId: string;
  documentId: string;
  viewedAt: string | null;
}

/* ─── Profil élève ───
 * Types préparés pour une future persistance Supabase : chaque enregistrement
 * porte déjà studentId (et updatedAt le cas échéant) pour correspondre
 * directement à de futures tables (progress_photo, body_measurement déjà
 * défini plus haut, food_preference, sport_preference, injury_note,
 * student_goal...).
 */

export type ProgressPhotoType = "avant" | "actuelle" | "objectif" | "mensuelle";

/**
 * Angle de prise de vue (chantier "supabase-progress-photos-before-after-export").
 * Distinct de ProgressPhotoType ci-dessus, qui reste le *rôle* de la photo
 * (avant/actuelle/objectif/mensuelle) — les deux colonnes coexistent, voir
 * docs/supabase-progress-photos-before-after-export-model.md.
 */
export type ProgressPhotoAngle = "face" | "profil" | "dos" | "autre";

export type ProgressPhotoStatus = "active" | "archived";

/**
 * Photo de progression. `imageUrl` est une URL objet locale
 * (URL.createObjectURL) tant qu'aucun backend n'est connecté ; `storagePath`
 * est préparé pour recevoir le chemin retourné par Supabase Storage une fois
 * l'upload réel branché (photoId = id).
 *
 * Les champs ci-dessous (photoType → updatedAt) sont optionnels : ajoutés
 * par le chantier "supabase-progress-photos-before-after-export" pour le
 * vrai upload Storage + comparaison avant/après, sans casser les usages
 * existants (mock data/admin.ts, data/student.ts, AddProgressPhotoModal...)
 * qui ne les renseignent pas.
 */
export interface ProgressPhoto {
  id: string;
  studentId: string;
  type: ProgressPhotoType;
  date: string;
  weightKg: number | null;
  note: string;
  imageUrl: string | null;
  storagePath: string | null;
  pending: boolean;
  photoType?: ProgressPhotoAngle;
  uploadedBy?: string | null;
  fileName?: string | null;
  fileSizeBytes?: number | null;
  fileMimeType?: string | null;
  isBeforeCandidate?: boolean;
  isAfterCandidate?: boolean;
  status?: ProgressPhotoStatus;
  createdAt?: string;
  updatedAt?: string;
}

/**
 * Notes blessures/contraintes d'un élève. Correspond à une future table
 * Supabase `injury_note` (une ligne par élève, mise à jour par le coach
 * et/ou l'élève).
 */
export interface InjuryNote {
  studentId: string;
  currentInjuries: string[];
  pastInjuries: string[];
  recurringPain: string[];
  movementsToAvoid: string[];
  coachRemarks: string;
  updatedAt: string;
}

export type GoalPriority = "haute" | "moyenne" | "basse";

export type GoalIndicator =
  | "poids"
  | "mensurations"
  | "photos"
  | "performance"
  | "énergie"
  | "digestion"
  | "sommeil";

/**
 * Objectifs de l'élève. Correspond à une future table Supabase
 * `student_goal` (une ligne par élève, éditable par le coach).
 */
export interface StudentGoal {
  studentId: string;
  mainGoal: string;
  secondaryGoals: string[];
  targetDate: string;
  priority: GoalPriority;
  trackedIndicators: GoalIndicator[];
  updatedAt: string;
}

/* ─── Interface admin coach ───
 * Types mockés pour l'espace /admin, tenus séparés du modèle élève
 * (types/index.ts ci-dessus) car l'admin gère une liste de plusieurs
 * élèves fictifs plutôt qu'un seul élève connecté. Chaque entité porte
 * déjà id (+ studentId le cas échéant) et createdAt/updatedAt pour
 * correspondre directement à de futures tables Supabase ; les relations
 * many-to-many (contenu ↔ élèves) sont représentées des deux côtés
 * (assignedStudentIds sur le contenu, assignedProgramIds/... sur
 * l'élève) — pratique en mock, et prête à devenir une vraie table de
 * liaison (`assignment`) plus tard.
 */

export type AdminContentStatus = "brouillon" | "actif" | "archivé";
export type AdminDocumentStatus = "brouillon" | "publié" | "archivé";

/**
 * Note privée du coach sur un élève. Correspond à une future table
 * Supabase `coach_note`.
 */
export interface CoachNote {
  id: string;
  studentId: string;
  text: string;
  createdAt: string;
}

export interface AdminFoodPreferences {
  liked: string[];
  disliked: string[];
  intolerances: string[];
  diet: string;
}

export interface AdminSportPreferences {
  sports: string[];
  equipment: string[];
  preferredExercises: string[];
  exercisesToAvoid: string[];
}

/**
 * Fiche élève côté admin. Correspond à une future table Supabase
 * `student` (le compte élève lui-même, distinct du profil élève détaillé
 * qu'il édite dans /profil).
 *
 * measurements/customMeasurements/progressPhotos/weightHistory réutilisent
 * volontairement les mêmes types que le profil élève (BodyMeasurement,
 * CustomMeasurement, ProgressPhoto, WeightEntry) plutôt que d'en dupliquer
 * une version admin : quand un élève admin correspond au compte élève
 * connecté (même id que StudentProfile.id), ces données sont lues/écrites
 * via le même hook useStudentProfile et le même localStorage, donc une
 * modification admin apparaît immédiatement dans /profil.
 */
export interface AdminStudent {
  id: string;
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  age: number;
  heightCm: number;
  currentWeightKg: number;
  startWeightKg: number;
  targetWeightKg: number;
  goal: string;
  level: string;
  trainingFrequencyPerWeek: number;
  trainingLocation: string;
  status: StudentAccountStatus;
  startDate: string;
  lastLoginAt: string | null;
  foodPreferences: AdminFoodPreferences;
  sportPreferences: AdminSportPreferences;
  injuries: string;
  weightHistory: WeightEntry[];
  measurements: BodyMeasurement[];
  customMeasurements: CustomMeasurement[];
  measurementHistory: MeasurementLogEntry[];
  progressPhotos: ProgressPhoto[];
  /** Fiche paiement mockée de l'élève (voir StudentPaymentProfile plus bas). */
  paymentProfile: StudentPaymentProfile;
  assignedProgramIds: string[];
  assignedNutritionPlanIds: string[];
  assignedDocumentIds: string[];
  coachNotes: CoachNote[];
  createdAt: string;
  updatedAt: string;
  /**
   * Type d'accès (chantier module Programmation, étape 6) : "coaching"
   * (défaut, comportement historique — accès complet) ou "programme_seul"
   * (compte auto-créé après achat/réclamation d'un programme public sur la
   * home page — accès restreint à /entrainement uniquement, voir
   * lib/supabase/guards.ts). Optionnel : absent = "coaching" en mock.
   */
  accessType?: "coaching" | "programme_seul";
}

export type StudentAccountStatus = "actif" | "pause" | "terminé";

/* ─── Paiement élève (admin) ───
 * Types mockés (aucun paiement réel, aucune donnée bancaire) préparés pour
 * une future intégration Supabase + prestataire de paiement : chaque
 * entité porte déjà studentId/paymentId et createdAt/updatedAt.
 */

export type PaymentStatus = "à jour" | "en attente" | "en retard" | "terminé";

export type PaymentMethod = "virement" | "carte" | "espèces" | "chèque" | "autre";

/**
 * Historique d'un versement reçu pour le coaching d'un élève. Correspond à
 * une future table Supabase `student_payment_entry`.
 */
export interface StudentPaymentEntry {
  paymentId: string;
  studentId: string;
  amount: number;
  date: string;
  method: PaymentMethod;
  note: string;
  status: PaymentStatus;
  createdAt: string;
  updatedAt: string;
}

/**
 * Fiche paiement d'un élève (une par élève) : offre souscrite, prix,
 * échéancier et statut global. Correspond à une future table Supabase
 * `student_payment_profile`, reliée à `student_payment_entry` par
 * studentId. Toutes les données ici sont mockées à des fins de
 * démonstration — aucun paiement réel n'est traité.
 */
export interface StudentPaymentProfile {
  studentId: string;
  offerName: string;
  monthlyPriceEuros: number;
  durationMonths: number;
  totalPriceEuros: number;
  paidAmountEuros: number;
  status: PaymentStatus;
  method: PaymentMethod;
  nextPaymentDate: string | null;
  installmentsTotal: number;
  installmentsPaid: number;
  entries: StudentPaymentEntry[];
  createdAt: string;
  updatedAt: string;
}

export type AdminRepsValue = string; // "8" | "8-10" | "12-15" | "AMRAP" ...

export interface AdminExercise {
  id: string;
  order: number;
  name: string;
  sets: number;
  reps: AdminRepsValue;
  restSeconds: number;
  tempo: string;
  recommendedLoad: string;
  /**
   * RPE CIBLE prescrit (`workout_exercises.recommended_rpe`, chantier
   * feat/student-previous-set-performance) : "8" (toutes les séries) ou
   * séquence par série "8-8-9" (série N = N-ième valeur ; au-delà de la
   * séquence, aucune prescription). Entiers 1-10. "" / absent = aucune
   * prescription — tout l'historique antérieur.
   */
  recommendedRpe?: string;
  videoUrl: string;
  notes: string;
  /**
   * Groupe musculaire ciblé par cet exercice précis (voir MuscleGroup dans
   * lib/training-metrics.ts). Optionnel : si absent, l'analyse de charge
   * retombe sur le muscleGroup de la séance parente.
   */
  muscleGroup?: string;
  /**
   * Référence vers l'exercice de la banque (`exercise_library`) dont cet
   * exercice de séance a été créé, s'il y en a une — voir
   * lib/supabase/exercise-library.ts. Les champs ci-dessus restent copiés
   * par valeur (nom, vidéo, groupe musculaire...) et modifiables librement
   * pour ce programme précis, sans jamais être réécrits par une future
   * modification de l'exercice source dans la banque. Absente pour tout
   * exercice créé en texte libre ou avant ce chantier.
   */
  libraryExerciseId?: string;
  /**
   * Prescription d'intensité structurée (lot R4, colonnes `intensite_*`,
   * `charges_directes_kg`, `charge_unite`) — forme éditable, voir
   * `lib/force/prescription.ts`. Absente : aucune prescription structurée,
   * et la clé n'est alors pas envoyée à l'enregistrement (colonnes conservées).
   */
  prescriptionForce?: PrescriptionForceTexte;
}

/** Type de séance (V3 cardio) — voir workout_sessions.session_type. */
export type SessionType = "strength" | "cardio" | "mixed";

/**
 * Type de cardio d'un bloc (training_blocks.cardio_type — voir migration
 * 20260716_training_v3_cardio_foundation.sql pour la liste exacte des 21
 * valeurs autorisées côté base).
 */
export type CardioType =
  | "continuous_run"
  | "easy_run"
  | "long_run"
  | "tempo_run"
  | "threshold_intervals"
  | "vma_intervals"
  | "short_intervals"
  | "long_intervals"
  | "fartlek"
  | "hill_repeats"
  | "sprint_repeats"
  | "run_walk"
  | "warmup_run"
  | "cooldown_run"
  | "race_pace"
  | "time_trial"
  | "vma_test"
  | "luc_leger"
  | "hyrox_run"
  | "cardio_machine"
  | "custom_cardio";

/** Machine cardio de salle (training_blocks.machine_type), pertinent seulement si cardioType = "cardio_machine". */
export type MachineType = "treadmill" | "bike" | "rower" | "skierg" | "elliptical" | "air_bike" | "stepper" | "other";

/**
 * Type de segment cardio stocké en base (training_prescriptions.segment_type
 * autorise aussi "work"/"recovery" pour un usage futur plus fin — voir
 * migration V3). Ce builder ne génère volontairement que ces 4 valeurs :
 * un "repeat_group" porte lui-même ses champs travail/récupération
 * (repetitions + durée/distance de travail + durée/distance de
 * récupération) plutôt que des lignes enfants "work"/"recovery" séparées,
 * pour un formulaire simple à éditer côté coach.
 */
export type CardioSegmentType =
  | "single"
  | "repeat_group"
  | "ramp_up"
  | "ramp_down"
  /*
   * ⚠️ `work` ET `recovery` NE SONT PAS NOUVEAUX. Ils existent dans
   * `training_prescriptions.segment_type` depuis la migration V3 cardio
   * (20260716075715) et portent « effort » et « contre-effort » — les tests SQL
   * du dépôt les écrivent déjà. Le builder cardio les EXPOSE au lieu d'inventer
   * `effort`/`counter_effort`, ce qui aurait donné deux noms à une seule notion.
   *
   * `warmup` et `cooldown`, eux, manquaient : ils sont ajoutés au CHECK par la
   * migration 20260930100000 (NON APPLIQUÉE).
   */
  | "work"
  | "recovery"
  | "warmup"
  | "cooldown";

/**
 * Sport d'un bloc cardio (`training_blocks.sport`, migration 20260930100000 —
 * NON APPLIQUÉE).
 *
 * ⚠️ INDISPENSABLE DÈS QU'UNE INTENSITÉ EST EXPRIMÉE EN ZONE OU EN POURCENTAGE.
 * « Z3 » se convertit contre la VMA en course, le FTP ou la PMA à vélo, la VMA
 * natation à la nage : sans sport, la conversion serait arbitraire. Absent
 * (`undefined`), aucune conversion n'est tentée et l'écran le dit.
 */
export type SportCardio = "course" | "velo" | "natation" | "autre";

/** Type d'intensité ciblée d'un segment (training_prescriptions.intensity_target_type). */
export type IntensityTargetType =
  | "vma_percentage"
  | "speed_kmh"
  | "pace"
  | "heart_rate_zone"
  | "heart_rate_percentage"
  | "rpe"
  | "power"
  | "race_pace"
  | "free"
  | "custom"
  /** Zone d'intensité 1 à 7 du barème iDO (`target_zone`). */
  | "zone"
  /** Pourcentage du FTP (`target_power_percentage`). */
  | "ftp_percentage"
  /** Pourcentage de la PMA (`target_power_percentage`). */
  | "pma_percentage";

/**
 * Segment d'un bloc cardio (training_prescriptions avec block_id renseigné
 * et exercise_id nul — voir lib/supabase/programs.ts). Un segment "single",
 * "ramp_up" ou "ramp_down" décrit un effort continu (durationSeconds et/ou
 * distanceMeters) ; un "repeat_group" décrit un fractionné répété
 * `repetitions` fois : effort (durationSeconds/distanceMeters) puis
 * récupération (recoveryDurationSeconds/recoveryDistanceMeters).
 */
export interface AdminCardioSegment {
  id: string;
  order: number;
  segmentType: CardioSegmentType;
  title: string;
  repetitions?: number;
  durationSeconds?: number;
  distanceMeters?: number;
  elevationGainMeters?: number;
  inclinePercentage?: number;
  recoveryDurationSeconds?: number;
  recoveryDistanceMeters?: number;
  intensityTargetType: IntensityTargetType;
  targetVmaPercentage?: number;
  targetSpeedKmh?: number;
  targetPaceSecondsPerKm?: number;
  targetHrPercentage?: number;
  targetHrZone?: string;
  targetPowerWatts?: number;
  targetCadence?: number;
  /**
   * Zone d'intensité prescrite, 1 à 7 (`training_prescriptions.target_zone`).
   * Distincte de `targetHrZone`, qui est le TEXTE LIBRE historique
   * (« Zone 3 », « 1-2 ») et que 343 lignes de production utilisent encore.
   */
  targetZone?: number;
  /** % FTP ou % PMA selon `intensityTargetType` (`target_power_percentage`). */
  targetPowerPercentage?: number;
  /**
   * ⚠️ PORTE LE RPE DANS LE BUILDER EXISTANT, et pas une borne d'intensité.
   * `training_prescriptions.target_rpe` existe (CHECK 0-10, demi-points) mais
   * n'est ni écrite ni lue par l'application, et la RPC ne la connaît pas :
   * changer de colonne demanderait de réécrire la RPC ET de reprendre les
   * lignes déjà posées. L'incohérence est SIGNALÉE, pas corrigée en silence.
   */
  intensityMin?: number;
  intensityMax?: number;
  surface?: string;
  terrain?: string;
  equipmentType?: string;
  coachNotes?: string;
}

/** Bloc cardio d'une séance (training_blocks avec block_type = "cardio"). */
export interface AdminCardioBlock {
  id: string;
  order: number;
  title: string;
  cardioType: CardioType;
  machineType?: MachineType;
  /** Sport du bloc — voir `SportCardio`. Absent = aucune conversion tentée. */
  sport?: SportCardio;
  /**
   * Nombre de séries du bloc (`training_blocks.rounds`).
   *
   * ⚠️ LA COLONNE EXISTAIT DÉJÀ, VIDE. `rounds` est posée depuis
   * 20260716075715 pour les formats AMRAP/EMOM et porte 0 ligne : les séries
   * d'un bloc cardio y vont, plutôt que dans une colonne `cardio_rounds`
   * jumelle.
   */
  rounds?: number;
  segments: AdminCardioSegment[];
}

/* ─────────────────────────────────────────────────────────────────────
 * Modèle « multi-blocs » (chantier feature/multi-block-training-sessions,
 * Lot 1 — juillet 2026).
 *
 * Une séance est une LISTE UNIQUE ET ORDONNÉE de blocs (`blocks[]`), chaque
 * bloc portant sa `category` et son `position` dans la MÊME séquence —
 * c'est ce qui autorise l'ordre libre (cardio → muscu → cardio…),
 * contrairement aux deux tableaux séparés `exercises[]` / `cardioBlocks[]`
 * qui imposaient mécaniquement muscu-puis-cardio.
 *
 * Deux catégories seulement (décision Jules — pas de Hyrox) : "strength" et
 * "cardio". Le type GLOBAL de séance n'est JAMAIS saisi : il est DÉRIVÉ des
 * blocs (deriveSessionType, lib/training-blocks.ts).
 *
 * Lot 1 = modèle + lecture compatible UNIQUEMENT. Ces types sont additifs,
 * `blocks?` reste optionnel, et à ce stade RIEN n'écrit ces blocs en base
 * ni ne change l'interface : la projection depuis les données existantes
 * (`exercises[]` + `cardioBlocks[]`) vit dans lib/training-blocks.ts.
 * ───────────────────────────────────────────────────────────────────── */

/** Catégorie d'un bloc (décision Jules : 2 catégories, pas de Hyrox). */
export type TrainingBlockCategory = "strength" | "cardio";

/** Exercice de musculation d'un bloc `strength` — alias de la forme existante `AdminExercise`. */
export type StrengthExercise = AdminExercise;

/**
 * Ligne cardio d'un bloc `cardio` — alias de la forme existante
 * `AdminCardioSegment`. Nommée « prescription » dans le modèle multi-blocs
 * pour coller à la table `training_prescriptions` (source de vérité).
 */
export type CardioPrescription = AdminCardioSegment;

/** Bloc de musculation dans la liste ordonnée d'une séance. */
export interface StrengthTrainingBlock {
  id: string;
  sessionId?: string;
  category: "strength";
  position: number;
  title: string | null;
  colorKey: string;
  exercises: StrengthExercise[];
}

/** Bloc cardio dans la liste ordonnée d'une séance. */
export interface CardioTrainingBlock {
  id: string;
  sessionId?: string;
  category: "cardio";
  position: number;
  title: string | null;
  colorKey: string;
  cardioType: CardioType;
  machineType?: MachineType;
  /** Sport du bloc — voir `SportCardio`. */
  sport?: SportCardio;
  /** Séries du bloc (`training_blocks.rounds`, colonne existante et vide). */
  rounds?: number;
  prescriptions: CardioPrescription[];
}

/** Bloc d'entraînement — union discriminée par `category`. */
export type TrainingBlock = StrengthTrainingBlock | CardioTrainingBlock;

/**
 * Type global d'une séance — toujours DÉRIVÉ des blocs, jamais saisi :
 * - aucun bloc            → "rest"
 * - blocs `strength` seuls → "strength"
 * - blocs `cardio` seuls   → "cardio"
 * - au moins un de chaque   → "mixed"
 */
export type DerivedSessionType = "strength" | "cardio" | "mixed" | "rest";

export interface AdminWorkoutSession {
  id: string;
  programId: string;
  weekNumber: number;
  day: string;
  isRestDay: boolean;
  name: string;
  muscleGroup: string;
  durationMinutes: number;
  warmup: string;
  coachNotes: string;
  exercises: AdminExercise[];
  /**
   * Type de séance (V3 cardio). Optionnel pour rester compatible avec les
   * données mock/anciennes séances qui n'ont pas encore ce champ —
   * normaliser avec `session.sessionType ?? "strength"` avant utilisation
   * (voir lib/cardio.ts).
   */
  sessionType?: SessionType;
  /**
   * Blocs cardio (V3). Optionnel pour la même raison que sessionType —
   * normaliser avec `session.cardioBlocks ?? []`.
   */
  cardioBlocks?: AdminCardioBlock[];
  /**
   * Photo bannière de la séance (URL publique, bucket Storage "banners" —
   * chantier module Programmation, étape 4). Optionnel, null/absent = pas de
   * bannière.
   */
  bannerUrl?: string | null;
  /**
   * Liste unique et ordonnée des blocs de la séance (chantier multi-blocs,
   * Lot 1). Optionnel et ADDITIF : tant que la lecture/écriture Supabase
   * n'est pas basculée (lots suivants), ce champ est peuplé à la demande par
   * `toOrderedBlocks(session)` (lib/training-blocks.ts) à partir de
   * `exercises[]` + `cardioBlocks[]`. Ne pas encore le considérer comme la
   * source de vérité persistée.
   */
  blocks?: TrainingBlock[];
  /**
   * Version de la séance au moment du chargement (chaîne timestamptz PostgreSQL
   * EXACTE, jamais convertie en Date JS). Sert de `expectedUpdatedAt` pour
   * l'optimistic lock de la RPC (Lot 3B) : la sauvegarde compare cette version
   * du SNAPSHOT à la version en base, sans relecture après écriture. Absent
   * pour une séance nouvellement créée dans le builder (pas encore persistée).
   */
  updatedAt?: string;
  /**
   * Date réelle de la séance (`workout_sessions.scheduled_date`, migration
   * 20260930100000 — NON APPLIQUÉE).
   *
   * ⚠️ `null`/absent VEUT DIRE « DATE CALCULÉE », JAMAIS « PAS DE DATE ». Les
   * 847 séances de production n'en ont aucune : la date se déduit de
   * `assignments.program_start_date` (voir lib/calendrier-athlete.ts). La
   * colonne est une SURCHARGE, posée quand le coach déplace une séance.
   */
  scheduledDate?: string | null;
}

/**
 * Modèle de séance réutilisable (V3 étape 4 — table `session_templates`,
 * voir lib/supabase/session-templates.ts). Contenu copié par valeur dans la
 * séance cible au moment de l'application du modèle (mêmes principes que
 * l'ajout d'un exercice depuis la banque) — une future modification du
 * modèle n'affecte jamais une séance déjà construite depuis celui-ci.
 */
export interface SessionTemplate {
  id: string;
  name: string;
  description: string;
  sessionType: SessionType;
  muscleGroup: string;
  durationMinutes: number | null;
  /**
   * Vue LEGACY du contenu (affichage uniquement — compteurs de la banque de
   * séances). Pour un modèle canonique, dérivée en lecture depuis `blocks[]` ;
   * jamais la source de vérité persistée.
   */
  content: {
    warmup: string;
    coachNotes: string;
    exercises: AdminExercise[];
    cardioBlocks: AdminCardioBlock[];
  };
  /**
   * Blocs canoniques du modèle (dernière passe Lot 4). Source de vérité pour
   * l'application d'un modèle dans le builder : un modèle canonique les porte
   * directement ; un ancien modèle legacy est normalisé UNE fois à la lecture
   * (voir lib/session-template-content.ts). Les ids sont régénérés à
   * l'application (`templateBlocksForApply`).
   */
  blocks: TrainingBlock[];
  createdAt: string;
  updatedAt: string;
}

/**
 * Programme d'entraînement créé par le coach. Composé depuis les tables
 * Supabase `programs`/`program_weeks`/`workout_sessions`/`workout_exercises`
 * quand elles ont au moins un programme réel (voir lib/supabase/programs.ts),
 * sinon mock/localStorage (useAdminData) — même forme dans les deux cas.
 */
/**
 * LE STRICT NÉCESSAIRE D'UNE LISTE ADMINISTRATIVE DE PROGRAMMES.
 *
 * ════════════════════════════════════════════════════════════════════════
 * POURQUOI UN TYPE À PART, ET NON UN `AdminProgram` À MOITIÉ REMPLI
 * ════════════════════════════════════════════════════════════════════════
 * Mesuré sur la base de production le 08/09/2026 : lire un programme COMPLET
 * coûte 887 641 octets, dont 782 276 — 88 % — d'exercices, de blocs et de
 * prescriptions. Les listes `/admin`, `/admin/programmes` et `/admin/eleves`
 * n'en affichent pas un seul : elles montrent un nom, un objectif, un niveau,
 * une durée, un compte de séances et les élèves assignés.
 *
 * ⚠️ RENDRE UN `AdminProgram` AVEC `exercises: []` AURAIT ÉTÉ LE PIÈGE. Le
 * type aurait menti : une page lisant `session.exercises` aurait reçu un
 * tableau vide — pas une erreur, pas un écran cassé, juste des métriques
 * fausses et silencieuses. Un type DISTINCT fait échouer la compilation à la
 * place, ce qui est la seule façon de rendre l'erreur impossible plutôt
 * qu'improbable.
 *
 * ⚠️ L'ASSIGNABILITÉ VA DANS UN SEUL SENS, ET C'EST VOULU. `AdminWorkoutSession`
 * porte `weekNumber` et `isRestDay` : un `AdminProgram` est donc structurellement
 * acceptable là où un résumé est attendu — c'est ce qui permet au repli mock et
 * aux pages complètes de traverser sans conversion. L'inverse est refusé par
 * TypeScript : un résumé ne peut jamais servir là où le détail est requis.
 */
export interface AdminProgramSummarySession {
  /**
   * L'identifiant de la séance.
   *
   * ⚠️ IL NE COÛTE RIEN, ET IL EST INDISPENSABLE. `loadProgramsSummary`
   * sélectionnait déjà `id` dans sa requête `workout_sessions` et le jetait au
   * mapping : l'exposer n'ajoute ni requête, ni colonne lue. Sans lui, la
   * progression d'un élève ne pourrait pas être calculée depuis une liste de
   * programmes — il faudrait recharger les programmes complets pour afficher
   * « Sem. 3 / 8 », c'est-à-dire annuler le gain de la lecture légère.
   */
  id: string;
  weekNumber: number;
  isRestDay: boolean;
}

export interface AdminProgramSummary {
  id: string;
  name: string;
  goal: string;
  level: string;
  durationWeeks: number;
  status: AdminContentStatus;
  assignedStudentIds: string[];
  /** Uniquement de quoi calculer `totalSessions` et `totalWeeks`. */
  sessions: AdminProgramSummarySession[];
  /**
   * `studentId` → `assignments.program_start_date`, pour les élèves affectés
   * DIRECTEMENT à ce programme.
   *
   * ⚠️ C'EST LA SEULE SOURCE DU « SEM. X / Y » DE LA CARTE ADMIN, et elle est
   * volontairement incomplète : un élève rattaché à cette carte parce qu'il
   * possède une COPIE n'y figure pas (voir `assignedViaCopyStudentIds`). Une
   * entrée absente ne veut donc pas dire « pas de date » — elle veut dire « pas
   * de calendrier calculable sur CETTE carte », et l'écran se tait.
   *
   * ⚠️ UNE ENTRÉE À `null` EST, ELLE, UNE VRAIE ABSENCE DE DATE. 12 des 19
   * affectations de production sont dans ce cas. Elle ne doit JAMAIS être
   * remplacée par `students.start_date` : la carte affiche « — / Y ».
   *
   * Optionnelle : les programmes de démonstration (mock) n'en portent pas.
   */
  debutParEleve?: ReadonlyMap<string, string | null>;
  /**
   * Élèves listés sur cette carte au seul titre de propriétaires d'une COPIE de
   * ce programme — donc ceux dont les séances ne sont PAS celles lues ici.
   * La carte les nomme sans avancement ; leur avancement vit sur la carte de
   * leur copie. Voir `loadProgramsSummary`.
   */
  assignedViaCopyStudentIds?: readonly string[];
  bannerUrl?: string | null;
  programMode?: "individuel" | "groupe";
  groupStartDate?: string | null;
  isPublic?: boolean;
  /** Nécessaire à `filterAssignableProgramModels` (exclut les copies d'élève). */
  ownerStudentId?: string | null;
}

export interface AdminProgram {
  id: string;
  name: string;
  goal: string;
  level: string;
  durationWeeks: number;
  description: string;
  status: AdminContentStatus;
  assignedStudentIds: string[];
  sessions: AdminWorkoutSession[];
  createdAt: string;
  updatedAt: string;
  /**
   * Photo bannière du programme (URL publique, bucket Storage "banners" —
   * chantier module Programmation, étape 4). Optionnel, null/absent = pas de
   * bannière.
   */
  bannerUrl?: string | null;
  /**
   * Mode du programme (chantier module Programmation, étape 5) : "individuel"
   * (défaut, comportement historique — semaine calculée depuis la date de
   * suivi de chaque élève) ou "groupe" (calendrier partagé, une seule date de
   * démarrage fixe pour tous les élèves assignés, voir groupStartDate).
   */
  programMode?: "individuel" | "groupe";
  /**
   * Date de démarrage fixe (YYYY-MM-DD) utilisée uniquement quand
   * programMode === "groupe" pour calculer la semaine courante partagée par
   * tous les élèves assignés au programme.
   */
  groupStartDate?: string | null;
  /**
   * Date de début de CE programme pour L'ÉLÈVE consulté (YYYY-MM-DD), lue sur
   * `assignments.program_start_date`.
   *
   * ⚠️ ELLE N'APPARTIENT PAS AU PROGRAMME, ELLE APPARTIENT À L'AFFECTATION.
   * Elle n'est donc renseignée que par les lectures ORIENTÉES ÉLÈVE
   * (`getAssignedProgramsForStudent`) : sur une liste de modèles, un même
   * programme n'a pas UNE date de début, il en a autant que d'élèves. C'est
   * pourquoi elle est optionnelle, et jamais posée par `mapProgramRow` seul.
   *
   * ⚠️ NE PAS CONFONDRE avec `groupStartDate` (mode groupe, partagée par la
   * cohorte) ni avec `students.start_date` (début du SUIVI de l'élève). Ces
   * trois dates répondent à trois questions différentes ; les confondre est
   * précisément le défaut que ce champ corrige.
   *
   * `null`/absente = affectation non régularisée : le calcul retombe sur le
   * repli `students.start_date`, signalé par `ancreDeSemaine` comme
   * « repli-suivi ».
   */
  programStartDate?: string | null;
  /**
   * Catalogue public (chantier module Programmation, étape 6) : isPublic
   * affiche le programme sur /programmes et la home page publique.
   * publicSubscriptionTemplateId pointe vers une formule "one_time" (prix
   * Stripe) ; null/absent = programme gratuit (pas de Stripe, compte élève
   * créé directement, voir lib/supabase/public-programs.ts).
   */
  isPublic?: boolean;
  publicSubscriptionTemplateId?: string | null;
  /**
   * Propriétaire d'une COPIE individuelle (`programs.owner_student_id`,
   * fix/student-profile-content-assignment) : posé = ce programme est la
   * copie d'exécution d'UN élève, jamais proposable à l'attribution (voir
   * filterAssignableProgramModels) ; null/absent = modèle (ou programme
   * mock). Attention : posé ne signifie PAS « assigné aujourd'hui » —
   * l'assignation active vit dans `assignments`.
   */
  ownerStudentId?: string | null;
}

export interface AdminMealFoodItem {
  name: string;
  quantity: string;
}

export interface AdminMeal {
  id: string;
  slot: MealSlot;
  name: string;
  items: AdminMealFoodItem[];
  calories: number;
  protein: number;
  carbs: number;
  fat: number;
  coachNotes: string;
}

export interface AdminNutritionDay {
  id: string;
  planId: string;
  day: string;
  meals: AdminMeal[];
}

/**
 * Plan alimentaire créé par le coach. Correspond à une future table
 * Supabase `nutrition_plan_admin`, reliée à `nutrition_day` par planId.
 * Reste compatible avec la logique élève déjà en place (objectif
 * hebdomadaire, validation journée, calories restantes) : caloriesPerDay
 * et weeklyTargetCalories jouent le même rôle que dailyTarget /
 * weeklyTargetCalories côté NutritionPlan élève.
 */
export interface AdminNutritionPlan {
  id: string;
  name: string;
  /**
   * Version du modèle nutritionnel (migration 20260804090000) :
   * 1 = format historique, 2 = répartition structurée.
   *
   * OPTIONNEL À DESSEIN : le type est partagé avec les données mock
   * (data/admin.ts) et avec tout l'espace élève, qui l'ignorent. Absent
   * ⇒ plan v1, conformément au DEFAULT 1 de la colonne et à l'absence de
   * backfill.
   */
  nutritionModelVersion?: number;
  /**
   * Description courte du plan (colonne `nutrition_plans.description`).
   * OPTIONNELLE : le flux v1 ne la collecte pas, le constructeur v2 oui.
   */
  description?: string;
  goalType: NutritionGoalType;
  caloriesPerDay: number;
  protein: number;
  carbs: number;
  fat: number;
  weeklyTargetCalories: number;
  status: AdminContentStatus;
  /**
   * Date d'entrée en archive (`nutrition_plans.archived_at`, migration
   * 20260815090000), au format ISO. `null` pour un brouillon ou un plan
   * actif.
   *
   * OPTIONNELLE À DESSEIN : le type est partagé avec les données mock
   * (data/admin.ts), qui n'ont pas de cycle de vie en base.
   */
  archivedAt?: string | null;
  coachNotes: string;
  hydrationTip: string;
  supplements: string[];
  shoppingList: string[];
  days: AdminNutritionDay[];
  assignedStudentIds: string[];
  createdAt: string;
  updatedAt: string;
}

/**
 * Mode de distribution d'un document aux élèves :
 * - immediat : disponible dès l'attribution
 * - deblocage-auto : débloqué automatiquement selon le niveau du document
 *   et le nombre de semaines écoulées depuis le début du coaching
 * - deblocage-manuel : le coach débloque lui-même, élève par élève
 * - deblocage-date : débloqué à une date précise (AdminDocument.unlockAt)
 */
export type DocumentDistributionMode = "immediat" | "deblocage-auto" | "deblocage-manuel" | "deblocage-date";

/**
 * Règle de déblocage dérivée d'un document (niveau + délai). Prête à
 * devenir une vraie table Supabase `document_unlock_rule` ; pour l'instant
 * calculée directement depuis AdminDocument.level / unlockAfterWeeks.
 */
export interface DocumentUnlockRule {
  documentId: string;
  level: number;
  unlockAfterWeeks: number;
}

/**
 * Déblocage manuel d'un document pour un élève précis (force la
 * disponibilité même si la règle automatique ne le permettrait pas
 * encore). Correspond à une future table Supabase
 * `student_document_unlock`.
 */
export interface StudentDocumentUnlock {
  studentId: string;
  documentId: string;
  unlockedAt: string;
}

/**
 * Document/ressource géré par le coach. Correspond à une future table
 * Supabase `document_resource_admin` ; fileName/storagePath préparés pour
 * Supabase Storage (fileName = nom mocké choisi dans l'input file,
 * storagePath = chemin réel une fois l'upload branché). level +
 * unlockAfterWeeks alimentent DocumentUnlockRule lorsque distributionMode
 * vaut "deblocage-auto" (ex : niveau 2, unlockAfterWeeks 2 → disponible à
 * partir de la semaine 3 du coaching).
 */
export interface AdminDocument {
  id: string;
  title: string;
  type: DocumentType;
  category: DocumentCategory;
  level: number;
  difficulty: "facile" | "intermédiaire" | "avancé";
  shortDescription: string;
  fullDescription: string;
  /** Contenu texte pour type "texte" (note/guide affiché directement, sans fichier ni lien). */
  contentText: string;
  externalUrl: string;
  /** Lien vidéo (YouTube/Vimeo/...), distinct de externalUrl pour type "vidéo". */
  videoUrl: string;
  fileName: string | null;
  /** Chemin réel dans le bucket Storage "documents" si un fichier a été uploadé (voir lib/supabase/storage-documents.ts) — distinct de externalUrl/videoUrl (lien externe). */
  storagePath: string | null;
  fileSizeBytes: number | null;
  fileMimeType: string | null;
  /**
   * Chemin de la MINIATURE DE COUVERTURE dans le seau prive `document-covers`,
   * ou `null` quand le document n'est pas illustre (cas normal, et majoritaire
   * sur les documents anterieurs a ce champ).
   *
   * ⚠️ DISTINCT DE `storagePath`, QUI EST LE FICHIER DU DOCUMENT. Une
   * couverture est un second objet, facultatif, valable pour tous les types —
   * y compris un PDF, une video ou un lien.
   *
   * ⚠️ UN CHEMIN, JAMAIS UNE URL SIGNEE. La signature est demandee a chaque
   * affichage et repasse donc par la policy de lecture du seau : c'est elle
   * qui refuse un brouillon, un document non affecte ou celui d'un autre coach.
   */
  coverStoragePath: string | null;
  status: AdminDocumentStatus;
  important: boolean;
  distributionMode: DocumentDistributionMode;
  unlockAfterWeeks: number;
  /** Date de déblocage précise, utilisée quand distributionMode = "deblocage-date". */
  unlockAt: string | null;
  /** "global" : visible de tout élève actif dès publié. "assigned" : seulement les élèves assignés (assignedStudentIds). */
  visibility: DocumentVisibility;
  tags: string[];
  assignedStudentIds: string[];
  createdAt: string;
  updatedAt: string;
}

export type FeedbackType = "entrainement" | "nutrition" | "profil";
export type FeedbackStatus = "a-traiter" | "traité" | "important";

export interface AdminExerciseFeedbackEntry {
  /**
   * Optionnel : absent sur les retours historiques mockés (avant l'ajout
   * de ce champ), toujours renseigné pour un retour envoyé depuis
   * /entrainement/seance/[sessionId] (correspond à Exercise.id).
   */
  exerciseId?: string;
  exerciseName: string;
  setNumber: number;
  loadUsed: string;
  repsDone: string;
  /**
   * RPE de CETTE série (exercise_set_feedback.rpe) — null pour tout retour
   * antérieur au chantier feat/student-previous-set-performance (aucun
   * backfill). Ne JAMAIS y recopier le RPE global de l'exercice.
   */
  rpe: number | null;
  /**
   * RIR réalisé de cette série (exercise_set_feedback.rir, lot R4) — absent
   * ou null quand l'élève ne l'a pas saisi. Jamais le RIR prescrit.
   */
  rir?: number | null;
  /**
   * RPE global de l'exercice (exercise_feedback.rpe) — saisie historique
   * d'avant le RPE par série (et RPE de bloc pour le cardio). À afficher UNE
   * seule fois par exercice avec un libellé honnête (« RPE global de
   * l'exercice : 9 »), jamais répété par série.
   */
  exerciseRpe?: number | null;
  comment: string;
  /**
   * Nom RÉELLEMENT réalisé quand l'élève a déclaré l'exercice indisponible
   * (`exercise_feedback.substitute_exercise_name`, photographié à
   * l'enregistrement). `exerciseName` reste le nom PRESCRIT : le coach voit
   * les deux, jamais l'un à la place de l'autre. Absent/`null` = aucun
   * remplacement, cas de tout l'historique.
   */
  substituteExerciseName?: string | null;
  /**
   * Identité de la fiche de banque réalisée — sert à RESTAURER le choix
   * quand l'élève rouvre son retour pour le modifier. Passe à `null` si la
   * fiche a été supprimée depuis (le nom, lui, subsiste).
   */
  substituteExerciseLibraryId?: string | null;
  /**
   * Démonstration ACTUELLE du remplaçant, résolue À LA LECTURE depuis
   * `exercise_library` — jamais stockée dans le retour. Si le coach change
   * la vidéo de la fiche, l'élève voit la nouvelle ; si la fiche est
   * supprimée, il n'y a plus de vidéo mais le NOM réalisé subsiste. Absente
   * partout où la résolution n'est pas faite (listes du coach).
   */
  substituteVideoUrl?: string | null;
}

/**
 * VIDÉO DE TECHNIQUE D'UN EXERCICE (F4).
 *
 * Portée par le RETOUR, pas par `exerciseEntries`. Ce n'est pas un détail de
 * rangement : `exerciseEntries` est une liste à PLAT, une entrée par SÉRIE.
 * Une vidéo y aurait été répétée autant de fois qu'il y a de séries — et
 * SURTOUT, un exercice filmé sans aucune série saisie n'y produit AUCUNE
 * entrée, donc sa vidéo aurait été invisible à la relecture puis perdue à la
 * resoumission. Une vidéo appartient à un exercice ; on la range là.
 */
export interface FeedbackVideoEntry {
  /** Nom PRESCRIT de l'exercice — la clé de rapprochement à la réouverture. */
  exerciseName: string;
  /** Nom RÉELLEMENT réalisé (remplaçant le cas échéant) — ce que le coach lit. */
  realizedName: string;
  /** CHEMIN dans le bucket privé, jamais une URL : une URL signée périme. */
  videoPath: string;
  /**
   * URL SIGNÉE, résolue À LA LECTURE et valable une heure. `null` quand la
   * résolution n'a pas été faite, ou quand la RLS refuse ce chemin à cet
   * appelant — un coach non rattaché à l'élève n'obtient rien.
   */
  videoUrl: string | null;
}

/**
 * RÉPONSE VIDÉO DU COACH (F5).
 *
 * Le pendant exact de `FeedbackVideoEntry`, dans l'autre sens : l'élève filme
 * sa technique, le coach répond en vidéo. Une seule par retour — c'est une
 * réponse, pas une conversation — d'où un objet et non un tableau.
 *
 * Portée par le RETOUR, à côté de `coachReply` : la réponse écrite et la
 * réponse filmée sont deux formes de la même chose, et le coach peut n'en
 * envoyer qu'une des deux.
 */
export interface CoachReplyVideoEntry {
  /** CHEMIN dans le bucket privé `coach-reply-videos`, jamais une URL. */
  videoPath: string;
  /**
   * URL SIGNÉE, résolue À LA LECTURE et valable une heure. `null` quand la
   * résolution n'a pas été demandée (listes qui n'affichent pas la vidéo),
   * quand la RLS refuse ce chemin à cet appelant, ou quand la vidéo a été
   * purgée. Dans les trois cas, l'écran doit le DIRE plutôt qu'afficher un
   * lecteur vide.
   */
  videoUrl: string | null;
  /**
   * Instant du dépôt par le coach — c'est de LUI que partent les 3 jours,
   * pas de la première ouverture par l'élève. Nullable parce que la colonne
   * l'est ; en base, la contrainte de cohérence garantit qu'une vidéo sans
   * date n'existe pas.
   */
  uploadedAt: string | null;
  /**
   * Calque d'annotations BRUT, tel que la colonne `jsonb` le porte. Il est
   * traduit par `parseAnnotations` au moment de l'affichage — comme
   * `prescribedSnapshot` l'est par `resolvePrescription`. On ne fait jamais
   * confiance à ce qui vient de la base : un calque abîmé ne doit pas faire
   * disparaître la vidéo.
   */
  annotations: unknown;
}

/**
 * Retour élève consolidé côté admin (entraînement, nutrition ou profil).
 * Correspond à une future table Supabase `student_feedback` ; les détails
 * par exercice restent une sous-liste (exerciseEntries) plutôt qu'une
 * table séparée pour rester simple en mock. Un retour d'entraînement
 * envoyé depuis /entrainement/seance/[sessionId] est converti en
 * AdminStudentFeedback (type "entrainement") au moment de l'envoi et
 * ajouté ici, pour que /admin/retours lise une seule source de vérité
 * quel que soit le type de retour (entraînement, nutrition, profil).
 */
export interface AdminStudentFeedback {
  id: string;
  studentId: string;
  type: FeedbackType;
  /** Id de la séance d'origine — uniquement pour type "entrainement". */
  sessionId?: string;
  /** Id du programme d'origine — uniquement pour type "entrainement". */
  programId?: string | null;
  refLabel: string;
  date: string;
  /** "Séance terminée" côté élève — uniquement pertinent pour type "entrainement". */
  completed?: boolean;
  rpe: number | null;
  pain: string;
  comment: string;
  exerciseEntries: AdminExerciseFeedbackEntry[];
  /**
   * Vidéos de technique du retour, une par exercice filmé (F4). Optionnelle :
   * absente sur tout l'historique et sur le chemin mock, qui n'a pas de
   * bucket. Vide quand aucun exercice n'a été filmé.
   */
  videos?: FeedbackVideoEntry[];
  status: FeedbackStatus;
  coachReply: string;
  /**
   * Réponse VIDÉO du coach (F5), à côté de la réponse écrite. Absente sur
   * tout l'historique et sur le chemin mock ; `null` quand le coach n'a
   * répondu qu'en texte.
   */
  coachReplyVideo?: CoachReplyVideoEntry | null;
  createdAt: string;
  /** Photographie du prescrit posée à la première soumission — null pour les
   *  anciens retours (le récapitulatif retombe alors sur la séance vivante,
   *  historique non figé). Voir lib/workout-history.ts. */
  prescribedSnapshot?: unknown;
  performedAt?: string | null;
  durationMinutes?: number | null;
  sessionStatus?: "done" | "missed" | null;
  updatedAt: string;
}

/* ─── Retours d'entraînement Supabase ───
 * Types correspondant directement aux lignes des tables Supabase
 * `workout_feedback`, `exercise_feedback` et `exercise_set_feedback` (voir
 * supabase/schema.sql et types/supabase.ts) — lib/supabase/workout-feedback.ts
 * fait la conversion vers AdminStudentFeedback / AdminExerciseFeedbackEntry
 * pour que /admin/retours et FeedbackDetailModal n'aient rien à changer.
 *
 * `sessionId` / `programId` restent les FK uuid réelles (toujours `null`
 * tant que les programmes ne sont pas migrés) ; `sessionKey` porte l'id
 * mock de la séance (ex: "session-upper"), utilisé pour retrouver/mettre à
 * jour le bon retour sans dupliquer.
 */
export interface SupabaseWorkoutFeedback {
  id: string;
  studentId: string;
  sessionId: string | null;
  programId: string | null;
  sessionKey: string | null;
  sessionRefLabel: string;
  completed: boolean;
  globalRpe: number | null;
  globalComment: string;
  pain: string;
  status: FeedbackStatus;
  coachReply: string;
  /** Réponse vidéo du coach (F5) — null partout ailleurs. */
  coachReplyVideoPath: string | null;
  /** DÉRIVÉ par le gardien, jamais écrit depuis l'application. */
  coachReplyVideoUploadedAt: string | null;
  /** Calque BRUT ; traduit par `parseAnnotations` à l'affichage. */
  coachReplyVideoAnnotations: unknown;
  submittedAt: string;
  createdAt: string;
  updatedAt: string;
  /** Historique (phase 1) — null pour les retours antérieurs à la migration. */
  prescribedSnapshot: unknown;
  performedAt: string | null;
  durationMinutes: number | null;
  sessionStatus: string | null;
}

export interface SupabaseExerciseFeedback {
  id: string;
  workoutFeedbackId: string;
  studentId: string;
  exerciseId: string | null;
  exerciseName: string;
  exerciseOrder: number | null;
  rpe: number | null;
  comment: string;
  /** Trace du remplacement — voir AdminExerciseFeedbackEntry.substituteExerciseName. */
  substituteExerciseLibraryId: string | null;
  substituteExerciseName: string | null;
  /** Vidéo de technique (F4) : chemin dans feedback-videos, ou null. */
  videoPath: string | null;
  /** Date du dépôt, DÉRIVÉE par la base — point d'appui de la rétention. */
  videoUploadedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface SupabaseExerciseSetFeedback {
  id: string;
  exerciseFeedbackId: string;
  studentId: string;
  setNumber: number;
  loadUsed: string;
  repsDone: string;
  /** RPE de la série (null = non saisi — tout l'historique pré-option B). */
  rpe: number | null;
  /** RIR réalisé de la série (lot R4) — absent si non saisi ou colonne absente (base sans la migration R2). */
  rir?: number | null;
  createdAt: string;
  updatedAt: string;
}

/**
 * Forme d'entrée pour lib/supabase/workout-feedback.ts::saveWorkoutFeedback —
 * hiérarchique (séance → exercices → séries), contrairement à
 * AdminStudentFeedback.exerciseEntries qui est une liste à plat (une entrée
 * par série, exercice/rpe/commentaire dupliqués) : SessionFeedbackSection
 * tient déjà l'état sous cette forme hiérarchique avant de l'aplatir pour
 * le mock, donc le chemin Supabase l'utilise directement sans conversion.
 */
export interface ExerciseSetFeedbackPayload {
  setNumber: number;
  loadUsed: string;
  repsDone: string;
  /**
   * RPE de la série (1-10) — optionnel/null (série sans RPE acceptée ; le
   * cardio n'en émet jamais, son RPE de bloc reste au niveau exercice).
   */
  rpe?: number | null;
  /**
   * RIR réalisé de la série (0 à 10 par pas de 0,5, lot R4). La clé n'est
   * émise QUE si une valeur est saisie : un payload sans RIR reste
   * identique à celui d'avant le lot R4.
   */
  rir?: number | null;
}

export interface ExerciseFeedbackPayload {
  exerciseName: string;
  exerciseOrder: number;
  rpe: number | null;
  comment: string;
  sets: ExerciseSetFeedbackPayload[];
  /**
   * `workout_exercises.id` de l'exercice PRESCRIT — uuid réel quand la
   * séance vient d'un programme Supabase, `null` sinon (séance mock, bloc
   * cardio). Sert à écrire enfin `exercise_feedback.exercise_id`, resté
   * vide depuis l'origine, et à valider un remplacement côté base : c'est
   * lui qui donne le pattern de mouvement attendu.
   */
  exerciseId?: string | null;
  /**
   * Remplacement effectué par l'élève : identité de la fiche de banque
   * réellement réalisée. Le NOM n'est jamais transmis — il est dérivé de
   * cet identifiant par le trigger de base, donc non falsifiable.
   */
  substituteExerciseLibraryId?: string | null;
  /**
   * Vidéo de technique (F4) : le CHEMIN rendu par le dépôt côté navigateur.
   * Le fichier est déjà dans le bucket quand ce champ arrive — l'envoi du
   * retour ne fait que le rattacher à la ligne. La base refuse tout chemin
   * qui ne désigne pas le dossier de cet élève.
   */
  videoPath?: string | null;
}

export interface WorkoutFeedbackPayload {
  studentId: string;
  sessionKey: string;
  sessionRefLabel: string;
  completed: boolean;
  globalRpe: number | null;
  globalComment: string;
  pain: string;
  exercises: ExerciseFeedbackPayload[];
  /** FK uuid réelles quand la séance vient d'un programme Supabase migré (voir lib/supabase/programs.ts). */
  sessionId?: string | null;
  programId?: string | null;
  /** Historique (phase 1, feat/student-workout-history) : date réelle de
   *  réalisation (AAAA-MM-JJ) et durée déclarées — optionnelles, validées
   *  côté couche d'écriture (sanitize*). */
  performedAt?: string | null;
  durationMinutes?: number | null;
}

export type AssignableContentType = "programme" | "nutrition" | "document";

/**
 * Représentation "à plat" d'une assignation contenu ↔ élève, dérivée des
 * tableaux assignedStudentIds / assigned*Ids. Prête à devenir une vraie
 * table de liaison Supabase `assignment` (studentId + contentType +
 * contentId comme clé composite) le jour où les deux tableaux ne seront
 * plus tenus manuellement en synchronisation côté client.
 */
export interface AdminAssignment {
  id: string;
  studentId: string;
  contentType: AssignableContentType;
  contentId: string;
  assignedAt: string;
}

/**
 * Ligne brute de la table Supabase `assignments` (studentId + contentType +
 * contentId réels, contrairement à AdminAssignment qui peut aussi être
 * dérivée d'assignedStudentIds mock) — voir lib/supabase/programs.ts.
 */
export interface SupabaseAssignment {
  id: string;
  studentId: string;
  contentType: "programme" | "nutrition";
  contentId: string;
  assignedAt: string;
}

/**
 * Formes Supabase (camelCase) des tables `programs` / `program_weeks` /
 * `workout_sessions` / `workout_exercises` / `exercise_library` — voir
 * supabase/schema.sql sections 10-14. lib/supabase/programs.ts les compose
 * en AdminProgram / AdminWorkoutSession / AdminExercise (formes mock déjà
 * utilisées par tout l'admin et l'élève) pour que les composants existants
 * n'aient rien à changer.
 */
export interface SupabaseProgram {
  id: string;
  coachId: string | null;
  name: string;
  goal: string;
  level: string;
  durationWeeks: number;
  description: string;
  status: AdminContentStatus;
  createdAt: string;
  updatedAt: string;
}

export interface SupabaseProgramWeek {
  id: string;
  programId: string;
  weekNumber: number;
}

export interface SupabaseWorkoutSession {
  id: string;
  programId: string;
  programWeekId: string;
  day: string;
  isRestDay: boolean;
  name: string;
  muscleGroup: string;
  durationMinutes: number | null;
  warmup: string;
  coachNotes: string;
}

export interface SupabaseWorkoutExercise {
  id: string;
  sessionId: string;
  orderIndex: number;
  name: string;
  sets: number;
  reps: string;
  restSeconds: number;
  tempo: string;
  recommendedLoad: string;
  videoUrl: string;
  notes: string;
  muscleGroup: string | null;
}

export interface SupabaseExerciseLibraryItem {
  id: string;
  coachId: string | null;
  name: string;
  category: string;
  equipment: string;
  level: string;
  muscleGroup: string;
  videoUrl: string;
  notes: string;
}

/**
 * Formes Supabase (camelCase) des tables `nutrition_plans` /
 * `nutrition_days` / `meals` — voir supabase/schema.sql sections 15-17.
 * lib/supabase/nutrition.ts les compose en AdminNutritionPlan /
 * AdminNutritionDay / AdminMeal (formes mock déjà utilisées par tout
 * l'admin) pour que NutritionPlanBuilder et les pages d'affichage n'aient
 * rien à changer.
 */
export interface SupabaseNutritionPlan {
  id: string;
  studentId: string | null;
  coachId: string | null;
  name: string;
  description: string;
  goalType: NutritionGoalType;
  dailyTarget: MacroTarget;
  weeklyTargetCalories: number;
  status: AdminContentStatus;
  shoppingList: string[];
  createdAt: string;
  updatedAt: string;
}

export interface SupabaseNutritionDay {
  id: string;
  planId: string;
  day: string;
  target: MacroTarget;
}

export interface SupabaseMeal {
  id: string;
  nutritionDayId: string;
  slot: string;
  name: string;
  items: MealFoodItem[];
  macros: MacroTarget;
  coachNotes: string;
}

/**
 * Paramètres du coach / de la marque, éditables sur /admin/parametres.
 * Correspond à une future table Supabase `coach_settings` (une ligne par
 * coach).
 */
export interface AdminCoachSettings {
  coachName: string;
  brandName: string;
  email: string;
  accentColor: string;
  compactDisplay: boolean;
  siteStatus: "en ligne" | "maintenance";
  mockVersion: string;
}

/* ─── Fiche élève Supabase (profils élèves) ───
 * Types correspondant directement aux lignes des tables Supabase
 * `students`, `student_profiles`, `progress_photos`, `body_measurements`,
 * `custom_measurements`, `payments`, `payment_entries` et `coach_notes`
 * (voir supabase/schema.sql et types/supabase.ts pour la forme exacte des
 * lignes retournées par le client) — lib/supabase/students.ts fait la
 * conversion entre ces types "bruts" (snake_case, tels que stockés) et les
 * types mock existants (AdminStudent, BodyMeasurement...) pour que les
 * composants déjà écrits n'aient rien à changer.
 */
/** Identité + statut de suivi uniquement — voir docs/supabase-student-model.md. */
export interface SupabaseStudent {
  id: string;
  userId: string | null;
  coachId: string | null;
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  status: StudentAccountStatus;
  startDate: string;
  lastLoginAt: string | null;
  createdAt: string;
  updatedAt: string;
  accessType: "coaching" | "programme_seul";
}

/**
 * Détails coaching (une ligne par élève) : mensurations de référence,
 * niveau, objectif, contraintes et préférences — voir
 * docs/supabase-student-model.md.
 */
export interface SupabaseStudentProfile {
  id: string;
  studentId: string;
  age: number | null;
  heightCm: number | null;
  currentWeightKg: number | null;
  startWeightKg: number | null;
  targetWeightKg: number | null;
  goal: string;
  level: string;
  trainingFrequencyPerWeek: number | null;
  trainingLocation: string;
  foodPreferences: AdminFoodPreferences;
  sportPreferences: AdminSportPreferences;
  injuryNote: string;
  mainGoal: string;
  secondaryGoals: string[];
  targetDate: string | null;
  priority: GoalPriority | null;
  trackedIndicators: GoalIndicator[];
  // Onboarding élève (voir app/onboarding, docs/supabase-student-model.md) —
  // beaucoup de ces champs sont optionnels et sensibles (santé, motivation,
  // contexte personnel) : à ne jamais afficher sur /dashboard ou /admin,
  // uniquement dans le détail de profil.
  onboardingCompleted: boolean;
  onboardingCompletedAt: string | null;
  targetTimeframe: string;
  activityLevel: string;
  neatLevel: string;
  sportsPracticed: string[];
  otherActivities: string[];
  availableEquipment: string[];
  favoriteExercises: string[];
  favoriteGymExercises: string[];
  avoidedExercises: string[];
  onboardingInjuries: string;
  trainingNotes: string;
  medicalTreatments: string;
  medications: string;
  healthNotes: string;
  hydrationLevel: string;
  dailyWaterIntake: string;
  sleepDuration: string;
  sleepQuality: string;
  recoveryNotes: string;
  lifestyleNotes: string;
  motivationSource: string;
  recentLifeEvents: string;
  mentalWellbeingGoal: string;
  emotionalWellbeingNotes: string;
  dislikedFoods: string[];
  allergies: string[];
  intolerances: string[];
  dietType: string;
  preferredMealCount: number | null;
  mealTimingNotes: string;
  hungerNotes: string;
  snackingNotes: string;
  workScheduleNotes: string;
  nutritionNotes: string;
  /** Accès conditionnel au site (chantier "supabase-stripe-access-control") — voir lib/supabase/student-access.ts. */
  billingAccessMode: BillingAccessMode;
  assignedStripePlan: string | null;
  assignedStripePriceId: string | null;
  accessNote: string;
  accessUpdatedAt: string | null;
  accessUpdatedBy: string | null;
  /** Modèle d'abonnement attribué (chantier "supabase-subscription-templates") — voir lib/supabase/subscription-templates.ts. */
  assignedSubscriptionTemplateId: string | null;
  createdAt: string;
  updatedAt: string;
}

/**
 * Réponses du questionnaire /onboarding (voir app/onboarding). Un seul type
 * plat pour les 9 étapes plutôt qu'un type par étape : le formulaire vit en
 * un seul state React tout du long, converti en écritures Supabase
 * (students + student_profiles + weight_entries) uniquement à la
 * validation finale (étape 9). Tous les champs marqués optionnels dans le
 * questionnaire restent des chaînes/tableaux vides plutôt qu'`undefined` —
 * jamais bloquant à la sauvegarde.
 */
export interface StudentOnboardingSubmission {
  firstName: string;
  lastName: string;
  phone: string;
  age: number;
  heightCm: number;
  currentWeightKg: number;
  startWeightKg: number | null;
  targetWeightKg: number;
  mainGoal: string;
  secondaryGoals: string[];
  targetTimeframe: string;
  targetDate: string;
  level: string;
  trainingFrequencyPerWeek: number;
  trainingLocation: string;
  neatLevel: string;
  sportsPracticed: string[];
  otherActivities: string[];
  availableEquipment: string[];
  favoriteGymExercises: string[];
  favoriteExercises: string[];
  avoidedExercises: string[];
  injuries: string;
  trainingNotes: string;
  medicalTreatments: string;
  medications: string;
  healthNotes: string;
  sleepDuration: string;
  sleepQuality: string;
  recoveryNotes: string;
  hydrationLevel: string;
  dailyWaterIntake: string;
  lifestyleNotes: string;
  motivationSource: string;
  recentLifeEvents: string;
  mentalWellbeingGoal: string;
  emotionalWellbeingNotes: string;
  preferredMealCount: number | null;
  likedFoods: string[];
  dislikedFoods: string[];
  allergies: string[];
  intolerances: string[];
  dietType: string;
  mealTimingNotes: string;
  workScheduleNotes: string;
  snackingNotes: string;
  hungerNotes: string;
  nutritionNotes: string;
}

export type WeightEntrySource = "initial" | "student_update" | "coach_update";

/** Un relevé de poids daté — voir docs/supabase-student-model.md. */
export interface SupabaseWeightEntry {
  id: string;
  studentId: string;
  weightKg: number;
  recordedAt: string;
  source: WeightEntrySource;
  createdAt: string;
  updatedAt: string;
}

export interface SupabaseBodyMeasurement {
  id: string;
  studentId: string;
  /** Clé anglaise snake_case telle que stockée en base (voir lib/supabase/measurement-types.ts). */
  type: string;
  unit: string;
  startValue: number;
  currentValue: number;
  note: string;
  lastUpdatedAt: string;
  createdAt: string;
  updatedAt: string;
}

export interface SupabaseCustomMeasurement {
  id: string;
  studentId: string;
  name: string;
  unit: string;
  startValue: number;
  currentValue: number;
  note: string;
  lastUpdatedAt: string;
  createdAt: string;
  updatedAt: string;
}

export interface SupabaseProgressPhoto {
  id: string;
  studentId: string;
  type: ProgressPhotoType;
  date: string;
  weightKg: number | null;
  note: string;
  imageUrl: string | null;
  storagePath: string | null;
  pending: boolean;
  photoType: ProgressPhotoAngle;
  uploadedBy: string | null;
  fileName: string | null;
  fileSizeBytes: number | null;
  fileMimeType: string | null;
  isBeforeCandidate: boolean;
  isAfterCandidate: boolean;
  status: ProgressPhotoStatus;
  createdAt: string;
  updatedAt: string;
}

export interface SupabasePayment {
  id: string;
  studentId: string;
  offerName: string;
  monthlyPriceEuros: number;
  durationMonths: number;
  totalPriceEuros: number;
  paidAmountEuros: number;
  status: PaymentStatus;
  method: PaymentMethod;
  nextPaymentDate: string | null;
  installmentsTotal: number;
  installmentsPaid: number;
  createdAt: string;
  updatedAt: string;
}

export interface SupabasePaymentEntry {
  id: string;
  paymentId: string;
  studentId: string;
  amount: number;
  date: string;
  method: PaymentMethod;
  note: string;
  status: PaymentStatus;
  createdAt: string;
  updatedAt: string;
}

export interface SupabaseCoachNote {
  id: string;
  studentId: string;
  coachId: string | null;
  text: string;
  createdAt: string;
  updatedAt: string;
}

/**
 * Rôle PORTÉ PAR `coaches.role`, et non par `profiles.role` (qui reste
 * "admin" | "coach" | "student", inchangé — sept gardes applicatives en
 * dépendent, voir lib/api/authz.ts et lib/supabase/guards.ts) :
 *
 *   - "admin"         : compte principal, droits globaux ;
 *   - "assistant"     : coach autonome — il gère les élèves dont il est le
 *                       coach principal (`students.coach_id`) ;
 *   - "collaborateur" : n'accède QU'AUX élèves explicitement affectés
 *                       (`collaborateur_eleves`) et QU'AUX catégories qui
 *                       lui ont été accordées (`collaborateur_permissions`).
 *
 * Doit rester synchronisé avec la contrainte CHECK `coaches_role_check`
 * (migration 20261011090000_p13b_modele_droits_collaborateurs.sql :
 * ANY ['admin','assistant','collaborateur']).
 */
export type CoachRole = "admin" | "assistant" | "collaborateur";
export type CoachAccountStatus = "actif" | "inactif";

/**
 * Les QUATRE catégories de droits accordables à un collaborateur. La liste
 * est fermée côté base par la contrainte CHECK
 * `collaborateur_permissions.categorie`. La facturation, les paiements, les
 * abonnements, `coaches` et `profiles` n'en font PAS partie : aucune
 * permission ne peut ouvrir une table globale ou administrative.
 */
export type CategorieDroit = "entrainement" | "suivi_eleve" | "agenda_communication" | "nutrition";

/**
 * Deux niveaux seulement. L'ABSENCE de ligne vaut « aucun accès » — c'est
 * pour cela qu'il n'existe pas de troisième valeur : encoder « aucun »
 * permettrait à une ligne `aucun` et à une ligne absente de diverger.
 * `ecriture` implique `lecture` POUR LA MÊME CATÉGORIE, et jamais au-delà.
 */
export type NiveauDroit = "lecture" | "ecriture";

/** Niveau EFFECTIF d'une catégorie côté interface : `null` = aucun accès. */
export type NiveauEffectif = NiveauDroit | null;

/** Les quatre catégories dans l'ordre d'affichage de l'interface. */
export const CATEGORIES_DROITS: readonly CategorieDroit[] = [
  "entrainement",
  "nutrition",
  "suivi_eleve",
  "agenda_communication",
];

/**
 * Une ligne de `collaborateur_permissions`, telle qu'enregistrée. L'absence
 * d'entrée pour une catégorie signifie « aucun accès » : l'interface
 * n'invente jamais une valeur par défaut.
 */
export type PermissionsCollaborateur = Partial<Record<CategorieDroit, NiveauDroit>>;

/** Un élève explicitement affecté à un collaborateur (`collaborateur_eleves`). */
export interface AffectationCollaborateur {
  studentId: string;
  firstName: string;
  lastName: string;
  email: string;
}

/**
 * Collaborateur admin/coach listé sur /admin/parametres — reflète une ligne
 * réelle de la table Supabase `coaches` (voir lib/supabase/coaches.ts et
 * lib/supabase/coach-account-provisioning.ts). `id` est l'id de la ligne
 * `coaches`, pas celui du compte `auth.users` associé (`userId`).
 */
export interface AdminCoach {
  id: string;
  userId: string | null;
  firstName: string;
  lastName: string;
  email: string;
  role: CoachRole;
  status: CoachAccountStatus;
  speciality: string;
  createdAt: string;
  updatedAt: string;
}

export type CardStyle = "angulaire" | "arrondi";
export type UiDensity = "compacte" | "normale" | "large";

/**
 * Apparence du site, éditable en mock sur /admin/parametres (appliquée en
 * direct sur l'espace admin via des variables CSS). Correspond à une
 * future table Supabase `appearance_settings`.
 */
export interface AdminAppearanceSettings {
  accentColor: string;
  secondaryColor: string;
  darkMode: "sombre" | "très sombre";
  cardStyle: CardStyle;
  density: UiDensity;
  titleStyle: string;
  brandLogoText: string;
  brandTagline: string;
}

/**
 * Sécurité admin mockée. AVERTISSEMENT : ceci n'est PAS un mécanisme de
 * sécurité réel — le mot de passe est stocké en clair dans localStorage
 * uniquement pour la démo. À remplacer entièrement par une vraie
 * authentification (Supabase Auth) avant toute mise en production.
 */
export interface AdminSecuritySettings {
  mockPasswordSet: boolean;
  mockPasswordHint: string;
  updatedAt: string;
}

/* ─── Banque d'exercices ───
 * Types de la table Supabase réelle `exercise_library` (chantier
 * "supabase-exercise-library"), composés en localStorage tant que Supabase
 * n'est pas configuré (voir hooks/useSupabaseExerciseLibrary.ts).
 */

export type ExerciseCategory =
  | "Force"
  | "Hypertrophie"
  | "Mobilité"
  | "Cardio"
  | "Gainage"
  | "Plyométrie"
  | "Échauffement"
  | "Réathlétisation"
  | "Technique";
/** Partage volontairement la même liste que ExerciseCategory (aucune liste distincte fournie pour le "type" d'exercice). */
export type ExerciseType = ExerciseCategory;
export type ExerciseEquipment =
  | "Aucun"
  | "Haltères"
  | "Barre"
  | "Machine"
  | "Poulie"
  | "Élastique"
  | "Kettlebell"
  | "Smith machine"
  | "TRX"
  | "Médecine ball"
  | "Cardio machine"
  | "Autre";
export type ExerciseLevel = "débutant" | "intermédiaire" | "avancé";
export type ExerciseLibraryStatus = "active" | "archived";

/**
 * PATTERN DE MOUVEMENT — action articulaire d'un exercice, et SEULE clé de
 * regroupement du remplacement élève (« exercice indisponible »). Un groupe
 * musculaire ne suffit pas : développé couché et écarté partagent
 * « pectoraux » sans être interchangeables.
 *
 * Libellés, ordre, régions et exemples : lib/movement-patterns.ts.
 * Le même vocabulaire est figé par le CHECK
 * `exercise_library_movement_pattern_check` (migration 20260820090000) —
 * les deux listes sont comparées par scripts/tests/training-movement-patterns.mts.
 */
export type MovementPattern =
  | "poussee_horizontale"
  | "poussee_verticale"
  | "poussee_inclinee"
  | "poussee_declinee"
  | "tirage_vertical"
  | "tirage_horizontal_coudes_ouverts"
  | "tirage_horizontal_coudes_fermes"
  | "tirage_diagonal"
  | "ecarte_horizontal"
  | "ecarte_incline"
  | "ecarte_decline"
  | "elevation_laterale"
  | "elevation_frontale"
  | "elevation_posterieure"
  | "rotation_externe_epaule"
  | "rotation_interne_epaule"
  | "flexion_coude_anterieur"
  | "flexion_coude_posterieur"
  | "extension_coude_anterieur"
  | "extension_coude_posterieur"
  | "flexion_poignet"
  | "extension_poignet"
  | "pronosupination"
  | "squat"
  | "fente"
  | "hinge"
  | "extension_de_hanche"
  | "flexion_de_hanche"
  | "extension_genou"
  | "flexion_genou"
  | "abduction_hanche"
  | "adduction_hanche"
  | "rotation_hanche"
  | "flexion_plantaire"
  | "flexion_dorsale"
  | "flexion_tronc"
  | "extension_tronc"
  | "rotation_tronc"
  | "anti_extension"
  | "anti_rotation"
  | "anti_flexion_laterale"
  | "port_de_charge"
  | "haltero"
  | "pliometrie"
  | "locomotion"
  | "mobilite";

/**
 * Remplaçant proposé à l'élève quand la machine est prise : uniquement
 * l'identité de la fiche de banque et ce qui change à l'écran (nom, vidéo).
 * La STRUCTURE prescrite — séries, reps, RPE/RIR, repos, tempo — n'est
 * jamais transportée ici : elle ne bouge pas.
 */
export interface ExerciseSubstituteOption {
  id: string;
  name: string;
  videoUrl: string;
  alternativeVideoUrl: string;
  muscleGroup: string;
  equipment: string;
  level: string;
}

export interface ExerciseTag {
  id: string;
  label: string;
}

export interface ExerciseLibraryItem {
  id: string;
  name: string;
  description: string;
  /** Groupe musculaire principal (voir MuscleGroup, lib/training-metrics.ts). */
  muscleGroup: MuscleGroup;
  secondaryMuscles: MuscleGroup[];
  /**
   * Pattern de mouvement — FACULTATIF (`null` = non renseigné, cas de toute
   * la banque existante). Deux exercices ne peuvent se remplacer que s'ils
   * portent le MÊME pattern non nul (règle appliquée côté base par le
   * trigger enforce_exercise_feedback_substitution, pas seulement à l'écran).
   */
  movementPattern: MovementPattern | null;
  category: ExerciseCategory;
  exerciseType: ExerciseType;
  equipment: ExerciseEquipment;
  level: ExerciseLevel;
  videoUrl: string;
  alternativeVideoUrl: string;
  /** Consignes techniques. */
  technicalNote: string;
  /** Erreurs fréquentes. */
  commonMistakes: string;
  /** Note interne coach (colonne `notes`, jamais affichée à l'élève). */
  coachInstructions: string;
  defaultTempo: string;
  defaultRestSeconds: number | null;
  tags: string[];
  status: ExerciseLibraryStatus;
  createdAt: string;
  updatedAt: string;
}

/**
 * Métadonnées d'une semaine de programme (message affiché quand elle a
 * été créée par duplication d'une autre semaine). Les séances elles-mêmes
 * restent stockées à plat dans AdminProgram.sessions (weekNumber + day).
 */
export interface ProgramWeek {
  programId: string;
  weekNumber: number;
  duplicatedFromWeek: number | null;
}

/**
 * Forme "modèle" d'une séance, réutilisable indépendamment d'une semaine
 * ou d'un programme précis (ex: dupliquer une séance vers une nouvelle
 * semaine sans ses identifiants de position).
 */
export type WorkoutSessionTemplate = Omit<AdminWorkoutSession, "id" | "programId" | "weekNumber" | "day">;

/* ─── Analyse de charge d'entraînement (volume / séries / tonnage) ───
 * Types consommés par lib/training-metrics.ts. Tout est calculé côté
 * client à partir des programmes/séances mockés (et des retours élève
 * déjà persistés côté admin) — rien n'est encore branché à Supabase, mais
 * la forme est prête pour recevoir de vraies données de retour élève plus
 * tard (voir PlannedVsActualTrainingMetrics).
 */

export type MuscleGroup =
  | "pectoraux"
  | "dos"
  | "épaules"
  | "biceps"
  | "triceps"
  | "quadriceps"
  | "ischios"
  | "fessiers"
  | "mollets"
  | "abdos"
  | "lombaires"
  | "avant-bras"
  | "cardio"
  | "full-body"
  | "autre";

/**
 * Type de charge d'un exercice, utilisé pour calculer un tonnage fiable :
 * kg_per_dumbbell double la charge saisie (deux haltères), bodyweight /
 * machine / assisted / other ne comptent pas de tonnage tant que le poids
 * du corps ou la charge machine ne sont pas structurés (voir parseLoad).
 */
export type LoadType = "kg" | "kg_per_dumbbell" | "bodyweight" | "machine" | "assisted" | "other";

/** Résultat de l'analyse d'une chaîne de charge libre (ex: "24 kg / haltère"). */
export interface ParsedLoad {
  loadType: LoadType;
  /** Valeur telle que saisie (avant doublement pour kg_per_dumbbell), null si non chiffrable. */
  valueKg: number | null;
  isEstimate: boolean;
}

/** Métriques calculées pour un seul exercice au sein d'une séance. */
export interface ExerciseMetrics {
  exerciseId: string;
  name: string;
  muscleGroup: MuscleGroup;
  sets: number;
  averageReps: number;
  /** volume = sets × averageReps, en répétitions totales. */
  volume: number;
  /** tonnage = sets × averageReps × charge effective (kg), 0 si notCalculated. */
  tonnageKg: number;
  loadType: LoadType;
  /** true si reps/charge est une fourchette ou une estimation. */
  isEstimate: boolean;
  /** true si la charge n'est pas chiffrable (poids du corps, machine sans charge...). */
  notCalculated: boolean;
}

export interface MuscleGroupVolume {
  muscleGroup: MuscleGroup;
  sets: number;
  volume: number;
  tonnageKg: number;
}

/** Métriques agrégées pour une séance entière. */
export interface SessionMetrics {
  sessionId: string;
  totalSets: number;
  totalVolume: number;
  totalTonnageKg: number;
  hasEstimatedValues: boolean;
  hasNotCalculatedValues: boolean;
  /** true si au moins un exercice inclus dans le calcul n'a pas de muscleGroup renseigné. */
  hasUntaggedExercises: boolean;
  exercises: ExerciseMetrics[];
  muscleGroupBreakdown: MuscleGroupVolume[];
}

/** Métriques agrégées pour toutes les séances d'une semaine de programme. */
export interface WeekTrainingMetrics {
  weekNumber: number;
  sessionsCount: number;
  totalSets: number;
  totalVolume: number;
  totalTonnageKg: number;
  hasUntaggedExercises: boolean;
  exercises: ExerciseMetrics[];
  muscleGroupBreakdown: MuscleGroupVolume[];
  mostTrainedMuscleGroup: MuscleGroup | null;
  busiestDay: { day: string; sets: number } | null;
}

/** Métriques agrégées génériques (ex: programme entier, élève sur une période). */
export interface TrainingMetrics {
  totalSets: number;
  totalVolume: number;
  totalTonnageKg: number;
  hasUntaggedExercises: boolean;
  exercises: ExerciseMetrics[];
  muscleGroupBreakdown: MuscleGroupVolume[];
}

/** Filtre d'analyse par groupe musculaire : "tous" = pas de filtre. */
export type MuscleGroupFilter = MuscleGroup | "tous";

/**
 * Entrée de charge réellement effectuée par l'élève pour une série d'un
 * exercice, telle qu'elle existe déjà dans AdminExerciseFeedbackEntry
 * (retours consolidés côté admin) — réutilisée ici pour ne pas dupliquer
 * la forme, seulement pour la lecture par lib/training-metrics.ts.
 */
export interface ActualSetEntry {
  exerciseName: string;
  setNumber: number;
  loadUsed: string;
  repsDone: string;
}

/** Comparaison volume/tonnage prévu (programme) vs réalisé (retour élève). */
export interface PlannedVsActualTrainingMetrics {
  planned: SessionMetrics;
  /** null tant qu'aucun retour élève n'existe pour cette séance. */
  actual: SessionMetrics | null;
  volumeDeltaPercent: number | null;
  tonnageDeltaKg: number | null;
  tonnageDeltaPercent: number | null;
}

/* ─── Calendrier / réservation (chantier "supabase-calendar-booking-system") ───
 * Types de la table Supabase réelle `appointments` + `coach_availabilities` +
 * `coach_unavailabilities` + `booking_settings`. Aucun mock équivalent
 * n'existait avant ce chantier (voir docs/supabase-calendar-booking-model.md).
 */

export type AppointmentType =
  | "Coaching en salle"
  | "Coaching visio"
  | "Point nutrition"
  | "Bilan mensuel"
  | "Appel suivi"
  | "Autre";

export const appointmentTypes: AppointmentType[] = [
  "Coaching en salle",
  "Coaching visio",
  "Point nutrition",
  "Bilan mensuel",
  "Appel suivi",
  "Autre",
];

export type AppointmentStatus = "pending" | "confirmed" | "cancelled" | "completed" | "no_show";

export interface AdminAppointment {
  id: string;
  studentId: string | null;
  coachId: string | null;
  title: string;
  description: string;
  appointmentType: AppointmentType;
  startAt: string;
  endAt: string;
  timezone: string;
  location: string;
  meetingUrl: string;
  status: AppointmentStatus;
  cancellationReason: string;
  rescheduledFromId: string | null;
  icsUid: string;
  createdAt: string;
  updatedAt: string;
}

/** 0 dimanche .. 6 samedi (voir JS Date#getDay(), même convention que la colonne `weekday`). */
export type Weekday = 0 | 1 | 2 | 3 | 4 | 5 | 6;

export const weekdayLabels: Record<Weekday, string> = {
  0: "Dimanche",
  1: "Lundi",
  2: "Mardi",
  3: "Mercredi",
  4: "Jeudi",
  5: "Vendredi",
  6: "Samedi",
};

export interface CoachAvailability {
  id: string;
  coachId: string | null;
  weekday: Weekday;
  /** "09:00" (format HH:mm, colonne SQL `time`). */
  startTime: string;
  endTime: string;
  slotDurationMinutes: number;
  appointmentType: AppointmentType;
  location: string;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

/**
 * Catégorie d'un événement du coach (chantier "admin-apple-calendar") :
 * la table `coach_unavailabilities` reste la source des périodes qui
 * bloquent les créneaux élèves ; `personal`/`professional` sont des
 * événements privés de l'admin (titre/notes/lieu JAMAIS exposés aux
 * élèves), `unavailability` la valeur historique par défaut.
 */
export type CoachEventCategory = "unavailability" | "personal" | "professional";

export interface CoachUnavailability {
  id: string;
  coachId: string | null;
  startAt: string;
  endAt: string;
  reason: string;
  /** Défaut "unavailability" tant que la migration calendrier n'est pas appliquée. */
  category: CoachEventCategory;
  /** Titre privé (événements personnels/professionnels) — vide pour une indisponibilité simple. */
  title: string;
  /** Notes privées, visibles admin uniquement. */
  notes: string;
  /** Lieu facultatif, privé. */
  location: string;
  /** Événement sur toute la journée. */
  allDay: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface BookingSettings {
  id: string | null;
  minLeadMinutes: number;
  maxDaysAhead: number;
  defaultDurationMinutes: number;
}

/** Un créneau proposable à la réservation, déjà purgé des chevauchements/indisponibilités. */
/**
 * Un créneau proposable à un élève.
 *
 * ⚠️ LE CRÉNEAU PORTE SON PROPRIÉTAIRE, ET C'EST TOUT L'OBJET DU LOT 1.
 * Jusqu'ici `AvailableSlot` ne contenait que des horaires : le navigateur
 * n'avait donc rien de vérifiable à transmettre, et
 * `create_appointment_atomic` déduisait le coach de `students.coach_id`.
 * Mesure du 15/11/2026 sur la base réelle : 7 rendez-vous sur 9 sans
 * `coach_id`, et AUCUN attribuable depuis sa disponibilité d'origine (toutes
 * les disponibilités compatibles étaient elles-mêmes sans propriétaire).
 *
 * `availabilityId` est l'identifiant RÉEL de la ligne `coach_availabilities`.
 * Il n'est pas cru sur parole : la RPC le relit en base, vérifie le jour,
 * l'horaire, la durée, l'état actif et le droit de l'élève, puis déduit
 * `coach_id` de CETTE ligne. `coachId` ci-dessous ne sert qu'à l'affichage.
 */
export interface AvailableSlot {
  availabilityId: string;
  /**
   * Propriétaire réel de la disponibilité — jamais `null` : un créneau sans
   * propriétaire n'est pas proposé (voir `computeAvailableSlots`).
   */
  coachId: string;
  startAt: string;
  endAt: string;
  appointmentType: AppointmentType;
  location: string;
}

/* ─── Centre d'activité (chantier "supabase-activity-notifications") ───
 * Types de la table Supabase réelle `activity_events`. Aucun système de
 * notification équivalent n'existait avant ce chantier (le panneau
 * "Notifications (exemple)" de /admin et coachNotifications côté élève sont
 * des fonctionnalités mock distinctes, non liées, non modifiées ici).
 */

export type ActivityActorType = "student" | "coach" | "system";

export type ActivityEventType =
  | "onboarding_completed"
  | "weight_added"
  | "workout_feedback_submitted"
  | "nutrition_log_filled"
  | "appointment_booked"
  | "appointment_cancelled"
  | "document_assigned"
  | "document_viewed"
  | "program_assigned"
  | "nutrition_assigned"
  | "coach_note_added"
  | "progress_photo_uploaded"
  | "payment_succeeded"
  | "payment_failed"
  | "subscription_cancelled";

export interface ActivityEvent {
  id: string;
  studentId: string | null;
  actorType: ActivityActorType;
  eventType: ActivityEventType;
  title: string;
  description: string;
  /** Contient généralement { link: string } — page admin à ouvrir depuis le centre d'activité. */
  metadata: Record<string, unknown>;
  isRead: boolean;
  createdAt: string;
}

/* ─── Paiements / abonnements Stripe (chantier "supabase-stripe-payments-subscriptions") ───
 * Types des tables Supabase réelles billing_customers / subscriptions /
 * stripe_payments / billing_events — voir supabase/schema.sql et
 * docs/supabase-stripe-payments-subscriptions-model.md. Distincts de
 * StudentPaymentProfile/StudentPaymentEntry (PaymentStatus/PaymentMethod
 * plus haut), qui restent la fiche paiement saisie manuellement par le
 * coach (table `payments`, inchangée) — deux systèmes séparés, non fusionnés.
 * Source de vérité : Stripe (webhook) → Supabase, jamais l'inverse.
 */

export interface BillingCustomer {
  id: string;
  studentId: string;
  stripeCustomerId: string;
  email: string;
  createdAt: string;
  updatedAt: string;
}

/** Statut Stripe brut (jamais traduit avant stockage) — voir lib/stripe/status.ts pour la traduction élève (actif/en attente/paiement échoué/annulé/expiré). */
export type StripeSubscriptionStatus =
  | "incomplete"
  | "incomplete_expired"
  | "trialing"
  | "active"
  | "past_due"
  | "canceled"
  | "unpaid"
  | "paused";

export interface Subscription {
  id: string;
  studentId: string;
  stripeCustomerId: string | null;
  stripeSubscriptionId: string;
  stripePriceId: string | null;
  stripeProductId: string | null;
  planName: string;
  status: StripeSubscriptionStatus | string;
  currentPeriodStart: string | null;
  currentPeriodEnd: string | null;
  cancelAtPeriodEnd: boolean;
  cancelledAt: string | null;
  amountCents: number | null;
  currency: string;
  createdAt: string;
  updatedAt: string;
}

export interface StripePayment {
  id: string;
  studentId: string;
  stripeCustomerId: string | null;
  stripePaymentIntentId: string | null;
  stripeInvoiceId: string | null;
  stripeSubscriptionId: string | null;
  amountCents: number | null;
  currency: string;
  status: string;
  paidAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface BillingEvent {
  id: string;
  stripeEventId: string;
  eventType: string;
  payload: Record<string, unknown>;
  processedAt: string;
  createdAt: string;
}

/** Statut simplifié affiché à l'élève, dérivé de Subscription.status (voir lib/stripe/status.ts). */
export type StudentBillingStatus = "actif" | "en_attente" | "paiement_echoue" | "annule" | "expire" | "sans_abonnement";

/** Résumé billing d'un élève, composé pour l'affichage admin/élève (voir lib/supabase/billing.ts). */
export interface StudentBillingSummary {
  studentId: string;
  customer: BillingCustomer | null;
  subscription: Subscription | null;
  lastPayment: StripePayment | null;
  status: StudentBillingStatus;
}

/* ─── Accès conditionnel au site (chantier "supabase-stripe-access-control") ───
 * Colonnes ajoutées sur student_profiles — voir supabase/schema.sql et
 * lib/supabase/student-access.ts. `subscription_required` (défaut) : accès
 * dérivé de subscriptions.status. `manual_allowed`/`manual_blocked` :
 * dérogation posée par le coach, prioritaire sur le statut Stripe.
 */
export type BillingAccessMode = "subscription_required" | "manual_allowed" | "manual_blocked";

/** Raison précise de l'autorisation/refus d'accès — sert à afficher un message explicite (jamais juste "bloqué"). */
export type StudentAccessReason =
  /**
   * ⚠️ LE MODE DE FACTURATION N'A PAS PU ÊTRE LU — ce n'est pas un verdict.
   * Une lecture qui échoue (privilège retiré, panne, session non réhydratée)
   * ne dit rien des droits de l'élève. La traiter comme « abonnement requis »
   * transforme une panne d'infrastructure en décision commerciale contre un
   * client qui paie : c'est ce qui a bloqué tous les élèves le 18/10.
   */
  | "indetermine"
  | "manual_allowed"
  | "manual_blocked"
  | "subscription_active"
  | "no_subscription"
  | "subscription_incomplete"
  | "subscription_incomplete_expired"
  | "subscription_past_due"
  | "subscription_canceled"
  | "subscription_unpaid"
  | "subscription_paused";

export interface StudentAccessStatus {
  allowed: boolean;
  reason: StudentAccessReason;
  accessMode: BillingAccessMode;
  /** Statut Stripe brut ayant servi au calcul (null si aucun abonnement) — jamais recalculé/stocké ailleurs, toujours dérivé à la volée. */
  subscriptionStatus: string | null;
}

/* ─── Modèles d'abonnements (chantier "supabase-subscription-templates") ───
 * Formules gérées depuis l'admin (table subscription_templates) au lieu
 * d'un mapping figé par variables d'environnement — voir
 * lib/supabase/subscription-templates.ts et
 * docs/supabase-stripe-payments-subscriptions-model.md.
 */
export type BillingInterval = "monthly" | "quarterly" | "yearly" | "one_time";

/**
 * Programme du catalogue public (chantier module Programmation, étape 6) —
 * uniquement les champs marketing exposés à un visiteur anonyme sur
 * /programmes et la home page. Jamais le détail séance/exercice (voir
 * lib/supabase/public-programs.ts).
 */
export interface PublicProgramSummary {
  id: string;
  name: string;
  goal: string;
  description: string;
  level: string;
  durationWeeks: number;
  bannerUrl: string | null;
  /** null = programme gratuit (aucune formule liée). */
  priceCents: number | null;
  currency: string;
}

/**
 * Résultat typé de la récupération du catalogue public de programmes
 * (correctif chantier /programmes, juillet 2026) — distingue explicitement
 * un succès (avec ou sans programme publié) d'un échec de récupération.
 * Avant ce type, toute erreur Supabase était silencieusement transformée en
 * tableau vide, indiscernable d'un catalogue réellement vide (voir
 * lib/supabase/public-programs.ts).
 */
export type PublicProgramsResult =
  | { status: "success"; programs: PublicProgramSummary[] }
  | { status: "error"; message: string };

export interface SubscriptionTemplate {
  id: string;
  name: string;
  description: string;
  amountCents: number;
  currency: string;
  billingInterval: BillingInterval;
  durationMonths: number | null;
  stripeProductId: string | null;
  stripePriceId: string | null;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
  createdBy: string | null;
}

/* ─── Emails transactionnels (chantier "supabase-resend-transactional-emails") ───
 * Un seul journal (table email_logs) pour tous les emails envoyés via
 * Resend, quel que soit le déclencheur — voir
 * lib/email/send-transactional-email.ts et docs/resend-transactional-emails.md.
 * Union centralisée pour éviter les chaînes répétées dans le code.
 */
export type EmailType =
  | "welcome"
  | "subscription_assigned"
  | "payment_succeeded"
  | "payment_failed"
  | "subscription_cancelled"
  | "program_assigned"
  | "nutrition_assigned"
  | "document_assigned"
  | "appointment_created"
  | "appointment_cancelled"
  | "appointment_reminder"
  | "password_reset"
  | "account_expiry_warning"
  | "coach_invite"
  | "collaborator_invite"
  | "order_confirmation";

export type EmailStatus = "pending" | "sent" | "failed" | "skipped";

export interface EmailLog {
  id: string;
  recipientEmail: string;
  recipientUserId: string | null;
  emailType: EmailType;
  subject: string;
  resendEmailId: string | null;
  status: EmailStatus;
  relatedEntityType: string | null;
  relatedEntityId: string | null;
  errorMessage: string | null;
  metadata: Record<string, unknown>;
  sentAt: string | null;
  createdAt: string;
}
