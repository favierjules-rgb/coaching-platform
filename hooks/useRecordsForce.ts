"use client";

import { useCallback, useEffect, useMemo, useState } from "react";

import type { EntreeRecord } from "@/lib/force/records";
import { lireDesignations, totauxSbd, type DesignationsLues, type NatureTotal, type TotalSbd } from "@/lib/force/sbd";
import type { SaisieRecord, SourceSaisissable } from "@/lib/force/stockage";
import { vueRecordsEleve, type VueRecords } from "@/lib/force/vue-records";
import { createSupabaseBrowserClient } from "@/lib/supabase/browser";
import { getCurrentStudentId } from "@/lib/supabase/current-student";
import {
  annulerRecord,
  enregistrerRecord,
  lireExercicesForce,
  lireRecordsEleve,
  type EcritureRecord,
  type ExerciceForce,
  type LectureRecords,
} from "@/lib/supabase/records-force";

/**
 * LES RECORDS DE FORCE D'UN ÉLÈVE, CÔTÉ ÉCRAN (lot R3).
 *
 * ⚠️ UN SEUL ÉLÈVE, NOMMÉ. Côté coach, `studentId` est celui de la fiche ;
 * côté élève, il est résolu par `getCurrentStudentId` — jamais l'identifiant
 * de démonstration que la page /profil reçoit. Aucun chemin n'atteint un
 * autre élève, et la RLS (lot R2) le garantit de toute façon.
 *
 * ⚠️ APRÈS UNE ÉCRITURE, ON RELIT. L'état affiché vient toujours de la base,
 * jamais de ce qu'on croit avoir envoyé.
 */
export type EtatRecordsForce =
  | { readonly phase: "chargement" }
  | { readonly phase: "indisponible"; readonly message: string }
  | {
      readonly phase: "pret";
      readonly studentId: string;
      readonly entrees: readonly EntreeRecord[];
      /** Lignes de la table illisibles (écartées, signalées, jamais réparées). */
      readonly nombreIllisibles: number;
      readonly vue: VueRecords;
      readonly exercices: readonly ExerciceForce[];
      readonly designations: DesignationsLues | null;
      readonly totaux: Readonly<Record<NatureTotal, TotalSbd>> | null;
    };

export interface OptionsRecordsForce {
  /** Fiche coach : l'élève affiché. Profil élève : `null`, résolu depuis le compte connecté. */
  readonly studentId: string | null;
  readonly source: SourceSaisissable;
}

export function useRecordsForce({ studentId, source }: OptionsRecordsForce) {
  const [etat, setEtat] = useState<EtatRecordsForce>({ phase: "chargement" });
  const [version, setVersion] = useState(0);
  const [ecritureEnCours, setEcritureEnCours] = useState(false);

  useEffect(() => {
    let annule = false;
    async function lire() {
      const supabase = createSupabaseBrowserClient();
      if (!supabase) {
        if (!annule) setEtat({ phase: "indisponible", message: "Connexion au serveur indisponible." });
        return;
      }
      const id = studentId ?? (await getCurrentStudentId(supabase));
      if (!id) {
        if (!annule) setEtat({ phase: "indisponible", message: "Élève non identifié." });
        return;
      }
      const [records, bibliotheque]: [LectureRecords, Awaited<ReturnType<typeof lireExercicesForce>>] = await Promise.all([
        lireRecordsEleve(supabase, id),
        lireExercicesForce(supabase),
      ]);
      if (annule) return;
      if (records.etat === "indisponible") {
        setEtat({ phase: "indisponible", message: records.message });
        return;
      }
      const exercices = bibliotheque.etat === "disponible" ? bibliotheque.exercices : [];
      const noms = new Map(exercices.map((e) => [e.id, e.nom] as const));
      const designations = bibliotheque.etat === "disponible" && bibliotheque.sbdDisponible ? lireDesignations(exercices) : null;
      setEtat({
        phase: "pret",
        studentId: id,
        entrees: records.entrees,
        nombreIllisibles: records.refus.length,
        vue: vueRecordsEleve(records.entrees, noms, new Set(exercices.filter((e) => !e.actif).map((e) => e.id))),
        exercices,
        designations,
        totaux: designations && designations.ok ? totauxSbd(records.entrees, designations.designations) : null,
      });
    }
    void lire();
    return () => {
      annule = true;
    };
  }, [studentId, version]);

  const relire = useCallback(() => setVersion((v) => v + 1), []);

  const ecrire = useCallback(
    async (operation: (id: string) => Promise<EcritureRecord>): Promise<EcritureRecord> => {
      const supabase = createSupabaseBrowserClient();
      if (!supabase || etat.phase !== "pret") return { ok: false, motif: "refus-serveur", message: "Connexion au serveur indisponible." };
      setEcritureEnCours(true);
      try {
        const resultat = await operation(etat.studentId);
        relire();
        return resultat;
      } finally {
        setEcritureEnCours(false);
      }
    },
    [etat, relire],
  );

  /** Saisie neuve ou correction (`remplaceId`). La source est imposée par l'écran (élève ou coach). */
  const enregistrer = useCallback(
    (saisie: Omit<SaisieRecord, "studentId" | "source">) =>
      ecrire((id) => {
        const supabase = createSupabaseBrowserClient();
        return supabase
          ? enregistrerRecord(supabase, { ...saisie, studentId: id, source })
          : Promise.resolve<EcritureRecord>({ ok: false, motif: "refus-serveur", message: "Connexion au serveur indisponible." });
      }),
    [ecrire, source],
  );

  const annuler = useCallback(
    (cible: EntreeRecord, motif: string) =>
      ecrire((id) => {
        const supabase = createSupabaseBrowserClient();
        return supabase
          ? annulerRecord(supabase, cible, id, source, motif)
          : Promise.resolve<EcritureRecord>({ ok: false, motif: "refus-serveur", message: "Connexion au serveur indisponible." });
      }),
    [ecrire, source],
  );

  return useMemo(() => ({ etat, ecritureEnCours, enregistrer, annuler, relire }), [etat, ecritureEnCours, enregistrer, annuler, relire]);
}
