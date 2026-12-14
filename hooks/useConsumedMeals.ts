"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import type { ConsumedMeal, ConsumedUnit } from "@/lib/nutrition/consumed";
import {
  etatPour,
  etatsParRepas,
  type EtatAnalyseRepas,
} from "@/lib/nutrition/etat-analyse-repas";
import { lireAccesPhotoIaEleve } from "@/lib/supabase/acces-photo-ia-lecture";
import { createSupabaseBrowserClient } from "@/lib/supabase/browser";
import {
  ajouterAlimentCatalogue,
  ajouterAlimentManuel,
  ajouterAlimentProduit,
  creerRepasEleve,
  modifierQuantiteEntree,
  ouvrirRepasPrescrit,
  enregistrerAnalysePhotoRepas,
  type EntreeAnalysePhoto,
  enregistrerRepasStructure,
  lireAnalysesPhotoDesRepas,
  lireCompositionsValidees,
  lireRepasStructuresEnregistres,
  readConsumedMeals,
  validerChoixRepas,
  type CompositionValidee,
  type ItemChoixAValider,
  type ItemStructureAEnregistrer,
  type ResultatEnregistrementStructure,
  renommerRepasEleve,
  supprimerEntree,
  supprimerRepasEleve,
} from "@/lib/supabase/consumed-meals";

/**
 * LA CONSOMMATION D'UNE PLAGE DE DATES (ALIMENTS A2).
 *
 * ────────────────────────────────────────────────────────────────────────────
 * PAS D'UI OPTIMISTE — C'EST UN CHOIX, PAS UN OUBLI
 * ────────────────────────────────────────────────────────────────────────────
 * Les macros finales sont calculées PAR LE SERVEUR. Afficher un total
 * provisoire calculé côté navigateur reviendrait à entretenir une seconde
 * convention nutritionnelle le temps d'un aller-retour, et à montrer un
 * chiffre qui change tout seul une seconde plus tard.
 *
 * Le cycle est donc : action → état « en cours » → RPC → RELECTURE serveur →
 * affichage. Si la RPC échoue, RIEN n'apparaît comme enregistré.
 *
 * ────────────────────────────────────────────────────────────────────────────
 * DOUBLE-TAP
 * ────────────────────────────────────────────────────────────────────────────
 * `enCours` est posé AVANT l'appel et n'est levé qu'après la relecture. Les
 * boutons s'en servent pour se désactiver — deux tapes rapprochées ne créent
 * donc pas deux entrées. Le garde est en plus dans le hook lui-même (`if
 * (enCoursRef.current) return null`), pour qu'un composant qui oublierait de
 * désactiver son bouton ne suffise pas à casser la règle.
 */

/** Le client une fois écarté le cas `null` — voir `écrire`. */
type ClientSupabase = NonNullable<ReturnType<typeof createSupabaseBrowserClient>>;

export interface ConsumedMealsState {
  readonly loading: boolean;
  readonly error: string | null;
  /** Vrai pendant une écriture : ajout, correction, suppression, création. */
  readonly enCours: boolean;
  readonly meals: readonly ConsumedMeal[];
  /**
   * N1.6B — les repas structurés DÉJÀ enregistrés, clés `mealId|date`.
   *
   * ⚠️ VIENT DE LA PERSISTANCE (`planned_meals.consumed_meal_id`), jamais d'un
   * état local : après un rafraîchissement, le bouton doit dire la vérité.
   */
  readonly repasStructuresEnregistres: ReadonlySet<string>;
  readonly refetch: () => Promise<void>;
  /** Efface le message d'erreur d'écriture, sans recharger. */
  readonly effacerErreur: () => void;

