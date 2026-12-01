/**
 * LOT 3 — LE GESTE « TIRER POUR ACTUALISER ».
 *
 * ⚠️ CE QUE CE HARNAIS PROUVE, ET CE QU'IL NE PROUVE PAS. Il éprouve la
 * MACHINE — la décision, scénario par scénario — et le CÂBLAGE — le dispositif
 * est-il branché, passif, monté au bon endroit. Il ne touche aucun navigateur :
 * le dépôt n'a pas d'environnement DOM, et les trois suites `*-render.mts` qui
 * en auraient un échouent ici faute de Chromium installé. Le comportement réel
 * sur WebKit, l'élasticité de fin de course et la PWA installée ne se
 * constatent que sur un appareil — la procédure est dans le rapport du lot 3.
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import {
  declenche,
  ETAT_INITIAL,
  indicateurVisible,
  PLAFOND_TIRE_PX,
  progression,
  reduire,
  SEUIL_DECLENCHEMENT_PX,
  type EtatGeste,
  type EvenementGeste,
} from "../../lib/pwa/geste-rafraichissement";

let passed = 0;
let failed = 0;
function test(nom: string, fn: () => void): void {
  try {
    fn();
    passed += 1;
    console.log(`ok - ${nom}`);
  } catch (erreur) {
    failed += 1;
    console.error(`ÉCHEC - ${nom}`);
    console.error(erreur);
  }
}

function lire(chemin: string): string {
  return readFileSync(new URL(chemin, import.meta.url), "utf8");
}

/** Même parade que partout ailleurs : une assertion négative porte sur le CODE. */
function sansCommentaires(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .split("\n")
    .filter((ligne) => {
      const t = ligne.trim();
      return !t.startsWith("//") && !t.startsWith("*");
    })
    .join("\n");
}

/**
 * Déroule une suite d'événements et compte les déclenchements.
 *
 * ⚠️ LE COMPTEUR EST LA VRAIE ASSERTION de plusieurs scénarios : « une seule
 * actualisation » ne se vérifie pas sur l'état final, qui serait le même avec
 * un ou trois déclenchements.
 */
function derouler(evenements: EvenementGeste[], depart: EtatGeste = ETAT_INITIAL) {
  let etat = depart;
  let declenchements = 0;
  const phases: string[] = [etat.phase];
  for (const e of evenements) {
    const avant = etat;
    etat = reduire(etat, e);
    if (declenche(avant, etat)) declenchements += 1;
    phases.push(etat.phase);
  }
  return { etat, declenchements, phases };
}

const contact = (x: number, y: number) => [{ x, y }];
const debut = (y: number, extra: Partial<Extract<EvenementGeste, { type: "debut" }>> = {}) =>
  ({
    type: "debut" as const,
    contacts: contact(100, y),
    defilementY: 0,
    enLigne: true,
    bloque: false,
    ...extra,
  });
const bouge = (x: number, y: number, defilementY = 0) =>
  ({ type: "deplacement" as const, contacts: contact(x, y), defilementY });
const fin = { type: "fin" as const };

/* ══════════════════════════════════════════════════════════════════════════
   1. LES SCÉNARIOS DEMANDÉS
   ══════════════════════════════════════════════════════════════════════════ */

test("G-01 : geste depuis le HAUT de page ⇒ une actualisation", () => {
  const r = derouler([debut(40), bouge(100, 80), bouge(100, 130), fin]);
  assert.equal(r.declenchements, 1);
  assert.equal(r.etat.phase, "actualise");
  assert.deepEqual(r.phases, ["repos", "arme", "tire", "tire", "actualise"]);
});

test("G-02 : geste alors que la page est DÉJÀ DÉFILÉE ⇒ rien", () => {
  // Le contact est posé à 300 px du sommet : ce n'est pas un tirage, c'est un
  // défilement ordinaire.
  const r = derouler([debut(40, { defilementY: 300 }), bouge(100, 200, 300), fin]);
  assert.equal(r.declenchements, 0);
  assert.equal(r.etat.phase, "repos");
});

