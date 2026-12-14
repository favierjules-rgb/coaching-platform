/**
 * PHOTO REPAS IA — LOT P1 : LA LOGIQUE PURE DU DROIT D'ANALYSE.
 *
 * ────────────────────────────────────────────────────────────────────────────
 * CE QUE CE MODULE EST, ET CE QU'IL N'EST PAS
 * ────────────────────────────────────────────────────────────────────────────
 * Il n'applique AUCUNE règle. La règle vit dans la base
 * (supabase/migrations/20261207090000_analyses_photo_repas.sql) : deux index
 * partiels et un verrou consultatif. Un module TypeScript ne peut pas
 * garantir l'unicité ni un plafond — il perd la course dès que deux requêtes
 * arrivent ensemble.
 *
 * Ce module NOMME les états et les verdicts, pour que l'appelant les épuise
 * au compilateur, et il reproduit la frontière de journée pour pouvoir
 * l'afficher sans interroger la base. Rien de plus.
 *
 * ⚠️ AUCUN APPEL D'INTELLIGENCE ARTIFICIELLE N'EXISTE DANS CE LOT, ni ici ni
 * ailleurs. Pas de clé, pas de fournisseur, pas d'invite.
 */

/* ════════════════════════════════════════════════════════════════════════
 * I. LES ÉTATS D'UNE TENTATIVE
 * ════════════════════════════════════════════════════════════════════════ */

/**
 * ⚠️ QUATRE STATUTS DEPUIS LE 09/12/2026 — CORRECTION A-P3-01 ET A-P3-02.
 * `uncertain` dit « la demande est partie chez le fournisseur et nous ne
 * savons pas ce qu'il en a fait ». Ce n'est PAS un échec : un échec libère le
 * repas, un état incertain le bloque, parce que relancer paierait peut-être
 * une seconde fois un travail déjà fait. Migration
 * 20261209090000_analyse_photo_etat_incertain.sql.
 */
export type StatutAnalyse = "running" | "succeeded" | "failed" | "uncertain";

/** Liste NOMMÉE : un statut ajouté sans toucher ici ne compile pas. */
const STATUTS = {
  running: true,
  succeeded: true,
  failed: true,
  uncertain: true,
} satisfies Record<StatutAnalyse, true>;

export function estStatutAnalyse(valeur: string): valeur is StatutAnalyse {
  return Object.prototype.hasOwnProperty.call(STATUTS, valeur);
}

/**
 * ⚠️ `running` N'EST PAS UN ÉTAT D'ARRIVÉE. On ne rouvre pas une tentative :
 * on en ouvre une autre. La base dit la même chose, par la clause
 * `where … and a.status = 'running'` de `cloturer_analyse_photo`.
 */
export type StatutTerminal = Extract<StatutAnalyse, "succeeded" | "failed" | "uncertain">;

export function transitionAutorisee(depuis: StatutAnalyse, vers: StatutAnalyse): boolean {
  // ⚠️ `uncertain` EST UN ÉTAT D'ARRIVÉE, pas une étape : on n'en repart pas
  // vers `running`. Le seul mouvement qui le quitte est la RÉSOLUTION SERVEUR
  // (`resoudre_analyse_incertaine_serveur`, 12/12/2026), qui le mène à
  // `failed` SEULEMENT si `appel_emis` est faux. L'élève ne peut plus
  // l'abandonner lui-même.
  if (depuis === "uncertain") return vers === "failed";
  if (depuis !== "running") return false;
  return vers === "succeeded" || vers === "failed" || vers === "uncertain";
}

/**
 * Le statut occupe-t-il le droit du repas ?
 *
 * ⚠️ C'EST LA MÊME LISTE QUE LE PRÉDICAT DE L'INDEX PARTIEL
 * `meal_photo_analyses_actif_par_repas`, et c'est volontaire : si les deux
 * divergeaient, l'écran annoncerait un droit que la base refuserait. Le
 * contrôle LOGIQUE-07 de scripts/tests/droit-analyse-photo.mts lit le
 * fichier SQL et compare les deux listes.
 */
export function occupeLeDroit(statut: StatutAnalyse): boolean {
  return statut === "running" || statut === "succeeded" || statut === "uncertain";
}

/** Un échec rouvre le droit — par SORTIE de l'index, pas par remboursement. */
export function rouvreLeDroit(statut: StatutAnalyse): boolean {
  return statut === "failed";
}

/**
 * Le statut compte-t-il dans le DROIT COMMERCIAL de dix analyses par jour ?
 *
 * ⚠️ DEUX QUESTIONS DIFFÉRENTES, DEUX FONCTIONS — et les confondre était une
 * part du défaut A-P3-04. « Ce statut bloque-t-il le repas ? »
 * (`occupeLeDroit`, aligné sur l'index partiel) n'est pas « ce statut coûte-t-il
 * un droit à l'élève ? ». Une tentative incertaine bloque le repas mais ne
 * consomme PAS de droit : la panne n'est pas de la faute de l'élève
 * (décision 1.2). Le SQL compte donc `status in ('running','succeeded')`.
 */
