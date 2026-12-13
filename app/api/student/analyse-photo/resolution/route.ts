import { NextResponse } from "next/server";

import { lireCorpsJsonBorne } from "@/lib/api/lire-corps-borne";
import { resolutionIncertainePayloadSchema } from "@/lib/api/schemas/analyse-photo";
import { ANALYSE_PHOTO_RESOLUTION_ELEVE } from "@/lib/security/rules";
import { consumeRateLimit, rateLimitHeaders, refusDeLimite } from "@/lib/security/rate-limit";
import {
  resoudreAnalyseIncertaine,
  transitionsServeurDisponibles,
} from "@/lib/supabase/analyses-photo";
import { createSupabaseServerClient } from "@/lib/supabase/server";

/**
 * ════════════════════════════════════════════════════════════════════════════
 * PHOTO REPAS IA — VÉRIFICATION D'UNE TENTATIVE INCERTAINE (12/12/2026)
 * ════════════════════════════════════════════════════════════════════════════
 * ⚠️ DÉCISION DÉFINITIVE : un étudiant ne peut jamais transformer lui-même une
 * tentative `uncertain` en `failed`. Cette route ne lui en donne pas le
 * pouvoir : elle DEMANDE à la base de résoudre la tentative, et la base ne la
 * passe à `failed` que sur preuve que l'appel n'est pas parti
 * (`appel_emis = false`). Sinon, rien ne change.
 *
 * ⚠️ AUCUN APPEL FOURNISSEUR. Cette route n'importe ni ne joint le module
 * Anthropic ; elle ne lit aucune clé de fournisseur.
 *
 * Ordre des contrôles : identité (session) → élève dérivé → corps borné et
 * strict → cadence → client serveur disponible → résolution. L'élève transmis
 * à la base est celui de la session, jamais une valeur du corps.
 */

/** Un uuid dans un objet JSON : quelques dizaines d'octets suffisent. */
const MAX_BODY_BYTES = 1024;

export async function POST(request: Request) {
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

  // Le corps : lu sous borne réelle (pas sur `content-length`), JSON, strict.
  const brut = await lireCorpsJsonBorne(request, MAX_BODY_BYTES);
  if (brut === "trop_volumineux") {
    return NextResponse.json({ error: "Corps de requête invalide." }, { status: 413 });
  }
  if (brut === "illisible") {
    return NextResponse.json({ error: "Corps de requête invalide." }, { status: 400 });
  }
  const verdictSchema = resolutionIncertainePayloadSchema.safeParse(brut);
  if (!verdictSchema.success) {
    return NextResponse.json({ error: "Corps de requête invalide." }, { status: 400 });
  }

  const decision = await consumeRateLimit(eleveId, ANALYSE_PHOTO_RESOLUTION_ELEVE);
  if (!decision.allowed) {
    return refusDeLimite(decision, "Trop de vérifications demandées. Patientez un instant.");
  }

  if (!transitionsServeurDisponibles()) {
    return NextResponse.json({ error: "Service indisponible." }, { status: 503 });
  }

  const verdict = await resoudreAnalyseIncertaine(eleveId, verdictSchema.data.analyseId);
  if (verdict === "indisponible") {
    return NextResponse.json(
      { error: "Service indisponible." },
      { status: 503, headers: rateLimitHeaders(decision) },
    );
  }
  return NextResponse.json(
    { verdict },
    { status: verdict === "introuvable" ? 404 : 200, headers: rateLimitHeaders(decision) },
  );
}
