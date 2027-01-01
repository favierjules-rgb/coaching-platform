"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Trophy } from "lucide-react";

import { recordsDetectesAffiches, type RecordDetecteAffiche } from "@/lib/force/detection";
import type { LigneRecord } from "@/lib/force/stockage";
import { createSupabaseBrowserClient } from "@/lib/supabase/browser";
import { lireRecordsDuRetour } from "@/lib/supabase/records-force";

/**
 * NOUVEAUX RECORDS D'UN RETOUR DE SÉANCE (lot R5).
 *
 * Monté dans le récapitulatif, APRÈS l'enregistrement : la détection a déjà
 * eu lieu côté serveur. Rien ne s'affiche tant que la lecture n'a rien rendu,
 * et rien ne s'affiche s'il n'y a aucun record : le parcours de validation
 * n'est jamais interrompu. Aucune notification externe.
 */
export function RecordsDetectesRetour({
  workoutFeedbackId,
  noms,
  lienProfil,
  libelleLien = "Voir dans le profil",
  lignes: lignesFournies,
}: {
  workoutFeedbackId: string;
  noms: Readonly<Record<string, string>>;
  lienProfil: string;
  libelleLien?: string;
  /** SEAM DE TEST : lignes déjà lues. Absent : lecture en ligne. */
  lignes?: readonly LigneRecord[];
}) {
  const [lues, setLues] = useState<{ cle: string; lignes: readonly LigneRecord[] } | null>(null);

  useEffect(() => {
    if (lignesFournies) return;
    let annule = false;
    const client = createSupabaseBrowserClient();
    if (!client) return;
    void lireRecordsDuRetour(client, workoutFeedbackId).then((lecture) => {
      if (!annule && lecture.etat === "disponible") setLues({ cle: workoutFeedbackId, lignes: lecture.lignes });
    });
    return () => {
      annule = true;
    };
  }, [workoutFeedbackId, lignesFournies]);

  const lignes = lignesFournies ?? (lues?.cle === workoutFeedbackId ? lues.lignes : []);
  const records: RecordDetecteAffiche[] = recordsDetectesAffiches(lignes, workoutFeedbackId, noms);
  if (records.length === 0) return null;

  return (
    <section
      data-records-detectes
      aria-label="Nouveaux records détectés"
      className="rounded-card border border-border bg-card p-4 shadow-soft sm:p-5"
    >
      <h3 className="flex items-center gap-2 text-sm font-semibold tracking-tight text-foreground">
        <Trophy size={16} aria-hidden="true" />
        {records.length === 1 ? "Nouveau record détecté" : `${records.length} nouveaux records détectés`}
      </h3>
      <ul className="mt-3 flex flex-col gap-2">
        {records.map((record) => (
          <li key={record.id} data-record-detecte={record.type} className="text-sm leading-snug">
            <span className="font-medium text-foreground">{record.titre}</span>
            {" — "}
            <span className="text-foreground">{record.nomExercice}</span>
            {" : "}
            {record.charge} × {record.repetitions} · {record.date}
            {record.unRmEstime && (
              <span className="block text-xs text-muted-foreground">
                1RM estimé (Epley depuis ce 5RM) : {record.unRmEstime} — une estimation, pas un 1RM réel.
              </span>
            )}
          </li>
        ))}
      </ul>
      <Link href={lienProfil} className="mt-3 inline-block text-xs font-medium text-foreground underline underline-offset-2">
        {libelleLien}
      </Link>
    </section>
  );
}
