"use client";

import { useState, type FormEvent } from "react";

import { TableauSbd } from "@/components/force/TableauSbd";
import { parseFlexibleDecimal } from "@/lib/cardio-feedback";
import type { UniteCharge } from "@/lib/indicateurs-progression";
import type { EntreeRecord, SourceRecord, StatutRecord, TypeRecord } from "@/lib/force/records";
import type { DesignationsLues, NatureTotal, TotalSbd } from "@/lib/force/sbd";
import { dateDuJourRecords, type SaisieRecord, type SourceSaisissable } from "@/lib/force/stockage";
import {
  CATEGORIES_RECORDS,
  LIBELLES_CATEGORIE,
  chargeAffichee,
  type LigneRecordVue,
  type VueRecords,
} from "@/lib/force/vue-records";
import type { EcritureRecord, ExerciceForce } from "@/lib/supabase/records-force";

/**
 * LES RECORDS DE FORCE D'UN ÉLÈVE — PRÉSENTATION (lot R3).
 *
 * Composant de présentation : tout ce qu'il affiche vient de
 * `lib/force/vue-records.ts` et `lib/force/sbd.ts`, toute écriture remonte
 * par `onEnregistrer` / `onAnnuler` vers la couche R2 (insertion seulement).
 * Aucune entrée existante n'est modifiée : « Corriger » crée une nouvelle
 * entrée qui remplace la référence, « Annuler » crée une entrée d'annulation.
 *
 * ⚠️ L'ÉLÈVE CORRIGE AUSSI CE QUE SON COACH A SAISI (décision du 31/12/2026).
 * Les actions sont donc proposées sur toute ligne, quelle que soit sa source.
 *
 * ⚠️ LECTURE SEULE : AJOUTER, CORRIGER ET ANNULER SONT MASQUÉS (`peutEcrire`
 * faux — collaborateur sans écriture « entraînement »). Ce masquage est un
 * confort d'affichage : la sécurité reste la RLS du lot R2, qui refuse
 * toute insertion hors droits quoi qu'affiche l'écran.
 */

export const LIBELLES_SOURCE = {
  coach: "saisi par le coach",
  eleve: "saisi par l'élève",
  detection_seance: "détecté en séance",
} as const satisfies Record<SourceRecord, string>;

const LIBELLES_STATUT = { reel: "Réel", estime: "Estimé" } as const satisfies Record<StatutRecord, string>;
const LIBELLES_UNITE_CHAMP = { totale: "Charge totale", "par-haltere": "Par haltère" } as const satisfies Record<UniteCharge, string>;

const champ =
  "min-h-[44px] w-full rounded-control border border-border bg-surface-soft px-3 py-2 text-sm text-foreground focus:border-primary focus:outline-none focus-visible:ring-1 focus-visible:ring-primary/30";
const boutonDiscret =
  "min-h-[36px] rounded-control border border-border px-3 text-[11px] uppercase tracking-widest text-muted-foreground transition-colors hover:text-primary disabled:opacity-50";

export function dateFr(iso: string): string {
  const [annee, mois, jour] = iso.split("-");
  return annee && mois && jour ? `${jour}/${mois}/${annee}` : iso;
}

export function BadgeStatut({ statut }: { readonly statut: StatutRecord }) {
  return (
    <span
      data-statut={statut}
      className={`inline-flex items-center rounded-full px-2 py-0.5 text-[10px] uppercase tracking-wide ${
        statut === "estime" ? "bg-amber-500/15 text-amber-300" : "bg-emerald-500/15 text-emerald-300"
      }`}
    >
      {LIBELLES_STATUT[statut]}
    </span>
  );
}

/**
 * Durcissement R2 : la date du jour PARISIENNE, celle que la base applique.
 * ⚠️ Mesuré : `toISOString()` donnait la date UTC — la veille, entre minuit et
 * 1 h (2 h en été) à Paris.
 */
function aujourdhui(): string {
  return dateDuJourRecords();
}

/* ─── Formulaire : saisie neuve ou correction ─── */

