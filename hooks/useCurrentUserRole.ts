"use client";

import { useCallback, useEffect, useState } from "react";

import { classerEtatSession } from "@/lib/supabase/etat-session";
import { classerErreur, type NatureErreur } from "@/lib/offline/source-donnees";
import { createSupabaseBrowserClient } from "@/lib/supabase/browser";
import { useRetourAuPremierPlan } from "@/hooks/useRetourAuPremierPlan";
import type { UserRole } from "@/types";

/**
 * L'ÉTAT DE LA LECTURE, PAS SEULEMENT SON RÉSULTAT.
 *
 * ⚠️ `role: null` DISAIT QUATRE CHOSES À LA FOIS, et l'écran les traitait de
 * la même façon : « pas connecté », « pas de profil », « jeton expiré » et
 * « réseau coupé ». Un `useEffect(…, [])` ne se rejouant jamais, un échec
 * réseau au montage figeait l'écran dans cet état jusqu'au rechargement.
 *
 * `ready` et `role` sont conservés tels quels pour les appelants existants
 * (`PaymentSuccessContent`, `PaymentCancelContent`) ; `etat` et `nature`
 * s'ajoutent pour qui veut distinguer.
 */
export type EtatRole = "chargement" | "connu" | "sans_profil" | "deconnecte" | "indisponible";

export interface CurrentUserRoleState {
  ready: boolean;
  role: UserRole | null;
  etat: EtatRole;
  /** Renseignée seulement quand `etat === "indisponible"`. */
  nature: NatureErreur | null;
  /** Relecture manuelle — employée par le geste de rafraîchissement (lot 3). */
  rafraichir: () => Promise<void>;
}

export function useCurrentUserRole(): CurrentUserRoleState {
  const [role, setRole] = useState<UserRole | null>(null);
  const [etat, setEtat] = useState<EtatRole>("chargement");
  const [nature, setNature] = useState<NatureErreur | null>(null);

  const lire = useCallback(async () => {
    const supabase = createSupabaseBrowserClient();
    if (!supabase) {
      // Supabase non configuré : ce n'est pas une déconnexion, c'est une
      // absence de verdict — l'appelant retombe sur le mock.
      setEtat("indisponible");
      setNature("inconnue");
      return;
    }
    const { data: userData, error: userError } = await supabase.auth.getUser();
    const session = classerEtatSession({ user: userData?.user ?? null, error: userError });
    if (session.etat === "absente" || session.etat === "expiree") {
      setRole(null);
      setNature(null);
      setEtat("deconnecte");
      return;
    }
    if (session.etat === "indisponible") {
      // ⚠️ ON NE TOUCHE PAS À `role` ICI. S'il était déjà connu, le garder est
      // plus juste que l'effacer : la session n'a pas disparu, c'est la
      // lecture qui a échoué.
      setNature(session.nature);
      setEtat("indisponible");
      return;
    }
    const { data, error } = await supabase
      .from("profiles")
      .select("role")
      .eq("user_id", session.utilisateur.id)
      .maybeSingle();
    if (error) {
      setNature(classerErreur(error));
      setEtat("indisponible");
      return;
    }
    setNature(null);
    if (!data?.role) {
      setRole(null);
      setEtat("sans_profil");
      return;
    }
    setRole(data.role);
    setEtat("connu");
  }, []);

  // ⚠️ MONTAGE **ET** RETOUR AU PREMIER PLAN. C'est le second qui manquait :
  // le rôle était lu une fois pour toutes, et une lecture ratée ne se
  // rejouait jamais.
  const { rejouer } = useRetourAuPremierPlan(lire);

  // Chargement initial : l'appel qui met l'état à jour reste imbriqué dans une
  // fonction locale à l'effet, comme ailleurs dans le projet
  // (`hooks/useSupabaseStudentProfile.ts`, l. 119-122), pour respecter
  // `react-hooks/set-state-in-effect`. Le verrou de `rejouer` absorbe un
  // second montage.
  useEffect(() => {
    async function demarrer() {
      await rejouer("montage");
    }
    void demarrer();
  }, [rejouer]);

  return { ready: etat !== "chargement", role, etat, nature, rafraichir: () => rejouer("montage") };
}
