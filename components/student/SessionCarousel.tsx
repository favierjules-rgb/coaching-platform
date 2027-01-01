"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Activity, ChevronLeft, ChevronRight, Dumbbell } from "lucide-react";

import { BLOCK_COLOR_STYLES } from "@/components/admin/blocks/block-view-model";
import {
  aplatirEnCartes,
  carteSuivanteApresTerminaison,
  categorieCarte,
  libelleCarte,
  type CarteSeance,
} from "@/lib/student-session-carousel";
import type { StudentCardioBlockView, StudentSessionBlockView } from "@/lib/student-session-blocks";
import { normalizeColorKey } from "@/lib/training-block-editing";
import type { ColorKey } from "@/lib/ui/color-keys";
import type { Exercise } from "@/types";

/**
 * LE PARCOURS D'UNE SÉANCE, CARTE PAR CARTE.
 *
 * ════════════════════════════════════════════════════════════════════════
 * UN CONTENEUR, PAS UNE SECONDE IMPLÉMENTATION
 * ════════════════════════════════════════════════════════════════════════
 * Ce composant ne rend AUCUN champ, aucune saisie, aucune validation. Il
 * reçoit les mêmes fonctions de rendu que l'ancienne liste verticale et se
 * contente de les disposer sur un rail horizontal. La carte d'exercice
 * reste `ExerciseFeedbackCard`, la prescription cardio reste
 * `StudentCardioBlockCard`, la validation d'un bloc cardio reste
 * `CardioBlockFeedbackForm` — tous montés tels quels, avec les mêmes props.
 * L'état de la séance continue de vivre dans `SessionFeedbackSection`, et
 * la soumission reste celle du `<form>` qui englobe ce rail.
 *
 * ════════════════════════════════════════════════════════════════════════
 * POURQUOI DU CSS NATIF ET AUCUNE LIBRAIRIE
 * ════════════════════════════════════════════════════════════════════════
 * `overflow-x:auto` + `scroll-snap-type:x mandatory` + `scroll-snap-align:
 * start`, c'est le carrousel du navigateur lui-même : inertie native,
 * rattrapage natif, accessibilité native, zéro octet de JavaScript pour
 * faire glisser. Le JavaScript ci-dessous ne sert QU'À DEUX CHOSES — dire
 * où l'on se trouve, et déplacer le rail quand on clique sur ‹ ou › . Si ce
 * script ne s'exécutait jamais, le doigt continuerait de fonctionner.
 *
 * ════════════════════════════════════════════════════════════════════════
 * CE QUI RESTE HORS DU RAIL
 * ════════════════════════════════════════════════════════════════════════
 * La validation GLOBALE de la séance (« Résumé de la séance » et son bouton
 * d'envoi) n'entre jamais ici : elle reste en flux normal sous le rail, donc
 * toujours atteignable sans avoir à parcourir toutes les cartes. Un test
 * vérifie explicitement que le bouton d'envoi n'est pas un descendant du
 * rail.
 */