interface ValeursFormulaire {
  readonly exerciseLibraryId: string;
  readonly type: TypeRecord;
  readonly statut: StatutRecord;
  readonly charge: string;
  readonly unite: UniteCharge;
  readonly realiseLe: string;
  readonly motif: string;
}

export function FormulaireRecord({
  exercices,
  initial,
  remplace,
  enCours,
  onEnregistrer,
  onFermer,
}: {
  readonly exercices: readonly ExerciceForce[];
  readonly initial: ValeursFormulaire;
  /** Correction : l'entrée remplacée (exercice et type figés). */
  readonly remplace: EntreeRecord | null;
  readonly enCours: boolean;
  readonly onEnregistrer: (saisie: Omit<SaisieRecord, "studentId" | "source">) => Promise<EcritureRecord>;
  readonly onFermer: () => void;
}) {
  const [valeurs, setValeurs] = useState<ValeursFormulaire>(initial);
  const [erreur, setErreur] = useState<string | null>(null);
  const maj = (partiel: Partial<ValeursFormulaire>) => setValeurs((v) => ({ ...v, ...partiel }));
  const actifs = exercices.filter((e) => e.actif);

  async function soumettre(evenement: FormEvent<HTMLFormElement>) {
    evenement.preventDefault();
    const charge = parseFlexibleDecimal(valeurs.charge);
    if (charge === null) {
      setErreur("Charge illisible : un nombre, virgule ou point.");
      return;
    }
    if (!valeurs.exerciseLibraryId) {
      setErreur("Choisissez l'exercice.");
      return;
    }
    const resultat = await onEnregistrer({
      exerciseLibraryId: valeurs.exerciseLibraryId,
      type: valeurs.type,
      statut: valeurs.statut,
      chargeKg: charge,
      unite: valeurs.unite,
      realiseLe: valeurs.realiseLe,
      motif: valeurs.motif.trim(),
      ...(remplace ? { remplaceId: remplace.id } : {}),
    });
    if (resultat.ok) onFermer();
    else setErreur(resultat.message);
  }

  return (
    <form onSubmit={soumettre} className="mt-3 grid grid-cols-1 gap-3 rounded-card border border-border bg-surface-soft/40 p-4 sm:grid-cols-2" data-formulaire-record={remplace ? "correction" : "saisie"}>
      {remplace ? (
        <p className="text-xs text-muted-foreground sm:col-span-2">
          Correction de l&apos;entrée du {dateFr(remplace.realiseLe)} ({chargeAffichee(remplace.chargeKg, remplace.unite)}, {LIBELLES_SOURCE[remplace.source]}). L&apos;entrée d&apos;origine reste dans l&apos;historique.
        </p>
      ) : (
        <label className="flex flex-col gap-1 text-[11px] uppercase tracking-wide text-muted-foreground sm:col-span-2">
          Exercice
          <select value={valeurs.exerciseLibraryId} onChange={(e) => maj({ exerciseLibraryId: e.target.value })} className={champ}>
            <option value="">Choisir un exercice</option>
            {actifs.map((e) => (
              <option key={e.id} value={e.id}>
                {e.nom}
              </option>
            ))}
          </select>
        </label>
      )}
      {!remplace && (
        <label className="flex flex-col gap-1 text-[11px] uppercase tracking-wide text-muted-foreground">
          Type
          <select value={valeurs.type} onChange={(e) => maj({ type: e.target.value as TypeRecord })} className={champ}>
            <option value="1rm">1RM</option>
            <option value="5rm">5RM</option>
          </select>
        </label>
      )}
      <label className="flex flex-col gap-1 text-[11px] uppercase tracking-wide text-muted-foreground">
        Statut
        <select value={valeurs.statut} onChange={(e) => maj({ statut: e.target.value as StatutRecord })} className={champ}>
          <option value="reel">Réel (réalisé)</option>
          <option value="estime">Estimé</option>
        </select>
      </label>
      <label className="flex flex-col gap-1 text-[11px] uppercase tracking-wide text-muted-foreground">
        Charge (kg)
        <input inputMode="decimal" value={valeurs.charge} onChange={(e) => maj({ charge: e.target.value })} className={champ} />
      </label>
      <label className="flex flex-col gap-1 text-[11px] uppercase tracking-wide text-muted-foreground">
        Unité
        <select value={valeurs.unite} onChange={(e) => maj({ unite: e.target.value as UniteCharge })} className={champ}>
          <option value="totale">{LIBELLES_UNITE_CHAMP.totale}</option>
          <option value="par-haltere">{LIBELLES_UNITE_CHAMP["par-haltere"]}</option>
        </select>
      </label>
      <label className="flex flex-col gap-1 text-[11px] uppercase tracking-wide text-muted-foreground">
        Date de réalisation
        <input type="date" value={valeurs.realiseLe} max={aujourdhui()} onChange={(e) => maj({ realiseLe: e.target.value })} className={champ} />
      </label>
      <label className="flex flex-col gap-1 text-[11px] uppercase tracking-wide text-muted-foreground sm:col-span-2">
        Motif (facultatif)
        <input value={valeurs.motif} maxLength={500} onChange={(e) => maj({ motif: e.target.value })} className={champ} />
      </label>
      {erreur && (
        <p role="alert" className="text-xs text-destructive sm:col-span-2">
          {erreur}
        </p>
      )}
      <div className="flex gap-2 sm:col-span-2">
        <button type="submit" disabled={enCours} className={boutonDiscret}>
          {remplace ? "Enregistrer la correction" : "Enregistrer le record"}
        </button>
        <button type="button" onClick={onFermer} className={boutonDiscret}>
          Fermer
        </button>
      </div>
    </form>
  );
}

