import "server-only";

import {
  actionApresVerdict,
  estCodeVerdictOuverture,
  transitionAutorisee,
  type CodeVerdictOuverture,
  type StatutTerminal,
  type VerdictOuverture,
} from "@/lib/nutrition/droit-analyse";
import {
  estVerdictResolution,
  type VerdictResolution,
} from "@/lib/nutrition/resolution-incertaine";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { createSupabaseServerClient } from "@/lib/supabase/server";

/**
 * PHOTO REPAS IA — LOT P1 : ACCÈS SERVEUR AUX TENTATIVES D'ANALYSE.
 *
 * ⚠️ `server-only` EN PREMIÈRE LIGNE. Ce module ne doit jamais être tiré dans
 * un composant client : il n'y a pourtant aucune clé ici, mais la règle du
 * dépôt est de marquer tout accès serveur, et P3 ajoutera la clé du
 * fournisseur dans ce même voisinage.
 *
 * ⚠️ AUCUNE RÈGLE N'EST APPLIQUÉE ICI. Ce module APPELLE la base et TRADUIT
 * sa réponse. Décider en TypeScript si un droit est disponible, puis insérer,
 * serait exactement la séquence vulnérable que P0 proscrit : deux requêtes
 * simultanées liraient la même chose et passeraient toutes les deux. Les
 * contrôles sont dans `ouvrir_analyse_photo`, sous verrou.
 *
 * ⚠️ CE LOT N'APPELLE AUCUNE INTELLIGENCE ARTIFICIELLE. Les colonnes `model`,
 * `usage` et `result` existent, et restent vides jusqu'à P3.
 */

/** Issue d'une demande d'ouverture, côté serveur. */
export type ResultatOuverture =
  | { readonly etat: "verdict"; readonly verdict: VerdictOuverture }
  | { readonly etat: "indisponible"; readonly motif: string };

interface LigneVerdict {
  code?: unknown;
  analyse_id?: unknown;
  analyses_du_jour?: unknown;
}

/**
 * Traduit la ligne composite rendue par la fonction SQL.
 *
 * ⚠️ UN CODE INCONNU N'EST PAS SILENCIEUSEMENT ACCEPTÉ. Si la base rendait
 * demain un verdict que ce module ne connaît pas — parce qu'une migration
 * l'aurait ajouté sans toucher au TypeScript — on rend « indisponible »
 * plutôt que de deviner. Mieux vaut un écran qui refuse de conclure qu'un
 * écran qui conclut à tort.
 */
function lireVerdict(ligne: unknown): ResultatOuverture {
  if (ligne === null || typeof ligne !== "object") {
    return { etat: "indisponible", motif: "verdict illisible" };
  }
  const brut = ligne as LigneVerdict;
  const code = typeof brut.code === "string" ? brut.code : "";
  if (!estCodeVerdictOuverture(code)) {
    return { etat: "indisponible", motif: `verdict inconnu : ${code || "(vide)"}` };
  }
  const analyseId = typeof brut.analyse_id === "string" ? brut.analyse_id : null;
  const analysesDuJour =
    typeof brut.analyses_du_jour === "number" ? brut.analyses_du_jour : 0;
  return { etat: "verdict", verdict: { code, analyseId, analysesDuJour } };
}

/**
 * Demande l'ouverture d'un droit d'analyse sur un repas.
 *
 * `idempotencyKey` est fournie par l'appelant et doit être STABLE pour une
 * même intention : c'est elle qui rend un double clic inoffensif. Un renvoi
 * de la même clé retrouve la tentative au lieu d'en ouvrir une seconde.
 */
export async function ouvrirAnalysePhoto(
  consumedMealId: string,
  idempotencyKey: string,
): Promise<ResultatOuverture> {
  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return { etat: "indisponible", motif: "client Supabase indisponible" };
  }
  const { data, error } = await supabase.rpc("ouvrir_analyse_photo", {
    p_consumed_meal_id: consumedMealId,
    p_idempotency_key: idempotencyKey,
  });
  if (error) {
    return { etat: "indisponible", motif: error.code ?? "erreur_rpc" };
  }
  // La fonction rend UNE ligne composite ; le client la rend parfois dans un
  // tableau d'une ligne selon la forme déclarée. On accepte les deux.
  const ligne = Array.isArray(data) ? (data[0] ?? null) : data;
  return lireVerdict(ligne);
}

