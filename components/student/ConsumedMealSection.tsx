"use client";

import { useState } from "react";
import { Camera, Check, Pencil, Plus, Trash2, UtensilsCrossed } from "lucide-react";

import { AddFoodSheet, type RaccourcisAlimentsUI } from "@/components/student/AddFoodSheet";
import { ConsumedFoodBar } from "@/components/student/ConsumedFoodBar";
import { ConsumedFoodDetailSheet } from "@/components/student/ConsumedFoodDetailSheet";
import { AnalysePhotoSheet } from "@/components/student/AnalysePhotoSheet";
import { PhotoRepasSheet } from "@/components/student/PhotoRepasSheet";
import { NBSP, formatDecimalFr, formatIntegerFr } from "@/lib/nutrition/basis-points";
import type { EntreeJournal } from "@/lib/nutrition/analyse-photo-client";
import {
  actualiserSelon,
  boutonPhotoVisible,
  etatSelonSuivi,
  lancementAutorise,
  terminerSelon,
  type SuiviAnalysePhoto,
} from "@/lib/nutrition/etat-analyse-repas";
import type { PhotoRepasPreparee } from "@/lib/nutrition/photo-repas-image";
import {
  type ConsumedMeal,
  type ConsumedUnit,
  TOTAUX_VIDES,
  remainingForTarget,
  totalsForMeal,
} from "@/lib/nutrition/consumed";

/**
 * « CE QUE J'AI MANGÉ » — le bloc de CONSOMMATION d'un repas.
 *
 * ────────────────────────────────────────────────────────────────────────────
 * PRESCRIPTION ET CONSOMMATION NE SE MÉLANGENT JAMAIS
 * ────────────────────────────────────────────────────────────────────────────
 * Ce composant ne rend RIEN de ce que le coach a écrit : ni titre de repas, ni
 * texte alimentaire, ni notes. Il vit SOUS la prescription, derrière un
 * séparateur et un intitulé explicite. Un élève qui n'utilise pas le suivi
 * retrouve son plan exactement comme avant — ce bloc se réduit alors à une
 * seule ligne : le bouton d'ajout.
 *
 * ────────────────────────────────────────────────────────────────────────────
 * LE CONTENEUR NAÎT DU PREMIER ACTE RÉEL
 * ────────────────────────────────────────────────────────────────────────────
 * `repas` vaut `null` tant qu'aucun aliment n'a été saisi : afficher la page
 * n'écrit rien en base (§6 de l'énoncé). C'est le clic sur « Ajouter un
 * aliment » qui appelle `ouvrir_repas_prescrit`, et lui seul.
 */
