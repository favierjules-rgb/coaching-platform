/**
 * Harnais — PERF LOT 1 : MUTUALISATION DES LECTURES ÉLÈVE, SANS FUITE ENTRE COMPTES.
 *
 * Ce que ce fichier prouve, sur le code réel (`lib/supabase/current-student.ts`,
 * `lib/supabase/students.ts`, `lib/supabase/partage-lectures.ts`) et un faux
 * client Supabase qui compte ses requêtes :
 *
 *   A. Identité mémorisée (M1) : jamais l'identifiant d'un compte pour un
 *      autre ; un jeton renouvelé, une déconnexion ou 30 s écoulées font
 *      relire ; `absent` et `indisponible` ne sont jamais réutilisés ; rien
 *      n'est mémorisé côté serveur ; hors ligne, la classification est
 *      celle d'avant.
 *   B. Fiche complète partagée (M2) : seulement pendant la lecture, par
 *      client, en copie ; `frais` ne rejoint jamais une lecture antérieure ;
 *      rien côté serveur.
 *   C. Type d'accès (M4) : les appels simultanés partagent une lecture.
 *   D. Câblage : relectures `frais` après écriture et Realtime (M2), un hook
 *      par espace dans le lanceur de visite (M3), `jspdf` chargé à l'export (M5).
 *
 * ⚠️ AUCUN DÉLAI ARBITRAIRE. Les lectures « en cours » sont des promesses que
 * le test libère lui-même ; l'écoulement des 30 s est simulé en remplaçant
 * `Date.now`, jamais en attendant.
 *
 * ⚠️ LE NAVIGATEUR EST SIMULÉ PAR `globalThis.window`. Le code ne regarde que
 * `typeof window` : chaque test pose ou retire ce global explicitement.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import {
  getCurrentStudentAccessType,
  getCurrentStudentId,
  getCurrentStudentProfile,
  lireIdentifiantEleveCourant,
  lireProfilEleveCourant,
} from "../../lib/supabase/current-student";
import { getFullAdminStudent } from "../../lib/supabase/students";

let passed = 0;
let failed = 0;
async function test(nom: string, fn: () => void | Promise<void>): Promise<void> {
  try {
    await fn();
    passed += 1;
    console.log(`ok - ${nom}`);
  } catch (error) {
    failed += 1;
    console.error(`ÉCHEC - ${nom}`);
    console.error(error);
  }
}

const lire = (chemin: string) => readFileSync(new URL(chemin, import.meta.url), "utf8");
const sansCommentaires = (source: string) => source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

/* ═══════════════════════════ FAUX CLIENT SUPABASE ═══════════════════════════ */

interface Porte {
  readonly promesse: Promise<void>;
  ouvrir(): void;
}
function porte(): Porte {
  let ouvrir!: () => void;
  const promesse = new Promise<void>((resolve) => {
    ouvrir = resolve;
  });
  return { promesse, ouvrir };
}

interface Requete {
  readonly table: string;
  readonly colonnes: string;
  readonly filtres: Readonly<Record<string, unknown>>;
}

interface EtatFaux {
  /** La session LOCALE (`getSession`), sans réseau. */
  session: { user: { id: string }; access_token: string } | null;
  /** Ce que le serveur d'auth valide (`getUser`). `undefined` = suit la session. */
  utilisateurServeur?: string | null;
  erreurGetUser: unknown;
  /** Fiche `students` par utilisateur. */
  eleveParUtilisateur: Record<string, string>;
  erreurStudents: unknown;
  typeAcces: Record<string, "coaching" | "programme_seul">;
  /** Si posée, `getUser` attend son ouverture. */
  porteGetUser: Porte | null;
  /** Si posée, la lecture `students` par `id` (fiche complète) attend son ouverture. */
  porteFiche: Porte | null;
  /** Prénom servi pour la fiche : permet de dater une lecture (avant / après écriture). */
  prenom: string;
  /** La ligne `students` par `id` n'existe pas. */
  ficheAbsente: boolean;
}

