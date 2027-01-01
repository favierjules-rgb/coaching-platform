"use client";

import { COMMENTAIRE_BLOC_MAX, PAIN_LEVELS, type CardioBlockDraft, type CardioBlockPrescribedSnapshot, type CardioSerieBrouillon, type PainLevel } from "@/lib/cardio-feedback";
import { formatDistanceMeters, formatDurationSeconds } from "@/lib/cardio";
import { formatRpeFr, grilleRpe } from "@/lib/rpe";
import { appliquerModificationCardio, champsCardioPertinents, mesuresAffichees } from "@/lib/cardio-preremplissage";
import {
  appliquerModificationBlocDetaille,
  appliquerModificationLigne,
  distanceApplicable,
  modeDetaille,
  seriesAffichees,
  totauxAffiches,
  type DetailCardio,
  type GroupeCardioPrescrit,
} from "@/lib/cardio-series";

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
 *
 * LOT R7 — RÉALISATION SEGMENT PAR SEGMENT (`lib/cardio-series.ts`). Pour un
 * bloc détaillable, les champs de totaux (durée, distance, répétitions) sont
 * remplacés par une ligne par segment — une par répétition et par
 * récupération pour un fractionné — et les totaux réalisés sont CALCULÉS.
 * Dénivelé, RPE du bloc, douleur et commentaire restent au niveau du bloc.
 * Fractionné de plus de 15 répétitions, bloc en plusieurs séries, ou ancien
 * brouillon déjà saisi en totaux : l'écran d'avant R7.
 */
