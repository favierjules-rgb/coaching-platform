"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef } from "react";
import type { ReactNode } from "react";

import { reactionA } from "@/lib/pwa/reprise";
import { createSupabaseBrowserClient } from "@/lib/supabase/browser";
import { useRetourAuPremierPlan } from "@/hooks/useRetourAuPremierPlan";

/**
 * L'UNIQUE ÉCOUTEUR D'AUTHENTIFICATION DE L'APPLICATION.
 *
 * ════════════════════════════════════════════════════════════════════════
 * LE DÉFAUT QU'IL FERME
 * ════════════════════════════════════════════════════════════════════════
 * Relevé le 30/11/2026 : `onAuthStateChange` n'apparaissait NULLE PART dans
 * `app/`, `lib/`, `components/` ni `hooks/` — zéro occurrence. Rien ne
 * réagissait donc à un renouvellement de jeton : le cookie était mis à jour
 * côté navigateur, et l'arbre rendu par le serveur gardait l'ancien état, donc
 * un profil vide, jusqu'au rechargement complet.
 *
 * ⚠️ LA CONSIGNE EST « NE PAS MULTIPLIER LES LISTENERS » — ET LE RISQUE
 * MESURÉ ÉTAIT L'INVERSE. Celui-ci est monté UNE fois par espace
 * (`app/(student)/layout.tsx`, `app/admin/layout.tsx`), dans un layout qui
 * n'est pas remonté d'une page à l'autre.
 *
 * ════════════════════════════════════════════════════════════════════════
 * DEUX DÉCLENCHEURS, ET RIEN D'AUTRE
 * ════════════════════════════════════════════════════════════════════════
 *   • un ÉVÉNEMENT d'authentification : `TOKEN_REFRESHED` (jeton réellement
 *     changé) → `router.refresh()` ; `SIGNED_OUT` → retour à /connexion.
 *     Le tri vit dans `reactionA()`, pur et éprouvé.
 *   • un RETOUR dans l'application : `visibilitychange`, `pageshow`, `online`
 *     → `router.refresh()`, sous verrou et seuil de fraîcheur. C'est ce qui
 *     restaure le profil après réouverture de la PWA, sans que l'élève ait
 *     à recharger.
 *
 * ⚠️ `router.refresh()` RELANCE LE RENDU SERVEUR, IL NE RECHARGE PAS LA PAGE.
 * La position de défilement, l'état des composants clients et le contexte de
 * navigation sont conservés — c'est la différence avec `location.reload()`,
 * qui aurait tout perdu.
 *
 * ⚠️ IL NE REND RIEN. Aucun écran de chargement, aucune bascule : un
 * fournisseur qui masquerait l'interface pendant la vérification ferait
 * clignoter l'application à chaque retour d'arrière-plan.
 */
export function SessionProvider({ children }: { children: ReactNode }) {
  const router = useRouter();
  const dernierJeton = useRef<string | null>(null);

  const rafraichirLArbreServeur = useCallback(() => {
    router.refresh();
  }, [router]);

  // Retour dans l'application : le rendu serveur est relancé, donc le profil
  // et les données qui en dépendent sont relus.
  useRetourAuPremierPlan(rafraichirLArbreServeur);

  useEffect(() => {
    const supabase = createSupabaseBrowserClient();
    if (!supabase) return;

    const { data } = supabase.auth.onAuthStateChange((evenement, session) => {
      const jeton = session?.access_token ?? null;
      const inchange = jeton !== null && jeton === dernierJeton.current;
      dernierJeton.current = jeton;

      switch (reactionA(evenement, inchange)) {
        case "rafraichir":
          router.refresh();
          return;
        case "deconnecter":
          // ⚠️ `replace` ET PAS `push` : la page quittée n'a plus de session,
          // la laisser dans l'historique inviterait à y revenir pour tomber
          // sur une garde.
          router.refresh();
          router.replace("/connexion");
          return;
        case "ignorer":
          return;
      }
    });

    return () => data.subscription.unsubscribe();
  }, [router]);

  return children;
}
