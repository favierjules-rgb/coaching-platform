"use client";

import type { AccesPhotoIaListe } from "@/hooks/useAccesPhotoIa";

/**
 * LOT 2 — la case « Accès Photo IA » d'un élève.
 *
 * ⚠️ NON ACTIVABLE pour un élève `programme_seul` (D-4) : la base refuserait
 * l'activation (`programme_seul`), l'écran ne la propose donc pas. Pendant le
 * chargement, après une lecture ratée ou pendant une écriture, la case est
 * désactivée : jamais d'état supposé.
 */
export function CaseAccesPhotoIa({
  studentId,
  nom,
  enCoaching,
  etat,
}: {
  studentId: string;
  nom: string;
  enCoaching: boolean;
  etat: AccesPhotoIaListe;
}) {
  const coche = enCoaching && etat.acces(studentId);
  const desactive = !enCoaching || etat.chargement || etat.lectureEnEchec || etat.enCours(studentId);
  const message = etat.message(studentId);
  return (
    <div className="flex flex-none flex-col gap-1" data-photo-ia={studentId}>
      <label
        className={`flex min-h-[44px] items-center gap-2 text-xs uppercase tracking-widest ${
          desactive ? "text-muted-foreground" : "text-foreground"
        }`}
      >
        <input
          type="checkbox"
          data-action="acces-photo-ia"
          className="h-4 w-4 accent-primary"
          checked={coche}
          disabled={desactive}
          aria-label={`Accès Photo IA pour ${nom}`}
          onChange={(e) => void etat.basculer(studentId, e.currentTarget.checked)}
        />
        Accès Photo IA
      </label>
      {!enCoaching && (
        <span className="text-xs text-muted-foreground">Réservée aux élèves en coaching.</span>
      )}
      {enCoaching && etat.lectureEnEchec && (
        <span className="text-xs text-destructive" role="alert">
          État illisible : rechargez la page.
        </span>
      )}
      {/* ⚠️ « Enregistrement… » dès la PREMIÈRE écriture, même sans message
          antérieur (défaut relevé par ACN-31 le 13/12/2026). */}
      {etat.enCours(studentId) ? (
        <span className="text-xs text-muted-foreground" role="status">
          Enregistrement…
        </span>
      ) : (
        message && (
          <span className={`text-xs ${message.erreur ? "text-destructive" : "text-muted-foreground"}`} role="status">
            {message.texte}
          </span>
        )
      )}
    </div>
  );
}
