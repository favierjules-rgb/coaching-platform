/**
 * Harnais — lot R3 : rendu de la section « Records de force » et de son
 * intégration dans les profils.
 *
 * Rendu serveur React (`react-dom/server`) des composants de présentation,
 * alimentés par les vrais modules R1/R3 (`vueRecordsEleve`, `totauxSbd`) :
 * aucune base, aucun navigateur, aucune donnée d'élève réelle. Les contrôles
 * d'intégration lisent la source des trois écrans touchés.
 *
 * Lancement : npx tsx scripts/tests/force-profil-render.mts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToString } from "react-dom/server";

import { RecordsForceVue } from "../../components/force/RecordsForceVue";
import { TableauSbd } from "../../components/force/TableauSbd";
import type { EntreeRecord } from "../../lib/force/records";
import { lireDesignations, totauxSbd, type ExerciceSbd } from "../../lib/force/sbd";
import { vueRecordsEleve } from "../../lib/force/vue-records";
import type { ExerciceForce } from "../../lib/supabase/records-force";

let réussis = 0;
let échecs = 0;
function test(nom: string, fn: () => void) {
  try {
    fn();
    réussis += 1;
    console.log(`ok - ${nom}`);
  } catch (erreur) {
    échecs += 1;
    console.log(`not ok - ${nom}`);
    console.log(erreur);
  }
}

const lire = (chemin: string) => readFileSync(new URL(`../../${chemin}`, import.meta.url), "utf8");

const EXERCICES: ExerciceForce[] = [
  { id: "ex-squat", nom: "Squat (POWER)", mouvementSbd: "squat", global: true, actif: true },
  { id: "ex-bench", nom: "Bench force athlétique", mouvementSbd: "bench", global: true, actif: true },
  { id: "ex-dead", nom: "Deadlift", mouvementSbd: "deadlift", global: true, actif: true },
  { id: "ex-front", nom: "Front squat", mouvementSbd: null, global: true, actif: true },
  { id: "ex-curl", nom: "Curl haltères", mouvementSbd: null, global: true, actif: true },
];

let n = 0;
function rec(p: Partial<EntreeRecord> & Pick<EntreeRecord, "exerciseLibraryId" | "type" | "chargeKg">): EntreeRecord {
  n += 1;
  return {
    id: `r${String(n).padStart(3, "0")}`,
    unite: "totale",
    statut: "reel",
    source: "coach",
    realiseLe: "2026-10-01",
    creeLe: `2026-10-01T10:00:${String(n % 60).padStart(2, "0")}Z`,
    remplaceId: null,
    annule: false,
    ...p,
  };
}

const coachSquat = rec({ exerciseLibraryId: "ex-squat", type: "1rm", chargeKg: 180, source: "coach", realiseLe: "2026-09-01" });
const correction = rec({ exerciseLibraryId: "ex-squat", type: "1rm", chargeKg: 182.5, source: "eleve", remplaceId: coachSquat.id, realiseLe: "2026-09-01" });
const erronee = rec({ exerciseLibraryId: "ex-squat", type: "1rm", chargeKg: 195, source: "coach", realiseLe: "2026-11-01" });
const annulation = rec({ exerciseLibraryId: "ex-squat", type: "1rm", chargeKg: 195, source: "eleve", remplaceId: erronee.id, annule: true, realiseLe: "2026-11-01" });
const ENTREES: EntreeRecord[] = [
  coachSquat,
  correction,
  erronee,
  annulation,
  rec({ exerciseLibraryId: "ex-bench", type: "1rm", chargeKg: 125, statut: "estime", source: "eleve" }),
  rec({ exerciseLibraryId: "ex-dead", type: "5rm", chargeKg: 180 }),
  rec({ exerciseLibraryId: "ex-curl", type: "5rm", chargeKg: 24.25, unite: "par-haltere" }),
  rec({ exerciseLibraryId: "ex-front", type: "1rm", chargeKg: 150 }),
];

function rendre(
  entrees: readonly EntreeRecord[],
  source: "eleve" | "coach",
  exercices: readonly ExerciceSbd[] = EXERCICES,
  peutEcrire = true,
  archives: ReadonlySet<string> = new Set(),
): string {
  const designations = lireDesignations(exercices);
  assert.ok(designations.ok);
  const noms = new Map(EXERCICES.map((e) => [e.id, e.nom] as const));
  // `renderToString` sépare les nœuds texte adjacents par `<!-- -->` : on
  // les retire pour comparer le texte tel qu'il s'affiche.
  return renderToString(
    createElement(RecordsForceVue, {
      vue: vueRecordsEleve(entrees, noms, archives),
      totaux: totauxSbd(entrees, designations.designations),
      designations,
      exercices: EXERCICES,
      source,
      peutEcrire,
      nombreIllisibles: 0,
      ecritureEnCours: false,
      onEnregistrer: async () => ({ ok: true }) as const,
      onAnnuler: async () => ({ ok: true }) as const,
    }),
  ).replaceAll("<!-- -->", "");
}

/** Le HTML d'une section de catégorie (entre son ouverture et la suivante). */
function section(html: string, categorie: string): string {
  const debut = html.indexOf(`data-categorie="${categorie}"`);
  assert.ok(debut >= 0, `section ${categorie} absente`);
  const suite = html.indexOf("data-categorie=", debut + 20);
  return html.slice(debut, suite === -1 ? undefined : suite);
}