export function SessionCarousel({
  blocks,
  renderStrengthExercise,
  renderCardioPrescription,
  renderCardioValidation,
  exercicesTermines,
  avancementArme = false,
}: {
  blocks: StudentSessionBlockView[];
  /**
   * Lot R4 — exercices dont toutes les séries sont terminées. Quand l'exercice
   * de la carte active y entre, le rail passe à la carte suivante : tout de
   * suite si aucun de ses champs n'a le focus, sinon dès que le focus quitte
   * la carte (l'élève qui tape « 8 » puis « ,5 » n'est jamais coupé).
   * Absent : aucun passage automatique.
   */
  exercicesTermines?: ReadonlySet<string>;
  /**
   * Faux tant que la saisie n'est pas restaurée : la première valeur reçue
   * une fois armé sert de point de départ, si bien qu'un brouillon déjà
   * terminé ne fait jamais défiler le rail à l'ouverture.
   */
  avancementArme?: boolean;
  /** Identique à l'ancienne prop de `StudentSessionBlockList` — même signature, même appelant. */
  renderStrengthExercise: (exercise: Exercise, globalIndex: number) => ReactNode;
  renderCardioPrescription: (view: StudentCardioBlockView) => ReactNode;
  renderCardioValidation: (view: StudentCardioBlockView) => ReactNode;
}) {
  const cartes = aplatirEnCartes(blocks);
  const rail = useRef<HTMLDivElement | null>(null);
  const [actif, setActif] = useState(0);

  /**
   * QUELLE CARTE EST DEVANT LES YEUX ?
   *
   * Celle dont le bord gauche est le plus proche du bord gauche du rail.
   * C'est la définition exacte de `scroll-snap-align:start`, donc la mesure
   * suit le rattrapage du navigateur au lieu de le deviner. On ne divise
   * pas `scrollLeft` par une largeur supposée : l'espace entre les cartes
   * et les marges latérales fausseraient le calcul.
   */
  const recalculer = useCallback(() => {
    const piste = rail.current;
    if (!piste) return;
    const cartesDom = Array.from(piste.children) as HTMLElement[];
    if (cartesDom.length === 0) return;
    let meilleur = 0;
    let ecartMin = Number.POSITIVE_INFINITY;
    cartesDom.forEach((element, index) => {
      const ecart = Math.abs(element.offsetLeft - piste.offsetLeft - piste.scrollLeft);
      if (ecart < ecartMin) {
        ecartMin = ecart;
        meilleur = index;
      }
    });
    setActif(meilleur);
  }, []);

  useEffect(() => {
    const piste = rail.current;
    if (!piste) return;
    // `requestAnimationFrame` suffit : on n'a pas besoin d'une valeur par
    // pixel parcouru, seulement de la carte finale, et le navigateur nous
    // rappelle à chaque image.
    let planifie = false;
    const onScroll = () => {
      if (planifie) return;
      planifie = true;
      requestAnimationFrame(() => {
        planifie = false;
        recalculer();
      });
    };
    piste.addEventListener("scroll", onScroll, { passive: true });
    recalculer();
    return () => piste.removeEventListener("scroll", onScroll);
  }, [recalculer, cartes.length]);

  const allerVers = useCallback((index: number, comportement: ScrollBehavior = "smooth") => {
    const piste = rail.current;
    if (!piste) return;
    const cible = piste.children[index] as HTMLElement | undefined;
    if (!cible) return;
    // On déplace le rail, JAMAIS la page : `scrollIntoView` aurait pu faire
    // défiler le document verticalement pour « bien montrer » la carte.
    piste.scrollTo({ left: cible.offsetLeft - piste.offsetLeft, behavior: comportement });
  }, []);

  /* ── PASSAGE AUTOMATIQUE (lot R4) ─────────────────────────────────────
   * Les valeurs lues par l'effet et par la sortie de focus vivent dans des
   * références : l'effet ne doit se déclencher QUE sur un changement des
   * exercices terminés, jamais sur un défilement. */
  const actifRef = useRef(actif);
  const cartesRef = useRef(cartes);
  const terminesRef = useRef<ReadonlySet<string>>(exercicesTermines ?? new Set());
  const precedents = useRef<ReadonlySet<string> | null>(null);
  const enAttente = useRef<number | null>(null);
  useEffect(() => {
    actifRef.current = actif;
    cartesRef.current = cartes;
  });

  const avancerAutomatiquement = useCallback(
    (index: number) => {
      // Mouvement réduit demandé : le rail saute sans glisser.
      const reduit =
        typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true;
      allerVers(index, reduit ? "auto" : "smooth");
    },
    [allerVers],
  );

  useEffect(() => {
    if (!avancementArme || !exercicesTermines) {
      precedents.current = null;
      return;
    }
    terminesRef.current = exercicesTermines;
    const avant = precedents.current ?? exercicesTermines;
    precedents.current = exercicesTermines;
    const cible = carteSuivanteApresTerminaison({
      cartes: cartesRef.current,
      actif: actifRef.current,
      avant,
      apres: exercicesTermines,
    });
    if (cible === null) return;
    const carteActive = rail.current?.children[actifRef.current];
    if (carteActive && typeof document !== "undefined" && carteActive.contains(document.activeElement)) {
      enAttente.current = actifRef.current;
      return;
    }
    avancerAutomatiquement(cible);
  }, [exercicesTermines, avancementArme, avancerAutomatiquement]);

  const onBlurRail = (evenement: React.FocusEvent<HTMLDivElement>) => {
    const attente = enAttente.current;
    if (attente === null) return;
    const carteDom = rail.current?.children[attente];
    if (carteDom && evenement.relatedTarget instanceof Node && carteDom.contains(evenement.relatedTarget)) return;
    enAttente.current = null;
    const carte = cartesRef.current[attente];
    if (carte?.kind === "exercice" && terminesRef.current.has(carte.exercise.id) && actifRef.current === attente) {
      if (attente + 1 < cartesRef.current.length) avancerAutomatiquement(attente + 1);
    }
  };

  /**
   * LES FLÈCHES DU CLAVIER, MAIS PAS DANS UN CHAMP.
   *
   * Un élève qui corrige « 34 » en « 36 » dans le champ Charge utilise ← et
   * → pour déplacer son curseur. Les intercepter le ferait changer
   * d'exercice en pleine saisie. On ne les prend donc que lorsque le focus
   * n'est sur aucun contrôle de saisie.
   */
  const onKeyDown = (evenement: React.KeyboardEvent<HTMLDivElement>) => {
    if (evenement.key !== "ArrowLeft" && evenement.key !== "ArrowRight") return;
    const cible = evenement.target as HTMLElement | null;
    if (cible?.closest("input, textarea, select, [contenteditable='true']")) return;
    evenement.preventDefault();
    allerVers(evenement.key === "ArrowLeft" ? Math.max(0, actif - 1) : Math.min(cartes.length - 1, actif + 1));
  };

  if (cartes.length === 0) return null;

  const carteActive = cartes[Math.min(actif, cartes.length - 1)];
  const libelle = libelleCarte(carteActive);

  return (
    // Lot R6 : `touch-manipulation` — aucun zoom au double toucher sur le
    // parcours (iOS zoome sur deux touchers rapprochés : la page glissait
    // alors de côté et les cartes sortaient de l'écran). Le pincement reste
    // possible : le zoom de l'utilisateur n'est jamais bloqué.
    <div className="flex touch-manipulation flex-col gap-3" onKeyDown={onKeyDown}>
      <div
        ref={rail}
        // `region` + libellé : un lecteur d'écran annonce le parcours, et
        // `aria-live` sur l'indicateur dit où l'on vient d'arriver.
        role="region"
        aria-label="Parcours de la séance"
        data-rail-seance="true"
        onBlur={onBlurRail}
        className="rail-seance flex items-start snap-x snap-mandatory gap-3 overflow-x-auto overflow-y-hidden overscroll-x-contain pb-1"
      >
        {cartes.map((carte) => (
          <div
            key={carte.cleCarte}
            data-carte-seance={carte.kind}
            // Lot R6 : plus de liseré à gauche — la couleur du bloc, atténuée,
            // fait le tour de la carte.
            // ⚠️ `relative` : mesuré le 01/01/2027 dans Chromium (390 px,
            // téléphone) — les textes réservés aux lecteurs d'écran
            // (`sr-only`, en position absolue) des cartes hors écran
            // échappaient au rail et élargissaient la PAGE (2031 px pour
            // 390) : la page glissait de côté. Positionnée, la carte les
            // contient et son `overflow-hidden` les coupe.
            className={`relative flex w-full flex-shrink-0 snap-start flex-col overflow-hidden rounded-card border ${bordureCarte(carte)} sm:w-[85%] lg:w-[72%] lg:max-w-2xl`}
          >
            <BandeauBloc carte={carte} />
            {/*
              HAUTEUR NATURELLE — `items-start` sur le rail.

              Les cartes ne sont PAS étirées à la hauteur de la plus haute :
              chacune s'arrête à son propre contenu. Sans cela, une carte
              courte — typiquement la prescription d'un bloc cardio — étalait
              son cadre et son liseré sur plusieurs centaines de pixels vides.
              La ligne d'indicateur, elle, ne bouge pas : elle suit la hauteur
              du RAIL, qui reste celle de la carte la plus haute.
            */}
            {/*
              LE DÉFILEMENT VERTICAL DE LA CARTE — ET IL DOIT POUVOIR PASSER
              LA MAIN.

              ⚠️ CE QUI A ÉTÉ RETIRÉ ICI, ET POURQUOI. Cet élément portait
              `overscroll-y-contain`. Cette déclaration fait exactement ce
              qu'elle dit : elle EMPÊCHE le défilement de se propager à
              l'ancêtre. Résultat en salle — arrivé en bas d'une carte,
              l'élève continuait de glisser vers le haut et RIEN ne bougeait.
              La page ne descendait plus, parce que la carte occupe toute la
              largeur et qu'il n'y avait plus un pixel de page sous le doigt
              pour la faire défiler. On restait coincé sur une carte.

              Sans cette déclaration, le comportement redevient celui de
              n'importe quel défileur imbriqué : la carte défile jusqu'au
              bout, puis la page prend le relais. Le blocage disparaît.

              `overscroll-x-contain` reste posé sur le RAIL, lui : là, le
              chaînage horizontal est indésirable (il déclencherait le geste
              de retour arrière du navigateur).

              `svh` et non `dvh` : sur iOS, `dvh` change de valeur quand la
              barre d'adresse se rétracte, ce qui faisait sauter la hauteur
              de la carte en plein geste. `svh` est stable.

              `min-h-0` est indispensable — sans lui, la règle flex
              `min-height:auto` annulerait `overflow-y-auto`.
            */}
            <div className="min-h-0 max-h-[calc(100svh-12rem)] flex-1 overflow-y-auto">
              {carte.kind === "exercice" ? (
                renderStrengthExercise(carte.exercise, carte.indexGlobal)
              ) : (
                // Lot R6 : une seule carte cardio — la prescription, puis la
                // réalisation du bloc, dans le même cadre.
                <div className="flex flex-col gap-3">
                  {renderCardioPrescription(carte.view)}
                  {renderCardioValidation(carte.view)}
                </div>
              )}
            </div>
          </div>
        ))}
      </div>

      {/* ── OÙ SUIS-JE, ET COMMENT J'AVANCE ─────────────────────────────── */}
      <div className="flex items-center justify-between gap-3">
        <div aria-live="polite" className="min-w-0 truncate text-[11px] uppercase tracking-widest text-muted-foreground">
          <span className="font-semibold text-foreground">{libelle.bloc}</span>
          <span className="mx-2 opacity-40">·</span>
          <span>{libelle.position}</span>
          <span className="mx-2 hidden opacity-40 sm:inline">·</span>
          <span className="hidden sm:inline">
            Carte {actif + 1} / {cartes.length}
          </span>
        </div>

        <div className="flex flex-shrink-0 items-center gap-2">
          <BoutonRail
            direction="precedent"
            disabled={actif === 0}
            onClick={() => allerVers(Math.max(0, actif - 1))}
          />
          <BoutonRail
            direction="suivant"
            disabled={actif >= cartes.length - 1}
            onClick={() => allerVers(Math.min(cartes.length - 1, actif + 1))}
          />
        </div>
      </div>
    </div>
  );
}