function fauxClient(initial: Partial<EtatFaux> = {}) {
  const etat: EtatFaux = {
    session: null,
    erreurGetUser: null,
    eleveParUtilisateur: {},
    erreurStudents: null,
    typeAcces: {},
    porteGetUser: null,
    porteFiche: null,
    prenom: "Avant",
    ficheAbsente: false,
    ...initial,
  };
  const journal = { getSession: 0, getUser: 0, requetes: [] as Requete[], rpc: [] as string[] };

  function constructeur(table: string) {
    let colonnes = "";
    const filtres: Record<string, unknown> = {};
    const resultat = async (unique: boolean) => {
      journal.requetes.push({ table, colonnes, filtres: { ...filtres } });
      if (table === "students") {
        if (etat.erreurStudents) return { data: null, error: etat.erreurStudents };
        if ("user_id" in filtres) {
          const id = etat.eleveParUtilisateur[String(filtres.user_id)];
          return { data: id ? { id } : null, error: null };
        }
        if (colonnes === "access_type") {
          return { data: { access_type: etat.typeAcces[String(filtres.id)] ?? "coaching" }, error: null };
        }
        if (colonnes === "*") {
          // Le prénom est lu AU LANCEMENT de la requête : il date la lecture.
          const prenom = etat.prenom;
          if (etat.porteFiche) await etat.porteFiche.promesse;
          if (etat.ficheAbsente) return { data: null, error: null };
          return {
            data: {
              id: String(filtres.id),
              user_id: "u",
              coach_id: null,
              first_name: prenom,
              last_name: "Élève",
              email: "eleve@example.test",
              phone: "",
              status: "active",
              start_date: "2026-01-01",
              last_login_at: null,
              created_at: "2026-01-01T00:00:00Z",
              updated_at: "2026-01-01T00:00:00Z",
              access_type: "coaching",
            },
            error: null,
          };
        }
      }
      return { data: unique ? null : [], error: null };
    };
    const b = {
      select(c = "*") {
        colonnes = c;
        return b;
      },
      eq(colonne: string, valeur: unknown) {
        filtres[colonne] = valeur;
        return b;
      },
      in(colonne: string, valeurs: unknown) {
        filtres[colonne] = valeurs;
        return b;
      },
      order() {
        return b;
      },
      range() {
        return b;
      },
      // Filtres sans effet sur ce que le faux rend : la fiche complète en
      // emploie (relevé dans lib/supabase/students.ts et ses dépendances).
      neq() {
        return b;
      },
      is() {
        return b;
      },
      or() {
        return b;
      },
      not() {
        return b;
      },
      gte() {
        return b;
      },
      lte() {
        return b;
      },
      limit() {
        return b;
      },
      maybeSingle() {
        return resultat(true);
      },
      single() {
        return resultat(true);
      },
      then<R1, R2>(ok?: (v: unknown) => R1, ko?: (e: unknown) => R2) {
        return resultat(false).then(ok, ko);
      },
    };
    return b;
  }

  const client = {
    auth: {
      async getSession() {
        journal.getSession += 1;
        return { data: { session: etat.session }, error: null };
      },
      async getUser() {
        journal.getUser += 1;
        if (etat.porteGetUser) await etat.porteGetUser.promesse;
        if (etat.erreurGetUser) return { data: { user: null }, error: etat.erreurGetUser };
        const id = etat.utilisateurServeur === undefined ? (etat.session?.user.id ?? null) : etat.utilisateurServeur;
        return { data: { user: id ? { id } : null }, error: null };
      },
    },
    from(table: string) {
      return constructeur(table);
    },
    async rpc(nom: string) {
      journal.rpc.push(nom);
      return { data: [], error: null };
    },
    storage: {
      from() {
        return { createSignedUrl: async () => ({ data: null, error: null }) };
      },
    },
  };
  // Le code attend un `SupabaseClient<Database>` : le faux n'en implémente que
  // la surface réellement appelée, mesurée ci-dessus.
  return { client: client as never, etat, journal };
}