/* ════════════════════════════════════════════════════════════════════════
 * LES TRANSITIONS INTERNES — RÉSERVÉES AU SERVEUR (11/12/2026)
 * ════════════════════════════════════════════════════════════════════════
 * ⚠️ DÉCISION : un élève ne doit pas pouvoir modifier directement les
 * transitions internes de facturation et de sécurité de ses analyses. La
 * clôture, le marquage `appel_emis` et la reprise des orphelines passent donc
 * par des fonctions `_serveur` exécutables par `service_role` SEUL
 * (migration 20261211090000). Toute fonction que la route appellerait avec le
 * jeton de l'élève, l'élève pourrait l'appeler lui-même par PostgREST.
 *
 * ⚠️ LE CLIENT `service_role` NE SERT QU'À CES TROIS APPELS. Lectures,
 * ouverture du droit, écriture au journal et abandon restent sous le client
 * de l'élève et sous la RLS.
 *
 * ⚠️ `studentId` EST CELUI QUE LA ROUTE A DÉRIVÉ DE LA SESSION — jamais une
 * valeur reçue du navigateur. Chaque fonction SQL revérifie que la tentative
 * appartient à cet élève.
 */

/**
 * Les transitions serveur sont-elles possibles ?
 *
 * ⚠️ À INTERROGER AVANT D'OUVRIR UNE TENTATIVE. Une tentative ouverte sans
 * clé `service_role` ne pourrait être ni marquée, ni close, ni reprise : elle
 * resterait `running` et bloquerait le repas. Rend un booléen, rien de la clé.
 *
 * ⚠️ PRÉSENCE, PAS VALIDITÉ — mesuré par l'audit indépendant final (R-4).
 * Une clé présente mais invalide passe ce prédicat. La validité est établie
 * par le PREMIER appel serveur réel de la route, la reprise des orphelines,
 * dont l'échec arrête la demande AVANT l'ouverture (voir
 * `reprendreAnalysesOrphelines`).
 */
export function transitionsServeurDisponibles(): boolean {
  return createSupabaseAdminClient() !== null;
}

/**
 * Clôt une tentative EN COURS, en succès ou en échec.
 *
 * ⚠️ LA TRANSITION EST VÉRIFIÉE DEUX FOIS, ET CE N'EST PAS REDONDANT. Ici
 * pour échouer tôt et lisiblement ; dans la base, par la clause
 * `and a.status = 'running'`, parce que c'est la seule des deux qui tient
 * sous concurrence.
 */
export async function cloturerAnalysePhoto(params: {
  readonly studentId: string;
  readonly analyseId: string;
  readonly statut: StatutTerminal;
  readonly model?: string | null;
  readonly usage?: unknown;
  readonly result?: unknown;
  readonly errorCode?: string | null;
  /**
   * `stop_details` d'un refus du modèle (forme `detailsRefusJsonb`) —
   * 12/12/2026, réserve R-1. La base ne l'écrit que pour
   * `uncertain` + `modele_refus` et l'ignore partout ailleurs.
   */
  readonly detailsRefus?: unknown;
}): Promise<boolean> {
  if (!transitionAutorisee("running", params.statut)) return false;

  const serveur = createSupabaseAdminClient();
  if (!serveur) return false;

  const { data, error } = await serveur.rpc("cloturer_analyse_photo_serveur", {
    p_student_id: params.studentId,
    p_analyse_id: params.analyseId,
    p_status: params.statut,
    p_model: params.model ?? null,
    p_usage: (params.usage ?? null) as never,
    p_result: (params.result ?? null) as never,
    p_error_code: params.errorCode ?? null,
    p_details_refus: (params.detailsRefus ?? null) as never,
  });
  if (error) {
    /*
     * ⚠️ OBSERVABLE DEPUIS LE 12/12/2026 — RÉSERVE R-4. Une clôture refusée
     * laisse la tentative `running` ; la reprise serveur la tranchera après
     * cinq minutes, sans aucun appel au fournisseur. Le code d'erreur est
     * journalisé, jamais la clé ni le contenu.
     */
    console.error(`[AnalysePhoto] clôture impossible : ${error.code ?? "erreur"}`);
    return false;
  }
  return data === true;
}

