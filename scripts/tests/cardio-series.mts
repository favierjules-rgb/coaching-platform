/**
 * LOT R7 — CARDIO : RÉALISATION SEGMENT PAR SEGMENT.
 *
 *   npx tsx scripts/tests/cardio-series.mts
 *
 * Décisions du propriétaire (01/01/2027) couvertes ici :
 *   · cinq types fonctionnels (single, ramp_up, repeat_group, recovery,
 *     cooldown) ; ramp_down, warmup et work restent affichés et saisissables ;
 *   · par segment : durée, distance si prescrite ou déjà saisie, RPE facultatif ;
 *   · fractionné : une ligne par répétition (15 au plus) et par récupération ;
 *     au-delà de 15, ou bloc en plusieurs séries : saisie en totaux, message
 *     pour le fractionné trop long ;
 *   · prérempli ≠ réalisé : rien ne part avant « Bloc terminé » ou une correction ;
 *   · totaux réalisés CALCULÉS depuis les lignes, récupérations comprises ;
 *   · `series` optionnel dans l'enveloppe v2, anciens brouillons et anciens
 *     lecteurs intacts ; enveloppe ≤ 10 000 caractères (limite du schéma) ;
 *   · la prescription n'est jamais modifiée.
 *
 * Rendu serveur (`renderToString`) pour le formulaire ; les gestes réels et
 * le hors-ligne sont couverts par cardio-series-render.mts (Chromium).
 */
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToString } from "react-dom/server";

import { CardioBlockFeedbackForm } from "../../components/student/CardioBlockFeedbackForm";
import { workoutFeedbackPayloadSchema } from "../../lib/api/schemas/workout-feedback";
import {
  cardioBlockPrescribedSnapshot,
  describeCardioBlockResult,
  draftFromBlockResult,
  emptyCardioBlockDraft,
  isBlockResultEmpty,
  depassementEnveloppeCardio,
  COMMENTAIRE_BLOC_MAX,
  ENVELOPPE_CARDIO_MAX,
  parseCardioResults,
  realizedFromDraft,
  serializeCardioBlockResult,
  CARDIO_BLOCK_RESULT_VERSION,
  type CardioBlockDraft,
  type CardioBlockResult,
} from "../../lib/cardio-feedback";
import { appliquerModificationCardio } from "../../lib/cardio-preremplissage";
import {
  appliquerModificationBlocDetaille,
  appliquerModificationLigne,
  detailCardio,
  modeDetaille,
  seriesAffichees,
  REPETITIONS_DETAILLEES_MAX,
  type LigneCardioPrescrite,
} from "../../lib/cardio-series";
import { valeurPhysio } from "../../lib/physiologie";
import type { StudentCardioBlockView } from "../../lib/student-session-blocks";
import type { ReferencesAthlete } from "../../lib/zones-physiologiques";
import type { AdminCardioSegment } from "../../types";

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
    console.error(erreur);
  }
}

const propre = (html: string) => html.replaceAll("<!-- -->", "");
const echapper = (texte: string) => texte.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** La balise `<input>` d'un champ, trouvée par son nom accessible ("" si absente). */
const balise = (html: string, nom: string) => html.match(new RegExp(`<input[^>]*aria-label="${echapper(nom)}"[^>]*/>`))?.[0] ?? "";
const U = (n: number) => `5e9a0000-0000-4000-8000-${String(n).padStart(12, "0")}`;

function segment(n: number, extra: Partial<AdminCardioSegment> & Pick<AdminCardioSegment, "segmentType">): AdminCardioSegment {
  return { id: U(n), order: n, title: "", intensityTargetType: "free", ...extra };
}
function bloc(segments: AdminCardioSegment[], extra: Partial<StudentCardioBlockView> = {}): StudentCardioBlockView {
  return { kind: "cardio", id: "bloc-cardio", colorKey: "blue", title: "Fractionné court", cardioType: "vma_intervals", sport: "course", segments, ...extra };
}

/** Les cinq types fonctionnels : 10 min + 5 min + 15 × (400 m / récup. 1 min 30 s) + 2 min + 5 min. */
const SEGMENTS: AdminCardioSegment[] = [
  segment(1, { segmentType: "single", title: "Échauffement", durationSeconds: 600 }),
  segment(2, { segmentType: "ramp_up", intensityTargetType: "vma_percentage", targetVmaPercentage: 80, durationSeconds: 300 }),
  segment(3, { segmentType: "repeat_group", title: "400 m", repetitions: 15, distanceMeters: 400, recoveryDurationSeconds: 90, intensityTargetType: "vma_percentage", targetVmaPercentage: 105 }),
  segment(4, { segmentType: "recovery", durationSeconds: 120 }),
  segment(5, { segmentType: "cooldown", intensityTargetType: "rpe", intensityMin: 3, durationSeconds: 300 }),
];
const BLOC = bloc(SEGMENTS);
const PRESCRIT = cardioBlockPrescribedSnapshot(BLOC);
const DETAIL = detailCardio(BLOC);
if (DETAIL.mode !== "detaille") throw new Error("le bloc de référence doit être détaillable");
const LIGNES: readonly LigneCardioPrescrite[] = DETAIL.lignes;
const cle = (n: number, repetition?: number, phase?: "effort" | "recuperation") =>
  repetition === undefined ? U(n) : `${U(n)}#${repetition}#${phase}`;

