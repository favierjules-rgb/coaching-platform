/**
 * FORCE R5 — DÉTECTION DES RECORDS : ce que voient l'élève et le coach, le
 * déclenchement côté serveur, et les gardes de sécurité dans le code.
 *
 * La détection elle-même (règles, idempotence, doublons, droits) vit dans la
 * base : `supabase/tests/force_detection_r5_checklist.sql`. Ici :
 *   · l'affichage des records détectés (réel / estimé, haltères, annulations) ;
 *   · le module qui appelle la fonction SQL — il ne lève jamais ;
 *   · l'ordre dans les routes : détection APRÈS un enregistrement réussi,
 *     client serveur pour l'élève, client du coach en présentiel, réponse
 *     inchangée ;
 *   · aucun client privilégié dans le navigateur ;
 *   · un record d'un exercice non désigné SBD n'entre pas dans le total SBD.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToString } from "react-dom/server";

import { RecordsDetectesRetour } from "../../components/force/RecordsDetectesRetour";
import { nomsDesExercicesDuRetour, recordsDetectesAffiches } from "../../lib/force/detection";
import { entreesDepuisLignes, type LigneRecord } from "../../lib/force/stockage";
import { lireDesignations, totauxSbd } from "../../lib/force/sbd";
import { detecterRecordsApresRetour } from "../../lib/supabase/detection-records";

let réussis = 0;
let échecs = 0;
async function test(nom: string, fn: () => void | Promise<void>) {
  try {
    await fn();
    réussis += 1;
    console.log(`ok - ${nom}`);
  } catch (erreur) {
    échecs += 1;
    console.log(`not ok - ${nom}`);
    console.log(erreur);
  }
}

const lire = (chemin: string) => readFileSync(new URL(`../../${chemin}`, import.meta.url), "utf8");
const sansCommentaires = (source: string) => source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

const RETOUR = "5f000000-0000-4000-8000-000000000001";
let n = 0;
function ligne(p: Partial<LigneRecord>): LigneRecord {
  n += 1;
  return {
    id: `r${n}`,
    student_id: "eleve-a",
    exercise_library_id: "lib-squat",
    type_record: "5rm",
    charge_kg: 100,
    unite_charge: "totale",
    statut: "reel",
    source: "detection_seance",
    realise_le: "2026-12-01",
    workout_feedback_id: RETOUR,
    set_number: 2,
    remplace_id: null,
    annule: false,
    motif: "",
    cree_par: null,
    cree_le: `2026-12-01T10:00:${String(n).padStart(2, "0")}Z`,
    ...p,
  } as LigneRecord;
}
const NOMS = { "lib-squat": "Squat", "lib-bench": "Développé couché", "lib-curl": "Curl haltères" };

/* ─── Affichage ─── */

await test("1. records détectés de CE retour : réel et estimé distingués, date de la séance", () => {
  const lignes = [ligne({}), ligne({ exercise_library_id: "lib-bench", type_record: "1rm", charge_kg: 80, set_number: 1 })];
  const affiches = recordsDetectesAffiches(lignes, RETOUR, NOMS);
  assert.deepEqual(affiches.map((a) => [a.nomExercice, a.titre, a.charge, a.repetitions, a.date, a.unRmEstime]), [
    ["Développé couché", "Nouveau 1RM réel", "80 kg", 1, "01/12/2026", null],
    ["Squat", "Nouveau 5RM réel", "100 kg", 5, "01/12/2026", "116,67 kg"],
  ]);
});

await test("2. haltères : la charge par haltère n'est jamais doublée, l'estimation non plus", () => {
  const [curl] = recordsDetectesAffiches([ligne({ exercise_library_id: "lib-curl", charge_kg: 24, unite_charge: "par_haltere" })], RETOUR, NOMS);
  assert.equal(curl.charge, "24 kg / haltère");
  assert.equal(curl.unRmEstime, "28 kg / haltère");
});

await test("3. annulé par la détection (retour corrigé) ou par l'élève : n'est plus affiché", () => {
  const detecte = ligne({ charge_kg: 102.5 });
  const annulation = ligne({ remplace_id: detecte.id, annule: true, charge_kg: 102.5, motif: "Performance corrigée ou retirée du retour de séance" });
  const autre = ligne({ exercise_library_id: "lib-bench", type_record: "1rm", charge_kg: 80 });
  const parEleve = ligne({ remplace_id: autre.id, annule: true, source: "eleve", workout_feedback_id: null, charge_kg: 80 });
  assert.deepEqual(recordsDetectesAffiches([detecte, annulation, autre, parEleve], RETOUR, NOMS), []);
});