const HTML = rendre(ENTREES, "eleve");

/* ─── Les trois catégories ─── */

test("1. Trois catégories affichées : 1RM réels, 1RM estimés, 5RM", () => {
  for (const [categorie, titre] of [["unRmReels", "1RM réels"], ["unRmEstimes", "1RM estimés"], ["cinqRm", "5RM"]]) {
    assert.ok(section(HTML, categorie).includes(titre), titre);
  }
});

test("2. Réel et estimé visuellement distincts : badge « Réel » chez les réels, « Estimé » chez les estimés, jamais l'inverse", () => {
  const reels = section(HTML, "unRmReels");
  const estimes = section(HTML, "unRmEstimes");
  assert.ok(reels.includes('data-statut="reel"'));
  assert.ok(estimes.includes('data-statut="estime"'));
  const lignesReels = reels.split("data-ligne-record=").slice(1).map((l) => l.split("data-historique")[0]);
  for (const ligne of lignesReels) assert.ok(!ligne.includes('data-statut="estime"'), "aucun badge estimé sur une ligne réelle");
});

test("3. Nom de l'exercice, charge et unité, date : affichés tels que saisis", () => {
  const reels = section(HTML, "unRmReels");
  assert.ok(reels.includes("Squat (POWER)"));
  assert.ok(reels.includes("182,5 kg"), "la correction fait foi");
  assert.ok(reels.includes("01/09/2026"));
});

test("4. Unités : « 24,25 kg / haltère », jamais doublé (ni 48,5 kg)", () => {
  const cinq = section(HTML, "cinqRm");
  assert.ok(cinq.includes("24,25 kg / haltère"));
  assert.ok(!HTML.includes("48,5"));
});

test("5. 5RM : estimation Epley affichée comme un calcul, pas rangée parmi les 1RM estimés saisis", () => {
  const cinq = section(HTML, "cinqRm");
  assert.ok(cinq.includes('data-epley="oui"'));
  assert.ok(cinq.includes("210 kg"), "180 × 7/6 = 210");
  assert.ok(!section(HTML, "unRmEstimes").includes("Deadlift"));
});

/* ─── Historique, corrections, annulations ─── */

test("6. Historique : les quatre entrées du squat, avec saisie du coach, correction et annulation", () => {
  const reels = section(HTML, "unRmReels");
  const squat = reels.slice(reels.indexOf("Squat (POWER)"));
  assert.ok(squat.includes('data-historique="4"'));
  assert.ok(squat.includes('data-entree-historique="Correction"'));
  assert.ok(squat.includes('data-entree-historique="Annulation"'));
  assert.ok(squat.includes("saisi par le coach"), "l'auteur d'origine reste lisible");
  assert.ok(squat.includes("line-through"), "l'entrée annulée est barrée, pas effacée");
});

