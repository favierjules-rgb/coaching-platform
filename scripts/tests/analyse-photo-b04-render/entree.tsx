/**
 * Point d'entrée du banc navigateur B-04.
 *
 * ⚠️ TOUT CE QUI EST MONTÉ ICI EST LE CODE RÉEL : `useConsumedMeals`,
 * `ConsumedMealSection`, `AnalysePhotoSheet`, `PhotoRepasSheet` et le module
 * de préparation d'image. Seul `@/lib/supabase/browser` est remplacé, au
 * bundle, par `supabase-factice.ts`. Le câblage `analysePhoto` reproduit
 * celui de `app/(student)/nutrition/[planId]/page.tsx`, propriété pour
 * propriété.
 */
import { createElement, useState } from "react";
import { createRoot } from "react-dom/client";

import { ConsumedMealSection } from "@/components/student/ConsumedMealSection";
import { useConsumedMeals } from "@/hooks/useConsumedMeals";

import type { MagasinFactice } from "./supabase-factice";

export const DATE = "2026-12-10";
export const REPAS = "11111111-1111-4111-8111-111111111111";

declare global {
  interface Window {
    bancB04: { demarrer: (magasin: MagasinFactice) => void };
  }
}

function Banc() {
  const c = useConsumedMeals([DATE], true);
  // Remonter la section entière : nouvelle clé, nouvel arbre, AUCUN état gardé.
  const [cle, setCle] = useState(0);
  const repas = c.meals.find((m) => m.id === REPAS) ?? null;
  return createElement(
    "div",
    { id: "banc", "data-chargement": c.loading ? "oui" : "non" },
    createElement(ConsumedMealSection, {
      key: cle,
      repas,
      titre: "Collation",
      cibleFigée: false,
      enCours: c.enCours,
      erreur: c.error,
      onOuvrirConteneur: async () => REPAS,
      onAjouterCatalogue: async () => true,
      onAjouterManuel: async () => true,
      onCorriger: async () => true,
      onSupprimerAliment: async () => true,
      onEffacerErreur: c.effacerErreur,
      onEnregistrerAnalyse: c.enregistrerAnalysePhoto,
      analysePhoto: {
        etat: c.etatAnalysePhoto,
        debuter: c.debuterAnalysePhoto,
        terminer: c.terminerAnalysePhoto,
        actualiser: c.actualiserAnalysePhoto,
        accesAutorise: c.accesPhotoIa,
      },
    }),
    createElement("button", { id: "remonter", type: "button", onClick: () => setCle((k) => k + 1) }, "remonter"),
    createElement("button", { id: "relire", type: "button", onClick: () => void c.refetch() }, "relire"),
  );
}

window.bancB04 = {
  demarrer(magasin) {
    window.bancSupabase = magasin;
    const racine = document.createElement("div");
    document.body.appendChild(racine);
    createRoot(racine).render(createElement(Banc));
  },
};
