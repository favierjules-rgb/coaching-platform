"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { Eye, Users } from "lucide-react";

import { AssignContentToStudentModal } from "@/components/admin/AssignContentToStudentModal";
import { CaseAccesPhotoIa } from "@/components/admin/CaseAccesPhotoIa";
import { CreateStudentModal } from "@/components/admin/CreateStudentModal";
import { FilterButtons, SearchInput } from "@/components/admin/SearchAndFilters";
import { StatusBadge, studentStatusTone } from "@/components/admin/StatusBadge";
import { useAdminData } from "@/hooks/useAdminData";
import { useContentAssignment } from "@/hooks/useContentAssignment";
import { useAccesPhotoIa } from "@/hooks/useAccesPhotoIa";
import { useGuardedNutritionAssignment } from "@/hooks/useGuardedNutritionAssignment";
import { useSupabaseNutritionPlans } from "@/hooks/useSupabaseNutritionPlans";
import { useSupabaseProgramsSummary } from "@/hooks/useSupabaseProgramsSummary";
import { useStaffContext } from "@/hooks/useStaffContext";
import { useSupabaseStudents } from "@/hooks/useSupabaseStudents";
import { formatDate, fullName, matchesStudentSearch, studentStatusLabels, weightProgressLabel } from "@/lib/admin";
import { paymentSummaryLabel } from "@/lib/payments";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import { Loader } from "@/components/ui/Loader";
import type { StudentAccountStatus } from "@/types";

type StatusFilter = "tous" | StudentAccountStatus;

const statusFilters: { value: StatusFilter; label: string }[] = [
  { value: "tous", label: "Tous" },
  { value: "actif", label: "Actif" },
  { value: "pause", label: "En pause" },
  { value: "terminé", label: "Terminé" },
];

