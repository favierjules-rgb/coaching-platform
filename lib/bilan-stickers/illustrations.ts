import type { IllustrationEquivalence } from "@/lib/bilan-stickers/modele";

/**
 * ILLUSTRATIONS DES STICKERS — vecteurs ORIGINAUX, dessinés ici, en code.
 *
 * Aucune image générée, aucun fichier distant, aucun asset tiers : chaque
 * illustration est une liste de chemins SVG (`d`) dans un repère 240 × 240.
 * Le même tracé sert au canvas (`new Path2D(d)`) et à l'aperçu SVG
 * (`illustrationEnSvg`) : une seule source, deux rendus identiques.
 *
 * Style commun : aplats blancs, un accent orange, découpes en `evenodd`
 * (fenêtres, moyeux, cratères) — les découpes laissent voir la carte
 * translucide au lieu d'y poser un noir opaque.
 */

export const TAILLE_ILLUSTRATION = 240;

export type TeinteForme = "blanc" | "orange";

export interface FormeIllustration {
  d: string;
  teinte: TeinteForme;
  /** `evenodd` : les sous-chemins intérieurs deviennent des découpes. */
  evenodd?: boolean;
}

export type CleIllustration = IllustrationEquivalence | "neutre";

/* ═══ Primitives — des nombres arrondis, pour des chemins lisibles ═══ */

const r = (v: number) => Math.round(v * 100) / 100;

function cercle(cx: number, cy: number, rayon: number): string {
  return `M${r(cx - rayon)} ${r(cy)} a${r(rayon)} ${r(rayon)} 0 1 0 ${r(2 * rayon)} 0 a${r(rayon)} ${r(rayon)} 0 1 0 ${r(-2 * rayon)} 0 Z`;
}

function rectangle(x: number, y: number, l: number, h: number): string {
  return `M${r(x)} ${r(y)} H${r(x + l)} V${r(y + h)} H${r(x)} Z`;
}

function polygone(points: readonly (readonly [number, number])[]): string {
  return `M${points.map(([x, y]) => `${r(x)} ${r(y)}`).join(" L")} Z`;
}

/* ═══ Les illustrations ═══ */

const SOL = rectangle(16, 206, 208, 4);

const CAMION: FormeIllustration[] = [
  // Remorque, rainurée.
  {
    teinte: "blanc",
    evenodd: true,
    d: [
      "M22 70 H150 V156 H22 Q14 156 14 148 V78 Q14 70 22 70 Z",
      rectangle(28, 88, 108, 7),
      rectangle(28, 109, 108, 7),
      rectangle(28, 130, 108, 7),
    ].join(" "),
  },
  // Cabine, avec son pare-brise.
  {
    teinte: "orange",
    evenodd: true,
    d: [
      "M158 98 H194 Q203 98 207 106 L222 134 Q225 139 225 145 V164 H158 Z",
      "M168 108 H192 Q196 108 198 112 L209 134 H168 Z",
    ].join(" "),
  },
  { teinte: "blanc", d: rectangle(14, 160, 211, 10) },
  // Roues et moyeux.
  ...[46, 80, 196].map((cx) => ({
    teinte: "blanc" as const,
    evenodd: true,
    d: `${cercle(cx, 182, 18)} ${cercle(cx, 182, 7)}`,
  })),
  { teinte: "blanc", d: SOL },
];

const T_REX: FormeIllustration[] = [
  // Jambe arrière, en retrait : l'accent orange.
  {
    teinte: "orange",
    d: polygone([
      [100, 142],
      [114, 146],
      [124, 186],
      [138, 194],
      [138, 202],
      [102, 202],
      [106, 190],
      [96, 150],
    ]),
  },
  // Silhouette : queue, dos, tête, mâchoire, ventre, jambe avant.
  {
    teinte: "blanc",
    evenodd: true,
    d: [
      polygone([
        [10, 134],
        [56, 108],
        [94, 94],
        [124, 86],
        [152, 80],
        [170, 70],
        [178, 50],
        [214, 46],
        [232, 56],
        [232, 70],
        [206, 72],
        [226, 80],
        [222, 92],
        [186, 92],
        [174, 102],
        [168, 120],
        [152, 136],
        [146, 150],
        [152, 188],
        [170, 196],
        [170, 202],
        [128, 202],
        [134, 190],
        [124, 152],
        [104, 140],
        [60, 130],
      ]),
      cercle(202, 58, 4),
    ].join(" "),
  },
  // Le petit bras.
  {
    teinte: "blanc",
    d: polygone([
      [168, 110],
      [186, 116],
      [190, 126],
      [183, 123],
      [181, 128],
      [176, 121],
      [166, 120],
    ]),
  },
  { teinte: "blanc", d: SOL },
];

