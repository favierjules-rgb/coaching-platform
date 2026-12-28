import {
  ESPACES_GUIDES,
  cleEspace,
  cleInvitation,
  invitationDejaProposee,
} from "@/lib/guide-categories";

/**
 * ════════════════════════════════════════════════════════════════════════════
 * L'INVITATION DE PREMIÈRE ARRIVÉE, MÉMORISÉE PAR UTILISATEUR
 * ════════════════════════════════════════════════════════════════════════════
 *
 * ⚠️ LE DÉFAUT CORRIGÉ. Jusqu'ici, « invitation déjà proposée » vivait dans
 * `localStorage` (`guide-invitation-<espace>`). Mesuré dans un vrai Chromium
 * (`scripts/tests/guide-espace-render.mts`, contre-épreuve sur l'ancien
 * composant) :
 *   - la mémoire est celle du NAVIGATEUR, pas du compte. Sur un autre
 *     appareil, un autre navigateur ou une autre origine, l'invitation
 *     revient. Le 26/12/2026, `https://sethcoaching.fr`,
 *     `https://www.sethcoaching.fr` et `https://coachingplatformseth.vercel.app`
 *     répondaient tous 200, sans redirection entre eux : trois mémoires
 *     distinctes pour un même élève ;
 *   - un stockage vidé par le navigateur fait tout revenir ;
 *   - un second élève sur le même appareil hérite des choix du premier, et ne
 *     voit jamais ses propres invitations.
 *
 * ⚠️ OÙ ELLE VIT MAINTENANT : `user_metadata` DU COMPTE SUPABASE AUTH, sous la
 * seule clé `guide_invitations`. C'est la mémoire par utilisateur que fournit
 * déjà le service d'authentification. Elle ne demande ni table, ni colonne,
 * ni migration, ni policy.
 *   - Écriture : `supabase.auth.updateUser({ data })`, c'est-à-dire
 *     `PUT /auth/v1/user` avec le jeton DE LA SESSION (lu dans
 *     `@supabase/auth-js` 2.110.0, `_updateUser`). Le serveur Auth résout
 *     l'utilisateur depuis ce jeton (`getUser(ctx)` dans
 *     `internal/api/user.go` de `supabase/auth`) : il n'existe aucun moyen,
 *     depuis le navigateur, de viser le compte d'un autre.
 *   - Fusion : le serveur fusionne les clés de premier niveau
 *     (`UpdateUserMetaData`, `internal/models/user.go`). Écrire
 *     `guide_invitations` ne touche à aucune autre clé.
 *   - ⚠️ Ces deux lectures ont été faites sur l'étiquette `v2.200.0` de
 *     `supabase/auth`, la version que la CLI a relevée pour le projet le
 *     20/12/2026 (`supabase/.temp/gotrue-version`). Une montée de version
 *     ultérieure par Supabase est possible : à revérifier si ce comportement
 *     change.
 *   - Relevé en lecture seule le 28/12/2026 : sur les 42 comptes, la seule clé
 *     présente dans `user_metadata` est `email_verified`, et aucun compte n'a
 *     de clé `guide_invitations`. Aucune fonction `public`/`rls_interne`,
 *     aucune politique et aucun déclencheur sur `auth.users` ne lit ces
 *     métadonnées.
 *
 * ⚠️ AUCUNE DONNÉE SENSIBLE ICI. `user_metadata` est modifiable par son
 * titulaire : rien d'autre qu'une préférence d'affichage ne doit y aller,
 * et rien n'y est jamais lu pour décider d'un droit.
 */

/** La seule clé écrite dans `user_metadata`. */
export const CLE_METADONNEES_INVITATIONS = "guide_invitations";

const IDS_CONNUS: ReadonlySet<string> = new Set(ESPACES_GUIDES.map((espace) => espace.id));

/** `espace → date ISO de la première proposition`, pour les seuls espaces connus. */
export type InvitationsProposees = Readonly<Record<string, string>>;

/**
 * Lit la mémoire depuis les métadonnées d'un compte.
 *
 * ⚠️ TOUT CE QUI N'EST PAS RECONNU EST IGNORÉ, sans exception levée. Les
 * métadonnées sont modifiables par leur titulaire : une valeur inattendue ne
 * doit ni faire planter l'espace élève, ni faire réapparaître ou disparaître
 * une autre visite que la sienne.
 */
