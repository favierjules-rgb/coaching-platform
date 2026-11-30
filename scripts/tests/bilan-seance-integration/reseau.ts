/**
 * LA FRONTIÈRE RÉSEAU DU HARNAIS B4 — substituée à `@/lib/supabase/browser`.
 *
 * Seule la table `exercise_library` répond avec des données : les fiches du
 * scénario courant (`globalThis.__SCENARIO.fiches`). Toute autre table répond
 * « vide, sans erreur ». Chaque lecture de fiches est CONSIGNÉE
 * (`__LECTURES_FICHES`) pour que le test vérifie quels identifiants ont été
 * demandés — notamment ceux des remplaçants.
 */
interface FicheBrute {
  id: string;
  muscle_group: string;
  secondary_muscles: string[];
}
interface Scenario {
  fiches: FicheBrute[];
  /** `true` : la lecture des fiches échoue tant que `__FICHES_EN_PANNE` vaut vrai. */
}

const g = globalThis as unknown as {
  __SCENARIO?: Scenario;
  __FICHES_EN_PANNE?: boolean;
  __LECTURES_FICHES?: { table: string; colonnes: string; ids: string[] }[];
};

const USER = { id: "11111111-1111-4111-8111-aaaaaaaaaaaa", email: "eleve@example.com" };

function requete(table: string) {
  let colonnes = "";
  let ids: string[] = [];
  const executer = async () => {
    if (table !== "exercise_library") return { data: null, error: null };
    (g.__LECTURES_FICHES ??= []).push({ table, colonnes, ids });
    if (g.__FICHES_EN_PANNE) return { data: null, error: { message: "Load failed" } };
    const fiches = (g.__SCENARIO?.fiches ?? []).filter((f) => ids.includes(f.id));
    return { data: fiches, error: null };
  };
  const chaine = {
    select: (c: string) => {
      colonnes = c;
      return chaine;
    },
    in: (_colonne: string, valeurs: string[]) => {
      ids = valeurs;
      return chaine;
    },
    eq: () => chaine,
    order: () => chaine,
    limit: () => chaine,
    maybeSingle: async () => ({ data: null, error: null }),
    single: async () => ({ data: null, error: null }),
    then: (ok: (v: unknown) => unknown, ko?: (e: unknown) => unknown) => executer().then(ok, ko),
  };
  return chaine;
}

export function createSupabaseBrowserClient() {
  return {
    auth: {
      getSession: async () => ({ data: { session: { user: USER, access_token: "x" } }, error: null }),
      getUser: async () => ({ data: { user: USER }, error: null }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => {} } } }),
    },
    from: (table: string) => requete(table),
    rpc: async () => ({ data: null, error: null }),
    channel: () => {
      const canal = { on: () => canal, subscribe: () => canal };
      return canal;
    },
    removeChannel: () => {},
    storage: { from: () => ({ createSignedUrl: async () => ({ data: null, error: null }) }) },
  } as unknown as ReturnType<typeof import("@/lib/supabase/browser").createSupabaseBrowserClient>;
}