/*
 * ⚠️ `lireAnalyseActive` ET SON TYPE `AnalysePhoto` ONT ÉTÉ SUPPRIMÉS LE
 * 11/12/2026. Aucun appelant (mesuré : une seule occurrence, sa définition) ;
 * son filtre `running`/`succeeded` ignorait `uncertain`, et faisait donc
 * passer un repas bloqué pour libre. La lecture de l'état d'une analyse a UN
 * seul contrat : `lireAnalysesPhotoDesRepas` (lib/supabase/consumed-meals.ts)
 * traduite par `etatDepuisLignes` (lib/nutrition/etat-analyse-repas.ts), qui
 * connaît les quatre statuts.
 */

/** Commodité : que doit faire l'appelant de ce verdict ? */
export function actionPour(code: CodeVerdictOuverture) {
  return actionApresVerdict(code);
}

/* ════════════════════════════════════════════════════════════════════════
 * P3 — CORRECTIONS DE L'AUDIT INDÉPENDANT (09/12/2026)
 * ════════════════════════════════════════════════════════════════════════
 * Quatre traductions de plus, aucune règle de plus : les décisions restent
 * dans les fonctions SQL, sous verrou.
 */

/**
 * Marque la tentative comme potentiellement facturée.
 *
 * ⚠️ APPELÉE JUSTE AVANT LE `fetch`, ET SON ÉCHEC EST BLOQUANT. Si ce
 * marquage ne passe pas, l'appel ne doit PAS partir : un appel parti mais non
 * marqué échapperait au plafond technique, qui est précisément la borne de
 * dépense que l'audit a trouvée manquante (A-P3-04).
 *
 * ⚠️ DEPUIS LE 13/12/2026 (migration 20261214090000) : `true` SEULEMENT pour
 * l'invocation qui fait la transition, et la consommation technique est
 * inscrite au registre des quotas dans la même transaction. Une tentative déjà
 * marquée rend `false` : aucun second envoi ne peut être autorisé.
 */
export async function marquerAppelEmis(studentId: string, analyseId: string): Promise<boolean> {
  const serveur = createSupabaseAdminClient();
  if (!serveur) return false;
  const { data, error } = await serveur.rpc("marquer_appel_emis_serveur", {
    p_student_id: studentId,
    p_analyse_id: analyseId,
  });
  if (error) return false;
  return data === true;
}

/**
 * Résout les tentatives `running` orphelines de l'élève courant.
 *
 * ⚠️ APPELÉE AU DÉBUT DE CHAQUE DEMANDE D'ANALYSE, et c'est le mécanisme de
 * détection réel — correction A-P3-02. Il n'y a pas de tâche planifiée à
 * surveiller : la reprise a lieu là où un écran attend, donc là où elle sert.
 * Elle est idempotente et sûre en concurrence (`for update skip locked`), et
 * son coût est un index partiel sur (élève, date).
 *
 * ⚠️ ELLE NE RELANCE RIEN. Une tentative dont l'appel était parti devient
 * `uncertain`, jamais `failed` : le repas reste bloqué. (L'élève ne peut plus
 * le libérer lui-même depuis le 12/12/2026 ; seule la résolution serveur le
 * fait, sur preuve `appel_emis = false`.) Une tentative dont l'appel n'était
 * PAS parti devient `failed` (`appel_non_emis`) : le repas est libéré.
 *
 * ⚠️ DEPUIS LE 12/12/2026 (RÉSERVES R-4 ET R-5) :
 *   · elle rend un résultat DISCRIMINÉ. L'ancien `number` rendait `0` aussi
 *     bien pour « rien à reprendre » que pour « reprise impossible » : la
 *     route ouvrait alors une tentative qu'aucune transition serveur ne
 *     pourrait clore (clé de service présente mais invalide) ;
 *   · elle est aussi appelée par `POST /api/student/analyse-photo/reprise`,
 *     sur « Actualiser », pour qu'un repas resté `running` ne dépende plus
 *     d'une nouvelle demande d'analyse sur un autre repas.
 */
export type ResultatReprise =
  | { readonly etat: "reprise"; readonly traitees: number }
  | { readonly etat: "indisponible" };