  readonly ouvrirPrescrit: (mealId: string, date: string) => Promise<string | null>;
  /**
   * PHOTO REPAS IA — P3 : écrit au journal, en UNE transaction, les aliments
   * validés d'une analyse. Rend le nombre de lignes, `0` si rejeu, `null` en
   * échec. Voir `enregistrerAnalysePhotoRepas`.
   */
  readonly enregistrerAnalysePhoto: (
    analyseId: string,
    entrees: readonly EntreeAnalysePhoto[],
  ) => Promise<number | null>;
  /*
   * ⚠️ `abandonnerAnalyseIncertaine` SUPPRIMÉE LE 12/12/2026 : l'élève ne peut
   * plus abandonner une tentative incertaine. La vérification passe par la
   * route serveur `/api/student/analyse-photo/resolution`.
   */
  /**
   * PHOTO REPAS IA — CORRECTION B-04 : l'état d'analyse d'un repas, LU EN BASE.
   *
   * ⚠️ `inconnu` QUAND LA LECTURE A ÉCHOUÉ OU QUE LE REPAS N'A PAS ÉTÉ LU :
   * l'écran n'affiche alors aucun bouton de lancement.
   */
  readonly etatAnalysePhoto: (consumedMealId: string) => EtatAnalyseRepas;
  /**
   * Pose le verrou local d'un lancement — B-04. Tant qu'il est posé, l'état
   * du repas est `running`, quoi que dise la base : refermer et rouvrir la
   * feuille pendant l'appel ne fait pas réapparaître « Lancer l'analyse ».
   */
  readonly debuterAnalysePhoto: (consumedMealId: string) => void;
  /** Relit la base, lève le verrou local, rend le nouvel état du repas. */
  readonly terminerAnalysePhoto: (consumedMealId: string) => Promise<EtatAnalyseRepas>;
  /** Relit la base sans toucher au verrou, rend le nouvel état du repas. */
  readonly actualiserAnalysePhoto: (consumedMealId: string) => Promise<EtatAnalyseRepas>;
  /**
   * PHOTO IA — LOT 2 : l'élève a-t-il accès à l'analyse photo ?
   *
   * ⚠️ AFFICHAGE SEULEMENT, ET FERMÉ PAR DÉFAUT. `false` tant que rien n'est
   * lu, et sur toute lecture ratée : le bouton disparaît. La protection
   * réelle est dans la route (403) et dans `ouvrir_analyse_photo`.
   */
  readonly accesPhotoIa: boolean;
  /**
   * N1.6B — copie la proposition AFFICHÉE dans « Ce que j'ai mangé ».
   *
   * ⚠️ LES QUANTITÉS SONT CELLES DE L'ÉCRAN, entières, après arrondi borné.
   * Aucune macro ne part : le serveur recharge la source et calcule.
   */
  readonly enregistrerRepasStructure: (
    mealId: string,
    date: string,
    items: readonly ItemStructureAEnregistrer[],
  ) => Promise<ResultatEnregistrementStructure | null>;
  /**
   * COURSES C0 — les compositions DÉJÀ validées, clés `mealId|date`.
   *
   * ⚠️ VIENT DE `planned_meal_items`, relue à chaque chargement. C'est ce qui
   * permet de restaurer la sélection après un rafraîchissement, et de dire si
   * l'écran diverge de ce qui est en base.
   */
  readonly compositionsValidees: ReadonlyMap<string, CompositionValidee>;
  /**
   * COURSES C0 — « je prévois cette composition ».
   *
   * ⚠️ N'ÉCRIT QUE LE PLANIFIÉ. Aucun `consumed_meal`, aucune `meal_entry`,
   * aucun `consumed_meal_id` : valider n'est pas manger.
   */
  readonly validerChoixRepas: (
    mealId: string,
    date: string,
    items: readonly ItemChoixAValider[],
  ) => Promise<string | null>;
  readonly creerRepas: (date: string, libellé: string) => Promise<string | null>;
  readonly renommerRepas: (consumedMealId: string, libellé: string) => Promise<boolean>;
  readonly supprimerRepas: (consumedMealId: string) => Promise<boolean>;
  readonly ajouterCatalogue: (
    consumedMealId: string,
    foodId: string,
    quantité: number,
    unité: ConsumedUnit,
  ) => Promise<boolean>;
  readonly ajouterManuel: (
    consumedMealId: string,
    libellé: string,
    quantité: number,
    unité: "g" | "ml",
    protéinesPour100: number,
    glucidesPour100: number,
    lipidesPour100: number,
  ) => Promise<boolean>;
  readonly ajouterProduit: (
    consumedMealId: string,
    productId: string,
    quantité: number,
    unité: ConsumedUnit,
  ) => Promise<boolean>;
  readonly corrigerQuantité: (
    entryId: string,
    quantité: number,
    unité: ConsumedUnit,
  ) => Promise<boolean>;
  readonly supprimerAliment: (entryId: string) => Promise<boolean>;
}

