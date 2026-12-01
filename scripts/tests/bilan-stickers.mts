import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { PROTECTIONS_ANATOMIE, colorerSilhouette, hexEnRgb, masqueDuFond, type PixelsRgba } from "../../lib/bilan-stickers/anatomie";
import { ILLUSTRATIONS, TAILLE_ILLUSTRATION, illustrationEnSvg } from "../../lib/bilan-stickers/illustrations";
import { URL_LOGO_STICKER, extraireLogo } from "../../lib/bilan-stickers/logo";
import {
  COULEURS_STICKER,
  HAUTEUR_STICKER,
  ILLUSTRATIONS_EQUIVALENCE,
  LARGEUR_STICKER,
  COULEUR_STICKER_PAR_DEFAUT,
  NOM_SEANCE_PAR_DEFAUT,
  PALETTE_STICKER,
  OBJETS_DE_REFERENCE,
  PALIER_AU_DELA,
  ZONE_DU_GROUPE,
  choisirEquivalence,
  construireModeleSticker,
  decouperTonnage,
  estIdCouleurSticker,
  formaterSeries,
  hexCouleurSticker,
  ligneMusclesDominants,
  nombreSeriesAffiche,
  phraseEquivalence,
  statistiquesSticker,
} from "../../lib/bilan-stickers/modele";
import { construireBilanMusculaire, type BilanMusculaire } from "../../lib/bilan-muscles";
import { BODY_ZONES } from "../../lib/muscle-heatmap";
import { BACK_ZONES, FRONT_ZONES } from "../../lib/muscle-overlays";
import type { BilanFinSeance } from "../../lib/session-completion";
import { muscleGroupOrder } from "../../lib/training-metrics";

/**
 * B3 — STICKERS : tout ce qui se prouve SANS navigateur.
 *
 * Modèle, équivalences, correspondance groupes ↔ zones, illustrations, logo, et le
 * traitement des pixels des silhouettes (sur des images synthétiques dont on
 * connaît chaque pixel). Le rendu réel est prouvé par
 * `bilan-stickers-render.mts`, dans Chromium.
 */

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

const BILAN: BilanFinSeance = {
  seanceTerminee: true,
  dureeMinutes: 68,
  seriesRealisees: 9,
  tonnageKg: 6300,
  tonnagePartiel: false,
  progressions: [],
  seriesEnDouble: 0,
};
const MUSCLES: BilanMusculaire = {
  zones: [
    // Règle définitive du 01/12/2026 : 1 série par série réalisée, principal seul.
    { zone: "pectoraux", tonnageKg: 1440, series: 3 },
    { zone: "dos", tonnageKg: 1260, series: 3 },
    { zone: "mollets", tonnageKg: 0, series: 0 },
  ],
  dominants: ["pectoraux", "dos"],
  critere: "series",
  tonnageNonLocaliseKg: 0,
  seriesNonLocalisees: 0,
  secondairesNonLocalises: 0,
  seriesNonChiffrees: 0,
  partiel: false,
  sources: {
    "fiche-remplacant": 0,
    "fiche-prescrit": 6,
    "etiquette-prescrit": 0,
    "remplacant-sans-fiche": 0,
    "exercice-introuvable": 0,
    "non-renseigne": 0,
  },
};

/* ═══ Format ═══ */