/** Le formulaire, rendu comme dans le parcours. */
const formulaire = (draft: CardioBlockDraft, b: StudentCardioBlockView = BLOC) =>
  propre(renderToString(createElement(CardioBlockFeedbackForm, {
    blockId: b.id, blockLabel: "Bloc 1", prescribed: cardioBlockPrescribedSnapshot(b), draft, error: null,
    onChange: () => {}, dansParcours: true, detail: detailCardio(b),
  })));

/* ═══ I. Les lignes, dérivées de la prescription ═══ */

test("S1. cinq types fonctionnels : une ligne par segment simple, dans l'ordre de la prescription", () => {
  assert.deepEqual(DETAIL.groupes.map((g) => g.titre), ["Échauffement", "Progressif (montée)", "400 m", "Contre-effort", "Retour au calme"]);
  const simples = LIGNES.filter((l) => l.phase === null);
  assert.deepEqual(simples.map((l) => [l.segmentType, l.dureeSecondes, l.libelle]), [
    ["single", 600, "Réalisé"], ["ramp_up", 300, "Réalisé"], ["recovery", 120, "Réalisé"], ["cooldown", 300, "Réalisé"],
  ]);
  assert.deepEqual(LIGNES.map((l) => l.ordre), LIGNES.map((_, i) => i), "ordre continu");
  assert.deepEqual(DETAIL.groupes.map((g) => g.resume), ["10 min", "5 min", "15 × 400 m · récup. 1 min 30 s", "2 min", "5 min"]);
});

test("S2. types compatibles (ramp_down, warmup, work) : affichés, saisissables, libellés intacts", () => {
  const d = detailCardio(bloc([
    segment(1, { segmentType: "warmup", durationSeconds: 480 }),
    segment(2, { segmentType: "work", distanceMeters: 2000 }),
    segment(3, { segmentType: "ramp_down", durationSeconds: 240 }),
  ]));
  assert.equal(d.mode, "detaille");
  if (d.mode !== "detaille") return;
  assert.deepEqual(d.groupes.map((g) => g.titre), ["Échauffement", "Effort", "Progressif (descente)"]);
  assert.deepEqual(d.lignes.map((l) => [l.segmentType, l.dureeSecondes, l.distanceMetres]), [["warmup", 480, null], ["work", null, 2000], ["ramp_down", 240, null]]);
});

test("S3. fractionné de 15 : une ligne par répétition ET par récupération ; sans récupération prescrite, aucune ligne de récupération", () => {
  const fractionne = LIGNES.filter((l) => l.segmentId === U(3));
  assert.equal(fractionne.length, 30);
  assert.deepEqual(fractionne.slice(0, 4).map((l) => [l.libelle, l.dureeSecondes, l.distanceMetres]), [
    ["Rép. 1", null, 400], ["Récup. 1", 90, null], ["Rép. 2", null, 400], ["Récup. 2", 90, null],
  ]);
  assert.equal(fractionne.at(-1)?.libelleComplet, "400 m — récupération 15");
  const sansRecup = detailCardio(bloc([segment(1, { segmentType: "repeat_group", repetitions: 6, durationSeconds: 60 })]));
  assert.ok(sansRecup.mode === "detaille" && sansRecup.lignes.length === 6 && sansRecup.lignes.every((l) => l.phase === "effort"));
});

test("S4. au-delà de 15 répétitions : saisie en totaux et message ; bloc en plusieurs séries : totaux sans message ; 15 pile : détaillé", () => {
  assert.equal(REPETITIONS_DETAILLEES_MAX, 15);
  const long = detailCardio(bloc([segment(1, { segmentType: "repeat_group", repetitions: 20, distanceMeters: 200 })]));
  assert.equal(long.mode, "totaux");
  assert.match(long.mode === "totaux" ? (long.message ?? "") : "", /Fractionné de 20 répétitions : au-delà de 15/);
  const series = detailCardio(bloc(SEGMENTS, { rounds: 3 }));
  assert.deepEqual(series, { mode: "totaux", message: null });
  assert.deepEqual(detailCardio(bloc([])), { mode: "totaux", message: null });
  assert.equal(detailCardio(bloc([segment(1, { segmentType: "repeat_group", repetitions: 15, distanceMeters: 200 })])).mode, "detaille");
});

/* ═══ II. Prérempli, validé, corrigé ═══ */