/**
 * Traduit un code d'erreur serveur en phrase française.
 *
 * Un code INCONNU n'est pas absorbé en « une erreur est survenue » : il est
 * affiché tel quel, pour qu'un incident reste diagnosticable depuis une
 * capture d'écran d'élève.
 */
function messageDErreur(brut: string): string {
  const codes: Readonly<Record<string, string>> = {
    ELEVE_INCONNU: "Ton compte élève n'a pas été reconnu. Reconnecte-toi puis réessaie.",
    DATE_MANQUANTE: "La date du repas est manquante.",
    REPAS_PRESCRIT_INACCESSIBLE: "Ce repas ne fait pas partie de ton plan.",
    REPAS_INACCESSIBLE: "Ce repas n'est pas le tien.",
    REPAS_INVALIDE: "Donne un nom à ce repas.",
    REPAS_NON_MODIFIABLE: "Un repas prescrit par ton coach ne peut pas être renommé.",
    REPAS_NON_SUPPRIMABLE: "Un repas prescrit par ton coach ne peut pas être supprimé.",
    LIBELLE_VIDE: "Le nom ne peut pas être vide.",
    ALIMENT_INACCESSIBLE: "Cet aliment n'est plus disponible dans le catalogue.",
    PRODUIT_INACCESSIBLE: "Ce produit n'est plus disponible. Recherche-le à nouveau.",
    ENTREE_INACCESSIBLE: "Cet aliment n'est pas le tien.",
    QUANTITE_INVALIDE: "La quantité doit être supérieure à zéro.",
    MACROS_INVALIDES: "Les valeurs nutritionnelles doivent être positives.",
    UNITE_INCOMPATIBLE: "Cette unité ne convient pas à cet aliment.",
    PIECE_SANS_POIDS: "Cet aliment n'indique pas ce que pèse une pièce : saisis un poids en grammes.",
    PIECE_UNIQUEMENT_EN_GRAMMES:
      "La pièce n'est disponible que pour un aliment mesuré en grammes.",
    ENTREE_SANS_REFERENCE: "Cet aliment n'a pas de référence exploitable : supprime-le et resaisis-le.",
    SUPABASE_INDISPONIBLE: "La connexion à ton espace est indisponible.",
  };
  for (const [code, phrase] of Object.entries(codes)) {
    if (brut.includes(code)) return phrase;
  }
  return `L'enregistrement a échoué (${brut}).`;
}

