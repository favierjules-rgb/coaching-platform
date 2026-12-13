/**
 * PHOTO REPAS IA — LA RÉSOLUTION D'UNE TENTATIVE INCERTAINE (12/12/2026).
 *
 * Module PUR, importable par la route et par l'écran.
 *
 * ⚠️ DÉCISION DÉFINITIVE : un étudiant ne peut jamais transformer lui-même une
 * tentative `uncertain` en `failed`. Seule la fonction SQL
 * `resoudre_analyse_incertaine_serveur` (réservée à `service_role`) peut le
 * faire, et SEULEMENT sur preuve que l'appel n'est pas parti
 * (`appel_emis = false`). Ce module ne décide de rien : il nomme les verdicts
 * que la base rend et dit ce que l'écran en fait.
 *
 * ⚠️ AUCUNE RÉCUPÉRATION DE RÉPONSE. Le fournisseur ne permet pas de retrouver
 * une réponse perdue ; aucun verdict ne prétend le faire.
 */

/** Les verdicts rendus par la base. Liste NOMMÉE, miroir de la contrainte SQL. */
export const VERDICTS_RESOLUTION = [
  /** `uncertain` et `appel_emis = false` : passée à `failed`, repas libéré. */
  "resolue_non_emis",
  /** `uncertain` et `appel_emis = true` : l'appel a pu être facturé, rien ne change. */
  "refusee_appel_emis",
  /** Déjà résolue : rien ne change (idempotence). */
  "deja_resolue",
  /** Ni `uncertain`, ni résolue : rien ne change. */
  "etat_incompatible",
  /** Aucune tentative de cet élève sous cet identifiant. */
  "introuvable",
] as const;
export type VerdictResolution = (typeof VERDICTS_RESOLUTION)[number];

const VERDICTS = {
  resolue_non_emis: true,
  refusee_appel_emis: true,
  deja_resolue: true,
  etat_incompatible: true,
  introuvable: true,
} as const satisfies Record<VerdictResolution, true>;

export function estVerdictResolution(valeur: unknown): valeur is VerdictResolution {
  return typeof valeur === "string" && Object.prototype.hasOwnProperty.call(VERDICTS, valeur);
}

/**
 * Le repas est-il libéré par ce verdict ?
 *
 * ⚠️ VRAI POUR UN SEUL VERDICT, celui qui repose sur la preuve de non-envoi.
 * `deja_resolue` ne libère rien de nouveau : la libération a eu lieu lors de
 * la première résolution.
 */
export function libereLeRepas(verdict: VerdictResolution): boolean {
  switch (verdict) {
    case "resolue_non_emis":
      return true;
    case "refusee_appel_emis":
    case "deja_resolue":
    case "etat_incompatible":
    case "introuvable":
      return false;
    default: {
      const jamais: never = verdict;
      return jamais;
    }
  }
}

/** Ce que l'écran dit à l'élève après une demande de vérification. */
export function messageResolution(verdict: VerdictResolution): string {
  switch (verdict) {
    case "resolue_non_emis":
      return "Cette analyse n'était pas partie. Vous pouvez en relancer une.";
    case "refusee_appel_emis":
      return "Cette analyse a pu être facturée : elle ne peut pas être relancée. Ajoutez les aliments à la main.";
    case "deja_resolue":
      return "Cette analyse a déjà été vérifiée.";
    case "etat_incompatible":
      return "Cette analyse n'est plus incertaine.";
    case "introuvable":
      return "Cette analyse est introuvable.";
    default: {
      const jamais: never = verdict;
      return jamais;
    }
  }
}