test("G-03 : la page se met à défiler PENDANT le geste ⇒ disqualifié", () => {
  // Cas limite réel : le doigt descend, mais le document avance quand même
  // (contenu court, élasticité terminée). Ce n'est plus un tirage.
  const r = derouler([debut(40), bouge(100, 90), bouge(100, 140, 25), fin]);
  assert.equal(r.declenchements, 0);
  assert.equal(r.etat.phase, "repos");
});

test("G-04 : geste HORIZONTAL ⇒ aucune actualisation", () => {
  // 120 px à l'horizontale pour 30 à la verticale : c'est un balayage de
  // carrousel, et le carrousel doit le garder.
  const r = derouler([debut(40), bouge(220, 70), bouge(260, 90), fin]);
  assert.equal(r.declenchements, 0);
  assert.equal(r.etat.phase, "repos");
});

test("G-05 : geste exactement DIAGONAL ⇒ rendu au défilement natif", () => {
  // `dx >= dy` : dans le doute, on ne prend pas le geste. Mieux vaut un geste
  // manqué qu'une actualisation surprise.
  const r = derouler([debut(40), bouge(180, 120), fin]);
  assert.equal(r.declenchements, 0);
});

test("G-06 : DÉFILEMENT NORMAL (doigt vers le haut) ⇒ aucune actualisation", () => {
  const r = derouler([debut(400), bouge(100, 300), bouge(100, 180), fin]);
  assert.equal(r.declenchements, 0);
  assert.equal(r.etat.phase, "repos");
});

test("G-07 : seuil NON atteint ⇒ aucune actualisation, et l'indicateur repart", () => {
  const r = derouler([debut(40), bouge(100, 40 + SEUIL_DECLENCHEMENT_PX - 5), fin]);
  assert.equal(r.declenchements, 0);
  assert.equal(r.etat.phase, "repos");
  assert.equal(indicateurVisible(r.etat), false);
});

test("G-08 : seuil atteint EXACTEMENT ⇒ déclenche", () => {
  const r = derouler([debut(40), bouge(100, 40 + SEUIL_DECLENCHEMENT_PX), fin]);
  assert.equal(r.declenchements, 1);
});

test("G-09 : PLUSIEURS GESTES RAPIDES ⇒ une seule actualisation", () => {
  /*
   * ⚠️ TROIS GESTES COMPLETS ENCHAÎNÉS SANS QUE LE PREMIER SOIT TERMINÉ. C'est
   * exactement ce que produit un doigt impatient. Le verrou est la phase
   * `actualise` : elle refuse tout nouveau `debut`.
   */
  const trois: EvenementGeste[] = [];
  for (let i = 0; i < 3; i += 1) trois.push(debut(40), bouge(100, 160), fin);
  const r = derouler(trois);
  assert.equal(r.declenchements, 1, `attendu 1, obtenu ${r.declenchements}`);
  assert.equal(r.etat.phase, "actualise");

  // Et une fois l'actualisation terminée, un geste neuf fonctionne de nouveau.
  const suite = derouler([{ type: "actualisationTerminee" }, debut(40), bouge(100, 160), fin], r.etat);
  assert.equal(suite.declenchements, 1);
});

test("G-10 : RÉSEAU INDISPONIBLE ⇒ le geste ne s'arme pas du tout", () => {
  /*
   * ⚠️ NE RIEN TENTER EST LA BONNE RÉPONSE, et c'est mesuré ailleurs : une
   * charge RSC sans réseau fait apparaître `app/error.tsx` (défaut du
   * 10/08/2026, écrit dans `lib/pwa/navigation-document.ts`). Aucune requête
   * n'est émise, donc aucune erreur d'authentification, donc AUCUNE
   * déconnexion : la session n'est même pas consultée.
   */
  const r = derouler([debut(40, { enLigne: false }), bouge(100, 200), fin]);
  assert.equal(r.declenchements, 0);
  assert.equal(r.etat.phase, "repos");
});

