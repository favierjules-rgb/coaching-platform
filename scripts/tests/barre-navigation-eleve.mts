import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

import {
  ENTREES_BARRE,
  ENTREES_PLUS,
  HREFS_PROGRAMME_SEUL_BARRE,
  SOUS_ROUTES_STATIQUES_NUTRITION,
  barreNavigationAffichee,
  isStudentRouteActive,
  navigationVisible,
  plusActif,
  raisonMasquageBarre,
  rubriquesPayantesVerrouillees,
} from "../../lib/student-shell-nav";

/**
 * BARRE DE NAVIGATION INFÉRIEURE DE L'ÉLÈVE — LOGIQUE PURE.
 *
 * Ce qui est prouvé ici, sans navigateur : les entrées et leur ordre, le
 * filtrage « programme_seul », le cadenas, les pages où la barre disparaît,
 * l'état actif, et le fait que la barre n'existe que dans la coquille élève.
 * Le rendu réel (positions, safe areas, défilement) est dans
 * `barre-navigation-eleve-render.mts`.
 */

const RACINE = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const lire = (chemin: string) => readFileSync(join(RACINE, chemin), "utf8");

let réussis = 0;
let échecs = 0;
function test(nom: string, fn: () => void) {
  try {
    fn();
    réussis += 1;
    console.log(`ok - ${nom}`);
  } catch (erreur) {
    échecs += 1;
    console.error(`ÉCHEC - ${nom}`);
    console.error(erreur);
  }
}

const SIDEBAR = lire("components/student/StudentSidebar.tsx");
const BARRE = lire("components/student/BarreNavigationEleve.tsx");
const COQUILLE = lire("components/student/StudentShell.tsx");

/* ═══ Entrées ═══ */

test("L1. compte standard : cinq icônes dans l'ordre, puis Plus → Rendez-vous, Profil", () => {
  const { barre, plus } = navigationVisible("coaching");
  assert.deepEqual(
    barre.map((e) => e.href),
    ["/dashboard", "/entrainement", "/nutrition", "/progression", "/documents"],
  );
  assert.deepEqual(
    plus.map((e) => e.href),
    ["/rendez-vous", "/profil"],
  );
});

test("L2. compte « programme seul » : Entraînement, puis Plus → Profil, rien d'autre", () => {
  const { barre, plus } = navigationVisible("programme_seul");
  assert.deepEqual(
    barre.map((e) => e.href),
    ["/entrainement"],
  );
  assert.deepEqual(
    plus.map((e) => e.href),
    ["/profil"],
  );
});

/** Les liens du menu burger, relus dans sa source (référence inchangée). */
const LIENS_SIDEBAR = [...SIDEBAR.matchAll(/\{ href: "([^"]+)", label: "([^"]+)", icon: (\w+), requiresAccess: (true|false) \}/g)].map(
  ([, href, libelle, icone, payante]) => ({ href, libelle, icone, payante: payante === "true" }),
);

test("L3. mêmes routes, libellés, icônes et rubriques payantes que le menu burger", () => {
  assert.equal(LIENS_SIDEBAR.length, 7, "le menu burger compte 7 liens");
  const toutes = { ...ENTREES_BARRE, ...ENTREES_PLUS };
  assert.deepEqual(
    Object.values(toutes)
      .map((e) => e.href)
      .sort(),
    LIENS_SIDEBAR.map((l) => l.href).sort(),
    "chaque route du burger est dans la barre ou dans Plus, et aucune autre",
  );
  for (const lien of LIENS_SIDEBAR) {
    const entree = Object.values(toutes).find((e) => e.href === lien.href)!;
    assert.equal(entree.libelle, lien.libelle, lien.href);
    assert.equal(entree.payante, lien.payante, `${lien.href} : payante`);
    assert.ok(new RegExp(`\\b${lien.icone}\\b`).test(BARRE), `${lien.href} : icône ${lien.icone} reprise`);
  }
});

