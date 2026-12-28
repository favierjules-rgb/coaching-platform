/**
 * LA MÉMOIRE DES INVITATIONS PAR COMPTE — RÈGLES PURES (`lib/guide-invitations.ts`).
 *
 *   npm run test:guide-invitations
 *
 * Le comportement de bout en bout (affichage, « Plus tard », actualisation,
 * second compte, chargement, hors ligne) est prouvé dans un vrai navigateur
 * par `guide-espace-render.mts`. Ici, uniquement les fonctions.
 */
import assert from "node:assert/strict";
import test from "node:test";

import { ESPACES_GUIDES, cleEspace, cleInvitation } from "../../lib/guide-categories";
import {
  CLE_METADONNEES_INVITATIONS,
  CLE_REPRISE_FAITE,
  avecInvitationsProposees,
  idsAReprendre,
  invitationProposeeAuCompte,
  lireInvitationsProposees,
  marquerRepriseFaite,
} from "../../lib/guide-invitations";

function stockageMemoire(initial: Record<string, string> = {}) {
  const valeurs = new Map(Object.entries(initial));
  return {
    getItem: (cle: string) => valeurs.get(cle) ?? null,
    setItem: (cle: string, valeur: string) => void valeurs.set(cle, valeur),
    removeItem: (cle: string) => void valeurs.delete(cle),
    valeurs,
  };
}

const DATE = new Date("2026-12-28T10:00:00.000Z");

test("I1. une seule clé de métadonnées, propre à cette fonction", () => {
  assert.equal(CLE_METADONNEES_INVITATIONS, "guide_invitations");
});

test("I2. lecture : tout ce qui n'est pas reconnu est ignoré, sans exception", () => {
  for (const brut of [null, undefined, 42, "x", [], {}, { guide_invitations: null }, { guide_invitations: [] },
    { guide_invitations: "dashboard" }]) {
    assert.deepEqual(lireInvitationsProposees(brut), {}, JSON.stringify(brut));
  }
  const lu = lireInvitationsProposees({
    autre: "conservée ailleurs",
    guide_invitations: { dashboard: "2026-12-01T00:00:00.000Z", inconnu: "2026-12-01", progression: 7 },
  });
  assert.deepEqual(lu, { dashboard: "2026-12-01T00:00:00.000Z" },
    "espace inconnu du catalogue et date non textuelle écartés");
});

test("I3. proposer : ajoute l'espace, garde la première date, refuse l'inconnu", () => {
  const un = avecInvitationsProposees({}, ["dashboard"], DATE);
  assert.deepEqual(un, { dashboard: DATE.toISOString() });
  const deux = avecInvitationsProposees(un, ["dashboard", "documents", "pas-un-espace"], new Date("2027-01-01"));
  assert.equal(deux.dashboard, DATE.toISOString(), "reproposer ne réécrit pas la date");
  assert.ok(invitationProposeeAuCompte(deux, "documents"));
  assert.equal(invitationProposeeAuCompte(deux, "pas-un-espace"), false);
  assert.deepEqual(un, { dashboard: DATE.toISOString() }, "l'objet d'entrée n'est pas modifié");
});

test("I4. une invitation reportée ne reporte qu'elle-même", () => {
  const memoire = avecInvitationsProposees({}, ["nutrition-plan"], DATE);
  for (const espace of ESPACES_GUIDES) {
    assert.equal(invitationProposeeAuCompte(memoire, espace.id), espace.id === "nutrition-plan", espace.id);
  }
});

test("I5. reprise : invitations proposées ET visites faites de l'appareil", () => {
  const stockage = stockageMemoire({
    [cleInvitation("dashboard")]: "1",
    [cleEspace("progression")]: "1",
    [cleInvitation("documents")]: "0",
  });
  assert.deepEqual(idsAReprendre(stockage).sort(), ["dashboard", "progression"]);
  assert.deepEqual(idsAReprendre(null), []);
});

test("I6. reprise : une seule fois par appareil, puis plus rien n'est hérité", () => {
  const stockage = stockageMemoire({ [cleInvitation("dashboard")]: "1", [cleEspace("progression")]: "1" });
  marquerRepriseFaite(stockage);
  assert.equal(stockage.valeurs.get(CLE_REPRISE_FAITE), "1");
  assert.equal(stockage.valeurs.has(cleInvitation("dashboard")), false, "clé d'invitation retirée");
  assert.equal(stockage.valeurs.get(cleEspace("progression")), "1", "« visite faite » conservée");
  assert.deepEqual(idsAReprendre(stockage), [], "le compte suivant n'hérite de rien");
});

test("I7. stockage refusé : jamais d'exception", () => {
  const refus = {
    getItem: () => {
      throw new Error("SecurityError");
    },
    setItem: () => {
      throw new Error("QuotaExceededError");
    },
    removeItem: () => {
      throw new Error("SecurityError");
    },
  };
  assert.doesNotThrow(() => idsAReprendre(refus));
  assert.deepEqual(idsAReprendre(refus), []);
  assert.doesNotThrow(() => marquerRepriseFaite(refus));
  assert.doesNotThrow(() => marquerRepriseFaite(null));
});