test("7. Élève : « Corriger » et « Annuler » proposés sur un record saisi par le COACH", () => {
  const html = rendre([rec({ exerciseLibraryId: "ex-squat", type: "1rm", chargeKg: 170, source: "coach" })], "eleve");
  const ligne = section(html, "unRmReels");
  assert.ok(ligne.includes("saisi par le coach"));
  assert.ok(ligne.includes(">Corriger<") && ligne.includes(">Annuler<"));
});

test("8. Saisie : bouton « Ajouter un record » présent côté élève comme côté coach", () => {
  assert.ok(HTML.includes('data-action="ajouter-record"'));
  assert.ok(rendre(ENTREES, "coach").includes('data-action="ajouter-record"'));
  assert.ok(rendre(ENTREES, "coach").includes('data-records-force="coach"'));
});

/* ─── Total SBD ─── */

test("9. Total réel incomplet (bench seulement estimé, deadlift en 5RM) : « Total incomplet », somme partielle nommée", () => {
  const reel = HTML.slice(HTML.indexOf('data-total-sbd="reel"'), HTML.indexOf('data-total-sbd="estime"'));
  assert.ok(reel.includes('data-total-complet="non"'));
  assert.ok(reel.includes("Total incomplet"));
  assert.ok(reel.includes("somme partielle : 182,5 kg"));
  assert.ok(reel.includes('data-manquant="record-manquant"'));
});

test("10. Total réel complet : la somme seule, sans mention « incomplet »", () => {
  const html = rendre(
    [
      rec({ exerciseLibraryId: "ex-squat", type: "1rm", chargeKg: 180 }),
      rec({ exerciseLibraryId: "ex-bench", type: "1rm", chargeKg: 120 }),
      rec({ exerciseLibraryId: "ex-dead", type: "1rm", chargeKg: 220 }),
    ],
    "coach",
  );
  const reel = html.slice(html.indexOf('data-total-sbd="reel"'), html.indexOf('data-total-sbd="estime"'));
  assert.ok(reel.includes('data-total-complet="oui"'));
  assert.ok(reel.includes("520 kg"));
  assert.ok(!reel.includes("Total incomplet"));
});

test("11. Total estimé (choix A) : Epley depuis le 5RM seulement ; ni le 1RM réel ni le 1RM saisi « estimé » n'y entrent", () => {
  const estime = HTML.slice(HTML.indexOf('data-total-sbd="estime"'), HTML.indexOf("data-categorie="));
  assert.ok(estime.includes("Epley depuis le 5RM"), "deadlift : Epley depuis 180");
  assert.ok(!estime.includes("125 kg"), "le bench saisi « estimé » (125 kg) n'apparaît pas dans le total");
  assert.ok(!estime.includes("1RM estimé saisi"));
  const squat = estime.slice(estime.indexOf('data-composante="squat"'), estime.indexOf('data-composante="bench"'));
  const bench = estime.slice(estime.indexOf('data-composante="bench"'), estime.indexOf('data-composante="deadlift"'));
  assert.ok(squat.includes("Manquant"), "le 1RM réel du squat n'entre pas dans le total estimé");
  assert.ok(bench.includes("Manquant"), "le 1RM saisi « estimé » du bench n'entre pas dans le total estimé");
});

test("12. Variante non désignée : le Front squat (150 kg) n'apparaît dans aucune composante SBD", () => {
  const totaux = HTML.slice(HTML.indexOf('data-sbd="totaux"'), HTML.indexOf("data-categorie="));
  assert.ok(!totaux.includes("Front squat"));
  assert.ok(!totaux.includes("150 kg"));
});