test("L4. « programme seul » : mêmes routes que le menu burger et que la visite guidée", () => {
  const sidebar = SIDEBAR.match(/programOnlyHrefs = new Set\(\[([^\]]+)\]\)/)![1];
  const guide = lire("lib/guide-decouverte.ts").match(/HREFS_PROGRAMME_SEUL[^=]*= new Set\(\[([^\]]+)\]\)/)![1];
  const enListe = (texte: string) => [...texte.matchAll(/"([^"]+)"/g)].map((m) => m[1]).sort();
  assert.deepEqual([...HREFS_PROGRAMME_SEUL_BARRE].sort(), enListe(sidebar));
  assert.deepEqual([...HREFS_PROGRAMME_SEUL_BARRE].sort(), enListe(guide));
});

/* ═══ Cadenas ═══ */

test("L5. cadenas : même règle que le menu burger", () => {
  const refuse = { ready: true, status: { allowed: false } };
  assert.equal(rubriquesPayantesVerrouillees("coaching", refuse), true);
  assert.equal(rubriquesPayantesVerrouillees("coaching", { ready: true, status: { allowed: true } }), false);
  assert.equal(rubriquesPayantesVerrouillees("coaching", { ready: false, status: { allowed: false } }), false, "pas avant la réponse");
  assert.equal(rubriquesPayantesVerrouillees("coaching", { ready: true, status: null }), false, "pas sans statut");
  assert.equal(rubriquesPayantesVerrouillees("programme_seul", refuse), false, "jamais pour programme_seul");
  // La règle recopiée est bien celle du burger, mot pour mot.
  assert.match(
    SIDEBAR,
    /accessType !== "programme_seul" && access\.ready && access\.status !== null && !access\.status\.allowed/,
  );
});

/* ═══ Masquage ═══ */

test("L6. séance ouverte : masquée ; programme, liste et historique : affichée", () => {
  assert.equal(raisonMasquageBarre("/entrainement/seance/9f1c"), "seance-ouverte");
  assert.equal(raisonMasquageBarre("/entrainement/seance/9f1c/"), "seance-ouverte");
  assert.equal(barreNavigationAffichee("/entrainement/seance/9f1c"), false);
  assert.equal(barreNavigationAffichee("/nutrition/plan-7/recettes"), false);
  for (const page of ["/entrainement", "/entrainement/prog-42", "/entrainement/historique", "/entrainement/seance"]) {
    assert.equal(raisonMasquageBarre(page), null, page);
  }
});

test("L7. plan alimentaire ouvert ET ses sous-pages : masquée ; liste et courses : affichée", () => {
  assert.equal(raisonMasquageBarre("/nutrition/plan-7"), "plan-alimentaire-ouvert");
  assert.equal(raisonMasquageBarre("/nutrition/plan-7/recettes"), "plan-alimentaire-ouvert");
  for (const page of ["/nutrition", "/nutrition/", "/nutrition/courses", "/nutritionnisme"]) {
    assert.equal(raisonMasquageBarre(page), null, page);
  }
});

test("L8. toutes les autres pages élève : affichée", () => {
  for (const page of ["/dashboard", "/progression", "/documents", "/documents/doc-3", "/rendez-vous", "/profil"]) {
    assert.equal(barreNavigationAffichee(page), true, page);
  }
});

/** Les dossiers de routes sous un dossier de l'espace élève. */
const sousDossiers = (chemin: string) =>
  readdirSync(join(RACINE, chemin)).filter((n) => statSync(join(RACINE, chemin, n)).isDirectory()).sort();

test("L9. l'arborescence réelle n'a pas bougé : aucune page ne perd ou ne garde la barre en silence", () => {
  // Nutrition : tout dossier autre que [planId] doit être déclaré statique.
  const nutrition = sousDossiers("app/(student)/nutrition").filter((n) => n !== "[planId]");
  assert.deepEqual(nutrition, [...SOUS_ROUTES_STATIQUES_NUTRITION].sort());
  assert.deepEqual(sousDossiers("app/(student)/nutrition/[planId]"), ["recettes"]);
  // Entraînement : la séance est la seule vue masquée.
  assert.deepEqual(sousDossiers("app/(student)/entrainement"), ["[programId]", "historique", "seance"]);
  assert.deepEqual(sousDossiers("app/(student)/entrainement/seance"), ["[sessionId]"]);
  // Rubriques de premier niveau de l'espace élève : exactement les sept du menu.
  assert.deepEqual(
    sousDossiers("app/(student)"),
    LIENS_SIDEBAR.map((l) => l.href.slice(1)).sort(),
  );
});

