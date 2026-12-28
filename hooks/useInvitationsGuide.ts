"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import {
  CLE_METADONNEES_INVITATIONS,
  avecInvitationsProposees,
  idsAReprendre,
  invitationProposeeAuCompte,
  lireInvitationsProposees,
  marquerRepriseFaite,
  type InvitationsProposees,
} from "@/lib/guide-invitations";
import { createSupabaseBrowserClient } from "@/lib/supabase/browser";

/**
 * LA MÉMOIRE DES INVITATIONS DE VISITE, PAR COMPTE (voir `lib/guide-invitations.ts`).
 *
 * ⚠️ TROIS ÉTATS, ET UN SEUL AUTORISE L'AFFICHAGE. Tant que le compte n'est pas
 * connu (`chargement`) ou s'il ne peut pas l'être (`indisponible` : pas de
 * client Supabase, pas de session), aucune invitation n'est proposée. Ne rien
 * proposer dans le doute est le seul choix qui ne puisse pas montrer une
 * invitation déjà écartée.
 *
 * ⚠️ LECTURE FRAÎCHE D'ABORD, LOCALE ENSUITE. `getUser()` interroge le serveur
 * Auth : c'est ce qui rend visible un choix fait sur un autre appareil depuis
 * la dernière connexion. Hors ligne, il échoue ; `getSession()` lit alors le
 * compte tel qu'il a été enregistré sur cet appareil, métadonnées comprises.
 *
 * ⚠️ L'ÉCRITURE VÉRIFIE LE COMPTE. Juste avant d'écrire, la session courante
 * doit encore être celle du compte chargé. Sinon, rien n'est écrit — le choix
 * d'un élève ne peut pas atterrir sur le compte du suivant — et plus aucune
 * invitation n'est proposée jusqu'au prochain montage : la mémoire chargée
 * n'est plus celle de la personne connectée. Session absente ou expirée sans
 * renouvellement possible : rien n'est écrit non plus.
 *
 * ⚠️ ELLE RELIT AVANT D'ÉCRIRE. L'objet `guide_invitations` est réécrit en
 * entier ; partir de la copie chargée au montage effacerait ce qu'un autre
 * appareil a ajouté entre-temps. On relit donc le compte (`getUser()`), on
 * fusionne, puis on écrit. Sans réponse du serveur, on n'écrit pas.
 */

export type EtatInvitationsGuide =
  | { readonly statut: "chargement" }
  | { readonly statut: "indisponible" }
  | { readonly statut: "pret"; readonly invitations: InvitationsProposees };

type ClientSupabase = NonNullable<ReturnType<typeof createSupabaseBrowserClient>>;

