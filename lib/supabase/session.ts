import "server-only";

import type { User } from "@supabase/supabase-js";

import { classerEtatSession, type EtatSession } from "@/lib/supabase/etat-session";
import { createSupabaseServerClient } from "@/lib/supabase/server";

/**
 * LA LECTURE DE SESSION CÔTÉ SERVEUR, CLASSÉE.
 *
 * ⚠️ ELLE REMPLACE `getCurrentUser()` SUR LES CHEMINS DE DÉCISION, et la
 * raison est mesurée : `getCurrentUser()` rend `null` aussi bien pour « nul
 * n'est connecté » que pour « le réseau n'a pas répondu ». Les gardes
 * traitaient les deux de la même façon, et renvoyaient donc vers /connexion un
 * élève connecté dès la moindre coupure.
 *
 * `getCurrentUser()` reste en place pour les appelants qui n'ont qu'un
 * identifiant à lire et aucune décision à prendre.
 *
 * ⚠️ UN CLIENT PAR REQUÊTE, PAS PAR APPEL. `createSupabaseServerClient()` est
 * mémoïsé par requête (voir son en-tête) : appeler `lireSession()` plusieurs
 * fois dans un même rendu ne crée pas plusieurs `GoTrueClient` concurrents.
 */
export async function lireSession(): Promise<EtatSession<User>> {
  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    // Supabase non configuré : ce n'est pas une session absente, c'est une
    // absence de verdict. L'appelant décide (voir `shouldSkipGuards`).
    return { etat: "indisponible", nature: "inconnue" };
  }
  try {
    const { data, error } = await supabase.auth.getUser();
    return classerEtatSession<User>({ user: data.user, error });
  } catch (erreur) {
    // `getUser()` peut lever quand le transport échoue avant toute réponse.
    return classerEtatSession<User>({ user: null, error: erreur });
  }
}
