/**
 * LE RENOUVELLEMENT DE LA SESSION — CE QUI MANQUAIT, ET QUI EXPLIQUE TOUT.
 *
 * ════════════════════════════════════════════════════════════════════════
 * LE DÉFAUT MESURÉ LE 30/11/2026
 * ════════════════════════════════════════════════════════════════════════
 * Un Server Component ne peut PAS écrire de cookie : `cookies().set()` y
 * échoue, et `lib/supabase/server.ts` avalait cet échec. Conséquence relevée
 * sur un `GET /dashboard` unique, jeton d'accès expiré :
 *
 *     Set-Cookie : 0 en-tête(s)          statut : 200, aucune redirection
 *     #1 token → 200 ROTATION : refresh-INITIAL → refresh-APRES-ROTATION-1
 *     #2 token → 400 JETON DÉJÀ UTILISÉ
 *     #3 /user  → 200
 *     #4 token → 400 JETON DÉJÀ UTILISÉ
 *     AuthApiError: Invalid Refresh Token: Already Used   (× 4)
 *
 * Le jeton renouvelé n'était jamais rendu au navigateur, et comme Supabase
 * fait TOURNER le jeton de renouvellement, celui resté dans le cookie était
 * déjà consommé. La session mourait DANS LA PREMIÈRE REQUÊTE, et plus aucune
 * lecture serveur ne pouvait en sortir : l'élève restait « connecté » sans
 * données, et seule une reconnexion réécrivait le cookie depuis le navigateur.
 *
 * ════════════════════════════════════════════════════════════════════════
 * POURQUOI `proxy.ts` ET PAS `middleware.ts`
 * ════════════════════════════════════════════════════════════════════════
 * Next.js 16.2.12. Dans le paquet installé, `constants.js` porte les DEUX :
 * `MIDDLEWARE_FILENAME = 'middleware'` et `PROXY_FILENAME = 'proxy'`. La
 * documentation officielle tranche : « The `middleware` file convention is
 * deprecated and has been renamed to `proxy` ». `middleware.ts` ne survit que
 * pour l'Edge runtime, déprécié et promis au retrait. `proxy` tourne sur le
 * runtime Node.js par défaut, et l'option `runtime` y est interdite.
 *
 * ════════════════════════════════════════════════════════════════════════
 * TROIS ÉCRITURES, PAS UNE — ET LA TROISIÈME RÈGLE LA CONCURRENCE
 * ════════════════════════════════════════════════════════════════════════
 * `setAll` écrit le cookie renouvelé À DEUX ENDROITS :
 *
 *   • sur la REQUÊTE (`request.cookies.set`) — pour le rendu EN COURS. C'est
 *     ce qui supprime la tempête mesurée : `guards.ts` crée jusqu'à sept
 *     clients serveur et `auth.ts` trois, chacun avec son propre
 *     `GoTrueClient`. Tant qu'ils lisaient le cookie périmé, chacun tentait
 *     SON renouvellement et tous sauf le premier recevaient
 *     `refresh_token_already_used`. En réécrivant la requête, ils lisent tous
 *     un jeton DÉJÀ frais et aucun ne renouvelle.
 *   • sur la RÉPONSE (`response.cookies.set`) — pour le navigateur, afin que
 *     la requête suivante ne reparte pas du jeton consommé.
 *
 * ════════════════════════════════════════════════════════════════════════
 * ⚠️ CE PROXY NE REDIRIGE RIEN, ET CE N'EST PAS UN OUBLI
 * ════════════════════════════════════════════════════════════════════════
 * L'exemple officiel de Supabase renvoie vers /login quand il n'y a pas
 * d'utilisateur. Ce projet ne le fait pas, pour trois raisons écrites :
 *
 *   1. la documentation de Next.js le dit elle-même — « Always verify
 *      authentication and authorization inside each Server Function rather
 *      than relying on Proxy alone » ;
 *   2. les gardes de `lib/supabase/guards.ts` portent l'invariant
 *      *fail-closed* scellé par `scripts/tests/security-hardening.mts`
 *      (point 15) : chaque garde exportée passe par `shouldSkipGuards()`.
 *      Déplacer la décision d'accès ici la sortirait du fichier qui la
 *      documente et du test qui la surveille ;
 *   3. un `matcher` qui exclut un chemin exclut AUSSI les Server Functions de
 *      ce chemin. Une protection posée ici aurait des trous silencieux.
 *
 * Ce fichier RENOUVELLE. Il ne garde pas.
 *
 * ⚠️ IL NE TOUCHE À AUCUN EN-TÊTE. La CSP et les en-têtes de sécurité restent
 * entièrement définis par `next.config.ts` (zone protégée).
 *
 * ⚠️ IL NE PEUT PAS FAIRE TOMBER LE SITE. Tout est enveloppé : une panne du
 * serveur d'authentification laisse passer la requête telle quelle, et les
 * gardes décideront avec `lireSession()`, qui sait dire « indisponible » sans
 * déconnecter personne. Un proxy qui lèverait rendrait le site entier
 * inaccessible.
 */

import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

import { getSupabaseEnv } from "@/lib/supabase/env";

export async function proxy(request: NextRequest) {
  const env = getSupabaseEnv();
  // Sans configuration Supabase, il n'y a pas de session à renouveler. Le
  // refus d'accès, lui, reste l'affaire des gardes (`shouldSkipGuards`).
  if (!env) {
    return NextResponse.next({ request });
  }

  let reponse = NextResponse.next({ request });

  const supabase = createServerClient(env.url, env.anonKey, {
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll: (aPoser) => {
        for (const { name, value } of aPoser) {
          request.cookies.set(name, value);
        }
        reponse = NextResponse.next({ request });
        for (const { name, value, options } of aPoser) {
          reponse.cookies.set(name, value, options);
        }
      },
    },
  });

  try {
    // ⚠️ RIEN ENTRE LA CRÉATION DU CLIENT ET CET APPEL. La documentation
    // Supabase insiste : « Do not run code between createServerClient and
    // supabase.auth.getClaims() ». Un await intercalé ferait lire la session
    // avant son renouvellement.
    //
    // `getUser()` et non `getSession()` : `getSession()` lit le cookie sans le
    // revalider, et ne renouvelle donc rien. `getClaims()` serait moins
    // coûteux mais exige des clés de signature asymétriques sur le projet —
    // décision reportée, hors de ce lot.
    await supabase.auth.getUser();
  } catch {
    // Panne réseau ou serveur d'authentification injoignable : on ne renouvelle
    // pas, et on ne casse rien. Voir l'en-tête.
  }

  return reponse;
}

/**
 * ⚠️ VALEURS CONSTANTES OBLIGATOIRES : « The matcher values need to be
 * constants so they can be statically analyzed at build-time ».
 *
 * Ce qui est EXCLU : les ressources statiques, qui ne lisent aucune session et
 * dont l'exclusion évite un aller-retour d'authentification par image.
 *
 * Ce qui est INCLUS, délibérément :
 *   • toutes les pages — c'est là que le défaut se manifestait ;
 *   • `/api/**` — une route d'API renouvelle déjà le cookie par elle-même
 *     (mesuré : `Set-Cookie : 1 en-tête(s)`), mais la faire passer ici lui
 *     évite de renouveler à son tour ;
 *   • les chemins portant une Server Function, par construction : exclure un
 *     chemin l'exclurait aussi pour ses Server Functions.
 */
export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|sw\\.js|manifest\\.webmanifest|maplibre/|icons/|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|woff|woff2)$).*)",
  ],
};