test("G-11 : RETOUR D'ARRIÈRE-PLAN pendant un geste ⇒ geste annulé, pas bloqué", () => {
  /*
   * iOS émet `touchcancel` quand l'application passe en arrière-plan le doigt
   * posé. Sans traitement, la machine resterait en `tire` pour toujours et
   * l'indicateur ne disparaîtrait jamais.
   */
  const interrompu = derouler([debut(40), bouge(100, 150), { type: "annulation" }]);
  assert.equal(interrompu.declenchements, 0);
  assert.equal(interrompu.etat.phase, "repos");
  assert.equal(indicateurVisible(interrompu.etat), false);

  // Et au retour, un geste complet fonctionne.
  const apres = derouler([debut(40), bouge(100, 160), fin], interrompu.etat);
  assert.equal(apres.declenchements, 1);
});

test("G-12 : une actualisation en vol survit à une annulation", () => {
  // Sinon un `touchcancel` arrivant juste après le déclenchement remettrait la
  // machine au repos et un second geste doublerait l'actualisation.
  const r = derouler([debut(40), bouge(100, 160), fin, { type: "annulation" }, debut(40), bouge(100, 160), fin]);
  assert.equal(r.declenchements, 1);
  assert.equal(r.etat.phase, "actualise");
});

/* ══════════════════════════════════════════════════════════════════════════
   2. CE QUI NE DOIT PAS DÉCLENCHER NON PLUS
   ══════════════════════════════════════════════════════════════════════════ */

test("G-13 : DEUX DOIGTS ⇒ c'est un pincement, pas un tirage", () => {
  const r = derouler([
    { type: "debut", contacts: [{ x: 80, y: 40 }, { x: 240, y: 60 }], defilementY: 0, enLigne: true, bloque: false },
    bouge(100, 200),
    fin,
  ]);
  assert.equal(r.declenchements, 0);
  // Un second doigt posé EN COURS de tirage disqualifie aussi.
  const enCours = derouler([
    debut(40),
    bouge(100, 100),
    { type: "deplacement", contacts: [{ x: 100, y: 160 }, { x: 240, y: 160 }], defilementY: 0 },
    fin,
  ]);
  assert.equal(enCours.declenchements, 0);
  assert.equal(enCours.etat.phase, "repos");
});

test("G-14 : MODALE ou TIROIR ouvert ⇒ le geste ne traverse pas l'écran posé dessus", () => {
  const r = derouler([debut(40, { bloque: true }), bouge(100, 200), fin]);
  assert.equal(r.declenchements, 0);
  assert.equal(r.etat.phase, "repos");
});

test("G-15 : un geste disqualifié est COLLANT jusqu'au relâchement", () => {
  /*
   * ⚠️ SANS CETTE PROPRIÉTÉ, UN GESTE HORIZONTAL POURRAIT SE RATTRAPER. Le
   * doigt balaie à l'horizontale (disqualifié), puis redescend verticalement
   * dans le même contact : la machine ne doit PAS se réarmer, parce qu'elle n'a
   * plus d'origine fiable.
   */
  const r = derouler([debut(40), bouge(260, 60), bouge(100, 300), fin]);
  assert.equal(r.declenchements, 0);
  assert.equal(r.etat.phase, "repos");
});

test("G-16 : un déplacement sans contact initial ne fait rien", () => {
  const r = derouler([bouge(100, 300), fin]);
  assert.equal(r.declenchements, 0);
  assert.equal(r.etat.phase, "repos");
});

/* ══════════════════════════════════════════════════════════════════════════
   3. L'ÉLASTICITÉ DE WEBKIT, ET L'INDICATEUR
   ══════════════════════════════════════════════════════════════════════════ */

test("G-17 : un défilement NÉGATIF est le sommet, pas une page défilée", () => {
  /*
   * WebKit rend un `scrollTop` négatif pendant l'élasticité de fin de course.
   * Un `=== 0` strict aurait rendu le geste impossible précisément au moment
   * où l'utilisateur tire. ⚠️ CE COMPORTEMENT N'EST PAS MESURÉ ICI : Chromium
   * ne produit pas de défilement négatif, et la vérification sur iPhone reste
   * à faire. La machine est écrite pour l'accepter, pas pour en dépendre.
   */
  const r = derouler([debut(40, { defilementY: -30 }), bouge(100, 160, -30), fin]);
  assert.equal(r.declenchements, 1);
});

