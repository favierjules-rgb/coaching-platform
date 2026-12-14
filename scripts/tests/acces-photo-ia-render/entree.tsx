/**
 * Point d'entrée du banc navigateur « accès Photo IA » (LOT 2).
 *
 * ⚠️ CODE RÉEL MONTÉ : `useAccesPhotoIa` et `CaseAccesPhotoIa`, câblés comme
 * dans `app/admin/eleves/page.tsx` (`useAccesPhotoIa(ids, actif)`, puis une
 * case par élève avec `enCoaching = accessType === "coaching"`). Seul
 * `@/lib/supabase/browser` est remplacé, au bundle, par `supabase-factice.ts`.
 */
import { createElement } from "react";
import { createRoot } from "react-dom/client";

import { CaseAccesPhotoIa } from "@/components/admin/CaseAccesPhotoIa";
import { useAccesPhotoIa } from "@/hooks/useAccesPhotoIa";

import type { MagasinAcces } from "./supabase-factice";

export interface EleveBanc {
  id: string;
  nom: string;
  accessType: "coaching" | "programme_seul";
}

declare global {
  interface Window {
    bancAccesPhotoIa: { demarrer: (magasin: MagasinAcces, eleves: EleveBanc[]) => void };
  }
}

function Banc({ eleves }: { eleves: EleveBanc[] }) {
  const etat = useAccesPhotoIa(
    eleves.map((e) => e.id),
    true,
  );
  return createElement(
    "div",
    { id: "banc", "data-chargement": etat.chargement ? "oui" : "non" },
    ...eleves.map((e) =>
      createElement(CaseAccesPhotoIa, {
        key: e.id,
        studentId: e.id,
        nom: e.nom,
        enCoaching: e.accessType === "coaching",
        etat,
      }),
    ),
  );
}

window.bancAccesPhotoIa = {
  demarrer(magasin, eleves) {
    window.bancAcces = magasin;
    const racine = document.createElement("div");
    document.body.appendChild(racine);
    createRoot(racine).render(createElement(Banc, { eleves }));
  },
};
