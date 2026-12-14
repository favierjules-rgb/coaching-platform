/**
 * DOUBLURE DU CLIENT SUPABASE NAVIGATEUR — banc « accès Photo IA » (LOT 2).
 *
 * ⚠️ SUBSTITUÉE À `@/lib/supabase/browser` PAR LE BANC AU MOMENT DU BUNDLE,
 * jamais importée par le code de l'application. Aucun réseau.
 *
 * Elle reproduit ce dont l'ÉCRAN dépend : la table `photo_ia_autorisations`
 * (lecture filtrée par `in`), une lecture qui échoue, et la RPC
 * `definir_acces_photo_ia` dont la réponse, le délai et l'effet en base sont
 * pilotés par le banc. Elle ne reproduit PAS les droits : qui peut écrire est
 * une propriété de la base, éprouvée par scripts/tests/sql/analyse-photo-autorisations.sh.
 */
export interface MagasinAcces {
  /** La table : `student_id` → `autorise`. Absent = aucune ligne. */
  lignes: Record<string, boolean>;
  lectureEnEchec: boolean;
  lectures: number;
  appelsRpc: { id: string; autorise: boolean }[];
  /** Réponses successives de la RPC ; `"erreur"` = erreur PostgREST. Vide : `enregistre`. */
  reponses: string[];
  /** Vrai : la RPC attend `window.libererRpc()` avant de répondre. */
  retenir: boolean;
  /** Écrit en base APRÈS la RPC, comme un autre écran l'aurait fait. */
  ecritureConcurrente?: Record<string, boolean>;
}

declare global {
  interface Window {
    bancAcces: MagasinAcces;
    libererRpc: () => void;
  }
}

const enAttente: (() => void)[] = [];
if (typeof window !== "undefined") {
  window.libererRpc = () => {
    for (const f of enAttente.splice(0)) f();
  };
}

const client = {
  from(table: string) {
    return {
      select() {
        return {
          async in(_colonne: string, ids: readonly string[]) {
            const m = window.bancAcces;
            m.lectures += 1;
            if (table !== "photo_ia_autorisations" || m.lectureEnEchec) {
              return { data: null, error: { message: "lecture refusée" } };
            }
            const data = ids
              .filter((id) => id in m.lignes)
              .map((id) => ({ student_id: id, autorise: m.lignes[id] }));
            return { data, error: null };
          },
        };
      },
    };
  },
  async rpc(nom: string, args: { p_student_id: string; p_autorise: boolean }) {
    const m = window.bancAcces;
    if (nom !== "definir_acces_photo_ia") return { data: null, error: { message: `RPC non simulée : ${nom}` } };
    m.appelsRpc.push({ id: args.p_student_id, autorise: args.p_autorise });
    if (m.retenir) await new Promise<void>((ok) => enAttente.push(ok));
    const reponse = m.reponses.shift() ?? "enregistre";
    if (reponse === "enregistre") m.lignes[args.p_student_id] = args.p_autorise;
    if (m.ecritureConcurrente) Object.assign(m.lignes, m.ecritureConcurrente);
    if (reponse === "erreur") return { data: null, error: { message: "erreur réseau" } };
    return { data: reponse, error: null };
  },
};

export function createSupabaseBrowserClient() {
  return client as never;
}
