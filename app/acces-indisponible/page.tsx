import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { AccessUnavailableContent } from "@/components/shared/AccessUnavailableContent";
import { lireRoleCourant } from "@/lib/supabase/auth";
import { isSupabaseConfigured } from "@/lib/supabase/env";

export const metadata: Metadata = {
  title: "Accès momentanément indisponible — Seth Préparation Physique",
};

/**
 * ⚠️ RENDU DYNAMIQUE OBLIGATOIRE, ET C'EST LE CŒUR DU CORRECTIF.
 *
 * Cette page était STATIQUE : elle ne posait aucune question au serveur.
 * « Réessayer » appelait `router.refresh()`, qui rejouait donc le rendu d'un
 * écran incapable de changer d'avis. Le bouton tournait, le mur restait.
 *
 * Sans `force-dynamic`, le même piège reviendrait au premier cache.
 */
export const dynamic = "force-dynamic";

/**
 * ════════════════════════════════════════════════════════════════════════
 * L'ÉCRAN DE PANNE RELIT LA SESSION, ET N'ENFERME PLUS PERSONNE
 * ════════════════════════════════════════════════════════════════════════
 * Les quatre lectures possibles, et ce qu'on en fait :
 *
 *   · `absente` / `expiree`     → /connexion. Il n'y a rien à réparer : la
 *     reconnexion EST la réponse. ⚠️ C'est exactement le cas qui enfermait
 *     les utilisateurs avant le 01/12/2026 — une session manquante était
 *     classée « panne » (voir lib/supabase/etat-session.ts), et cet écran
 *     ne menait nulle part.
 *   · `connu` / `sans_profil`   → la lecture repasse : on affiche « rétabli »
 *     et on laisse repartir d'un geste.
 *   · `indisponible`            → la panne est réelle : on affiche le mur,
 *     avec un réessai qui vérifie vraiment et une issue qui fonctionne.
 *
 * ⚠️ AUCUNE REDIRECTION VERS UNE PAGE GARDÉE, JAMAIS. Toute destination
 * gardée renverrait ici par la garde elle-même : c'est la boucle qu'on
 * vient de fermer (l'ancien lien « Retour à mon profil » la faisait).
 * /connexion est la seule destination sûre, et elle l'est pour une raison
 * vérifiable : `redirectAuthenticatedAwayFromLogin` ne chasse du formulaire
 * que la lecture `connu`, donc une lecture en panne y reste atteignable.
 *
 * ⚠️ ET ON NE REDIRIGE PAS LE CAS RÉTABLI. Une redirection automatique vers
 * une garde encore instable ferait l'aller-retour sous les yeux de
 * l'utilisateur. Un clic est préférable à un clignotement.
 */
export default async function AccesIndisponiblePage() {
  if (!isSupabaseConfigured()) {
    return <AccessUnavailableContent />;
  }

  const lecture = await lireRoleCourant();

  switch (lecture.etat) {
    case "absente":
    case "expiree":
      redirect("/connexion");
    case "connu":
      return (
        <AccessUnavailableContent
          etat="retabli"
          destination={lecture.role === "student" ? "/dashboard" : "/admin"}
        />
      );
    case "sans_profil":
      return <AccessUnavailableContent etat="retabli" destination="/onboarding" />;
    case "indisponible":
      return <AccessUnavailableContent />;
    default: {
      const jamais: never = lecture;
      return jamais;
    }
  }
}
