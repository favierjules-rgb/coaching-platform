"use client";

import { useCallback, useEffect, useRef } from "react";

import { doitRejouer, type SignalReprise } from "@/lib/pwa/reprise";

/**
 * REJOUER UNE LECTURE QUAND L'APPLICATION REVIENT — ET SEULEMENT ALORS.
 *
 * Trois écouteurs, un verrou, un seuil. La décision n'est pas prise ici : elle
 * vit dans `lib/pwa/reprise.ts`, qui est pur et éprouvé par
 * `scripts/tests/session-persistance.mts`. Ce hook ne fait que brancher les
 * événements et tenir l'état.
 *
 * ⚠️ LE VERROU EST UNE RÉFÉRENCE, PAS UN ÉTAT REACT. Deux signaux arrivent
 * dans la même milliseconde — bien avant le prochain rendu : un `if (enCours)`
 * sur un `useState` laisserait passer le second. Même raison que le verrou
 * synchrone de `hooks/useNotificationsPush.ts` (l. 231-234).
 */
export function useRetourAuPremierPlan(
  action: () => void | Promise<void>,
  options?: { actif?: boolean; seuilMs?: number },
): { rejouer: (signal?: SignalReprise) => Promise<void> } {
  const actif = options?.actif ?? true;
  const seuilMs = options?.seuilMs;
  const enCours = useRef(false);
  const dernierAppelMs = useRef<number | null>(null);
  const actionRef = useRef(action);
  /*
   * ⚠️ LA RÉFÉRENCE SE MET À JOUR DANS UN EFFET, PAS PENDANT LE RENDU.
   * `react-hooks/refs` refuse `actionRef.current = action` au corps du
   * composant — « Cannot update ref during render » — et la règle a raison :
   * le rendu doit rester pur. Garder l'action dans une référence évite par
   * ailleurs de réinscrire les trois écouteurs à chaque rendu du parent.
   */
  useEffect(() => {
    actionRef.current = action;
  }, [action]);

  const rejouer = useCallback(
    async (signal: SignalReprise = "montage") => {
      const decision = doitRejouer({
        signal,
        maintenantMs: Date.now(),
        dernierAppelMs: dernierAppelMs.current,
        enCours: enCours.current,
        enLigne: typeof navigator === "undefined" ? true : navigator.onLine !== false,
        visible: typeof document === "undefined" ? true : document.visibilityState === "visible",
        seuilMs,
      });
      if (!decision) return;
      enCours.current = true;
      dernierAppelMs.current = Date.now();
      try {
        await actionRef.current();
      } finally {
        enCours.current = false;
      }
    },
    [seuilMs],
  );

  useEffect(() => {
    if (!actif) return;

    const auRetourAuPremierPlan = () => void rejouer("visibilite");
    const auRetourDePage = () => void rejouer("pageshow");
    const auRetourDuReseau = () => void rejouer("online");

    document.addEventListener("visibilitychange", auRetourAuPremierPlan);
    // ⚠️ `pageshow` EN PLUS, ET PAS À LA PLACE. Safari iOS restaure une page
    // depuis son cache de navigation sans remonter aucun composant et, selon
    // les versions, sans transition de visibilité. C'est le seul signal qui
    // nomme cette restauration (`event.persisted`), et il n'était écouté
    // nulle part dans le projet.
    window.addEventListener("pageshow", auRetourDePage);
    window.addEventListener("online", auRetourDuReseau);

    return () => {
      document.removeEventListener("visibilitychange", auRetourAuPremierPlan);
      window.removeEventListener("pageshow", auRetourDePage);
      window.removeEventListener("online", auRetourDuReseau);
    };
  }, [actif, rejouer]);

  return { rejouer };
}