export async function reprendreAnalysesOrphelines(studentId: string): Promise<ResultatReprise> {
  const serveur = createSupabaseAdminClient();
  if (!serveur) return { etat: "indisponible" };
  // ⚠️ AUCUN INTERVALLE TRANSMIS : l'âge minimal (5 minutes) est fixé en SQL.
  const { data, error } = await serveur.rpc("reprendre_analyses_orphelines_serveur", {
    p_student_id: studentId,
  });
  if (error) {
    console.error(`[AnalysePhoto] reprise des orphelines impossible : ${error.code ?? "erreur"}`);
    return { etat: "indisponible" };
  }
  if (typeof data !== "number") return { etat: "indisponible" };
  return { etat: "reprise", traitees: data };
}

/*
 * ⚠️ `abandonnerAnalyseIncertaine` SUPPRIMÉE LE 12/12/2026 (et la fonction SQL
 * avec elle, migration 20261212090000). Décision définitive : un étudiant ne
 * peut jamais transformer lui-même une tentative `uncertain` en `failed`.
 */

/**
 * Demande la RÉSOLUTION d'une tentative incertaine — mécanisme serveur.
 *
 * ⚠️ ELLE NE LIBÈRE LE REPAS QUE SUR PREUVE. La fonction SQL ne passe la
 * tentative à `failed` que si `appel_emis` est faux ; sinon elle rend
 * `refusee_appel_emis` et ne change rien. Elle journalise chaque demande, ne
 * touche jamais `appel_emis`, et n'appelle aucun fournisseur.
 *
 * Rend le verdict de la base, ou `indisponible` si le serveur n'a pas pu la
 * joindre ou a rendu une valeur inconnue — jamais un verdict deviné.
 */
export async function resoudreAnalyseIncertaine(
  studentId: string,
  analyseId: string,
): Promise<VerdictResolution | "indisponible"> {
  const serveur = createSupabaseAdminClient();
  if (!serveur) return "indisponible";
  const { data, error } = await serveur.rpc("resoudre_analyse_incertaine_serveur", {
    p_student_id: studentId,
    p_analyse_id: analyseId,
  });
  if (error) {
    console.error(`[AnalysePhoto] résolution : ${error.code ?? "erreur"}`);
    return "indisponible";
  }
  return estVerdictResolution(data) ? data : "indisponible";
}

/** Une entrée de journal, telle que la RPC transactionnelle l'attend. */
export interface EntreeAEnregistrer {
  readonly source_type: "catalog_food" | "product" | "free";
  readonly food_id?: string;
  readonly product_id?: string;
  readonly label?: string;
  readonly quantity: number;
  readonly unit: string;
  readonly protein_per_100?: number;
  readonly carb_per_100?: number;
  readonly fat_per_100?: number;
}

export type ResultatEnregistrement =
  | { readonly etat: "ecrit"; readonly lignes: number }
  | { readonly etat: "deja_enregistre" }
  | { readonly etat: "refuse" }
  | { readonly etat: "indisponible" };

/**
 * Écrit au journal, en UNE transaction — corrections A-P3-03 et A-P3-07.
 *
 * ⚠️ UN SEUL APPEL POUR TOUTE LA LISTE, ET C'EST LE POINT. La boucle côté
 * navigateur laissait des lignes partielles quand un aliment échouait, puis
 * les dupliquait au rejeu. La fonction SQL écrit tout ou rien, et un second
 * envoi du même `analyseId` ne réécrit rien.
 */
export async function enregistrerAnalysePhoto(
  analyseId: string,
  entrees: readonly EntreeAEnregistrer[],
): Promise<ResultatEnregistrement> {
  const supabase = await createSupabaseServerClient();
  if (!supabase) return { etat: "indisponible" };
  const { data, error } = await supabase.rpc("enregistrer_analyse_photo", {
    p_analyse_id: analyseId,
    p_entrees: entrees as never,
  });
  if (error) {
    // ⚠️ UNE EXCEPTION SQL EST UN REFUS, PAS UN SUCCÈS PARTIEL : la
    // transaction a été annulée, donc aucune ligne n'a survécu.
    console.error(`[AnalysePhoto] enregistrement : ${error.code ?? "erreur"}`);
    return { etat: "refuse" };
  }
  if (typeof data !== "number") return { etat: "indisponible" };
  if (data < 0) return { etat: "refuse" };
  if (data === 0) return { etat: "deja_enregistre" };
  return { etat: "ecrit", lignes: data };
}