test("S5. préremplies : les lignes MONTRENT la prescription, le brouillon reste vide, rien ne part", () => {
  const vide = emptyCardioBlockDraft();
  const affichees = seriesAffichees(vide, LIGNES);
  assert.equal(affichees.preremplies, true);
  assert.equal(affichees.valeurs[cle(1)].minutes, "10");
  assert.equal(affichees.valeurs[cle(3, 2, "effort")].distanceM, "400");
  assert.equal(affichees.valeurs[cle(3, 2, "recuperation")].minutes, "1");
  assert.equal(affichees.valeurs[cle(3, 2, "recuperation")].secondes, "30");
  assert.equal(vide.series, undefined, "rien n'est écrit dans le brouillon");
  const conversion = realizedFromDraft(vide);
  assert.ok(conversion.realized && isBlockResultEmpty(conversion.realized), "un bloc seulement affiché ne part pas");
});

test("S6. « Bloc terminé » : la prescription devient la réalisation ; totaux CALCULÉS, récupérations comprises", () => {
  const valide = appliquerModificationBlocDetaille(emptyCardioBlockDraft(), PRESCRIT, LIGNES, { completed: true });
  assert.equal(Object.keys(valide.series ?? {}).length, 34);
  const r = realizedFromDraft(valide).realized!;
  assert.equal(r.completed, true);
  assert.equal(r.durationSeconds, 600 + 300 + 15 * 90 + 120 + 300, "durée = segments + 15 récupérations");
  assert.equal(r.distanceMeters, 15 * 400);
  assert.equal(r.repetitionsDone, 15);
  assert.equal(r.series?.length, 34);
  // ⚠️ Adapté (protection autorisée le 01/01/2027) : une mesure vide n'est plus écrite — clé ABSENTE au lieu de `null`.
  assert.deepEqual(r.series?.[2], { segmentId: U(3), repetition: 1, phase: "effort", distanceMeters: 400 });
  assert.deepEqual(r.series?.[3], { segmentId: U(3), repetition: 1, phase: "recuperation", durationSeconds: 90 });
  assert.equal(seriesAffichees(valide, LIGNES).preremplies, false, "confirmées : plus une proposition");
});

test("S7. corriger une répétition et une récupération confirme le reste ; les totaux suivent les corrections", () => {
  let d = appliquerModificationLigne(emptyCardioBlockDraft(), PRESCRIT, LIGNES, cle(3, 3, "effort"), { distanceM: "380" });
  d = appliquerModificationLigne(d, PRESCRIT, LIGNES, cle(3, 3, "recuperation"), { secondes: "40" });
  assert.equal(d.series?.[cle(1)].minutes, "10", "les autres lignes ont reçu la prescription");
  assert.equal(d.series?.[cle(3, 3, "recuperation")].minutes, "1");
  const r = realizedFromDraft(d).realized!;
  assert.equal(r.distanceMeters, 14 * 400 + 380);
  assert.equal(r.durationSeconds, 2670 + 10, "récupération 3 : 1 min 40 s au lieu de 1 min 30 s");
  assert.equal(r.completed, false, "corriger ne coche pas « Bloc terminé »");
  // Une répétition effacée n'est plus comptée comme terminée.
  const sansRep5 = appliquerModificationLigne(d, PRESCRIT, LIGNES, cle(3, 5, "effort"), { distanceM: "" });
  assert.equal(realizedFromDraft(sansRep5).realized!.repetitionsDone, 14);
  assert.equal(realizedFromDraft(sansRep5).realized!.series?.length, 33, "une ligne vidée ne part pas");
});

test("S8. RPE par segment : facultatif, il ne confirme aucune mesure ; invalide, il bloque avec le nom de SA ligne", () => {
  const rpeSeul = appliquerModificationLigne(emptyCardioBlockDraft(), PRESCRIT, LIGNES, cle(3, 4, "effort"), { rpe: "8.5" });
  assert.equal(rpeSeul.series?.[cle(1)], undefined, "aucune ligne confirmée par un RPE");
  assert.equal(seriesAffichees(rpeSeul, LIGNES).preremplies, true);
  const r = realizedFromDraft(rpeSeul).realized!;
  // ⚠️ Adapté (protection autorisée le 01/01/2027) : une mesure vide n'est plus écrite — clé ABSENTE au lieu de `null`.
  assert.deepEqual(r.series, [{ segmentId: U(3), repetition: 4, phase: "effort", rpe: 8.5 }]);
  assert.equal(r.durationSeconds, null, "aucune mesure déclarée");
  // Confirmé ensuite : le RPE déjà choisi est gardé.
  const valide = appliquerModificationBlocDetaille(rpeSeul, PRESCRIT, LIGNES, { completed: true });
  assert.equal(valide.series?.[cle(3, 4, "effort")].rpe, "8.5");
  assert.equal(valide.series?.[cle(3, 4, "effort")].distanceM, "400");
  const faux = appliquerModificationLigne(valide, PRESCRIT, LIGNES, cle(5), { rpe: "7.3" });
  assert.deepEqual(realizedFromDraft(faux), { realized: null, error: "Retour au calme : RPE invalide (1 à 10, par pas de 0,5)." });
});