function stockageLocal(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

/** Le compte courant, frais si le serveur répond, enregistré sinon. */
async function lireCompte(client: ClientSupabase): Promise<{ id: string; metadonnees: unknown } | null> {
  try {
    const { data, error } = await client.auth.getUser();
    if (!error && data.user) return { id: data.user.id, metadonnees: data.user.user_metadata };
  } catch {
    // Réseau absent : on retombe sur la session enregistrée.
  }
  try {
    const { data } = await client.auth.getSession();
    const utilisateur = data.session?.user;
    return utilisateur ? { id: utilisateur.id, metadonnees: utilisateur.user_metadata } : null;
  } catch {
    return null;
  }
}

/**
 * Issue d'une écriture.
 *   - `ecrit` : la mémoire du compte après écriture ;
 *   - `non-ecrit` : serveur muet, session expirée ou refus — on réessaiera ;
 *   - `autre-compte` : la session n'est plus celle du compte chargé. RIEN n'est
 *     écrit, et plus rien ne sera proposé jusqu'au prochain montage.
 */
type IssueEcriture =
  | { readonly issue: "ecrit"; readonly invitations: InvitationsProposees }
  | { readonly issue: "non-ecrit" }
  | { readonly issue: "autre-compte" };

/** Relit le compte, y ajoute `ids`, écrit — jamais sur un autre compte que `utilisateurId`. */
async function ecrire(
  client: ClientSupabase,
  utilisateurId: string,
  connues: InvitationsProposees,
  ids: readonly string[],
): Promise<IssueEcriture> {
  try {
    const { data: session } = await client.auth.getSession();
    const idSession = session.session?.user.id ?? null;
    if (idSession === null) return { issue: "non-ecrit" };
    if (idSession !== utilisateurId) return { issue: "autre-compte" };
    const { data, error } = await client.auth.getUser();
    if (error || !data.user) return { issue: "non-ecrit" };
    if (data.user.id !== utilisateurId) return { issue: "autre-compte" };
    const serveur = lireInvitationsProposees(data.user.user_metadata);
    const fusion = avecInvitationsProposees({ ...connues, ...serveur }, ids, new Date());
    const { error: erreurEcriture } = await client.auth.updateUser({
      data: { [CLE_METADONNEES_INVITATIONS]: fusion },
    });
    return erreurEcriture ? { issue: "non-ecrit" } : { issue: "ecrit", invitations: fusion };
  } catch {
    return { issue: "non-ecrit" };
  }
}

export function useInvitationsGuide(): {
  etat: EtatInvitationsGuide;
  marquerInvitationProposee: (id: string) => void;
} {
  const [etat, setEtat] = useState<EtatInvitationsGuide>({ statut: "chargement" });
  const client = useRef<ClientSupabase | null>(null);
  const compte = useRef<string | null>(null);
  const connues = useRef<InvitationsProposees>({});
  /** Ids confirmés par le serveur : une nouvelle demande pour eux n'écrit rien. */
  const confirmees = useRef<Set<string>>(new Set());
  /** Les écritures sont enchaînées : deux propositions rapprochées ne s'écrasent pas. */
  const file = useRef<Promise<void>>(Promise.resolve());

  useEffect(() => {
    let actif = true;
    void (async () => {
      const supabase = createSupabaseBrowserClient();
      if (!supabase) {
        if (actif) setEtat({ statut: "indisponible" });
        return;
      }
      const lu = await lireCompte(supabase);
      if (!actif) return;
      if (!lu) {
        setEtat({ statut: "indisponible" });
        return;
      }
      client.current = supabase;
      compte.current = lu.id;
      let invitations = lireInvitationsProposees(lu.metadonnees);
      for (const id of Object.keys(invitations)) confirmees.current.add(id);

      // Reprise de l'ancienne mémoire de l'appareil, une seule fois (voir la lib).
      const stockage = stockageLocal();
      const manquants = idsAReprendre(stockage).filter((id) => !invitationProposeeAuCompte(invitations, id));
      if (manquants.length === 0) {
        marquerRepriseFaite(stockage);
      } else {
        invitations = avecInvitationsProposees(invitations, manquants, new Date());
        const resultat = await ecrire(supabase, lu.id, invitations, manquants);
        if (!actif) return;
        if (resultat.issue === "autre-compte") {
          setEtat({ statut: "indisponible" });
          return;
        }
        if (resultat.issue === "ecrit") {
          invitations = resultat.invitations;
          for (const id of Object.keys(resultat.invitations)) confirmees.current.add(id);
          marquerRepriseFaite(stockage);
        }
      }
      connues.current = invitations;
      setEtat({ statut: "pret", invitations });
    })();
    return () => {
      actif = false;
    };
  }, []);

  const marquerInvitationProposee = useCallback((id: string) => {
    const supabase = client.current;
    const utilisateurId = compte.current;
    if (!supabase || !utilisateurId || confirmees.current.has(id)) return;
    // Optimiste : l'écran cesse de proposer tout de suite, réseau ou pas.
    connues.current = avecInvitationsProposees(connues.current, [id], new Date());
    const locales = connues.current;
    setEtat({ statut: "pret", invitations: locales });
    file.current = file.current.then(async () => {
      if (confirmees.current.has(id) || compte.current !== utilisateurId) return;
      const resultat = await ecrire(supabase, utilisateurId, connues.current, [id]);
      switch (resultat.issue) {
        case "ecrit":
          for (const cle of Object.keys(resultat.invitations)) confirmees.current.add(cle);
          connues.current = { ...connues.current, ...resultat.invitations };
          return;
        case "non-ecrit":
          // ⚠️ L'id reste proposé pour cette visite de l'application, mais pas au
          // compte : l'invitation pourra revenir à la prochaine ouverture.
          return;
        case "autre-compte":
          // La mémoire chargée n'est plus celle de la session : on cesse de proposer.
          compte.current = null;
          setEtat({ statut: "indisponible" });
          return;
        default: {
          const jamais: never = resultat;
          return jamais;
        }
      }
    });
  }, []);

  return { etat, marquerInvitationProposee };
}
