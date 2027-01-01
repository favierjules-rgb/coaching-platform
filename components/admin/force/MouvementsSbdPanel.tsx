"use client";

import { useCallback, useEffect, useState } from "react";

import { LIBELLES_MOUVEMENT_SBD, MOUVEMENTS_SBD, lireDesignations, type MouvementSbd } from "@/lib/force/sbd";
import { createSupabaseBrowserClient } from "@/lib/supabase/browser";
import { definirMouvementSbd, lireExercicesForce, type ExerciceForce } from "@/lib/supabase/records-force";

/**
 * MOUVEMENTS SBD DE RÉFÉRENCE — désignation explicite (lot R3).
 *
 * ⚠️ RIEN N'EST PROPOSÉ PAR LE NOM. La liste offre tous les exercices globaux
 * actifs, sans présélection ni suggestion : « Front squat » n'est pas mis en
 * avant parce qu'il contient « squat ». Le choix est celui d'un humain, et la
 * base l'enregistre par `definir_mouvement_sbd` (droits RLS de l'appelant :
 * administrateur ou coach principal).
 *
 * ⚠️ UN EXERCICE DÉSIGNÉ PUIS ARCHIVÉ GARDE SA DÉSIGNATION : rien ne la retire
 * ni ne la remplace automatiquement. Le panneau le signale pour que le
 * coach choisisse lui-même ; le total SBD des élèves l'indique comme
 * mouvement indisponible.
 *
 * ⚠️ LES RECORDS NE BOUGENT PAS. Changer ou retirer une désignation change le
 * calcul du total SBD, jamais l'historique : les records restent attachés à
 * leur exercice.
 */
export function MouvementsSbdPanel() {
  const [exercices, setExercices] = useState<readonly ExerciceForce[] | null>(null);
  const [indisponible, setIndisponible] = useState<string | null>(null);
  const [choix, setChoix] = useState<Record<MouvementSbd, string>>({ squat: "", bench: "", deadlift: "" });
  const [message, setMessage] = useState<string | null>(null);
  const [enCours, setEnCours] = useState(false);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    let annule = false;
    async function lire() {
      const supabase = createSupabaseBrowserClient();
      if (!supabase) {
        if (!annule) setIndisponible("Connexion au serveur indisponible.");
        return;
      }
      const lue = await lireExercicesForce(supabase);
      if (annule) return;
      if (lue.etat === "indisponible") return setIndisponible(lue.message);
      if (!lue.sbdDisponible) return setIndisponible("La désignation SBD n'est pas encore activée sur ce serveur.");
      setIndisponible(null);
      setExercices(lue.exercices);
      const designations = lireDesignations(lue.exercices);
      if (designations.ok) {
        setChoix({
          squat: designations.designations.squat?.id ?? "",
          bench: designations.designations.bench?.id ?? "",
          deadlift: designations.designations.deadlift?.id ?? "",
        });
      }
    }
    void lire();
    return () => {
      annule = true;
    };
  }, [version]);

  const enregistrer = useCallback(async (mouvement: MouvementSbd, exerciceId: string | null) => {
    const supabase = createSupabaseBrowserClient();
    if (!supabase) return;
    setEnCours(true);
    const resultat = await definirMouvementSbd(supabase, mouvement, exerciceId);
    setEnCours(false);
    setMessage(resultat.ok ? `${LIBELLES_MOUVEMENT_SBD[mouvement]} : enregistré.` : resultat.message);
    setVersion((v) => v + 1);
  }, []);

  const eligibles = (exercices ?? []).filter((e) => e.global && e.actif);
  const designeArchive = (mouvement: MouvementSbd): ExerciceForce | null =>
    (exercices ?? []).find((e) => e.mouvementSbd === mouvement && !e.actif) ?? null;

  return (
    <div className="mb-6 rounded-card border border-border bg-card p-6 shadow-soft" data-section="mouvements-sbd">
      <h2 className="font-heading text-lg font-bold uppercase text-foreground">Mouvements SBD de référence</h2>
      <p className="mt-1 text-xs text-muted-foreground">
        Un exercice par mouvement, choisi explicitement. Seul l&apos;exercice désigné compte dans le total SBD des élèves ; une variante (front squat, bench incliné, soulevé de terre roumain…) n&apos;y entre jamais d&apos;elle-même.
      </p>
      {indisponible && <p className="mt-3 text-sm text-muted-foreground">{indisponible}</p>}
      {exercices && (
        <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-3">
          {MOUVEMENTS_SBD.map((mouvement) => (
            <div key={mouvement} className="flex flex-col gap-2 rounded-card border border-border bg-surface-soft/40 p-4" data-mouvement={mouvement}>
              <label className="flex flex-col gap-1 text-[11px] uppercase tracking-wide text-muted-foreground">
                {LIBELLES_MOUVEMENT_SBD[mouvement]}
                <select
                  value={choix[mouvement]}
                  onChange={(e) => setChoix((c) => ({ ...c, [mouvement]: e.target.value }))}
                  className="min-h-[44px] rounded-control border border-border bg-surface-soft px-3 py-2 text-sm normal-case tracking-normal text-foreground focus:border-primary focus:outline-none"
                >
                  <option value="">Non désigné</option>
                  {eligibles.map((e) => (
                    <option key={e.id} value={e.id}>
                      {e.nom}
                    </option>
                  ))}
                </select>
              </label>
              {designeArchive(mouvement) && (
                <p role="status" className="text-xs text-muted-foreground" data-designation-archivee={mouvement}>
                  Exercice désigné archivé : « {designeArchive(mouvement)?.nom} ». Le mouvement est indisponible dans les totaux tant qu&apos;un autre exercice n&apos;est pas désigné ou la désignation retirée.
                </p>
              )}
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={enCours || choix[mouvement] === "" || designeArchive(mouvement)?.id === choix[mouvement]}
                  onClick={() => void enregistrer(mouvement, choix[mouvement])}
                  className="min-h-[36px] rounded-control border border-border px-3 text-[11px] uppercase tracking-widest text-muted-foreground hover:text-primary disabled:opacity-50"
                >
                  Désigner
                </button>
                <button
                  type="button"
                  disabled={enCours}
                  onClick={() => void enregistrer(mouvement, null)}
                  className="min-h-[36px] rounded-control border border-border px-3 text-[11px] uppercase tracking-widest text-muted-foreground hover:text-primary disabled:opacity-50"
                >
                  Retirer
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
      {message && (
        <p role="status" className="mt-3 text-xs text-muted-foreground">
          {message}
        </p>
      )}
    </div>
  );
}
