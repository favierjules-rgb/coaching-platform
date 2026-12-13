import { z } from "zod";

/**
 * ════════════════════════════════════════════════════════════════════════════
 * P3 — LE CORPS DE POST /api/student/analyse-photo, STRICTEMENT BORNÉ
 * ════════════════════════════════════════════════════════════════════════════
 * Extrait de la route pour être testable sans `server-only`, comme
 * `lib/api/schemas/workout-feedback.ts`.
 *
 * ⚠️ `.strict()`, ET AUCUN CHAMP D'IDENTITÉ. Il n'y a pas de `studentId` ici,
 * et toute clé inconnue est rejetée : un navigateur qui en ajouterait un
 * recevrait 400 au lieu d'être cru. L'élève est DÉRIVÉ de la session, et
 * `ouvrir_analyse_photo` le redérive une seconde fois côté base via
 * `current_student_id()`.
 *
 * ⚠️ LA CLÉ D'IDEMPOTENCE EST OBLIGATOIRE ET NON VIDE — correction A-01. Une
 * clé blanche atteignait l'INSERT de P1 et levait une exception PostgreSQL
 * brute. Elle est désormais refusée ici, AVANT tout appel au fournisseur, et
 * la fonction SQL la refuse aussi de son côté (code `cle_invalide`) : deux
 * remparts, parce que la route n'est pas le seul appelant possible.
 */

/** Les types acceptés en entrée du fournisseur, liste NOMMÉE. */
export const MIMES_ANALYSE = ["image/jpeg", "image/png", "image/webp"] as const;

/**
 * ⚠️ BORNES ALIGNÉES SUR CE QUE P2 PRODUIT RÉELLEMENT, pas sur ce que le
 * fournisseur tolère. P2 ramène le grand côté à 1920 et le petit à 1080, et
 * refuse en dessous de 320. Mesure réelle relevée sur l'iPhone de Jules :
 * 1080 × 1440 pour 557 Ko. La limite du fournisseur (10 Mo en base64,
 * 8000 × 8000) est bien plus haute : ces bornes-ci sont celles du contrat
 * interne, donc les plus strictes des deux.
 */
export const COTE_MAX = 1920;
export const COTE_MIN = 320;

/**
 * 4 Mio de base64, soit environ 3 Mio d'image.
 *
 * ⚠️ LARGE À DESSEIN, ET BORNÉ QUAND MÊME. P2 vise 900 Kio mais son barème
 * de qualité s'arrête à 0,70 : une photo très détaillée peut dépasser la
 * cible sans être anormale. 4 Mio laisse passer ces cas et reste très en
 * dessous des 10 Mo du fournisseur.
 */
export const BASE64_MAX_OCTETS = 4 * 1024 * 1024;

/** Base64 standard, sans préfixe `data:` : le préfixe est refusé, pas toléré. */
const base64Schema = z
  .string()
  .min(1)
  .max(BASE64_MAX_OCTETS)
  .regex(/^[A-Za-z0-9+/]+={0,2}$/, "base64 attendu, sans préfixe data:");

export const analysePhotoPayloadSchema = z
  .object({
    consumedMealId: z.string().uuid(),
    /**
     * ⚠️ `.trim()` AVANT `.min(1)` : « 	 » doit être refusé comme vide,
     * sinon le garde SQL serait le seul rempart et l'appel fournisseur aurait
     * déjà pu partir.
     */
    idempotencyKey: z.string().trim().min(8).max(128),
    imageBase64: base64Schema,
    mime: z.enum(MIMES_ANALYSE),
    largeur: z.number().int().min(COTE_MIN).max(COTE_MAX),
    hauteur: z.number().int().min(COTE_MIN).max(COTE_MAX),
  })
  .strict();

export type AnalysePhotoPayload = z.infer<typeof analysePhotoPayloadSchema>;

/**
 * Demande de vérification d'une tentative incertaine — 12/12/2026.
 *
 * ⚠️ UN SEUL CHAMP, ET AUCUN IDENTIFIANT D'ÉLÈVE : l'élève est dérivé de la
 * session par la route. `.strict()` refuse tout champ supplémentaire.
 */
export const resolutionIncertainePayloadSchema = z
  .object({
    analyseId: z.string().uuid(),
  })
  .strict();

/**
 * Les dimensions sont-elles celles que P2 peut produire ?
 *
 * ⚠️ LE CONTRÔLE PORTE SUR LE COUPLE, pas sur chaque côté séparément. Le
 * schéma borne déjà les deux à 1920, mais 1920 × 1920 n'est pas une sortie de
 * P2 : la règle est « grand côté ≤ 1920 ET petit côté ≤ 1080 ». Vérifier les
 * côtés un par un laisserait passer une image carrée de 1920, soit 4 761
 * jetons visuels au lieu de 2 691 — presque le double du coût d'entrée.
 */
export function dimensionsAcceptables(largeur: number, hauteur: number): boolean {
  const grand = Math.max(largeur, hauteur);
  const petit = Math.min(largeur, hauteur);
  return grand <= COTE_MAX && petit <= 1080 && petit >= COTE_MIN;
}

/**
 * Taille réelle de l'image, déduite de la longueur du base64.
 *
 * ⚠️ DÉDUITE, PAS DÉCODÉE. Décoder 4 Mio pour en mesurer la taille double
 * l'empreinte mémoire du serveur pour une information que la longueur donne
 * déjà : 3 octets pour 4 caractères, moins le remplissage.
 */
export function octetsDepuisBase64(base64: string): number {
  const remplissage = base64.endsWith("==") ? 2 : base64.endsWith("=") ? 1 : 0;
  return Math.floor((base64.length * 3) / 4) - remplissage;
}
