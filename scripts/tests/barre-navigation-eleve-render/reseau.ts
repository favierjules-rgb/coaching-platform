/**
 * Substitut de `@/lib/supabase/browser` : aucun client. Les hooks d'accès
 * sont eux-mêmes substitués (`acces.ts`) ; ce module couvre les autres
 * lecteurs éventuels de la coquille (menu burger, déconnexion).
 */
export function createSupabaseBrowserClient() {
  return null;
}