test("G-18 : l'indicateur suit le doigt, puis se fige, et il est BORNÉ", () => {
  const partiel = derouler([debut(40), bouge(100, 40 + 36)]);
  assert.equal(indicateurVisible(partiel.etat), true);
  assert.equal(progression(partiel.etat), 36 / SEUIL_DECLENCHEMENT_PX);

  const tresLoin = derouler([debut(40), bouge(100, 40 + 1000)]);
  assert.equal(tresLoin.etat.tirePx, PLAFOND_TIRE_PX, "la distance retenue est plafonnée");
  assert.equal(progression(tresLoin.etat), 1);

  const enVol = derouler([debut(40), bouge(100, 160), fin]);
  assert.equal(progression(enVol.etat), 1, "pendant l'actualisation, l'indicateur est à sa place haute");
  assert.equal(indicateurVisible(enVol.etat), true);
});

test("G-19 : au repos, l'indicateur est invisible et l'avancement nul", () => {
  assert.equal(indicateurVisible(ETAT_INITIAL), false);
  assert.equal(progression(ETAT_INITIAL), 0);
  assert.equal(progression({ phase: "arme", origine: { x: 0, y: 0 }, tirePx: 0 }), 0);
});

/* ══════════════════════════════════════════════════════════════════════════
   4. CÂBLAGE
   ══════════════════════════════════════════════════════════════════════════ */

const COMPOSANT = lire("../../components/pwa/TirerPourActualiser.tsx");
const CODE_COMPOSANT = sansCommentaires(COMPOSANT);
const LAYOUT_ELEVE = lire("../../app/(student)/layout.tsx");
const LAYOUT_ADMIN = lire("../../app/admin/layout.tsx");
const COQUILLE = lire("../../components/student/StudentShell.tsx");
const CSS = lire("../../app/globals.css");