test("F1. 1080 × 1920, couleurs centralisées, orange provisoire signalé", () => {
  assert.equal(LARGEUR_STICKER, 1080);
  assert.equal(HAUTEUR_STICKER, 1920);
  assert.match(COULEURS_STICKER.orange, /^#[0-9A-F]{6}$/i);
  const source = readFileSync(new URL("../../lib/bilan-stickers/modele.ts", import.meta.url), "utf8");
  assert.ok(source.includes("PROVISOIRE"), "le caractère provisoire de l'orange est écrit");
});

test("F2. l'interface reste monochrome : seules les pastilles de couleur en portent", () => {
  // CLAUDE.md : l'interface reste monochrome. Le menu de partage n'affiche de
  // couleur que dans les huit pastilles (style en ligne, tiré de
  // PALETTE_STICKER) — aucune classe de couleur, aucun hexadécimal en dur.
  for (const fichier of ["BilanSeanceStickers.tsx", "BilanSeanceSection.tsx"]) {
    const composant = readFileSync(new URL(`../../components/student/${fichier}`, import.meta.url), "utf8");
    assert.ok(!composant.includes("COULEURS_STICKER"), `${fichier} ne peint pas en orange`);
    assert.ok(!/#[0-9a-f]{6}\b/i.test(composant.replace(/#d4d4d4|#a3a3a3/gi, "")), `${fichier} : hexadécimal en dur`);
    assert.ok(!/\b(text|bg|border|ring)-(orange|red|blue|green|purple|pink|yellow|cyan|sky|violet|rose|amber|lime|teal|emerald|indigo|fuchsia)-\d/.test(composant), `${fichier} : classe de couleur`);
  }
  const stickers = readFileSync(new URL("../../components/student/BilanSeanceStickers.tsx", import.meta.url), "utf8");
  assert.equal((stickers.match(/style=\{\{ backgroundColor: c\.hex \}\}/g) ?? []).length, 1, "une seule source de couleur : la pastille");
});

/* ═══ Palette ═══ */

test("C1. exactement les 8 couleurs demandées, dans l'ordre, orange SETH par défaut", () => {
  assert.deepEqual(
    PALETTE_STICKER.map((c) => [c.nom, c.hex]),
    [
      ["Orange SETH", "#FF6B1A"],
      ["Rouge", "#FF3B30"],
      ["Bleu électrique", "#3478F6"],
      ["Bleu turquoise", "#00B8D9"],
      ["Vert", "#30B566"],
      ["Violet", "#9657E8"],
      ["Rose", "#F04F9B"],
      ["Jaune", "#F5C542"],
    ],
  );
  assert.equal(COULEUR_STICKER_PAR_DEFAUT, "orange-seth");
  assert.equal(hexCouleurSticker(COULEUR_STICKER_PAR_DEFAUT), COULEURS_STICKER.orange);
  assert.equal(new Set(PALETTE_STICKER.map((c) => c.id)).size, 8);
});

test("C2. une valeur mémorisée inconnue ou corrompue retombe sur l'orange SETH", () => {
  assert.equal(estIdCouleurSticker("vert"), true);
  for (const v of [null, undefined, "", "VERT", "#30B566", "{}", 3]) assert.equal(estIdCouleurSticker(v), false, String(v));
  assert.equal(hexCouleurSticker("inconnue"), COULEURS_STICKER.orange);
  assert.equal(hexCouleurSticker("jaune"), "#F5C542");
});

/* ═══ Équivalences : les masses fixées le 30/11/2026 ═══ */

test("E1. les masses sont EXACTEMENT celles fixées par le coach, dans l'ordre croissant", () => {
  const masses = Object.fromEntries(Object.entries(OBJETS_DE_REFERENCE).map(([cle, o]) => [cle, o.masseKg]));
  assert.deepEqual(masses, {
    piano: 300,
    girafe: 1_200,
    voiture: 1_500,
    hippopotame: 1_600,
    elephant: 6_000,
    "t-rex": 8_000,
    camion: 19_000,
    maison: 25_000,
    avion: 42_000,
    baleine: 150_000,
  });
  const ordre = Object.values(OBJETS_DE_REFERENCE).map((o) => o.masseKg);
  assert.deepEqual(ordre, [...ordre].sort((a, b) => a - b));
  assert.ok(OBJETS_DE_REFERENCE.hippopotame.source.includes("borne basse"));
  assert.equal(PALIER_AU_DELA.apresKg, 150_000);
});

test("E2. sous un piano à queue (300 kg) : aucune équivalence", () => {
  assert.equal(choisirEquivalence(299), null);
  assert.equal(choisirEquivalence(null), null);
  assert.equal(choisirEquivalence(0), null);
});

test("E3. chaque palier, à sa masse exacte et juste en dessous", () => {
  const attendus: [number, string][] = [
    [300, "L'équivalent d'un piano à queue"],
    [1_199, "L'équivalent de 3 pianos à queue"],
    [1_200, "L'équivalent d'une girafe adulte"],
    [1_500, "L'équivalent d'une voiture familiale"],
    [1_600, "L'équivalent d'un hippopotame"],
    [5_999, "L'équivalent de 3 hippopotames"],
    [6_300, "L'équivalent d'un éléphant d'Afrique"],
    [8_000, "L'équivalent d'un T-Rex"],
    [16_000, "L'équivalent de 2 T-Rex"],
    [19_000, "L'équivalent d'un camion en prise de masse"],
    [25_000, "L'équivalent de la maison du coach"],
    [42_000, "L'équivalent d'un Airbus A320"],
    [149_999, "L'équivalent de 3 Airbus A320"],
    [150_000, "L'équivalent d'une baleine bleue"],
  ];
  for (const [kg, phrase] of attendus) assert.equal(choisirEquivalence(kg)?.phrase, phrase, `${kg} kg`);
});

test("E4. au-delà de la baleine bleue : la Terre, avec une phrase VRAIE (aucune « équivalence »)", () => {
  const e = choisirEquivalence(150_001);
  assert.deepEqual(e, { illustration: "terre", nombre: null, phrase: "Plus lourd qu'une baleine bleue" });
  assert.ok(!e!.phrase.includes("équivalent"));
});

test("E5. EXHAUSTIF : jamais un objet plus lourd que le tonnage ; jamais de recul en montant", () => {
  let precedente = 0;
  for (let kg = 1; kg <= 1e9; kg = Math.ceil(kg * 1.03)) {
    const e = choisirEquivalence(kg);
    if (!e) {
      assert.ok(kg < 300, `${kg} kg sans équivalence`);
      continue;
    }
    if (e.nombre === null) {
      assert.ok(kg > 150_000 && e.illustration === "terre");
      continue;
    }
    const masse = OBJETS_DE_REFERENCE[e.illustration as keyof typeof OBJETS_DE_REFERENCE].masseKg;
    assert.ok(masse * e.nombre <= kg, `${kg} kg → ${e.phrase}`);
    assert.ok(masse >= precedente, `${kg} kg : objet plus léger que le précédent`);
    precedente = masse;
  }
});

test("E6. la phrase s'accorde (article, élision, pluriel)", () => {
  assert.equal(phraseEquivalence(OBJETS_DE_REFERENCE.maison, 1), "L'équivalent de la maison du coach");
  assert.equal(phraseEquivalence(OBJETS_DE_REFERENCE.maison, 2), "L'équivalent de 2 maisons du coach");
  assert.equal(phraseEquivalence(OBJETS_DE_REFERENCE.voiture, 4), "L'équivalent de 4 voitures familiales");
});

/* ═══ Groupes ↔ zones ═══ */

test("Z1. les 15 groupes sont tous traités : 12 zones, 3 sans zone", () => {
  assert.deepEqual(Object.keys(ZONE_DU_GROUPE).sort(), [...muscleGroupOrder].sort());
  const avecZone = Object.entries(ZONE_DU_GROUPE).filter(([, z]) => z !== null);
  assert.equal(avecZone.length, 12);
  assert.deepEqual(avecZone.map(([, z]) => z).sort(), [...BODY_ZONES].sort());
  for (const [groupe, zone] of avecZone) assert.equal(groupe, zone, "une zone porte le nom de son groupe");
  assert.deepEqual(
    Object.entries(ZONE_DU_GROUPE)
      .filter(([, z]) => z === null)
      .map(([g]) => g)
      .sort(),
    ["autre", "cardio", "full-body"],
  );
});

test("Z2. chacune des 12 zones a au moins un contour dessiné (face ou dos)", () => {
  const dessinees = new Set([...FRONT_ZONES, ...BACK_ZONES].filter((z) => z.paths.length > 0).map((z) => z.zone));
  for (const zone of BODY_ZONES) assert.ok(dessinees.has(zone), `zone sans contour : ${zone}`);
});

test("Z3. le modèle ne colore que les zones RÉELLEMENT sollicitées (séries > 0)", () => {
  const m = construireModeleSticker({ nomSeance: "X", bilan: BILAN, muscles: MUSCLES });
  assert.deepEqual(m.zonesSollicitees, ["pectoraux", "dos"]);
  assert.deepEqual(m.dominants, ["Pectoraux", "Dos"]);
});

/* ═══ Modèle ═══ */

test("M1. nom de séance vide : repli explicite, jamais une chaîne vide", () => {
  assert.equal(construireModeleSticker({ nomSeance: "   ", bilan: BILAN, muscles: MUSCLES }).nomSeance, NOM_SEANCE_PAR_DEFAUT);
  assert.equal(construireModeleSticker({ nomSeance: "  Jambes \n lourdes ", bilan: BILAN, muscles: MUSCLES }).nomSeance, "Jambes lourdes");
});

test("M2. une valeur absente n'a pas de case — aucun zéro fabriqué", () => {
  const m = construireModeleSticker({
    nomSeance: "X",
    bilan: { ...BILAN, dureeMinutes: null, tonnageKg: null },
    muscles: { ...MUSCLES, dominants: [] },
  });
  assert.deepEqual(statistiquesSticker(m, "tonnage"), []);
  assert.deepEqual(statistiquesSticker(m, "anatomie"), []);
  assert.deepEqual(m.dominantsSeries, []);
});

test("M2b. la DURÉE est sur les deux cartes", () => {
  const m = construireModeleSticker({ nomSeance: "X", bilan: BILAN, muscles: MUSCLES });
  for (const type of ["tonnage", "anatomie"] as const) {
    assert.ok(statistiquesSticker(m, type).some((s) => s.libelle === "Durée" && s.valeur === m.duree), type);
  }
  assert.equal(m.duree, "1 h 8 min");
});

test("M5. muscles dominants AVEC leurs séries équivalentes, telles que B2 les a comptées", () => {
  const m = construireModeleSticker({ nomSeance: "X", bilan: BILAN, muscles: MUSCLES });
  assert.deepEqual(m.dominantsSeries, [
    { libelle: "Pectoraux", series: 3 },
    { libelle: "Dos", series: 3 },
  ]);
});

test("M6. AFFICHAGE des séries SANS arrondi : demi-séries et décimales montrées telles quelles", () => {
  // ⚠️ Attendus modifiés le 01/12/2026 (décision du coach : ne plus arrondir).
  // Avant : 7,2 → « 7 », 7,5 → « 8 », 1,4 → « 1 », 0,4 → « < 1 ».
  assert.equal(formaterSeries(12), "12 séries");
  assert.equal(formaterSeries(1), "1 série");
  assert.equal(formaterSeries(1.5), "1,5 série");
  assert.notEqual(formaterSeries(1.5), "2 séries", "1,5 n'est jamais arrondi à 2");
  assert.equal(formaterSeries(2.5), "2,5 séries");
  assert.equal(formaterSeries(7.2), "7,2 séries");
  assert.equal(formaterSeries(7.5), "7,5 séries");
  assert.equal(formaterSeries(7.25), "7,25 séries");
  assert.equal(formaterSeries(0.4), "0,4 série");
  assert.equal(formaterSeries(0), "0 série");
  assert.equal(nombreSeriesAffiche(0.1 + 0.2), "0,3", "pas de bruit flottant affiché");
  assert.equal(nombreSeriesAffiche(6), "6");
  assert.equal(nombreSeriesAffiche(1.5), "1,5");
});

test("M7. un muscle SEULEMENT secondaire n'est ni dans la ligne ni coloré (moteur réel)", () => {
  // Développé militaire (épaules ; triceps) × 3 : triceps secondaire seulement.
  const entries = [1, 2, 3].map((setNumber) => ({
    exerciseId: "e-mil",
    exerciseName: "Développé militaire",
    setNumber,
    loadUsed: "40 kg",
    repsDone: "8",
    rpe: null,
    comment: "",
  }));
  const muscles = construireBilanMusculaire(entries, {
    exercicesSeance: [{ id: "e-mil", name: "Développé militaire", libraryExerciseId: "lib-mil" }],
    fiches: new Map([["lib-mil", { muscleGroup: "épaules", secondaryMuscles: ["triceps"] }]]),
  });
  assert.ok(muscles.zones.some((z) => z.zone === "triceps" && z.tonnageKg > 0), "témoin : le triceps a bien du tonnage");
  const m = construireModeleSticker({ nomSeance: "X", bilan: BILAN, muscles });
  assert.deepEqual(m.dominantsSeries, [{ libelle: "Épaules", series: 3 }]);
  assert.deepEqual(m.zonesSollicitees, ["épaules"]);
  assert.equal(ligneMusclesDominants(m.dominantsSeries), "3 Épaules");
});

test("M3. tonnage partiel : « Tonnage min. » sur la carte musculaire", () => {
  const m = construireModeleSticker({ nomSeance: "X", bilan: { ...BILAN, tonnagePartiel: true }, muscles: MUSCLES });
  assert.equal(statistiquesSticker(m, "anatomie")[0].libelle, "Tonnage min.");
});

test("B6a. ligne compacte : « 5 Dos / 6 Triceps » — nombre d'abord, « / » entre les muscles", () => {
  // ⚠️ Entrées passées de 5,2 / 5,6 (arrondies à 5 / 6) à 5 / 6 entiers :
  // l'affichage n'arrondit plus. Le format attendu est inchangé.
  assert.equal(
    ligneMusclesDominants([
      { libelle: "Dos", series: 5 },
      { libelle: "Triceps", series: 6 },
    ]),
    "5 Dos / 6 Triceps",
  );
  assert.equal(
    ligneMusclesDominants([
      { libelle: "Dos", series: 1.5 },
      { libelle: "Triceps", series: 1 },
    ]),
    "1,5 Dos / 1 Triceps",
    "demi-série conservée dans la ligne",
  );
});

test("B6b. trois muscles, un muscle, aucun : même règle", () => {
  assert.equal(
    ligneMusclesDominants([
      { libelle: "Quadriceps", series: 12 },
      { libelle: "Fessiers", series: 7.2 },
      { libelle: "Ischios", series: 0.4 },
    ]),
    // ⚠️ Attendu modifié le 01/12/2026 : avant « 12 Quadriceps / 7 Fessiers / < 1 Ischios ».
    "12 Quadriceps / 7,2 Fessiers / 0,4 Ischios",
  );
  assert.equal(ligneMusclesDominants([{ libelle: "Dos", series: 1 }]), "1 Dos");
  assert.equal(ligneMusclesDominants([]), "");
});

test("B6c. jamais le mot « série », et EXACTEMENT le nombre de formaterSeries", () => {
  for (let x = 0; x <= 30; x += 0.05) {
    const ligne = ligneMusclesDominants([{ libelle: "Dos", series: x }]);
    assert.ok(!/s[ée]rie/i.test(ligne), ligne);
    assert.ok(formaterSeries(x).startsWith(`${nombreSeriesAffiche(x)} série`), `${x} : ${formaterSeries(x)}`);
  }
});

test("M4. le tonnage se découpe en nombre et unité", () => {
  assert.deepEqual(decouperTonnage("6,3 t"), { nombre: "6,3", unite: "t" });
  assert.deepEqual(decouperTonnage("860 kg"), { nombre: "860", unite: "kg" });
});

/* ═══ Illustrations ═══ */

test("I1. une illustration par objet et pour la Terre, plus la neutre — rien d'autre", () => {
  assert.deepEqual(Object.keys(ILLUSTRATIONS).sort(), [...ILLUSTRATIONS_EQUIVALENCE, "neutre"].sort());
  assert.deepEqual([...Object.keys(OBJETS_DE_REFERENCE), "terre"].sort(), [...ILLUSTRATIONS_EQUIVALENCE].sort());
});

test("I2. tracés valides, dans le repère 240 × 240, blanc ET orange présents", () => {
  for (const [cle, formes] of Object.entries(ILLUSTRATIONS)) {
    assert.ok(formes.some((f) => f.teinte === "blanc") && formes.some((f) => f.teinte === "orange"), cle);
    for (const f of formes) {
      // Commandes ABSOLUES (M L H V Z Q C T) ; seul « a » est relatif, pour les cercles.
      assert.match(f.d, /^[MLHVZQCTa0-9 .\-]+$/, `${cle} : commande inattendue`);
      // Coordonnées absolues dans le repère (les « a » relatifs portent des rayons).
      const absolus = f.d.replace(/a[^MLHVZQCT]*/g, "").match(/-?\d+(\.\d+)?/g)!.map(Number);
      for (const v of absolus) assert.ok(v >= 0 && v <= TAILLE_ILLUSTRATION, `${cle} : ${v} hors du repère`);
    }
  }
});

test("I3. l'aperçu SVG reprend exactement les mêmes tracés", () => {
  const svg = illustrationEnSvg("t-rex", { blanc: "#fff", orange: "#f60" });
  for (const f of ILLUSTRATIONS["t-rex"]) assert.ok(svg.includes(f.d));
});

/* ═══ Logo ═══ */

test("L1. le logo blanc existant est lisible en vecteurs, tout en blanc", () => {
  const svg = readFileSync(new URL(`../../public${URL_LOGO_STICKER}`, import.meta.url), "utf8");
  const logo = extraireLogo(svg);
  assert.equal(logo.chemins.length, 7);
  assert.ok(logo.viewBox.largeur > logo.viewBox.hauteur);
  const remplissages = [...svg.matchAll(/fill:\s*([^;]+);/g)].map((m) => m[1].trim().toLowerCase());
  assert.deepEqual([...new Set(remplissages)], ["#fff"]);
});

test("L2. un logo qui ne s'y prête pas est refusé (pas de dessin partiel)", () => {
  assert.throws(() => extraireLogo("<svg></svg>"), /viewBox/);
  assert.throws(() => extraireLogo('<svg viewBox="0 0 10 10"><rect/><path d="M0 0"/></svg>'), /non prises en charge/);
});

/* ═══ Silhouettes : pixels synthétiques ═══ */

/**
 * Image 9 × 5 : fond #F3F1EF ; un « corps » rouge en x = 2..6, y = 1..3 ; au
 * centre du corps, un pixel CLAIR et peu saturé (tendon) — non connexe au bord.
 */
function imageTest(): PixelsRgba {
  const l = 9;
  const h = 5;
  const d = new Uint8ClampedArray(l * h * 4);
  for (let p = 0; p < l * h; p += 1) d.set([243, 241, 239, 255], p * 4);
  for (let y = 1; y <= 3; y += 1) for (let x = 2; x <= 6; x += 1) d.set([192, 140, 123, 255], (y * l + x) * 4);
  d.set([240, 238, 236, 255], (2 * l + 4) * 4);
  return { largeur: l, hauteur: h, donnees: d };
}
const px = (img: PixelsRgba, x: number, y: number) => [...img.donnees.subarray((y * img.largeur + x) * 4, (y * img.largeur + x) * 4 + 4)];

test("P1. détourage : le fond connexe au bord part, le tendon intérieur RESTE", () => {
  const fond = masqueDuFond(imageTest());
  assert.equal(fond[0], 1);
  assert.equal(fond[2 * 9 + 2], 0, "corps");
  assert.equal(fond[2 * 9 + 4], 0, "tendon intérieur, clair mais enclavé");
});

test("P2. sans zone sollicitée : fond transparent, corps GRIS, aucun orange", () => {
  const sortie = colorerSilhouette(imageTest(), null, { orange: hexEnRgb(COULEURS_STICKER.orange) });
  assert.deepEqual(px(sortie, 0, 0), [0, 0, 0, 0]);
  const corps = px(sortie, 3, 2);
  assert.equal(corps[0], corps[1]);
  assert.equal(corps[1], corps[2]);
  assert.equal(corps[3], 255);
});

test("P3. masque partiel : orange exactement là où il est, gris ailleurs", () => {
  const masque = new Uint8Array(9 * 5);
  masque[2 * 9 + 3] = 255;
  const sortie = colorerSilhouette(imageTest(), masque, { orange: hexEnRgb(COULEURS_STICKER.orange) });
  const orange = px(sortie, 3, 2);
  assert.ok(orange[0] > orange[1] && orange[1] > orange[2] && orange[0] - orange[2] > 100, `orange ${orange}`);
  const voisin = px(sortie, 5, 2);
  assert.equal(voisin[0], voisin[2], "le voisin reste gris");
});

test("P4. le bord de la silhouette est lissé (alpha intermédiaire possible), jamais nul", () => {
  const sortie = colorerSilhouette(imageTest(), null, { orange: [255, 107, 26] });
  const bord = px(sortie, 2, 1);
  assert.ok(bord[3] >= 90 && bord[3] <= 255);
});

test("P6. une zone PROTÉGÉE garde un pixel couleur de fond (le crâne de la vue de dos)", () => {
  // Coin (0, 0) couleur de fond, connexe au bord : protégé, il n'est pas du fond.
  assert.equal(masqueDuFond(imageTest())[0], 1);
  assert.equal(masqueDuFond(imageTest(), [{ cx: 0, cy: 0, rx: 1.5, ry: 1.5 }])[0], 0);
  assert.deepEqual(PROTECTIONS_ANATOMIE.face, []);
  assert.equal(PROTECTIONS_ANATOMIE.dos.length, 1);
});

test("P5. une couleur mal écrite est refusée", () => {
  assert.throws(() => hexEnRgb("orange"));
  assert.deepEqual(hexEnRgb("#FF6B1A"), [255, 107, 26]);
});

console.log(`\n${réussis} réussis, ${échecs} échecs`);
if (échecs > 0) process.exit(1);
