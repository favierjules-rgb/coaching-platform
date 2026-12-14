"use client";

import { useCallback, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AlertTriangle, Check, RotateCcw, Sparkles, X } from "lucide-react";

import { Loader } from "@/components/ui/Loader";
import {
  base64DuBlob,
  corrigerQuantite,
  entreesPourJournal,
  lireReponseAnalyse,
  MESSAGE_INCERTAIN,
  nouvelleCleIdempotence,
  totalCorrige,
  type AlimentAnalyse,
  type EntreeJournal,
  type ReponseAnalyse,
} from "@/lib/nutrition/analyse-photo-client";
import {
  estVerdictResolution,
  libereLeRepas,
  messageResolution,
  type VerdictResolution,
} from "@/lib/nutrition/resolution-incertaine";
import {
  analyseIdInitial,
  etapeInitiale,
  lancementAutorise,
  type EtapeAnalyse,
  type EtatAnalyseRepas,
} from "@/lib/nutrition/etat-analyse-repas";
import { arrondirMacro } from "@/lib/nutrition/analyse-photo-contrat";
import type { PhotoRepasPreparee } from "@/lib/nutrition/photo-repas-image";

/**
 * ════════════════════════════════════════════════════════════════════════════
 * P3 — L'ANALYSE, DANS SA PROPRE FEUILLE
 * ════════════════════════════════════════════════════════════════════════════
 * ⚠️ UNE FEUILLE À PART, ET `PhotoRepasSheet` N'EST PAS TOUCHÉE. La capture
 * de P2 est validée sur appareil réel et scellée par 35 assertions, dont six
 * (`PERIMETRE-01` à `PERIMETRE-06`) interdisent explicitement qu'une analyse
 * y apparaisse. Y greffer P3 aurait obligé à réécrire des tests qui disent
 * vrai. La capture rend donc sa photo par `onPhotoPrete`, et
 * `ConsumedMealSection` ouvre cette feuille-ci avec elle.
 *
 * ⚠️ MÊME PORTAIL VERS `document.body` QUE LA CAPTURE, ET POUR LA MÊME
 * RAISON : le `<main>` de `StudentShell` porte `touch-action: pan-x pan-y`,
 * et la norme interdit à un descendant de réautoriser ce qu'un ancêtre a
 * retiré. Rendue en place, cette feuille perdrait le pincement.
 *
 * ⚠️ L'ANALYSE NE PART QU'À UNE ACTION EXPLICITE. L'écran s'ouvre sur un
 * récapitulatif et un bouton ; aucun effet ne lance l'appel au montage. Un
 * appel au montage serait payant à chaque ouverture accidentelle.
 *
 * ⚠️ UNE CLÉ D'IDEMPOTENCE PAR PHOTO, CRÉÉE À L'OUVERTURE. Un double appui
 * renvoie donc la même clé : la base reconnaît la tentative, la route rend
 * 202 et le fournisseur n'est pas rappelé. Elle ne change qu'avec la photo.
 *
 * ⚠️ CORRECTION B-04 — LA FEUILLE PART DE L'ÉTAT LU EN BASE. Avant, elle
 * s'ouvrait toujours sur « prete » et sa propriété `analyseDejaFaite` valait
 * toujours `false` faute d'appelant. Elle reçoit désormais `etatExistant`,
 * en déduit son étape d'ouverture (`etapeInitiale`), et ne montre « Lancer
 * l'analyse » que si `lancementAutorise(etatExistant)` — évalué À CHAQUE
 * RENDU, pas seulement au montage : un verrou local posé pendant l'appel
 * retire le bouton aussitôt.
 *
 * Les états de l'écran sont la liste NOMMÉE `EtapeAnalyse` :
 * "prete" | "en_cours" | "resultat" | "echec" | "refus" | "incertaine" |
 * "attente" | "deja_enregistree" | "etat_inconnu".
 */