const session = (utilisateur: string, jeton: string) => ({ user: { id: utilisateur }, access_token: jeton });
const lecturesFiche = (requetes: readonly Requete[], eleve: string) =>
  requetes.filter((r) => r.table === "students" && r.colonnes === "*" && r.filtres.id === eleve).length;

function enNavigateur() {
  (globalThis as { window?: unknown }).window = {};
}
function enServeur() {
  delete (globalThis as { window?: unknown }).window;
}

/* ═══════════════════════ A. IDENTITÉ MÉMORISÉE (M1) ═══════════════════════ */

await test("A1. deux comptes successifs dans le même onglet : jamais l'identifiant du premier", async () => {
  enNavigateur();
  const { client, etat, journal } = fauxClient({
    session: session("user-A", "jeton-A"),
    eleveParUtilisateur: { "user-A": "eleve-A", "user-B": "eleve-B" },
  });
  assert.equal(await getCurrentStudentId(client), "eleve-A");
  // Déconnexion de A, connexion de B, sans recharger : même client singleton.
  etat.session = session("user-B", "jeton-B");
  assert.equal(await getCurrentStudentId(client), "eleve-B");
  assert.equal(journal.getUser, 2, "le compte B a été relu, pas servi depuis la mémoire de A");
});

await test("A2. deux clients ne partagent rien, même pour le même utilisateur", async () => {
  enNavigateur();
  const un = fauxClient({ session: session("user-A", "j"), eleveParUtilisateur: { "user-A": "eleve-A" } });
  const deux = fauxClient({ session: session("user-A", "j"), eleveParUtilisateur: { "user-A": "eleve-A" } });
  await getCurrentStudentId(un.client);
  await getCurrentStudentId(deux.client);
  assert.equal(un.journal.getUser, 1);
  assert.equal(deux.journal.getUser, 1, "le second client a fait sa propre lecture");
});

await test("A3. dans la fenêtre, la même session est servie sans réseau", async () => {
  enNavigateur();
  const { client, journal } = fauxClient({ session: session("user-A", "j"), eleveParUtilisateur: { "user-A": "eleve-A" } });
  assert.equal(await getCurrentStudentId(client), "eleve-A");
  assert.equal(await getCurrentStudentId(client), "eleve-A");
  assert.deepEqual(await lireIdentifiantEleveCourant(client), { etat: "trouve", valeur: "eleve-A" });
  assert.equal(journal.getUser, 1);
  assert.equal(journal.requetes.filter((r) => "user_id" in r.filtres).length, 1);
});

await test("A4. un jeton renouvelé fait relire", async () => {
  enNavigateur();
  const { client, etat, journal } = fauxClient({
    session: session("user-A", "jeton-1"),
    eleveParUtilisateur: { "user-A": "eleve-A" },
  });
  await getCurrentStudentId(client);
  etat.session = session("user-A", "jeton-2"); // TOKEN_REFRESHED
  await getCurrentStudentId(client);
  assert.equal(journal.getUser, 2);
});

await test("A5. une déconnexion efface la mémoire, même si l'ancien jeton revient", async () => {
  enNavigateur();
  const { client, etat, journal } = fauxClient({
    session: session("user-A", "jeton-1"),
    eleveParUtilisateur: { "user-A": "eleve-A" },
  });
  await getCurrentStudentId(client);
  etat.session = null; // SIGNED_OUT
  assert.equal(await getCurrentStudentId(client), null, "plus de session : plus d'élève");
  assert.equal(journal.getUser, 2, "sans session, la lecture complète est refaite");
  etat.session = session("user-A", "jeton-1");
  await getCurrentStudentId(client);
  assert.equal(journal.getUser, 3, "la mémoire d'avant la déconnexion n'a pas survécu");
});

