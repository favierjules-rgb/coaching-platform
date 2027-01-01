"use client";

import { PAIN_LEVELS, type CardioBlockDraft, type CardioBlockPrescribedSnapshot, type PainLevel } from "@/lib/cardio-feedback";
import { formatDistanceMeters, formatDurationSeconds } from "@/lib/cardio";
import { formatRpeFr, grilleRpe } from "@/lib/rpe";
import { appliquerModificationCardio, champsCardioPertinents, mesuresAffichees } from "@/lib/cardio-preremplissage";

const inputClass =
  "min-h-[44px] w-full rounded-control border border-border bg-background px-4 py-2 text-sm text-foreground transition-colors focus:border-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/40";

// 1 → 10 PAR PAS DE 0,5. Même borne qu'avant (CHECK exercise_feedback_rpe_check),
// même valeur numérique en sortie ; seul le libellé porte la virgule française.
const rpeOptions = grilleRpe(1, 10);

/**
 * « Réalisation du bloc » — formulaire de retour d'UN bloc cardio, rendu
 * sous la carte du bloc concerné (retour bloc par bloc, 25/07/2026).
 * Entièrement contrôlé : l'état vit dans SessionFeedbackSection (map par
 * blockId stable) — modifier un bloc ne touche jamais les brouillons des
 * autres. Repères = valeurs prescrites de CE bloc uniquement. Champs
 * adaptés au contenu (lot R6, `champsCardioPertinents`) : un paramètre
 * n'apparaît que s'il est prescrit ou déjà saisi ; un bloc sans aucune
 * prescription garde durée et distance.
 *
 * LOT R6 — VALEURS PRESCRITES PRÉREMPLIES (`lib/cardio-preremplissage.ts`).
 * Tant que rien n'est confirmé, les champs de mesure MONTRENT la prescription
 * (style atténué, mention « prérempli ») sans l'écrire dans le brouillon :
 * rien ne part. « Bloc terminé » ou la modification d'une mesure confirme.
 */
