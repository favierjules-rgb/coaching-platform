"use client";

import { useState, type ReactNode } from "react";
import { usePathname } from "next/navigation";
import { Menu } from "lucide-react";

import { Logo } from "@/components/ui/Logo";
import { BarreNavigationEleve } from "@/components/student/BarreNavigationEleve";
import { StudentSidebar } from "@/components/student/StudentSidebar";
import { barreNavigationAffichee } from "@/lib/student-shell-nav";

/**
 * ESPACE RÉSERVÉ SOUS LE CONTENU pour la barre du bas (< 1024 px).
 *
 * ⚠️ UN BLOC EN FIN DE `main`, PAS UNE MARGE MODIFIÉE : la chaîne de classes
 * du `main` reste celle d'origine, caractère pour caractère (E28 de
 * `pwa-echelle-affichage.mts` la lit littéralement). Hauteur = hauteur utile
 * de la barre (4,125rem, 66 px depuis le 01/12/2026) + safe-area du bas ; s'y ajoute la marge d'origine du `main`
 * (`max(1.5rem, safe-area)`), qui sépare toujours le dernier élément de la
 * barre. Mesuré dans Chromium par `barre-navigation-eleve-render.mts`
 * (R4, R6) : le dernier élément reste au-dessus de la barre, safe area de
 * 0 et de 34 px.
 */
const ESPACE_BARRE = "h-[calc(4.125rem+env(safe-area-inset-bottom))] lg:hidden";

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
  const avecBarre = barreNavigationAffichee(usePathname());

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

        {/*
          `surface-principale-eleve` — LE PINCEMENT EST RETIRÉ ICI, ET NULLE
          PART AILLEURS. La règle vit dans app/globals.css ; cette classe ne
          fait que la poser sur le bon nœud. Restriction d'accessibilité
          validée explicitement par Jules le 01/12/2026 pour cette seule
          surface : le zoom accidentel à deux doigts rendait l'application
          inutilisable sur téléphone.

          ⚠️ POURQUOI SUR CE `main` ET PAS SUR LA RACINE DE LA COQUILLE.
          Le tiroir mobile et la barre collante sont des FRÈRES de ce nœud,
          pas des descendants : ils gardent donc le pincement. C'est voulu —
          la demande portait sur la zone de contenu, et restreindre moins est
          préférable quand la mesure sur appareil n'est pas encore faite.

          ⚠️ ET POURQUOI `pan-x` EST OBLIGATOIRE, PAS SEULEMENT `pan-y`.
          Les comportements autorisés sont l'INTERSECTION des valeurs
          rencontrées de l'élément touché jusqu'au document (W3C Pointer
          Events). `.rail-seance` et le carrousel nutrition sont des
          descendants de ce nœud et déclarent `pan-x pan-y` : un ancêtre
          réduit à `pan-y` ramènerait leur intersection à `pan-y` et tuerait
          le rail horizontal de la séance.

          ⚠️ CE NŒUD N'EST PAS LE CONTENEUR QUI DÉFILE. Mesuré pendant ce
          chantier : `document.scrollingElement` est `html`, et ce `main` ne
          défile jamais malgré son `overflow-y-auto`. La règle n'autorise donc
          pas le défilement, elle s'abstient de l'interdire — et les quatre
          écouteurs de `TirerPourActualiser`, tous passifs, continuent de lire
          le même geste.

          ⚠️ LES VISIONNEUSES PHOTO ET PDF NE SONT PAS CONCERNÉES, et ce
          n'est pas une chance : `MediaModal` sort par un portail vers
          `document.body`, donc `FileViewerModal` et `VideoPlayerModal` ne
          sont PAS des descendants de ce nœud. C'est la seule façon qui
          marche — la norme dit qu'un descendant ne peut pas réautoriser ce
          qu'un ancêtre interdit, donc préserver ce zoom par imbrication
          serait impossible.
        */}
        <main className="surface-principale-eleve flex-1 overflow-y-auto px-4 py-6 pb-[max(1.5rem,env(safe-area-inset-bottom))] sm:px-6 sm:py-8 lg:px-10 lg:py-10">
          <div className="mx-auto w-full max-w-5xl">{children}</div>
          {avecBarre && <div aria-hidden="true" data-espace-barre-navigation="" className={ESPACE_BARRE} />}
        </main>
      </div>

      {/* Barre du bas : < 1024 px, hors séance ouverte et plan alimentaire. */}
      <BarreNavigationEleve />
    </div>
  );
}
