"use client";

import { useId } from "react";

import { ApercuChargesExercice } from "@/components/admin/force/ApercuChargesEleves";
import { MODES_INTENSITE, type ModeIntensite } from "@/lib/force/intensite";
import {
  LIBELLES_MODE,
  LIBELLES_MOTIF_PRESCRIPTION,
  LIBELLES_REFERENCE,
  LIBELLES_TYPE_CHARGE,
  TYPES_CHARGE,
  lirePrescriptionForce,
  type PrescriptionForceTexte,
  type TypeCharge,
} from "@/lib/force/prescription";
import { REFERENCES_INTENSITE, type ReferenceIntensite } from "@/lib/force/records";
import type { UniteCharge } from "@/lib/indicateurs-progression";
import type { AdminExercise } from "@/types";

const champClasse =
  "w-full rounded-control border border-border bg-surface-soft px-4 py-3 text-sm text-foreground transition-colors focus:border-primary focus:outline-none focus-visible:ring-1 focus-visible:ring-primary/30";
const libelleClasse = "mb-2 block text-xs uppercase tracking-wide text-muted-foreground";

/** Une prescription vide, mais PRÉSENTE : enregistrée, elle part en `null` et retire les colonnes. */
export const PRESCRIPTION_VIDE: PrescriptionForceTexte = {
  mode: null,
  reference: null,
  intensites: "",
  chargesDirectes: "",
  unite: null,
  typeCharge: "externe",
};

const LIBELLES_CHARGES_DIRECTES = {
  externe: "Charges directes en kg (facultatif, ex : 100 ou 60-70-80)",
  poids_du_corps: null,
  lest: "Lest en kg (facultatif, ex : 10 ou 5-10-15)",
  assistance: "Assistance en kg (facultatif, ex : 20 ou 30-20-10)",
} as const satisfies Record<TypeCharge, string | null>;

function estTypeCharge(valeur: string): valeur is TypeCharge {
  return (TYPES_CHARGE as readonly string[]).includes(valeur);
}

const EXEMPLES_INTENSITE = {
  pourcentage: "Pourcentage (ex : 80 ou 70-75-80)",
  rpe: "RPE cible (ex : 8 ou 7-8-9)",
  rir: "RIR cible (ex : 2 ou 3-2-1)",
} as const satisfies Record<ModeIntensite, string>;

const LIBELLES_UNITE = {
  totale: "Charge totale",
  "par-haltere": "Par haltère",
} as const satisfies Record<UniteCharge, string>;

const UNITES = ["totale", "par-haltere"] as const satisfies readonly UniteCharge[];

function estMode(valeur: string): valeur is ModeIntensite {
  return (MODES_INTENSITE as readonly string[]).includes(valeur);
}

function estReference(valeur: string): valeur is ReferenceIntensite {
  return (REFERENCES_INTENSITE as readonly string[]).includes(valeur);
}

function estUnite(valeur: string): valeur is UniteCharge {
  return (UNITES as readonly string[]).includes(valeur);
}

/**
 * Changement de mode. Le RPE cible libre (`recommendedRpe`) ne peut pas
 * coexister avec un mode (contrainte `workout_exercises_rpe_cible_exclusif_check`) :
 * il est vidé, et repris tel quel comme intensités si le coach passe en mode
 * RPE — même convention d'écriture, rien n'est converti.
 */
export function changementDeMode(exercise: AdminExercise, valeur: string): Partial<AdminExercise> {
  const actuelle = exercise.prescriptionForce ?? PRESCRIPTION_VIDE;
  const mode = estMode(valeur) ? valeur : null;
  const rpeLibre = (exercise.recommendedRpe ?? "").trim();
  const intensites =
    mode === "rpe" && actuelle.intensites.trim() === "" && rpeLibre !== "" ? rpeLibre : actuelle.intensites;
  return {
    prescriptionForce: {
      ...actuelle,
      mode,
      reference: mode === "pourcentage" ? actuelle.reference : null,
      intensites: mode === null ? "" : intensites,
    },
    ...(mode !== null && rpeLibre !== "" ? { recommendedRpe: "" } : {}),
  };
}

/**
 * Prescription d'intensité d'un exercice (lot R4) : mode, référence du
 * pourcentage, intensités par série, charges directes. Les erreurs
 * s'affichent pendant la saisie, et l'enregistrement les refuse de nouveau
 * avant tout envoi (`PrescriptionForceInvalide`).
 */
