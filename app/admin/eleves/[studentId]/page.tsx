"use client";

import { useState, useMemo } from "react";
import { useParams, useRouter } from "next/navigation";
import Link from "next/link";
import { Activity, AlertTriangle, ArrowLeft, Archive, CalendarDays, History, Lock, Pause, Play, Trash2, TrendingUp, Unlock } from "lucide-react";

import { ActivityFeed } from "@/components/admin/ActivityFeed";
import { AddCoachNoteModal } from "@/components/admin/AddCoachNoteModal";
import { AdminOnboardingDetailModal } from "@/components/admin/AdminOnboardingDetailModal";
import { AdminSection, InfoRow, TagList } from "@/components/admin/AdminSection";
import { RappelsEleveSection } from "@/components/admin/RappelsEleveSection";
import { ProfilPhysiologiqueSection } from "@/components/admin/physio/ProfilPhysiologiqueSection";
import { StudentPerformanceSection } from "@/components/admin/StudentPerformanceSection";
import { RecordsForceSectionCoach } from "@/components/force/RecordsForceSection";
import { StudentProfilePanel, StudentProfileTabs } from "@/components/admin/StudentProfileTabs";
import { AssignContentToStudentModal } from "@/components/admin/AssignContentToStudentModal";
import { CoachNutritionHistory } from "@/components/admin/CoachNutritionHistory";
import { EditStudentModal } from "@/components/admin/EditStudentModal";
import { NutritionWeekSummaryCard } from "@/components/admin/NutritionWeekSummaryCard";
import { StatusBadge, feedbackStatusTone, studentStatusTone } from "@/components/admin/StatusBadge";
import { PaymentSection } from "@/components/admin/PaymentSection";
import { StudentSubscriptionSection } from "@/components/admin/StudentSubscriptionSection";
import { DocumentStatusBadge } from "@/components/student/DocumentStatusBadge";
import { MeasurementsSection } from "@/components/student/MeasurementsSection";
import { ProgressPhotoGallerySection } from "@/components/student/ProgressPhotoGallerySection";
import { WeightEvolutionCard } from "@/components/student/WeightEvolutionCard";
import {
  AnalysisFilterLabel,
  FilteredExerciseList,
  MuscleGroupBars,
  MuscleGroupFilterSelect,
  TrainingStatCards,
  UntaggedExercisesAlert,
} from "@/components/shared/TrainingMetricsSummary";
import { LINKED_STUDENT_ID } from "@/data/admin";
import {
  bodyMeasurements as elveMeasurements,
  customMeasurements as elveCustomMeasurements,
  progressPhotos as elveProgressPhotos,
  student as elveStudentSeed,
  weightHistory as elveWeightHistory,
} from "@/data/student";
import { useAdminData } from "@/hooks/useAdminData";
import { CATEGORIE_PAR_DEFAUT, type CategorieProfil } from "@/lib/student-profile-sections";
import { computeCurrentWeekNumber } from "@/lib/training-schedule";
import { ProgramStartDateField } from "@/components/admin/ProgramStartDateField";
import { useContentAssignment } from "@/hooks/useContentAssignment";
import { useGuardedNutritionAssignment } from "@/hooks/useGuardedNutritionAssignment";
import { useStudentProfile } from "@/hooks/useStudentProfile";
import { useSupabaseDocuments } from "@/hooks/useSupabaseDocuments";
import { useSupabaseDocumentsForStudent } from "@/hooks/useSupabaseDocumentsForStudent";
import { useSupabaseNutritionPlans } from "@/hooks/useSupabaseNutritionPlans";
import { useSupabaseProgram } from "@/hooks/useSupabaseProgram";
import { useSupabaseProgramsSummary } from "@/hooks/useSupabaseProgramsSummary";
import { useSupabaseStudentDetail } from "@/hooks/useSupabaseStudentDetail";
import {
  computeDocumentAvailability,
  feedbackStatusLabels,
  feedbackTypeLabels,
  formatDate,
  formatDateTime,
  fullName,
  generateId,
  normalizeAdminStudent,
  studentStatusLabels,
} from "@/lib/admin";
import { bodyMeasurementLabels, nextWeightHistoryMonth } from "@/lib/profile";
import { createSupabaseBrowserClient } from "@/lib/supabase/browser";
import { unlockDocumentForStudent as unlockDocumentForStudentSupabase } from "@/lib/supabase/documents";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import { calculatePlannedVsActualMetrics, calculateWeekMetrics, formatTonnage } from "@/lib/training-metrics";
import type {
  AdminStudent,
  BodyMeasurementType,
  MeasurementLogEntry,
  MuscleGroupFilter,
  ProgressPhoto,
  StudentPaymentProfile,
} from "@/types";
import type { CustomMeasurementInput } from "@/components/student/UpdateMeasurementsModal";
import { Loader } from "@/components/ui/Loader";

/**
 * Un profil élève Supabase pas encore complété (student_profiles absent)
 * renvoie 0/"" pour ses champs de coaching — affichés tels quels, "0 ans"
 * ou "0 kg" auraient l'air d'une vraie valeur plutôt que d'un champ vide.
 */
function formatNumberOrEmpty(value: number, suffix: string) {
  return value > 0 ? `${value}${suffix}` : "Non renseigné";
}

function formatTextOrEmpty(value: string) {
  return value.trim().length > 0 ? value : "Non renseigné";
}

