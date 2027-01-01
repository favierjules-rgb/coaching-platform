/**
 * RECORDS DE FORCE ET MOUVEMENTS SBD — lecture et écriture Supabase (lot R3).
 *
 * Mince couche d'accès : toute la logique (validation, unités, historique,
 * total SBD) vit dans `lib/force/*`. Ici on lit, on écrit, on rend un état
 * honnête. Aucune écriture ne contourne la RLS : le client utilisé est celui
 * de l'utilisateur connecté, et chaque écriture passe par une INSERTION
 * (ajout seulement, lot R2) ou par la fonction `definir_mouvement_sbd`
 * (SECURITY INVOKER, lot R3).
 *
 * ⚠️ AVANT LA MIGRATION, L'ÉCRAN LE DIT. Les tables et colonnes des lots R2
 * et R3 n'existent pas en Production tant que les migrations ne sont pas
 * appliquées. Une table absente rend l'état `indisponible` (migration
 * absente), jamais une liste vide qui laisserait croire qu'il n'y a aucun
 * record.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import type { EntreeRecord } from "@/lib/force/records";
import type { ExerciceSbd, MouvementSbd } from "@/lib/force/sbd";
import { estMouvementSbd } from "@/lib/force/sbd";
import {
  entreesDepuisLignes,
  preparerAnnulation,
  preparerInsertion,
  type EntreeLue,
  type LigneRecord,
  type MotifSaisieRefusee,
  type SaisieRecord,
  type SourceSaisissable,
} from "@/lib/force/stockage";
import type { Database } from "@/types/supabase";

type Client = SupabaseClient<Database>;

/** Codes mesurés de PostgREST / PostgreSQL pour un objet absent du schéma. */
const CODES_TABLE_ABSENTE = ["PGRST205", "42P01"] as const;
const CODES_COLONNE_ABSENTE = ["42703", "PGRST204"] as const;

function codeDans(code: string | undefined, liste: readonly string[]): boolean {
  return code !== undefined && liste.includes(code);
}

/* ─── Lecture des records ─── */

export type LectureRecords =
  | {
      readonly etat: "disponible";
      readonly lignes: readonly LigneRecord[];
      readonly entrees: readonly EntreeRecord[];
      readonly refus: readonly Extract<EntreeLue, { ok: false }>[];
    }
  | { readonly etat: "indisponible"; readonly raison: "migration-absente" | "erreur" | "incomplet"; readonly message: string };

/* ─── Lecture paginée (durcissement R2, 01/01/2027) ─── */

/**
 * ⚠️ Mesuré à l'audit : les lectures n'étaient pas paginées ; PostgREST plafonne
 * une réponse (1 000 lignes par défaut sur Supabase, réglage `max_rows`, à
 * confirmer sur le projet) et rend alors un historique TRONQUÉ sans erreur.
 * Désormais : pages successives avec le TOTAL exact (`count: "exact"`), dans
 * l'ordre chronologique stable (`cree_le`, puis `id`). Une page plus courte que
 * demandé (plafond serveur plus bas) ne trompe pas la boucle : elle repart de
 * ce qui a réellement été lu. Si le total n'est pas atteint, la lecture est
 * déclarée INCOMPLÈTE — jamais un historique partiel présenté comme complet.
 */
export const TAILLE_PAGE_RECORDS = 1000;
/** Au-delà (50 000 lignes), la lecture est refusée comme incomplète plutôt que de bloquer l'écran. */
export const PAGES_MAX_RECORDS = 50;

type ErreurLecture = { readonly code?: string };
type PageLue = { data: unknown[] | null; error: ErreurLecture | null; count: number | null };

type LectureComplete =
  | { readonly ok: true; readonly lignes: LigneRecord[] }
  | { readonly ok: false; readonly raison: "migration-absente" | "erreur" | "incomplet" };