export function useConsumedMeals(dates: readonly string[], actif: boolean): ConsumedMealsState {
  const [loading, setLoading] = useState(actif);
  const [error, setError] = useState<string | null>(null);
  const [enCours, setEnCours] = useState(false);
  const [meals, setMeals] = useState<readonly ConsumedMeal[]>([]);
  const [enregistres, setEnregistres] = useState<ReadonlySet<string>>(() => new Set());
  const [validees, setValidees] = useState<ReadonlyMap<string, CompositionValidee>>(() => new Map());
  /**
   * B-04 — les états d'analyse photo, par repas. `null` : lecture impossible,
   * donc TOUS les repas sont `inconnu` et aucun lancement n'est proposé.
   */
  const [etatsAnalyse, setEtatsAnalyse] = useState<ReadonlyMap<string, EtatAnalyseRepas> | null>(
    null,
  );
  const [lancements, setLancements] = useState<ReadonlySet<string>>(() => new Set());
  const [accesPhotoIa, setAccesPhotoIa] = useState(false);
  /*
   * ⚠️ DOUBLÉS PAR DES `ref`, LUS SEULEMENT DANS LES CALLBACKS ASYNCHRONES :
   * après `await charger()`, la fermeture de l'appelant porte encore l'état
   * d'avant la relecture. Le rendu, lui, lit les états React.
   */
  const etatsRef = useRef<ReadonlyMap<string, EtatAnalyseRepas> | null>(null);
  const lancementsRef = useRef<ReadonlySet<string>>(new Set());

  const requête = useRef(0);
  const enCoursRef = useRef(false);
  // Les dates sont un tableau littéral recréé à chaque rendu : on compare leur
  // CONTENU, sinon l'effet se relancerait indéfiniment.
  const clé = dates.join(",");

  const charger = useCallback(async (): Promise<void> => {
    if (!actif || clé === "") {
      setMeals([]);
      setEnregistres(new Set());
      setValidees(new Map());
      etatsRef.current = new Map();
      setEtatsAnalyse(etatsRef.current);
      setLoading(false);
      return;
    }
    const numéro = ++requête.current;
    try {
      const supabase = createSupabaseBrowserClient();
      // `createSupabaseBrowserClient` rend `null` quand la configuration
      // Supabase est absente. On le dit, plutôt que d'afficher une journée
      // vide qui se lirait comme « tu n'as rien mangé ».
      if (!supabase) {
        setError("La connexion à ton espace est indisponible.");
        return;
      }
      // L'ÉLÈVE CONNECTÉ, explicitement. Ce hook sert l'écran de l'élève : la
      // RLS ne laisse passer que lui, et le nommer ici demanderait de connaître
      // son `students.id` — que cet écran n'a pas, et n'a pas besoin d'avoir.
      // ⚠️ LES DEUX LECTURES ENSEMBLE. L'état « déjà enregistré » et la
      // consommation décrivent le même écran : les charger séparément
      // laisserait une fenêtre où le bouton ment.
      //
      // ⚠️ C0 — LA COMPOSITION VALIDÉE REJOINT LE MÊME LOT. Elle décrit le même
      // écran que les deux autres : la charger à part laisserait une fenêtre
      // où le bouton dirait « valider » sur un repas déjà validé.
      //
      // ⚠️ B-04 — L'ÉTAT D'ANALYSE PHOTO REJOINT LE MÊME LOT, pour la même
      // raison : chargé à part, il laisserait une fenêtre où « Lancer
      // l'analyse » s'afficherait sur un repas déjà analysé. Il dépend des
      // identifiants de repas, donc il est chaîné à leur lecture — mais les
      // états React ne sont posés qu'une fois TOUT lu.
      const [{ lus, etats }, marques, compositions, acces] = await Promise.all([
        readConsumedMeals(supabase, clé.split(","), { portee: "eleve-connecte" }).then(
          async (repasLus) => {
            const ids = repasLus.map((r) => r.id);
            try {
              const { lignes, enregistrees } = await lireAnalysesPhotoDesRepas(supabase, ids);
              return { lus: repasLus, etats: etatsParRepas(ids, lignes, enregistrees) };
            } catch {
              // ⚠️ FERMÉ PAR DÉFAUT : une lecture ratée n'est pas « aucune
              // analyse ». `null` rend tous les repas `inconnu`.
              return { lus: repasLus, etats: null };
            }
          },
        ),
        lireRepasStructuresEnregistres(supabase, clé.split(",")),
        lireCompositionsValidees(supabase, clé.split(",")),
        // ⚠️ LOT 2 — une lecture ratée de l'accès ne fait pas échouer le
        // journal : elle masque seulement le bouton photo.
        lireAccesPhotoIaEleve(supabase).catch(() => false),
      ]);
      if (requête.current !== numéro) return;
      setAccesPhotoIa(acces);
      setMeals(lus);
      setEnregistres(marques);
      setValidees(compositions);
      etatsRef.current = etats;
      setEtatsAnalyse(etats);
      setError(null);
    } catch (erreur) {
      if (requête.current !== numéro) return;
      console.error("[useConsumedMeals]", erreur);
      setError("Ta consommation n'a pas pu être chargée. Vérifie ta connexion puis réessaie.");
    } finally {
      if (requête.current === numéro) setLoading(false);
    }
  }, [actif, clé]);

  // Chargement initial isolé : l'appel qui met l'état à jour reste imbriqué
  // dans une fonction locale à l'effet plutôt qu'appelé directement, comme
  // partout ailleurs dans ce dépôt (règle react-hooks/set-state-in-effect).
  useEffect(() => {
    let annulé = false;
    async function lire() {
      if (annulé) return;
      await charger();
    }
    void lire();
    return () => {
      annulé = true;
    };
  }, [charger]);

  /**
   * Exécute une écriture, puis RELIT le serveur.
   *
   * Le résultat n'est rendu à l'appelant qu'après la relecture : quand une
   * fonction rend `true`, ce qui est affiché vient déjà du serveur.
   */
  const écrire = useCallback(
    async <T,>(action: (client: ClientSupabase) => Promise<T>): Promise<T | null> => {
      if (enCoursRef.current) return null;
      enCoursRef.current = true;
      setEnCours(true);
      setError(null);
      try {
        const supabase = createSupabaseBrowserClient();
        if (!supabase) throw new Error("SUPABASE_INDISPONIBLE");
        const résultat = await action(supabase);
        await charger();
        return résultat;
      } catch (erreur) {
        const brut = erreur instanceof Error ? erreur.message : String(erreur);
        console.error("[useConsumedMeals] écriture", erreur);
        setError(messageDErreur(brut));
        return null;
      } finally {
        enCoursRef.current = false;
        setEnCours(false);
      }
    },
    [charger],
  );

  return {
    loading,
    error,
    enCours,
    meals,
    repasStructuresEnregistres: enregistres,
    compositionsValidees: validees,
    refetch: charger,
    effacerErreur: () => setError(null),

    etatAnalysePhoto: (id) => etatPour(etatsAnalyse, lancements, id),
    accesPhotoIa,
    debuterAnalysePhoto: (id) => {
      const suivants = new Set(lancementsRef.current);
      suivants.add(id);
      lancementsRef.current = suivants;
      setLancements(suivants);
    },
    terminerAnalysePhoto: async (id) => {
      // ⚠️ LA RELECTURE PRÉCÈDE LA LEVÉE DU VERROU : dans l'ordre inverse, un
      // rendu intermédiaire montrerait l'ancien état de la base — `aucune` —
      // et le bouton de lancement le temps d'un aller-retour.
      await charger();
      const suivants = new Set(lancementsRef.current);
      suivants.delete(id);
      lancementsRef.current = suivants;
      setLancements(suivants);
      return etatPour(etatsRef.current, suivants, id);
    },
    actualiserAnalysePhoto: async (id) => {
      await charger();
      return etatPour(etatsRef.current, lancementsRef.current, id);
    },

    ouvrirPrescrit: (mealId, date) => écrire((c) => ouvrirRepasPrescrit(c, mealId, date)),
    enregistrerAnalysePhoto: (analyseId, entrees) =>
      écrire((c) => enregistrerAnalysePhotoRepas(c, analyseId, entrees)),
    enregistrerRepasStructure: (mealId, date, items) =>
      écrire((c) => enregistrerRepasStructure(c, mealId, date, items)),
    validerChoixRepas: (mealId, date, items) =>
      écrire((c) => validerChoixRepas(c, mealId, date, items)),
    creerRepas: (date, libellé) => écrire((c) => creerRepasEleve(c, date, libellé)),
    renommerRepas: async (id, libellé) =>
      (await écrire((c) => renommerRepasEleve(c, id, libellé).then(() => true))) === true,
    supprimerRepas: async (id) =>
      (await écrire((c) => supprimerRepasEleve(c, id).then(() => true))) === true,
    ajouterCatalogue: async (repas, food, quantité, unité) =>
      (await écrire((c) =>
        ajouterAlimentCatalogue(c, repas, food, quantité, unité).then(() => true),
      )) === true,
    ajouterManuel: async (repas, libellé, quantité, unité, p, g, l) =>
      (await écrire((c) =>
        ajouterAlimentManuel(c, repas, libellé, quantité, unité, p, g, l).then(() => true),
      )) === true,
    ajouterProduit: async (repas, produit, quantité, unité) =>
      (await écrire((c) =>
        ajouterAlimentProduit(c, repas, produit, quantité, unité).then(() => true),
      )) === true,
    corrigerQuantité: async (entryId, quantité, unité) =>
      (await écrire((c) => modifierQuantiteEntree(c, entryId, quantité, unité).then(() => true))) ===
      true,
    supprimerAliment: async (entryId) =>
      (await écrire((c) => supprimerEntree(c, entryId).then(() => true))) === true,
  };
}
