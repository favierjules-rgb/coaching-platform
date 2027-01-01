/**
 * DÉCLENCHEMENT DE LA DÉTECTION DES RECORDS (lot R5) — après l'enregistrement.
 *
 * ⚠️ APPELÉ PAR LES DEUX ROUTES DE RETOUR, ET PAR ELLES SEULES, une fois
 * `saveWorkoutFeedback` réussi :
 *   · toutes deux avec le client d'administration (`createSupabaseAdminClient`,
 *     « server-only ») : la fonction SQL est réservée à `service_role` ;
 *   · route élève : l'élève est imposé par la session ;
 *   · route présentielle : les droits du coach sont vérifiés AVANT la
 *     sauvegarde (`requireStaffForStudent`), puis par la RLS pendant la
 *     sauvegarde, faite avec le client DU COACH.
 *
 * La détection lit les séries ENREGISTRÉES dans la base, jamais un payload.
 * Elle est idempotente : une nouvelle synchronisation du même retour ne crée
 * rien de plus. Un échec ne fait JAMAIS échouer l'enregistrement : le retour
 * est déjà en base, et une prochaine synchronisation relancera la détection.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import type { Database } from "@/types/supabase";

type Client = SupabaseClient<Database>;

export interface RecordDetecte {
  readonly id: string;
  readonly exercise_library_id: string;
  readonly type_record: "1rm" | "5rm";
  readonly charge_kg: number;
  readonly unite_charge: "totale" | "par_haltere";
  readonly realise_le: string;
  readonly set_number: number;
}

export type ResultatDetection =
  | {
      readonly etat: "ok";
      readonly crees: readonly RecordDetecte[];
      readonly annules: readonly { readonly id: string; readonly remplace_id: string }[];
    }
  | { readonly etat: "introuvable" | "retour-non-termine" }
  | { readonly etat: "indisponible"; readonly message: string };

const CODES_FONCTION_ABSENTE = ["PGRST202", "42883"] as const;

export async function detecterRecordsApresRetour(
  client: Client | null,
  workoutFeedbackId: string,
): Promise<ResultatDetection> {
  if (!client) return { etat: "indisponible", message: "Client serveur indisponible." };
  try {
    const { data, error } = await client.rpc("detecter_records_retour", { p_workout_feedback_id: workoutFeedbackId });
    if (error) {
      if ((CODES_FONCTION_ABSENTE as readonly string[]).includes(error.code ?? "")) {
        return { etat: "indisponible", message: "La détection des records n'est pas encore activée sur ce serveur." };
      }
      return { etat: "indisponible", message: "La détection des records n'a pas abouti." };
    }
    const resultat = data as { etat?: string; crees?: RecordDetecte[]; annules?: { id: string; remplace_id: string }[] } | null;
    if (resultat?.etat === "ok") {
      return { etat: "ok", crees: resultat.crees ?? [], annules: resultat.annules ?? [] };
    }
    if (resultat?.etat === "introuvable" || resultat?.etat === "retour-non-termine") return { etat: resultat.etat };
    return { etat: "indisponible", message: "Réponse de détection illisible." };
  } catch {
    return { etat: "indisponible", message: "La détection des records n'a pas abouti." };
  }
}