await test("4. seules les entrées DÉTECTÉES de CE retour : ni saisies manuelles, ni autres retours", () => {
  const lignes = [ligne({ source: "eleve" }), ligne({ workout_feedback_id: "autre-retour" }), ligne({ source: "coach" })];
  assert.deepEqual(recordsDetectesAffiches(lignes, RETOUR, NOMS), []);
});

await test("5. noms : photographie du prescrit, exercices de la séance, remplaçant réellement réalisé", () => {
  const noms = nomsDesExercicesDuRetour(
    {
      prescribedSnapshot: {
        version: 1, sessionId: "s", sessionName: "S", day: "Lundi", weekNumber: 1, capturedAt: "2026-12-01T10:00:00.000Z",
        blocks: [{ title: null, category: "strength", position: 0, exercises: [
          { exerciseLibraryId: "lib-squat", name: "Squat barre", order: 0, sets: 3, reps: "5", recommendedLoad: "", restSeconds: 120, tempo: "", notes: "" },
        ] }],
      },
      exerciseEntries: [{ substituteExerciseLibraryId: "lib-presse", substituteExerciseName: "Presse à cuisses" }],
    },
    [{ libraryExerciseId: "lib-bench", name: "Développé couché" }],
  );
  assert.deepEqual(noms, { "lib-squat": "Squat barre", "lib-bench": "Développé couché", "lib-presse": "Presse à cuisses" });
  assert.equal(recordsDetectesAffiches([ligne({ exercise_library_id: "lib-inconnu" })], RETOUR, {})[0].nomExercice, "Exercice");
});

await test("6. rendu : confirmation claire, lien vers le profil ; rien sans record", () => {
  const html = renderToString(createElement(RecordsDetectesRetour, {
    workoutFeedbackId: RETOUR, noms: NOMS, lienProfil: "/profil", libelleLien: "Voir mes records",
    lignes: [ligne({}), ligne({ exercise_library_id: "lib-bench", type_record: "1rm", charge_kg: 80 })],
  })).replaceAll("<!-- -->", "");
  assert.match(html, /2 nouveaux records détectés/);
  assert.match(html, /data-record-detecte="5rm"[^>]*><span[^>]*>Nouveau 5RM réel<\/span> — <span[^>]*>Squat<\/span> : 100 kg × 5 · 01\/12\/2026/);
  assert.match(html, /1RM estimé \(Epley depuis ce 5RM\) : 116,67 kg — une estimation, pas un 1RM réel\./);
  assert.match(html, /href="\/profil"[^>]*>Voir mes records/);
  assert.equal(renderToString(createElement(RecordsDetectesRetour, { workoutFeedbackId: RETOUR, noms: NOMS, lienProfil: "/profil", lignes: [] })), "");
});

/* ─── Déclenchement ─── */

function client(reponse: { data?: unknown; error?: { code?: string } | null } | "leve") {
  const appels: unknown[] = [];
  return {
    appels,
    client: {
      rpc: async (nom: string, args: unknown) => {
        appels.push([nom, args]);
        if (reponse === "leve") throw new Error("réseau");
        return { data: reponse.data ?? null, error: reponse.error ?? null };
      },
    } as unknown as Parameters<typeof detecterRecordsApresRetour>[0],
  };
}

await test("7. appel de la fonction SQL : nom et argument exacts, résultat lu", async () => {
  const c = client({ data: { etat: "ok", crees: [{ id: "x" }], annules: [] } });
  const r = await detecterRecordsApresRetour(c.client, RETOUR);
  assert.deepEqual(c.appels, [["detecter_records_retour", { p_workout_feedback_id: RETOUR }]]);
  assert.equal(r.etat, "ok");
  if (r.etat === "ok") assert.equal(r.crees.length, 1);
});

await test("8. jamais d'exception : client absent, fonction absente, erreur, panne", async () => {
  assert.equal((await detecterRecordsApresRetour(null, RETOUR)).etat, "indisponible");
  const absente = await detecterRecordsApresRetour(client({ error: { code: "PGRST202" } }).client, RETOUR);
  assert.ok(absente.etat === "indisponible" && /pas encore activée/.test(absente.message));
  assert.equal((await detecterRecordsApresRetour(client({ error: { code: "42501" } }).client, RETOUR)).etat, "indisponible");
  assert.equal((await detecterRecordsApresRetour(client("leve").client, RETOUR)).etat, "indisponible");
  assert.equal((await detecterRecordsApresRetour(client({ data: { etat: "retour-non-termine" } }).client, RETOUR)).etat, "retour-non-termine");
});

