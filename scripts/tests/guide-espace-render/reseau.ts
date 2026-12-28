/**
 * Substitut de `@/lib/supabase/browser` pour `guide-espace-render`.
 *
 * ⚠️ IL N'Y A AUCUN RÉSEAU. Le « serveur Auth » est tenu par le test Node
 * (`window.__serveurLire` / `window.__serveurEcrire`, exposées par Playwright),
 * et ce client n'en reproduit que les trois propriétés dont dépend le
 * correctif, relevées dans le code réel :
 *   - `getUser()` interroge le serveur ; il échoue hors ligne ;
 *   - `getSession()` lit la session ENREGISTRÉE sur l'appareil, métadonnées
 *     comprises, sans requête ;
 *   - `updateUser({ data })` s'applique au titulaire de la session — comme
 *     `PUT /auth/v1/user`, qui ne reçoit que le jeton — et fusionne les clés
 *     de premier niveau, puis met à jour la session enregistrée.
 * Aucune méthode ne permet de désigner un autre compte : la seule identité
 * transmise au « serveur » est celle de la session.
 */
type Meta = Record<string, unknown>;
type Fenetre = Window & {
  __serveurLire: (id: string) => Promise<Meta | null>;
  __serveurEcrire: (id: string, donnees: Meta) => Promise<Meta>;
  __AUTH: { horsLigne: boolean; ecrituresRefusees: boolean; retenirGetUser: boolean };
  __libererGetUser?: () => void;
  __APPELS: string[];
};
const f = window as unknown as Fenetre;
const CLE_SESSION = "sb-faux-session";

function sessionEnregistree(): { user: { id: string; user_metadata: Meta } } | null {
  const brut = window.localStorage.getItem(CLE_SESSION);
  return brut ? (JSON.parse(brut) as { user: { id: string; user_metadata: Meta } }) : null;
}

const client = {
  auth: {
    async getSession() {
      f.__APPELS.push("getSession");
      return { data: { session: sessionEnregistree() }, error: null };
    },
    async getUser() {
      f.__APPELS.push("getUser");
      if (f.__AUTH.retenirGetUser) {
        await new Promise<void>((ok) => {
          f.__libererGetUser = ok;
        });
      }
      const session = sessionEnregistree();
      if (f.__AUTH.horsLigne) {
        f.__APPELS.push("getUser:echec");
        throw new TypeError("Failed to fetch");
      }
      if (!session) {
        f.__APPELS.push("getUser:sans-session");
        return { data: { user: null }, error: { message: "Auth session missing!" } };
      }
      const meta = await f.__serveurLire(session.user.id);
      f.__APPELS.push("getUser:fin");
      return { data: { user: { id: session.user.id, user_metadata: meta ?? {} } }, error: null };
    },
    async updateUser(attributs: { data?: Meta }) {
      f.__APPELS.push(`updateUser:${JSON.stringify(Object.keys(attributs.data ?? {}))}`);
      const session = sessionEnregistree();
      const fin = () => f.__APPELS.push("updateUser:fin");
      if (!session) {
        fin();
        return { data: { user: null }, error: { message: "Auth session missing!" } };
      }
      if (f.__AUTH.horsLigne) {
        fin();
        throw new TypeError("Failed to fetch");
      }
      if (f.__AUTH.ecrituresRefusees) {
        fin();
        return { data: { user: null }, error: { message: "refus simulé" } };
      }
      const meta = await f.__serveurEcrire(session.user.id, attributs.data ?? {});
      session.user.user_metadata = meta;
      window.localStorage.setItem(CLE_SESSION, JSON.stringify(session));
      f.__APPELS.push("updateUser:fin");
      return { data: { user: session.user }, error: null };
    },
  },
};

export function createSupabaseBrowserClient() {
  return client;
}
