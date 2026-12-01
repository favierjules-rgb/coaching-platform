import { PROTECTIONS_ANATOMIE, colorerSilhouette, hexEnRgb, type EllipseProtegee, type PixelsRgba } from "@/lib/bilan-stickers/anatomie";
import { ILLUSTRATIONS, TAILLE_ILLUSTRATION, type CleIllustration } from "@/lib/bilan-stickers/illustrations";
import { URL_LOGO_STICKER, extraireLogo, type LogoVectoriel } from "@/lib/bilan-stickers/logo";
import {
  COULEURS_STICKER,
  DESIGN_STICKER_PAR_DEFAUT,
  HAUTEUR_STICKER,
  LARGEUR_STICKER,
  decouperTonnage,
  SEPARATEUR_MUSCLES,
  ligneMusclesDominants,
  segmentsMuscles,
  statistiquesSticker,
  type DesignSticker,
  type ModeleSticker,
  type StatistiqueSticker,
  type TypeSticker,
} from "@/lib/bilan-stickers/modele";
import type { BodyZone } from "@/lib/muscle-heatmap";
import { ANATOMY_ASSETS, ANATOMY_SIZES, BACK_ZONES, FRONT_ZONES, type ZonePaths } from "@/lib/muscle-overlays";

/**
 * RENDU DES STICKERS — Canvas 2D natif, côté navigateur, aucune dépendance.
 *
 * Choix mesuré : le dépôt dessine déjà en Canvas 2D natif et produit des
 * fichiers par `canvas.toBlob` (lib/nutrition/recipe-image-optimizer.ts,
 * lib/coach-reply-video-capture.ts). Aucune bibliothèque d'image n'est
 * installée et aucune n'est ajoutée. Le PNG naît dans le navigateur de
 * l'élève : rien n'est envoyé ni stocké nulle part.
 *
 * Ce fichier ne lit que le MODÈLE (`modele.ts`) : aucun calcul métier ici.
 * Chaque texte dessiné est consigné dans un rapport, que les tests lisent
 * pour prouver qu'aucun ne déborde de la carte.
 */

/* ═══ Gabarit — 1080 × 1920 ═══ */

const CARTE_X = 72;
const CARTE_L = LARGEUR_STICKER - 2 * CARTE_X;
const MARGE = 64;
const RAYON = 56;
const CONTENU_L = CARTE_L - 2 * MARGE;
const HAUTEUR_LOGO = 54;
const TAILLE_ILLUSTRATION_RENDUE = 300;
const HAUTEUR_FIGURES = 720;
const HAUTEUR_TONNAGE = 226;

/* ═══ Ressources ═══ */

export interface FamillesPolices {
  /** Titres et chiffres — Barlow Condensed dans l'app. */
  titre: string;
  /** Libellés — DM Sans dans l'app. */
  texte: string;
}

export interface RessourcesSticker {
  polices: FamillesPolices;
  /**
   * Couleur d'accent des deux PNG (« #RRGGBB »), choisie dans
   * `PALETTE_STICKER`. Absente : l'orange SETH validé. Elle remplace TOUT
   * l'orange — surtitre, unité, équivalence, illustration, muscles
   * sollicités, pastille de légende — et rien d'autre : blanc, gris et carte
   * ne bougent pas.
   */
  accent?: string;
  /** Absent : « carte », le design d'origine. */
  design?: DesignSticker;
  urlLogo?: string;
  urlsAnatomie?: { front: string; back: string };
}

/**
 * Les familles réellement chargées par `next/font` : leur nom est généré au
 * build (« __Barlow_Condensed_xxxx »), il se lit donc dans les variables CSS
 * posées sur <html> (app/layout.tsx), jamais en dur.
 */
export function famillesPolicesDeLaPage(): FamillesPolices {
  const style = getComputedStyle(document.documentElement);
  const titre = style.getPropertyValue("--font-barlow").trim();
  const texte = style.getPropertyValue("--font-dm-sans").trim();
  return { titre: titre || "sans-serif", texte: texte || "sans-serif" };
}

const GRAISSES_TITRE = [700, 800] as const;
const GRAISSES_TEXTE = [500, 700] as const;