const PIANO: FormeIllustration[] = [
  // Couvercle levé.
  { teinte: "orange", d: polygone([[40, 96], [150, 40], [158, 48], [64, 98]]) },
  // Caisse, vue de profil, avec sa courbe.
  { teinte: "blanc", d: "M30 98 H150 C176 98 198 106 208 124 C214 136 204 144 188 144 H30 Z" },
  { teinte: "blanc", d: `${rectangle(40, 144, 10, 58)} ${rectangle(178, 144, 10, 58)}` },
  // Lyre et pédales.
  { teinte: "blanc", d: `${rectangle(104, 144, 8, 40)} ${rectangle(94, 184, 28, 6)}` },
  { teinte: "blanc", d: SOL },
];

const VOITURE: FormeIllustration[] = [
  // Carrosserie, vitres découpées.
  {
    teinte: "orange",
    evenodd: true,
    d: [
      "M18 170 V150 Q18 140 30 138 L64 132 L88 104 Q94 98 104 98 H170 Q180 98 188 106 L210 132 Q222 136 222 150 V170 Z",
      polygone([[98, 108], [128, 108], [128, 130], [80, 130]]),
      "M136 108 H170 Q176 108 180 113 L194 130 H136 Z",
    ].join(" "),
  },
  ...[64, 178].map((cx) => ({ teinte: "blanc" as const, evenodd: true, d: `${cercle(cx, 174, 20)} ${cercle(cx, 174, 8)}` })),
  { teinte: "blanc", d: SOL },
];

const GIRAFE: FormeIllustration[] = [
  // Corps et cou se chevauchent : deux formes distinctes, sinon la règle
  // evenodd les découperait l'une dans l'autre.
  { teinte: "blanc", d: polygone([[54, 112], [146, 104], [156, 118], [150, 150], [60, 152], [48, 136]]) },
  { teinte: "blanc", d: polygone([[134, 114], [168, 36], [184, 40], [156, 122]]) },
  {
    teinte: "blanc",
    evenodd: true,
    d: `${polygone([[164, 30], [194, 32], [210, 42], [208, 52], [186, 54], [170, 48]])} ${cercle(190, 40, 2.6)}`,
  },
  { teinte: "blanc", d: `${rectangle(171, 16, 4, 16)} ${rectangle(180, 16, 4, 16)}` },
  { teinte: "blanc", d: [62, 80, 128, 144].map((x) => rectangle(x, 148, 8, 58)).join(" ") },
  { teinte: "blanc", d: polygone([[50, 118], [54, 120], [44, 156], [40, 154]]) },
  // Les taches : l'accent orange.
  { teinte: "orange", d: [cercle(80, 128, 8), cercle(106, 122, 9), cercle(130, 134, 7), cercle(160, 82, 4.5), cercle(170, 60, 3.5), cercle(150, 102, 4)].join(" ") },
  { teinte: "blanc", d: SOL },
];

const HIPPOPOTAME: FormeIllustration[] = [
  {
    teinte: "blanc",
    evenodd: true,
    d: [
      "M34 150 Q28 104 84 98 L150 96 Q176 92 192 104 Q214 108 222 124 Q226 140 210 146 L192 146 Q186 152 176 152 L176 194 H154 L150 160 H92 L88 194 H66 L62 160 Q38 160 34 150 Z",
      cercle(194, 112, 4),
      rectangle(200, 132, 18, 3),
    ].join(" "),
  },
  { teinte: "orange", d: `${cercle(176, 96, 6)} ${cercle(188, 96, 5)}` },
  // L'eau.
  { teinte: "orange", d: "M16 200 Q36 192 56 200 T96 200 T136 200 T176 200 T216 200 L224 200 V208 H16 Z" },
];

const ELEPHANT: FormeIllustration[] = [
  {
    teinte: "blanc",
    evenodd: true,
    d: [
      "M28 112 Q32 72 92 70 L150 72 Q180 70 194 88 Q208 100 208 124 L208 160 Q212 182 224 190 L216 198 Q196 188 192 162 L188 142 L176 148 L176 204 H152 L150 150 H96 L94 204 H70 L66 148 Q38 144 28 112 Z",
      cercle(196, 100, 3.5),
    ].join(" "),
  },
  { teinte: "blanc", d: polygone([[28, 108], [32, 110], [20, 146], [16, 144]]) },
  // L'oreille : l'accent orange.
  { teinte: "orange", d: "M146 80 Q178 72 184 100 Q186 130 160 136 Q142 126 144 102 Z" },
  { teinte: "blanc", d: SOL },
];