await test("A6. au-delà de 30 s, l'identité est relue ; en deçà, non", async () => {
  enNavigateur();
  const vraiNow = Date.now;
  let t = 1_000_000;
  Date.now = () => t;
  try {
    const { client, journal } = fauxClient({ session: session("user-A", "j"), eleveParUtilisateur: { "user-A": "eleve-A" } });
    await getCurrentStudentId(client);
    t += 29_999;
    await getCurrentStudentId(client);
    assert.equal(journal.getUser, 1, "à 29,999 s : mémoire");
    t += 2;
    await getCurrentStudentId(client);
    assert.equal(journal.getUser, 2, "à 30,001 s : relecture");
  } finally {
    Date.now = vraiNow;
  }
});

await test("A7. `absent` n'est jamais réutilisé", async () => {
  enNavigateur();
  const { client, etat, journal } = fauxClient({ session: session("user-A", "j"), eleveParUtilisateur: {} });
  assert.deepEqual(await lireIdentifiantEleveCourant(client), { etat: "absent" });
  etat.eleveParUtilisateur["user-A"] = "eleve-A"; // le coach crée la fiche
  assert.deepEqual(await lireIdentifiantEleveCourant(client), { etat: "trouve", valeur: "eleve-A" });
  assert.equal(journal.getUser, 2);
});

await test("A8. `indisponible` n'est jamais réutilisé (auth en panne, puis base en panne)", async () => {
  enNavigateur();
  const { client, etat, journal } = fauxClient({
    session: session("user-A", "j"),
    eleveParUtilisateur: { "user-A": "eleve-A" },
    erreurGetUser: { name: "AuthRetryableFetchError", status: 0, message: "Failed to fetch" },
  });
  assert.equal((await lireIdentifiantEleveCourant(client)).etat, "indisponible");
  etat.erreurGetUser = null;
  etat.erreurStudents = { code: "PGRST000", message: "panne" };
  assert.equal((await lireIdentifiantEleveCourant(client)).etat, "indisponible");
  etat.erreurStudents = null;
  assert.deepEqual(await lireIdentifiantEleveCourant(client), { etat: "trouve", valeur: "eleve-A" });
  assert.equal(journal.getUser, 3, "chaque échec a été relu");
});

await test("A9. un utilisateur validé différent de la session n'est pas mémorisé", async () => {
  enNavigateur();
  const { client, journal } = fauxClient({
    session: session("user-A", "j"),
    utilisateurServeur: "user-B",
    eleveParUtilisateur: { "user-A": "eleve-A", "user-B": "eleve-B" },
  });
  // Comportement d'avant conservé : on rend ce que le serveur a validé…
  assert.equal(await getCurrentStudentId(client), "eleve-B");
  // …mais on ne le réutilise pas sous la clé de la session A.
  await getCurrentStudentId(client);
  assert.equal(journal.getUser, 2);
});

await test("A10. les appels simultanés partagent une seule lecture", async () => {
  enNavigateur();
  const p = porte();
  const { client, journal } = fauxClient({
    session: session("user-A", "j"),
    eleveParUtilisateur: { "user-A": "eleve-A" },
    porteGetUser: p,
  });
  const lectures = [getCurrentStudentId(client), getCurrentStudentId(client), lireIdentifiantEleveCourant(client)];
  p.ouvrir();
  const [a, b, c] = await Promise.all(lectures);
  assert.equal(a, "eleve-A");
  assert.equal(b, "eleve-A");
  assert.deepEqual(c, { etat: "trouve", valeur: "eleve-A" });
  assert.equal(journal.getUser, 1);
});

await test("A11. côté serveur, rien n'est mémorisé ni partagé", async () => {
  enServeur();
  const { client, journal } = fauxClient({ session: session("user-A", "j"), eleveParUtilisateur: { "user-A": "eleve-A" } });
  await getCurrentStudentId(client);
  await getCurrentStudentId(client);
  await Promise.all([getCurrentStudentId(client), getCurrentStudentId(client)]);
  assert.equal(journal.getUser, 4, "chaque appel serveur fait son getUser");
  assert.equal(journal.getSession, 0, "et le chemin serveur ne consulte même pas la session locale");
});