export function compteDansLeDroitJournalier(statut: StatutAnalyse): boolean {
  return statut === "running" || statut === "succeeded";
}

/**
 * Le plafond TECHNIQUE de dépense — correction A-P3-04.
 *
 * ⚠️ IL NE SE LIT PAS DANS LE STATUT, mais dans `appel_emis`. Un `failed` peut
 * avoir été facturé (réponse non conforme reçue) et un autre pas (MIME refusé
 * avant envoi) : le statut ne distingue pas les deux, le booléen oui.
 * Jusqu'au 09/12/2026, le plafond de dix ne comptait que les analyses
 * réussies ou en cours, si bien que la seule borne de dépense réelle était la
 * cadence de route — 12 par quart d'heure, soit jusqu'à 1 152 appels par jour.
 *
 * ⚠️ VINGT EST UNE VALEUR CONSERVATOIRE, PAS MESURÉE : dix réessais au-delà
 * des dix analyses dues. Elle attend une décision du propriétaire du projet et
 * doit rester égale à `public.plafond_technique_analyses_photo()`.
 */
export const PLAFOND_TECHNIQUE_JOURNALIER = 20;

export function compteDansLePlafondTechnique(appelEmis: boolean): boolean {
  return appelEmis;
}

/* ════════════════════════════════════════════════════════════════════════
 * II. LE PLAFOND JOURNALIER
 * ════════════════════════════════════════════════════════════════════════ */

/** Validé par Jules le 07/12/2026. Doit valoir la borne écrite dans le SQL. */
export const PLAFOND_JOURNALIER = 10;

/**
 * Fuseau métier du projet. `appointments.timezone` y a sa valeur par défaut,
 * et les rappels s'expriment déjà `at time zone 'Europe/Paris'`.
 */
export const FUSEAU_METIER = "Europe/Paris";

/**
 * La journée civile parisienne d'un instant, au format `AAAA-MM-JJ`.
 *
 * ⚠️ MIROIR EXACT DE `(now() at time zone 'Europe/Paris')::date`. Compter en
 * UTC déplacerait la frontière d'une à deux heures selon la saison : un élève
 * qui dîne à 23 h 30 en été verrait son quota imputé au lendemain.
 *
 * ⚠️ CHANGEMENTS D'HEURE : aucune correction n'est appliquée, et c'est
 * délibéré. La journée du passage à l'heure d'hiver dure 25 h, celle du
 * passage à l'heure d'été 23 h. Le plafond reste « 10 par journée civile
 * parisienne » — la règle que lit un humain, et celle que la base applique.
 */
export function jourParisien(instant: Date): string {
  // `en-CA` rend AAAA-MM-JJ, le seul format de date ISO que cette API donne
  // directement. Mesuré : `fr-CA` rend le même, `fr-FR` rend JJ/MM/AAAA.
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: FUSEAU_METIER,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(instant);
}

/* ════════════════════════════════════════════════════════════════════════
 * III. LE VERDICT D'OUVERTURE
 * ════════════════════════════════════════════════════════════════════════ */

export type CodeVerdictOuverture =
  | "ouverte"
  | "idempotent"
  | "en_cours"
  | "deja_faite"
  | "plafond_atteint"
  | "repas_inconnu"
  /**
   * ⚠️ AJOUTÉ PAR P3, CORRECTION A-01. Une clé d'idempotence vide ou blanche
   * atteignait l'INSERT et levait
   * `meal_photo_analyses_idempotency_key_not_blank` — une exception brute, là
   * où la fonction promet un verdict. Elle rend désormais ce code, avant
   * toute lecture et avant le verrou consultatif. Migration
   * 20261208090000_analyse_photo_cle_idempotence.sql.
   */
  | "cle_invalide"
  /**
   * ⚠️ AJOUTÉS LE 09/12/2026 — CORRECTIONS A-P3-01 ET A-P3-04.
   * `incertaine` : une tentative de ce repas est partie chez le fournisseur
   * sans réponse exploitable. Elle bloque le repas et demande une résolution
   * explicite de l'élève ; aucun réessai automatique.
   * `plafond_technique_atteint` : l'élève a épuisé son quota d'APPELS
   * potentiellement facturés du jour, indépendamment de ses dix analyses.
   */
  | "incertaine"
  | "plafond_technique_atteint"
  /**
   * ⚠️ AJOUTÉ PAR LE LOT 2 (13/12/2026) — autorisation individuelle. L'élève
   * n'a pas d'accès Photo IA (absence de ligne, accès désactivé par son coach,
   * ou élève hors coaching). Rendu AVANT le verrou et avant toute insertion :
   * aucune tentative, aucune place de quota. Migration
   * 20261214100000_photo_ia_autorisations.sql.
   */
  | "non_autorise";

