"use client";

import { useRouter } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";

import { Loader } from "@/components/ui/Loader";
import {
  declenche,
  ETAT_INITIAL,
  indicateurVisible,
  progression,
  reduire,
  SEUIL_DECLENCHEMENT_PX,
  type Contact,
  type EtatGeste,
} from "@/lib/pwa/geste-rafraichissement";

/**
 * TIRER POUR ACTUALISER — LE BRANCHEMENT SUR LE DOCUMENT.
 *
 * ════════════════════════════════════════════════════════════════════════
 * SUR LE DOCUMENT, PARCE QUE C'EST LUI QUI DÉFILE
 * ════════════════════════════════════════════════════════════════════════
 * Mesuré le 30/11/2026 : `document.scrollingElement` est `html`, et
 * `main.overflow-y-auto` ne défile jamais (`clientHeight === scrollHeight`).
 * Les écouteurs sont donc posés sur `window`, et la position lue est celle du
 * document. Voir l'en-tête de `lib/pwa/geste-rafraichissement.ts`.
 *
 * ════════════════════════════════════════════════════════════════════════
 * ⚠️ QUATRE ÉCOUTEURS PASSIFS, ZÉRO `preventDefault` — ET POURQUOI C'EST LA
 *    SEULE FORME ACCEPTABLE ICI
 * ════════════════════════════════════════════════════════════════════════
 * `scripts/tests/pwa-echelle-affichage.mts` (E19) interdisait tout écouteur
 * `touch*` dans le dépôt. Cette interdiction visait les HACKS ANTI-ZOOM :
 * `preventDefault` sur `touchmove`, `touch-action: none`, échelle forcée en
 * JavaScript — tout ce qui confisque un geste natif. Le test a été RESSERRÉ,
 * pas levé : il autorise désormais ce fichier-ci, ET exige de lui que ses
 * écouteurs soient `{ passive: true }` et qu'il ne contienne aucun
 * `preventDefault`. Un écouteur passif ne PEUT PAS annuler l'événement : le
 * navigateur l'en empêche. Le défilement, l'élasticité de fin de course et le
 * pincement continuent donc exactement comme avant, et l'indicateur se
 * superpose sans rien remplacer.
 *
 * ⚠️ AUCUN `touch-action`, AUCUN `overscroll-behavior` N'EST POSÉ SUR LA
 * RACINE. Le dépôt a mesuré en octobre que `overscroll-behavior-y: contain`
 * coupe le relais de défilement (`scripts/tests/seance-carousel-render.mts`,
 * l. 598-613). Conséquence assumée : sur Chrome Android, le geste natif du
 * navigateur subsiste et fera son propre rechargement. On ne lui prend pas la
 * main — c'est le prix de ne rien confisquer, et il est documenté.
 *
 * ════════════════════════════════════════════════════════════════════════
 * CE QUI EST ACTUALISÉ
 * ════════════════════════════════════════════════════════════════════════
 * Deux choses, et aucun cache nouveau :
 *   • `router.refresh()` relance le RENDU SERVEUR — gardes, profil, données
 *     chargées côté serveur — sans recharger la page : la position de
 *     défilement, l'état des composants clients et le contexte de navigation
 *     sont conservés ;
 *   • les revalidations que la page active a ENREGISTRÉES via
 *     `useEnregistrerActualisation`, c'est-à-dire les mécanismes qui existaient
 *     déjà dans ses hooks (`rafraichir`).
 *
 * ⚠️ AUCUNE ÉCRITURE. Le geste ne fait que relire.
 */

type Revalidation = () => void | Promise<void>;

interface ValeurContexte {
  readonly enregistrer: (revalidation: Revalidation) => () => void;
}

const ContexteActualisation = createContext<ValeurContexte | null>(null);

/**
 * La page active déclare ce qu'elle veut voir relu.
 *
 * ⚠️ HORS D'UN `TirerPourActualiser`, CE HOOK NE FAIT RIEN — et ne lève pas.
 * Les pages publiques n'ont pas de geste d'actualisation, et une page élève
 * rendue dans un test unitaire non plus : lever ici transformerait une
 * fonctionnalité de confort en panne d'affichage.
 */
export function useEnregistrerActualisation(revalidation: Revalidation): void {
  const contexte = useContext(ContexteActualisation);
  const reference = useRef(revalidation);
  useEffect(() => {
    reference.current = revalidation;
  }, [revalidation]);

  useEffect(() => {
    if (!contexte) return;
    return contexte.enregistrer(() => reference.current());
  }, [contexte]);
}

function contactsDe(evenement: TouchEvent): Contact[] {
  return Array.from(evenement.touches).map((t) => ({ x: t.clientX, y: t.clientY }));
}

function defilementDuDocument(): number {
  if (typeof document === "undefined") return 0;
  const racine = document.scrollingElement ?? document.documentElement;
  return racine.scrollTop;
}

/**
 * Une modale ou un tiroir est-il ouvert ?
 *
 * ⚠️ DÉTECTION SÉMANTIQUE, PAS PAR CLASSES CSS. 17 composants du dépôt posent
 * `aria-modal`, et c'est ce que lisent aussi les lecteurs d'écran : s'y
 * accrocher vaut mieux que reconnaître une liste de classes utilitaires qui
 * changera au premier ajustement de style. Le tiroir mobile de `StudentShell`
 * n'est pas une modale au sens ARIA — il porte donc `data-tiroir-ouvert`, et
 * `scripts/tests/geste-rafraichissement.mts` vérifie que les deux marqueurs
 * restent en place.
 */