await test("A12. hors ligne : même classement qu'avant, sans mémoire comme avec", async () => {
  const panne = { name: "AuthRetryableFetchError", status: 0, message: "Failed to fetch" };
  enServeur(); // chemin d'origine, sans mémoire : la référence
  const reference = fauxClient({ session: session("user-A", "j"), erreurGetUser: panne });
  const attendu = await lireIdentifiantEleveCourant(reference.client);
  enNavigateur();
  const navigateur = fauxClient({ session: session("user-A", "j"), erreurGetUser: panne });
  assert.deepEqual(await lireIdentifiantEleveCourant(navigateur.client), attendu);
  // Type d'accès hors ligne : `coaching`, comme avant (identité illisible).
  assert.equal(await getCurrentStudentAccessType(navigateur.client), "coaching");
  // Identité déjà mémorisée puis réseau coupé : la lecture de données échoue
  // et le type d'accès retombe sur `coaching`, comme avant.
  const memo = fauxClient({ session: session("user-A", "j"), eleveParUtilisateur: { "user-A": "eleve-A" } });
  await getCurrentStudentId(memo.client);
  memo.etat.erreurStudents = { name: "TypeError", message: "fetch failed" };
  memo.etat.erreurGetUser = panne;
  assert.equal(await getCurrentStudentAccessType(memo.client), "coaching");
  const profil = await lireProfilEleveCourant(memo.client);
  assert.notEqual(profil.etat, "absent", "une panne réseau n'est jamais présentée comme « pas de fiche »");
  assert.deepEqual(profil, attendu, "et elle est classée comme avant la mémoire");
});

await test("A13. `navigator.onLine === false` : la mémoire n'est pas servie", async () => {
  enNavigateur();
  const { client, journal } = fauxClient({ session: session("user-A", "j"), eleveParUtilisateur: { "user-A": "eleve-A" } });
  await getCurrentStudentId(client);
  const descripteur = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  Object.defineProperty(globalThis, "navigator", { value: { onLine: false }, configurable: true, writable: true });
  try {
    await getCurrentStudentId(client);
    assert.equal(journal.getUser, 2, "hors ligne déclaré : la lecture d'origine est refaite");
  } finally {
    if (descripteur) Object.defineProperty(globalThis, "navigator", descripteur);
    else delete (globalThis as { navigator?: unknown }).navigator;
  }
});

await test("A14. fiche nulle avec réseau : la conclusion d'origine (`absent`) tient", async () => {
  enNavigateur();
  const { client, etat, journal } = fauxClient({
    session: session("user-A", "j"),
    eleveParUtilisateur: { "user-A": "eleve-A" },
  });
  await getCurrentStudentId(client);
  etat.ficheAbsente = true; // la ligne `students` a disparu, le réseau va bien
  assert.deepEqual(await lireProfilEleveCourant(client), { etat: "absent" });
  assert.equal(journal.getUser, 2, "l'identité a été revérifiée avant de conclure");
});

await test("B1. trois lectures simultanées de la même fiche : une seule série de requêtes, trois copies", async () => {
  enNavigateur();
  const p = porte();
  const { client, journal } = fauxClient({ porteFiche: p });
  const lectures = [
    getFullAdminStudent(client, "eleve-A"),
    getFullAdminStudent(client, "eleve-A"),
    getFullAdminStudent(client, "eleve-A"),
  ];
  p.ouvrir();
  const [a, b, c] = await Promise.all(lectures);
  assert.equal(lecturesFiche(journal.requetes, "eleve-A"), 1);
  assert.ok(a && b && c);
  assert.deepEqual(b, a);
  assert.notEqual(b, a, "une copie, jamais l'instance d'un autre appelant");
  assert.notEqual(c, a);
  assert.notEqual(b.weightHistory, a.weightHistory, "copie profonde");
});

