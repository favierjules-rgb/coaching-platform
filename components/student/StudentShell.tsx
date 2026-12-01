"use client";

import { useState, type ReactNode } from "react";
import { Menu } from "lucide-react";

import { Logo } from "@/components/ui/Logo";
import { StudentSidebar } from "@/components/student/StudentSidebar";

/**
 * Coquille de l'espace élève — refonte visuelle feat/student-training-apple-ui
 * (aucun changement de navigation ni de permissions) :
 * - contenu principal RECENTRÉ dans une colonne à largeur maximale cohérente
 *   sur grand écran, padding réduit sur téléphone (pas d'espace perdu) ;
 * - barre mobile collante avec léger flou (une seule surface translucide,
 *   lisible et peu coûteuse), zone tactile du menu ≥ 44 px ;
 * - safe-areas iOS respectées (encoche et bas d'écran) pour ne jamais masquer
 *   un bouton de validation derrière la barre système.
 */
export function StudentShell({ children }: { children: ReactNode }) {
  const [sideOpen, setSideOpen] = useState(false);

  return (
    <div className="flex min-h-screen bg-background">
      <div className="hidden lg:flex">
        <StudentSidebar />
      </div>

      {/*
        `data-tiroir-ouvert` : ce tiroir n'est pas une modale au sens ARIA (ni
        `role="dialog"`, ni `aria-modal`), et `TirerPourActualiser` a besoin de
        savoir qu'un écran est posé par-dessus pour ne pas armer son geste à
        travers lui. Marqueur de DONNÉE, pas de style : il ne dépend d'aucune
        classe utilitaire susceptible de changer.
      */}
      {sideOpen && (
        <div data-tiroir-ouvert="true" className="fixed inset-0 z-50 flex lg:hidden">
          {/*
            ⚠️ AUCUNE LARGEUR ICI, ET C'EST LA CORRECTION DU 01/12/2026.
            Cette enveloppe portait `w-64` (256 px) alors que `StudentSidebar`
            fait `w-60` (240 px) : seize pixels d'enveloppe TRANSPARENTE
            restaient donc à droite du menu, laissant voir la page NON
            assombrie, puisque le voile `bg-black/60` ne commence qu'après
            l'enveloppe (`flex-1`). Sur le thème sombre du projet, cette
            colonne non voilée laissait transparaître le bandeau (`bg-card`,
            #121212) et le bord des cartes : d'où la bande verticale grisâtre
            le long du menu.

            Mesuré au gabarit iPhone 15 : bord du menu à x=240, voile à x=256,
            soit 16 px ; après correction, les deux sont à 240 et l'écart est
            nul.

            Sans largeur propre, l'enveloppe se dimensionne sur son contenu :
            elle suivra désormais le menu quelle que soit sa largeur, et les
            deux valeurs ne peuvent plus diverger. `shrink-0` l'empêche d'être
            comprimée par le voile, qui est en `flex-1`.
          */}
          <div className="h-full shrink-0">
            <StudentSidebar mobile onNavigate={() => setSideOpen(false)} />
          </div>
          <div
            className="flex-1 bg-black/60"
            onClick={() => setSideOpen(false)}
          />
        </div>
      )}

      <div className="flex min-w-0 flex-1 flex-col">
        <div className="sticky top-0 z-40 flex h-14 items-center gap-2 border-b border-border/80 bg-card/90 px-3 pt-[env(safe-area-inset-top)] backdrop-blur supports-[backdrop-filter]:bg-card/75 lg:hidden">
          <button
            type="button"
            onClick={() => setSideOpen(true)}
            aria-label="Ouvrir le menu"
            className="pressable inline-flex min-h-11 min-w-11 items-center justify-center rounded-control text-foreground transition-colors hover:bg-foreground/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
          >
            <Menu size={20} />
          </button>
          <Logo />
        </div>

        <main className="flex-1 overflow-y-auto px-4 py-6 pb-[max(1.5rem,env(safe-area-inset-bottom))] sm:px-6 sm:py-8 lg:px-10 lg:py-10">
          <div className="mx-auto w-full max-w-5xl">{children}</div>
        </main>
      </div>
    </div>
  );
}