/* ═══ État actif ═══ */

test("L10. état actif selon la route, et Plus actif sur Rendez-vous et Profil", () => {
  assert.equal(isStudentRouteActive("/nutrition/courses", "/nutrition"), true);
  assert.equal(isStudentRouteActive("/entrainement/historique", "/entrainement"), true);
  assert.equal(isStudentRouteActive("/documents/doc-3", "/documents"), true);
  assert.equal(isStudentRouteActive("/dashboard", "/documents"), false);
  const { plus } = navigationVisible("coaching");
  assert.equal(plusActif("/rendez-vous", plus), true);
  assert.equal(plusActif("/profil", plus), true);
  assert.equal(plusActif("/dashboard", plus), false);
  assert.equal(plusActif("/rendez-vous", navigationVisible("programme_seul").plus), false, "Rendez-vous n'est pas dans son menu");
});

/* ═══ Périmètre ═══ */

/** Tous les fichiers .ts/.tsx de l'application, hors tests et dépendances. */
function fichiersApplication(dossier = RACINE): string[] {
  return readdirSync(dossier).flatMap((nom) => {
    if (["node_modules", ".next", ".git", "scripts", ".agents"].includes(nom)) return [];
    const chemin = join(dossier, nom);
    if (statSync(chemin).isDirectory()) return fichiersApplication(chemin);
    return /\.tsx?$/.test(nom) ? [relative(RACINE, chemin)] : [];
  });
}

test("L11. espace élève uniquement : seule la coquille élève monte la barre", () => {
  const porteurs = fichiersApplication().filter(
    (f) => /import \{[^}]*\bBarreNavigationEleve\b[^}]*\} from/.test(lire(f)),
  );
  assert.deepEqual(porteurs, ["components/student/StudentShell.tsx"]);
  assert.equal(COQUILLE.match(/<BarreNavigationEleve \/>/g)?.length, 1, "montée une seule fois");
  assert.ok(!/BarreNavigationEleve|student-shell-nav/.test(lire("components/admin/AdminShell.tsx")), "jamais dans l'admin/coach");
  assert.match(lire("app/(student)/layout.tsx"), /<StudentShell>/);
});

test("L12. la coquille réserve l'espace EXACTEMENT là où la barre s'affiche (même fonction)", () => {
  assert.match(COQUILLE, /const avecBarre = barreNavigationAffichee\(usePathname\(\)\);/);
  assert.match(BARRE, /const affichee = barreNavigationAffichee\(pathname\);/);
  assert.match(BARRE, /if \(!affichee\) return null;/);
  // Le `main` garde ses marges d'origine, caractère pour caractère ; l'espace
  // réservé n'existe que si la barre s'affiche.
  assert.match(
    COQUILLE,
    /<main className="surface-principale-eleve flex-1 overflow-y-auto px-4 py-6 pb-\[max\(1\.5rem,env\(safe-area-inset-bottom\)\)\] sm:px-6 sm:py-8 lg:px-10 lg:py-10">/,
  );
  assert.match(COQUILLE, /\{avecBarre && <div aria-hidden="true" data-espace-barre-navigation="" className=\{ESPACE_BARRE\} \/>\}/);
});

test("L13. ni ancre de visite guidée, ni libellé visible dans la barre, et < 1024 px seulement", () => {
  assert.ok(!/data-guide=/.test(BARRE), "aucune ancre data-guide (la visite compte les occurrences)");
  // Les libellés n'existent qu'en aria-label dans la barre ; seul le menu Plus les écrit.
  const barreSeule = BARRE.slice(BARRE.indexOf('<nav'), BARRE.indexOf("</nav>"));
  assert.ok(!/>\s*\{libelle\}/.test(barreSeule), "aucun libellé affiché sous les icônes (vérifié aussi au rendu)");
  assert.match(barreSeule, /lg:hidden/);
  assert.match(BARRE.slice(BARRE.indexOf('role="menu"') - 200, BARRE.indexOf("</nav>")), /lg:hidden/);
});

console.log(`\n${réussis} réussis, ${échecs} échecs`);
if (échecs > 0) process.exit(1);