await test("B2. rien n'est gardé après la réponse", async () => {
  enNavigateur();
  const { client, journal } = fauxClient();
  await getFullAdminStudent(client, "eleve-A");
  await getFullAdminStudent(client, "eleve-A");
  assert.equal(lecturesFiche(journal.requetes, "eleve-A"), 2);
});

await test("B3. `frais` (après écriture ou Realtime) ne rejoint pas une lecture lancée avant", async () => {
  enNavigateur();
  const p = porte();
  const { client, etat, journal } = fauxClient({ porteFiche: p, prenom: "Avant" });
  const ancienne = getFullAdminStudent(client, "eleve-A"); // lancée avant l'écriture
  etat.prenom = "Après"; // l'écriture a lieu ; la lecture ci-dessus a déjà vu « Avant »
  etat.porteFiche = null;
  const relecture = getFullAdminStudent(client, "eleve-A", { frais: true });
  // On libère l'ancienne AVANT d'attendre : si la relecture l'avait rejointe,
  // elle rendrait « Avant » au lieu de rester bloquée.
  p.ouvrir();
  const [fraiche, vieille] = await Promise.all([relecture, ancienne]);
  assert.equal(fraiche?.firstName, "Après", "la relecture voit l'écriture");
  assert.equal(vieille?.firstName, "Avant", "l'ancienne lecture, elle, date d'avant");
  assert.equal(lecturesFiche(journal.requetes, "eleve-A"), 2);
});

await test("B4. après une lecture `frais`, les appels suivants rejoignent la fraîche, pas l'ancienne", async () => {
  enNavigateur();
  const ancienneP = porte();
  const { client, etat, journal } = fauxClient({ porteFiche: ancienneP, prenom: "Avant" });
  const ancienne = getFullAdminStudent(client, "eleve-A");
  const fraicheP = porte();
  etat.porteFiche = fraicheP;
  etat.prenom = "Après";
  const fraiche = getFullAdminStudent(client, "eleve-A", { frais: true });
  const suivante = getFullAdminStudent(client, "eleve-A");
  fraicheP.ouvrir();
  ancienneP.ouvrir();
  const [a, f, s] = await Promise.all([ancienne, fraiche, suivante]);
  assert.equal(a?.firstName, "Avant");
  assert.equal(f?.firstName, "Après");
  assert.equal(s?.firstName, "Après", "la suivante a rejoint la lecture fraîche, pas l'ancienne");
  assert.equal(lecturesFiche(journal.requetes, "eleve-A"), 2, "et ne l'a pas dupliquée");
});

await test("B5. deux clients ne partagent jamais une fiche", async () => {
  enNavigateur();
  const p = porte();
  const un = fauxClient({ porteFiche: p });
  const deux = fauxClient({ porteFiche: p });
  const lectures = [getFullAdminStudent(un.client, "eleve-A"), getFullAdminStudent(deux.client, "eleve-A")];
  p.ouvrir();
  await Promise.all(lectures);
  assert.equal(lecturesFiche(un.journal.requetes, "eleve-A"), 1);
  assert.equal(lecturesFiche(deux.journal.requetes, "eleve-A"), 1);
});

await test("B6. deux élèves ne partagent jamais une fiche", async () => {
  enNavigateur();
  const p = porte();
  const { client, journal } = fauxClient({ porteFiche: p });
  const lectures = [getFullAdminStudent(client, "eleve-A"), getFullAdminStudent(client, "eleve-B")];
  p.ouvrir();
  const [a, b] = await Promise.all(lectures);
  assert.equal(a?.id, "eleve-A");
  assert.equal(b?.id, "eleve-B");
  assert.equal(lecturesFiche(journal.requetes, "eleve-A"), 1);
  assert.equal(lecturesFiche(journal.requetes, "eleve-B"), 1);
});