export interface AnalysePhotoSheetProps {
  readonly titreRepas: string;
  /**
   * La photo à analyser, ou `null` quand la feuille s'ouvre pour MONTRER une
   * analyse existante (résultat, attente, incertitude). ⚠️ Sans photo, aucun
   * lancement n'est possible : il n'y a rien à envoyer.
   */
  readonly photo: PhotoRepasPreparee | null;
  readonly onFermer: () => void;
  /**
   * L'état d'analyse du repas, LU EN BASE — correction B-04. Remplace
   * `analyseDejaFaite`, booléen que personne ne fournissait.
   */
  readonly etatExistant: EtatAnalyseRepas;
  /** Pose le verrou local de lancement, avant l'envoi. */
  readonly onDebuter: () => void;
  /** Relit la base après une réponse, lève le verrou, rend le nouvel état. */
  readonly onTerminer: () => Promise<EtatAnalyseRepas>;
  /** Relit la base à la demande de l'élève, rend le nouvel état. */
  readonly onActualiser: () => Promise<EtatAnalyseRepas>;
  /** Reprendre la photo : rend la main à la capture, sans rien consommer. */
  readonly onReprendrePhoto: () => void;
  /**
   * Écrit au journal, EN UNE TRANSACTION — corrections A-P3-03 et A-P3-07.
   *
   * ⚠️ UN SEUL CALLBACK, LÀ OÙ IL Y EN AVAIT TROIS. La feuille bouclait sur
   * `onAjouterCatalogue`, `onAjouterProduit` et `onAjouterManuel`, aliment par
   * aliment : un échec au troisième laissait les deux premiers écrits, et le
   * second appui les dupliquait. Rend le nombre de lignes écrites, `0` si
   * l'analyse était déjà enregistrée, `null` en échec.
   */
  readonly onEnregistrer: (
    analyseId: string,
    entrees: readonly EntreeJournal[],
  ) => Promise<number | null>;
  /*
   * ⚠️ `onAbandonner` SUPPRIMÉ LE 12/12/2026. Décision définitive : un étudiant
   * ne peut jamais transformer lui-même une tentative `uncertain` en `failed`.
   * La feuille ne peut que DEMANDER une vérification au serveur, qui ne
   * libère le repas que sur preuve que l'appel n'est pas parti.
   */
}