test("S9. durée ou distance invalide : refusée avec le nom de la ligne, brouillon intact", () => {
  const valide = appliquerModificationBlocDetaille(emptyCardioBlockDraft(), PRESCRIT, LIGNES, { completed: true });
  const secondes = appliquerModificationLigne(valide, PRESCRIT, LIGNES, cle(3, 7, "recuperation"), { secondes: "75" });
  assert.deepEqual(realizedFromDraft(secondes), { realized: null, error: "400 m — récupération 7 : les secondes doivent être entre 0 et 59." });
  const distance = appliquerModificationLigne(valide, PRESCRIT, LIGNES, cle(3, 2, "effort"), { distanceM: "0,4" });
  assert.deepEqual(realizedFromDraft(distance), { realized: null, error: "400 m — répétition 2 : distance invalide, nombre entier de mètres attendu." });
  assert.equal(distance.series?.[cle(3, 2, "effort")].distanceM, "0,4", "la saisie reste là pour être corrigée");
});

test("S10. dénivelé : au niveau du bloc ; confirmé avec les lignes quand il est prescrit", () => {
  const b = bloc([segment(1, { segmentType: "single", durationSeconds: 1800, elevationGainMeters: 250 })]);
  const d = detailCardio(b);
  if (d.mode !== "detaille") throw new Error("détaillable attendu");
  const valide = appliquerModificationBlocDetaille(emptyCardioBlockDraft(), cardioBlockPrescribedSnapshot(b), d.lignes, { completed: true });
  assert.equal(valide.elevation, "250");
  assert.equal(realizedFromDraft(valide).realized!.elevationGainMeters, 250);
  assert.ok(!("elevation" in (valide.series?.[U(1)] ?? {})), "aucun dénivelé par segment");
});

/* ═══ III. Le formulaire ═══ */