export async function lireToutesLesLignes(page: (de: number, a: number) => PromiseLike<PageLue>): Promise<LectureComplete> {
  const lignes: LigneRecord[] = [];
  let total: number | null = null;
  for (let numero = 0; numero < PAGES_MAX_RECORDS; numero += 1) {
    const { data, error, count } = await page(lignes.length, lignes.length + TAILLE_PAGE_RECORDS - 1);
    if (error) return { ok: false, raison: codeDans(error.code, CODES_TABLE_ABSENTE) ? "migration-absente" : "erreur" };
    if (total === null) {
      if (typeof count !== "number") return { ok: false, raison: "incomplet" };
      total = count;
    }
    const lues = (data ?? []) as LigneRecord[];
    lignes.push(...lues);
    if (lignes.length >= total) return { ok: true, lignes };
    // Page vide avant le total : le serveur ne rendra plus rien, la lecture est incomplète.
    if (lues.length === 0) return { ok: false, raison: "incomplet" };
  }
  return { ok: false, raison: "incomplet" };
}

const MESSAGE_INCOMPLET = "L'historique des records est trop volumineux pour être lu en entier : rien n'est affiché plutôt qu'un historique partiel.";

/** Tout l'historique d'UN élève, nommé. Aucun chemin ne lit plusieurs élèves. */
export async function lireRecordsEleve(supabase: Client, studentId: string): Promise<LectureRecords> {
  const lecture = await lireToutesLesLignes((de, a) =>
    supabase
      .from("student_strength_records")
      .select("*", { count: "exact" })
      .eq("student_id", studentId)
      .order("cree_le", { ascending: true })
      .order("id", { ascending: true })
      .range(de, a),
  );
  if (!lecture.ok) {
    if (lecture.raison === "migration-absente") {
      return { etat: "indisponible", raison: "migration-absente", message: "Les records de force ne sont pas encore activés sur ce serveur." };
    }
    if (lecture.raison === "incomplet") return { etat: "indisponible", raison: "incomplet", message: MESSAGE_INCOMPLET };
    return { etat: "indisponible", raison: "erreur", message: "Les records n'ont pas pu être lus." };
  }
  const lignes = lecture.lignes;
  const { entrees, refus } = entreesDepuisLignes(lignes);
  return { etat: "disponible", lignes, entrees, refus };
}

/* ─── Records détectés depuis un retour de séance (lot R5) ─── */

export type LectureRecordsDuRetour =
  | { readonly etat: "disponible"; readonly lignes: readonly LigneRecord[] }
  | { readonly etat: "indisponible"; readonly message: string };

/**
 * Les entrées liées à un retour, PLUS celles qui les corrigent ou les annulent
 * (une correction manuelle n'est pas liée au retour) : sans elles, une entrée
 * annulée par l'élève paraîtrait encore valable. Lecture seule, droits RLS de
 * l'appelant (l'élève lit les siennes, le staff celles de ses élèves).
 */
export async function lireRecordsDuRetour(supabase: Client, workoutFeedbackId: string): Promise<LectureRecordsDuRetour> {
  const liees = await supabase.from("student_strength_records").select("*").eq("workout_feedback_id", workoutFeedbackId);
  if (liees.error) {
    if (codeDans(liees.error.code, CODES_TABLE_ABSENTE)) {
      return { etat: "indisponible", message: "Les records de force ne sont pas encore activés sur ce serveur." };
    }
    return { etat: "indisponible", message: "Les records n'ont pas pu être lus." };
  }
  const lignes = (liees.data ?? []) as LigneRecord[];
  if (lignes.length === 0) return { etat: "disponible", lignes };
  const suites = await supabase
    .from("student_strength_records")
    .select("*")
    .in("remplace_id", lignes.map((ligne) => ligne.id));
  if (suites.error) return { etat: "indisponible", message: "Les records n'ont pas pu être lus." };
  const parId = new Map<string, LigneRecord>();
  for (const ligne of [...lignes, ...((suites.data ?? []) as LigneRecord[])]) parId.set(ligne.id, ligne);
  return { etat: "disponible", lignes: [...parId.values()] };
}

/* ─── Lecture pour l'aperçu coach (lot R4) ─── */

