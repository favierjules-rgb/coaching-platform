"use client";

import { useEffect, useState } from "react";

import type { FicheMusculaire } from "@/lib/bilan-muscles";
import { createSupabaseBrowserClient } from "@/lib/supabase/browser";
import { lireFichesMusculaires } from "@/lib/supabase/exercise-library";

/**
 * Les fiches de banque nécessaires au bilan musculaire d'UNE séance.
 *
 * Trois états, que l'écran distingue :
 *   - `chargement` ;
 *   - `pret` — `fiches` peut être vide : Supabase non configuré (démonstration)
 *     ou aucun identifiant. Le moteur B2 retombe alors sur l'étiquette libre
 *     de l'exercice, ou sur « non localisé » ;
 *   - `erreur` — la lecture a été REFUSÉE ou a échoué (hors ligne compris).
 *     Rien n'est calculé : des silhouettes grises diraient « aucun muscle ».
 *
 * `cle` : les identifiants, triés et joints — la lecture ne repart que si la
 * LISTE change, pas à chaque rendu du parent.
 */
export type EtatFiches =
  | { phase: "chargement" }
  | { phase: "pret"; fiches: ReadonlyMap<string, FicheMusculaire> }
  | { phase: "erreur"; message: string };

const AUCUNE_FICHE: ReadonlyMap<string, FicheMusculaire> = new Map();

export function useFichesMusculaires(ids: readonly string[]): { etat: EtatFiches; reessayer: () => void } {
  const cle = [...new Set(ids)].sort().join(",");
  const [tentative, setTentative] = useState(0);
  const [etat, setEtat] = useState<{ cle: string; tentative: number; valeur: EtatFiches } | null>(null);

  useEffect(() => {
    let annule = false;
    const liste = cle ? cle.split(",") : [];
    const supabase = createSupabaseBrowserClient();
    const terminer = (valeur: EtatFiches) => {
      if (!annule) setEtat({ cle, tentative, valeur });
    };
    if (!supabase || liste.length === 0) {
      terminer({ phase: "pret", fiches: AUCUNE_FICHE });
    } else {
      lireFichesMusculaires(supabase, liste)
        .then(({ fiches, erreur }) => terminer(erreur ? { phase: "erreur", message: erreur } : { phase: "pret", fiches }))
        .catch((e: unknown) => terminer({ phase: "erreur", message: e instanceof Error ? e.message : "Lecture impossible" }));
    }
    return () => {
      annule = true;
    };
  }, [cle, tentative]);

  // Un résultat d'une autre liste ou d'une autre tentative n'est pas celui-ci.
  const courant = etat && etat.cle === cle && etat.tentative === tentative ? etat.valeur : { phase: "chargement" as const };
  return { etat: courant, reessayer: () => setTentative((t) => t + 1) };
}