export default function AdminStudentDetailPage() {
  const params = useParams<{ studentId: string }>();
  const router = useRouter();
  const { state, updateStudent, addCoachNote, setAssignment, unlockDocumentForStudent, unlockAllDocumentsForStudent } =
    useAdminData();
  const { students, feedback, manualDocumentUnlocks } = state;
  /*
   * L'onglet ouvert.
   *
   * ⚠️ UN ÉTAT LOCAL, PAS UN PARAMÈTRE D'URL. `useSearchParams` impose une
   * frontière `<Suspense>` en Next 16 (voir app/reinitialiser-mot-de-passe) :
   * beaucoup de risque architectural pour une commodité, dans un chantier qui ne
   * doit rien changer d'autre que le rangement.
   */
  const [ongletActif, setOngletActif] = useState<CategorieProfil>(CATEGORIE_PAR_DEFAUT);
  const [selectedMuscleGroup, setSelectedMuscleGroup] = useState<MuscleGroupFilter>("tous");
  const [statusActionError, setStatusActionError] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState(false);

  // L'assignation réelle n'est activée que si l'élève affiché est lui-même
  // réel (isSupabaseStudent, défini plus bas).
  // ⚠️ DEUX BESOINS DISTINCTS, DEUX LECTURES DISTINCTES.
  //
  // 1. Le CATALOGUE, uniquement pour la modale « Attribuer un contenu » : elle
  //    n'affiche que des noms et des compteurs, donc le RÉSUMÉ suffit — ni
  //    exercices, ni blocs, ni prescriptions.
  // 2. Le PROGRAMME ASSIGNÉ, lui, a besoin de ses séances complètes (métriques
  //    de la semaine, recherche de la dernière séance faite) : il est lu seul,
  //    par son identifiant.
  //
  // Auparavant cette page chargeait TOUT le catalogue COMPLET pour ces deux
  // usages. C'est cette lecture globale qui gonflait la liste d'identifiants
  // envoyée dans l'URL PostgREST jusqu'au rejet par la passerelle (voir
  // `lireParLots` dans lib/supabase/programs.ts).
  const supabaseProgramsActive = isSupabaseConfigured();
  const supabaseProgramsSummary = useSupabaseProgramsSummary();
  /*
   * ⚠️ LA SOURCE DÉPEND DE LA CONFIGURATION, PLUS DU NOMBRE DE LIGNES. Le
   * commentaire juste au-dessus disait « priorité Supabase dès qu'au moins un
   * programme réel existe » : c'était la règle `programs.length > 0`, et elle
   * est fausse au premier rendu, où la liste est vide parce que la requête est
   * en vol. La modale « Attribuer un contenu » offrait alors les programmes de
   * démonstration de `data/admin.ts` — à l'endroit précis où un clic écrit une
   * affectation. La nutrition et les documents, deux lignes plus bas, posaient
   * déjà la bonne question.
   */
  const programs = supabaseProgramsActive ? supabaseProgramsSummary.programs : state.programs;
  // Nutrition : dès que Supabase est configuré, jamais de repli mock (voir
  // /admin/nutrition) — un élève réel sans plan réel affiche "Aucun plan
  // attribué", jamais un plan mock.
  const supabaseNutritionActive = isSupabaseConfigured();
  const supabaseNutritionPlans = useSupabaseNutritionPlans();
  const nutritionPlans = supabaseNutritionActive ? supabaseNutritionPlans.plans : state.nutritionPlans;
  // Documents : même principe, jamais de repli mock une fois Supabase
  // configuré (voir /admin/documents).
  const supabaseDocumentsActive = isSupabaseConfigured();
  const supabaseDocuments = useSupabaseDocuments();
  const documents = supabaseDocumentsActive ? supabaseDocuments.documents : state.documents;

  // Toujours monté (règle des hooks), même si l'élève affiché n'est pas
  // l'élève relié — utilisé uniquement quand isLinked est vrai.
  const linkedProfile = useStudentProfile(LINKED_STUDENT_ID, {
    profile: elveStudentSeed,
    weightHistory: elveWeightHistory,
    measurements: elveMeasurements,
    customMeasurements: elveCustomMeasurements,
    measurementHistory: [],
    photos: elveProgressPhotos,
  });

  // Priorité à Supabase quand l'id de l'URL correspond à un élève réel
  // (UUID) ; sinon la page retombe sur la logique mock existante
  // (isLinked / useAdminData) — voir hooks/useSupabaseStudentDetail.ts.
  const supabaseDetail = useSupabaseStudentDetail(params.studentId);
  /**
   * Date de début du programme actif, lue sur l'affectation.
   *
   * ⚠️ ELLE NE VIENT PAS DE `programs` : `assignedProgram` sort d'une liste de
   * MODÈLES, où un programme n'a pas de date de début — il en a une par élève.
   * D'où cette lecture séparée, injectée dans le calcul plus bas.
   */
  const [debutProgrammeActif, setDebutProgrammeActif] = useState<string | null>(null);
  const isSupabaseStudent = supabaseDetail.student !== null;
  /*
   * ⚠️ CES TROIS DRAPEAUX DÉCIDENT « VRAIE ÉCRITURE OU localStorage », et c'est
   * la conséquence la plus grave du défaut corrigé ici. Tant qu'ils se lisaient
   * sur le NOMBRE de lignes chargées, un coach qui cliquait « Attribuer » avant
   * la fin des requêtes voyait « Assignation mise à jour » sans qu'aucune ligne
   * n'atteigne `assignments` — un faux succès, exactement celui que
   * scripts/tests/admin-chargement-mock.mts rejoue sur le hook.
   *
   * Ils gardent leur garde `isSupabaseStudent` : une fiche de démonstration ne
   * doit pas écrire en base, même avec Supabase configuré.
   */
  const canAssignRealPrograms = isSupabaseStudent && supabaseProgramsActive;
  // Identifiant du programme assigné, déterminé EXACTEMENT comme avant (premier
  // programme du catalogue figurant dans les assignations de l'élève) — seule
  // la source change : le résumé au lieu du catalogue complet. Le hook est
  // monté inconditionnellement (règle des hooks) et ne lit rien tant que cet
  // identifiant est indéfini.
  const idProgrammeAssigne = supabaseProgramsSummary.programs.find((p) =>
    (supabaseDetail.student?.assignedProgramIds ?? []).includes(p.id),
  )?.id;
  const programmeAssigneComplet = useSupabaseProgram(idProgrammeAssigne);
  const canAssignRealNutrition = isSupabaseStudent && supabaseNutritionActive;
  const canAssignRealDocuments = isSupabaseStudent && supabaseDocumentsActive;

  // Documents réellement accessibles à cet élève précis (disponibilité
  // incluse) — hook toujours monté (règle des hooks), no-op si l'élève
  // affiché n'est pas réel.
  const studentDocuments = useSupabaseDocumentsForStudent(
    isSupabaseStudent ? (supabaseDetail.student?.id ?? null) : null,
    isSupabaseStudent ? (supabaseDetail.student?.startDate ?? null) : null,
  );

  const baseSetAssignment = useContentAssignment(
    { programme: canAssignRealPrograms, nutrition: canAssignRealNutrition, document: canAssignRealDocuments },
    setAssignment,
    () => {
      void supabaseProgramsSummary.refetch();
      void programmeAssigneComplet.refetch();
      void supabaseNutritionPlans.refetch();
      void supabaseDocuments.refetch();
      void studentDocuments.refetch();
    },
    // fix/student-profile-content-assignment : la modale « Attribuer un
    // contenu » de cette page ne doit déclencher AUCUN email (ni achat, ni
    // webhook) — seule l'attribution elle-même est écrite. Les retraits
    // directs de la fiche n'envoyaient déjà rien (assigned=false).
    { notifyByEmail: false },
  );

  // MÊME garde d'assignation que /admin/nutrition : un plan v2 incomplet est
  // refusé AVANT toute écriture, donc sans jamais retirer le plan déjà
  // assigné à l'élève. Les programmes et les documents passent inchangés.
  const nutritionVersionsById = useMemo(
    () => Object.fromEntries(nutritionPlans.map((p) => [p.id, p.nutritionModelVersion])),
    [nutritionPlans],
  );
  const guardedNutrition = useGuardedNutritionAssignment(baseSetAssignment, nutritionVersionsById);
  const handleSetAssignment = guardedNutrition.setAssignment;

  // La date du jour, calculée UNE fois (A5.8). Lue pendant le rendu, elle
  // différerait entre le serveur et le client autour de minuit, et React
  // remplacerait silencieusement le HTML pré-rendu. Même précaution qu'A5.6.
  const aujourdHui = useMemo(() => {
    const maintenant = new Date();
    return `${maintenant.getFullYear()}-${String(maintenant.getMonth() + 1).padStart(2, "0")}-${String(
      maintenant.getDate(),
    ).padStart(2, "0")}`;
  }, []);

  const rawStudent = isSupabaseStudent ? supabaseDetail.student : students.find((s) => s.id === params.studentId);

  if (!rawStudent) {
    if (supabaseDetail.loading) {
      return <Loader libelle="Chargement…" variante="ligne" />;
    }
    return (
      <div>
        <Link href="/admin/eleves" className="mb-6 inline-flex items-center gap-2 text-xs uppercase tracking-widest text-muted-foreground hover:text-foreground">
          <ArrowLeft size={14} />
          Élèves
        </Link>
        <p className="text-sm text-muted-foreground">Élève introuvable.</p>
      </div>
    );
  }

  /*
   * ⚠️ LA MODALE « ATTRIBUER UN CONTENU » NE DOIT PAS S'OUVRIR SUR DES
   * FIXTURES. Les trois catalogues (programmes, plans, documents) la
   * remplissent ; la fiche elle-même est déjà chargée à ce point (garde
   * `!rawStudent` ci-dessus), mais ces trois listes peuvent encore être en
   * vol. Sans cette garde, la source serait bien Supabase — donc vide — mais
   * les drapeaux d'écriture, eux, seraient déjà vrais : un clic partirait
   * contre un catalogue incomplet.
   *
   * La garde est APRÈS tous les hooks (règle des hooks).
   */
  if (
    supabaseProgramsActive &&
    (supabaseProgramsSummary.loading || supabaseNutritionPlans.loading || supabaseDocuments.loading)
  ) {
    return <Loader libelle="Chargement de la fiche élève…" variante="ligne" />;
  }

  // Un enregistrement élève admin peut dater d'avant l'ajout de certains
  // champs (mensurations, photos, préférences...) — on normalise pour ne
  // jamais planter sur une liste undefined plus bas dans la page.
  const student = normalizeAdminStudent(rawStudent);

  // Fiche student_profiles brute (tous les champs du questionnaire
  // onboarding) pour un élève Supabase — les cartes résumé plus bas
  // (Préférences alimentaires/sportives, Objectifs, Blessures) doivent lire
  // ces vraies colonnes plutôt que student.foodPreferences/sportPreferences/
  // injuries, qui ne portent qu'un sous-ensemble ancien/différent des champs
  // (voir "Voir le questionnaire complet", même source ici).
  const onboardingProfile = isSupabaseStudent ? supabaseDetail.profile : null;

  const isLinked = !isSupabaseStudent && student.id === LINKED_STUDENT_ID;

  const weightProfile = isLinked
    ? linkedProfile.state.profile
    : {
        id: student.id,
        firstName: student.firstName,
        lastName: student.lastName,
        goal: student.goal,
        level: student.level,
        startDate: student.startDate,
        weekNumber: 1,
        age: student.age,
        heightCm: student.heightCm,
        currentWeightKg: student.currentWeightKg,
        targetWeightKg: student.targetWeightKg,
        // Champ additionnel (absent de StudentProfile) utilisé en repli par
        // computeWeightEvolution quand l'élève n'a pas encore d'historique
        // de poids valide.
        startWeightKg: student.startWeightKg,
        trainingFrequencyPerWeek: student.trainingFrequencyPerWeek,
        trainingLocation: student.trainingLocation,
        coachingStatus: student.status,
      };
  const weightHistory = isLinked ? linkedProfile.state.weightHistory : student.weightHistory;
  const measurements = isLinked ? linkedProfile.state.measurements : student.measurements;
  const customMeasurements = isLinked ? linkedProfile.state.customMeasurements : student.customMeasurements;
  const measurementHistory = isLinked ? linkedProfile.state.measurementHistory : student.measurementHistory;
  const photos = isLinked ? linkedProfile.state.photos : student.progressPhotos;

  function handleUpdateWeight(weightKg: number): Promise<boolean> | void {
    if (isSupabaseStudent) {
      return supabaseDetail.updateWeight(weightKg);
    }
    if (isLinked) {
      linkedProfile.updateWeight(weightKg);
      return;
    }
    const currentHistory = Array.isArray(student!.weightHistory) ? student!.weightHistory : [];
    const newHistory = [...currentHistory, { month: nextWeightHistoryMonth(currentHistory), kg: weightKg }];
    updateStudent(student!.id, { currentWeightKg: weightKg, weightHistory: newHistory });
  }

  function handleUpdateTarget(targetKg: number): Promise<boolean> | void {
    if (isSupabaseStudent) {
      return supabaseDetail.updateTarget(targetKg);
    }
    if (isLinked) {
      linkedProfile.updateProfile({ targetWeightKg: targetKg });
      return;
    }
    updateStudent(student!.id, { targetWeightKg: targetKg });
  }

  function handleUpdateMeasurements(
    values: Partial<Record<BodyMeasurementType, number>>,
    date: string,
    note: string,
    custom: CustomMeasurementInput | null,
  ) {
    if (isSupabaseStudent) {
      supabaseDetail.updateMeasurements(values, date, note, custom);
      return;
    }
    if (isLinked) {
      linkedProfile.updateMeasurements(values, date, note, custom);
      return;
    }
    const newHistoryEntries: MeasurementLogEntry[] = [];
    const measuredAt = date || new Date().toISOString().slice(0, 10);
    const createdAt = new Date().toISOString();

    const seenTypes = new Set<BodyMeasurementType>();
    const nextMeasurements = student!.measurements.map((m) => {
      const newValue = values[m.type];
      if (newValue === undefined) return m;
      seenTypes.add(m.type);
      newHistoryEntries.push({
        id: generateId("meas-log"),
        studentId: student!.id,
        key: m.type,
        label: bodyMeasurementLabels[m.type] ?? m.type,
        value: newValue,
        unit: m.unit,
        measuredAt,
        note,
        createdAt,
      });
      return { ...m, currentValue: newValue, note: note || m.note, lastUpdatedAt: date };
    });

    // Une mensuration préréglée saisie pour la première fois (aucun
    // enregistrement existant pour ce type chez cet élève) doit créer une
    // nouvelle ligne plutôt que d'être silencieusement ignorée — valeur de
    // départ = valeur actuelle ("Première mesure", évolution à 0).
    for (const type of Object.keys(values) as BodyMeasurementType[]) {
      const newValue = values[type];
      if (newValue === undefined || seenTypes.has(type)) continue;
      const unit = type === "poids" ? "kg" : "cm";
      nextMeasurements.push({
        id: generateId("meas"),
        studentId: student!.id,
        type,
        unit,
        startValue: newValue,
        currentValue: newValue,
        note,
        lastUpdatedAt: date,
      });
      newHistoryEntries.push({
        id: generateId("meas-log"),
        studentId: student!.id,
        key: type,
        label: bodyMeasurementLabels[type] ?? type,
        value: newValue,
        unit,
        measuredAt,
        note,
        createdAt,
      });
    }

    // Une mesure personnalisée déjà existante (même nom) est mise à jour
    // plutôt que dupliquée : la valeur de départ reste exploitable comme
    // historique (voir hooks/useStudentProfile.ts pour la même logique).
    let nextCustom = student!.customMeasurements;
    if (custom) {
      const normalizedName = custom.name.trim().toLowerCase();
      const existing = nextCustom.find((m) => m.name.trim().toLowerCase() === normalizedName);
      if (existing) {
        nextCustom = nextCustom.map((m) =>
          m.id === existing.id
            ? { ...m, currentValue: custom.value, note: custom.note || m.note, lastUpdatedAt: date }
            : m,
        );
        newHistoryEntries.push({
          id: generateId("meas-log"),
          studentId: student!.id,
          key: existing.id,
          label: existing.name,
          value: custom.value,
          unit: custom.unit,
          measuredAt,
          note: custom.note,
          createdAt,
        });
      } else {
        const newCustomId = generateId("custom");
        nextCustom = [
          ...nextCustom,
          {
            id: newCustomId,
            studentId: student!.id,
            name: custom.name,
            unit: custom.unit,
            startValue: custom.value,
            currentValue: custom.value,
            note: custom.note,
            lastUpdatedAt: date,
          },
        ];
        newHistoryEntries.push({
          id: generateId("meas-log"),
          studentId: student!.id,
          key: newCustomId,
          label: custom.name,
          value: custom.value,
          unit: custom.unit,
          measuredAt,
          note: custom.note,
          createdAt,
        });
      }
    }
    updateStudent(student!.id, {
      measurements: nextMeasurements,
      customMeasurements: nextCustom,
      measurementHistory: [...student!.measurementHistory, ...newHistoryEntries],
    });
  }

  function handleAddPhoto(photo: ProgressPhoto) {
    if (isSupabaseStudent) {
      supabaseDetail.addPhoto(photo);
      return;
    }
    if (isLinked) {
      linkedProfile.addPhoto(photo);
      return;
    }
    updateStudent(student!.id, { progressPhotos: [...student!.progressPhotos, photo] });
  }

  function handleDeletePhoto(photoId: string) {
    if (isSupabaseStudent) {
      supabaseDetail.deletePhoto(photoId);
      return;
    }
    if (isLinked) {
      linkedProfile.removePhoto(photoId);
      return;
    }
    updateStudent(student!.id, {
      progressPhotos: student!.progressPhotos.filter((photo) => photo.id !== photoId),
    });
  }

  function handleUpdatePayment(nextPaymentProfile: StudentPaymentProfile) {
    if (isSupabaseStudent) {
      supabaseDetail.updatePayment(nextPaymentProfile);
      return;
    }
    updateStudent(student!.id, { paymentProfile: nextPaymentProfile });
  }

  function applyStudentUpdate(partial: Partial<AdminStudent>): Promise<boolean> | void {
    if (isSupabaseStudent) {
      return supabaseDetail.updateStudentFields(partial);
    }
    updateStudent(student!.id, partial);
  }

  function handleAddCoachNote(text: string) {
    if (isSupabaseStudent) {
      supabaseDetail.addCoachNote(text);
      return;
    }
    addCoachNote(student!.id, text);
  }

  // ⚠️ LE PROGRAMME COMPLET, PAS LE RÉSUMÉ. Tout ce qui suit lit
  // `assignedProgram.sessions` en détail (métriques, exercices) : un résumé y
  // donnerait des chiffres faux plutôt qu'une erreur.
  const assignedProgram = isSupabaseStudent
    ? (programmeAssigneComplet.program ?? undefined)
    : state.programs.find((p) => student.assignedProgramIds.includes(p.id));
  const assignedPlan = nutritionPlans.find((p) => student.assignedNutritionPlanIds.includes(p.id));
  // Documents : élève réel -> disponibilité réelle (déblocage propre à
  // l'assignation puis règle du document, voir lib/supabase/documents.ts) ;
  // élève mock -> calcul existant (computeDocumentAvailability + déblocages
  // manuels localStorage).
  const documentsWithAvailability = isSupabaseStudent
    ? studentDocuments.documents
    : documents
        .filter((d) => student.assignedDocumentIds.includes(d.id))
        .map((d) => ({
          document: d,
          availability: computeDocumentAvailability(
            student,
            d,
            manualDocumentUnlocks.filter((u) => u.studentId === student.id),
          ),
          // Élève de démonstration : aucune ligne `document_assignments`, donc
          // aucun `viewed_at` à lire. On n'en fabrique pas (A).
          viewedAt: null as string | null,
        }));
  const availableDocuments = documentsWithAvailability.filter((d) => d.availability.available);
  const lockedDocuments = documentsWithAvailability.filter((d) => !d.availability.available);

  async function handleUnlockDocument(documentId: string) {
    if (isSupabaseStudent) {
      const supabase = createSupabaseBrowserClient();
      if (supabase) {
        await unlockDocumentForStudentSupabase(supabase, student!.id, documentId);
        await studentDocuments.refetch();
        return;
      }
    }
    unlockDocumentForStudent(student!.id, documentId);
  }

  async function handleUnlockAllDocuments() {
    if (isSupabaseStudent) {
      const supabase = createSupabaseBrowserClient();
      if (supabase) {
        for (const { document } of lockedDocuments) {
          await unlockDocumentForStudentSupabase(supabase, student!.id, document.id);
        }
        await studentDocuments.refetch();
        return;
      }
    }
    unlockAllDocumentsForStudent(student!.id);
  }

  /**
   * Suppression complète et définitive (chantier "bouton suppression
   * élève") — fiche, toutes les données liées (cascade FK), fichiers
   * Storage de progression et compte de connexion. Réservée aux élèves
   * Supabase réels (isSupabaseStudent) : un élève mock n'a rien à supprimer
   * côté serveur. window.confirm reprend le même garde-fou que le bouton
   * "Archiver l'élève" juste au-dessus, en insistant sur l'irréversibilité
   * (contrairement à l'archivage, qui reste réversible).
   */
  async function handleDeleteStudent() {
    if (
      !window.confirm(
        `Supprimer définitivement ${student.firstName} ${student.lastName} ? Cette action est IRRÉVERSIBLE : le profil, l'historique, les photos et l'accès de connexion seront tous supprimés.`,
      )
    ) {
      return;
    }
    setDeleteError(false);
    setDeleting(true);
    const response = await fetch(`/api/admin/students/${student.id}`, { method: "DELETE" });
    if (!response.ok) {
      setDeleting(false);
      setDeleteError(true);
      return;
    }
    router.push("/admin/eleves");
  }

  const studentFeedback = (isSupabaseStudent ? supabaseDetail.feedback : feedback.filter((f) => f.studentId === student.id))
    .slice()
    .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());

  /**
   * ⚠️ CE CALCUL ÉTAIT DUPLIQUÉ ICI, À LA MAIN, ET C'EST CE QUI LE RENDAIT
   * FAUX. La page admin refaisait `floor(jours/7)+1` sur `student.startDate`
   * pendant que l'élève, lui, passait par `computeCurrentWeekNumber` — deux
   * implémentations de la même règle, condamnées à diverger. Il n'en reste
   * qu'une, et elle connaît la date de début de l'affectation.
   */
  const currentWeekNumber = assignedProgram
    ? computeCurrentWeekNumber(
        { ...assignedProgram, programStartDate: debutProgrammeActif },
        student,
      )
    : 1;
  const currentWeekMetrics = assignedProgram
    ? calculateWeekMetrics(assignedProgram.sessions, currentWeekNumber, selectedMuscleGroup)
    : null;

  const trainingFeedback = studentFeedback.filter((f) => f.type === "entrainement" && f.exerciseEntries.length > 0);
  const lastCompletedSession = trainingFeedback[0];
  const matchingPlannedSession =
    assignedProgram && lastCompletedSession
      ? assignedProgram.sessions.find(
          (s) => !s.isRestDay && s.name.toLowerCase() === lastCompletedSession.refLabel.toLowerCase(),
        )
      : undefined;
  const plannedVsActual =
    matchingPlannedSession && lastCompletedSession
      ? calculatePlannedVsActualMetrics(matchingPlannedSession, lastCompletedSession.exerciseEntries)
      : null;

  return (
    <div>
      <Link href="/admin/eleves" className="mb-6 inline-flex items-center gap-2 text-xs uppercase tracking-widest text-muted-foreground transition-colors hover:text-foreground">
        <ArrowLeft size={14} />
        Élèves
      </Link>

      <div className="mb-8 flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="mb-2 flex items-center gap-3">
            <h1 className="font-heading text-3xl font-extrabold uppercase text-foreground md:text-4xl">
              {fullName(student)}
            </h1>
            <StatusBadge label={studentStatusLabels[student.status]} tone={studentStatusTone(student.status)} />
          </div>
          <p className="text-sm text-muted-foreground">
            {student.email} · Élève depuis le {formatDate(student.startDate)}
          </p>
          {isLinked && (
            <p className="mt-1 text-xs text-primary">
              Compte relié à l&apos;espace élève connecté — le poids, les mensurations et les photos ajoutés ici
              apparaissent directement dans /profil.
            </p>
          )}
        </div>
        <div className="flex flex-wrap gap-2">
          {isSupabaseStudent && (
            <Link
              href={`/admin/eleves/${student.id}/progression`}
              className="pressable flex min-h-[44px] items-center gap-1.5 rounded-control border border-primary px-4 py-2 text-xs uppercase tracking-widest text-primary hover:bg-primary hover:text-primary-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
            >
              <TrendingUp size={14} />
              Progression
            </Link>
          )}
          {isSupabaseStudent && (
            <Link
              href={`/admin/eleves/${student.id}/calendrier`}
              className="pressable flex min-h-[44px] items-center gap-1.5 rounded-control border border-primary px-4 py-2 text-xs uppercase tracking-widest text-primary hover:bg-primary hover:text-primary-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
            >
              <CalendarDays size={14} />
              Calendrier
            </Link>
          )}
          <EditStudentModal student={student} onSave={applyStudentUpdate} />
          {guardedNutrition.refusal && (
            <p className="mb-4 w-full rounded-panel border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm text-destructive" role="alert">
              {guardedNutrition.refusal}
            </p>
          )}
          <AssignContentToStudentModal
            student={student}
            programs={programs}
            nutritionPlans={nutritionPlans}
            documents={documents}
            onSetAssignment={handleSetAssignment}
            isSupabaseStudent={isSupabaseStudent}
            canAssignRealPrograms={canAssignRealPrograms}
            canAssignRealNutrition={canAssignRealNutrition}
            canAssignRealDocuments={canAssignRealDocuments}
          />
          <AddCoachNoteModal onAdd={handleAddCoachNote} />
          {isSupabaseStudent && (
            <AdminOnboardingDetailModal studentId={student.id} student={student} onSaved={supabaseDetail.refetch} />
          )}
          <button
            type="button"
            onClick={async () => {
              setStatusActionError(false);
              const result = await applyStudentUpdate({ status: student.status === "pause" ? "actif" : "pause" });
              if (result === false) setStatusActionError(true);
            }}
            className="pressable flex min-h-[44px] items-center gap-1.5 rounded-control border border-warning/50 px-4 py-2 text-xs uppercase tracking-widest text-warning hover:bg-warning/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-warning/40"
          >
            {student.status === "pause" ? <Play size={13} /> : <Pause size={13} />}
            {student.status === "pause" ? "Réactiver" : "Mettre en pause"}
          </button>
          <button
            type="button"
            onClick={async () => {
              if (!window.confirm(`Archiver ${student.firstName} ${student.lastName} ? L'élève restera consultable mais ne sera plus actif.`)) {
                return;
              }
              setStatusActionError(false);
              const result = await applyStudentUpdate({ status: "terminé" });
              if (result === false) {
                setStatusActionError(true);
                return;
              }
              router.push("/admin/eleves");
            }}
            className="pressable flex min-h-[44px] items-center gap-1.5 rounded-control border border-destructive/50 px-4 py-2 text-xs uppercase tracking-widest text-destructive hover:bg-destructive/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-destructive/40"
          >
            <Archive size={13} />
            Archiver l&apos;élève
          </button>
          {isSupabaseStudent && (
            <button
              type="button"
              onClick={handleDeleteStudent}
              disabled={deleting}
              className="pressable flex min-h-[44px] items-center gap-1.5 rounded-control border border-destructive/50 bg-destructive/10 px-4 py-2 text-xs uppercase tracking-widest text-destructive hover:bg-destructive/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-destructive/40 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Trash2 size={13} />
              {deleting ? "Suppression…" : "Supprimer définitivement"}
            </button>
          )}
        </div>
        {statusActionError && (
          <p className="mt-2 flex w-full items-center gap-2 text-xs text-destructive">
            <AlertTriangle size={14} className="flex-shrink-0" />
            Échec de la mise à jour du statut. Réessaie.
          </p>
        )}
        {deleteError && (
          <p className="mt-2 flex w-full items-center gap-2 text-xs text-destructive">
            <AlertTriangle size={14} className="flex-shrink-0" />
            Échec de la suppression. Réessaie.
          </p>
        )}
      </div>

      {/* ══════════════════════════════════════════════════════════════════
          LE RANGEMENT DE LA FICHE — SIX ONGLETS, AUCUNE FONCTION DÉPLACÉE
          ══════════════════════════════════════════════════════════════════
          ⚠️ LE COMMENTAIRE PRÉCÉDENT DISAIT « LE PROFIL N'A PAS DE BARRE
          D'ONGLETS », ET CE N'EST PLUS VRAI. Il datait du chantier
          « Performances », dont le cahier des charges interdisait de déplacer
          l'existant — d'où une simple pile qui s'allongeait à chaque ajout. Le
          chantier de rangement lève cette interdiction : les sections sont
          RANGÉES, jamais modifiées.

          ⚠️ LES SIX PANNEAUX RESTENT MONTÉS. Les panneaux inactifs portent
          `hidden` : ils sont masqués, pas démontés. Six composants enfants lisent
          Supabase à leur montée (`RappelsEleveSection`, `CoachNutritionHistory`,
          `ProfilPhysiologiqueSection`, `NutritionWeekSummaryCard`,
          `StudentSubscriptionSection`, `ProgramStartDateField`) : un
          `{actif && …}` déplacerait l'instant de ces requêtes vers l'ouverture de
          l'onglet. Ce chantier ne range que l'affichage.

          ⚠️ L'EN-TÊTE ET LA BARRE D'ACTIONS RESTENT AU-DESSUS DES ONGLETS.
          Modifier, Attribuer un contenu, Ajouter une note, le questionnaire, la
          pause, l'archivage, la suppression, Progression et Calendrier doivent
          rester atteignables depuis n'importe quel onglet : les enfermer dans un
          panneau les rendrait plus difficiles à trouver qu'avant le rangement.

          ⚠️ AUCUN HOOK N'A BOUGÉ. Les 34 appels de hooks et tous les
          gestionnaires restent en tête de ce composant, inchangés : aucune
          requête Supabase n'est ajoutée, retirée ni déplacée. */}
      <StudentProfileTabs selected={ongletActif} onSelect={setOngletActif} />

      <div>
        <StudentProfilePanel categorie="profil" selected={ongletActif}>
          <div className="mb-6">
          <AdminSection title="Informations personnelles">
            <InfoRow label="Téléphone" value={formatTextOrEmpty(student.phone)} />
            <InfoRow label="Âge" value={formatNumberOrEmpty(student.age, " ans")} />
            <InfoRow label="Taille" value={formatNumberOrEmpty(student.heightCm, " cm")} />
            <InfoRow label="Poids actuel" value={formatNumberOrEmpty(student.currentWeightKg, " kg")} />
            <InfoRow label="Poids de départ" value={formatNumberOrEmpty(student.startWeightKg, " kg")} />
            <InfoRow label="Objectif de poids" value={formatNumberOrEmpty(student.targetWeightKg, " kg")} />
            <InfoRow label="Objectif principal" value={formatTextOrEmpty(student.goal)} />
            <InfoRow label="Niveau sportif" value={formatTextOrEmpty(student.level)} />
            <InfoRow
              label="Fréquence d'entraînement"
              value={formatNumberOrEmpty(student.trainingFrequencyPerWeek, "x / semaine")}
            />
            <InfoRow label="Lieu" value={formatTextOrEmpty(student.trainingLocation)} />
            <InfoRow label="Dernière connexion" value={student.lastLoginAt ? formatDateTime(student.lastLoginAt) : "Jamais"} />
          </AdminSection>
          </div>

          {onboardingProfile ? (
            <>
              <div className="mb-6 grid grid-cols-1 gap-6 lg:grid-cols-2">
                <AdminSection title="Préférences alimentaires">
                  <div className="flex flex-col gap-4">
                    <InfoRow label="Régime particulier" value={formatTextOrEmpty(onboardingProfile.dietType)} />
                    <InfoRow
                      label="Repas par jour"
                      value={formatNumberOrEmpty(onboardingProfile.preferredMealCount ?? 0, "")}
                    />
                    <div>
                      <span className="mb-2 block text-xs uppercase tracking-wide text-muted-foreground">Aliments aimés</span>
                      <TagList items={onboardingProfile.foodPreferences.liked} />
                    </div>
                    <div>
                      <span className="mb-2 block text-xs uppercase tracking-wide text-muted-foreground">Aliments à éviter</span>
                      <TagList items={onboardingProfile.dislikedFoods} />
                    </div>
                    <div>
                      <span className="mb-2 block text-xs uppercase tracking-wide text-muted-foreground">Allergies</span>
                      <TagList items={onboardingProfile.allergies} />
                    </div>
                    <div>
                      <span className="mb-2 block text-xs uppercase tracking-wide text-muted-foreground">Intolérances</span>
                      <TagList items={onboardingProfile.intolerances} />
                    </div>
                    <InfoRow label="Horaires de repas" value={formatTextOrEmpty(onboardingProfile.mealTimingNotes)} />
                    <InfoRow label="Contraintes travail / sociales" value={formatTextOrEmpty(onboardingProfile.workScheduleNotes)} />
                    <InfoRow label="Notes nutrition" value={formatTextOrEmpty(onboardingProfile.nutritionNotes)} />
                  </div>
                </AdminSection>

                <AdminSection title="Préférences sportives">
                  <div className="flex flex-col gap-4">
                    <InfoRow label="Objectif principal" value={formatTextOrEmpty(onboardingProfile.mainGoal)} />
                    <InfoRow label="Niveau sportif" value={formatTextOrEmpty(student.level)} />
                    <InfoRow
                      label="Fréquence d'entraînement"
                      value={formatNumberOrEmpty(student.trainingFrequencyPerWeek, "x / semaine")}
                    />
                    <InfoRow label="Lieu" value={formatTextOrEmpty(student.trainingLocation)} />
                    <InfoRow label="Niveau d'activité / NEAT" value={formatTextOrEmpty(onboardingProfile.neatLevel)} />
                    <div>
                      <span className="mb-2 block text-xs uppercase tracking-wide text-muted-foreground">Sports pratiqués</span>
                      <TagList items={onboardingProfile.sportsPracticed} />
                    </div>
                    <div>
                      <span className="mb-2 block text-xs uppercase tracking-wide text-muted-foreground">Autres activités</span>
                      <TagList items={onboardingProfile.otherActivities} />
                    </div>
                    <div>
                      <span className="mb-2 block text-xs uppercase tracking-wide text-muted-foreground">Matériel disponible</span>
                      <TagList items={onboardingProfile.availableEquipment} />
                    </div>
                    <div>
                      <span className="mb-2 block text-xs uppercase tracking-wide text-muted-foreground">Exercices préférés</span>
                      <TagList items={onboardingProfile.favoriteExercises} />
                    </div>
                    <div>
                      <span className="mb-2 block text-xs uppercase tracking-wide text-muted-foreground">Exercices préférés à la salle</span>
                      <TagList items={onboardingProfile.favoriteGymExercises} />
                    </div>
                    <div>
                      <span className="mb-2 block text-xs uppercase tracking-wide text-muted-foreground">Exercices à éviter</span>
                      <TagList items={onboardingProfile.avoidedExercises} />
                    </div>
                  </div>
                </AdminSection>
              </div>

              <div className="mb-6">
                <AdminSection title="Objectifs">
                  <div className="flex flex-col gap-4">
                    <InfoRow label="Objectif principal" value={formatTextOrEmpty(onboardingProfile.mainGoal)} />
                    <div>
                      <span className="mb-2 block text-xs uppercase tracking-wide text-muted-foreground">Objectifs secondaires</span>
                      <TagList items={onboardingProfile.secondaryGoals} />
                    </div>
                    <InfoRow label="Date cible" value={formatTextOrEmpty(onboardingProfile.targetDate ?? "")} />
                    <InfoRow label="Délai souhaité" value={formatTextOrEmpty(onboardingProfile.targetTimeframe)} />
                    <div>
                      <span className="mb-2 block text-xs uppercase tracking-wide text-muted-foreground">Indicateurs suivis</span>
                      <TagList items={onboardingProfile.trackedIndicators} />
                    </div>
                  </div>
                </AdminSection>
              </div>

              <div className="mb-6 rounded-card border border-warning/40 bg-warning/10 p-6">
                <div className="flex items-start gap-3">
                  <AlertTriangle size={18} className="mt-0.5 flex-shrink-0 text-warning" />
                  <div className="flex-1">
                    <h2 className="mb-3 font-heading text-sm font-bold uppercase text-warning">
                      Blessures et contraintes
                    </h2>
                    <div className="flex flex-col gap-3 text-sm text-foreground/90">
                      <p>
                        <span className="mr-2 text-xs uppercase tracking-wide text-warning/80">Blessures :</span>
                        {formatTextOrEmpty(onboardingProfile.onboardingInjuries)}
                      </p>
                      <div>
                        <span className="mb-2 block text-xs uppercase tracking-wide text-warning/80">Exercices à éviter</span>
                        <TagList items={onboardingProfile.avoidedExercises} />
                      </div>
                      <p>
                        <span className="mr-2 text-xs uppercase tracking-wide text-warning/80">Notes santé :</span>
                        {formatTextOrEmpty(onboardingProfile.healthNotes)}
                      </p>
                      <p>
                        <span className="mr-2 text-xs uppercase tracking-wide text-warning/80">Traitements :</span>
                        {formatTextOrEmpty(onboardingProfile.medicalTreatments)}
                      </p>
                      <p>
                        <span className="mr-2 text-xs uppercase tracking-wide text-warning/80">Médicaments :</span>
                        {formatTextOrEmpty(onboardingProfile.medications)}
                      </p>
                      <p>
                        <span className="mr-2 text-xs uppercase tracking-wide text-warning/80">Notes coach :</span>
                        {formatTextOrEmpty(onboardingProfile.trainingNotes)}
                      </p>
                    </div>
                  </div>
                </div>
              </div>
            </>
          ) : (
            <>
              <div className="mb-6 grid grid-cols-1 gap-6 lg:grid-cols-2">
                <AdminSection title="Préférences alimentaires">
                  <div className="flex flex-col gap-4">
                    <InfoRow label="Régime" value={formatTextOrEmpty(student.foodPreferences.diet)} />
                    <div>
                      <span className="mb-2 block text-xs uppercase tracking-wide text-muted-foreground">Aimés</span>
                      <TagList items={student.foodPreferences.liked} />
                    </div>
                    <div>
                      <span className="mb-2 block text-xs uppercase tracking-wide text-muted-foreground">Non aimés</span>
                      <TagList items={student.foodPreferences.disliked} />
                    </div>
                    <div>
                      <span className="mb-2 block text-xs uppercase tracking-wide text-muted-foreground">Intolérances</span>
                      <TagList items={student.foodPreferences.intolerances} />
                    </div>
                  </div>
                </AdminSection>

                <AdminSection title="Préférences sportives">
                  <div className="flex flex-col gap-4">
                    <div>
                      <span className="mb-2 block text-xs uppercase tracking-wide text-muted-foreground">Sports</span>
                      <TagList items={student.sportPreferences.sports} />
                    </div>
                    <div>
                      <span className="mb-2 block text-xs uppercase tracking-wide text-muted-foreground">Matériel</span>
                      <TagList items={student.sportPreferences.equipment} />
                    </div>
                    <div>
                      <span className="mb-2 block text-xs uppercase tracking-wide text-muted-foreground">Exercices préférés</span>
                      <TagList items={student.sportPreferences.preferredExercises} />
                    </div>
                    <div>
                      <span className="mb-2 block text-xs uppercase tracking-wide text-muted-foreground">Exercices à éviter</span>
                      <TagList items={student.sportPreferences.exercisesToAvoid} />
                    </div>
                  </div>
                </AdminSection>
              </div>

              <div className="mb-6 rounded-card border border-warning/40 bg-warning/10 p-6">
                <div className="flex items-start gap-3">
                  <AlertTriangle size={18} className="mt-0.5 flex-shrink-0 text-warning" />
                  <div>
                    <h2 className="mb-1 font-heading text-sm font-bold uppercase text-warning">
                      Blessures et contraintes
                    </h2>
                    <p className="text-sm text-foreground/90">
                      {student.injuries.trim() ? student.injuries : "Aucune information renseignée."}
                    </p>
                  </div>
                </div>
              </div>
            </>
          )}
        </StudentProfilePanel>

        <StudentProfilePanel categorie="corps" selected={ongletActif}>
          <div className="mb-6">
            <WeightEvolutionCard
              profile={weightProfile}
              history={weightHistory}
              onUpdateWeight={handleUpdateWeight}
              onUpdateTarget={handleUpdateTarget}
            />
          </div>

          <div className="mb-6">
            {/* P3A — `onUpload` n'est fourni que pour un élève Supabase réel :
                c'est lui qui fait basculer le formulaire en mode Storage. Les
                parcours de démonstration (mock, élève lié) gardent leur
                dataUrl locale, seule forme persistable en localStorage. */}
            <ProgressPhotoGallerySection
              studentId={student.id}
              photos={photos}
              defaultWeightKg={student.currentWeightKg}
              onAdd={handleAddPhoto}
              onUpload={isSupabaseStudent ? supabaseDetail.uploadPhoto : undefined}
              onDelete={handleDeletePhoto}
            />
          </div>

          <div className="mb-6">
          <MeasurementsSection
            measurements={measurements}
            customMeasurements={customMeasurements}
            measurementHistory={measurementHistory}
            onSave={handleUpdateMeasurements}
          />
          </div>

          {/*
            ⚠️ RÉSERVÉ À UN ÉLÈVE RÉEL, comme les rappels. La fiche physiologique lit
            et écrit `student_profiles` par `student_id` : sur une fiche de
            démonstration il n'y a aucune ligne à lire, et une modale qui échouerait
            à chaque enregistrement ferait croire à une panne.
          */}
          {isSupabaseStudent && (
            <div className="mb-6">
              <ProfilPhysiologiqueSection studentId={student.id} />
            </div>
          )}
        </StudentProfilePanel>

        <StudentProfilePanel categorie="entrainement" selected={ongletActif}>
          <div className="mb-6">
          <AdminSection title="Programme actif">
            {assignedProgram ? (
              <div>
                <Link href={`/admin/programmes/${assignedProgram.id}`} className="text-sm text-primary hover:underline">
                  {assignedProgram.name}
                </Link>
                <p className="mt-1 text-xs text-muted-foreground">{assignedProgram.goal}</p>
                <button
                  type="button"
                  onClick={() => handleSetAssignment(student.id, "programme", assignedProgram.id, false)}
                  className="mt-2 text-[11px] uppercase tracking-widest text-muted-foreground transition-colors hover:text-primary"
                >
                  Retirer
                </button>
                <ProgramStartDateField
                  studentId={student.id}
                  programId={assignedProgram.id}
                  actif={isSupabaseStudent}
                  onChargee={setDebutProgrammeActif}
                />
                {/*
                  MODE LIVE — L'ENTRÉE N'EST PLUS ICI, ET C'EST VOULU.

                  Elle vivait sur cette fiche, sous la forme d'une liste de
                  toutes les séances du programme. Le geste réel en salle n'est
                  pas celui-là : on part de la PROGRAMMATION qu'on fait
                  aujourd'hui, on choisit l'élève s'il y en a plusieurs, et on
                  navigue dans son planning comme il le fait lui-même. Une liste
                  de séances à plat ne disait ni la semaine, ni ce qui était
                  déjà réalisé.

                  L'entrée est donc l'étiquette « Mode Live » sous chaque
                  programmation de /admin/programmes, qui mène à
                  /admin/programmes/[programId]/live/[studentId]. La route de
                  saisie, elle, n'a pas changé d'un caractère.
                */}
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">Aucun programme attribué.</p>
            )}
          </AdminSection>
          </div>

          <div className="mb-6 rounded-card border border-border bg-card p-6 shadow-soft">
            <h2 className="mb-4 font-heading text-lg font-bold uppercase text-foreground">
              Retours récents
            </h2>
            {studentFeedback.length === 0 ? (
              <p className="text-sm text-muted-foreground">Aucun retour pour le moment.</p>
            ) : (
              <div className="flex flex-col gap-3">
                {studentFeedback.slice(0, 5).map((f) => (
                  <div key={f.id} className="rounded-panel border border-border p-4">
                    <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                      <span className="text-sm font-bold text-foreground">
                        {feedbackTypeLabels[f.type]} · {f.refLabel}
                      </span>
                      <StatusBadge label={feedbackStatusLabels[f.status]} tone={feedbackStatusTone(f.status)} />
                    </div>
                    <p className="text-xs text-muted-foreground">{formatDate(f.date)}</p>
                    {f.comment && <p className="mt-2 text-sm text-foreground">{f.comment}</p>}
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="mb-6 rounded-card border border-border bg-card p-6 shadow-soft">
            <h2 className="mb-4 flex items-center gap-2 font-heading text-lg font-bold uppercase text-foreground">
              <Activity size={18} className="text-primary" />
              Charge d&apos;entraînement de l&apos;élève
            </h2>
            {!assignedProgram || !currentWeekMetrics ? (
              <p className="text-sm text-muted-foreground">Aucun programme attribué — pas de données de charge à afficher.</p>
            ) : (
              <div className="flex flex-col gap-6">
                <MuscleGroupFilterSelect value={selectedMuscleGroup} onChange={setSelectedMuscleGroup} />
                <UntaggedExercisesAlert show={currentWeekMetrics.hasUntaggedExercises} />
                <AnalysisFilterLabel selected={selectedMuscleGroup} />

                <div>
                  <h3 className="mb-3 text-xs font-bold uppercase tracking-widest text-muted-foreground">
                    Semaine {currentWeekNumber} (actuelle)
                  </h3>
                  <TrainingStatCards
                    totalSets={currentWeekMetrics.totalSets}
                    totalVolume={currentWeekMetrics.totalVolume}
                    totalTonnageKg={currentWeekMetrics.totalTonnageKg}
                  />
                </div>

                {selectedMuscleGroup === "tous" ? (
                  <div>
                    <h3 className="mb-3 text-xs font-bold uppercase tracking-widest text-muted-foreground">
                      Séries par groupe musculaire (semaine actuelle)
                    </h3>
                    <MuscleGroupBars breakdown={currentWeekMetrics.muscleGroupBreakdown} />
                  </div>
                ) : (
                  <FilteredExerciseList exercises={currentWeekMetrics.exercises} />
                )}

                <div>
                  <h3 className="mb-3 text-xs font-bold uppercase tracking-widest text-muted-foreground">
                    Dernière séance réalisée
                  </h3>
                  {lastCompletedSession ? (
                    <p className="text-sm text-foreground">
                      {lastCompletedSession.refLabel} · {formatDate(lastCompletedSession.date)}
                    </p>
                  ) : (
                    <p className="text-sm text-muted-foreground">Aucun retour d&apos;entraînement enregistré pour le moment.</p>
                  )}
                </div>

                {plannedVsActual?.actual && (
                  <div>
                    <h3 className="mb-3 text-xs font-bold uppercase tracking-widest text-muted-foreground">
                      Prévu vs réalisé — {lastCompletedSession?.refLabel}
                    </h3>
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div className="rounded-panel border border-border p-4">
                        <span className="mb-2 block text-[11px] uppercase tracking-widest text-muted-foreground">Prévu</span>
                        <TrainingStatCards
                          totalSets={plannedVsActual.planned.totalSets}
                          totalVolume={plannedVsActual.planned.totalVolume}
                          totalTonnageKg={plannedVsActual.planned.totalTonnageKg}
                        />
                      </div>
                      <div className="rounded-panel border border-primary/40 p-4">
                        <span className="mb-2 block text-[11px] uppercase tracking-widest text-primary">Réalisé</span>
                        <TrainingStatCards
                          totalSets={plannedVsActual.actual.totalSets}
                          totalVolume={plannedVsActual.actual.totalVolume}
                          totalTonnageKg={plannedVsActual.actual.totalTonnageKg}
                        />
                      </div>
                    </div>
                    {plannedVsActual.tonnageDeltaKg !== null && (
                      <p className="mt-3 text-sm text-foreground">
                        Tonnage réalisé : {formatTonnage(plannedVsActual.actual.totalTonnageKg)} / prévu :{" "}
                        {formatTonnage(plannedVsActual.planned.totalTonnageKg)}{" "}
                        <span className={plannedVsActual.tonnageDeltaKg >= 0 ? "text-success" : "text-destructive"}>
                          ({plannedVsActual.tonnageDeltaKg >= 0 ? "+" : ""}
                          {Math.round(plannedVsActual.tonnageDeltaKg).toLocaleString("fr-FR")} kg)
                        </span>
                      </p>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="mb-6 rounded-card border border-border bg-card p-6 shadow-soft">
            <h2 className="mb-4 font-heading text-lg font-bold uppercase text-foreground">Performances</h2>
            <StudentPerformanceSection feedback={studentFeedback} studentId={student.id} />
          </div>

          {/* RECORDS DE FORCE (lot R3) — distincts de « Performances » ci-dessus :
              records SAISIS (1RM, 5RM) et total SBD. Fiche Supabase seulement :
              une fiche de démonstration n'a pas de records en base. Actions
              masquées en lecture seule (la RLS reste l'autorité). */}
          {isSupabaseStudent && (
            <div className="mb-6">
              <RecordsForceSectionCoach studentId={student.id} />
            </div>
          )}
        </StudentProfilePanel>

        <StudentProfilePanel categorie="nutrition" selected={ongletActif}>
          <div className="mb-6">
          <AdminSection title="Plan nutrition actif">
            {assignedPlan ? (
              <div>
                <Link href={`/admin/nutrition/${assignedPlan.id}`} className="text-sm text-primary hover:underline">
                  {assignedPlan.name}
                </Link>
                <p className="mt-1 text-xs text-muted-foreground">{assignedPlan.caloriesPerDay} kcal/jour</p>
                <button
                  type="button"
                  onClick={() => handleSetAssignment(student.id, "nutrition", assignedPlan.id, false)}
                  className="mt-2 text-[11px] uppercase tracking-widest text-muted-foreground transition-colors hover:text-primary"
                >
                  Retirer
                </button>
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">Aucun plan attribué.</p>
            )}
          </AdminSection>
          </div>

          {isSupabaseStudent && assignedPlan && (
            <div className="mb-6 rounded-card border border-border bg-card p-6 shadow-soft">
              <h2 className="mb-4 font-heading text-lg font-bold uppercase text-foreground">
                Suivi nutrition
              </h2>
              <NutritionWeekSummaryCard
                studentId={student.id}
                planId={assignedPlan.id}
                target={{
                  calories: assignedPlan.caloriesPerDay,
                  protein: assignedPlan.protein,
                  carbs: assignedPlan.carbs,
                  fat: assignedPlan.fat,
                  weeklyTargetCalories: assignedPlan.weeklyTargetCalories,
                }}
              />
            </div>
          )}

          {/* NUTRITION → HISTORIQUE (A5.8).
              ⚠️ CE BLOC N'EST PAS CONDITIONNÉ AU PLAN ASSIGNÉ, contrairement au
              « Suivi nutrition » ci-dessus. Un élève peut avoir mangé — et noté ce
              qu'il a mangé — sans qu'aucun plan ne lui soit assigné, ou après qu'un
              plan lui a été retiré. Exiger `assignedPlan` ferait disparaître un
              historique qui existe bel et bien. */}
          {isSupabaseStudent && (
            <div className="mb-6 rounded-card border border-border bg-card p-6 shadow-soft">
              <h2 className="mb-1 font-heading text-lg font-bold uppercase text-foreground">
                Historique alimentaire
              </h2>
              <p className="mb-4 text-xs text-muted-foreground">
                Ce que l&apos;élève a réellement consommé, semaine par semaine. Lecture seule.
              </p>
              <CoachNutritionHistory
                studentId={student.id}
                nomEleve={fullName(student)}
                aujourdHui={aujourdHui}
              />
            </div>
          )}
        </StudentProfilePanel>

        <StudentProfilePanel categorie="administration" selected={ongletActif}>
          <div className="mb-6">
            {isSupabaseStudent ? (
              <StudentSubscriptionSection studentId={student.id} profile={student.paymentProfile} onUpdatePayment={handleUpdatePayment} />
            ) : (
              <PaymentSection studentId={student.id} profile={student.paymentProfile} onUpdate={handleUpdatePayment} />
            )}
          </div>

          {/*
            ⚠️ RÉSERVÉ À UN ÉLÈVE RÉEL. Les rappels ciblent un `student_id` en
            base ; sur une fiche de démonstration il n'y a rien à cibler, et
            afficher deux interrupteurs inopérants inviterait à cliquer dans le
            vide.
          */}
          {isSupabaseStudent && (
            <AdminSection title="Notifications">
              <RappelsEleveSection studentId={student.id} />
            </AdminSection>
          )}

          <div className="mb-6">
          <AdminSection
            title="Documents"
            action={
              lockedDocuments.length > 0 ? (
                <button
                  type="button"
                  onClick={() => void handleUnlockAllDocuments()}
                  className="pressable flex min-h-[44px] items-center gap-1.5 rounded-control border border-primary px-3 py-1.5 text-[11px] uppercase tracking-widest text-primary hover:bg-primary hover:text-primary-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
                >
                  <Unlock size={12} />
                  Tout débloquer
                </button>
              ) : undefined
            }
          >
            <div className="flex flex-col gap-3">
              <div>
                <span className="mb-2 block text-xs uppercase tracking-wide text-muted-foreground">
                  Disponibles ({availableDocuments.length})
                </span>
                {availableDocuments.length === 0 ? (
                  <p className="text-sm text-muted-foreground">Aucun document disponible.</p>
                ) : (
                  <ul className="flex flex-col gap-1.5">
                    {availableDocuments.map(({ document, viewedAt }) => (
                      <li key={document.id} className="flex items-center justify-between gap-2 text-sm text-foreground">
                        <span className="flex min-w-0 items-center gap-2">
                          <span className="truncate">{document.title}</span>
                          {/* ⚠️ LE VRAI STATUT, LU EN BASE (A). `viewedAt` vient de
                              `document_assignments.viewed_at` via
                              `getStudentDocumentsWithAvailability` ; le coach n'a
                              aucun accès au `localStorage` de l'élève, et c'est
                              exactement pourquoi il ne voyait rien avant ce lot.
                              Le mécanisme de disponibilité/déblocage n'est pas
                              touché : on n'ajoute qu'un affichage. */}
                          {isSupabaseStudent && (
                            <DocumentStatusBadge status={viewedAt ? "consulté" : "nouveau"} />
                          )}
                        </span>
                        {isSupabaseStudent && (
                          <button
                            type="button"
                            onClick={() => handleSetAssignment(student.id, "document", document.id, false)}
                            className="flex-shrink-0 rounded-control px-1 py-0.5 text-[11px] uppercase tracking-widest text-muted-foreground transition-colors hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
                          >
                            Retirer
                          </button>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
              {lockedDocuments.length > 0 && (
                <div>
                  <span className="mb-2 block text-xs uppercase tracking-wide text-muted-foreground">
                    Verrouillés ({lockedDocuments.length})
                  </span>
                  <ul className="flex flex-col gap-2">
                    {lockedDocuments.map(({ document, availability }) => (
                      <li key={document.id} className="flex items-center justify-between gap-2 text-sm text-muted-foreground">
                        <span className="flex items-center gap-1.5">
                          <Lock size={12} />
                          {document.title}
                          {availability.unlockDate && ` · dès le ${formatDate(availability.unlockDate)}`}
                        </span>
                        <button
                          type="button"
                          onClick={() => void handleUnlockDocument(document.id)}
                          className="flex-shrink-0 rounded-control px-1 py-0.5 text-[11px] uppercase tracking-widest text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
                        >
                          Débloquer
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          </AdminSection>
          </div>
        </StudentProfilePanel>

        <StudentProfilePanel categorie="notes" selected={ongletActif}>
          {isSupabaseStudent && (
            <div className="mb-6 rounded-card border border-border bg-card p-6 shadow-soft">
              <h2 className="mb-4 flex items-center gap-2 font-heading text-lg font-bold uppercase text-foreground">
                <History size={18} className="text-primary" />
                Historique récent
              </h2>
              <ActivityFeed events={supabaseDetail.activityEvents} emptyLabel="Aucune activité récente pour cet élève." />
            </div>
          )}

          <div className="rounded-card border border-border bg-card p-6 shadow-soft">
            <h2 className="mb-4 font-heading text-lg font-bold uppercase text-foreground">
              Notes privées du coach
            </h2>
            {student.coachNotes.length === 0 ? (
              <p className="text-sm text-muted-foreground">Aucune note pour le moment.</p>
            ) : (
              <div className="flex flex-col gap-3">
                {student.coachNotes
                  .slice()
                  .reverse()
                  .map((note) => (
                    <div key={note.id} className="border-l-2 border-primary bg-background/40 p-4">
                      <p className="text-sm text-foreground">{note.text}</p>
                      <p className="mt-1 text-xs text-muted-foreground">{formatDateTime(note.createdAt)}</p>
                    </div>
                  ))}
              </div>
            )}
          </div>
        </StudentProfilePanel>
      </div>
    </div>
  );
}
