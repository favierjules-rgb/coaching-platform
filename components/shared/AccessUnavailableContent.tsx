"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertTriangle, CheckCircle2 } from "lucide-react";

import { PaymentResultCard } from "@/components/shared/PaymentResultCard";
import { createSupabaseBrowserClient } from "@/lib/supabase/browser";

/**
 * Contenu de /acces-indisponible — l'écran d'une PANNE, pas d'un refus
 * d'abonnement. Il ne doit donc rien affirmer sur la formule de l'élève.
 *
 * ════════════════════════════════════════════════════════════════════════
 * ⚠️ CET ÉCRAN ÉTAIT UN CUL-DE-SAC, ET IL L'EST RESTÉ JUSQU'AU 01/12/2026
 * ════════════════════════════════════════════════════════════════════════
 * Trois défauts tenaient l'utilisateur enfermé, et ils se renforçaient :
 *
 *  1. UN RÉESSAI QUI NE VÉRIFIAIT RIEN. `router.refresh()` rejouait le rendu
 *     de /acces-indisponible — une page qui, à l'époque, ne posait AUCUNE
 *     question au serveur. Le bouton tournait et réaffichait le même mur.
 *     La page relit désormais la session ; le réessai a enfin un objet.
 *
 *  2. UN RETOUR VISUEL MENSONGER. Le bouton se rallumait au bout d'un
 *     minuteur aveugle de 4 000 ms, que la vérification ait réussi, échoué
 *     ou jamais eu lieu. L'attente suit maintenant la vraie transition
 *     serveur, et un échec est DIT.
 *
 *  3. AUCUNE ISSUE. Le seul lien pointait vers /profil, que la même garde
 *     renvoyait aussitôt ici : une boucle. L'issue va maintenant vers
 *     /connexion, et elle efface d'abord la session LOCALE — sans quoi un
 *     cookie que le serveur ne sait plus lire pourrait laisser l'utilisateur
 *     exactement où il était.
 *
 * ⚠️ LA DÉCONNEXION EST `scope: "local"`, ET CE N'EST PAS UN DÉTAIL. Une
 * déconnexion globale part sur le réseau — justement ce qui est en panne —
 * et invaliderait au passage la session sur les AUTRES appareils de l'élève
 * à cause d'un incident sur celui-ci. La locale efface le stockage du
 * navigateur, et c'est tout ce dont on a besoin pour repartir du formulaire.
 */
interface AccessUnavailableContentProps {
  /**
   * `panne` : la lecture a échoué, l'écran dit l'incident.
   * `retabli` : la lecture repasse — on le dit, et on laisse PARTIR d'un
   * geste. ⚠️ ON NE REDIRIGE PAS AUTOMATIQUEMENT : entre cet écran et une
   * garde encore instable, une redirection automatique ferait l'aller-retour
   * à l'écran de l'utilisateur. Un clic vaut mieux qu'un clignotement.
   */
  etat?: "panne" | "retabli";
  /** Où repartir quand c'est rétabli. Décidé côté serveur, par le rôle lu. */
  destination?: string;
}

export function AccessUnavailableContent({
  etat = "panne",
  destination = "/connexion",
}: AccessUnavailableContentProps) {
  const router = useRouter();
  const [enCours, demarrerVerification] = useTransition();
  const [tentatives, setTentatives] = useState(0);
  const [deconnexionEnCours, setDeconnexionEnCours] = useState(false);

  function handleReessayer() {
    setTentatives((n) => n + 1);
    demarrerVerification(() => {
      router.refresh();
    });
  }

  async function handleRetourConnexion() {
    setDeconnexionEnCours(true);
    try {
      // ⚠️ LE CLIENT PEUT ÊTRE `null` : `createSupabaseBrowserClient` rend
      // `null` quand les variables d'environnement manquent. Pas de session
      // à effacer dans ce cas — on navigue, simplement.
      await createSupabaseBrowserClient()?.auth.signOut({ scope: "local" });
    } catch {
      // ⚠️ UN ÉCHEC DE DÉCONNEXION NE DOIT PAS RETENIR L'UTILISATEUR. C'est
      // tout l'objet de cet écran : il s'affiche parce que quelque chose ne
      // répond pas. On navigue quand même — le formulaire de connexion
      // écrasera de toute façon la session au prochain succès.
    }
    router.push("/connexion");
  }

  // L'échec n'est affiché qu'APRÈS une tentative réellement terminée, et
  // seulement si l'écran est encore celui de la panne. Mesuré sur la
  // transition, pas sur un délai.
  const echecVisible = etat === "panne" && tentatives > 0 && !enCours;

  if (etat === "retabli") {
    return (
      <PaymentResultCard
        icon={CheckCircle2}
        title="Accès rétabli"
        message="Vos droits d'accès ont bien été vérifiés. Vous pouvez reprendre où vous en étiez."
      >
        <Link
          href={destination}
          className="border border-primary bg-primary px-4 py-3 text-center text-xs font-bold uppercase tracking-widest text-primary-foreground transition-colors hover:bg-primary-hover"
        >
          Revenir à l&apos;application
        </Link>
      </PaymentResultCard>
    );
  }

  return (
    <PaymentResultCard
      icon={AlertTriangle}
      iconTone="amber"
      title="Accès momentanément indisponible"
      message="Vos droits d'accès n'ont pas pu être vérifiés à l'instant. Ce n'est pas lié à votre abonnement : il s'agit d'un incident technique de notre côté. Réessayez dans un instant."
    >
      <button
        type="button"
        onClick={handleReessayer}
        disabled={enCours}
        className="border border-primary bg-primary px-4 py-3 text-center text-xs font-bold uppercase tracking-widest text-primary-foreground transition-colors hover:bg-primary-hover disabled:cursor-not-allowed disabled:opacity-40"
      >
        {enCours ? "Vérification en cours…" : "Réessayer"}
      </button>

      {echecVisible ? (
        <p role="status" className="text-xs leading-relaxed text-amber-400" data-etat="reessai-echoue">
          La vérification a de nouveau échoué ({tentatives} tentative
          {tentatives > 1 ? "s" : ""}). Vous pouvez revenir à la connexion.
        </p>
      ) : null}

      <button
        type="button"
        onClick={() => void handleRetourConnexion()}
        disabled={deconnexionEnCours}
        className="border border-border px-4 py-3 text-center text-xs uppercase tracking-widest text-muted-foreground transition-colors hover:border-primary hover:text-primary disabled:cursor-not-allowed disabled:opacity-40"
      >
        {deconnexionEnCours ? "Retour à la connexion…" : "Revenir à la connexion"}
      </button>

      <p className="text-xs leading-relaxed text-muted-foreground">
        Si le problème persiste, prévenez votre coach : l&apos;incident est journalisé de notre côté.
      </p>
    </PaymentResultCard>
  );
}