export function ConsumedMealSection({
  repas,
  titre,
  cibleFigée,
  enCours,
  erreur,
  onOuvrirConteneur,
  onAjouterCatalogue,
  onAjouterProduit,
  onAjouterManuel,
  onCorriger,
  onSupprimerAliment,
  onEffacerErreur,
  onEnregistrerAnalyse,
  analysePhoto,
  raccourcis,
}: {
  /** `null` quand rien n'a encore été consommé pour ce repas. */
  repas: ConsumedMeal | null;
  titre: string;
  /** Vrai pour un repas prescrit : on affiche alors CONSOMMÉ *et* RESTANT. */
  cibleFigée: boolean;
  enCours: boolean;
  erreur: string | null;
  /** Obtient ou crée le conteneur. Rend son identifiant, ou `null` en échec. */
  onOuvrirConteneur: () => Promise<string | null>;
  onAjouterCatalogue: (
    consumedMealId: string,
    foodId: string,
    quantité: number,
    unité: ConsumedUnit,
  ) => Promise<boolean>;
  onAjouterProduit?: (
    consumedMealId: string,
    productId: string,
    quantité: number,
    unité: ConsumedUnit,
  ) => Promise<boolean>;
  onAjouterManuel: (
    consumedMealId: string,
    libellé: string,
    quantité: number,
    unité: "g" | "ml",
    p: number,
    g: number,
    l: number,
  ) => Promise<boolean>;
  /** Favoris et récents (A5) — traversent l'écran sans y être calculés. */
  raccourcis?: RaccourcisAlimentsUI;
  onCorriger: (entryId: string, quantité: number, unité: ConsumedUnit) => Promise<boolean>;
  onSupprimerAliment: (entryId: string) => Promise<boolean>;
  onEffacerErreur: () => void;
  /** PHOTO REPAS IA — P3 : écriture transactionnelle d'une analyse validée. */
  onEnregistrerAnalyse: (
    analyseId: string,
    entrees: readonly EntreeJournal[],
  ) => Promise<number | null>;
  /**
   * PHOTO REPAS IA — CORRECTION B-04 : l'état d'analyse photo des repas, LU EN
   * BASE, et le verrou de lancement.
   *
   * ⚠️ REMPLACE `analyseDejaFaite?: boolean`. La correction A-P3-13 avait
   * ajouté ce booléen sur toute la chaîne, mais aucun appelant ne le
   * fournissait : il valait toujours `false`, et « Lancer l'analyse »
   * s'affichait sur un repas déjà analysé. Absent, ce suivi rend l'état
   * `inconnu` — fermé : aucun lancement n'est proposé.
   */
  analysePhoto?: SuiviAnalysePhoto;
}) {
  const [ajoutOuvert, setAjoutOuvert] = useState(false);
  const [conteneurCible, setConteneurCible] = useState<string | null>(null);
  const [photoOuverte, setPhotoOuverte] = useState(false);
  /**
   * La photo préparée qui attend son analyse — P3.
   *
   * ⚠️ UN ÉTAT, PAS UN APPEL IMMÉDIAT. La capture rend sa photo, l'analyse
   * s'ouvre, et rien ne part avant que l'élève n'appuie : un appel au montage
   * serait payant à chaque photo prise pour rien.
   */
  const [photoAAnalyser, setPhotoAAnalyser] = useState<PhotoRepasPreparee | null>(null);
  const [entréeOuverte, setEntréeOuverte] = useState<string | null>(null);
  const [ouverture, setOuverture] = useState(false);

  const entrées = repas?.entries ?? [];
  const consommé = repas ? totalsForMeal(repas) : TOTAUX_VIDES;
  /*
   * ⚠️ B-04 — L'ÉTAT D'ANALYSE EST LU AU RENDU, POUR LE CONTENEUR VISÉ. Le
   * conteneur peut naître pendant l'ouverture (repas prescrit encore vide) :
   * l'interroger à cet instant donne l'état relu juste après sa création.
   */
  const etatCible = etatSelonSuivi(analysePhoto, conteneurCible);
  const etatPhoto = etatSelonSuivi(analysePhoto, photoAAnalyser?.consumedMealId ?? null);
  const restant = cibleFigée ? remainingForTarget(repas?.target ?? null, consommé) : null;
  const détail = entrées.find((e) => e.id === entréeOuverte) ?? null;

  /**
   * Ouvre la feuille d'ajout — en créant le conteneur AVANT, s'il n'existe pas.
   *
   * L'ordre compte : sans conteneur, la RPC d'ajout n'aurait rien à viser.
   * Et si l'ouverture échoue, la feuille ne s'ouvre pas du tout, plutôt que de
   * laisser l'élève remplir un formulaire qui ne pourra pas s'enregistrer.
   */
  async function ouvrirAjout() {
    if (ouverture || enCours) return;
    onEffacerErreur();
    if (repas) {
      setConteneurCible(repas.id);
      setAjoutOuvert(true);
      return;
    }
    setOuverture(true);
    const id = await onOuvrirConteneur();
    setOuverture(false);
    if (id) {
      setConteneurCible(id);
      setAjoutOuvert(true);
    }
  }

  /**
   * PHOTO REPAS IA — LOT P2.
   *
   * ⚠️ MIROIR EXACT DE `ouvrirAjout`, ET C'EST DÉLIBÉRÉ. La photo a besoin du
   * MÊME identifiant stable que l'ajout d'aliment : `consumed_meals.id`. On
   * réemploie donc `onOuvrirConteneur()` plutôt que d'inventer un second
   * chemin de création — il n'y a qu'une façon d'obtenir ce conteneur, et
   * c'est celle-là.
   *
   * ⚠️ L'EFFET DE BORD EST LE MÊME QUE CELUI DU BOUTON « Ajouter un aliment » :
   * si le repas n'existe pas encore, une ligne `consumed_meals` est créée. Ce
   * n'est pas un effet propre à la photo, et surtout AUCUNE analyse n'est
   * ouverte : ce lot n'écrit rien dans `meal_photo_analyses`.
   */
  async function ouvrirPhoto() {
    if (ouverture || enCours) return;
    onEffacerErreur();
    if (repas) {
      setConteneurCible(repas.id);
      setPhotoOuverte(true);
      return;
    }
    setOuverture(true);
    const id = await onOuvrirConteneur();
    setOuverture(false);
    if (id) {
      setConteneurCible(id);
      setPhotoOuverte(true);
    }
  }

  return (
    <div data-guide="nutrition-journal" className="mt-3 border-t border-dashed border-border pt-3">
      <div className="flex items-center justify-between gap-2">
        <h5 className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-widest text-muted-foreground">
          <UtensilsCrossed size={12} aria-hidden="true" />
          Ce que j&apos;ai mangé
        </h5>
        {entrées.length > 0 && (
          <span className="text-xs font-bold tabular-nums text-foreground">
            {formatIntegerFr(consommé.kcal)}
            {NBSP}kcal
          </span>
        )}
      </div>

      {entrées.length > 0 && (
        <ul className="mt-2 flex flex-col gap-1.5">
          {entrées.map((entrée, position) => (
            /* L'ancre est posée sur la PREMIÈRE ligne seulement : la visite
               montre à quoi ressemble une ligne de journal, pas les douze. */
            <li key={entrée.id} {...(position === 0 ? { "data-guide": "nutrition-journal-ligne" } : {})}>
              <ConsumedFoodBar
                entrée={entrée}
                désactivé={enCours}
                onOuvrir={() => {
                  onEffacerErreur();
                  setEntréeOuverte(entrée.id);
                }}
              />
            </li>
          ))}
        </ul>
      )}

      {entrées.length > 0 && (
        <div
          data-guide="nutrition-journal-total"
          className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs tabular-nums text-muted-foreground"
        >
          <span>
            Consommé : P{NBSP}
            {formatDecimalFr(consommé.proteinG, 1)}
            {NBSP}g · G{NBSP}
            {formatDecimalFr(consommé.carbG, 1)}
            {NBSP}g · L{NBSP}
            {formatDecimalFr(consommé.fatG, 1)}
            {NBSP}g
          </span>
          {restant && (
            <span className={restant.kcal < 0 ? "font-semibold text-destructive" : ""}>
              Restant : {formatIntegerFr(restant.kcal)}
              {NBSP}kcal
            </span>
          )}
        </div>
      )}

      {/* ANCRE DE VISITE GUIDÉE — et le geste reste celui de l'élève.
          `ouvrirAjout()` crée un conteneur de repas en base quand il n'en
          existe pas encore pour ce créneau. La visite guidée ne presse donc
          JAMAIS ce bouton : son étape déclare `gesteAttendu`, met le bouton en
          lumière et laisse l'élève appuyer. Écrire une ligne en base pour
          illustrer une explication serait exactement ce que cette visite
          s'interdit.

          Ce composant est rendu une fois par repas : à l'écran, plusieurs
          éléments portent cet attribut. Le guide retient le premier, c'est-à-dire
          le premier repas de la journée — un choix stable et lisible. */}
      <button
        type="button"
        data-guide="nutrition-ajout-ouvrir"
        onClick={() => void ouvrirAjout()}
        disabled={enCours || ouverture}
        className="pressable mt-2 flex min-h-[44px] w-full items-center justify-center gap-2 rounded-control border border-dashed border-border text-xs font-bold uppercase tracking-widest text-muted-foreground transition-colors hover:border-primary hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 disabled:cursor-not-allowed disabled:opacity-40"
      >
        <Plus size={14} />
        {ouverture ? "Ouverture…" : "Ajouter un aliment"}
      </button>

      {/* ⚠️ SECOND BOUTON, ET NON UN REMPLACEMENT. La saisie à la main reste
          le chemin principal : la photo s'ajoute à côté, elle ne s'impose à
          personne. Disponible sur les repas PRESCRITS comme sur les repas
          LIBRES, puisque ce composant sert les deux.

          ⚠️ LOT 2 (13/12/2026) — ABSENT si l'élève n'a pas accès à Photo IA
          (`boutonPhotoVisible`). Confort d'affichage seulement : la route
          répond 403 et `ouvrir_analyse_photo` rend `non_autorise` quoi que
          montre l'écran. */}
      {boutonPhotoVisible(analysePhoto) && (
        <button
          type="button"
          data-action="photographier-repas"
          onClick={() => void ouvrirPhoto()}
          disabled={enCours || ouverture}
          className="pressable mt-2 flex min-h-[44px] w-full items-center justify-center gap-2 rounded-control border border-dashed border-border text-xs font-bold uppercase tracking-widest text-muted-foreground transition-colors hover:border-primary hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 disabled:cursor-not-allowed disabled:opacity-40"
        >
          <Camera size={14} aria-hidden="true" />
          {ouverture ? "Ouverture…" : "Photographier mon repas"}
        </button>
      )}

      {erreur && !ajoutOuvert && !détail && (
        <p className="mt-2 rounded-control border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
          {erreur}
        </p>
      )}

      {ajoutOuvert && conteneurCible && (
        <AddFoodSheet
          titreRepas={titre}
          enCours={enCours}
          erreur={erreur}
          onFermer={() => {
            setAjoutOuvert(false);
            onEffacerErreur();
          }}
          onAjouterCatalogue={async (foodId, quantité, unité) => {
            const ok = await onAjouterCatalogue(conteneurCible, foodId, quantité, unité);
            if (ok) setAjoutOuvert(false);
            return ok;
          }}
          onAjouterProduit={
            onAjouterProduit
              ? async (productId, quantité, unité) => {
                  const ok = await onAjouterProduit(conteneurCible, productId, quantité, unité);
                  if (ok) setAjoutOuvert(false);
                  return ok;
                }
              : undefined
          }
          raccourcis={raccourcis}
          onAjouterManuel={async (libellé, quantité, unité, p, g, l) => {
            const ok = await onAjouterManuel(conteneurCible, libellé, quantité, unité, p, g, l);
            if (ok) setAjoutOuvert(false);
            return ok;
          }}
        />
      )}

      {/* ⚠️ B-04 — LA CAPTURE N'EST PROPOSÉE QUE SI LE LANCEMENT L'EST. Sinon
          le même geste ouvre la feuille d'analyse SANS photo, sur l'état
          existant : résultat, attente ou incertitude. Le choix est refait à
          chaque rendu ; si l'état change pendant que la feuille est ouverte,
          l'écran suit la base. */}
      {photoOuverte && conteneurCible && !lancementAutorise(etatCible) && (
        <AnalysePhotoSheet
          titreRepas={titre}
          photo={null}
          etatExistant={etatCible}
          onDebuter={() => analysePhoto?.debuter(conteneurCible)}
          onTerminer={() => terminerSelon(analysePhoto, conteneurCible)}
          onActualiser={() => actualiserSelon(analysePhoto, conteneurCible)}
          onFermer={() => setPhotoOuverte(false)}
          onReprendrePhoto={() => setPhotoOuverte(true)}
          onEnregistrer={onEnregistrerAnalyse}
        />
      )}

      {photoOuverte && conteneurCible && lancementAutorise(etatCible) && (
        <PhotoRepasSheet
          titreRepas={titre}
          consumedMealId={conteneurCible}
          /* ⚠️ B-04 : toujours `false` dans cette branche, par construction.
             Câblé malgré tout sur l'état réel : la valeur dit la vérité même
             si la condition ci-dessus venait à changer. */
          analyseDejaFaite={!lancementAutorise(etatCible)}
          onFermer={() => setPhotoOuverte(false)}
          /* ⚠️ P3 — LA CAPTURE PASSE LA MAIN, ELLE NE L'ANALYSE PAS. La photo
             préparée est confiée à `AnalysePhotoSheet`, qui ouvre le droit P1
             et appelle le serveur. `PhotoRepasSheet` reste inchangée : ses
             six assertions de périmètre (PERIMETRE-01 à 06) interdisent qu'une
             analyse y figure, et elles disent vrai. */
          onPhotoPrete={(preparee) => {
            setPhotoOuverte(false);
            setPhotoAAnalyser(preparee);
          }}
        />
      )}

      {photoAAnalyser !== null && (
        <AnalysePhotoSheet
          titreRepas={titre}
          photo={photoAAnalyser}
          etatExistant={etatPhoto}
          onDebuter={() => analysePhoto?.debuter(photoAAnalyser.consumedMealId)}
          onTerminer={() => terminerSelon(analysePhoto, photoAAnalyser.consumedMealId)}
          onActualiser={() => actualiserSelon(analysePhoto, photoAAnalyser.consumedMealId)}
          onFermer={() => setPhotoAAnalyser(null)}
          /* ⚠️ REPRENDRE EST GRATUIT ET ILLIMITÉ : on referme l'analyse et on
             rouvre la capture, sans toucher au droit P1 — rien n'a été
             consommé tant que l'analyse n'a pas été lancée. */
          onReprendrePhoto={() => {
            setPhotoAAnalyser(null);
            setPhotoOuverte(true);
          }}
          /* ⚠️ UNE SEULE VOIE, TRANSACTIONNELLE — CORRECTIONS A-P3-03 ET
             A-P3-07. Les trois callbacks par aliment ont été remplacés par
             `enregistrer_analyse_photo`, qui écrit tout ou rien, estampille
             `analysis_id` et reste neutre au rejeu. Ce n'est pas un second
             système de journal : la fonction SQL délègue aux trois RPC
             existantes, qui recalculent les macros depuis la source.

             ⚠️ L'identifiant du repas n'est plus passé ici : la RPC le lit
             sur la tentative d'analyse, donc sur une ligne que l'élève ne
             peut pas forger. */
          onEnregistrer={onEnregistrerAnalyse}
        />
      )}

      {détail && (
        <ConsumedFoodDetailSheet
          entrée={détail}
          enCours={enCours}
          erreur={erreur}
          onFermer={() => {
            setEntréeOuverte(null);
            onEffacerErreur();
          }}
          onCorriger={async (quantité, unité) => {
            const ok = await onCorriger(détail.id, quantité, unité);
            if (ok) setEntréeOuverte(null);
            return ok;
          }}
          onSupprimer={async () => {
            const ok = await onSupprimerAliment(détail.id);
            if (ok) setEntréeOuverte(null);
            return ok;
          }}
        />
      )}
    </div>
  );
}