const VERDICTS = {
  ouverte: true,
  idempotent: true,
  en_cours: true,
  deja_faite: true,
  plafond_atteint: true,
  repas_inconnu: true,
  cle_invalide: true,
  incertaine: true,
  plafond_technique_atteint: true,
  non_autorise: true,
} satisfies Record<CodeVerdictOuverture, true>;

export function estCodeVerdictOuverture(valeur: string): valeur is CodeVerdictOuverture {
  return Object.prototype.hasOwnProperty.call(VERDICTS, valeur);
}

export interface VerdictOuverture {
  readonly code: CodeVerdictOuverture;
  readonly analyseId: string | null;
  readonly analysesDuJour: number;
}

/**
 * Ce que l'appelant doit FAIRE du verdict.
 *
 *   · `analyser` — la tentative est ouverte, l'appel peut partir (en P3) ;
 *   · `reprendre` — la tentative existait déjà pour cette clé : on rend son
 *     état au lieu d'en ouvrir une seconde, qui coûterait un appel payant ;
 *   · `refuser` — rien à faire, l'écran explique pourquoi.
 */
export type ActionApresVerdict = "analyser" | "reprendre" | "refuser" | "resoudre";

export function actionApresVerdict(code: CodeVerdictOuverture): ActionApresVerdict {
  switch (code) {
    case "ouverte":
      return "analyser";
    case "idempotent":
      return "reprendre";
    case "en_cours":
    case "deja_faite":
    case "plafond_atteint":
    case "plafond_technique_atteint":
    case "repas_inconnu":
    case "cle_invalide":
    case "non_autorise":
      return "refuser";
    /*
     * ⚠️ `resoudre`, ET SURTOUT PAS `analyser`. L'écran doit expliquer que le
     * résultat du précédent appel est inconnu et demander une décision. Rendre
     * `refuser` serait un cul-de-sac — le défaut A-P3-01 — et rendre
     * `analyser` paierait peut-être deux fois.
     */
    case "incertaine":
      return "resoudre";
    default: {
      const jamais: never = code;
      return jamais;
    }
  }
}

/** Message destiné à l'élève. Aucun détail technique, aucun identifiant. */
export function messageVerdict(code: CodeVerdictOuverture): string {
  switch (code) {
    case "ouverte":
      return "Analyse en cours…";
    case "idempotent":
      return "Cette analyse est déjà lancée.";
    case "en_cours":
      return "Une analyse de ce repas est déjà en cours.";
    case "deja_faite":
      return "Ce repas a déjà été analysé. Vous pouvez corriger les aliments à la main.";
    case "plafond_atteint":
      return `Vous avez atteint ${PLAFOND_JOURNALIER} analyses aujourd'hui. Revenez demain.`;
    case "repas_inconnu":
      return "Ce repas est introuvable.";
    /*
     * ⚠️ MESSAGE SANS DÉTAIL TECHNIQUE. Une clé vide est un défaut de
     * l'appelant, jamais une action de l'élève : l'écran l'invite à
     * réessayer et le serveur journalise le code, pas la clé.
     */
    case "cle_invalide":
      return "Cette demande n'a pas pu être identifiée. Réessayez.";
    case "plafond_technique_atteint":
      return "Trop de tentatives d'analyse aujourd'hui. Revenez demain.";
    case "incertaine":
      return "Une analyse de ce repas est partie sans réponse. Elle ne peut pas être relancée : ajoutez les aliments à la main.";
    case "non_autorise":
      return "L'analyse photo n'est pas activée pour votre compte. Ajoutez les aliments à la main ou demandez à votre coach.";
    default: {
      const jamais: never = code;
      return jamais;
    }
  }
}

/* ════════════════════════════════════════════════════════════════════════
 * IV. LES TENTATIVES ORPHELINES
 * ════════════════════════════════════════════════════════════════════════ */

/** Délai proposé dans P0 et retenu ici. */
export const DELAI_ORPHELINE_MS = 5 * 60 * 1000;

/**
 * ⚠️ CETTE FONCTION NE BASCULE RIEN, ELLE REPÈRE.
 *
 * Et la reprise N'EST PAS dans P1, délibérément : un `running` ancien peut
 * correspondre à un appel que le fournisseur a accepté et FACTURÉ, dont la
 * réponse s'est perdue. Le basculer en `failed` ici rouvrirait le droit sur
 * un appel peut-être payé. P3 saura distinguer les deux, parce qu'il saura
 * ce qui est parti. Aucune tâche planifiée n'est créée dans ce lot.
 */
export function estOrpheline(
  statut: StatutAnalyse,
  creeeLe: Date,
  maintenant: Date,
  delaiMs: number = DELAI_ORPHELINE_MS,
): boolean {
  if (statut !== "running") return false;
  return maintenant.getTime() - creeeLe.getTime() >= delaiMs;
}