export function lireInvitationsProposees(metadonnees: unknown): InvitationsProposees {
  if (!metadonnees || typeof metadonnees !== "object") return {};
  const brut = (metadonnees as Record<string, unknown>)[CLE_METADONNEES_INVITATIONS];
  if (!brut || typeof brut !== "object" || Array.isArray(brut)) return {};
  const resultat: Record<string, string> = {};
  for (const [id, date] of Object.entries(brut as Record<string, unknown>)) {
    if (IDS_CONNUS.has(id) && typeof date === "string") resultat[id] = date;
  }
  return resultat;
}

export function invitationProposeeAuCompte(invitations: InvitationsProposees, id: string): boolean {
  return Object.prototype.hasOwnProperty.call(invitations, id);
}

/**
 * La mémoire après avoir proposé `ids`. La première date est conservée :
 * reproposer ne la réécrit pas. Les ids inconnus du catalogue sont refusés.
 */
export function avecInvitationsProposees(
  invitations: InvitationsProposees,
  ids: readonly string[],
  maintenant: Date,
): InvitationsProposees {
  const suivant: Record<string, string> = { ...invitations };
  for (const id of ids) {
    if (IDS_CONNUS.has(id) && !invitationProposeeAuCompte(suivant, id)) {
      suivant[id] = maintenant.toISOString();
    }
  }
  return suivant;
}

/**
 * ════════════════════════════════════════════════════════════════════════════
 * LA REPRISE DE L'ANCIENNE MÉMOIRE DE L'APPAREIL, UNE SEULE FOIS
 * ════════════════════════════════════════════════════════════════════════════
 * Sans elle, chaque élève reverrait au déploiement toutes les invitations
 * qu'il avait déjà écartées. Les clés `guide-invitation-<espace>` (proposée)
 * et `guide-espace-<espace>` (visite faite depuis l'invitation) de CET
 * appareil sont donc attribuées au premier compte qui s'y connecte.
 *
 * ⚠️ UNE SEULE FOIS PAR APPAREIL. Une fois la reprise écrite au compte (ou
 * s'il n'y avait rien à reprendre), `guide-invitations-reprises` est posée et
 * les clés d'invitation sont retirées. Sans ce verrou, `guide-espace-<espace>`
 * — que la fin d'une visite écrit toujours (`marquerEspaceVu`, comportement
 * inchangé) — serait reprise par CHAQUE compte qui se connecte ensuite sur
 * l'appareil : le second élève hériterait des visites du premier.
 *
 * ⚠️ RIEN N'EST POSÉ SI L'ÉCRITURE AU COMPTE ÉCHOUE : la reprise se refera à
 * la prochaine ouverture.
 *
 * Limite assumée : si deux élèves partageaient déjà un appareil avant le
 * déploiement, celui qui se connecte le premier reprend les choix de
 * l'appareil.
 */
export const CLE_REPRISE_FAITE = "guide-invitations-reprises";

export function idsAReprendre(stockage: Pick<Storage, "getItem"> | null | undefined): string[] {
  if (!stockage) return [];
  try {
    if (stockage.getItem(CLE_REPRISE_FAITE) === "1") return [];
  } catch {
    // Stockage refusé : rien à reprendre, ce qui est bénin.
    return [];
  }
  const ids: string[] = [];
  for (const espace of ESPACES_GUIDES) {
    let espaceFait = false;
    try {
      espaceFait = stockage.getItem(cleEspace(espace.id)) === "1";
    } catch {
      // Lecture refusée : cet espace n'est pas repris.
    }
    if (invitationDejaProposee(stockage, espace.id) || espaceFait) ids.push(espace.id);
  }
  return ids;
}

/** Pose le verrou de reprise et retire les clés d'invitation de l'appareil. Ne lève jamais. */
export function marquerRepriseFaite(stockage: Pick<Storage, "setItem" | "removeItem"> | null | undefined): void {
  if (!stockage) return;
  try {
    stockage.setItem(CLE_REPRISE_FAITE, "1");
  } catch {
    // Stockage refusé : la reprise se refera, sans conséquence.
    return;
  }
  for (const espace of ESPACES_GUIDES) {
    try {
      stockage.removeItem(cleInvitation(espace.id));
    } catch {
      // Une clé restante est sans effet : le verrou empêche toute nouvelle reprise.
    }
  }
}
