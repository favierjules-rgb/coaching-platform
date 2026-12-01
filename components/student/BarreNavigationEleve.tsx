"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useId, useRef, useState, type KeyboardEvent, type MouseEvent } from "react";
import {
  Apple,
  CalendarDays,
  Dumbbell,
  FileText,
  LayoutDashboard,
  Lock,
  MoreHorizontal,
  TrendingUp,
  User,
  type LucideIcon,
} from "lucide-react";

import { useSupabaseAccessType } from "@/hooks/useSupabaseAccessType";
import { useSupabaseMyAccess } from "@/hooks/useSupabaseMyAccess";
import { fenetreReelle, naviguerParDocumentSiHorsLigne } from "@/lib/pwa/navigation-document";
import {
  barreNavigationAffichee,
  isStudentRouteActive,
  navigationVisible,
  plusActif,
  rubriquesPayantesVerrouillees,
  type IdEntreeBarre,
  type IdEntreePlus,
} from "@/lib/student-shell-nav";

/**
 * BARRE DE NAVIGATION INFÉRIEURE — espace élève, sous 1024 px.
 *
 * Décisions de Jules (01/12/2026) :
 *   - cinq icônes SANS libellé permanent, puis « Plus » (Rendez-vous, Profil) ;
 *   - compte « programme_seul » : Entraînement, puis Plus → Profil ;
 *   - cadenas sur les rubriques payantes quand l'abonnement ne donne plus
 *     accès, comme le menu burger (qui reste inchangé et reste la référence) ;
 *   - masquée dans une séance ouverte et dans un plan alimentaire ouvert
 *     (règle pure : `raisonMasquageBarre`, `lib/student-shell-nav.ts`).
 *
 * Montée UNE fois dans `StudentShell` : seule la coquille élève la rend, donc
 * elle n'existe ni dans l'espace coach ni dans l'administration
 * (`AdminShell`), par construction et sans condition à maintenir.
 *
 * ⚠️ AUCUN `data-guide` ici : la visite guidée vise les liens du menu burger,
 * et une deuxième ancre identique décalerait ses étapes (elle compte les
 * occurrences, voir `GuideDecouverte`).
 *
 * DIMENSIONS (01/12/2026, demande de Jules : barre plus haute) :
 *   - hauteur utile 4,125rem = 66 px, contre 56 px (`h-14`) : +17,9 % ;
 *   - zones tactiles 52 px (`min-h-13 min-w-13`), contre 44 px ;
 *   - icônes (22 px), ordre et répartition horizontale inchangés ;
 *   - menu « Plus » relevé d'autant (4,625rem = barre + 1 px de bordure +
 *     7 px d'écart, l'écart d'origine), comportement inchangé ;
 *   - l'espace réservé sous le contenu suit (`ESPACE_BARRE`, StudentShell).
 *
 * ⚠️ Aucune animation au changement d'onglet (geste trop fréquent, skills
 * `emil-design-eng`/`apple-design`). Seul le menu « Plus » apparaît, depuis
 * son bouton (`.menu-plus-eleve`, 160 ms, retirée sous reduced-motion).
 */

const ICONES_BARRE = {
  dashboard: LayoutDashboard,
  entrainement: Dumbbell,
  nutrition: Apple,
  progression: TrendingUp,
  documents: FileText,
} as const satisfies Record<IdEntreeBarre, LucideIcon>;

const ICONES_PLUS = {
  "rendez-vous": CalendarDays,
  profil: User,
} as const satisfies Record<IdEntreePlus, LucideIcon>;

const LIBELLE_VERROU = "accès verrouillé — abonnement requis";