function unEcranEstPosePardessus(): boolean {
  if (typeof document === "undefined") return false;
  return document.querySelector('[aria-modal="true"], [data-tiroir-ouvert="true"]') !== null;
}

export function TirerPourActualiser({ children }: { children: ReactNode }) {
  const router = useRouter();
  const revalidations = useRef(new Set<Revalidation>());
  const etat = useRef<EtatGeste>(ETAT_INITIAL);
  const [rendu, setRendu] = useState<EtatGeste>(ETAT_INITIAL);

  const enregistrer = useCallback((revalidation: Revalidation) => {
    revalidations.current.add(revalidation);
    return () => {
      revalidations.current.delete(revalidation);
    };
  }, []);

  const valeur = useMemo<ValeurContexte>(() => ({ enregistrer }), [enregistrer]);

  const actualiser = useCallback(async () => {
    try {
      // ⚠️ `allSettled` ET PAS `all` : une revalidation qui échoue — réseau
      // coupé en cours de route — ne doit pas empêcher les autres, ni laisser
      // l'indicateur tourner indéfiniment. La NATURE de l'échec est classée
      // par les hooks eux-mêmes (`classerErreur`), qui distinguent déjà une
      // panne réseau d'une session morte : une erreur ici ne déconnecte
      // personne.
      await Promise.allSettled([...revalidations.current].map((r) => Promise.resolve(r())));
      router.refresh();
    } finally {
      etat.current = reduire(etat.current, { type: "actualisationTerminee" });
      setRendu(etat.current);
    }
  }, [router]);

  useEffect(() => {
    // ⚠️ LA MACHINE EST DANS UNE RÉFÉRENCE, PAS DANS UN ÉTAT REACT. Les
    // événements tactiles arrivent par rafales de plusieurs par image : un
    // `useState` lu dans le gestionnaire suivant serait encore l'ancien, et le
    // verrou laisserait passer un second déclenchement.
    const appliquer = (evenement: Parameters<typeof reduire>[1]) => {
      const avant = etat.current;
      const apres = reduire(avant, evenement);
      etat.current = apres;
      if (apres.phase !== avant.phase || Math.round(apres.tirePx) !== Math.round(avant.tirePx)) {
        setRendu(apres);
      }
      if (declenche(avant, apres)) void actualiser();
    };

    const auContact = (e: TouchEvent) =>
      appliquer({
        type: "debut",
        contacts: contactsDe(e),
        defilementY: defilementDuDocument(),
        enLigne: typeof navigator === "undefined" ? true : navigator.onLine !== false,
        bloque: unEcranEstPosePardessus(),
      });
    const auDeplacement = (e: TouchEvent) =>
      appliquer({ type: "deplacement", contacts: contactsDe(e), defilementY: defilementDuDocument() });
    const auRelachement = () => appliquer({ type: "fin" });
    const aLAnnulation = () => appliquer({ type: "annulation" });

    // ⚠️ `{ passive: true }` SUR LES QUATRE. C'est la garantie structurelle
    // qu'aucun geste natif n'est confisqué : le navigateur refuse
    // `preventDefault` sur un écouteur passif.
    const options = { passive: true } as const;
    window.addEventListener("touchstart", auContact, options);
    window.addEventListener("touchmove", auDeplacement, options);
    window.addEventListener("touchend", auRelachement, options);
    window.addEventListener("touchcancel", aLAnnulation, options);

    return () => {
      window.removeEventListener("touchstart", auContact);
      window.removeEventListener("touchmove", auDeplacement);
      window.removeEventListener("touchend", auRelachement);
      window.removeEventListener("touchcancel", aLAnnulation);
    };
  }, [actualiser]);

  const visible = indicateurVisible(rendu);
  const avancement = progression(rendu);

  return (
    <ContexteActualisation.Provider value={valeur}>
      {/*
        L'INDICATEUR — discret, superposé, et jamais dans le flux.

        ⚠️ `position: fixed` SUR CE SEUL BLOC, jamais sur `html` ni `body` :
        `pwa-echelle-affichage.mts` (E20) l'interdit sur la racine, et à juste
        titre — ce serait supprimer le défilement au lieu d'ajouter un geste.

        `aria-hidden` tant que rien ne se passe : sans cela, le `role="status"`
        du `Loader` annoncerait « Chargement… » en permanence.
      */}
      <div
        data-tirer-pour-actualiser={rendu.phase}
        aria-hidden={!visible}
        className="tirer-pour-actualiser"
        style={{
          opacity: visible ? Math.max(0.35, avancement) : 0,
          transform: `translateY(${visible ? Math.round(rendu.tirePx * 0.5) : 0}px)`,
        }}
      >
        {visible ? (
          <Loader
            variante="inline"
            libelle={rendu.phase === "actualise" ? "Actualisation…" : "Tirer pour actualiser"}
          />
        ) : null}
      </div>
      {children}
    </ContexteActualisation.Provider>
  );
}

export { SEUIL_DECLENCHEMENT_PX };