test("S11. formulaire détaillé : une ligne par segment, plus de champs de totaux, total prévu, valeurs en italique", () => {
  const html = formulaire(emptyCardioBlockDraft());
  assert.equal(html.split("data-cardio-ligne=").length - 1, 34);
  assert.equal(html.split("data-cardio-segment=").length - 1, 5);
  assert.ok(!html.includes("Durée réalisée") && !html.includes("Distance réalisée (km)") && !html.includes("Répétitions terminées"), "les totaux ne se saisissent plus");
  assert.match(html, /data-cardio-total="true"[^>]*>Total prévu : <span[^>]*>44 min 30 s · 6 km · 15 rép\.<\/span>/);
  assert.ok(html.includes('data-cardio-prerempli="true"'));
  assert.match(balise(html, "Échauffement : minutes réalisées"), /italic[^"]*"[^>]*value="10"/);
  assert.match(balise(html, "400 m — répétition 1 : distance réalisée en mètres"), /value="400"/);
  for (const texte of ["Bloc terminé", "RPE du bloc", "Douleur ou gêne sur ce bloc", "Commentaire sur ce bloc"]) assert.ok(html.includes(texte), texte);
  assert.equal(html.split("RPE réalisé (facultatif)").length - 1, 34, "un RPE facultatif par ligne");
});

test("S12. distance par ligne : champ seulement si prescrite ou déjà saisie ; récupération sans distance prescrite : aucun champ", () => {
  const html = formulaire(emptyCardioBlockDraft());
  assert.ok(!html.includes("récupération 1 : distance réalisée"), "récupération sans distance prescrite");
  assert.ok(!html.includes("Échauffement : distance réalisée"), "segment en durée seule");
  const avecRecupDistance = bloc([segment(1, { segmentType: "repeat_group", repetitions: 3, distanceMeters: 400, recoveryDistanceMeters: 200 })]);
  assert.match(balise(formulaire(emptyCardioBlockDraft(), avecRecupDistance), "Fractionné (répétitions) — récupération 2 : distance réalisée en mètres"), /value="200"/);
  // Saisie déjà présente sur une ligne sans distance prescrite : le champ reste visible.
  const saisi = appliquerModificationLigne(emptyCardioBlockDraft(), PRESCRIT, LIGNES, cle(1), { distanceM: "1800" });
  assert.match(balise(formulaire(saisi), "Échauffement : distance réalisée en mètres"), /value="1800"/);
});

test("S13. fractionné de plus de 15 : message, et les champs de totaux d'avant R7", () => {
  const long = bloc([segment(1, { segmentType: "repeat_group", repetitions: 20, distanceMeters: 200, recoveryDurationSeconds: 45 })]);
  const html = formulaire(emptyCardioBlockDraft(), long);
  assert.match(html, /data-cardio-totaux-message="true"[^>]*>Fractionné de 20 répétitions/);
  assert.ok(html.includes("Répétitions terminées") && html.includes("Durée réalisée") && html.includes("Distance réalisée (km)"));
  assert.ok(!html.includes("data-cardio-ligne="));
});

/* ═══ IV. Taille de l'enveloppe ═══ */

test("S14. enveloppe mesurée : 15 répétitions détaillées, tout renseigné, commentaire de 2 000 caractères ≤ 10 000 caractères", () => {
  const references: ReferencesAthlete = {
    fcMax: valeurPhysio(190, "mesuree"), fcRepos: valeurPhysio(50, "mesuree"), vmaCourseKmh: valeurPhysio(16.5, "mesuree"),
    vmaNatationKmh: valeurPhysio(3, "mesuree"), ftpWatts: valeurPhysio(250, "mesuree"), pmaWatts: valeurPhysio(340, "mesuree"),
  };
  // Pire cas plausible : récupération AVEC distance, RPE sur chaque ligne.
  const b = bloc(SEGMENTS.map((s) => (s.segmentType === "repeat_group" ? { ...s, recoveryDistanceMeters: 200, durationSeconds: 95 } : s)));
  const d = detailCardio(b);
  if (d.mode !== "detaille") throw new Error("détaillable attendu");
  let brouillon = appliquerModificationBlocDetaille(emptyCardioBlockDraft(), cardioBlockPrescribedSnapshot(b, references), d.lignes, { completed: true });
  for (const ligne of d.lignes) brouillon = appliquerModificationLigne(brouillon, cardioBlockPrescribedSnapshot(b, references), d.lignes, ligne.cle, { rpe: "9.5", secondes: "59", minutes: "12" });
  const motif = "Dernière répétition « difficile » : j'ai ralenti, \"vent de face\" ; sensations ok.\n";
  const mesurer = (commentaire: string) => {
    const r = realizedFromDraft({ ...brouillon, comment: commentaire, painLevel: "modérée", painDetail: "mollet droit dans les virages, surtout au 12e tour" }).realized!;
    const resultat: CardioBlockResult = {
      version: CARDIO_BLOCK_RESULT_VERSION, blockId: "7c1e0000-0000-4000-8000-000000000001", order: 3,
      title: "Bloc 2 — Fractionné court 15 × 400 m", prescribed: cardioBlockPrescribedSnapshot(b, references), ...r,
    };
    const entree = serializeCardioBlockResult(resultat);
    const corps = { sessionKey: U(99), sessionRefLabel: "Séance VMA", completed: true, globalRpe: 8, globalComment: "", pain: "", exercises: [entree] };
    return { longueur: entree.comment.length, valide: workoutFeedbackPayloadSchema.safeParse(corps).success, series: r.series?.length };
  };
  const courant = motif.repeat(Math.ceil(2000 / motif.length)).slice(0, 2000);
  assert.equal(courant.length, 2000);
  const mesure = mesurer(courant);
  console.log(`  → enveloppe mesurée : ${mesure.longueur} caractères (${mesure.series} lignes, commentaire de 2 000 caractères)`);
  assert.equal(mesure.series, 35 - 1, "34 lignes : 4 segments simples + 15 efforts + 15 récupérations");
  assert.ok(mesure.longueur <= 10_000, `${mesure.longueur} > 10 000`);
  assert.equal(mesure.valide, true, "le schéma de la route accepte le retour");
  // Bloc le plus grand de la Production (relevé en lecture seule le 01/01/2027 :
  // 7 segments au plus, titres de 40 caractères au plus), fractionné de 15
  // avec récupération en distance, tout renseigné.
  const titre40 = "Fractionné seuil anaérobie — côte 6 % ×".padEnd(40, "x");
  const grand = bloc([
    segment(1, { segmentType: "warmup", title: titre40, durationSeconds: 900 }),
    segment(2, { segmentType: "single", title: titre40, durationSeconds: 600 }),
    segment(3, { segmentType: "ramp_up", title: titre40, durationSeconds: 300 }),
    segment(4, { segmentType: "repeat_group", title: titre40, repetitions: 15, durationSeconds: 95, distanceMeters: 400, recoveryDurationSeconds: 90, recoveryDistanceMeters: 200, intensityTargetType: "vma_percentage", targetVmaPercentage: 105 }),
    segment(5, { segmentType: "recovery", title: titre40, durationSeconds: 180 }),
    segment(6, { segmentType: "single", title: titre40, durationSeconds: 600, intensityTargetType: "heart_rate_zone", targetHrZone: "Zone 2" }),
    segment(7, { segmentType: "cooldown", title: titre40, durationSeconds: 600 }),
  ], { title: "Bloc VMA côte 15" });
  const dg = detailCardio(grand);
  if (dg.mode !== "detaille") throw new Error("détaillable attendu");
  const prescritGrand = cardioBlockPrescribedSnapshot(grand, references);
  let brouillonGrand = appliquerModificationBlocDetaille(emptyCardioBlockDraft(), prescritGrand, dg.lignes, { completed: true });
  // Tout ce que le formulaire laisse saisir : durée et RPE partout, distance
  // là où elle est prescrite (le champ n'existe pas ailleurs).
  for (const ligne of dg.lignes) {
    brouillonGrand = appliquerModificationLigne(brouillonGrand, prescritGrand, dg.lignes, ligne.cle, {
      rpe: "9.5", secondes: "59", minutes: "12", ...(ligne.distanceMetres !== null ? { distanceM: "1234" } : {}),
    });
  }
  const rg = realizedFromDraft({ ...brouillonGrand, comment: courant, painLevel: "modérée", painDetail: "mollet droit dans les virages, surtout au 12e tour" }).realized!;
  const entreeGrand = serializeCardioBlockResult({ version: 2, blockId: "7c1e0000-0000-4000-8000-000000000002", order: 6, title: "Bloc 3 — Bloc VMA côte 15", prescribed: prescritGrand, ...rg });
  console.log(`  → plus grand bloc de la Production, tout renseigné : ${entreeGrand.comment.length} caractères (${rg.series?.length} lignes)`);
  assert.ok(entreeGrand.comment.length <= 10_000, `${entreeGrand.comment.length} > 10 000`);
  // JSON MAXIMAL : plus grand bloc, tout renseigné, commentaire au maximum
  // (2 000 caractères) et dans le pire cas d'échappement (2 000 guillemets).
  const rMax = realizedFromDraft({ ...brouillonGrand, comment: '"'.repeat(COMMENTAIRE_BLOC_MAX), painLevel: "modérée", painDetail: "mollet droit dans les virages, surtout au 12e tour" }).realized!;
  const entreeMax = serializeCardioBlockResult({ version: 2, blockId: "7c1e0000-0000-4000-8000-000000000003", order: 6, title: "Bloc 3 — Bloc VMA côte 15", prescribed: prescritGrand, ...rMax });
  console.log(`  → JSON maximal (plus grand bloc + 2 000 guillemets) : ${entreeMax.comment.length} caractères`);
  assert.ok(entreeMax.comment.length <= ENVELOPPE_CARDIO_MAX, `${entreeMax.comment.length} > ${ENVELOPPE_CARDIO_MAX}`);
  assert.equal(depassementEnveloppeCardio(entreeMax), null);
  // Pire cas d'échappement JSON : 2 000 guillemets (chacun devient \\").
  const guillemets = mesurer('"'.repeat(2000));
  console.log(`  → pire cas (2 000 guillemets) : ${guillemets.longueur} caractères`);
  assert.ok(guillemets.longueur <= 10_000, `${guillemets.longueur} > 10 000`);
  assert.equal(guillemets.valide, true);
});

/* ═══ V. Compatibilité ═══ */

test("S15. ancien brouillon SANS `series` : même réalisation qu'avant R7, aucune clé `series`, écran en totaux s'il porte des totaux", () => {
  // La forme exacte d'un brouillon d'avant R7.
  const ancien = { completed: true, hours: "", minutes: "42", seconds: "", distanceKm: "8,2", elevation: "", repetitionsDone: "", rpe: "7", painLevel: "aucune", painDetail: "", comment: "ok" } as CardioBlockDraft;
  const r = realizedFromDraft(ancien);
  assert.deepEqual(r, { realized: { completed: true, durationSeconds: 2520, distanceMeters: 8200, elevationGainMeters: null, repetitionsDone: null, rpe: 7, pain: "", comment: "ok" }, error: null });
  assert.equal(modeDetaille(DETAIL, ancien), false, "ses totaux restent à l'écran");
  const html = formulaire(ancien);
  assert.ok(html.includes("Durée réalisée") && !html.includes("data-cardio-ligne="));
  // Un bloc en totaux : enveloppe sans la clé `series`.
  const entree = serializeCardioBlockResult({ version: 2, blockId: "b", order: 0, title: "t", prescribed: PRESCRIT, ...r.realized! });
  assert.ok(!entree.comment.includes('"series"'));
  // La saisie en totaux (R6) est inchangée pour un bloc en plusieurs séries.
  const enSeries = bloc(SEGMENTS, { rounds: 3 });
  const confirme = appliquerModificationCardio(emptyCardioBlockDraft(), cardioBlockPrescribedSnapshot(enSeries), { completed: true });
  assert.equal(confirme.minutes, "44");
  assert.equal(confirme.series, undefined);
});

test("S16. totaux saisis ET lignes présentes : les totaux font foi, les lignes ne partent pas", () => {
  const valide = appliquerModificationBlocDetaille(emptyCardioBlockDraft(), PRESCRIT, LIGNES, { completed: true });
  const r = realizedFromDraft({ ...valide, minutes: "50" }).realized!;
  assert.equal(r.durationSeconds, 3000);
  assert.equal(r.series, undefined);
});

test("S17. anciens lecteurs : enveloppe avec `series` relue, décrite et résumée par les totaux", () => {
  const valide = appliquerModificationBlocDetaille(emptyCardioBlockDraft(), PRESCRIT, LIGNES, { completed: true });
  const resultat: CardioBlockResult = { version: 2, blockId: "bloc-cardio", order: 1, title: "Bloc 1 — Fractionné", prescribed: PRESCRIT, ...realizedFromDraft(valide).realized! };
  const entree = serializeCardioBlockResult(resultat);
  assert.deepEqual(entree.sets, [{ setNumber: 1, loadUsed: "Durée 44 min 30 s", repsDone: "Distance 6 km · 15 rép. terminées" }]);
  const relu = parseCardioResults([{ exerciseName: entree.exerciseName, setNumber: 1, loadUsed: "", repsDone: "", comment: entree.comment, rpe: null }]);
  assert.equal(relu.blocks.length, 1);
  assert.equal(relu.blocks[0].series?.length, 34);
  assert.equal(describeCardioBlockResult(relu.blocks[0]).details, "Durée 44 min 30 s · Distance 6 km · 15 répétitions");
});

test("S18. réouverture d'un retour détaillé : mêmes lignes, même réalisation ; ancien retour : même brouillon qu'avant", () => {
  let d = appliquerModificationBlocDetaille(emptyCardioBlockDraft(), PRESCRIT, LIGNES, { completed: true });
  d = appliquerModificationLigne(d, PRESCRIT, LIGNES, cle(3, 9, "effort"), { distanceM: "390", rpe: "9" });
  const avant = realizedFromDraft(d).realized!;
  const resultat: CardioBlockResult = { version: 2, blockId: "bloc-cardio", order: 1, title: "t", prescribed: PRESCRIT, ...avant };
  const rouvert = draftFromBlockResult(JSON.parse(JSON.stringify(resultat)) as CardioBlockResult);
  assert.equal(rouvert.minutes, "", "les totaux calculés ne deviennent pas des totaux saisis");
  assert.equal(modeDetaille(DETAIL, rouvert), true);
  assert.deepEqual(realizedFromDraft(rouvert).realized, avant);
  const ancien: CardioBlockResult = { version: 2, blockId: "b", order: 0, title: "t", prescribed: PRESCRIT, completed: true, durationSeconds: 2520, distanceMeters: 8200, elevationGainMeters: null, repetitionsDone: null, rpe: null, pain: "", comment: "" };
  assert.deepEqual(draftFromBlockResult(ancien), { ...emptyCardioBlockDraft(), completed: true, minutes: "42", distanceKm: "8,2" });
});

test("S19. la prescription n'est jamais modifiée (segments gelés, snapshot prescrit inchangé)", () => {
  const gele = <T,>(valeur: T): T => {
    if (valeur && typeof valeur === "object") {
      Object.values(valeur).forEach(gele);
      Object.freeze(valeur);
    }
    return valeur;
  };
  const b = gele(bloc(SEGMENTS.map((s) => ({ ...s }))));
  const photo = JSON.stringify(b);
  const d = detailCardio(b);
  if (d.mode !== "detaille") throw new Error("détaillable attendu");
  const prescrit = cardioBlockPrescribedSnapshot(b);
  const photoPrescrit = JSON.stringify(prescrit);
  let brouillon = appliquerModificationBlocDetaille(emptyCardioBlockDraft(), prescrit, d.lignes, { completed: true });
  brouillon = appliquerModificationLigne(brouillon, prescrit, d.lignes, cle(1), { minutes: "14" });
  const r = realizedFromDraft(brouillon).realized!;
  assert.equal(JSON.stringify(b), photo, "segments intacts");
  assert.equal(JSON.stringify(prescrit), photoPrescrit, "snapshot prescrit intact");
  assert.equal(prescrit.durationSeconds, 2670, "le prescrit reste le prescrit");
  assert.equal(r.durationSeconds, 2670 + 240, "seul le réalisé suit la correction");
});

/* ═══ VI. Protections du 01/01/2027 ═══ */

test("S20. valeurs vides NON sérialisées ; les valeurs saisies restent toutes ; un ancien `null` se relit", () => {
  let d = appliquerModificationBlocDetaille(emptyCardioBlockDraft(), PRESCRIT, LIGNES, { completed: true });
  d = appliquerModificationLigne(d, PRESCRIT, LIGNES, cle(1), { rpe: "6" });
  const r = realizedFromDraft(d).realized!;
  const entree = serializeCardioBlockResult({ version: 2, blockId: "b", order: 0, title: "t", prescribed: PRESCRIT, ...r });
  const series = (JSON.parse(entree.comment) as { series: Record<string, unknown>[] }).series;
  assert.ok(series.every((s) => Object.values(s).every((v) => v !== null)), "aucune valeur `null` dans les lignes");
  assert.deepEqual(series[0], { segmentId: U(1), durationSeconds: 600, rpe: 6 }, "saisies gardées, vides absentes");
  assert.deepEqual(series[2], { segmentId: U(3), repetition: 1, phase: "effort", distanceMeters: 400 });
  assert.deepEqual(realizedFromDraft(d).realized!.durationSeconds, 2670, "totaux inchangés");
  // Une ligne écrite avec des `null` (forme éventuelle d'un retour antérieur) se relit à l'identique.
  const avecNull = JSON.parse(entree.comment) as CardioBlockResult;
  avecNull.series = avecNull.series!.map((s) => ({ durationSeconds: null, distanceMeters: null, rpe: null, ...s })) as never;
  const rouvert = draftFromBlockResult(avecNull);
  assert.deepEqual(realizedFromDraft(rouvert).realized!.series, r.series);
});

test("S21. commentaire du bloc : 2 000 caractères acceptés, 2 001 refusés sans rien tronquer ; compteur visible", () => {
  assert.equal(COMMENTAIRE_BLOC_MAX, 2000);
  const base = appliquerModificationBlocDetaille(emptyCardioBlockDraft(), PRESCRIT, LIGNES, { completed: true });
  const accepte = realizedFromDraft({ ...base, comment: "a".repeat(2000) });
  assert.equal(accepte.error, null);
  assert.equal(accepte.realized?.comment.length, 2000);
  const long = { ...base, comment: "a".repeat(2001) };
  assert.deepEqual(realizedFromDraft(long), { realized: null, error: "Commentaire du bloc trop long (2001 caractères, 2000 au plus) : raccourcis-le, rien n'a été perdu." });
  assert.equal(long.comment.length, 2001, "la saisie reste entière");
  // Formulaire : borne HTML et compteur.
  const html = formulaire(long);
  assert.match(html, /<textarea[^>]*maxLength="2000"[^>]*aria-describedby="cardio-bloc-cardio-comment-compteur"/);
  assert.match(html, /id="cardio-bloc-cardio-comment-compteur" data-cardio-compteur="true"[^>]*text-destructive[^>]*>2001 \/ 2000<\/p>/);
  assert.match(formulaire(emptyCardioBlockDraft()), /data-cardio-compteur="true"[^>]*text-muted-foreground[^>]*>0 \/ 2000<\/p>/);
  // Saisie en totaux (bloc non détaillable) : même borne.
  const enSeries = bloc(SEGMENTS, { rounds: 3 });
  assert.match(realizedFromDraft({ ...emptyCardioBlockDraft(), minutes: "40", comment: "b".repeat(2001) }).error ?? "", /Commentaire du bloc trop long/);
  assert.match(formulaire(emptyCardioBlockDraft(), enSeries), /maxLength="2000"/);
});

test("S22. la limite vérifiée avant l'envoi est CELLE du schéma de la route (10 000), schéma non modifié", () => {
  assert.equal(ENVELOPPE_CARDIO_MAX, 10_000);
  const corps = (commentaire: string) => ({
    sessionKey: U(98), sessionRefLabel: "S", completed: true, globalRpe: null, globalComment: "", pain: "",
    exercises: [{ exerciseName: "Cardio · Résultats", exerciseOrder: 900, rpe: null, comment: commentaire, sets: [] }],
  });
  assert.equal(workoutFeedbackPayloadSchema.safeParse(corps("x".repeat(ENVELOPPE_CARDIO_MAX))).success, true);
  assert.equal(workoutFeedbackPayloadSchema.safeParse(corps("x".repeat(ENVELOPPE_CARDIO_MAX + 1))).success, false);
});

test("S23. dépassement détecté AVANT l'envoi : message explicite ; sous la limite : rien", () => {
  assert.equal(depassementEnveloppeCardio({ comment: "x".repeat(10_000) }), null);
  assert.equal(
    depassementEnveloppeCardio({ comment: "x".repeat(10_001) }),
    "Ce bloc est trop long pour être enregistré (10\u202f001 caractères, 10\u202f000 au plus) : raccourcis son commentaire ou le détail de la gêne. Rien n'a été perdu.",
  );
  // Un vrai retour qui dépasse : le détail de la gêne (texte libre sans borne).
  const valide = appliquerModificationBlocDetaille(emptyCardioBlockDraft(), PRESCRIT, LIGNES, { completed: true });
  const r = realizedFromDraft({ ...valide, painLevel: "légère", painDetail: "g".repeat(9500) }).realized!;
  const entree = serializeCardioBlockResult({ version: 2, blockId: "b", order: 0, title: "t", prescribed: PRESCRIT, ...r });
  assert.ok(entree.comment.length > 10_000);
  assert.match(depassementEnveloppeCardio(entree) ?? "", /^Ce bloc est trop long pour être enregistré/);
});

console.log(`\n${réussis} réussis, ${échecs} échecs`);
process.exit(échecs === 0 ? 0 : 1);