const ROUTE_ELEVE = sansCommentaires(lire("app/api/student/workout-feedback/route.ts"));
const ROUTE_PRESENTIEL = sansCommentaires(lire("app/api/admin/presentiel/workout-feedback/route.ts"));

await test("9. route élève : détection APRÈS un enregistrement réussi, client serveur, réponse inchangée", () => {
  const save = ROUTE_ELEVE.indexOf("await saveWorkoutFeedback(");
  const echec = ROUTE_ELEVE.indexOf("if (!saved)", save);
  const detection = ROUTE_ELEVE.indexOf("await detecterRecordsApresRetour(createSupabaseAdminClient(), saved.id);");
  const reponse = ROUTE_ELEVE.indexOf("return NextResponse.json({ feedback: saved });");
  assert.ok(save > 0 && echec > save && detection > echec && reponse > detection, "ordre : enregistrer, refuser l'échec, détecter, répondre");
  assert.equal((ROUTE_ELEVE.match(/createSupabaseAdminClient/g) ?? []).length, 2, "import + un seul usage, pour la détection");
  assert.ok(!/from\("student_strength_records"\)/.test(ROUTE_ELEVE), "aucune écriture directe de record dans la route");
});

await test("10. route présentielle : autorisation et écriture par le coach, détection seule par le serveur (option A)", () => {
  const autorisation = ROUTE_PRESENTIEL.indexOf("await requireStaffForStudent(studentId, {");
  const save = ROUTE_PRESENTIEL.indexOf("await saveWorkoutFeedback(supabase, {");
  const echec = ROUTE_PRESENTIEL.indexOf("if (!saved)", save);
  const detection = ROUTE_PRESENTIEL.indexOf("await detecterRecordsApresRetour(createSupabaseAdminClient(), saved.id);");
  const reponse = ROUTE_PRESENTIEL.indexOf("return NextResponse.json({ feedback: saved });");
  assert.ok(autorisation > 0 && save > autorisation && echec > save && detection > echec && reponse > detection,
    "ordre : autoriser, enregistrer avec le client du coach, refuser l'échec, détecter, répondre");
  assert.equal((ROUTE_PRESENTIEL.match(/createSupabaseAdminClient\(\)/g) ?? []).length, 1, "client privilégié : un seul usage, la détection");
  assert.ok(ROUTE_PRESENTIEL.includes("const supabase = await createSupabaseServerClient();"));
  assert.ok(!ROUTE_PRESENTIEL.includes("ServiceRole"));
});

await test("11. navigateur : aucun client privilégié, aucun appel de la détection", () => {
  for (const chemin of [
    "components/force/RecordsDetectesRetour.tsx",
    "components/student/SessionFeedbackSection.tsx",
    "components/admin/FeedbackDetailModal.tsx",
    "lib/force/detection.ts",
    "lib/supabase/records-force.ts",
    "lib/supabase/detection-records.ts",
  ]) {
    const code = sansCommentaires(lire(chemin));
    assert.ok(!/lib\/supabase\/admin|createSupabaseAdminClient|service_role|SERVICE_ROLE/.test(code), chemin);
  }
  for (const chemin of ["components/force/RecordsDetectesRetour.tsx", "components/student/SessionFeedbackSection.tsx", "components/admin/FeedbackDetailModal.tsx"]) {
    assert.ok(!sansCommentaires(lire(chemin)).includes("detecter_records_retour"), `${chemin} ne déclenche pas la détection`);
  }
});

/* ─── SBD ─── */

await test("12. un record détecté sur un exercice NON désigné SBD n'entre jamais dans le total SBD", () => {
  const { entrees } = entreesDepuisLignes([
    ligne({ exercise_library_id: "lib-front-squat", type_record: "1rm", charge_kg: 200 }),
  ]);
  const designations = lireDesignations([{ id: "lib-squat", nom: "Squat", mouvementSbd: "squat", global: true }]);
  assert.ok(designations.ok);
  if (!designations.ok) return;
  const totaux = totauxSbd(entrees, designations.designations);
  assert.equal(totaux.reel.totalKg, null);
  assert.equal(totaux.reel.sommePartielleKg, 0, "le front squat (non désigné) ne compte pas pour le squat");
});

console.log(`\n${réussis} réussis, ${échecs} échecs`);
process.exit(échecs === 0 ? 0 : 1);
