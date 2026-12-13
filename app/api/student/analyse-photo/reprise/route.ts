import { NextResponse } from "next/server";

import { ANALYSE_PHOTO_REPRISE_ELEVE } from "@/lib/security/rules";
import { consumeRateLimit, rateLimitHeaders, refusDeLimite } from "@/lib/security/rate-limit";
import {
  reprendreAnalysesOrphelines,
  transitionsServeurDisponibles,
} from "@/lib/supabase/analyses-photo";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

/**
 * ════════════════════════════════════════════════════════════════════════════
 * PHOTO REPAS IA — REPRISE DES TENTATIVES ORPHELINES (12/12/2026)
 * ════════════════════════════════════════════════════════════════════════════
 * ⚠️ RÉSERVE R-5 DE L'AUDIT INDÉPENDANT FINAL. La reprise n'avait lieu qu'au
 * début d'une NOUVELLE demande d'analyse : un repas resté `running` (serveur
 * interrompu, clôture refusée) restait affiché « en cours » tant que l'élève
 * n'analysait pas un autre repas. « Actualiser » appelle désormais cette
 * route avant de relire la base.
 *
 * ⚠️ CE QU'ELLE FAIT, ET RIEN D'AUTRE : `reprendre_analyses_orphelines_serveur`
 * pour l'élève de la session. Les règles restent en SQL, inchangées :
 *   · seules les tentatives `running` de PLUS DE CINQ MINUTES sont touchées
 *     (âge fixé en SQL, aucun intervalle transmis) ;
 *   · marquée (`appel_emis` vrai) → `uncertain` : le repas reste bloqué ;
 *   · non marquée → `failed` (`appel_non_emis`) : le repas est libéré ;
 *   · `appel_emis` n'est jamais écrit : le plafond technique ne bouge pas.
 *
 * ⚠️ AUCUN APPEL FOURNISSEUR. Cette route n'importe pas le module Anthropic
 * et ne lit aucune clé de fournisseur. Aucun corps n'est lu : l'élève est
 * celui de la session, jamais une valeur reçue.
 *
 * Ordre : identité (session) → élève dérivé → cadence → client serveur
 * disponible → reprise.
 */
export async function POST() {
  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return NextResponse.json({ error: "Service indisponible." }, { status: 503 });
  }

  // L'identité, dérivée — jamais reçue.
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json({ error: "Authentification requise." }, { status: 401 });
  }
  const { data: studentRow } = await supabase
    .from("students")
    .select("id")
    .eq("user_id", user.id)
    .maybeSingle();
  if (!studentRow) {
    return NextResponse.json({ error: "Aucun profil élève." }, { status: 403 });
  }
  const eleveId: string = studentRow.id;

  const decision = await consumeRateLimit(eleveId, ANALYSE_PHOTO_REPRISE_ELEVE);
  if (!decision.allowed) {
    return refusDeLimite(decision, "Trop d'actualisations demandées. Patientez un instant.");
  }

  if (!transitionsServeurDisponibles()) {
    return NextResponse.json({ error: "Service indisponible." }, { status: 503 });
  }

  const reprise = await reprendreAnalysesOrphelines(eleveId);
  if (reprise.etat === "indisponible") {
    // ⚠️ Observable : le détail est déjà journalisé par la couche serveur.
    return NextResponse.json(
      { error: "Service indisponible." },
      { status: 503, headers: rateLimitHeaders(decision) },
    );
  }
  return NextResponse.json(
    { reprises: reprise.traitees },
    { status: 200, headers: rateLimitHeaders(decision) },
  );
}
