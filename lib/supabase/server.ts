import "server-only";

import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { cache } from "react";

import { getSupabaseEnv } from "@/lib/supabase/env";
import type { Database } from "@/types/supabase";

/**
 * Client Supabase pour Server Components / Server Actions / Route Handlers
 * (clé anon, session utilisateur lue depuis les cookies via `next/headers`).
 * Renvoie `null` si Supabase n'est pas encore configuré, à vérifier avant
 * usage — jamais d'erreur bloquante tant que .env.local est incomplet.
 *
 * `cookies()` est asynchrone dans cette version de Next.js (App Router) :
 * cette fonction doit donc être `await`ée par l'appelant.
 *
 * ════════════════════════════════════════════════════════════════════════
 * ⚠️ MÉMOÏSÉ PAR REQUÊTE — UN CLIENT, PAS DIX
 * ════════════════════════════════════════════════════════════════════════
 * Défaut MESURÉ le 30/11/2026. `guards.ts` appelle cette fonction jusqu'à
 * sept fois et `auth.ts` trois fois : un seul `GET /dashboard` construisait
 * donc jusqu'à dix clients, chacun avec son propre `GoTrueClient`, chacun
 * lisant le même cookie périmé et tentant SON renouvellement. Le premier
 * faisait tourner le jeton de renouvellement, tous les autres recevaient
 * `400 refresh_token_already_used` — quatre occurrences relevées dans une
 * seule requête.
 *
 * `cache()` de React mémoïse PAR REQUÊTE, et seulement par requête : ce n'est
 * pas une variable globale, et rien n'est partagé entre deux requêtes ni entre
 * deux utilisateurs. La documentation Supabase demande « always create a new
 * one on each request » — c'est exactement ce que fait `cache()`. Ce qu'elle
 * interdit, et que ce fichier ne fait pas, c'est de poser le client dans une
 * variable globale de module.
 *
 * ════════════════════════════════════════════════════════════════════════
 * ⚠️ `setAll` ÉCHOUE DANS UN SERVER COMPONENT, ET C'EST `proxy.ts` QUI ÉCRIT
 * ════════════════════════════════════════════════════════════════════════
 * Les cookies sont en LECTURE SEULE dans un Server Component : `cookieStore.set`
 * y lève, et l'exception est absorbée ci-dessous. La documentation Supabase
 * autorise cet oubli SOUS CONDITION — « This can be ignored if you have a proxy
 * refreshing user sessions » — et jusqu'au 30/11/2026 le projet remplissait la
 * moitié du patron : le `catch` existait, le proxy non. Le résultat est décrit
 * en tête de `proxy.ts`.
 *
 * La condition est désormais remplie : `proxy.ts` renouvelle et écrit le cookie
 * sur la requête ET sur la réponse, à chaque navigation. Si ce fichier était
 * supprimé, ce `catch` redeviendrait un défaut — c'est pourquoi
 * `scripts/tests/session-persistance.mts` vérifie que les deux vont ensemble.
 */
export const createSupabaseServerClient = cache(async () => {
  const env = getSupabaseEnv();
  if (!env) {
    return null;
  }

  const cookieStore = await cookies();

  return createServerClient<Database>(env.url, env.anonKey, {
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(cookiesToSet) {
        try {
          cookiesToSet.forEach(({ name, value, options }) => {
            cookieStore.set(name, value, options);
          });
        } catch {
          // Lecture seule : nous sommes dans un Server Component. `proxy.ts` a
          // déjà écrit le cookie renouvelé sur la requête et sur la réponse —
          // voir l'en-tête de ce fichier et celui de `proxy.ts`.
        }
      },
    },
  });
});
