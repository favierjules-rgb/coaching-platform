/**
 * Navigation de l'espace élève — logique PURE, testable sans rendu.
 *
 * Pendant du `lib/admin-shell-nav.ts` de l'administration, écrit pour la même
 * raison : l'entrée active était calculée par `pathname === href`, une
 * égalité STRICTE. Sur `/nutrition/[planId]`, aucune entrée n'était donc
 * marquée active — l'élève perdait le repère de la section où il se trouve
 * dès qu'il ouvrait le détail d'un plan, d'un programme ou d'une séance.
 *
 * Le préfixe doit être comparé SEGMENT PAR SEGMENT : un simple
 * `pathname.startsWith(href)` marquerait `/nutritionnisme` comme actif pour
 * `/nutrition`. C'est la version sûre de `startsWith`.
 */
export function isStudentRouteActive(
  pathname: string | null | undefined,
  href: string,
): boolean {
  if (!pathname) return false;
  if (pathname === href) return true;
  // `/nutrition` ↔ `/nutrition/xxx` : oui. `/nutrition` ↔ `/nutritionnisme` : non.
  return pathname.startsWith(href.endsWith("/") ? href : `${href}/`);
}

/* ═══════════════════════════════════════════════════════════════════════
 * BARRE DE NAVIGATION INFÉRIEURE (mobile, < 1024 px) — chantier
 * `chantier/nav-mobile-eleve`, décisions de Jules du 01/12/2026.
 *
 * Logique PURE : la barre (`components/student/BarreNavigationEleve.tsx`) et
 * la coquille (`StudentShell`, pour l'espace réservé en bas du contenu) lisent
 * les MÊMES fonctions. Une page ne peut donc pas avoir la barre sans l'espace,
 * ni l'espace sans la barre.
 * ═══════════════════════════════════════════════════════════════════════ */

export const IDS_ENTREES_BARRE = ["dashboard", "entrainement", "nutrition", "progression", "documents"] as const;
export type IdEntreeBarre = (typeof IDS_ENTREES_BARRE)[number];

export const IDS_ENTREES_PLUS = ["rendez-vous", "profil"] as const;
export type IdEntreePlus = (typeof IDS_ENTREES_PLUS)[number];

export interface EntreeNavigationEleve {
  href: string;
  libelle: string;
  /**
   * Rubrique payante : cadenas quand l'abonnement ne donne plus accès.
   * ⚠️ Mêmes valeurs que `requiresAccess` dans `StudentSidebar` — vérifié par
   * `scripts/tests/barre-navigation-eleve.mts`, le menu burger restant la
   * référence.
   */
  payante: boolean;
}

/** Les cinq icônes de la barre, DANS CET ORDRE ; « Plus » vient après. */
export const ENTREES_BARRE = {
  dashboard: { href: "/dashboard", libelle: "Dashboard", payante: false },
  entrainement: { href: "/entrainement", libelle: "Entraînement", payante: true },
  nutrition: { href: "/nutrition", libelle: "Nutrition", payante: true },
  progression: { href: "/progression", libelle: "Progression", payante: true },
  documents: { href: "/documents", libelle: "Documents", payante: true },
} as const satisfies Record<IdEntreeBarre, EntreeNavigationEleve>;

/** Le menu « Plus », dans cet ordre. */
export const ENTREES_PLUS = {
  "rendez-vous": { href: "/rendez-vous", libelle: "Rendez-vous", payante: false },
  profil: { href: "/profil", libelle: "Profil", payante: false },
} as const satisfies Record<IdEntreePlus, EntreeNavigationEleve>;

/**
 * Comptes « programme_seul » : Entraînement et Profil, rien d'autre.
 * ⚠️ Mêmes routes que `programOnlyHrefs` de `StudentSidebar` et que
 * `HREFS_PROGRAMME_SEUL` du guide — vérifié par le test.
 */
export const HREFS_PROGRAMME_SEUL_BARRE: ReadonlySet<string> = new Set(["/entrainement", "/profil"]);

export type TypeAccesNavigation = "coaching" | "programme_seul";

export interface NavigationVisible {
  barre: readonly (EntreeNavigationEleve & { id: IdEntreeBarre })[];
  plus: readonly (EntreeNavigationEleve & { id: IdEntreePlus })[];
}

/** Les entrées réellement montrées : 5 + 2 en standard, 1 + 1 en programme seul. */
export function navigationVisible(typeAcces: TypeAccesNavigation): NavigationVisible {
  const garder = (href: string) => typeAcces !== "programme_seul" || HREFS_PROGRAMME_SEUL_BARRE.has(href);
  return {
    barre: IDS_ENTREES_BARRE.map((id) => ({ id, ...ENTREES_BARRE[id] })).filter((e) => garder(e.href)),
    plus: IDS_ENTREES_PLUS.map((id) => ({ id, ...ENTREES_PLUS[id] })).filter((e) => garder(e.href)),
  };
}

/**
 * Cadenas des rubriques payantes — RECOPIE de la règle `isBlocked` de
 * `StudentSidebar`, qui reste la référence : jamais pour « programme_seul »
 * (jamais soumis au contrôle d'abonnement), jamais avant la réponse, jamais
 * sans statut connu.
 */
export function rubriquesPayantesVerrouillees(
  typeAcces: TypeAccesNavigation,
  acces: { ready: boolean; status: { allowed: boolean } | null },
): boolean {
  return typeAcces !== "programme_seul" && acces.ready && acces.status !== null && !acces.status.allowed;
}

/**
 * Sous-routes STATIQUES de `/nutrition` (dossiers de `app/(student)/nutrition`
 * autres que `[planId]`). Tout autre segment est un identifiant de plan.
 * ⚠️ Le test relit l'arborescence et échoue si un dossier est ajouté sans
 * être déclaré ici : sinon la nouvelle page perdrait la barre en silence.
 */
export const SOUS_ROUTES_STATIQUES_NUTRITION: ReadonlySet<string> = new Set(["courses"]);

export const RAISONS_MASQUAGE_BARRE = ["seance-ouverte", "plan-alimentaire-ouvert"] as const;
export type RaisonMasquageBarre = (typeof RAISONS_MASQUAGE_BARRE)[number];

/**
 * Pourquoi la barre est masquée sur cette page — ou `null` si elle s'affiche.
 *   - « seance-ouverte » : `/entrainement/seance/[sessionId]` (et au-delà) ;
 *   - « plan-alimentaire-ouvert » : `/nutrition/[planId]` ET ses sous-pages
 *     (`/recettes`), décision du 01/12/2026.
 * Partout ailleurs (listes, programme, historique, courses…) : affichée.
 */
export function raisonMasquageBarre(pathname: string | null | undefined): RaisonMasquageBarre | null {
  if (!pathname) return null;
  const segments = pathname.split("/").filter(Boolean);
  if (segments[0] === "entrainement" && segments[1] === "seance" && segments.length >= 3) return "seance-ouverte";
  if (segments[0] === "nutrition" && segments.length >= 2 && !SOUS_ROUTES_STATIQUES_NUTRITION.has(segments[1])) {
    return "plan-alimentaire-ouvert";
  }
  return null;
}

export function barreNavigationAffichee(pathname: string | null | undefined): boolean {
  return raisonMasquageBarre(pathname) === null;
}

/** L'entrée « Plus » est active quand la page courante est l'une des siennes. */
export function plusActif(pathname: string | null | undefined, entrees: readonly { href: string }[]): boolean {
  return entrees.some((e) => isStudentRouteActive(pathname, e.href));
}