/**
 * Lot R6 — le CADRE d'une carte : la couleur du bloc, très atténuée, sur tout
 * le tour (plus de liseré gauche de 4 px). Même clé et même valeur de repli
 * que le bandeau, pour que le cadre et l'en-tête ne divergent jamais.
 */
const BORDURE_CARTE = {
  gray: "border-neutral-400/25",
  red: "border-red-500/25",
  orange: "border-orange-500/25",
  yellow: "border-yellow-500/25",
  green: "border-green-500/25",
  blue: "border-blue-500/25",
  purple: "border-purple-500/25",
} as const satisfies Record<ColorKey, string>;

function bordureCarte(carte: CarteSeance): string {
  const estCardio = carte.kind !== "exercice";
  return BORDURE_CARTE[normalizeColorKey(carte.colorKey, estCardio ? "blue" : "gray")];
}

/**
 * LE BANDEAU DE BLOC, SUR CHAQUE CARTE.
 *
 * L'ancienne carte de bloc englobait ses exercices : la couleur et le titre
 * du bloc étaient lus une fois, en haut. Au doigt, on arrive au milieu d'un
 * bloc sans avoir vu son en-tête — chaque carte porte donc désormais son
 * appartenance. C'est la même pastille, la même icône et les mêmes styles
 * que `StudentStrengthBlockCard` / `StudentCardioBlockCard` : aucune
 * nouvelle esthétique n'est introduite ici.
 */
