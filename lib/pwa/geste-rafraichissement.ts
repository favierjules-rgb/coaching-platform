/**
 * LE GESTE « TIRER POUR ACTUALISER » — LA MACHINE, SANS DOM.
 *
 * ════════════════════════════════════════════════════════════════════════
 * CE QUI EST MESURÉ, ET QUI DÉTERMINE TOUT CE FICHIER
 * ════════════════════════════════════════════════════════════════════════
 * Relevé le 30/11/2026, structure réelle de `StudentShell` reproduite aux
 * gabarits iPhone 15 et 16 Pro :
 *
 *     scrollingElement : html
 *     main.contenu  client=2832  scroll=2832  overflow-y=auto  peut défiler : non
 *     molette 600 px → document 0→600 ; main 0→0
 *
 * C'est le DOCUMENT qui défile, pas `main`. Son `overflow-y: auto` ne
 * s'active jamais : la chaîne `html{height:100%}` → `body{min-height:100%}` →
 * `.racine{min-height:100vh}` ne lui donne aucune hauteur contrainte. Un
 * dispositif attaché à `main` ne se déclencherait donc JAMAIS.
 *
 * ════════════════════════════════════════════════════════════════════════
 * POURQUOI UNE MACHINE PURE
 * ════════════════════════════════════════════════════════════════════════
 * Le harnais du dépôt n'a pas d'environnement DOM : ses tests portent sur des
 * fonctions pures. Toute la décision vit donc ici, et
 * `components/pwa/TirerPourActualiser.tsx` ne fait que lui donner des
 * événements et lire son état. `scripts/tests/geste-rafraichissement.mts`
 * éprouve les huit scénarios demandés sans navigateur ; une seconde épreuve,
 * dans un vrai moteur, est décrite dans le rapport du lot 3.
 *
 * ════════════════════════════════════════════════════════════════════════
 * ⚠️ AUCUN `preventDefault`, AUCUN BLOCAGE — ET C'EST STRUCTUREL
 * ════════════════════════════════════════════════════════════════════════
 * Cette machine ne reçoit que des nombres : elle n'a aucun moyen d'annuler un
 * événement, même par erreur. Le geste natif — défilement, élasticité de fin
 * de course, pincement — continue donc de se produire PENDANT que le geste est
 * reconnu. L'indicateur se superpose, il ne remplace rien.
 */

/** Un point de contact, réduit à ce qui compte. */
export interface Contact {
  readonly x: number;
  readonly y: number;
}

/**
 * Distance verticale à parcourir pour déclencher.
 *
 * ⚠️ 72 px, ET PAS 40. Trop court, un simple à-coup de défilement au sommet
 * déclencherait ; trop long, le geste devient un effort. 72 px correspond à
 * un peu plus de la moitié de la hauteur d'une barre d'application.
 */
export const SEUIL_DECLENCHEMENT_PX = 72;

/**
 * Plafond de la distance retenue. L'indicateur ne doit pas suivre le doigt
 * indéfiniment : passé une fois et demie le seuil, il cesse de descendre.
 */
export const PLAFOND_TIRE_PX = Math.round(SEUIL_DECLENCHEMENT_PX * 1.5);

export interface ConfigGeste {
  readonly seuilPx?: number;
  readonly plafondPx?: number;
}

/**
 * Les quatre phases, et ce qu'elles veulent dire :
 *
 *   `repos`     rien en cours. C'est aussi l'état où retombe tout geste
 *               disqualifié — et il est COLLANT : un geste disqualifié ne peut
 *               plus s'armer avant d'avoir relâché.
 *   `arme`      un doigt unique a touché l'écran au sommet du document. Rien
 *               n'est encore affiché : la plupart de ces contacts sont des
 *               défilements ordinaires.
 *   `tire`      le doigt descend, verticalement, depuis le sommet.
 *               L'indicateur suit.
 *   `actualise` l'actualisation est en vol. Aucun nouveau geste ne peut
 *               s'armer — c'est le verrou qui garantit « plusieurs gestes
 *               rapides, une seule actualisation ».
 */
export type PhaseGeste = "repos" | "arme" | "tire" | "actualise";

export interface EtatGeste {
  readonly phase: PhaseGeste;
  readonly origine: Contact | null;
  /** Distance verticale retenue, bornée par `plafondPx`. */
  readonly tirePx: number;
}

export const ETAT_INITIAL: EtatGeste = { phase: "repos", origine: null, tirePx: 0 };