function premiereFamille(liste: string): string {
  return liste.split(",")[0].trim().replace(/^['"]|['"]$/g, "");
}

/**
 * Charge les graisses utilisées, attend `document.fonts.ready`, puis VÉRIFIE
 * qu'une police de la famille demandée est réellement chargée.
 *
 * ⚠️ `document.fonts.check()` ne suffit pas : il rend `true` pour une famille
 * qui n'existe pas (rien à charger). On cherche donc la FontFace elle-même.
 */
export async function chargerPolices(polices: FamillesPolices): Promise<{ titre: boolean; texte: boolean }> {
  await Promise.all([
    ...GRAISSES_TITRE.map((g) => document.fonts.load(`${g} 64px ${polices.titre}`, "SETH 0123456789")),
    ...GRAISSES_TEXTE.map((g) => document.fonts.load(`${g} 32px ${polices.texte}`, "Durée séance")),
  ]);
  await document.fonts.ready;
  const chargee = (liste: string) => {
    const famille = premiereFamille(liste);
    for (const face of document.fonts) {
      if (face.family.replace(/^['"]|['"]$/g, "") === famille && face.status === "loaded") return true;
    }
    return false;
  };
  return { titre: chargee(polices.titre), texte: chargee(polices.texte) };
}

async function chargerImage(url: string): Promise<HTMLImageElement> {
  const image = new Image();
  image.decoding = "async";
  image.src = url;
  await image.decode();
  return image;
}

let logoEnCache: Promise<LogoVectoriel> | null = null;
async function chargerLogo(url: string): Promise<LogoVectoriel> {
  if (url !== URL_LOGO_STICKER) return extraireLogo(await (await fetch(url)).text());
  logoEnCache ??= fetch(url)
    .then((r) => {
      if (!r.ok) throw new Error(`Logo SETH : HTTP ${r.status}`);
      return r.text();
    })
    .then(extraireLogo)
    .catch((erreur) => {
      logoEnCache = null;
      throw erreur;
    });
  return logoEnCache;
}

/* ═══ Rapport — ce que les tests vérifient ═══ */

export interface Rectangle {
  x: number;
  y: number;
  l: number;
  h: number;
}

export interface TexteRendu extends Rectangle {
  role: string;
  texte: string;
  taille: number;
}

export interface RapportRendu {
  type: TypeSticker;
  /** L'accent effectivement utilisé pour ce rendu. */
  accent: string;
  design: DesignSticker;
  /** Le gabarit de la carte — en « transparent », rien n'y est peint. */
  carte: Rectangle;
  textes: TexteRendu[];
  logo: Rectangle;
  illustration: (Rectangle & { cle: CleIllustration }) | null;
  figures: (Rectangle & { vue: "face" | "dos"; zonesColorees: BodyZone[] })[];
  polices: { titre: boolean; texte: boolean };
}

/* ═══ Texte ═══ */

type Ctx = CanvasRenderingContext2D;

function police(ctx: Ctx, graisse: number, taille: number, famille: string) {
  ctx.font = `${graisse} ${taille}px ${famille}`;
}

/** Largeur d'un texte espacé lettre à lettre (l'espacement n'est pas fiable partout en canvas). */
function largeurEspacee(ctx: Ctx, texte: string, espacement: number): number {
  const lettres = [...texte];
  return lettres.reduce((s, c) => s + ctx.measureText(c).width, 0) + espacement * Math.max(0, lettres.length - 1);
}

/**
 * Le plus grand corps qui tient dans `largeurMax`, entre `tailleMax` et
 * `tailleMin` ; au plancher, le texte est raccourci avec « … ». Jamais de
 * débordement.
 */
function ajuster(
  ctx: Ctx,
  texte: string,
  graisse: number,
  famille: string,
  tailleMax: number,
  tailleMin: number,
  largeurMax: number,
  espacementEm = 0,
): { texte: string; taille: number; largeur: number } {
  for (let taille = tailleMax; taille >= tailleMin; taille -= 2) {
    police(ctx, graisse, taille, famille);
    const largeur = largeurEspacee(ctx, texte, espacementEm * taille);
    if (largeur <= largeurMax) return { texte, taille, largeur };
  }
  police(ctx, graisse, tailleMin, famille);
  let court = [...texte];
  const esp = espacementEm * tailleMin;
  while (court.length > 1 && largeurEspacee(ctx, `${court.join("").trimEnd()}…`, esp) > largeurMax) court = court.slice(0, -1);
  const final = `${court.join("").trimEnd()}…`;
  return { texte: final, taille: tailleMin, largeur: largeurEspacee(ctx, final, esp) };
}

interface OptionsTexte {
  role: string;
  graisse: number;
  famille: string;
  tailleMax: number;
  tailleMin?: number;
  largeurMax: number;
  couleur: string;
  espacementEm?: number;
  alignement?: "gauche" | "centre" | "droite";
}

/** Dessine une ligne (ligne de base = `y + taille × 0,8`) et la consigne au rapport. */
function texte(ctx: Ctx, rapport: RapportRendu, contenu: string, x: number, y: number, o: OptionsTexte): TexteRendu {
  const esp = o.espacementEm ?? 0;
  const a = ajuster(ctx, contenu, o.graisse, o.famille, o.tailleMax, o.tailleMin ?? o.tailleMax, o.largeurMax, esp);
  const depart = o.alignement === "centre" ? x - a.largeur / 2 : o.alignement === "droite" ? x - a.largeur : x;
  ctx.fillStyle = o.couleur;
  ctx.textBaseline = "alphabetic";
  ctx.textAlign = "left";
  const base = y + a.taille * 0.8;
  if (esp === 0) {
    ctx.fillText(a.texte, depart, base);
  } else {
    let curseur = depart;
    for (const c of a.texte) {
      ctx.fillText(c, curseur, base);
      curseur += ctx.measureText(c).width + esp * a.taille;
    }
  }
  const rendu = { role: o.role, texte: a.texte, taille: a.taille, x: depart, y, l: a.largeur, h: a.taille };
  rapport.textes.push(rendu);
  return rendu;
}

/* ═══ Éléments ═══ */

function cheminCarte(ctx: Ctx, c: Rectangle) {
  const { x, y, l, h } = c;
  ctx.beginPath();
  ctx.moveTo(x + RAYON, y);
  ctx.arcTo(x + l, y, x + l, y + h, RAYON);
  ctx.arcTo(x + l, y + h, x, y + h, RAYON);
  ctx.arcTo(x, y + h, x, y, RAYON);
  ctx.arcTo(x, y, x + l, y, RAYON);
  ctx.closePath();
}

function dessinerCarte(ctx: Ctx, rapport: RapportRendu, carte: Rectangle) {
  rapport.carte = carte;
  // Design « transparent » : le gabarit sert à placer le contenu, mais aucun
  // panneau ni liseré n'est peint.
  if (rapport.design === "transparent") return;
  cheminCarte(ctx, carte);
  ctx.fillStyle = COULEURS_STICKER.carte;
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = COULEURS_STICKER.lisere;
  ctx.stroke();
}

function dessinerLogo(ctx: Ctx, logo: LogoVectoriel, x: number, y: number, hauteur: number): Rectangle {
  const echelle = hauteur / logo.viewBox.hauteur;
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(echelle, echelle);
  ctx.translate(-logo.viewBox.x, -logo.viewBox.y);
  ctx.fillStyle = COULEURS_STICKER.blanc;
  for (const d of logo.chemins) ctx.fill(new Path2D(d));
  ctx.restore();
  return { x, y, l: logo.viewBox.largeur * echelle, h: hauteur };
}

function dessinerIllustration(ctx: Ctx, cle: CleIllustration, x: number, y: number, taille: number, accent: string) {
  const echelle = taille / TAILLE_ILLUSTRATION;
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(echelle, echelle);
  for (const forme of ILLUSTRATIONS[cle]) {
    ctx.fillStyle = forme.teinte === "orange" ? accent : COULEURS_STICKER.blanc;
    ctx.fill(new Path2D(forme.d), forme.evenodd ? "evenodd" : "nonzero");
  }
  ctx.restore();
}

function nouveauCanvas(l: number, h: number): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = l;
  c.height = h;
  return c;
}

function contexte2d(canvas: HTMLCanvasElement, lecturesFrequentes = false): Ctx {
  const ctx = canvas.getContext("2d", { willReadFrequently: lecturesFrequentes });
  if (!ctx) throw new Error("Canvas 2D indisponible dans ce navigateur");
  return ctx;
}

/**
 * Une silhouette, traitée : détourée, grise, zones sollicitées en orange.
 * Seules les zones listées par le modèle sont tracées dans le masque : une
 * zone absente reste grise, quoi qu'il arrive.
 */
async function silhouette(
  url: string,
  taille: { width: number; height: number },
  zones: readonly ZonePaths[],
  sollicitees: ReadonlySet<BodyZone>,
  protections: readonly EllipseProtegee[],
  accent: string,
): Promise<{ canvas: HTMLCanvasElement; zonesColorees: BodyZone[] }> {
  const image = await chargerImage(url);
  const { width: l, height: h } = taille;

  const lecture = contexte2d(nouveauCanvas(l, h), true);
  lecture.drawImage(image, 0, 0, l, h);
  const source: PixelsRgba = { largeur: l, hauteur: h, donnees: lecture.getImageData(0, 0, l, h).data };

  const zonesColorees = zones.filter((z) => sollicitees.has(z.zone));
  let masque: Uint8Array | null = null;
  if (zonesColorees.length > 0) {
    const m = contexte2d(nouveauCanvas(l, h), true);
    m.fillStyle = "#fff";
    for (const zone of zonesColorees) for (const d of zone.paths) m.fill(new Path2D(d));
    const alpha = m.getImageData(0, 0, l, h).data;
    masque = new Uint8Array(l * h);
    for (let p = 0; p < l * h; p += 1) masque[p] = alpha[p * 4 + 3];
  }

  const traitee = colorerSilhouette(source, masque, { orange: hexEnRgb(accent) }, protections);
  const sortie = nouveauCanvas(l, h);
  const image2 = contexte2d(sortie).createImageData(l, h);
  image2.data.set(traitee.donnees);
  contexte2d(sortie).putImageData(image2, 0, 0);
  return { canvas: sortie, zonesColorees: [...new Set(zonesColorees.map((z) => z.zone))] };
}

/* ═══ Blocs communs ═══ */

const ESPACEMENT_LIBELLE = 0.14;

function entete(ctx: Ctx, rapport: RapportRendu, logo: LogoVectoriel, polices: FamillesPolices, y: number): number {
  const x = CARTE_X + MARGE;
  rapport.logo = dessinerLogo(ctx, logo, x, y, HAUTEUR_LOGO);
  texte(ctx, rapport, "BILAN DE SÉANCE", CARTE_X + CARTE_L - MARGE, y + (HAUTEUR_LOGO - 22) / 2, {
    role: "surtitre",
    graisse: 700,
    famille: polices.texte,
    tailleMax: 22,
    largeurMax: CONTENU_L - rapport.logo.l - 32,
    couleur: rapport.accent,
    espacementEm: ESPACEMENT_LIBELLE,
    alignement: "droite",
  });
  return y + HAUTEUR_LOGO;
}

function titreSeance(ctx: Ctx, rapport: RapportRendu, modele: ModeleSticker, polices: FamillesPolices, y: number): number {
  const t = texte(ctx, rapport, modele.nomSeance.toLocaleUpperCase("fr-FR"), CARTE_X + MARGE, y, {
    role: "nom-seance",
    graisse: 800,
    famille: polices.titre,
    tailleMax: 76,
    tailleMin: 48,
    largeurMax: CONTENU_L,
    couleur: COULEURS_STICKER.blanc,
  });
  // Hauteur RÉSERVÉE (76), même si le nom a dû rétrécir : la hauteur de carte
  // est calculée d'avance, elle ne doit pas dépendre de la longueur du nom.
  return y + Math.max(t.h, 76);
}

const HAUTEUR_STATS = 26 + 14 + 56;

function ligneStatistiques(ctx: Ctx, rapport: RapportRendu, stats: StatistiqueSticker[], polices: FamillesPolices, y: number): number {
  if (stats.length === 0) return y;
  const colonne = CONTENU_L / stats.length;
  stats.forEach((stat, i) => {
    const x = CARTE_X + MARGE + i * colonne;
    const largeur = colonne - (i < stats.length - 1 ? 32 : 0);
    texte(ctx, rapport, stat.libelle.toLocaleUpperCase("fr-FR"), x, y, {
      role: `stat-libelle-${i}`,
      graisse: 500,
      famille: polices.texte,
      tailleMax: 24,
      tailleMin: 18,
      largeurMax: largeur,
      couleur: COULEURS_STICKER.blancAttenue,
      espacementEm: ESPACEMENT_LIBELLE,
    });
    texte(ctx, rapport, stat.valeur, x, y + 26 + 14, {
      role: `stat-valeur-${i}`,
      graisse: 700,
      famille: polices.titre,
      tailleMax: 56,
      tailleMin: 32,
      largeurMax: largeur,
      couleur: COULEURS_STICKER.blanc,
    });
  });
  return y + HAUTEUR_STATS;
}

/*
 * Muscles dominants — UNE ligne compacte : « 5 Dos / 6 Triceps » (B6).
 * Nombres et noms en blanc, séparateurs en blanc atténué : aucune couleur
 * d'accent ici.
 */
const HAUTEUR_LIGNE_MUSCLES = 52;
const TAILLE_MUSCLES_MAX = 52;
const TAILLE_MUSCLES_MIN = 30;

function hauteurMuscles(modele: ModeleSticker): number {
  return modele.dominantsSeries.length === 0 ? 0 : 24 + 18 + HAUTEUR_LIGNE_MUSCLES;
}

function blocMuscles(ctx: Ctx, rapport: RapportRendu, modele: ModeleSticker, polices: FamillesPolices, y: number): number {
  const n = modele.dominantsSeries.length;
  if (n === 0) return y;
  const x = CARTE_X + MARGE;
  texte(ctx, rapport, n > 1 ? "MUSCLES DOMINANTS" : "MUSCLE DOMINANT", x, y, {
    role: "muscles-libelle",
    graisse: 500,
    famille: polices.texte,
    tailleMax: 24,
    largeurMax: CONTENU_L,
    couleur: COULEURS_STICKER.blancAttenue,
    espacementEm: ESPACEMENT_LIBELLE,
  });

  const ligne = y + 24 + 18;
  const segments = segmentsMuscles(modele.dominantsSeries);
  // Morceaux dessinés dans l'ordre : nombre, espace, nom, séparateur…
  const morceaux = segments.flatMap((seg, i) => [
    { texte: seg.nombre, graisse: 800, couleur: COULEURS_STICKER.blanc },
    { texte: ` ${seg.nom}`, graisse: 700, couleur: COULEURS_STICKER.blanc },
    ...(i < segments.length - 1 ? [{ texte: SEPARATEUR_MUSCLES, graisse: 500, couleur: COULEURS_STICKER.blancAttenue }] : []),
  ]);
  const largeurA = (taille: number) =>
    morceaux.reduce((somme, m) => {
      police(ctx, m.graisse, taille, polices.titre);
      return somme + ctx.measureText(m.texte).width;
    }, 0);

  let taille = TAILLE_MUSCLES_MAX;
  while (taille > TAILLE_MUSCLES_MIN && largeurA(taille) > CONTENU_L) taille -= 2;

  if (largeurA(taille) > CONTENU_L) {
    // Même au plus petit corps, la ligne ne tient pas (noms très longs) :
    // une seule couleur, raccourcie par « … » — jamais de débordement.
    texte(ctx, rapport, ligneMusclesDominants(modele.dominantsSeries), x, ligne, {
      role: "muscles-ligne",
      graisse: 700,
      famille: polices.titre,
      tailleMax: TAILLE_MUSCLES_MIN,
      largeurMax: CONTENU_L,
      couleur: COULEURS_STICKER.blanc,
    });
    return y + hauteurMuscles(modele);
  }

  // Ligne de base commune : tous les morceaux sont alignés horizontalement.
  const base = ligne + taille * 0.8 + (HAUTEUR_LIGNE_MUSCLES - taille) / 2;
  ctx.textBaseline = "alphabetic";
  ctx.textAlign = "left";
  let curseur = x;
  for (const m of morceaux) {
    police(ctx, m.graisse, taille, polices.titre);
    ctx.fillStyle = m.couleur;
    ctx.fillText(m.texte, curseur, base);
    curseur += ctx.measureText(m.texte).width;
  }
  rapport.textes.push({
    role: "muscles-ligne",
    texte: ligneMusclesDominants(modele.dominantsSeries),
    taille,
    x,
    y: ligne + (HAUTEUR_LIGNE_MUSCLES - taille) / 2,
    l: curseur - x,
    h: taille,
  });
  return y + hauteurMuscles(modele);
}

function separateur(ctx: Ctx, y: number) {
  ctx.fillStyle = "rgba(255, 255, 255, 0.14)";
  ctx.fillRect(CARTE_X + MARGE, y, CONTENU_L, 2);
}

/* ═══ Les deux cartes ═══ */

const HAUT_ENTETE = HAUTEUR_LOGO + 40 + 76;

function hauteurCarteTonnage(modele: ModeleSticker): number {
  const stats = statistiquesSticker(modele, "tonnage").length > 0;
  const muscles = modele.dominantsSeries.length > 0;
  return (
    MARGE +
    HAUT_ENTETE +
    48 +
    TAILLE_ILLUSTRATION_RENDUE +
    36 +
    (modele.tonnage ? HAUTEUR_TONNAGE : 64) +
    18 +
    28 +
    (modele.equivalence ? 16 + 44 : 0) +
    (stats || muscles ? 52 + 2 + 40 : 0) +
    (stats ? HAUTEUR_STATS : 0) +
    (stats && muscles ? 40 : 0) +
    (muscles ? hauteurMuscles(modele) : 0) +
    MARGE
  );
}

function dessinerTonnage(ctx: Ctx, rapport: RapportRendu, modele: ModeleSticker, logo: LogoVectoriel, polices: FamillesPolices) {
  const h = hauteurCarteTonnage(modele);
  const carte = { x: CARTE_X, y: Math.round((HAUTEUR_STICKER - h) / 2), l: CARTE_L, h };
  dessinerCarte(ctx, rapport, carte);

  let y = entete(ctx, rapport, logo, polices, carte.y + MARGE) + 40;
  y = titreSeance(ctx, rapport, modele, polices, y) + 48;

  const cle: CleIllustration = modele.equivalence?.illustration ?? "neutre";
  const xIll = CARTE_X + (CARTE_L - TAILLE_ILLUSTRATION_RENDUE) / 2;
  dessinerIllustration(ctx, cle, xIll, y, TAILLE_ILLUSTRATION_RENDUE, rapport.accent);
  rapport.illustration = { cle, x: xIll, y, l: TAILLE_ILLUSTRATION_RENDUE, h: TAILLE_ILLUSTRATION_RENDUE };
  y += TAILLE_ILLUSTRATION_RENDUE + 36;

  const centre = CARTE_X + CARTE_L / 2;
  if (modele.tonnage) {
    // Le chiffre en blanc, l'unité en orange — mesurés ensemble pour rester centrés.
    const { nombre, unite } = decouperTonnage(modele.tonnage);
    police(ctx, 800, 240, polices.titre);
    let tailleNombre = 240;
    const largeurTotale = (t: number) => {
      police(ctx, 800, t, polices.titre);
      const ln = ctx.measureText(nombre).width;
      police(ctx, 800, Math.round(t * 0.5), polices.titre);
      return ln + 18 + ctx.measureText(unite).width;
    };
    while (tailleNombre > 120 && largeurTotale(tailleNombre) > CONTENU_L) tailleNombre -= 4;
    const total = largeurTotale(tailleNombre);
    const x0 = centre - total / 2;
    police(ctx, 800, tailleNombre, polices.titre);
    const ln = ctx.measureText(nombre).width;
    // La boîte du chiffre : ligne de base à 180 px, la virgule descend
    // en dessous — mesuré sur le premier aperçu, elle touchait la légende.
    const base = y + 180;
    ctx.fillStyle = COULEURS_STICKER.blanc;
    ctx.fillText(nombre, x0, base);
    police(ctx, 800, Math.round(tailleNombre * 0.5), polices.titre);
    ctx.fillStyle = rapport.accent;
    ctx.fillText(unite, x0 + ln + 18, base);
    rapport.textes.push({ role: "tonnage", texte: modele.tonnage, taille: tailleNombre, x: x0, y, l: total, h: HAUTEUR_TONNAGE });
    y += HAUTEUR_TONNAGE;
  } else {
    texte(ctx, rapport, "Tonnage non chiffrable", centre, y, {
      role: "tonnage",
      graisse: 700,
      famille: polices.titre,
      tailleMax: 64,
      tailleMin: 40,
      largeurMax: CONTENU_L,
      couleur: COULEURS_STICKER.blanc,
      alignement: "centre",
    });
    y += 64;
  }
  y += 18;
  texte(ctx, rapport, modele.tonnage && modele.tonnagePartiel ? "TOTAL MINIMUM SOULEVÉ" : modele.tonnage ? "SOULEVÉ PENDANT LA SÉANCE" : "SÉANCE AU POIDS DU CORPS OU SANS CHARGE", centre, y, {
    role: "legende-tonnage",
    graisse: 500,
    famille: polices.texte,
    tailleMax: 26,
    tailleMin: 18,
    largeurMax: CONTENU_L,
    couleur: COULEURS_STICKER.blancAttenue,
    espacementEm: ESPACEMENT_LIBELLE,
    alignement: "centre",
  });
  y += 28;

  // « Soulevé pendant la séance » … « l'équivalent d'un T-Rex » : la phrase se
  // lit d'une traite, l'équivalence en orange, sous le chiffre.
  if (modele.equivalence) {
    texte(ctx, rapport, modele.equivalence.phrase, centre, y + 16, {
      role: "equivalence",
      graisse: 700,
      famille: polices.titre,
      tailleMax: 44,
      tailleMin: 30,
      largeurMax: CONTENU_L,
      couleur: rapport.accent,
      alignement: "centre",
    });
    y += 16 + 44;
  }

  const stats = statistiquesSticker(modele, "tonnage");
  const muscles = modele.dominantsSeries.length > 0;
  if (stats.length > 0 || muscles) {
    y += 52;
    separateur(ctx, y);
    y += 2 + 40;
  }
  if (stats.length > 0) y = ligneStatistiques(ctx, rapport, stats, polices, y);
  if (stats.length > 0 && muscles) y += 40;
  blocMuscles(ctx, rapport, modele, polices, y);
}

const ECART_FIGURES = 56;
const HAUTEUR_LEGENDE = 28;

function hauteurCarteAnatomie(modele: ModeleSticker): number {
  const stats = statistiquesSticker(modele, "anatomie").length > 0;
  const muscles = hauteurMuscles(modele);
  return (
    MARGE + HAUT_ENTETE + (stats ? 40 + HAUTEUR_STATS : 0) + 48 + HAUTEUR_FIGURES + 40 + (muscles ? muscles + 40 : 0) + HAUTEUR_LEGENDE + MARGE
  );
}

async function dessinerAnatomie(
  ctx: Ctx,
  rapport: RapportRendu,
  modele: ModeleSticker,
  logo: LogoVectoriel,
  ressources: RessourcesSticker,
) {
  const polices = ressources.polices;
  const urls = ressources.urlsAnatomie ?? ANATOMY_ASSETS;
  const sollicitees = new Set(modele.zonesSollicitees);
  const [face, dos] = await Promise.all([
    silhouette(urls.front, ANATOMY_SIZES.front, FRONT_ZONES, sollicitees, PROTECTIONS_ANATOMIE.face, rapport.accent),
    silhouette(urls.back, ANATOMY_SIZES.back, BACK_ZONES, sollicitees, PROTECTIONS_ANATOMIE.dos, rapport.accent),
  ]);

  const h = hauteurCarteAnatomie(modele);
  const carte = { x: CARTE_X, y: Math.round((HAUTEUR_STICKER - h) / 2), l: CARTE_L, h };
  dessinerCarte(ctx, rapport, carte);

  let y = entete(ctx, rapport, logo, polices, carte.y + MARGE) + 40;
  y = titreSeance(ctx, rapport, modele, polices, y);
  const stats = statistiquesSticker(modele, "anatomie");
  if (stats.length > 0) y = ligneStatistiques(ctx, rapport, stats, polices, y + 40);
  y += 48;

  const lFace = (ANATOMY_SIZES.front.width * HAUTEUR_FIGURES) / ANATOMY_SIZES.front.height;
  const lDos = (ANATOMY_SIZES.back.width * HAUTEUR_FIGURES) / ANATOMY_SIZES.back.height;
  const x0 = CARTE_X + (CARTE_L - (lFace + ECART_FIGURES + lDos)) / 2;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(face.canvas, x0, y, lFace, HAUTEUR_FIGURES);
  ctx.drawImage(dos.canvas, x0 + lFace + ECART_FIGURES, y, lDos, HAUTEUR_FIGURES);
  rapport.figures = [
    { vue: "face", x: x0, y, l: lFace, h: HAUTEUR_FIGURES, zonesColorees: face.zonesColorees },
    { vue: "dos", x: x0 + lFace + ECART_FIGURES, y, l: lDos, h: HAUTEUR_FIGURES, zonesColorees: dos.zonesColorees },
  ];
  y += HAUTEUR_FIGURES + 40;
  if (modele.dominantsSeries.length > 0) y = blocMuscles(ctx, rapport, modele, polices, y) + 40;

  // Légende : la couleur n'est jamais la seule porteuse du sens.
  const pastille = (x: number, couleur: string) => {
    ctx.fillStyle = couleur;
    ctx.beginPath();
    ctx.arc(x + 10, y + 14, 10, 0, 2 * Math.PI);
    ctx.fill();
  };
  const xa = CARTE_X + MARGE;
  pastille(xa, rapport.accent);
  const a = texte(ctx, rapport, "Sollicités", xa + 30, y + 1, {
    role: "legende-sollicites",
    graisse: 500,
    famille: polices.texte,
    tailleMax: 26,
    largeurMax: CONTENU_L / 2 - 40,
    couleur: COULEURS_STICKER.blanc,
  });
  pastille(a.x + a.l + 36, "rgb(120, 120, 120)");
  texte(ctx, rapport, "Non sollicités", a.x + a.l + 66, y + 1, {
    role: "legende-non-sollicites",
    graisse: 500,
    famille: polices.texte,
    tailleMax: 26,
    largeurMax: CONTENU_L / 2 - 40,
    couleur: COULEURS_STICKER.blancAttenue,
  });
}

/* ═══ API ═══ */

/** Dessine le sticker dans `canvas` (redimensionné en 1080 × 1920, fond transparent). */
export async function dessinerSticker(
  canvas: HTMLCanvasElement,
  type: TypeSticker,
  modele: ModeleSticker,
  ressources: RessourcesSticker,
): Promise<RapportRendu> {
  const [polices, logo] = await Promise.all([chargerPolices(ressources.polices), chargerLogo(ressources.urlLogo ?? URL_LOGO_STICKER)]);
  canvas.width = LARGEUR_STICKER;
  canvas.height = HAUTEUR_STICKER;
  const sortie = contexte2d(canvas);
  sortie.clearRect(0, 0, LARGEUR_STICKER, HAUTEUR_STICKER);
  const accent = ressources.accent ?? COULEURS_STICKER.orange;
  if (!/^#[0-9a-f]{6}$/i.test(accent)) throw new Error(`Couleur d'accent invalide : ${accent}`);
  const design = ressources.design ?? DESIGN_STICKER_PAR_DEFAUT;
  // « carte » : on dessine directement dans le PNG, exactement comme avant.
  // « transparent » : on dessine sur un calque, composé ensuite avec ombre.
  const calque = design === "transparent" ? nouveauCanvas(LARGEUR_STICKER, HAUTEUR_STICKER) : canvas;
  const ctx = calque === canvas ? sortie : contexte2d(calque);
  const rapport: RapportRendu = {
    type,
    accent,
    design,
    carte: { x: 0, y: 0, l: 0, h: 0 },
    textes: [],
    logo: { x: 0, y: 0, l: 0, h: 0 },
    illustration: null,
    figures: [],
    polices,
  };
  switch (type) {
    case "tonnage":
      dessinerTonnage(ctx, rapport, modele, logo, ressources.polices);
      break;
    case "anatomie":
      await dessinerAnatomie(ctx, rapport, modele, logo, ressources);
      break;
    default: {
      const jamais: never = type;
      throw new Error(`Type de sticker inconnu : ${String(jamais)}`);
    }
  }
  switch (design) {
    case "carte":
      break;
    case "transparent":
      composerAvecOmbre(sortie, calque);
      break;
    default: {
      const jamais: never = design;
      throw new Error(`Design de sticker inconnu : ${String(jamais)}`);
    }
  }
  return rapport;
}

/**
 * OMBRES DU DESIGN TRANSPARENT — sans panneau, le blanc et l'accent doivent
 * rester lisibles sur une photo claire. Trois ombres noires suivent le contour
 * de CHAQUE élément (texte, logo, illustration, silhouettes) : une large et
 * douce, une moyenne, un liseré serré (mesuré sur fond blanc : avec les deux
 * premières seules, les libellés gris atténués restaient illisibles). Le contenu, lui, est recopié tel quel par-dessus : ses
 * couleurs ne changent pas.
 *
 * ⚠️ Ombre seule : technique du décalage hors champ (le calque est dessiné à
 * −DECALAGE, l'ombre ramenée à +DECALAGE), sinon le calque serait peint deux
 * fois et les blancs atténués deviendraient plus opaques.
 */
const OMBRES_TRANSPARENT = [
  { couleur: "rgba(0, 0, 0, 0.45)", flou: 40, dy: 6 },
  { couleur: "rgba(0, 0, 0, 0.75)", flou: 8, dy: 2 },
  { couleur: "rgba(0, 0, 0, 0.9)", flou: 2, dy: 1 },
] as const;
const DECALAGE_OMBRE = 4 * LARGEUR_STICKER;

function composerAvecOmbre(sortie: Ctx, calque: HTMLCanvasElement) {
  for (const ombre of OMBRES_TRANSPARENT) {
    sortie.save();
    sortie.shadowColor = ombre.couleur;
    sortie.shadowBlur = ombre.flou;
    sortie.shadowOffsetX = DECALAGE_OMBRE;
    sortie.shadowOffsetY = ombre.dy;
    sortie.drawImage(calque, -DECALAGE_OMBRE, 0);
    sortie.restore();
  }
  sortie.drawImage(calque, 0, 0);
}

/** Le PNG lui-même. `toBlob` : aucune chaîne base64 de plusieurs mégaoctets en mémoire. */
export function canvasEnPng(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("Le navigateur n'a pas produit de PNG"))), "image/png");
  });
}