export type LectureRecordsEleves =
  | {
      readonly etat: "disponible";
      readonly eleves: readonly { readonly id: string; readonly nom: string; readonly entrees: readonly EntreeRecord[] }[];
    }
  | { readonly etat: "indisponible"; readonly message: string };

/**
 * Noms et records des élèves concernés par un programme — lecture seule, avec
 * les droits RLS de l'appelant (staff « entraînement » en lecture). Un élève
 * hors du périmètre de l'appelant n'est simplement pas rendu par la base.
 */
export async function lireRecordsEleves(supabase: Client, studentIds: readonly string[]): Promise<LectureRecordsEleves> {
  if (studentIds.length === 0) return { etat: "disponible", eleves: [] };
  const [noms, records] = await Promise.all([
    supabase.from("students").select("id, first_name, last_name").in("id", [...studentIds]),
    lireToutesLesLignes((de, a) =>
      supabase
        .from("student_strength_records")
        .select("*", { count: "exact" })
        .in("student_id", [...studentIds])
        .order("cree_le", { ascending: true })
        .order("id", { ascending: true })
        .range(de, a),
    ),
  ]);
  if (!records.ok) {
    if (records.raison === "migration-absente") {
      return { etat: "indisponible", message: "Les records de force ne sont pas encore activés sur ce serveur." };
    }
    if (records.raison === "incomplet") return { etat: "indisponible", message: MESSAGE_INCOMPLET };
    return { etat: "indisponible", message: "Les records des élèves n'ont pas pu être lus." };
  }
  if (noms.error) return { etat: "indisponible", message: "Les élèves n'ont pas pu être lus." };
  const lignes = records.lignes;
  const eleves = ((noms.data ?? []) as { id: string; first_name: string | null; last_name: string | null }[])
    .map((eleve) => ({
      id: eleve.id,
      nom: [eleve.first_name, eleve.last_name].filter(Boolean).join(" ").trim() || "Élève sans nom",
      entrees: entreesDepuisLignes(lignes.filter((ligne) => ligne.student_id === eleve.id)).entrees,
    }))
    .sort((a, b) => a.nom.localeCompare(b.nom, "fr"));
  return { etat: "disponible", eleves };
}

/* ─── Lecture de la bibliothèque (noms et désignations SBD) ─── */

export interface ExerciceForce extends ExerciceSbd {
  readonly actif: boolean;
}

export type LectureExercices =
  | { readonly etat: "disponible"; readonly exercices: readonly ExerciceForce[]; readonly sbdDisponible: boolean }
  | { readonly etat: "indisponible"; readonly message: string };

type LigneExercice = { id: string; name: string; coach_id: string | null; status: string; mouvement_sbd?: string | null };

function exerciceDepuisLigne(ligne: LigneExercice): ExerciceForce {
  return {
    id: ligne.id,
    nom: ligne.name,
    // Une valeur hors vocabulaire n'est pas une désignation : elle est ignorée.
    mouvementSbd: estMouvementSbd(ligne.mouvement_sbd) ? ligne.mouvement_sbd : null,
    global: ligne.coach_id === null,
    actif: ligne.status === "active",
  };
}

/**
 * Les exercices lisibles par l'utilisateur (la RLS existante décide : actifs
 * pour un élève, tous pour le staff). Si la colonne `mouvement_sbd` n'existe
 * pas encore (migration R3 non appliquée), les noms restent lisibles et
 * `sbdDisponible` vaut `false` : le total SBD le dira, sans rien deviner.
 */
export async function lireExercicesForce(supabase: Client): Promise<LectureExercices> {
  const avec = await supabase.from("exercise_library").select("id, name, coach_id, status, mouvement_sbd").order("name");
  if (!avec.error) {
    return { etat: "disponible", exercices: ((avec.data ?? []) as LigneExercice[]).map(exerciceDepuisLigne), sbdDisponible: true };
  }
  if (!codeDans(avec.error.code, CODES_COLONNE_ABSENTE)) {
    return { etat: "indisponible", message: "La bibliothèque d'exercices n'a pas pu être lue." };
  }
  const sans = await supabase.from("exercise_library").select("id, name, coach_id, status").order("name");
  if (sans.error) return { etat: "indisponible", message: "La bibliothèque d'exercices n'a pas pu être lue." };
  return { etat: "disponible", exercices: ((sans.data ?? []) as LigneExercice[]).map(exerciceDepuisLigne), sbdDisponible: false };
}