export default function AdminStudentsPage() {
  const { state, setAssignment } = useAdminData();
  const { documents } = state;

  /*
   * ════════════════════════════════════════════════════════════════════
   * LA SOURCE DÉPEND DE LA CONFIGURATION, PLUS DU NOMBRE DE LIGNES
   * ════════════════════════════════════════════════════════════════════
   * `students.length > 0 ? supabase : mock` affichait les 7 fixtures
   * `@mail.mock` de `data/admin.ts` — Camille Dubois, Thomas Nguyen, Léa
   * Martin… — pendant toute la requête initiale, à chaque ouverture de la
   * page. L'audit du 08/09/2026 a compté 26 élèves réels en base et ZÉRO
   * mock : ces noms ne venaient donc pas de la base, mais du dépôt.
   *
   * ⚠️ APRÈS CHARGEMENT, UNE LISTE VIDE VEUT DIRE « AUCUN ÉLÈVE ». Le repli
   * mock ne subsiste que pour le seul cas où il a un sens : Supabase non
   * configuré. `supabaseNutritionActive` posait déjà exactement cette
   * question pour la nutrition — les élèves et les programmes s'y alignent.
   */
  const supabaseActive = isSupabaseConfigured();
  const supabaseStudents = useSupabaseStudents();
  const students = supabaseActive ? supabaseStudents.students : state.students;
  const supabasePrograms = useSupabaseProgramsSummary();
  const programs = supabaseActive ? supabasePrograms.programs : state.programs;
  const supabaseNutritionPlans = useSupabaseNutritionPlans();
  const nutritionPlans = supabaseActive ? supabaseNutritionPlans.plans : state.nutritionPlans;
  /*
   * ⚠️ CES DEUX DRAPEAUX DÉCIDENT « VRAIE ÉCRITURE OU localStorage », et
   * c'est le défaut le plus grave que ce lot ferme. Quand ils sont faux,
   * `useContentAssignment` retombe sur `setAssignment` (localStorage) ET
   * REND `true` : la modale affiche « Contenus attribués mis à jour » alors
   * que rien n'a atteint Supabase. Les asseoir sur le nombre de lignes
   * CHARGÉES rendait ce faux succès accessible à un simple clic rapide.
   */
  const canAssignRealPrograms = supabaseActive;
  const canAssignRealNutrition = supabaseActive;
  const baseSetAssignment = useContentAssignment(
    { programme: canAssignRealPrograms, nutrition: canAssignRealNutrition },
    setAssignment,
    () => {
      void supabasePrograms.refetch();
      void supabaseNutritionPlans.refetch();
    },
  );
  // MÊME garde d'assignation que partout ailleurs : un plan v2 incomplet est
  // refusé avant toute écriture ; les programmes passent inchangés.
  const nutritionVersionsById = useMemo(
    () => Object.fromEntries(nutritionPlans.map((p) => [p.id, p.nutritionModelVersion])),
    [nutritionPlans],
  );
  const guardedNutrition = useGuardedNutritionAssignment(baseSetAssignment, nutritionVersionsById);
  const handleSetAssignment = guardedNutrition.setAssignment;

  /*
   * PHOTO IA — LOT 2 (13/12/2026) : la case « Accès Photo IA ».
   *
   * ⚠️ QUI VOIT UNE CASE MODIFIABLE (D-1). L'administrateur, et le coach dont
   * la fiche est `admin` ou `assistant` : la RLS de `students` ne lui montre
   * que SES élèves (`coach_id = current_staff_id()`), donc chaque ligne de sa
   * liste est un élève dont il est le coach principal. Un collaborateur ne voit
   * aucune case. Ce n'est qu'un affichage : `definir_acces_photo_ia` refuse en
   * base tout appelant hors périmètre, quoi que montre l'écran.
   *
   * ⚠️ HORS SUPABASE (données de démonstration), AUCUNE CASE : il n'y aurait
   * rien à écrire, et une case qui ne persiste pas mentirait.
   */
  const staff = useStaffContext();
  const peutGererPhotoIa =
    supabaseActive &&
    !staff.chargement &&
    !staff.mecanismeIndisponible &&
    (staff.estAdmin || staff.role === "admin" || staff.role === "assistant");
  const accesPhotoIa = useAccesPhotoIa(
    students.map((s) => s.id),
    peutGererPhotoIa,
  );

  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("tous");
  const [goalFilter, setGoalFilter] = useState("tous");

  const goals = useMemo(() => {
    const unique = new Set(students.map((s) => s.goal).filter((g) => g.trim().length > 0));
    return ["tous", ...Array.from(unique)];
  }, [students]);

  /*
   * ⚠️ LES TROIS LISTES, PAS SEULEMENT LES ÉLÈVES. La modale « Attribuer
   * contenu » propose programmes et plans alimentaires : rendre la page
   * avant qu'ils soient là ferait apparaître les fixtures dans la modale,
   * là même où un clic écrit.
   *
   * ⚠️ APRÈS TOUS LES HOOKS — voir la même garde dans /admin/programmes.
   */
  if (
    supabaseActive &&
    (supabaseStudents.loading || supabasePrograms.loading || supabaseNutritionPlans.loading)
  ) {
    return <Loader libelle="Chargement…" variante="ligne" />;
  }

  const filtered = students.filter(
    (s) =>
      matchesStudentSearch(s, query) &&
      (statusFilter === "tous" || s.status === statusFilter) &&
      (goalFilter === "tous" || s.goal === goalFilter),
  );

  return (
    <div>
      <div className="mb-8 flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="font-heading text-3xl font-extrabold uppercase text-foreground md:text-4xl">
            Élèves
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">{students.length} élèves au total.</p>
        </div>
        <CreateStudentModal onCreated={() => void supabaseStudents.refetch()} />
      </div>

      <div className="mb-6 flex flex-col gap-4">
        <SearchInput value={query} onChange={setQuery} placeholder="Rechercher par nom ou email..." />
        <div className="flex flex-wrap items-center gap-4">
          <FilterButtons options={statusFilters} active={statusFilter} onChange={setStatusFilter} />
          <select
            value={goalFilter}
            onChange={(e) => setGoalFilter(e.target.value)}
            className="min-h-[44px] appearance-none rounded-control border border-border bg-surface-soft px-4 py-2 text-xs uppercase tracking-widest text-muted-foreground transition-colors focus:border-primary focus:outline-none focus-visible:ring-1 focus-visible:ring-primary/30"
          >
            {goals.map((g) => (
              <option key={g} value={g}>
                {g === "tous" ? "Tous les objectifs" : g}
              </option>
            ))}
          </select>
        </div>
      </div>

      {filtered.length === 0 ? (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <Users size={16} />
          Aucun élève ne correspond à ta recherche.
        </p>
      ) : (
        <div className="flex flex-col gap-4">
          {filtered.map((student) => {
            const program = programs.find((p) => student.assignedProgramIds.includes(p.id));
            const plan = nutritionPlans.find((p) => student.assignedNutritionPlanIds.includes(p.id));
            return (
              <div
                key={student.id}
                className="flex flex-col gap-4 rounded-card border border-border bg-card p-6 shadow-soft transition-colors hover:border-border-strong xl:flex-row xl:items-center xl:justify-between"
              >
                <div className="grid min-w-0 flex-1 grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-5">
                  <div className="min-w-0">
                    <span className="block text-xs uppercase tracking-wide text-muted-foreground">Élève</span>
                    <span className="break-words font-heading text-lg font-bold text-foreground">{fullName(student)}</span>
                    <span className="block break-words text-xs text-muted-foreground">{student.email}</span>
                  </div>
                  <div className="min-w-0">
                    <span className="block text-xs uppercase tracking-wide text-muted-foreground">Objectif</span>
                    <span className="break-words text-sm text-foreground">{student.goal || "Non renseigné"}</span>
                    <span className="mt-1 block">
                      <StatusBadge label={studentStatusLabels[student.status]} tone={studentStatusTone(student.status)} />
                    </span>
                  </div>
                  <div className="min-w-0">
                    <span className="block text-xs uppercase tracking-wide text-muted-foreground">Programme / plan</span>
                    <span className="block break-words text-sm text-foreground">{program?.name ?? "Aucun programme"}</span>
                    <span className="block break-words text-sm text-muted-foreground">{plan?.name ?? "Aucun plan"}</span>
                  </div>
                  <div className="min-w-0">
                    <span className="block text-xs uppercase tracking-wide text-muted-foreground">Poids · Début</span>
                    <span className="block text-sm text-foreground">{weightProgressLabel(student)}</span>
                    <span className="block text-xs text-muted-foreground">Depuis le {formatDate(student.startDate)}</span>
                  </div>
                  <div className="min-w-0">
                    <span className="block text-xs uppercase tracking-wide text-muted-foreground">Paiement</span>
                    <span className="block break-words text-sm text-foreground">{paymentSummaryLabel(student.paymentProfile)}</span>
                  </div>
                </div>
                {peutGererPhotoIa && (
                  <CaseAccesPhotoIa
                    studentId={student.id}
                    nom={fullName(student)}
                    enCoaching={student.accessType === "coaching"}
                    etat={accesPhotoIa}
                  />
                )}
                <div className="flex flex-none flex-wrap items-center gap-2">
                  <Link
                    href={`/admin/eleves/${student.id}`}
                    className="pressable flex min-h-[44px] items-center gap-1.5 rounded-control border border-primary px-4 py-2 text-xs uppercase tracking-widest text-primary hover:bg-primary hover:text-primary-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
                  >
                    <Eye size={13} />
                    Voir profil
                  </Link>
                  {guardedNutrition.refusal && (
                    <p className="mb-2 w-full rounded-panel border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive" role="alert">
                      {guardedNutrition.refusal}
                    </p>
                  )}
                  {/*
                    ⚠️ `isSupabaseStudent` SE LIT SUR LA CONFIGURATION, PAS SUR
                    LE NOMBRE DE LIGNES. Cette prop commande l'écriture RÉELLE
                    de la modale : la lire sur la liste chargée est la forme
                    exacte du défaut que cette page a corrigé plus haut pour les
                    programmes et les élèves, et elle avait survécu ici. Le
                    comportement est identique — une ligne n'existe que si la
                    liste n'est pas vide — mais la règle est désormais la même
                    partout, et aucune variante du défaut ne subsiste.
                  */}
                  <AssignContentToStudentModal
                    student={student}
                    programs={programs}
                    nutritionPlans={nutritionPlans}
                    documents={documents}
                    onSetAssignment={handleSetAssignment}
                    isSupabaseStudent={supabaseActive}
                    canAssignRealPrograms={canAssignRealPrograms}
                    canAssignRealNutrition={canAssignRealNutrition}
                  />
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