test("CABLAGE-G01 : le geste est écouté sur le DOCUMENT, pas sur `main`", () => {
  // Mesuré le 30/11/2026 : `document.scrollingElement` est `html`, et
  // `main.overflow-y-auto` ne défile jamais.
  assert.match(CODE_COMPOSANT, /window\.addEventListener\("touchstart"/);
  assert.match(CODE_COMPOSANT, /document\.scrollingElement \?\? document\.documentElement/);
  assert.ok(!/querySelector\("main"\)/.test(CODE_COMPOSANT), "un dispositif attaché à main ne se déclencherait jamais");
});

test("CABLAGE-G02 : quatre écouteurs passifs, et aucun preventDefault", () => {
  const options = [...CODE_COMPOSANT.matchAll(/window\.addEventListener\("touch[a-z]+", \w+, options\)/g)];
  assert.equal(options.length, 4);
  assert.match(CODE_COMPOSANT, /const options = \{ passive: true \} as const;/);
  assert.ok(!/preventDefault/.test(CODE_COMPOSANT), "un écouteur passif ne peut pas annuler : rien à annuler ici");
  assert.ok(!/touch-action/.test(CODE_COMPOSANT));
  assert.ok(!/overscroll-behavior/.test(CODE_COMPOSANT));
});

test("CABLAGE-G03 : la machine vit dans une RÉFÉRENCE, pas dans un état React", () => {
  // Les événements tactiles arrivent par rafales : un `useState` lu dans le
  // gestionnaire suivant serait encore l'ancien, et le verrou laisserait
  // passer un second déclenchement.
  assert.match(CODE_COMPOSANT, /const etat = useRef<EtatGeste>\(ETAT_INITIAL\)/);
});

test("CABLAGE-G04 : l'actualisation relit, et n'écrit JAMAIS", () => {
  assert.match(CODE_COMPOSANT, /router\.refresh\(\)/, "le rendu serveur est relancé");
  assert.match(CODE_COMPOSANT, /Promise\.allSettled/, "une revalidation qui échoue n'arrête pas les autres");
  assert.match(CODE_COMPOSANT, /finally/, "l'indicateur s'arrête même en cas d'échec");
  /*
   * ⚠️ PREMIÈRE RÉDACTION FAUTIVE, LE 01/12/2026, ET CORRIGÉE ICI. Elle
   * cherchait `.delete(` dans le fichier : elle trouvait
   * `revalidations.current.delete(…)`, la sortie d'un `Set`, et rougissait sur
   * du code parfaitement innocent. Chercher un verbe d'écriture hors de son
   * contexte ne prouve rien.
   *
   * La garantie est plus simple et plus forte : ce composant n'importe AUCUN
   * client Supabase. Il ne peut donc écrire nulle part, même par accident. Les
   * revalidations qu'il appelle appartiennent aux pages, qui les écrivaient
   * déjà avant lui.
   */
  assert.ok(!CODE_COMPOSANT.includes("createSupabaseBrowserClient"), "aucun client Supabase ici");
  assert.ok(!CODE_COMPOSANT.includes("@/lib/supabase"), "aucun import Supabase ici");
  assert.ok(!CODE_COMPOSANT.includes("location.reload"), "router.refresh() conserve le contexte, reload non");
});

test("CABLAGE-G05 : monté dans les DEUX espaces, et il ENVELOPPE les pages", () => {
  for (const [nom, layout] of [["élève", LAYOUT_ELEVE], ["admin", LAYOUT_ADMIN]] as const) {
    assert.match(layout, /<TirerPourActualiser>/, `espace ${nom}`);
    assert.match(layout, /<\/TirerPourActualiser>/, `espace ${nom}`);
    assert.match(layout, /from "@\/components\/pwa\/TirerPourActualiser"/, `espace ${nom}`);
    // Enveloppe `children` : sinon le contexte n'atteindrait pas les pages.
    const ouverture = layout.indexOf("<TirerPourActualiser>");
    const enfants = layout.indexOf("{children}");
    const fermeture = layout.indexOf("</TirerPourActualiser>");
    assert.ok(ouverture < enfants && enfants < fermeture, `espace ${nom} : children hors du fournisseur`);
  }
});

test("CABLAGE-G06 : les pages principales enregistrent leur revalidation", () => {
  for (const page of ["ProfilPageContent", "DashboardContent"]) {
    const src = lire(`../../components/student/${page}.tsx`);
    assert.match(src, /useEnregistrerActualisation\(supabaseProfile\.rafraichir\)/, page);
  }
  // ⚠️ ON RÉUTILISE `rafraichir`, on n'écrit pas une seconde revalidation :
  // c'est l'appel que le hook se fait déjà à lui-même.
  assert.match(lire("../../hooks/useSupabaseStudentProfile.ts"), /rafraichir: refetch/);
});

test("CABLAGE-G07 : hors fournisseur, le hook d'enregistrement ne lève pas", () => {
  // Une page publique, ou un composant rendu dans un test, n'a pas de geste :
  // lever ici transformerait un confort en panne d'affichage.
  assert.match(CODE_COMPOSANT, /if \(!contexte\) return;/);
});

test("CABLAGE-G08 : le tiroir mobile se déclare, et la détection est sémantique", () => {
  assert.match(COQUILLE, /data-tiroir-ouvert="true"/, "le tiroir doit se signaler");
  assert.match(CODE_COMPOSANT, /\[aria-modal="true"\], \[data-tiroir-ouvert="true"\]/);
});

test("CABLAGE-G09 : l'indicateur est superposé, et n'intercepte aucun clic", () => {
  const regle = CSS.match(/\.tirer-pour-actualiser \{([^}]*)\}/);
  assert.ok(regle, "la règle CSS de l'indicateur doit exister");
  assert.match(regle![1]!, /position: fixed/);
  assert.match(regle![1]!, /pointer-events: none/);
  // ⚠️ Et sur ce SEUL bloc : E20 de `pwa-echelle-affichage.mts` interdit
  // `position: fixed` sur la racine, à juste titre.
  assert.ok(!/^\s*(html|body)\s*\{[^}]*position: fixed/m.test(CSS));
});