/* ─── Annulation ─── */

export function FormulaireAnnulation({
  cible,
  enCours,
  onAnnuler,
  onFermer,
}: {
  readonly cible: EntreeRecord;
  readonly enCours: boolean;
  readonly onAnnuler: (cible: EntreeRecord, motif: string) => Promise<EcritureRecord>;
  readonly onFermer: () => void;
}) {
  const [motif, setMotif] = useState("");
  const [erreur, setErreur] = useState<string | null>(null);
  async function soumettre(evenement: FormEvent<HTMLFormElement>) {
    evenement.preventDefault();
    const resultat = await onAnnuler(cible, motif.trim());
    if (resultat.ok) onFermer();
    else setErreur(resultat.message);
  }
  return (
    <form onSubmit={soumettre} className="mt-3 flex flex-col gap-2 rounded-card border border-border bg-surface-soft/40 p-4" data-formulaire-record="annulation">
      <p className="text-xs text-muted-foreground">
        Annuler l&apos;entrée du {dateFr(cible.realiseLe)} ({chargeAffichee(cible.chargeKg, cible.unite)}).{" "}
        {cible.remplaceId
          ? "C'est une correction : la valeur qu'elle remplaçait sera rétablie par une nouvelle entrée. Rien n'est effacé de l'historique."
          : "Elle reste visible dans l'historique, marquée annulée."}
      </p>
      <input value={motif} maxLength={500} onChange={(e) => setMotif(e.target.value)} placeholder="Motif (facultatif)" className={champ} />
      {erreur && (
        <p role="alert" className="text-xs text-destructive">
          {erreur}
        </p>
      )}
      <div className="flex gap-2">
        <button type="submit" disabled={enCours} className={boutonDiscret}>
          Confirmer l&apos;annulation
        </button>
        <button type="button" onClick={onFermer} className={boutonDiscret}>
          Fermer
        </button>
      </div>
    </form>
  );
}

/* ─── Historique ─── */

function natureEntree(entree: EntreeRecord): string {
  if (entree.annule) return "Annulation";
  if (entree.retablitId) return "Rétablissement";
  if (entree.remplaceId) return "Correction";
  return "Saisie";
}