const MAISON: FormeIllustration[] = [
  { teinte: "blanc", d: rectangle(152, 56, 18, 40) },
  { teinte: "orange", d: polygone([[32, 116], [120, 44], [208, 116], [196, 124], [120, 62], [44, 124]]) },
  {
    teinte: "blanc",
    evenodd: true,
    d: [
      polygone([[52, 120], [120, 66], [188, 120], [188, 206], [52, 206]]),
      rectangle(106, 150, 28, 56),
      rectangle(64, 134, 28, 24),
      rectangle(148, 134, 28, 24),
    ].join(" "),
  },
  { teinte: "blanc", d: SOL },
];

const AVION: FormeIllustration[] = [
  // Dérive.
  { teinte: "orange", d: polygone([[20, 108], [8, 62], [28, 62], [56, 108]]) },
  // Fuselage, hublots et cockpit découpés.
  {
    teinte: "blanc",
    evenodd: true,
    d: [
      "M12 120 Q12 108 30 106 L190 104 Q216 104 230 118 Q216 132 190 132 L30 132 Q12 132 12 120 Z",
      ...Array.from({ length: 12 }, (_, i) => cercle(54 + i * 11, 115, 2.6)),
      polygone([[204, 109], [218, 114], [212, 117], [200, 114]]),
    ].join(" "),
  },
  // Aile et réacteur.
  { teinte: "blanc", d: polygone([[96, 126], [150, 126], [112, 172], [92, 172]]) },
  { teinte: "orange", d: "M100 138 H136 Q142 138 142 145 Q142 152 136 152 H100 Z" },
];

const BALEINE: FormeIllustration[] = [
  // Le souffle.
  { teinte: "orange", d: `${cercle(46, 74, 4.5)} ${cercle(56, 62, 3.5)} ${cercle(38, 62, 3.5)} ${cercle(47, 52, 3)}` },
  {
    teinte: "blanc",
    evenodd: true,
    d: [
      "M12 122 Q18 92 70 90 L170 100 Q196 104 208 116 L226 96 L234 102 L222 124 L234 146 L226 152 L208 132 Q190 142 160 142 L60 144 Q18 144 12 122 Z",
      cercle(40, 116, 3),
    ].join(" "),
  },
  { teinte: "blanc", d: polygone([[72, 140], [96, 142], [80, 166]]) },
  // Les sillons de la gorge.
  { teinte: "orange", d: "M24 128 Q40 140 70 141 L112 140 L112 134 L70 135 Q46 134 30 124 Z" },
];

const TERRE: FormeIllustration[] = [
  { teinte: "blanc", d: cercle(120, 120, 74) },
  {
    teinte: "orange",
    d: [
      "M82 68 Q100 60 108 76 Q104 92 112 104 Q100 112 104 132 Q98 150 90 162 Q80 142 78 122 Q68 104 72 88 Z",
      "M132 68 Q152 62 162 76 Q152 84 158 92 Q172 98 170 118 Q164 138 150 152 Q140 140 140 120 Q130 110 134 96 Q126 84 132 68 Z",
      "M168 134 Q180 128 184 142 Q176 152 166 146 Z",
    ].join(" "),
  },
  { teinte: "blanc", d: `${cercle(28, 40, 3)} ${cercle(214, 36, 2.5)} ${cercle(216, 204, 3)} ${cercle(24, 196, 2)}` },
];

/** Illustration NEUTRE — un disque de fonte : aucune équivalence affirmée. */
const NEUTRE: FormeIllustration[] = [
  {
    teinte: "blanc",
    evenodd: true,
    d: [cercle(120, 120, 98), cercle(120, 120, 80), cercle(120, 120, 70)].join(" "),
  },
  { teinte: "orange", evenodd: true, d: `${cercle(120, 120, 30)} ${cercle(120, 120, 13)}` },
];

export const ILLUSTRATIONS = {
  piano: PIANO,
  girafe: GIRAFE,
  voiture: VOITURE,
  hippopotame: HIPPOPOTAME,
  elephant: ELEPHANT,
  "t-rex": T_REX,
  camion: CAMION,
  maison: MAISON,
  avion: AVION,
  baleine: BALEINE,
  terre: TERRE,
  neutre: NEUTRE,
} as const satisfies Record<CleIllustration, readonly FormeIllustration[]>;

/** La même illustration, en SVG autonome — pour les aperçus et la galerie de contrôle. */
export function illustrationEnSvg(cle: CleIllustration, couleurs: Record<TeinteForme, string>): string {
  const formes = ILLUSTRATIONS[cle]
    .map((f) => `<path d="${f.d}" fill="${couleurs[f.teinte]}"${f.evenodd ? ' fill-rule="evenodd"' : ""}/>`)
    .join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${TAILLE_ILLUSTRATION} ${TAILLE_ILLUSTRATION}">${formes}</svg>`;
}
