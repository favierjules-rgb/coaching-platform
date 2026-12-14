import type { SupabaseClient } from "@supabase/supabase-js";

import type { Database } from "@/types/supabase";

/**
 * ════════════════════════════════════════════════════════════════════════════
 * PHOTO IA — LOT 2 : LECTURES ET MODIFICATION DE L'ACCÈS (côté navigateur)
 * ════════════════════════════════════════════════════════════════════════════
 * Ce module ne PROTÈGE rien : il affiche. La protection réelle est en base
 * (`ouvrir_analyse_photo` rend `non_autorise`) et dans la route d'analyse
 * (403 avant la cadence). Il sert à masquer le bouton de l'élève et à
 * alimenter la case « Accès Photo IA » de la liste des élèves du coach.
 *
 * ⚠️ FERMÉ PAR DÉFAUT. Toute lecture ratée, toute valeur inattendue et toute
 * absence de ligne valent « non autorisé » : le bouton disparaît, la case est
 * décochée — jamais l'inverse.
 *
 * Les lectures passent par la RLS de `photo_ia_autorisations` (migration
 * 20261214100000) : l'élève ne voit que sa ligne, le staff son périmètre
 * (`student_ids_portee()`). L'écriture passe par `definir_acces_photo_ia`, la
 * seule voie : aucun rôle client n'a de droit d'écriture sur la table.
 */
type TypedSupabaseClient = SupabaseClient<Database>;

/** Résultats possibles de `definir_acces_photo_ia`. Liste NOMMÉE, épuisée au compilateur. */
export type ResultatDefinitionAcces = "enregistre" | "non_autorise" | "programme_seul" | "parametre_invalide";

const RESULTATS = {
  enregistre: true,
  non_autorise: true,
  programme_seul: true,
  parametre_invalide: true,
} satisfies Record<ResultatDefinitionAcces, true>;

export function estResultatDefinitionAcces(valeur: unknown): valeur is ResultatDefinitionAcces {
  return typeof valeur === "string" && Object.prototype.hasOwnProperty.call(RESULTATS, valeur);
}

/** Message destiné au coach. Aucun détail technique, aucun identifiant. */
export function messageDefinitionAcces(resultat: ResultatDefinitionAcces | "indisponible"): string {
  switch (resultat) {
    case "enregistre":
      return "Accès Photo IA mis à jour.";
    case "non_autorise":
      return "Vous ne pouvez pas modifier l'accès Photo IA de cet élève.";
    case "programme_seul":
      return "Photo IA est réservée aux élèves en coaching.";
    case "parametre_invalide":
    case "indisponible":
      return "L'accès Photo IA n'a pas pu être mis à jour. Réessayez.";
    default: {
      const jamais: never = resultat;
      return jamais;
    }
  }
}

/**
 * L'élève connecté a-t-il accès à Photo IA ? Pour l'affichage seulement.
 *
 * ⚠️ DEUX LECTURES, SOUS LA RLS. La ligne `students` de l'élève (sa propre
 * ligne, policy `Students can read own student row`) donne `access_type` ; la
 * table d'autorisations donne sa ligne. Les deux doivent dire oui.
 */
export async function lireAccesPhotoIaEleve(supabase: TypedSupabaseClient): Promise<boolean> {
  const { data: session } = await supabase.auth.getUser();
  const userId = session?.user?.id;
  if (!userId) return false;
  const { data: eleve, error: erreurEleve } = await supabase
    .from("students")
    .select("id, access_type")
    .eq("user_id", userId)
    .maybeSingle();
  if (erreurEleve || !eleve || eleve.access_type !== "coaching") return false;
  const { data: ligne, error } = await supabase
    .from("photo_ia_autorisations")
    .select("autorise")
    .eq("student_id", eleve.id)
    .maybeSingle();
  if (error || !ligne) return false;
  return (ligne as { autorise?: unknown }).autorise === true;
}

/**
 * L'état de la case pour chaque élève demandé. Un élève sans ligne vaut
 * `false` (D-2). Rend `null` si la lecture a échoué : l'écran n'affiche alors
 * aucune case modifiable plutôt qu'un état faux.
 */
export async function lireAccesPhotoIaParEleve(
  supabase: TypedSupabaseClient,
  studentIds: readonly string[],
): Promise<ReadonlyMap<string, boolean> | null> {
  const etat = new Map<string, boolean>(studentIds.map((id) => [id, false]));
  if (studentIds.length === 0) return etat;
  const { data, error } = await supabase
    .from("photo_ia_autorisations")
    .select("student_id, autorise")
    .in("student_id", [...studentIds]);
  if (error) return null;
  for (const ligne of (data ?? []) as unknown as { student_id: unknown; autorise: unknown }[]) {
    if (typeof ligne.student_id === "string" && etat.has(ligne.student_id)) {
      etat.set(ligne.student_id, ligne.autorise === true);
    }
  }
  return etat;
}

/** Active ou désactive l'accès. La décision appartient à la base, pas à l'écran. */
export async function definirAccesPhotoIa(
  supabase: TypedSupabaseClient,
  studentId: string,
  autorise: boolean,
): Promise<ResultatDefinitionAcces | "indisponible"> {
  const { data, error } = await supabase.rpc("definir_acces_photo_ia", {
    p_student_id: studentId,
    p_autorise: autorise,
  });
  if (error) return "indisponible";
  return estResultatDefinitionAcces(data) ? data : "indisponible";
}