await test("B7. côté serveur, aucune fiche n'est partagée", async () => {
  enServeur();
  const p = porte();
  const { client, journal } = fauxClient({ porteFiche: p });
  const lectures = [getFullAdminStudent(client, "eleve-A"), getFullAdminStudent(client, "eleve-A")];
  p.ouvrir();
  await Promise.all(lectures);
  assert.equal(lecturesFiche(journal.requetes, "eleve-A"), 2);
});

await test("B8. `getCurrentStudentProfile` transmet `frais`", async () => {
  enNavigateur();
  const p = porte();
  const { client, etat, journal } = fauxClient({
    session: session("user-A", "j"),
    eleveParUtilisateur: { "user-A": "eleve-A" },
    porteFiche: p,
  });
  await getCurrentStudentId(client); // identité déjà mémorisée
  const ancienne = getCurrentStudentProfile(client);
  // L'ancienne lecture doit avoir LANCÉ sa fiche avant l'écriture. On rend la
  // main à la boucle d'événements jusqu'à l'observer — borné, jamais minuté.
  for (let tour = 0; tour < 20 && lecturesFiche(journal.requetes, "eleve-A") === 0; tour += 1) {
    await new Promise<void>((r) => setImmediate(r));
  }
  assert.equal(lecturesFiche(journal.requetes, "eleve-A"), 1, "l'ancienne lecture est en cours");
  etat.porteFiche = null;
  etat.prenom = "Après";
  const relecture = getCurrentStudentProfile(client, { frais: true });
  p.ouvrir(); // libérée avant d'attendre : voir B3
  const [fraiche, vieille] = await Promise.all([relecture, ancienne]);
  assert.equal(fraiche?.firstName, "Après");
  assert.equal(vieille?.firstName, "Avant");
  assert.equal(lecturesFiche(journal.requetes, "eleve-A"), 2);
});

/* ═══════════════════════ C. TYPE D'ACCÈS (M4) ═══════════════════════ */

await test("C1. trois lecteurs simultanés : une identité, une lecture de `access_type`", async () => {
  enNavigateur();
  const p = porte();
  const { client, journal } = fauxClient({
    session: session("user-A", "j"),
    eleveParUtilisateur: { "user-A": "eleve-A" },
    typeAcces: { "eleve-A": "programme_seul" },
    porteGetUser: p,
  });
  const lectures = [
    getCurrentStudentAccessType(client),
    getCurrentStudentAccessType(client),
    getCurrentStudentAccessType(client),
  ];
  p.ouvrir();
  assert.deepEqual(await Promise.all(lectures), ["programme_seul", "programme_seul", "programme_seul"]);
  assert.equal(journal.getUser, 1);
  assert.equal(journal.requetes.filter((r) => r.colonnes === "access_type").length, 1);
});

await test("C2. type d'accès : deux comptes successifs ne se confondent pas", async () => {
  enNavigateur();
  const { client, etat } = fauxClient({
    session: session("user-A", "jA"),
    eleveParUtilisateur: { "user-A": "eleve-A", "user-B": "eleve-B" },
    typeAcces: { "eleve-A": "programme_seul", "eleve-B": "coaching" },
  });
  assert.equal(await getCurrentStudentAccessType(client), "programme_seul");
  etat.session = session("user-B", "jB");
  assert.equal(await getCurrentStudentAccessType(client), "coaching");
});

/* ═══════════════════════ D. CÂBLAGE ═══════════════════════ */

await test("D1. profil élève : les écritures relisent en `frais`, le montage peut partager", () => {
  const code = sansCommentaires(lire("../../hooks/useSupabaseStudentProfile.ts"));
  assert.match(code, /const refetch = useCallback\(\(\) => charger\(true\), \[charger\]\);/);
  assert.match(code, /const lectureDeMontage = useCallback\(\(\) => charger\(false\), \[charger\]\);/);
  assert.match(code, /useRetourAuPremierPlan\(lectureDeMontage\)/);
  assert.match(code, /lireProfilEleveCourant\(supabase, \{ frais: true \}\)/);
  // Toutes les écritures passent par `refetch`, donc par `frais`.
  assert.equal((code.match(/await refetch\(\);/g) ?? []).length, 6);
  assert.match(code, /rafraichir: refetch/);
});