export async function genererSticker(
  type: TypeSticker,
  modele: ModeleSticker,
  ressources: RessourcesSticker,
): Promise<{ blob: Blob; rapport: RapportRendu }> {
  const canvas = nouveauCanvas(LARGEUR_STICKER, HAUTEUR_STICKER);
  const rapport = await dessinerSticker(canvas, type, modele, ressources);
  return { blob: await canvasEnPng(canvas), rapport };
}

export function nomFichierSticker(type: TypeSticker, date = new Date()): string {
  const jour = date.toISOString().slice(0, 10);
  return `seth-bilan-${type}-${jour}.png`;
}

/** Téléchargement local, sans aller-retour serveur. */
export function telechargerPng(blob: Blob, nomFichier: string) {
  const url = URL.createObjectURL(blob);
  const lien = document.createElement("a");
  lien.href = url;
  lien.download = nomFichier;
  document.body.appendChild(lien);
  lien.click();
  lien.remove();
  // Laisse au navigateur le temps de lancer le téléchargement avant de libérer l'URL.
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export type IssuePartage = "partage" | "annule" | "telecharge";

/**
 * Partage natif quand le navigateur sait partager un FICHIER, sinon
 * téléchargement. Une annulation par l'élève n'est pas une erreur : rien
 * n'est téléchargé à sa place.
 */
export async function partagerOuTelecharger(blob: Blob, nomFichier: string): Promise<IssuePartage> {
  const fichier = new File([blob], nomFichier, { type: "image/png" });
  if (typeof navigator.canShare === "function" && navigator.canShare({ files: [fichier] })) {
    try {
      await navigator.share({ files: [fichier] });
      return "partage";
    } catch (erreur) {
      if (erreur instanceof DOMException && erreur.name === "AbortError") return "annule";
      // Partage refusé par le système : on retombe sur le téléchargement.
    }
  }
  telechargerPng(blob, nomFichier);
  return "telecharge";
}

/** Copie le PNG dans le presse-papiers — le chemin « coller dans Stories » sur iPhone. */
export async function copierPng(blob: Blob): Promise<boolean> {
  if (typeof ClipboardItem === "undefined" || !navigator.clipboard?.write) return false;
  try {
    await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
    return true;
  } catch {
    return false;
  }
}