export function HistoriqueRecord({ historique }: { readonly historique: readonly EntreeRecord[] }) {
  return (
    <details className="mt-2" data-historique={historique.length}>
      <summary className="cursor-pointer text-[11px] uppercase tracking-widest text-muted-foreground hover:text-primary">
        Historique ({historique.length})
      </summary>
      <ol className="mt-2 flex flex-col gap-1">
        {historique.map((entree) => (
          <li key={entree.id} className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground" data-entree-historique={natureEntree(entree)}>
            <span className="tabular-nums">{dateFr(entree.realiseLe)}</span>
            <span className="text-foreground">{natureEntree(entree)}</span>
            <span className={`tabular-nums ${entree.annule ? "line-through" : ""}`}>{chargeAffichee(entree.chargeKg, entree.unite)}</span>
            <BadgeStatut statut={entree.statut} />
            <span>{LIBELLES_SOURCE[entree.source]}</span>
          </li>
        ))}
      </ol>
    </details>
  );
}

/* ─── Ligne et catégorie ─── */

type Ouvert = { readonly id: string; readonly action: "corriger" | "annuler" } | null;

function LigneRecord({
  ligne,
  peutEcrire,
  exercices,
  ouvert,
  setOuvert,
  enCours,
  onEnregistrer,
  onAnnuler,
}: {
  readonly ligne: LigneRecordVue;
  readonly peutEcrire: boolean;
  readonly exercices: readonly ExerciceForce[];
  readonly ouvert: Ouvert;
  readonly setOuvert: (o: Ouvert) => void;
  readonly enCours: boolean;
  readonly onEnregistrer: (saisie: Omit<SaisieRecord, "studentId" | "source">) => Promise<EcritureRecord>;
  readonly onAnnuler: (cible: EntreeRecord, motif: string) => Promise<EcritureRecord>;
}) {
  const ref = ligne.reference;
  const estOuvert = (action: "corriger" | "annuler") => ouvert?.id === ref.id && ouvert.action === action;
  return (
    <li className="border-b border-border/60 py-3 last:border-0" data-ligne-record={ref.id}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="text-sm text-foreground">
            {ligne.nomExercice}
            {ligne.exerciceArchive && (
              <span className="ml-2 inline-flex items-center rounded-full bg-surface-soft px-2 py-0.5 text-[10px] uppercase tracking-wide text-muted-foreground" data-archive="oui">
                Archivé
              </span>
            )}
          </p>
          <p className="text-xs text-muted-foreground">
            {dateFr(ref.realiseLe)} · {LIBELLES_SOURCE[ref.source]}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <span className="text-sm tabular-nums text-foreground" data-charge={ref.unite}>
            {chargeAffichee(ref.chargeKg, ref.unite)}
          </span>
          <BadgeStatut statut={ref.statut} />
        </div>
      </div>
      {ligne.meilleureSiDifferente && (
        <p className="mt-1 text-xs text-muted-foreground" data-meilleure="oui">
          Meilleure charge : {chargeAffichee(ligne.meilleureSiDifferente.chargeKg, ligne.meilleureSiDifferente.unite)} le {dateFr(ligne.meilleureSiDifferente.realiseLe)} (retenue pour le total SBD)
        </p>
      )}
      {ligne.epleyDepuisCinqRm !== null && (
        <p className="mt-1 text-xs text-muted-foreground" data-epley="oui">
          ≈ 1RM estimé (Epley) : {chargeAffichee(ligne.epleyDepuisCinqRm, ref.unite)} — calcul, pas un record saisi
        </p>
      )}
      {peutEcrire && (
        <div className="mt-2 flex flex-wrap gap-2">
          <button type="button" className={boutonDiscret} onClick={() => setOuvert(estOuvert("corriger") ? null : { id: ref.id, action: "corriger" })}>
            Corriger
          </button>
          <button type="button" className={boutonDiscret} onClick={() => setOuvert(estOuvert("annuler") ? null : { id: ref.id, action: "annuler" })}>
            Annuler
          </button>
        </div>
      )}
      {peutEcrire && estOuvert("corriger") && (
        <FormulaireRecord
          exercices={exercices}
          remplace={ref}
          enCours={enCours}
          initial={{
            exerciseLibraryId: ref.exerciseLibraryId,
            type: ref.type,
            statut: ref.statut,
            charge: String(ref.chargeKg).replace(".", ","),
            unite: ref.unite,
            realiseLe: ref.realiseLe,
            motif: "",
          }}
          onEnregistrer={onEnregistrer}
          onFermer={() => setOuvert(null)}
        />
      )}
      {peutEcrire && estOuvert("annuler") && <FormulaireAnnulation cible={ref} enCours={enCours} onAnnuler={onAnnuler} onFermer={() => setOuvert(null)} />}
      <HistoriqueRecord historique={ligne.historique} />
    </li>
  );
}