export function BarreNavigationEleve() {
  const pathname = usePathname();
  const acces = useSupabaseMyAccess();
  const typeAcces = useSupabaseAccessType();
  // Le menu mémorise la page sur laquelle il a été ouvert : il est fermé dès
  // que la page change (lien suivi, retour arrière…), sans effet à synchroniser.
  const [ouvertSur, setOuvertSur] = useState<string | null>(null);
  const menuOuvert = ouvertSur !== null && ouvertSur === pathname;
  const setMenuOuvert = useCallback((ouvert: boolean) => setOuvertSur(ouvert ? pathname : null), [pathname]);
  const boutonPlus = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const idMenu = useId();

  const verrouille = rubriquesPayantesVerrouillees(typeAcces, acces);
  const { barre, plus } = navigationVisible(typeAcces);
  const affichee = barreNavigationAffichee(pathname);

  const fermerMenu = useCallback(
    (rendreLeFocus: boolean) => {
      setMenuOuvert(false);
      if (rendreLeFocus) boutonPlus.current?.focus();
    },
    [setMenuOuvert],
  );

  // Menu ouvert : focus sur la première entrée, fermeture par Échap ou par
  // un appui en dehors du menu et du bouton.
  useEffect(() => {
    if (!menuOuvert) return;
    menu.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
    const surAppui = (evenement: PointerEvent) => {
      const cible = evenement.target as Node | null;
      if (cible && (menu.current?.contains(cible) || boutonPlus.current?.contains(cible))) return;
      setMenuOuvert(false);
    };
    const surTouche = (evenement: globalThis.KeyboardEvent) => {
      if (evenement.key === "Escape") fermerMenu(true);
    };
    document.addEventListener("pointerdown", surAppui);
    document.addEventListener("keydown", surTouche);
    return () => {
      document.removeEventListener("pointerdown", surAppui);
      document.removeEventListener("keydown", surTouche);
    };
  }, [menuOuvert, fermerMenu, setMenuOuvert]);

  if (!affichee) return null;

  const suivreLien = (href: string, evenement: MouseEvent<HTMLAnchorElement>) => {
    // Hors ligne : rechargement du document, comme dans le menu burger.
    naviguerParDocumentSiHorsLigne(href, evenement, fenetreReelle());
  };

  // Flèches haut/bas entre les entrées du menu (motif ARIA « menu »).
  const naviguerAuClavier = (evenement: KeyboardEvent<HTMLDivElement>) => {
    if (evenement.key !== "ArrowDown" && evenement.key !== "ArrowUp") return;
    evenement.preventDefault();
    const entrees = Array.from(menu.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? []);
    const rang = entrees.indexOf(document.activeElement as HTMLElement);
    const suivant = evenement.key === "ArrowDown" ? rang + 1 : rang - 1;
    entrees[(suivant + entrees.length) % entrees.length]?.focus();
  };

  const plusEstActif = plusActif(pathname, plus);

  return (
    <>
      {menuOuvert && (
        /*
          `data-tiroir-ouvert` : comme le tiroir du menu burger, ce menu n'est
          pas une modale ARIA ; le marqueur dit à `TirerPourActualiser` de ne
          pas armer son geste à travers lui.
        */
        <div
          ref={menu}
          id={idMenu}
          role="menu"
          aria-label="Plus de rubriques"
          data-tiroir-ouvert="true"
          data-barre-navigation-menu=""
          onKeyDown={naviguerAuClavier}
          className="menu-plus-eleve fixed right-[max(0.75rem,env(safe-area-inset-right))] bottom-[calc(4.625rem+env(safe-area-inset-bottom))] z-50 min-w-48 rounded-panel border border-border bg-card p-1.5 shadow-lg lg:hidden"
        >
          {plus.map(({ id, href, libelle }) => {
            const Icone = ICONES_PLUS[id];
            const actif = isStudentRouteActive(pathname, href);
            return (
              <Link
                key={id}
                href={href}
                role="menuitem"
                aria-current={actif ? "page" : undefined}
                onClick={(evenement) => {
                  suivreLien(href, evenement);
                  setMenuOuvert(false);
                }}
                className={`flex min-h-11 items-center gap-3 rounded-control px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 ${
                  actif ? "bg-primary font-medium text-primary-foreground" : "text-foreground hover:bg-foreground/5"
                }`}
              >
                <Icone size={18} aria-hidden="true" />
                <span>{libelle}</span>
              </Link>
            );
          })}
        </div>
      )}

      <nav
        aria-label="Navigation principale"
        data-barre-navigation-eleve=""
        className="fixed inset-x-0 bottom-0 z-40 border-t border-border/80 bg-card/90 pb-[env(safe-area-inset-bottom)] pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)] backdrop-blur supports-[backdrop-filter]:bg-card/75 lg:hidden"
      >
        <ul className="mx-auto flex h-[4.125rem] max-w-lg items-center justify-around px-1">
          {barre.map(({ id, href, libelle, payante }) => {
            const Icone = ICONES_BARRE[id];
            const actif = isStudentRouteActive(pathname, href);
            const cadenas = payante && verrouille;
            return (
              <li key={id} className="flex flex-1 justify-center">
                <Link
                  href={href}
                  onClick={(evenement) => suivreLien(href, evenement)}
                  aria-label={cadenas ? `${libelle} (${LIBELLE_VERROU})` : libelle}
                  aria-current={actif ? "page" : undefined}
                  className={`pressable relative inline-flex min-h-13 min-w-13 items-center justify-center rounded-control focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 ${
                    actif ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  <Icone size={22} aria-hidden="true" />
                  {cadenas && (
                    <Lock size={11} aria-hidden="true" data-cadenas="" className="absolute right-1 top-1 text-amber-400" />
                  )}
                </Link>
              </li>
            );
          })}
          <li className="flex flex-1 justify-center">
            <button
              ref={boutonPlus}
              type="button"
              aria-label="Plus"
              aria-haspopup="menu"
              aria-expanded={menuOuvert}
              aria-controls={menuOuvert ? idMenu : undefined}
              onClick={() => (menuOuvert ? fermerMenu(false) : setMenuOuvert(true))}
              className={`pressable inline-flex min-h-13 min-w-13 items-center justify-center rounded-control focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 ${
                plusEstActif ? "bg-primary text-primary-foreground" : menuOuvert ? "bg-foreground/10 text-foreground" : "text-muted-foreground hover:text-foreground"
              }`}
            >
              <MoreHorizontal size={22} aria-hidden="true" />
            </button>
          </li>
        </ul>
      </nav>
    </>
  );
}