/**
 * UN REPAS LIBRE — Collation, Restaurant, Post-entraînement…
 *
 * Il n'affiche AUCUNE cible : il n'en a pas, et la contrainte
 * `consumed_meals_student_has_no_target` interdit qu'il en porte une. Seul le
 * TOTAL consommé apparaît.
 *
 * Renommable et supprimable, contrairement à un repas prescrit. Deux
 * collations du même nom le même jour sont deux lignes distinctes : la clé
 * React est l'identifiant, jamais le libellé.
 */
export function StudentMealCard({
  repas,
  enCours,
  erreur,
  onRenommer,
  onSupprimerRepas,
  onAjouterCatalogue,
  onAjouterProduit,
  onAjouterManuel,
  onCorriger,
  onSupprimerAliment,
  onEffacerErreur,
  onEnregistrerAnalyse,
  analysePhoto,
  raccourcis,
}: {
  repas: ConsumedMeal;
  enCours: boolean;
  erreur: string | null;
  onRenommer: (libellé: string) => Promise<boolean>;
  onSupprimerRepas: () => Promise<boolean>;
  onAjouterCatalogue: (
    consumedMealId: string,
    foodId: string,
    quantité: number,
    unité: ConsumedUnit,
  ) => Promise<boolean>;
  onAjouterProduit?: (
    consumedMealId: string,
    productId: string,
    quantité: number,
    unité: ConsumedUnit,
  ) => Promise<boolean>;
  onAjouterManuel: (
    consumedMealId: string,
    libellé: string,
    quantité: number,
    unité: "g" | "ml",
    p: number,
    g: number,
    l: number,
  ) => Promise<boolean>;
  /** Favoris et récents (A5) — traversent l'écran sans y être calculés. */
  raccourcis?: RaccourcisAlimentsUI;
  onCorriger: (entryId: string, quantité: number, unité: ConsumedUnit) => Promise<boolean>;
  onSupprimerAliment: (entryId: string) => Promise<boolean>;
  onEffacerErreur: () => void;
  /** PHOTO REPAS IA — P3 : écriture transactionnelle d'une analyse validée. */
  onEnregistrerAnalyse: (
    analyseId: string,
    entrees: readonly EntreeJournal[],
  ) => Promise<number | null>;
  /**
   * PHOTO REPAS IA — CORRECTION B-04 : l'état d'analyse photo des repas, LU EN
   * BASE, et le verrou de lancement.
   *
   * ⚠️ REMPLACE `analyseDejaFaite?: boolean`. La correction A-P3-13 avait
   * ajouté ce booléen sur toute la chaîne, mais aucun appelant ne le
   * fournissait : il valait toujours `false`, et « Lancer l'analyse »
   * s'affichait sur un repas déjà analysé. Absent, ce suivi rend l'état
   * `inconnu` — fermé : aucun lancement n'est proposé.
   */
  analysePhoto?: SuiviAnalysePhoto;
}) {
  const [renomme, setRenomme] = useState(false);
  const [libellé, setLibellé] = useState(repas.label);
  const [confirmeSuppression, setConfirmeSuppression] = useState(false);

  return (
    <article className="rounded-panel border border-border bg-card p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        {renomme ? (
          <div className="flex w-full gap-2">
            <input
              type="text"
              value={libellé}
              onChange={(e) => setLibellé(e.target.value)}
              aria-label="Nom du repas"
              className="min-h-[44px] w-full rounded-control border border-border bg-background px-3 py-2 text-sm text-foreground focus:border-primary focus:outline-none"
            />
            <button
              type="button"
              onClick={async () => {
                if (await onRenommer(libellé.trim())) setRenomme(false);
              }}
              disabled={enCours || libellé.trim() === ""}
              aria-label="Valider le nom"
              className="pressable flex min-h-[44px] w-11 flex-shrink-0 items-center justify-center rounded-control bg-primary text-primary-foreground transition-colors hover:bg-primary-hover disabled:opacity-40"
            >
              <Check size={16} />
            </button>
          </div>
        ) : (
          <>
            <h4 className="text-sm font-bold uppercase tracking-wide text-foreground">
              {repas.label}
            </h4>
            <div className="flex gap-1">
              <button
                type="button"
                onClick={() => {
                  setLibellé(repas.label);
                  setRenomme(true);
                }}
                disabled={enCours}
                aria-label={`Renommer ${repas.label}`}
                className="pressable flex h-9 w-9 items-center justify-center rounded-control text-muted-foreground transition-colors hover:bg-surface-soft hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 disabled:opacity-40"
              >
                <Pencil size={14} />
              </button>
              <button
                type="button"
                onClick={() => setConfirmeSuppression(true)}
                disabled={enCours}
                aria-label={`Supprimer ${repas.label}`}
                className="pressable flex h-9 w-9 items-center justify-center rounded-control text-muted-foreground transition-colors hover:bg-surface-soft hover:text-destructive focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-destructive/40 disabled:opacity-40"
              >
                <Trash2 size={14} />
              </button>
            </div>
          </>
        )}
      </div>

      <p className="mt-0.5 text-[11px] uppercase tracking-wide text-muted-foreground">
        Repas ajouté par toi · aucun objectif coach
      </p>

      {confirmeSuppression && (
        <div className="mt-3 rounded-panel border border-destructive/40 bg-destructive/5 p-3">
          {/* FORMULATION FIXE, quel que soit le nombre d'aliments. La version
              dynamique disait « et les 0 aliment qu'il contient ? » sur un
              repas vide, et imposait une pluralisation qui se collait aux mots
              au rendu. « tout son contenu » couvre les trois cas — zéro, un,
              plusieurs — sans compter ni accorder quoi que ce soit. */}
          <p className="text-sm text-foreground">
            Supprimer «&nbsp;{repas.label}&nbsp;» et tout son contenu&nbsp;?
          </p>
          <div className="mt-3 flex gap-2">
            <button
              type="button"
              onClick={() => void onSupprimerRepas()}
              disabled={enCours}
              className="pressable min-h-[44px] flex-1 rounded-control bg-destructive py-2 text-xs font-bold uppercase tracking-widest text-destructive-foreground transition-opacity hover:opacity-90 disabled:opacity-40"
            >
              {enCours ? "Suppression…" : "Supprimer"}
            </button>
            <button
              type="button"
              onClick={() => setConfirmeSuppression(false)}
              disabled={enCours}
              className="pressable min-h-[44px] flex-1 rounded-control border border-border py-2 text-xs uppercase tracking-widest text-muted-foreground transition-colors hover:text-foreground disabled:opacity-40"
            >
              Annuler
            </button>
          </div>
        </div>
      )}

      <ConsumedMealSection
        repas={repas}
        titre={repas.label}
        cibleFigée={false}
        enCours={enCours}
        erreur={erreur}
        onOuvrirConteneur={async () => repas.id}
        onAjouterCatalogue={onAjouterCatalogue}
        onAjouterProduit={onAjouterProduit}
        onAjouterManuel={onAjouterManuel}
        onCorriger={onCorriger}
        onSupprimerAliment={onSupprimerAliment}
        onEffacerErreur={onEffacerErreur}
        onEnregistrerAnalyse={onEnregistrerAnalyse}
        analysePhoto={analysePhoto}
        raccourcis={raccourcis}
      />
    </article>
  );
}
