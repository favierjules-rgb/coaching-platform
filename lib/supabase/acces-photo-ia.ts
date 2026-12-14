import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import type { Database } from "@/types/supabase";

/**
 * ════════════════════════════════════════════════════════════════════════════
 * PHOTO IA — LOT 2 : L'ÉLÈVE PEUT-IL LANCER UNE ANALYSE ? (côté serveur)
 * ════════════════════════════════════════════════════════════════════════════
 * Seule source : `photo_ia_autorisee(p_student_id)`, réservée à `service_role`
 * (migration 20261214100000_photo_ia_autorisations.sql). Elle rend vrai si et
 * seulement si une ligne `autorise = true` existe ET que l'élève est en
 * coaching (décisions D-2 et D-4).
 *
 * ⚠️ FERMÉ PAR DÉFAUT, EN TROIS ÉTATS. Une erreur de lecture n'est jamais lue
 * comme « autorisé » : elle rend `indisponible`, que la route traduit en 503
 * AVANT la cadence, la reprise, l'ouverture et le marquage.
 *
 * ⚠️ L'ÉLÈVE EST CELUI QUE LA ROUTE A DÉRIVÉ DE LA SESSION, jamais une valeur
 * du corps de la requête.
 */
export type AccesPhotoIa = "autorise" | "refuse" | "indisponible";

type ClientServeur = Pick<SupabaseClient<Database>, "rpc">;

export async function lireAccesPhotoIa(
  studentId: string,
  /** Injectable pour les tests : aucun test n'atteint une vraie base. */
  client: ClientServeur | null = createSupabaseAdminClient(),
): Promise<AccesPhotoIa> {
  if (!client) return "indisponible";
  const { data, error } = await client.rpc("photo_ia_autorisee", { p_student_id: studentId });
  if (error) {
    // ⚠️ Le code d'erreur seulement : ni l'identifiant, ni le message brut.
    console.error(`[AnalysePhoto] lecture de l'autorisation impossible : ${error.code ?? "erreur"}`);
    return "indisponible";
  }
  // ⚠️ `true` STRICT : une valeur inattendue n'autorise rien.
  if (data === true) return "autorise";
  if (data === false) return "refuse";
  return "indisponible";
}