export function PrescriptionIntensiteChamps({
  exercise,
  onChange,
}: {
  exercise: AdminExercise;
  onChange: (partial: Partial<AdminExercise>) => void;
}) {
  const id = useId();
  const prescription = exercise.prescriptionForce ?? PRESCRIPTION_VIDE;
  const lue = lirePrescriptionForce(exercise.prescriptionForce, {
    series: exercise.sets,
    rpeCibleLibre: exercise.recommendedRpe ?? "",
  });
  const maj = (partiel: Partial<PrescriptionForceTexte>) =>
    onChange({ prescriptionForce: { ...prescription, ...partiel } });
  const typeCharge: TypeCharge = prescription.typeCharge ?? "externe";
  const libelleCharges = LIBELLES_CHARGES_DIRECTES[typeCharge];

  return (
    <fieldset data-prescription-intensite className="col-span-full rounded-control border border-border p-3">
      <legend className="px-1 text-xs uppercase tracking-wide text-muted-foreground">Intensité prescrite</legend>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div>
          <label htmlFor={`${id}-type`} className={libelleClasse}>
            Type de charge
          </label>
          <select
            id={`${id}-type`}
            value={typeCharge}
            onChange={(event) => {
              const valeur = estTypeCharge(event.target.value) ? event.target.value : "externe";
              // Au poids du corps sans lest, il n'y a aucune charge à prescrire.
              maj(valeur === "poids_du_corps" ? { typeCharge: valeur, chargesDirectes: "", unite: null } : { typeCharge: valeur });
            }}
            className={champClasse}
          >
            {TYPES_CHARGE.map((type) => (
              <option key={type} value={type}>
                {LIBELLES_TYPE_CHARGE[type]}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label htmlFor={`${id}-mode`} className={libelleClasse}>
            Mode
          </label>
          <select
            id={`${id}-mode`}
            value={prescription.mode ?? ""}
            onChange={(event) => onChange(changementDeMode(exercise, event.target.value))}
            className={champClasse}
          >
            <option value="">Aucun (charge conseillée en texte libre)</option>
            {MODES_INTENSITE.map((mode) => (
              <option key={mode} value={mode}>
                {LIBELLES_MODE[mode]}
              </option>
            ))}
          </select>
        </div>

        {prescription.mode === "pourcentage" && (
          <div>
            <label htmlFor={`${id}-reference`} className={libelleClasse}>
              Référence du pourcentage
            </label>
            <select
              id={`${id}-reference`}
              value={prescription.reference ?? ""}
              onChange={(event) => maj({ reference: estReference(event.target.value) ? event.target.value : null })}
              className={champClasse}
            >
              <option value="">Choisir la référence…</option>
              {REFERENCES_INTENSITE.map((reference) => (
                <option key={reference} value={reference}>
                  {LIBELLES_REFERENCE[reference]}
                </option>
              ))}
            </select>
          </div>
        )}

        {prescription.mode !== null && (
          <div>
            <label htmlFor={`${id}-intensites`} className={libelleClasse}>
              {EXEMPLES_INTENSITE[prescription.mode]}
            </label>
            <input
              id={`${id}-intensites`}
              inputMode="decimal"
              value={prescription.intensites}
              onChange={(event) => maj({ intensites: event.target.value })}
              className={champClasse}
            />
          </div>
        )}

        {libelleCharges !== null && (
          <div>
            <label htmlFor={`${id}-charges`} className={libelleClasse}>
              {libelleCharges}
            </label>
            <input
              id={`${id}-charges`}
              inputMode="decimal"
              value={prescription.chargesDirectes}
              onChange={(event) => maj({ chargesDirectes: event.target.value })}
              className={champClasse}
            />
          </div>
        )}

        {libelleCharges !== null && (prescription.chargesDirectes.trim() !== "" || prescription.unite !== null) && (
          <div>
            <label htmlFor={`${id}-unite`} className={libelleClasse}>
              Unité des charges
            </label>
            <select
              id={`${id}-unite`}
              value={prescription.unite ?? ""}
              onChange={(event) => maj({ unite: estUnite(event.target.value) ? event.target.value : null })}
              className={champClasse}
            >
              <option value="">Choisir l&apos;unité…</option>
              {UNITES.map((unite) => (
                <option key={unite} value={unite}>
                  {LIBELLES_UNITE[unite]}
                </option>
              ))}
            </select>
          </div>
        )}
      </div>

      {prescription.mode === "pourcentage" && (
        <p className="mt-2 text-xs text-muted-foreground">
          La charge est calculée pour chaque élève depuis ses records, arrondie au quart de kilo. Sans record
          compatible, aucune charge n&apos;est inventée : l&apos;élève voit pourquoi. Une charge directe saisie
          ici remplace la charge calculée.
        </p>
      )}

      {lue.ok && <ApercuChargesExercice exercise={exercise} />}

      {!lue.ok && (
        <ul role="alert" data-erreurs-prescription className="mt-2 space-y-1 text-xs text-destructive">
          {lue.motifs.map((motif) => (
            <li key={motif}>{LIBELLES_MOTIF_PRESCRIPTION[motif]}</li>
          ))}
        </ul>
      )}
    </fieldset>
  );
}
