import "server-only";

import type { User } from "@supabase/supabase-js";

import { classerErreur } from "@/lib/offline/source-donnees";
import type { NatureErreur } from "@/lib/offline/source-donnees";
import { lireSession } from "@/lib/supabase/session";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import type { AuthProfile, UserRole } from "@/types";

/**
 * Utilisateur Supabase actuellement connecté (Server Components / Server
 * Actions / Route Handlers uniquement). Renvoie `null` si Supabase n'est
 * pas configuré ou si personne n'est connecté — jamais d'erreur bloquante,
 * à l'appelant de décider quoi faire (voir lib/supabase/guards.ts).
 *
 * ⚠️ CETTE FONCTION CONFOND QUATRE SITUATIONS, ET C'EST POURQUOI ELLE NE DOIT
 * PLUS SERVIR À DÉCIDER D'UN ACCÈS : « nul n'est connecté », « le jeton a
 * expiré », « le réseau n'a pas répondu » et « Supabase n'est pas configuré »
 * rendent tous `null`. Pour décider, employer `lireRoleCourant()` ci-dessous
 * ou `lireSession()` (lib/supabase/session.ts), qui les distinguent.
 */
export async function getCurrentUser(): Promise<User | null> {
  const session = await lireSession();
  return session.etat === "valide" ? session.utilisateur : null;
}

/**
 * Ligne `profiles` correspondant à un user_id donné. Renvoie `null` si
 * Supabase n'est pas configuré, si aucun profil n'existe encore pour ce
 * compte (cas normal juste après une inscription tant que le coach n'a pas
 * validé l'accès — voir README.md), ou en cas d'erreur réseau/RLS — jamais
 * de crash.
 *
 * ⚠️ MÊME RÉSERVE QUE CI-DESSUS : « pas de profil » et « lecture impossible »
 * rendent tous deux `null`. Voir `lireProfilParUserId()`.
 */
export async function getProfileByUserId(userId: string): Promise<AuthProfile | null> {
  const lecture = await lireProfilParUserId(userId);
  return lecture.etat === "connu" ? lecture.profil : null;
}

/**
 * La lecture d'un profil, CLASSÉE — « pas de ligne » n'est pas « pas de
 * réponse ».
 *
 * - `connu`        : la ligne existe.
 * - `sans_profil`  : le compte existe et n'a pas encore de profil. C'est un
 *                    état NORMAL entre l'inscription et la validation par le
 *                    coach, et il ne doit jamais être traité comme une panne.
 * - `indisponible` : la lecture a échoué. Le profil peut parfaitement exister.
 */
export type LectureProfil =
  | { etat: "connu"; profil: AuthProfile }
  | { etat: "sans_profil" }
  | { etat: "indisponible"; nature: NatureErreur };

const COLONNES_PROFIL =
  "id, user_id, role, first_name, last_name, email, phone, created_at, updated_at";

export async function lireProfilParUserId(userId: string): Promise<LectureProfil> {
  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return { etat: "indisponible", nature: "inconnue" };
  }

  const { data, error } = await supabase
    .from("profiles")
    .select(COLONNES_PROFIL)
    .eq("user_id", userId)
    .maybeSingle();

  if (error) {
    return { etat: "indisponible", nature: classerErreur(error) };
  }
  if (!data) {
    return { etat: "sans_profil" };
  }

  return {
    etat: "connu",
    profil: {
      id: data.id,
      userId: data.user_id,
      role: data.role,
      firstName: data.first_name,
      lastName: data.last_name,
      email: data.email,
      phone: data.phone,
      createdAt: data.created_at,
      updatedAt: data.updated_at,
    },
  };
}

/** Profil `profiles` de l'utilisateur actuellement connecté, ou `null`. */
export async function getCurrentProfile(): Promise<AuthProfile | null> {
  const user = await getCurrentUser();
  if (!user) {
    return null;
  }
  return getProfileByUserId(user.id);
}

/**
 * Rôle de l'utilisateur actuellement connecté, ou `null` si Supabase n'est
 * pas configuré, si personne n'est connecté, ou si le compte n'a pas
 * encore de profil (rôle "inconnu" — à traiter distinctement d'un rôle
 * valide par l'appelant, jamais planter dessus).
 *
 * ⚠️ NE PAS S'EN SERVIR POUR REFUSER UN ACCÈS : voir `lireRoleCourant()`.
 */
export async function getCurrentUserRole(): Promise<UserRole | null> {
  const lecture = await lireRoleCourant();
  return lecture.etat === "connu" ? lecture.role : null;
}

/**
 * LE RÔLE, AVEC LA RAISON QUAND IL MANQUE.
 *
 * Cinq états, et chacun appelle une conduite différente :
 *
 * | état           | ce que cela veut dire                  | conduite      |
 * |----------------|----------------------------------------|---------------|
 * | `connu`        | rôle lu                                | décider       |
 * | `sans_profil`  | compte sans ligne `profiles`           | ni l'un ni l'autre |
 * | `absente`      | personne n'est connecté                | /connexion    |
 * | `expiree`      | la session ne vaut plus rien           | /connexion    |
 * | `indisponible` | on n'a pas pu savoir                   | écran de reprise |
 *
 * ⚠️ LA DISTINCTION `expiree` / `indisponible` EST TOUT L'OBJET DE CE LOT.
 * Avant, une coupure réseau d'une seconde produisait le même `null` qu'une
 * session morte, et renvoyait vers /connexion un élève parfaitement connecté.
 */
export type LectureRole =
  | { etat: "connu"; role: UserRole; utilisateur: User }
  | { etat: "sans_profil"; utilisateur: User }
  | { etat: "absente" }
  | { etat: "expiree"; code: string }
  | { etat: "indisponible"; nature: NatureErreur };

export async function lireRoleCourant(): Promise<LectureRole> {
  const session = await lireSession();
  if (session.etat !== "valide") {
    return session;
  }
  const profil = await lireProfilParUserId(session.utilisateur.id);
  switch (profil.etat) {
    case "connu":
      return { etat: "connu", role: profil.profil.role, utilisateur: session.utilisateur };
    case "sans_profil":
      return { etat: "sans_profil", utilisateur: session.utilisateur };
    case "indisponible":
      return { etat: "indisponible", nature: profil.nature };
    default: {
      const jamais: never = profil;
      return jamais;
    }
  }
}

export async function isAdminOrCoach(): Promise<boolean> {
  const role = await getCurrentUserRole();
  return role === "admin" || role === "coach";
}

export async function isStudent(): Promise<boolean> {
  const role = await getCurrentUserRole();
  return role === "student";
}