test("13. Record par haltère désigné : composante manquante avec le motif « par haltère, non intégré »", () => {
  const exercices: ExerciceSbd[] = EXERCICES.map((e) => (e.id === "ex-curl" ? { ...e, mouvementSbd: "bench" } : e.id === "ex-bench" ? { ...e, mouvementSbd: null } : e));
  const html = rendre([rec({ exerciseLibraryId: "ex-curl", type: "1rm", chargeKg: 40, unite: "par-haltere" })], "coach", exercices);
  assert.ok(html.includes('data-manquant="unite-par-haltere"'));
  assert.ok(html.includes("record par haltère, non intégré au total"));
});

test("14. Désignation indisponible (R3 non appliqué) ou incohérente : message explicite, aucun total affiché", () => {
  const indispo = renderToString(createElement(TableauSbd, { totaux: null, designations: null }));
  assert.ok(indispo.includes('data-sbd="indisponible"'));
  const ambigu = renderToString(createElement(TableauSbd, { totaux: null, designations: { ok: false, motif: "designation-ambigue", mouvement: "squat" } }));
  assert.ok(ambigu.includes('data-sbd="ambigu"') && ambigu.includes("Squat"));
});

test("15. Aucun record : chaque catégorie l'écrit, aucune valeur inventée", () => {
  const html = rendre([], "eleve");
  assert.equal(html.split("Aucun record.").length - 1, 3);
});

/* ─── Intégration dans les écrans ─── */

const FICHE = lire("app/admin/eleves/[studentId]/page.tsx");
const PROFIL = lire("components/student/ProfilPageContent.tsx");
const BIBLIOTHEQUE = lire("app/admin/exercices/page.tsx");
const PANNEAU = lire("components/admin/force/MouvementsSbdPanel.tsx");

