import "server-only";

import type {
  CandidatCatalogue,
  CandidatProduit,
  CandidatsPourAliment,
} from "@/lib/nutrition/analyse-photo-resolution";
import { normaliserPourRecherche } from "@/lib/nutrition/recherche-aliments";

/**
 * ════════════════════════════════════════════════════════════════════════════
 * P3 — LIRE LES CANDIDATS. CETTE COUCHE NE DÉCIDE RIEN.
 * ════════════════════════════════════════════════════════════════════════════
 * Même division du travail que `lib/supabase/analyses-photo.ts` : on traduit
 * des requêtes en objets, la décision appartient à
 * `lib/nutrition/analyse-photo-resolution.ts`, qui est pur et donc testable
 * sans base.
 *
 * ⚠️ LE CLIENT EST CELUI DE L'ÉLÈVE, RLS ACTIVE. Aucun `service_role` ici :
 * les politiques de `food_catalog`, `food_aliases` et `food_products` restent
 * le dernier rempart, exactement comme pour la recherche manuelle.
 *
 * ⚠️ ÉGALITÉ SUR LA FORME NORMALISÉE, PAS DE SIMILARITÉ. `pg_trgm` n'est pas
 * installée dans ce projet — la migration 20260831090000 le dit et la
 * recherche existante fonctionne par `like`. On interroge donc le `slug`
 * calculé par `food_slug`, dont `normaliserPourRecherche` reproduit la
 * logique côté TypeScript.
 */

/** `food_slug` emploie des tirets là où la normalisation TS emploie l'espace. */
export function slugDepuisLibelle(libelle: string): string {
  return normaliserPourRecherche(libelle).replace(/ /g, "-");
}

const COLONNES_CATALOGUE =
  "id, name, nutrition_unit, protein_per_100, carb_per_100, fat_per_100, piece_weight_g";

interface LigneCatalogue {
  id: string;
  name: string;
  nutrition_unit: string;
  protein_per_100: number;
  carb_per_100: number;
  fat_per_100: number;
  piece_weight_g: number | null;
}

function versCandidatCatalogue(l: LigneCatalogue, viaAlias?: string): CandidatCatalogue {
  return {
    id: l.id,
    name: l.name,
    nutritionUnit: l.nutrition_unit,
    proteinPour100: l.protein_per_100,
    glucidePour100: l.carb_per_100,
    lipidePour100: l.fat_per_100,
    poidsPieceG: l.piece_weight_g,
    ...(viaAlias === undefined ? {} : { viaAlias }),
  };
}

/* eslint-disable-next-line @typescript-eslint/no-explicit-any -- le client typé est fourni par l'appelant, dont le type générique n'est pas exporté par @supabase/ssr */
type ClientSupabase = any;

/**
 * Les candidats pour UNE liste de libellés, en trois requêtes au total.
 *
 * ⚠️ TROIS REQUÊTES POUR TOUS LES ALIMENTS, PAS TROIS PAR ALIMENT. Une photo
 * peut contenir dix aliments : interroger la base aliment par aliment ferait
 * trente allers-retours pendant que l'élève attend. Les slugs sont donc
 * collectés puis passés en `in (…)`.
 */
