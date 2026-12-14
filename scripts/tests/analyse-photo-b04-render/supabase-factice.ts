/**
 * DOUBLURE DU CLIENT SUPABASE NAVIGATEUR — banc B-04 uniquement.
 *
 * ⚠️ SUBSTITUÉE À `@/lib/supabase/browser` PAR LE BANC AU MOMENT DU BUNDLE,
 * jamais importée par le code de l'application. Elle ne parle à aucun réseau :
 * ses tables vivent dans `window.bancSupabase`, que le banc remplit scénario
 * par scénario et relit pour compter.
 *
 * Elle ne reproduit PAS la RLS, ni le calcul des macros, ni les verrous : ce
 * sont des propriétés de la base, éprouvées sur PostgreSQL 17.12 par les bancs
 * SQL. Elle reproduit ce dont l'ÉCRAN dépend : la forme des lignes, les
 * filtres `in`/`eq`, une lecture qui échoue, et les deux RPC P3 du journal.
 */
type Ligne = Record<string, unknown>;

export interface MagasinFactice {
  tables: Record<string, Ligne[]>;
  /** Tables dont la lecture rend une erreur — pour l'état `inconnu`. */
  lecturesEnEchec: string[];
  /** Chaque lecture, dans l'ordre : `table`. */
  lectures: string[];
  /** Chaque appel RPC, dans l'ordre. */
  appelsRpc: { nom: string; args: Record<string, unknown> }[];
  /**
   * LOT 2 (13/12/2026) — l'identifiant `auth` de l'élève connecté. Absent :
   * aucune session, et l'accès Photo IA se lit comme refusé.
   */
  utilisateurId?: string;
}

declare global {
  interface Window {
    bancSupabase: MagasinFactice;
  }
}

class Requete implements PromiseLike<{ data: unknown; error: { message: string } | null }> {
  private readonly filtres: ((l: Ligne) => boolean)[] = [];
  private unique = false;
  constructor(private readonly table: string) {}
  select() { return this; }
  order() { return this; }
  limit() { return this; }
  in(colonne: string, valeurs: readonly unknown[]) {
    this.filtres.push((l) => valeurs.includes(l[colonne]));
    return this;
  }
  eq(colonne: string, valeur: unknown) {
    this.filtres.push((l) => l[colonne] === valeur);
    return this;
  }
  is(colonne: string, valeur: unknown) {
    this.filtres.push((l) => (l[colonne] ?? null) === valeur);
    return this;
  }
  maybeSingle() { this.unique = true; return this; }
  then<R1, R2>(
    ok?: ((v: { data: unknown; error: { message: string } | null }) => R1 | PromiseLike<R1>) | null,
    ko?: ((e: unknown) => R2 | PromiseLike<R2>) | null,
  ): PromiseLike<R1 | R2> {
    const m = window.bancSupabase;
    m.lectures.push(this.table);
    let reponse: { data: unknown; error: { message: string } | null };
    if (m.lecturesEnEchec.includes(this.table)) {
      reponse = { data: null, error: { message: `lecture refusée : ${this.table}` } };
    } else {
      const lignes = (m.tables[this.table] ?? []).filter((l) => this.filtres.every((f) => f(l)));
      const copie = JSON.parse(JSON.stringify(lignes)) as Ligne[];
      reponse = { data: this.unique ? (copie[0] ?? null) : copie, error: null };
    }
    return Promise.resolve(reponse).then(ok, ko);
  }
}

const client = {
  /* LOT 2 — la session, pour la lecture de l'accès Photo IA de l'élève. */
  auth: {
    async getUser() {
      const id = window.bancSupabase.utilisateurId;
      return { data: { user: id ? { id } : null }, error: null };
    },
  },
  from(table: string) {
    return new Requete(table);
  },
  async rpc(nom: string, args: Record<string, unknown>) {
    const m = window.bancSupabase;
    m.appelsRpc.push({ nom, args });
    const analyses = m.tables.meal_photo_analyses ?? [];
    const analyse = analyses.find((a) => a.id === args.p_analyse_id);
    if (nom === "enregistrer_analyse_photo") {
      if (analyse === undefined || analyse.status !== "succeeded") {
        return { data: null, error: { message: "ANALYSE_REFUSEE" } };
      }
      const entrees = m.tables.meal_entries ?? (m.tables.meal_entries = []);
      if (entrees.some((e) => e.analysis_id === analyse.id)) return { data: 0, error: null };
      const liste = args.p_entrees as Ligne[];
      for (const [i, e] of liste.entries()) {
        entrees.push({
          id: `entree-${analyse.id}-${i}`,
          consumed_meal_id: analyse.consumed_meal_id,
          analysis_id: analyse.id,
          source_type: e.source_type,
          food_id: e.food_id ?? null,
          product_id: e.product_id ?? null,
          label: e.label ?? "aliment",
          quantity: e.quantity,
          unit: e.unit,
          protein_g: 1,
          carb_g: 1,
          fat_g: 1,
          note: null,
          created_at: "2026-12-10T12:00:00.000Z",
        });
      }
      return { data: liste.length, error: null };
    }
    /*
     * ⚠️ `abandonner_analyse_incertaine` RETIRÉE DE LA DOUBLURE LE 12/12/2026 :
     * la fonction SQL est supprimée. Un appel à ce nom tombe désormais dans
     * « RPC non simulée » — et le banc vérifie qu'aucun n'a lieu.
     */
    return { data: null, error: { message: `RPC non simulée : ${nom}` } };
  },
};

export function createSupabaseBrowserClient() {
  return client as never;
}