test("16. Fiche coach : section montée dans l'onglet entraînement (variante coach), fiche Supabase seulement", () => {
  const onglet = FICHE.slice(FICHE.indexOf('categorie="entrainement"'), FICHE.indexOf('categorie="nutrition"'));
  assert.ok(onglet.includes("<RecordsForceSectionCoach studentId={student.id} />"));
  assert.ok(/\{isSupabaseStudent && \(\s*<div className="mb-6">\s*<RecordsForceSectionCoach/.test(onglet));
});

test("17. Fiche coach : la section « Performances » existante est intacte et n'est pas dupliquée", () => {
  assert.equal(FICHE.split("<StudentPerformanceSection").length - 1, 1);
  assert.equal(FICHE.split("<RecordsForceSectionCoach").length - 1, 1);
  assert.equal(FICHE.split("<RecordsForceSection ").length - 1, 0);
  assert.ok(FICHE.includes(">Performances</h2>"));
});

test("18. Profil élève : section sous Supabase seulement, identifiant résolu depuis le compte (studentId={null}), source « eleve », écriture permise", () => {
  assert.ok(/\{useSupabase && \(\s*<div className="mb-6">\s*<RecordsForceSection studentId=\{null\} source="eleve" peutEcrire \/>/.test(PROFIL));
  assert.equal(PROFIL.split("<RecordsForceSection").length - 1, 1);
  const programmeSeul = PROFIL.slice(PROFIL.indexOf("if (isProgramOnly) {"), PROFIL.indexOf("if (isProgramOnly) {") + 3000);
  assert.ok(!programmeSeul.slice(0, programmeSeul.indexOf("\n  }\n")).includes("RecordsForceSection"), "absente du profil réduit « achat unique »");
});

test("19. Bibliothèque : panneau de désignation SBD monté sous Supabase seulement", () => {
  assert.ok(BIBLIOTHEQUE.includes("{isLibrarySupabaseActive && <MouvementsSbdPanel />}"));
});

test("20. Panneau SBD : aucune présélection ni suggestion par le nom de l'exercice", () => {
  const code = PANNEAU.split("\n").filter((l) => !/^\s*(\*|\/\/|\/\*)/.test(l)).join("\n");
  assert.ok(code.includes("const eligibles = (exercices ?? []).filter((e) => e.global && e.actif);"), "seuls global et actif filtrent la liste");
  assert.ok(!/\.nom\b[^;\n]*\.(match|includes|search|test|startsWith|endsWith|toLowerCase|normalize)\(/.test(code), "le nom n'est jamais analysé");
  assert.ok(!/new RegExp|\/[^/\n]*(squat|bench|deadlift)[^/\n]*\/[gimsuy]*\.test/i.test(code), "aucune expression régulière sur un mouvement");
  // L'état initial du choix vient des désignations lues en base, jamais d'un nom.
  assert.ok(code.includes('squat: designations.designations.squat?.id ?? ""'));
});

/* ─── Lecture seule ─── */

test("21. Lecture seule : Ajouter, Corriger et Annuler MASQUÉS, avec une mention explicite", () => {
  const html = rendre(ENTREES, "coach", EXERCICES, false);
  assert.ok(!html.includes('data-action="ajouter-record"'), "Ajouter masqué");
  assert.ok(!html.includes(">Corriger<"), "Corriger masqué");
  assert.ok(!html.includes(">Annuler<"), "Annuler masqué");
  assert.ok(html.includes('data-lecture-seule="oui"'));
  assert.ok(html.includes('data-historique="4"'), "l'historique reste consultable en lecture seule");
  assert.ok(html.includes('data-total-sbd="reel"'), "le total SBD reste affiché");
});

test("22. Écriture permise : les trois actions présentes, aucune mention de lecture seule", () => {
  assert.ok(HTML.includes('data-action="ajouter-record"') && HTML.includes(">Corriger<") && HTML.includes(">Annuler<"));
  assert.ok(!HTML.includes('data-lecture-seule="oui"'));
});

test("23. Variante coach : droit d'écriture = droitEcritureProgrammes(staff) === « autorisee » (règle « entraînement en écriture » existante)", () => {
  const section = lire("components/force/RecordsForceSection.tsx");
  assert.ok(section.includes("const staff = useStaffContext();"));
  assert.ok(section.includes('peutEcrire={droitEcritureProgrammes(staff) === "autorisee"}'));
});

/* ─── Exercices archivés et note sur les estimés ─── */

test("24. Exercice archivé : ses records restent affichés, marqués « Archivé », historique compris", () => {
  const html = rendre(ENTREES, "coach", EXERCICES, true, new Set(["ex-squat"]));
  const reels = section(html, "unRmReels");
  assert.ok(reels.includes('data-archive="oui"'));
  assert.ok(reels.includes("182,5 kg") && reels.includes('data-historique="4"'));
});

test("25. Exercice de référence archivé : le total SBD le dit (« mouvement indisponible »)", () => {
  const exercices: ExerciceSbd[] = EXERCICES.map((e) => (e.id === "ex-squat" ? { ...e, actif: false } : e));
  const html = rendre(ENTREES, "coach", exercices);
  const totaux = html.slice(html.indexOf('data-sbd="totaux"'), html.indexOf("data-categorie="));
  assert.ok(totaux.includes('data-manquant="exercice-archive"'));
  assert.ok(totaux.includes("exercice de référence archivé : mouvement indisponible"));
});

test("26. Catégorie « 1RM estimés » : note explicite, ces saisies ne servent ni aux prescriptions ni au total", () => {
  const estimes = section(HTML, "unRmEstimes");
  assert.ok(estimes.includes('data-note-estimes="oui"'));
  assert.ok(estimes.includes("125 kg"), "le 1RM saisi « estimé » reste visible");
});

test("27. Panneau SBD : un exercice désigné puis archivé est signalé, sans retrait ni remplacement automatique", () => {
  const code = PANNEAU.split("\n").filter((l) => !/^\s*(\*|\/\/|\/\*)/.test(l)).join("\n");
  assert.ok(code.includes("data-designation-archivee={mouvement}"));
  assert.ok(!/useEffect\([\s\S]{0,400}definirMouvementSbd\(/.test(code.slice(0, code.indexOf("const enregistrer"))), "aucun appel de désignation dans l'effet de lecture");
  assert.equal(code.split("definirMouvementSbd(").length - 1, 1, "un seul appel, déclenché par l'utilisateur (enregistrer)");
});

console.log(`\n${réussis} réussis, ${échecs} échecs`);
process.exit(échecs === 0 ? 0 : 1);