await test("D2. programme d'entraînement : la relecture Realtime est `frais`", () => {
  const code = sansCommentaires(lire("../../hooks/useSupabaseTrainingProgram.ts"));
  const corpsLoad = code.slice(code.indexOf("const load = useCallback"), code.indexOf("useEffect("));
  assert.match(corpsLoad, /getCurrentStudentProfile\(supabase, \{ frais: true \}\)/);
  assert.match(code, /void load\(\);/, "Realtime rejoue bien `load`");
  assert.match(code, /refetch: load,/);
});

await test("D3. fiche coach : `refetch` (après écriture) est `frais`", () => {
  const code = sansCommentaires(lire("../../hooks/useSupabaseStudentDetail.ts"));
  const corps = code.slice(code.indexOf("const refetch = useCallback"), code.indexOf("useEffect("));
  assert.match(corps, /getFullAdminStudent\(supabase, studentId, \{ frais: true \}\)/);
});

await test("D4. lanceur de visite : chaque espace ne monte que son hook", () => {
  const code = sansCommentaires(lire("../../components/guide/LanceurGuide.tsx"));
  const corps = (nom: string) => {
    const debut = code.indexOf(`function ${nom}(`);
    assert.ok(debut >= 0, `${nom} existe`);
    const suite = code.indexOf("\nfunction ", debut + 1);
    return code.slice(debut, suite === -1 ? undefined : suite);
  };
  const eleve = corps("LanceurGuideEleve");
  const staff = corps("LanceurGuideStaff");
  const commun = corps("LanceurGuideCommun");
  assert.match(eleve, /useSupabaseAccessType\(\)/);
  assert.doesNotMatch(eleve, /useStaffContext/);
  assert.match(staff, /useStaffContext\(\)/);
  assert.doesNotMatch(staff, /useSupabaseAccessType/);
  assert.doesNotMatch(commun, /useStaffContext|useSupabaseAccessType/);
  assert.equal((code.match(/useStaffContext\(\)/g) ?? []).length, 1);
  assert.equal((code.match(/useSupabaseAccessType\(\)/g) ?? []).length, 1);
  assert.match(code, /const jamais: never = espace;/, "l'exhaustivité des espaces est confiée au compilateur");
});

await test("D5. `jspdf` n'est chargé qu'à l'export", () => {
  const code = sansCommentaires(lire("../../lib/pdf/transformation-recap.ts"));
  assert.doesNotMatch(code, /^import \{[^}]*\bjsPDF\b[^}]*\} from "jspdf";/m, "plus d'import de valeur");
  assert.match(code, /^import type \{ jsPDF \} from "jspdf";/m);
  const corps = code.slice(code.indexOf("export async function generateTransformationRecapPdf"));
  assert.match(corps, /const \{ jsPDF \} = await import\("jspdf"\);/);
  // Et le bouton garde son chemin d'erreur : un échec de chargement y aboutit.
  const bouton = sansCommentaires(lire("../../components/shared/GenerateTransformationPdfButton.tsx"));
  assert.match(bouton, /try \{\s*const blob = await generateTransformationRecapPdf\(input\);[\s\S]*?\} catch \{/);
});

await test("D6. la mémoire d'identité ne passe par aucun nouvel écouteur d'authentification", () => {
  const code = sansCommentaires(lire("../../lib/supabase/current-student.ts"));
  assert.doesNotMatch(code, /onAuthStateChange/);
  assert.match(code, /const DUREE_IDENTITE_MEMORISEE_MS = 30_000;/);
  assert.match(
    code,
    /if \(!partageActif\(\) \|\| horsLigneDeclare\(\)\) \{\s*return \(await lireIdentifiantSansMemoire\(supabase\)\)\.lecture;/,
  );
});

enServeur();
console.log(`\n${passed} réussi(s), ${failed} échec(s)`);
if (failed > 0) process.exit(1);