export function CardioBlockFeedbackForm({
  blockId,
  blockLabel,
  prescribed,
  draft,
  error,
  onChange,
  dansParcours = false,
  detail,
}: {
  blockId: string;
  blockLabel: string;
  prescribed: CardioBlockPrescribedSnapshot;
  draft: CardioBlockDraft;
  error: string | null;
  onChange: (next: CardioBlockDraft) => void;
  /** Lot R6 — dans la carte du parcours : le nom du bloc, déjà au bandeau, n'est pas répété. */
  dansParcours?: boolean;
  /** Lot R7 — lignes du bloc (`detailCardio`). Absent : saisie en totaux, comme avant. */
  detail?: DetailCardio;
}) {
  const detaille = modeDetaille(detail, draft);
  const lignesDetail = detaille ? detail.lignes : null;
  const patch = (partial: Partial<CardioBlockDraft>) =>
    onChange(
      lignesDetail
        ? appliquerModificationBlocDetaille(draft, prescribed, lignesDetail, partial)
        : appliquerModificationCardio(draft, prescribed, partial),
    );
  const id = (suffix: string) => `cardio-${blockId}-${suffix}`;
  const champs = champsCardioPertinents(prescribed, draft);
  const showRepetitions = champs.repetitions && !detaille;
  const showElevation = champs.denivele;
  const affichees = mesuresAffichees(draft, prescribed);
  const mesures = affichees.valeurs;
  const lignesAffichees = lignesDetail ? seriesAffichees(draft, lignesDetail) : null;
  const preremplies = lignesAffichees ? lignesAffichees.preremplies : affichees.preremplies;
  // Une valeur préremplie se lit comme une proposition, jamais comme une saisie.
  const classeMesure = preremplies ? `${inputClass} italic text-muted-foreground` : inputClass;

  return (
    <div data-guide="seance-cardio-validation" className="rounded-panel border border-border bg-surface-soft/40 p-3 sm:p-4">
      <h3 className="mb-1 text-xs font-bold uppercase tracking-widest text-foreground">
        Réalisation du bloc
      </h3>
      {!dansParcours && <p className="mb-3 text-xs text-muted-foreground">{blockLabel}</p>}
      {preremplies && (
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

        {detail?.mode === "totaux" && detail.message && (
          <p data-cardio-totaux-message="true" className="rounded-control border border-border bg-background px-3 py-2 text-xs leading-snug text-muted-foreground">
            {detail.message}
          </p>
        )}

        {detaille && lignesAffichees && (
          <LignesRealisation
            groupes={detail.groupes}
            valeurs={lignesAffichees.valeurs}
            preremplies={lignesAffichees.preremplies}
            onLigne={(cle, modification) => onChange(appliquerModificationLigne(draft, prescribed, detail.lignes, cle, modification))}
          />
        )}

        {champs.duree && !detaille && (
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
          {champs.distance && !detaille && (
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
          {/* Protection du 01/01/2027 : 2 000 caractères au plus, compteur
              visible. `maxLength` empêche d'en taper ou d'en coller plus ; un
              ancien brouillon plus long reste affiché en entier (jamais
              tronqué), le compteur le signale et l'envoi le refuse. Pas
              d'`aria-live` : lu avec le champ (`aria-describedby`), il
              n'annonce pas chaque frappe — et le seul `aria-live` du parcours
              reste l'indicateur de position du rail (mesuré : un second
              `aria-live` était pris pour lui). */}
          <textarea
            id={id("comment")}
            rows={2}
            value={draft.comment}
            onChange={(event) => patch({ comment: event.target.value })}
            maxLength={COMMENTAIRE_BLOC_MAX}
            aria-describedby={id("comment-compteur")}
            placeholder="Ex : dernière répétition non terminée."
            className={`${inputClass} resize-none py-3`}
          />
          <p
            id={id("comment-compteur")}
            data-cardio-compteur="true"
            className={`mt-1 text-right text-xs tabular-nums ${draft.comment.length > COMMENTAIRE_BLOC_MAX ? "text-destructive" : "text-muted-foreground"}`}
          >
            {draft.comment.length} / {COMMENTAIRE_BLOC_MAX}
          </p>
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

/* ─── Lot R7 — lignes de réalisation ──────────────────────────────────── */

const champLigne =
  "min-h-10 w-full min-w-0 rounded-control border border-border bg-background px-2 py-1.5 text-center text-sm text-foreground tabular-nums transition-colors focus:border-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/40";

function LignesRealisation({
  groupes,
  valeurs,
  preremplies,
  onLigne,
}: {
  groupes: readonly GroupeCardioPrescrit[];
  valeurs: Readonly<Record<string, CardioSerieBrouillon>>;
  preremplies: boolean;
  onLigne: (cle: string, modification: Partial<Record<"minutes" | "secondes" | "distanceM" | "rpe", string>>) => void;
}) {
  const classe = preremplies ? `${champLigne} italic text-muted-foreground` : champLigne;
  const totaux = totauxAffiches(valeurs);
  const totalTexte = totaux
    ? [
        totaux.durationSeconds !== null ? formatDurationSeconds(totaux.durationSeconds) : null,
        totaux.distanceMeters !== null ? formatDistanceMeters(totaux.distanceMeters) : null,
        totaux.repetitionsDone !== null ? `${totaux.repetitionsDone} rép.` : null,
      ].filter((partie): partie is string => partie !== null).join(" · ")
    : "";
  return (
    <div data-cardio-series="true" className="flex flex-col gap-3">
      {groupes.map((groupe) => {
        // Colonne distance pour le segment si UNE de ses lignes la demande ;
        // les autres lignes gardent une cellule vide (colonnes alignées).
        const avecDistance = groupe.lignes.some((ligne) => distanceApplicable(ligne, valeurs[ligne.cle]));
        const colonnes = avecDistance
          ? "grid-cols-[3.75rem_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1.3fr)_4.5rem]"
          : "grid-cols-[3.75rem_minmax(0,1fr)_minmax(0,1fr)_4.5rem]";
        return (
          <fieldset key={groupe.segmentId} data-cardio-segment={groupe.segmentId} className="min-w-0 rounded-control border border-border/60 px-2 pb-2 pt-1 sm:px-3">
            <legend className="px-1 text-xs font-semibold text-foreground">
              {groupe.titre}
              {groupe.resume && <span className="font-normal text-muted-foreground"> · prévu {groupe.resume}</span>}
            </legend>
            <div aria-hidden="true" className={`grid ${colonnes} gap-1.5 pb-1 text-[11px] uppercase tracking-widest text-muted-foreground`}>
              <span />
              <span className="text-center">Min</span>
              <span className="text-center">S</span>
              {avecDistance && <span className="text-center">m</span>}
              <span className="text-center">RPE</span>
            </div>
            <div className="flex flex-col gap-1.5">
              {groupe.lignes.map((ligne) => {
                const valeur = valeurs[ligne.cle];
                return (
                  <div key={ligne.cle} data-cardio-ligne={ligne.cle} className={`grid ${colonnes} items-center gap-1.5`}>
                    <span className="truncate text-xs text-muted-foreground">{ligne.libelle}</span>
                    <input
                      inputMode="numeric"
                      aria-label={`${ligne.libelleComplet} : minutes réalisées`}
                      value={valeur?.minutes ?? ""}
                      onChange={(event) => onLigne(ligne.cle, { minutes: event.target.value })}
                      placeholder="0"
                      className={classe}
                    />
                    <input
                      inputMode="numeric"
                      aria-label={`${ligne.libelleComplet} : secondes réalisées`}
                      value={valeur?.secondes ?? ""}
                      onChange={(event) => onLigne(ligne.cle, { secondes: event.target.value })}
                      placeholder="0"
                      className={classe}
                    />
                    {avecDistance &&
                      (distanceApplicable(ligne, valeur) ? (
                        <input
                          inputMode="numeric"
                          aria-label={`${ligne.libelleComplet} : distance réalisée en mètres`}
                          value={valeur?.distanceM ?? ""}
                          onChange={(event) => onLigne(ligne.cle, { distanceM: event.target.value })}
                          placeholder="m"
                          className={classe}
                        />
                      ) : (
                        <span aria-hidden="true" />
                      ))}
                    <select
                      aria-label={`${ligne.libelleComplet} : RPE réalisé (facultatif)`}
                      value={valeur?.rpe ?? ""}
                      onChange={(event) => onLigne(ligne.cle, { rpe: event.target.value })}
                      className={`${champLigne} appearance-none px-1`}
                    >
                      <option value="">—</option>
                      {rpeOptions.map((value) => (
                        <option key={value} value={value}>
                          {formatRpeFr(value)}
                        </option>
                      ))}
                    </select>
                  </div>
                );
              })}
            </div>
          </fieldset>
        );
      })}
      {totalTexte && (
        <p data-cardio-total="true" className="text-xs text-muted-foreground">
          {preremplies ? "Total prévu" : "Total réalisé"} : <span className="font-medium text-foreground">{totalTexte}</span>
        </p>
      )}
    </div>
  );
}