/* ─── Vue complète ─── */

export interface ProprietesRecordsForceVue {
  readonly vue: VueRecords;
  readonly totaux: Readonly<Record<NatureTotal, TotalSbd>> | null;
  readonly designations: DesignationsLues | null;
  readonly exercices: readonly ExerciceForce[];
  readonly source: SourceSaisissable;
  /** Faux pour un accès en lecture seule : Ajouter, Corriger et Annuler sont masqués. */
  readonly peutEcrire: boolean;
  readonly nombreIllisibles: number;
  readonly ecritureEnCours: boolean;
  readonly onEnregistrer: (saisie: Omit<SaisieRecord, "studentId" | "source">) => Promise<EcritureRecord>;
  readonly onAnnuler: (cible: EntreeRecord, motif: string) => Promise<EcritureRecord>;
}

export function RecordsForceVue(props: ProprietesRecordsForceVue) {
  const [ouvert, setOuvert] = useState<Ouvert>(null);
  const [saisieOuverte, setSaisieOuverte] = useState(false);
  return (
    <div className="flex flex-col gap-5" data-records-force={props.source}>
      <TableauSbd totaux={props.totaux} designations={props.designations} />

      {props.nombreIllisibles > 0 && (
        <p role="status" className="text-xs text-muted-foreground" data-illisibles={props.nombreIllisibles}>
          {props.nombreIllisibles} entrée(s) illisible(s) écartée(s) de l&apos;affichage.
        </p>
      )}

      {CATEGORIES_RECORDS.map((categorie) => (
        <section key={categorie} data-categorie={categorie}>
          <h3 className="text-[11px] font-semibold uppercase tracking-widest text-muted-foreground">{LIBELLES_CATEGORIE[categorie]}</h3>
          {categorie === "unRmEstimes" && (
            <p className="mt-1 text-[11px] text-muted-foreground/70" data-note-estimes="oui">
              Affichés pour mémoire : les prescriptions en pourcentage et le total SBD estimé utilisent uniquement l&apos;estimation Epley depuis le 5RM en vigueur.
            </p>
          )}
          {props.vue[categorie].length === 0 ? (
            <p className="mt-2 text-xs text-muted-foreground/70">Aucun record.</p>
          ) : (
            <ul className="mt-1">
              {props.vue[categorie].map((ligne) => (
                <LigneRecord
                  key={`${categorie}-${ligne.reference.id}`}
                  ligne={ligne}
                  peutEcrire={props.peutEcrire}
                  exercices={props.exercices}
                  ouvert={ouvert}
                  setOuvert={setOuvert}
                  enCours={props.ecritureEnCours}
                  onEnregistrer={props.onEnregistrer}
                  onAnnuler={props.onAnnuler}
                />
              ))}
            </ul>
          )}
        </section>
      ))}

      {!props.peutEcrire ? (
        <p className="text-xs text-muted-foreground" data-lecture-seule="oui">
          Accès en lecture seule sur l&apos;entraînement : la saisie, la correction et l&apos;annulation des records sont réservées aux comptes ayant l&apos;écriture.
        </p>
      ) : (
      <div>
        {!saisieOuverte ? (
          <button type="button" className={boutonDiscret} onClick={() => setSaisieOuverte(true)} data-action="ajouter-record">
            Ajouter un record
          </button>
        ) : (
          <FormulaireRecord
            exercices={props.exercices}
            remplace={null}
            enCours={props.ecritureEnCours}
            initial={{ exerciseLibraryId: "", type: "1rm", statut: "reel", charge: "", unite: "totale", realiseLe: aujourdhui(), motif: "" }}
            onEnregistrer={props.onEnregistrer}
            onFermer={() => setSaisieOuverte(false)}
          />
        )}
      </div>
      )}
    </div>
  );
}
