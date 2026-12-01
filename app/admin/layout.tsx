import type { ReactNode } from "react";

import { AdminShell } from "@/components/admin/AdminShell";
import { SessionProvider } from "@/components/auth/SessionProvider";
import { TirerPourActualiser } from "@/components/pwa/TirerPourActualiser";
import { requireAdminOrCoach } from "@/lib/supabase/guards";

export default async function AdminAreaLayout({ children }: { children: ReactNode }) {
  await requireAdminOrCoach();
  /*
    ⚠️ LE MÊME SURVEILLANT QUE CÔTÉ ÉLÈVE, ET POUR LA MÊME RAISON. Un coach qui
    revient sur l'application après plusieurs heures subissait exactement le
    même défaut : cookie renouvelé côté navigateur, arbre serveur périmé, et
    un écran d'administration sans données jusqu'au rechargement.
  */
  return (
    <SessionProvider>
      {/*
        Le même geste côté coach : un coach consulte son planning depuis un
        téléphone exactement comme un élève. Le registre enveloppe les pages
        pour la même raison que dans l'espace élève.
      */}
      <TirerPourActualiser>
        <AdminShell>{children}</AdminShell>
      </TirerPourActualiser>
    </SessionProvider>
  );
}
