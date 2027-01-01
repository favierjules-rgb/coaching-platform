"use client";

import { RecordsForceVue } from "@/components/force/RecordsForceVue";
import { Loader } from "@/components/ui/Loader";
import { useRecordsForce } from "@/hooks/useRecordsForce";
import { useStaffContext } from "@/hooks/useStaffContext";
import { droitEcritureProgrammes } from "@/lib/droit-affectation";
import type { SourceSaisissable } from "@/lib/force/stockage";

/**
 * SECTION « RECORDS DE FORCE » DU PROFIL (lot R3) — fiche coach et profil élève.
 *
 * Distincte de la section « Performances » existante (courbes de charge et
 * stagnation, calculées depuis les retours de séance) : celle-ci affiche les
 * records SAISIS (1RM, 5RM) et le total SBD. Aucune donnée n'est dupliquée.
 */
export function RecordsForceSection({
  studentId,
  source,
  peutEcrire,
}: {
  /** Fiche coach : l'élève de la fiche. Profil élève : `null` (compte connecté). */
  readonly studentId: string | null;
  readonly source: SourceSaisissable;
  /** Faux : lecture seule, actions masquées (la RLS reste l'autorité). */
  readonly peutEcrire: boolean;
}) {
  const { etat, ecritureEnCours, enregistrer, annuler } = useRecordsForce({ studentId, source });
  return (
    <div className="rounded-card border border-border bg-card p-6 shadow-soft" data-section="records-force">
      <h2 className="mb-4 font-heading text-lg font-bold uppercase text-foreground">Records de force</h2>
      {etat.phase === "chargement" && <Loader libelle="Chargement des records…" variante="ligne" />}
      {etat.phase === "indisponible" && <p className="text-sm text-muted-foreground">{etat.message}</p>}
      {etat.phase === "pret" && (
        <RecordsForceVue
          vue={etat.vue}
          totaux={etat.totaux}
          designations={etat.designations}
          exercices={etat.exercices}
          source={source}
          peutEcrire={peutEcrire}
          nombreIllisibles={etat.nombreIllisibles}
          ecritureEnCours={ecritureEnCours}
          onEnregistrer={enregistrer}
          onAnnuler={annuler}
        />
      )}
    </div>
  );
}

/**
 * Variante FICHE COACH : le droit d'écriture vient du contexte staff existant
 * (`useStaffContext` → `droitEcritureProgrammes`, la règle « entraînement en
 * écriture » déjà utilisée pour l'assignation des programmes).
 *
 * ⚠️ PLUS STRICT QUE LA CONVENTION DE `droitEcritureProgrammes` : seul
 * `autorisee` affiche les actions. Pendant la lecture des droits (`inconnue`),
 * elles restent masquées — un collaborateur en lecture seule ne les voit
 * jamais apparaître, même un instant.
 */
export function RecordsForceSectionCoach({ studentId }: { readonly studentId: string }) {
  const staff = useStaffContext();
  return <RecordsForceSection studentId={studentId} source="coach" peutEcrire={droitEcritureProgrammes(staff) === "autorisee"} />;
}