export type EvenementGeste =
  | {
      readonly type: "debut";
      readonly contacts: readonly Contact[];
      /** `document.scrollingElement.scrollTop` au moment du contact. */
      readonly defilementY: number;
      readonly enLigne: boolean;
      /** Une modale ou un tiroir est ouvert : le geste n'a rien à faire là. */
      readonly bloque: boolean;
    }
  | {
      readonly type: "deplacement";
      readonly contacts: readonly Contact[];
      readonly defilementY: number;
    }
  | { readonly type: "fin" }
  | { readonly type: "annulation" }
  | { readonly type: "actualisationTerminee" };

function repos(): EtatGeste {
  return ETAT_INITIAL;
}

/**
 * ⚠️ L'ORDRE DES DISQUALIFICATIONS EST LA RÈGLE MÉTIER, et chacune répond à
 * un scénario demandé :
 *
 *   • déjà en train d'actualiser  → « plusieurs gestes rapides : une seule » ;
 *   • plus d'un doigt             → c'est un pincement, pas un tirage ;
 *   • document déjà défilé        → « geste quand la page est déjà défilée » ;
 *   • hors ligne                  → une charge RSC sans réseau fait apparaître
 *                                   `app/error.tsx` (défaut du 10/08/2026,
 *                                   écrit dans `lib/pwa/navigation-document.ts`) ;
 *   • modale ou tiroir ouvert     → le geste ne doit pas traverser l'écran
 *                                   posé par-dessus ;
 *   • mouvement vers le haut      → « défilement normal : aucune actualisation » ;
 *   • mouvement plus horizontal
 *     que vertical                → « geste horizontal : aucune actualisation ».
 */
export function reduire(
  etat: EtatGeste,
  evenement: EvenementGeste,
  config: ConfigGeste = {},
): EtatGeste {
  const seuil = config.seuilPx ?? SEUIL_DECLENCHEMENT_PX;
  const plafond = config.plafondPx ?? PLAFOND_TIRE_PX;

  switch (evenement.type) {
    case "debut": {
      if (etat.phase === "actualise") return etat;
      if (evenement.contacts.length !== 1) return repos();
      if (evenement.bloque) return repos();
      if (!evenement.enLigne) return repos();
      // `<= 0` et non `=== 0` : iOS rend un défilement NÉGATIF pendant
      // l'élasticité de fin de course, et un contact posé à ce moment-là est
      // bien au sommet.
      if (evenement.defilementY > 0) return repos();
      const premier = evenement.contacts[0]!;
      return { phase: "arme", origine: premier, tirePx: 0 };
    }

    case "deplacement": {
      if (etat.phase !== "arme" && etat.phase !== "tire") return etat;
      if (etat.origine === null) return repos();
      if (evenement.contacts.length !== 1) return repos();
      if (evenement.defilementY > 0) return repos();

      const premier = evenement.contacts[0]!;
      const dy = premier.y - etat.origine.y;
      const dx = Math.abs(premier.x - etat.origine.x);
      if (dy <= 0) return repos();
      // ⚠️ COMPARAISON STRICTE AU VERTICAL : un geste exactement diagonal est
      // rendu au défilement natif, pas à nous. Mieux vaut un geste manqué
      // qu'une actualisation surprise pendant qu'on balaie un carrousel.
      if (dx >= dy) return repos();

      return { phase: "tire", origine: etat.origine, tirePx: Math.min(dy, plafond) };
    }

    case "fin": {
      if (etat.phase !== "tire") {
        return etat.phase === "actualise" ? etat : repos();
      }
      if (etat.tirePx < seuil) return repos();
      return { phase: "actualise", origine: null, tirePx: etat.tirePx };
    }

    case "annulation":
      return etat.phase === "actualise" ? etat : repos();

    case "actualisationTerminee":
      return repos();

    default: {
      const jamais: never = evenement;
      return jamais;
    }
  }
}

/** L'actualisation vient-elle d'être demandée par cette transition ? */
export function declenche(avant: EtatGeste, apres: EtatGeste): boolean {
  return avant.phase !== "actualise" && apres.phase === "actualise";
}

/**
 * Avancement du geste, de 0 à 1, pour l'indicateur. Vaut 1 pendant
 * l'actualisation : l'indicateur est alors à sa place haute, immobile.
 */
export function progression(etat: EtatGeste, config: ConfigGeste = {}): number {
  if (etat.phase === "actualise") return 1;
  const seuil = config.seuilPx ?? SEUIL_DECLENCHEMENT_PX;
  if (etat.phase !== "tire") return 0;
  return Math.max(0, Math.min(1, etat.tirePx / seuil));
}

/** L'indicateur doit-il être visible ? */
export function indicateurVisible(etat: EtatGeste): boolean {
  return etat.phase === "tire" || etat.phase === "actualise";
}