/* ─── Écritures ─── */

export type EcritureRecord =
  | { readonly ok: true }
  | { readonly ok: false; readonly motif: MotifSaisieRefusee | "refus-serveur"; readonly message: string };

const MESSAGES_SAISIE = {
  "charge-invalide": "Charge invalide : entre 0 (exclu) et 1000 kg.",
  "date-invalide": "Date invalide : ce jour n'existe pas au calendrier.",
  "date-future": "Date de réalisation future : elle ne peut pas dépasser aujourd'hui.",
  "motif-trop-long": "Le motif dépasse 500 caractères.",
  "source-non-saisissable": "Cette source ne peut pas être saisie.",
} as const satisfies Record<MotifSaisieRefusee, string>;

/** Message de l'erreur serveur, sans fuite technique : la RLS et les contraintes répondent par leur code. */
function messageServeur(code: string | undefined): string {
  switch (code) {
    case "42501":
      return "Action refusée : vous n'avez pas les droits sur ce record.";
    case "23505":
      return "Ce record a déjà été corrigé ou annulé : rechargez la liste.";
    case "23514":
      return "Valeurs refusées par le serveur (charge, unité, type, date future ou cible de la correction).";
    case "23503":
      return "L'entrée visée n'existe plus.";
    default:
      return "L'enregistrement a échoué.";
  }
}

/** Saisie neuve ou correction (`saisie.remplaceId`). */
export async function enregistrerRecord(supabase: Client, saisie: SaisieRecord): Promise<EcritureRecord> {
  const prep = preparerInsertion(saisie);
  if (!prep.ok) return { ok: false, motif: prep.motif, message: MESSAGES_SAISIE[prep.motif] };
  const { error } = await supabase.from("student_strength_records").insert(prep.ligne);
  if (error) return { ok: false, motif: "refus-serveur", message: messageServeur(error.code) };
  return { ok: true };
}

/** Annulation d'une entrée : une ligne de plus, l'entrée visée reste intacte. */
export async function annulerRecord(
  supabase: Client,
  cible: EntreeRecord,
  studentId: string,
  source: SourceSaisissable,
  motif: string,
): Promise<EcritureRecord> {
  const prep = preparerAnnulation(cible, studentId, source, motif);
  if (!prep.ok) return { ok: false, motif: prep.motif, message: MESSAGES_SAISIE[prep.motif] };
  const { error } = await supabase.from("student_strength_records").insert(prep.ligne);
  if (error) return { ok: false, motif: "refus-serveur", message: messageServeur(error.code) };
  return { ok: true };
}

export type EcritureDesignation = { readonly ok: true } | { readonly ok: false; readonly message: string };

/** Désigne (`exerciceId`) ou retire (`null`) l'exercice de référence d'un mouvement. */
export async function definirMouvementSbd(
  supabase: Client,
  mouvement: MouvementSbd,
  exerciceId: string | null,
): Promise<EcritureDesignation> {
  const { error } = await supabase.rpc("definir_mouvement_sbd", { p_mouvement: mouvement, p_exercice: exerciceId });
  if (!error) return { ok: true };
  if (error.code === "42501") return { ok: false, message: "Désignation refusée : droits insuffisants sur la bibliothèque." };
  if (error.code === "23514") return { ok: false, message: "Désignation refusée : exercice privé, archivé ou déjà désigné pour un autre mouvement." };
  if (codeDans(error.code, ["PGRST202", "42883"])) return { ok: false, message: "La désignation SBD n'est pas encore activée sur ce serveur." };
  return { ok: false, message: "La désignation n'a pas pu être enregistrée." };
}
