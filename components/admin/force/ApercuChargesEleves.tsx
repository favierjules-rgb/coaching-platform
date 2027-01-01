"use client";

import { createContext, useContext, useEffect, useState, type ReactNode } from "react";

import { apercuCharges, type EleveApercu } from "@/lib/force/apercu-charges";
import { createSupabaseBrowserClient } from "@/lib/supabase/browser";
import { lireRecordsEleves } from "@/lib/supabase/records-force";
import type { AdminExercise } from "@/types";

/**
 * Les élèves concernés par le programme ouvert dans le constructeur, et leurs
 * records (lot R4). Sans fournisseur, aucun aperçu n'est rendu : tous les
 * autres usages du constructeur restent ceux d'avant.
 */
export type EtatApercuCharges =
  | { readonly etat: "chargement" }
  | { readonly etat: "disponible"; readonly eleves: readonly EleveApercu[] }
  | { readonly etat: "indisponible"; readonly message: string };

export const ContexteApercuCharges = createContext<EtatApercuCharges | null>(null);

/**
 * Lit, en lecture seule et avec les droits RLS du coach, les noms et records
 * des élèves `studentIds`. Une seule lecture pour tout le programme.
 */
export function ApercuChargesFournisseur({ studentIds, children }: { studentIds: readonly string[]; children: ReactNode }) {
  const cle = [...new Set(studentIds)].sort().join(",");
  const [lu, setLu] = useState<{ cle: string; etat: EtatApercuCharges } | null>(null);

  useEffect(() => {
    let annule = false;
    const client = createSupabaseBrowserClient();
    const ids = cle === "" ? [] : cle.split(",");
    const lecture = client
      ? lireRecordsEleves(client, ids)
      : Promise.resolve({ etat: "indisponible" as const, message: "Supabase n'est pas configuré dans cet environnement." });
    void lecture.then((lecture) => {
      if (annule) return;
      setLu({
        cle,
        etat:
          lecture.etat === "disponible"
            ? { etat: "disponible", eleves: lecture.eleves.map((e) => ({ id: e.id, nom: e.nom, records: e.entrees })) }
            : { etat: "indisponible", message: lecture.message },
      });
    });
    return () => {
      annule = true;
    };
  }, [cle]);

  const etat: EtatApercuCharges = lu?.cle === cle ? lu.etat : { etat: "chargement" };
  return <ContexteApercuCharges.Provider value={etat}>{children}</ContexteApercuCharges.Provider>;
}

const cellule = "px-2 py-1.5 align-top";

/**
 * L'aperçu d'un exercice prescrit en pourcentage : la charge calculée de
 * chaque élève, série par série, avec la référence, le record source,
 * l'intensité et l'unité. Un élève sans record compatible voit sa raison,
 * jamais une charge inventée.
 */
export function ApercuChargesExercice({ exercise }: { exercise: AdminExercise }) {
  const contexte = useContext(ContexteApercuCharges);
  if (contexte === null || exercise.prescriptionForce?.mode !== "pourcentage") return null;

  if (contexte.etat === "chargement") {
    return <p className="mt-2 text-xs text-muted-foreground" data-apercu-charges="chargement">Aperçu par élève : lecture des records…</p>;
  }
  if (contexte.etat === "indisponible") {
    return (
      <p className="mt-2 text-xs text-muted-foreground" data-apercu-charges="indisponible">
        Aperçu par élève indisponible : {contexte.message}
      </p>
    );
  }
  if (contexte.eleves.length === 0) {
    return (
      <p className="mt-2 text-xs text-muted-foreground" data-apercu-charges="aucun-eleve">
        Aucun élève assigné à ce programme : aucun aperçu de charge.
      </p>
    );
  }
  const apercu = apercuCharges(exercise, contexte.eleves);
  if (apercu === null) return null;

  return (
    <div data-apercu-charges="disponible" className="mt-3">
      <p className="mb-1 text-xs uppercase tracking-wide text-muted-foreground">Aperçu des charges par élève</p>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[36rem] border-collapse text-left text-xs">
          <thead className="text-muted-foreground">
            <tr>
              <th className={cellule}>Élève</th>
              <th className={cellule}>Charge calculée</th>
              <th className={cellule}>Intensité</th>
              <th className={cellule}>Référence</th>
              <th className={cellule}>Record source</th>
              <th className={cellule}>Unité</th>
            </tr>
          </thead>
          <tbody>
            {apercu.lignes.map((ligne) => (
              <tr key={ligne.eleveId} data-apercu-eleve={ligne.eleveId} className="border-t border-border/70">
                <td className={`${cellule} font-medium text-foreground`}>{ligne.nom}</td>
                {ligne.absence ? (
                  <td className={`${cellule} text-muted-foreground`} colSpan={5}>
                    {ligne.absence}
                  </td>
                ) : (
                  <>
                    <td className={`${cellule} text-foreground`}>
                      {ligne.series.map((s) => `S${s.numeroSerie} ${s.charge ?? "—"}`).join(" · ")}
                    </td>
                    <td className={cellule}>{[...new Set(ligne.series.map((s) => s.intensite))].filter(Boolean).join(" · ")}</td>
                    <td className={cellule}>{ligne.reference}</td>
                    <td className={cellule}>{ligne.recordSource}</td>
                    <td className={cellule}>{ligne.unite}</td>
                  </>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {apercu.ecarts.length > 0 && (
        <ul data-apercu-ecarts className="mt-1 space-y-0.5 text-xs text-muted-foreground">
          {apercu.ecarts.map((ecart) => (
            <li key={ecart}>{ecart}</li>
          ))}
        </ul>
      )}
    </div>
  );
}