export function CardioBlockFeedbackForm({
  blockId,
  blockLabel,
  prescribed,
  draft,
  error,
  onChange,
  dansParcours = false,
}: {
  blockId: string;
  blockLabel: string;
  prescribed: CardioBlockPrescribedSnapshot;
  draft: CardioBlockDraft;
  error: string | null;
  onChange: (next: CardioBlockDraft) => void;
  /** Lot R6 — dans la carte du parcours : le nom du bloc, déjà au bandeau, n'est pas répété. */
  dansParcours?: boolean;
}) {
  const patch = (partial: Partial<CardioBlockDraft>) => onChange(appliquerModificationCardio(draft, prescribed, partial));
  const id = (suffix: string) => `cardio-${blockId}-${suffix}`;
  const champs = champsCardioPertinents(prescribed, draft);
  const showRepetitions = champs.repetitions;
  const showElevation = champs.denivele;
  const affichees = mesuresAffichees(draft, prescribed);
  const mesures = affichees.valeurs;
  // Une valeur préremplie se lit comme une proposition, jamais comme une saisie.
  const classeMesure = affichees.preremplies ? `${inputClass} italic text-muted-foreground` : inputClass;

  return (
    <div data-guide="seance-cardio-validation" className="rounded-panel border border-border bg-surface-soft/40 p-3 sm:p-4">
      <h3 className="mb-1 text-xs font-bold uppercase tracking-widest text-foreground">
        Réalisation du bloc
      </h3>
      {!dansParcours && <p className="mb-3 text-xs text-muted-foreground">{blockLabel}</p>}
      {affichees.preremplies && (
        <p data-cardio-prerempli="true" className="mb-3 text-xs leading-snug text-muted-foreground">
          Valeurs prescrites préremplies : coche « Bloc terminé » si tu les as réalisées, sinon corrige-les.
        </p>
      )}

      <div className="flex flex-col gap-3">
        <label className="flex min-h-[44px] cursor-pointer items-center gap-3 rounded-control border border-border bg-background px-4 py-2.5 text-sm text-foreground transition-colors focus-within:ring-2 focus-within:ring-primary/40 hover:border-border-strong">
          <input
            type="checkbox"
            checked={draft.completed}
            onChange={(event) => patch({ completed: event.target.checked })}
            className="h-4 w-4 accent-primary"
          />
          Bloc terminé
        </label>

        {champs.duree && (
        <fieldset data-guide="seance-cardio-duree">
          <legend className="mb-2 block text-xs uppercase tracking-wide text-muted-foreground">
            Durée réalisée
            {prescribed.durationSeconds !== null && (
              <span className="ml-2 normal-case tracking-normal">(prévu : {formatDurationSeconds(prescribed.durationSeconds)})</span>
            )}
          </legend>
          <div className="grid grid-cols-3 gap-3">
            {(
              [
                ["h", "Heures", mesures.hours, (v: string) => patch({ hours: v })],
                ["min", "Minutes", mesures.minutes, (v: string) => patch({ minutes: v })],
                ["s", "Secondes", mesures.seconds, (v: string) => patch({ seconds: v })],
              ] as const
            ).map(([suffix, label, value, set]) => (
              <label key={suffix} className="flex min-w-0 flex-col gap-1 text-[11px] uppercase tracking-widest text-muted-foreground">
                {label}
                <input inputMode="numeric" value={value} onChange={(event) => set(event.target.value)} placeholder="0" className={classeMesure} />
              </label>
            ))}
          </div>
        </fieldset>
        )}

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {champs.distance && (
          <div data-guide="seance-cardio-distance" className="min-w-0">
            <label htmlFor={id("distance")} className="mb-2 block text-xs uppercase tracking-wide text-muted-foreground">
              Distance réalisée (km)
              {prescribed.distanceMeters !== null && (
                <span className="ml-2 normal-case tracking-normal">(prévu : {formatDistanceMeters(prescribed.distanceMeters)})</span>
              )}
            </label>
            <input
              id={id("distance")}
              inputMode="decimal"
              value={mesures.distanceKm}
              onChange={(event) => patch({ distanceKm: event.target.value })}
              placeholder="Ex : 3,3"
              className={classeMesure}
            />
          </div>
          )}
          {showRepetitions && (
            <div className="min-w-0">
              <label htmlFor={id("reps")} className="mb-2 block text-xs uppercase tracking-wide text-muted-foreground">
                Répétitions terminées
                {prescribed.repetitions !== null && (
                  <span className="ml-2 normal-case tracking-normal">(prévu : {prescribed.repetitions})</span>
                )}
              </label>
              <input
                id={id("reps")}
                inputMode="numeric"
                value={mesures.repetitionsDone}
                onChange={(event) => patch({ repetitionsDone: event.target.value })}
                placeholder={prescribed.repetitions !== null ? `Ex : ${prescribed.repetitions}` : "Ex : 6"}
                className={classeMesure}
              />
            </div>
          )}
          {showElevation && (
            <div className="min-w-0">
              <label htmlFor={id("deniv")} className="mb-2 block text-xs uppercase tracking-wide text-muted-foreground">
                Dénivelé réalisé (m)
                {prescribed.elevationGainMeters !== null && (
                  <span className="ml-2 normal-case tracking-normal">(prévu : {prescribed.elevationGainMeters} m)</span>
                )}
              </label>
              <input
                id={id("deniv")}
                inputMode="numeric"
                value={mesures.elevation}
                onChange={(event) => patch({ elevation: event.target.value })}
                placeholder="Ex : 320"
                className={classeMesure}
              />
            </div>
          )}
          <div className="min-w-0">
            <label htmlFor={id("rpe")} className="mb-2 block text-xs uppercase tracking-wide text-muted-foreground">
              RPE du bloc
              <span className="ml-2 normal-case tracking-normal">(difficulté de CE segment)</span>
            </label>
            <select
              id={id("rpe")}
              value={draft.rpe}
              onChange={(event) => patch({ rpe: event.target.value })}
              className={`${inputClass} appearance-none`}
            >
              <option value="">Non renseigné</option>
              {rpeOptions.map((value) => (
                <option key={value} value={value}>
                  {formatRpeFr(value)} / 10
                </option>
              ))}
            </select>
          </div>
          <div className="min-w-0">
            <label htmlFor={id("pain")} className="mb-2 block text-xs uppercase tracking-wide text-muted-foreground">
              Douleur ou gêne sur ce bloc
            </label>
            <select
              id={id("pain")}
              value={draft.painLevel}
              onChange={(event) => patch({ painLevel: event.target.value as PainLevel })}
              className={`${inputClass} appearance-none`}
            >
              {PAIN_LEVELS.map((level) => (
                <option key={level} value={level}>
                  {level === "aucune" ? "Aucune" : `Gêne ${level}`}
                </option>
              ))}
            </select>
          </div>
          {draft.painLevel !== "aucune" && (
            <div className="min-w-0">
              <label htmlFor={id("pain-detail")} className="mb-2 block text-xs uppercase tracking-wide text-muted-foreground">
                Où / comment ? (optionnel)
              </label>
              <input
                id={id("pain-detail")}
                value={draft.painDetail}
                onChange={(event) => patch({ painDetail: event.target.value })}
                placeholder="Ex : mollet droit dans les descentes"
                className={inputClass}
              />
            </div>
          )}
        </div>

        <div>
          <label htmlFor={id("comment")} className="mb-2 block text-xs uppercase tracking-wide text-muted-foreground">
            Commentaire sur ce bloc
          </label>
          <textarea
            id={id("comment")}
            rows={2}
            value={draft.comment}
            onChange={(event) => patch({ comment: event.target.value })}
            placeholder="Ex : dernière répétition non terminée."
            className={`${inputClass} resize-none py-3`}
          />
        </div>

        {error && (
          <p role="alert" className="rounded-panel border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm text-destructive">
            {error}
          </p>
        )}
      </div>
    </div>
  );
}