test("CABLAGE-G10 : AUCUN réglage tactile n'est posé sur la racine", () => {
  /*
   * ⚠️ LE DÉPÔT A MESURÉ EN OCTOBRE que `overscroll-behavior-y: contain` coupe
   * le relais de défilement (`scripts/tests/seance-carousel-render.mts`,
   * l. 598-613). Conséquence assumée et documentée : sur Chrome Android, le
   * geste natif du navigateur subsiste. On ne confisque rien.
   */
  const regles = [...CSS.replace(/\/\*[\s\S]*?\*\//g, " ").matchAll(/([^{}@]+)\{([^{}]*)\}/g)];
  for (const [, selecteur, corps] of regles) {
    const cibles = selecteur.split(",").map((c) => c.trim());
    if (!cibles.some((c) => c === "html" || c === "body" || c === ":root" || c === "*")) continue;
    assert.ok(!/touch-action/.test(corps!), `touch-action sur la racine via \`${selecteur!.trim()}\``);
    assert.ok(!/overscroll-behavior/.test(corps!), `overscroll-behavior sur la racine via \`${selecteur!.trim()}\``);
  }
});

test("CABLAGE-G11 : l'enveloppe du tiroir n'impose aucune largeur qui dépasse le menu", () => {
  /*
   * ⚠️ DÉFAUT VISUEL MESURÉ LE 01/12/2026, ET CE TEST EXISTE POUR QU'IL NE
   * REVIENNE PAS. L'enveloppe du tiroir portait `w-64` (256 px) quand
   * `StudentSidebar` fait `w-60` (240 px) : seize pixels d'enveloppe
   * transparente restaient à droite du menu, laissant voir la page NON
   * assombrie — le voile `bg-black/60` ne commençant qu'après l'enveloppe.
   * D'où une bande verticale grisâtre le long du menu, sur le thème sombre.
   *
   * La règle n'est pas « l'enveloppe doit faire 240 px » — ce serait replacer
   * le même nombre magique à un autre endroit. Elle est : l'enveloppe NE DOIT
   * PAS imposer de largeur propre, ou alors exactement celle du menu.
   *
   * Ce cas vit dans cette suite parce que le tiroir y est déjà éprouvé : c'est
   * lui qui, ouvert, doit empêcher le geste de s'armer (`CABLAGE-G08`).
   */
  const enveloppe = /<div className="([^"]*)">\s*\n\s*<StudentSidebar mobile/.exec(COQUILLE);
  assert.ok(enveloppe, "l'enveloppe du tiroir est introuvable : la structure a changé");
  const classesEnveloppe = enveloppe![1]!;

  const MENU = lire("../../components/student/StudentSidebar.tsx");
  const largeurMenu = /flex h-full (w-\d+) flex-col/.exec(MENU);
  assert.ok(largeurMenu, "la largeur du menu est introuvable : la structure a changé");

  const largeurEnveloppe = /\bw-(\d+)\b/.exec(classesEnveloppe);
  if (largeurEnveloppe) {
    assert.equal(
      `w-${largeurEnveloppe[1]}`,
      largeurMenu![1],
      `l'enveloppe impose w-${largeurEnveloppe[1]} alors que le menu fait ${largeurMenu![1]} : ` +
        "l'écart laisse une bande non voilée à droite du tiroir",
    );
  }
  // ⚠️ ET ELLE NE DOIT PAS POUVOIR ÊTRE COMPRIMÉE par le voile, qui est en
  // `flex-1` : sans `shrink-0`, le menu rétrécirait sur un écran étroit.
  assert.match(classesEnveloppe, /\bshrink-0\b/, "l'enveloppe doit porter shrink-0");
});

console.log(`\n${passed} test(s) réussi(s), ${failed} échec(s).`);
if (failed > 0) process.exit(1);
