"use client";

import { useEffect, useState } from "react";

import type { EntreeRecord } from "@/lib/force/records";
import type { RecordsPourPrescription } from "@/lib/force/prescription-seance";
import { lireRecordsEleve } from "@/lib/supabase/records-force";
import { createSupabaseBrowserClient } from "@/lib/supabase/browser";

/**
 * Les records nécessaires aux charges prescrites en pourcentage (lot R4).
 *
 *   · `fournis` défini : l'appelant les a déjà (parcours élève, en ligne ou
 *     depuis le snapshot hors ligne) — ils sont utilisés tels quels ;
 *   · sinon, en ligne et si la séance contient un pourcentage, ils sont lus
 *     ici (mode présentiel : le coach saisit pour l'élève, avec ses droits RLS) ;
 *   · sinon `null` : l'écran explique que la charge ne peut pas être calculée.
 *
 * Aucune écriture : lecture seule de `student_strength_records`.
 */
export function useRecordsPrescription(options: {
  studentId: string | null;
  fournis: RecordsPourPrescription | undefined;
  actif: boolean;
  horsLigne: boolean;
}): readonly EntreeRecord[] | null {
  const { studentId, fournis, actif, horsLigne } = options;
  const [lus, setLus] = useState<{ cle: string; entrees: readonly EntreeRecord[] | null } | null>(null);
  const doitLire = fournis === undefined && actif && !horsLigne && studentId !== null && studentId !== "";
  const cle = `${studentId ?? ""}`;

  useEffect(() => {
    if (!doitLire || studentId === null) return;
    let annule = false;
    const client = createSupabaseBrowserClient();
    if (!client) return;
    void lireRecordsEleve(client, studentId).then((lecture) => {
      if (annule) return;
      setLus({ cle, entrees: lecture.etat === "disponible" ? lecture.entrees : null });
    });
    return () => {
      annule = true;
    };
  }, [doitLire, studentId, cle]);

  if (fournis !== undefined) return fournis.etat === "disponibles" ? fournis.entrees : null;
  if (!doitLire) return null;
  return lus?.cle === cle ? lus.entrees : null;
}