export async function lireCandidats(
  supabase: ClientSupabase,
  libelles: readonly string[],
): Promise<Map<string, CandidatsPourAliment>> {
  const slugs = [...new Set(libelles.map(slugDepuisLibelle).filter((s) => s !== ""))];
  const libellesUniques = [...new Set(libelles.map((l) => l.trim()).filter((l) => l !== ""))];
  const resultat = new Map<string, CandidatsPourAliment>();
  if (slugs.length === 0 || libellesUniques.length === 0) return resultat;

  const [parNom, parAlias, produits] = await Promise.all([
    supabase
      .from("food_catalog")
      .select(COLONNES_CATALOGUE)
      .is("owner_coach_id", null)
      .eq("status", "active")
      .in("slug", slugs)
      .order("slug", { ascending: true }),
    /*
      ⚠️ FILTRE EXPLICITE SUR L'ESPACE GLOBAL — CORRECTION A-P3-10. Cette
      requête ne filtrait rien et s'en remettait entièrement à la politique
      `food_catalog_select_global`. La RLS tenait, mais le code ne portait pas
      l'intention : une politique assouplie un jour aurait silencieusement
      élargi la voie alias, sans qu'aucun test applicatif ne bronche, alors
      que la voie par nom restait, elle, explicitement bornée.

      ⚠️ `order` DÉTERMINISTE, pour que deux exécutions voient la même chose.
      La résolution refuse désormais de trancher une pluralité, mais un ordre
      stable rend les diagnostics reproductibles.
    */
    supabase
      .from("food_aliases")
      .select(`alias, alias_normalise, food_catalog!inner (${COLONNES_CATALOGUE})`)
      .in("alias_normalise", slugs)
      .is("food_catalog.owner_coach_id", null)
      .eq("food_catalog.status", "active")
      .order("alias_normalise", { ascending: true }),
    /*
      ⚠️ `food_products` N'A NI `slug` NI `name` — MESURÉ, PAS SUPPOSÉ. La
      colonne s'appelle `product_name` et aucune forme normalisée n'est
      stockée (migration 20260903090000). On ne peut donc pas filtrer par
      `in("slug", …)` comme sur le catalogue. On emploie le même motif que la
      recherche de produits existante (`rechercherProduitsLocaux`) : un
      `ilike` par libellé, SANS joker, ce qui donne une égalité insensible à
      la casse. L'égalité sur la forme normalisée est ensuite tranchée en
      TypeScript, comme pour les deux autres sources.

      ⚠️ `%` ET `_` SONT ÉCHAPPÉS. Sans cela, un libellé rendu par le modèle
      contenant « % » — « lait 1% » est un libellé plausible — deviendrait un
      joker et ramènerait des produits qui n'ont rien à voir.
    */
    supabase
      .from("food_products")
      .select("id, product_name, nutrition_unit, protein_per_100, carb_per_100, fat_per_100")
      .or(
        libellesUniques
          .map((l) => `product_name.ilike.${l.replace(/[\\%_,()]/g, (c) => `\\${c}`)}`)
          .join(","),
      )
      .order("product_name", { ascending: true })
      .limit(200),
  ]);

  // ⚠️ UNE ERREUR DE LECTURE N'EST PAS UNE ABSENCE DE CORRESPONDANCE. Elle est
  // journalisée et l'aliment reste NON RÉSOLU, donc à vérifier par l'élève —
  // jamais résolu de travers par un tableau vide pris pour une réponse.
  for (const [nom, r] of [
    ["food_catalog", parNom],
    ["food_aliases", parAlias],
    ["food_products", produits],
  ] as const) {
    if (r.error) console.error(`[AnalysePhoto] lecture ${nom} : ${r.error.code ?? "erreur"}`);
  }

  const lignesNom = (parNom.data ?? []) as LigneCatalogue[];
  const lignesAlias = (parAlias.data ?? []) as {
    alias: string;
    alias_normalise: string;
    food_catalog: LigneCatalogue | null;
  }[];
  const lignesProduits = (produits.data ?? []) as {
    id: string;
    product_name: string;
    nutrition_unit: string;
    protein_per_100: number;
    carb_per_100: number;
    fat_per_100: number;
  }[];

  for (const libelle of libelles) {
    const slug = slugDepuisLibelle(libelle);
    resultat.set(libelle, {
      parNom: lignesNom
        .filter((l) => slugDepuisLibelle(l.name) === slug)
        .map((l) => versCandidatCatalogue(l)),
      parAlias: lignesAlias
        .filter((l) => l.alias_normalise === slug && l.food_catalog !== null)
        .map((l) => versCandidatCatalogue(l.food_catalog as LigneCatalogue, l.alias)),
      produits: lignesProduits
        .filter((p) => slugDepuisLibelle(p.product_name) === slug)
        .map(
          (p): CandidatProduit => ({
            id: p.id,
            name: p.product_name,
            nutritionUnit: p.nutrition_unit,
            proteinPour100: p.protein_per_100,
            glucidePour100: p.carb_per_100,
            lipidePour100: p.fat_per_100,
          }),
        ),
    });
  }

  return resultat;
}