export function AnalysePhotoSheet({
  titreRepas,
  photo,
  onFermer,
  etatExistant,
  onDebuter,
  onTerminer,
  onActualiser,
  onReprendrePhoto,
  onEnregistrer,
}: AnalysePhotoSheetProps) {
  /*
   * ⚠️ LES ÉTATS INITIAUX SONT DÉDUITS DE LA BASE, PAR INITIALISEUR — B-04.
   * Aucun effet React au montage : la feuille naît directement sur la bonne
   * étape. (Les tests P3-37 et CABLAGE-03 lisent le texte brut du fichier et
   * refusent jusqu'au NOM du crochet d'effet, commentaires compris.)
   * Démontée puis remontée, elle repart de `etatExistant` tel qu'il est
   * alors : il n'existe aucun chemin qui la rouvre sur « Lancer l'analyse »
   * quand la base dit le contraire.
   */
  const [etape, setEtape] = useState<EtapeAnalyse>(() => etapeInitiale(etatExistant));
  const [aliments, setAliments] = useState<readonly AlimentAnalyse[]>(() =>
    etatExistant.statut === "succeeded" && etatExistant.resultat !== null
      ? etatExistant.resultat.aliments
      : [],
  );
  const [incertitudes, setIncertitudes] = useState<readonly string[]>(() =>
    etatExistant.statut === "succeeded" && etatExistant.resultat !== null
      ? etatExistant.resultat.incertitudes
      : [],
  );
  const [message, setMessage] = useState<string>(() =>
    etatExistant.statut === "uncertain" ? MESSAGE_INCERTAIN : "",
  );
  const [enregistrement, setEnregistrement] = useState(false);
  const [actualisation, setActualisation] = useState(false);
  /**
   * ⚠️ L'IDENTIFIANT DE LA TENTATIVE, RETENU — il est exigé par la RPC
   * transactionnelle et par la vérification serveur d'une tentative
   * incertaine. Sans lui, l'écran ne pourrait ni enregistrer au journal, ni
   * demander cette vérification. B-04 : repris de
   * la base à l'ouverture quand une tentative existe déjà.
   */
  const [analyseId, setAnalyseId] = useState<string | null>(() =>
    analyseIdInitial(etatExistant),
  );

  /**
   * ⚠️ LE SEUL INTERRUPTEUR DU LANCEMENT, ÉVALUÉ À CHAQUE RENDU — B-04. Il ne
   * vaut `false` que sans tentative ou après un échec CERTAIN. Toute autre
   * situation — en cours, réussie, incertaine, ou illisible — le ferme.
   */
  const lancementInterdit = !lancementAutorise(etatExistant);

  /**
   * ⚠️ `useRef`, PAS `useState` : la clé ne doit pas changer au rendu. Posée
   * dans un état, un rendu provoqué par le chargement en créerait une
   * nouvelle et le second envoi d'un double appui deviendrait une seconde
   * tentative — donc un second appel payant.
   */
  const cle = useRef<string>(nouvelleCleIdempotence());

  const appliquer = useCallback((reponse: ReponseAnalyse) => {
    switch (reponse.etat) {
      case "analysee":
        setAnalyseId(reponse.analyseId);
        setAliments(reponse.aliments);
        setIncertitudes(reponse.incertitudes);
        setEtape("resultat");
        return;
      case "incertaine":
        /*
         * ⚠️ NI UN ÉCHEC, NI UNE ANALYSE À RELANCER — CORRECTION A-P3-01.
         * L'appel est parti, l'issue est inconnue : on n'offre donc PAS de
         * « Réessayer », qui paierait peut-être deux fois — ni d'abandon par
         * l'élève (décision du 12/12/2026). La relecture qui suit la réponse
         * dira si une vérification serveur est possible (`appel_emis` faux).
         */
        setAnalyseId(reponse.analyseId);
        setMessage(reponse.message);
        setEtape("incertaine");
        return;
      case "deja_lancee":
        // B-04 : la même tentative tourne déjà. On attend, on ne relance pas.
        setAnalyseId(reponse.analyseId === "" ? null : reponse.analyseId);
        setMessage("");
        setEtape("attente");
        return;
      case "refusee":
        setMessage(reponse.message);
        setEtape("refus");
        return;
      case "echouee":
      case "indisponible":
        setMessage(reponse.message);
        setEtape("echec");
        return;
      default: {
        const jamais: never = reponse;
        return jamais;
      }
    }
  }, []);

  /**
   * Bascule l'écran sur ce que la base dit maintenant — B-04.
   *
   * ⚠️ `aucune` ET `failed` RESTENT SUR L'ÉCHEC, avec son message : l'élève
   * doit lire pourquoi rien n'a abouti, et le bouton « Réessayer » n'y
   * apparaît que parce que `lancementInterdit` est faux.
   */
  const appliquerEtatServeur = useCallback((etat: EtatAnalyseRepas) => {
    setAnalyseId(analyseIdInitial(etat));
    switch (etat.statut) {
      case "aucune":
      case "failed":
        setEtape("echec");
        return;
      case "succeeded":
        if (etat.resultat !== null) {
          setAliments(etat.resultat.aliments);
          setIncertitudes(etat.resultat.incertitudes);
        }
        setEtape(etapeInitiale(etat));
        return;
      case "uncertain":
        setMessage(MESSAGE_INCERTAIN);
        setEtape("incertaine");
        return;
      case "running":
      case "inconnu":
        setEtape(etapeInitiale(etat));
        return;
      default: {
        const jamais: never = etat;
        return jamais;
      }
    }
  }, []);

  const lancer = useCallback(async () => {
    // ⚠️ GARDE REDONDANT AVEC L'AFFICHAGE, ET VOULU : un bouton resté à
    // l'écran le temps d'un rendu ne suffit pas à envoyer.
    if (lancementInterdit || photo === null) return;
    onDebuter();
    setEtape("en_cours");
    setMessage("");
    /*
     * ⚠️ CE QUE L'ON SAIT DE L'ISSUE DÉCIDE DE LA SUITE — B-04. Une réponse
     * lisible (analysée, échouée, incertaine, déjà lancée) dit la vérité ; une
     * réponse illisible ou une coupure réseau, non : la requête a pu être
     * traitée. Dans ce cas, et seulement dans celui-là, l'écran se range à
     * l'état relu en base.
     */
    let issue: "connue" | "a_verifier" | "refus" = "a_verifier";
    try {
      const imageBase64 = await base64DuBlob(photo.blob);
      const reponse = await fetch("/api/student/analyse-photo", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          consumedMealId: photo.consumedMealId,
          idempotencyKey: cle.current,
          imageBase64,
          mime: photo.mime,
          largeur: photo.largeur,
          hauteur: photo.hauteur,
        }),
      });
      const brut: unknown = await reponse.json().catch(() => null);
      const lue = lireReponseAnalyse(reponse.status, brut);
      issue =
        lue.etat === "indisponible" ? "a_verifier" : lue.etat === "refusee" ? "refus" : "connue";
      appliquer(lue);
    } catch {
      // ⚠️ AUCUN DÉTAIL RÉSEAU À L'ÉCRAN : l'élève n'en ferait rien.
      setMessage("L'analyse n'a pas abouti. Réessayez.");
      setEtape("echec");
    } finally {
      /*
       * ⚠️ TOUJOURS RELIRE, QUELLE QUE SOIT L'ISSUE : c'est ce qui lève le
       * verrou local et remet l'écran du repas d'accord avec la base. Le
       * bouton « Réessayer » d'un échec n'apparaît qu'après cette relecture,
       * puisqu'il dépend de `etatExistant`.
       */
      const relu = await onTerminer();
      if (issue === "a_verifier") appliquerEtatServeur(relu);
      else if (issue === "refus" && !lancementAutorise(relu)) appliquerEtatServeur(relu);
    }
  }, [photo, appliquer, appliquerEtatServeur, lancementInterdit, onDebuter, onTerminer]);

  /**
   * « Actualiser » : relire la base à la demande de l'élève — B-04.
   *
   * ⚠️ PRÉCÉDÉ DE LA REPRISE SERVEUR DEPUIS LE 12/12/2026 — réserve R-5. Une
   * tentative restée `running` plus de cinq minutes est tranchée par la base
   * (marquée → `uncertain`, non marquée → `failed`) AVANT la relecture. La
   * route n'appelle jamais le fournisseur. Son échec, réseau compris, ne
   * bloque pas la relecture : l'écran suit toujours la base.
   */
  async function actualiser() {
    if (actualisation) return;
    setActualisation(true);
    try {
      await fetch("/api/student/analyse-photo/reprise", { method: "POST" });
    } catch {
      // Reprise non obtenue : la relecture qui suit dit l'état réel.
    }
    const relu = await onActualiser();
    setActualisation(false);
    appliquerEtatServeur(relu);
  }

  /**
   * La validation : UN SEUL APPEL, TRANSACTIONNEL.
   *
   * ⚠️ CORRECTIONS A-P3-03 ET A-P3-07. La rédaction précédente bouclait sur
   * trois callbacks, aliment par aliment : un échec au troisième laissait les
   * deux premiers écrits, le message invitait à corriger, et le second appui
   * réécrivait les succès — cinq aliments devenaient neuf lignes. La liste
   * part désormais d'un bloc vers `enregistrer_analyse_photo`, qui écrit tout
   * ou rien, estampille chaque ligne avec `analysis_id`, et ne refait rien si
   * cette analyse est déjà enregistrée.
   *
   * ⚠️ LES ALIMENTS NON VERSABLES SONT REFUSÉS AVANT L'APPEL. La transaction
   * annulerait tout de toute façon : autant le dire à l'élève en nommant les
   * aliments à corriger, plutôt que de lui rendre un échec global muet.
   */
  async function valider() {
    if (enregistrement) return;
    if (analyseId === null) {
      setMessage("Cette analyse n'est plus identifiable. Reprenez la photo.");
      return;
    }
    const charge = entreesPourJournal(aliments);
    if (!charge.ok) {
      setMessage(
        `Quantité à préciser pour : ${charge.refuses.join(", ")}.`,
      );
      return;
    }

    setEnregistrement(true);
    const lignes = await onEnregistrer(analyseId, charge.entrees);
    setEnregistrement(false);

    if (lignes === null) {
      // ⚠️ AUCUNE LIGNE N'A SURVÉCU : la transaction a été annulée.
      setMessage("Rien n'a été enregistré. Vérifiez les quantités et réessayez.");
      return;
    }
    if (lignes === 0) {
      // Rejeu : déjà enregistré. Ce n'est pas une erreur.
      setMessage("Ce repas était déjà enregistré.");
      onFermer();
      return;
    }
    onFermer();
  }

  /**
   * Demander au SERVEUR de vérifier une tentative incertaine — 12/12/2026.
   *
   * ⚠️ CE N'EST PAS UN ABANDON. La route dérive l'élève de la session et
   * appelle `resoudre_analyse_incertaine_serveur`, qui ne passe la tentative à
   * `failed` que si `appel_emis` est faux (preuve que rien n'est parti). Sinon,
   * rien ne change. Aucun appel au fournisseur n'est émis par ce chemin.
   */
  async function verifier() {
    if (enregistrement || analyseId === null) return;
    setEnregistrement(true);
    let verdict: VerdictResolution | null = null;
    try {
      const reponse = await fetch("/api/student/analyse-photo/resolution", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ analyseId }),
      });
      const brut: unknown = await reponse.json().catch(() => null);
      const lu = brut !== null && typeof brut === "object" ? (brut as { verdict?: unknown }).verdict : null;
      verdict = estVerdictResolution(lu) ? lu : null;
    } catch {
      verdict = null;
    }
    // Toujours relire : l'écran suit la base, pas la réponse seule.
    const relu = await onActualiser();
    setEnregistrement(false);
    if (verdict === null) {
      setMessage("La vérification n'a pas abouti. Réessayez dans un instant.");
      return;
    }
    setMessage(messageResolution(verdict));
    if (libereLeRepas(verdict)) appliquerEtatServeur(relu);
  }

  const total = totalCorrige(aliments);

  // ⚠️ Sans ce garde, le rendu serveur échoue : `document` n'y existe pas.
  if (typeof document === "undefined") return null;

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Analyser ${titreRepas}`}
      className="fixed inset-0 z-[95] flex items-end justify-center bg-black/70"
    >
      <div className="flex max-h-[92vh] w-full max-w-xl flex-col rounded-t-2xl bg-card">
        <div className="flex items-center justify-between gap-2 border-b border-border px-5 py-4">
          <h2 className="flex items-center gap-2 text-sm font-bold uppercase tracking-widest">
            <Sparkles size={16} aria-hidden="true" />
            Analyser le repas
          </h2>
          <button
            type="button"
            onClick={onFermer}
            aria-label="Fermer"
            className="pressable rounded-control p-2 text-muted-foreground"
          >
            <X size={18} aria-hidden="true" />
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))]">
          {etape === "prete" ? (
            <div data-etape="prete" className="flex flex-col gap-4">
              {photo === null ? null : (
                <p className="text-sm text-muted-foreground">
                  {photo.largeur} × {photo.hauteur} pixels ·{" "}
                  {Math.round(photo.octets / 1024)} ko. L&apos;analyse estime les aliments et
                  les quantités ; vous pourrez tout corriger avant de valider.
                </p>
              )}
              {etatExistant.statut === "failed" ? (
                <p className="text-xs text-muted-foreground">
                  La précédente analyse de ce repas a échoué sans être facturée.
                </p>
              ) : null}
              {/* ⚠️ B-04 : le bouton n'existe que si la base l'autorise ET qu'une
                  photo est là. `lancementInterdit` est relu à chaque rendu. */}
              {lancementInterdit || photo === null ? (
                <p
                  data-etat="lancement-indisponible"
                  className="rounded-control border border-border bg-surface-soft/40 p-4 text-sm text-muted-foreground"
                >
                  {photo === null
                    ? "Prenez une photo du repas pour lancer une analyse."
                    : "Une analyse de ce repas existe déjà : elle ne peut pas être relancée."}
                </p>
              ) : (
                <button
                  type="button"
                  onClick={() => void lancer()}
                  data-action="lancer-analyse"
                  className="pressable inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-control bg-primary px-5 py-3 text-xs font-bold uppercase tracking-widest text-primary-foreground"
                >
                  <Sparkles size={16} aria-hidden="true" />
                  Lancer l&apos;analyse
                </button>
              )}
              <button
                type="button"
                onClick={onReprendrePhoto}
                className="pressable inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-control border border-border py-3 text-xs font-bold uppercase tracking-widest"
              >
                <RotateCcw size={16} aria-hidden="true" />
                Reprendre la photo
              </button>
            </div>
          ) : null}

          {etape === "en_cours" ? (
            <div data-etape="en_cours" className="flex flex-col items-center gap-3 py-10">
              <Loader />
              <p className="text-sm text-muted-foreground" role="status">
                Analyse en cours…
              </p>
            </div>
          ) : null}

          {etape === "resultat" ? (
            <div data-etape="resultat" className="flex flex-col gap-4">
              {aliments.length === 0 ? (
                <p className="rounded-control border border-border bg-surface-soft/40 p-4 text-sm text-muted-foreground">
                  Aucun aliment n&apos;a été reconnu sur cette photo. Reprenez-la de plus
                  près, ou ajoutez les aliments à la main.
                </p>
              ) : (
                <ul className="flex flex-col gap-3">
                  {aliments.map((a, index) => (
                    <li
                      key={`${a.libelle}-${index}`}
                      data-aliment-a-verifier={a.aVerifier ? "oui" : "non"}
                      className="rounded-control border border-border p-3"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="truncate text-sm font-semibold">{a.libelle}</p>
                          <p className="text-xs text-muted-foreground">
                            {etiquetteOrigine(a)}
                            {a.preparation === "" ? "" : ` · ${a.preparation}`}
                          </p>
                        </div>
                        <p className="shrink-0 text-xs text-muted-foreground">
                          {a.calories} kcal
                        </p>
                      </div>
                      <div className="mt-2 flex items-center gap-2">
                        <label className="text-xs text-muted-foreground" htmlFor={`q-${index}`}>
                          Quantité
                        </label>
                        <input
                          id={`q-${index}`}
                          type="number"
                          inputMode="decimal"
                          min={1}
                          value={a.quantite}
                          onChange={(e) => {
                            const v = Number(e.target.value);
                            setAliments((liste) =>
                              liste.map((x, i) =>
                                i === index ? corrigerQuantite(x, Number.isFinite(v) ? v : 0) : x,
                              ),
                            );
                          }}
                          className="w-24 rounded-control border border-border bg-transparent px-2 py-1 text-sm"
                        />
                        <span className="text-xs text-muted-foreground">{a.unite}</span>
                        <button
                          type="button"
                          aria-label={`Retirer ${a.libelle}`}
                          onClick={() =>
                            setAliments((liste) => liste.filter((_, i) => i !== index))
                          }
                          className="pressable ml-auto rounded-control p-1 text-muted-foreground"
                        >
                          <X size={14} aria-hidden="true" />
                        </button>
                      </div>
                      <p className="mt-1 text-xs text-muted-foreground">
                        P {arrondirMacro(a.proteines)} g · G {arrondirMacro(a.glucides)} g · L{" "}
                        {arrondirMacro(a.lipides)} g
                        {a.quantiteEffective === null
                          ? " · poids inconnu : indiquez des grammes"
                          : ""}
                      </p>
                    </li>
                  ))}
                </ul>
              )}

              {incertitudes.length > 0 ? (
                <ul className="flex flex-col gap-1 rounded-control border border-border bg-surface-soft/40 p-3">
                  {incertitudes.map((i) => (
                    <li key={i} className="flex items-start gap-2 text-xs text-muted-foreground">
                      <AlertTriangle size={14} className="mt-0.5 shrink-0 text-amber-400" aria-hidden="true" />
                      {i}
                    </li>
                  ))}
                </ul>
              ) : null}

              <p className="text-sm font-semibold">
                Total : {total.calories} kcal · P {total.proteines} g · G {total.glucides} g · L{" "}
                {total.lipides} g
              </p>
              {message === "" ? null : (
                <p className="text-xs text-amber-400" role="status">
                  {message}
                </p>
              )}

              <button
                type="button"
                onClick={() => void valider()}
                disabled={aliments.length === 0 || enregistrement}
                data-action="valider-analyse"
                className="pressable inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-control bg-primary px-5 py-3 text-xs font-bold uppercase tracking-widest text-primary-foreground disabled:opacity-50"
              >
                <Check size={16} aria-hidden="true" />
                {enregistrement ? "Enregistrement…" : "Ajouter au journal"}
              </button>
              {/* B-04 : un résultat ROUVERT n'a pas de photo derrière lui ; en
                  reprendre une ne mènerait qu'à ce même résultat. */}
              {photo === null ? (
                <button
                  type="button"
                  onClick={onFermer}
                  className="pressable inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-control border border-border py-3 text-xs font-bold uppercase tracking-widest"
                >
                  Fermer
                </button>
              ) : (
                <button
                  type="button"
                  onClick={onReprendrePhoto}
                  className="pressable inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-control border border-border py-3 text-xs font-bold uppercase tracking-widest"
                >
                  <RotateCcw size={16} aria-hidden="true" />
                  Reprendre la photo
                </button>
              )}
            </div>
          ) : null}

          {etape === "incertaine" ? (
            <div data-etape="incertaine" className="flex flex-col gap-4">
              {/*
                ⚠️ UN ÉTAT À PART, SANS « RÉESSAYER » NI « ABANDONNER » —
                corrections A-P3-01 et décision du 12/12/2026. L'appel a pu
                partir et être facturé : relancer paierait peut-être deux fois,
                et l'élève ne peut plus libérer lui-même le repas. Seule une
                VÉRIFICATION serveur est offerte, et seulement quand la base dit
                que l'appel n'a pas été marqué (`appel_emis = false`).
              */}
              <p className="flex items-start gap-2 rounded-control border border-amber-400/40 bg-surface-soft/40 p-4 text-sm text-muted-foreground">
                <AlertTriangle size={18} className="mt-0.5 shrink-0 text-amber-400" aria-hidden="true" />
                <span role="status">{message}</span>
              </p>
              {etatExistant.statut === "uncertain" && !etatExistant.appelEmis ? (
                <>
                  <p className="text-xs text-muted-foreground">
                    Cette analyse n&apos;a peut-être jamais été envoyée. Une vérification
                    peut le confirmer et libérer le repas.
                  </p>
                  <button
                    type="button"
                    onClick={() => void verifier()}
                    disabled={enregistrement || analyseId === null}
                    data-action="verifier-analyse-incertaine"
                    className="pressable inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-control bg-primary px-5 py-3 text-xs font-bold uppercase tracking-widest text-primary-foreground disabled:opacity-50"
                  >
                    {enregistrement ? "Vérification…" : "Vérifier cette analyse"}
                  </button>
                </>
              ) : (
                <p data-etat="incertaine-definitive" className="text-xs text-muted-foreground">
                  Cette analyse a pu aboutir et être facturée sans que nous en recevions le
                  résultat. Elle ne peut pas être relancée. Ajoutez les aliments à la main
                  dans la liste du repas.
                </p>
              )}
              <button
                type="button"
                onClick={onFermer}
                className="pressable inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-control border border-border py-3 text-xs font-bold uppercase tracking-widest"
              >
                Fermer
              </button>
            </div>
          ) : null}

          {etape === "echec" || etape === "refus" ? (
            <div data-etape={etape} className="flex flex-col gap-4">
              <p className="flex items-start gap-2 rounded-control border border-border bg-surface-soft/40 p-4 text-sm text-muted-foreground">
                <AlertTriangle size={18} className="mt-0.5 shrink-0 text-amber-400" aria-hidden="true" />
                <span role="status">{message}</span>
              </p>
              {/*
                ⚠️ RÉESSAYER N'EST OFFERT QU'APRÈS UN ÉCHEC TECHNIQUE. Après un
                refus — plafond atteint, analyse déjà faite — réessayer ne
                mènerait nulle part : P1 rendrait le même verdict.
              */}
              {etape === "echec" && !lancementInterdit && photo !== null ? (
                <button
                  type="button"
                  onClick={() => void lancer()}
                  data-action="reessayer-analyse"
                  className="pressable inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-control bg-primary px-5 py-3 text-xs font-bold uppercase tracking-widest text-primary-foreground"
                >
                  Réessayer
                </button>
              ) : null}
              <button
                type="button"
                onClick={onFermer}
                className="pressable inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-control border border-border py-3 text-xs font-bold uppercase tracking-widest"
              >
                Fermer
              </button>
            </div>
          ) : null}

          {etape === "attente" ? (
            <div data-etape="attente" className="flex flex-col items-center gap-3 py-6">
              {/* ⚠️ B-04 : une tentative tourne. Ni lancement, ni réessai. */}
              <Loader />
              <p className="text-center text-sm text-muted-foreground" role="status">
                Une analyse de ce repas est en cours. Elle ne peut pas être relancée.
              </p>
              <button
                type="button"
                onClick={() => void actualiser()}
                disabled={actualisation}
                data-action="actualiser-analyse"
                className="pressable inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-control border border-border py-3 text-xs font-bold uppercase tracking-widest disabled:opacity-50"
              >
                {actualisation ? "Vérification…" : "Actualiser"}
              </button>
              <button
                type="button"
                onClick={onFermer}
                className="pressable inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-control border border-border py-3 text-xs font-bold uppercase tracking-widest"
              >
                Fermer
              </button>
            </div>
          ) : null}

          {etape === "deja_enregistree" ? (
            <div data-etape="deja_enregistree" className="flex flex-col gap-4">
              {/* ⚠️ B-04 : une analyse a réussi. Une seule est conservée par
                  repas ; on montre ce qu'elle a donné, on ne relance pas. */}
              <p className="rounded-control border border-border bg-surface-soft/40 p-4 text-sm text-muted-foreground">
                {etatExistant.statut === "succeeded" && etatExistant.enregistree
                  ? "Ce repas a déjà été analysé et ajouté à votre journal. Corrigez les aliments à la main dans la liste du repas."
                  : "Ce repas a déjà été analysé, mais son résultat n'est plus lisible. Ajoutez les aliments à la main."}
              </p>
              {aliments.length > 0 ? (
                <ul className="flex flex-col gap-1">
                  {aliments.map((a, index) => (
                    <li key={`${a.libelle}-${index}`} className="text-sm">
                      {a.libelle} · {a.quantite} {a.unite} · {a.calories} kcal
                    </li>
                  ))}
                </ul>
              ) : null}
              <button
                type="button"
                onClick={onFermer}
                className="pressable inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-control border border-border py-3 text-xs font-bold uppercase tracking-widest"
              >
                Fermer
              </button>
            </div>
          ) : null}

          {etape === "etat_inconnu" ? (
            <div data-etape="etat_inconnu" className="flex flex-col gap-4">
              {/* ⚠️ B-04 : FERMÉ PAR DÉFAUT. Sans lecture fiable de la base, on
                  ne propose pas un lancement qui pourrait payer deux fois. */}
              <p className="flex items-start gap-2 rounded-control border border-border bg-surface-soft/40 p-4 text-sm text-muted-foreground">
                <AlertTriangle size={18} className="mt-0.5 shrink-0 text-amber-400" aria-hidden="true" />
                <span role="status">
                  L&apos;état de l&apos;analyse de ce repas n&apos;a pas pu être vérifié.
                  Réessayez dans un instant.
                </span>
              </p>
              <button
                type="button"
                onClick={() => void actualiser()}
                disabled={actualisation}
                data-action="actualiser-analyse"
                className="pressable inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-control border border-border py-3 text-xs font-bold uppercase tracking-widest disabled:opacity-50"
              >
                {actualisation ? "Vérification…" : "Actualiser"}
              </button>
              <button
                type="button"
                onClick={onFermer}
                className="pressable inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-control border border-border py-3 text-xs font-bold uppercase tracking-widest"
              >
                Fermer
              </button>
            </div>
          ) : null}
        </div>
      </div>
    </div>,
    document.body,
  );
}

/** D'où viennent les macros, dit à l'élève sans jargon. */
export function etiquetteOrigine(aliment: AlimentAnalyse): string {
  switch (aliment.origine) {
    case "catalogue":
      return "Valeurs du catalogue";
    case "alias":
      return "Valeurs du catalogue (autre nom)";
    case "produit":
      return "Valeurs du produit";
    case "estimation":
      return "Estimation à vérifier";
    default: {
      const jamais: never = aliment.origine;
      return jamais;
    }
  }
}
