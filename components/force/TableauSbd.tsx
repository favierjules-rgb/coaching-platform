import { arrondirAuCentieme } from "@/lib/force/records";
import {
  LIBELLES_MOUVEMENT_SBD,
  MOUVEMENTS_SBD,
  type Composante,
  type DesignationsLues,
  type MotifComposanteManquante,
  type NatureTotal,
  type ProvenanceComposante,
  type TotalSbd,
} from "@/lib/force/sbd";

/**
 * LE TOTAL SBD — deux indicateurs DISTINCTS, réel et estimé (lot R3).
 *
 * Composant de présentation pur : il ne calcule rien, il affiche ce que
 * `lib/force/sbd.ts` a rendu. Un total incomplet est écrit « incomplet » ;
 * la somme partielle, quand elle est montrée, est nommée comme telle. Aucun
 * zéro n'est affiché à la place d'une valeur manquante.
 */

const TITRE_NATURE = {
  reel: "Total réel",
  estime: "Total estimé",
} as const satisfies Record<NatureTotal, string>;

const PRECISION_NATURE = {
  reel: "1RM réels uniquement",
  estime: "Epley depuis le 5RM en vigueur (les 1RM saisis « estimés » n'y entrent pas)",
} as const satisfies Record<NatureTotal, string>;

export const LIBELLES_MOTIF_MANQUANT = {
  "mouvement-non-designe": "aucun exercice de référence disponible (non désigné, ou archivé et non visible)",
  "exercice-archive": "exercice de référence archivé : mouvement indisponible",
  "record-manquant": "aucun record",
  "unite-par-haltere": "record par haltère, non intégré au total",
} as const satisfies Record<MotifComposanteManquante, string>;

const LIBELLE_PROVENANCE = {
  "1rm-reel": "1RM réel",
  "epley-depuis-5rm": "Epley depuis le 5RM",
} as const satisfies Record<ProvenanceComposante, string>;

export function kg(valeur: number): string {
  return `${arrondirAuCentieme(valeur).toLocaleString("fr-FR", { maximumFractionDigits: 2 })} kg`;
}

function LigneComposante({ composante }: { readonly composante: Composante }) {
  const libelle = LIBELLES_MOUVEMENT_SBD[composante.mouvement];
  return (
    <li className="flex items-baseline justify-between gap-3 border-b border-border/60 py-1.5 last:border-0" data-composante={composante.mouvement}>
      <span className="text-xs uppercase tracking-wide text-muted-foreground">
        {libelle}
        {composante.exercice && <span className="ml-1 normal-case tracking-normal text-muted-foreground/70">· {composante.exercice.nom}</span>}
      </span>
      {composante.etat === "present" ? (
        <span className="text-right text-sm tabular-nums text-foreground">
          {kg(composante.chargeKg)}
          <span className="ml-1 text-[10px] uppercase tracking-wide text-muted-foreground">{LIBELLE_PROVENANCE[composante.provenance]}</span>
        </span>
      ) : (
        <span className="text-right text-xs text-muted-foreground/70" data-manquant={composante.motif}>
          Manquant — {LIBELLES_MOTIF_MANQUANT[composante.motif]}
        </span>
      )}
    </li>
  );
}

function CarteTotal({ total }: { readonly total: TotalSbd }) {
  return (
    <div className="rounded-card border border-border bg-surface-soft/40 p-4" data-total-sbd={total.nature}>
      <div className="flex items-baseline justify-between gap-3">
        <p className="text-[11px] uppercase tracking-wide text-muted-foreground">{TITRE_NATURE[total.nature]}</p>
        <p className="text-[10px] text-muted-foreground/70">{PRECISION_NATURE[total.nature]}</p>
      </div>
      {total.totalKg !== null ? (
        <p className="mt-1 font-heading text-2xl font-bold tabular-nums text-foreground" data-total-complet="oui">
          {kg(total.totalKg)}
        </p>
      ) : (
        <p className="mt-1 text-sm text-muted-foreground" data-total-complet="non">
          Total incomplet
          {total.sommePartielleKg > 0 && (
            <span className="ml-2 text-xs tabular-nums">(somme partielle : {kg(total.sommePartielleKg)})</span>
          )}
        </p>
      )}
      <ul className="mt-3">
        {MOUVEMENTS_SBD.map((m) => (
          <LigneComposante key={m} composante={total.composantes[m]} />
        ))}
      </ul>
    </div>
  );
}

export function TableauSbd({
  totaux,
  designations,
}: {
  readonly totaux: Readonly<Record<NatureTotal, TotalSbd>> | null;
  readonly designations: DesignationsLues | null;
}) {
  if (designations === null) {
    return (
      <p className="rounded-card border border-border bg-surface-soft/40 p-4 text-xs text-muted-foreground" data-sbd="indisponible">
        Total SBD indisponible : la désignation des mouvements n&apos;est pas encore activée sur ce serveur.
      </p>
    );
  }
  if (!designations.ok) {
    return (
      <p className="rounded-card border border-border bg-surface-soft/40 p-4 text-xs text-muted-foreground" data-sbd="ambigu">
        Total SBD non calculé : désignation incohérente pour le mouvement « {LIBELLES_MOUVEMENT_SBD[designations.mouvement]} ».
      </p>
    );
  }
  if (totaux === null) return null;
  return (
    <div className="grid grid-cols-1 gap-3 md:grid-cols-2" data-sbd="totaux">
      <CarteTotal total={totaux.reel} />
      <CarteTotal total={totaux.estime} />
    </div>
  );
}