function BandeauBloc({ carte }: { carte: CarteSeance }) {
  const estCardio = carte.kind !== "exercice";
  const couleur = BLOCK_COLOR_STYLES[normalizeColorKey(carte.colorKey, estCardio ? "blue" : "gray")];
  const Icone = estCardio ? Activity : Dumbbell;
  return (
    <div className={`flex flex-wrap items-center gap-2 border-b border-border/60 ${couleur.softBg} px-3 py-2`}>
      <span className={`h-2.5 w-2.5 flex-shrink-0 rounded-full ${couleur.dot}`} aria-hidden="true" />
      <Icone size={14} className="flex-shrink-0 text-muted-foreground" aria-hidden="true" />
      <span className="text-[11px] uppercase tracking-widest text-muted-foreground">
        Bloc {carte.blocNumero} · {categorieCarte(carte)}
      </span>
      {carte.blockTitle ? (
        <span className="truncate font-heading text-[11px] font-bold uppercase text-foreground">· {carte.blockTitle}</span>
      ) : null}
    </div>
  );
}

function BoutonRail({
  direction,
  disabled,
  onClick,
}: {
  direction: "precedent" | "suivant";
  disabled: boolean;
  onClick: () => void;
}) {
  const precedent = direction === "precedent";
  const Icone = precedent ? ChevronLeft : ChevronRight;
  // Lot R6 : le bouton « suivant » dit aussi, en toutes lettres, le SENS de
  // la navigation — « Suivant » puis la flèche vers la droite, du côté où
  // arrive la carte suivante. Le précédent reste une flèche seule.
  return (
    <button
      // `type="button"` est VITAL : ce rail vit à l'intérieur du <form> de la
      // séance, et un bouton sans type y vaut `submit`. Naviguer d'une carte
      // à l'autre enverrait le retour.
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={precedent ? "Carte précédente" : "Carte suivante"}
      className={`pressable flex h-11 items-center justify-center gap-1 rounded-control border border-border text-muted-foreground transition-colors hover:border-primary hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 disabled:cursor-not-allowed disabled:opacity-35 ${precedent ? "w-11" : "px-3"}`}
    >
      {!precedent && (
        <span aria-hidden="true" className="text-xs font-medium">
          Suivant
        </span>
      )}
      <Icone size={18} aria-hidden="true" />
    </button>
  );
}
