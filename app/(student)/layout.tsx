import type { ReactNode } from "react";

import { SessionProvider } from "@/components/auth/SessionProvider";
import { GuideDemonstration } from "@/components/guide/GuideDemonstration";
import { GuideEspace } from "@/components/guide/GuideEspace";
import { PreparationCoquille } from "@/components/pwa/PreparationCoquille";
import { SynchronisationOffline } from "@/components/pwa/SynchronisationOffline";
import { TirerPourActualiser } from "@/components/pwa/TirerPourActualiser";
import { SessionRappelPushProvider } from "@/components/student/SessionRappelPushProvider";
import { StudentShell } from "@/components/student/StudentShell";
import { requireStudent } from "@/lib/supabase/guards";

export default async function StudentAreaLayout({
  children,
}: {
  children: ReactNode;
}) {
  await requireStudent();
  return (
    /*
      LA SESSION, SURVEILLÉE UNE SEULE FOIS POUR TOUT L'ESPACE ÉLÈVE.

      ⚠️ ICI, ET PAS DANS LES PAGES, pour la même raison que le provider
      suivant : ce layout n'est pas remonté d'une page à l'autre. Un écouteur
      par page en créerait autant qu'il y a de navigations, et la consigne est
      de ne pas les multiplier. Ne rend rien.
    */
    <SessionProvider>
    {/*
      LE GESTE D'ACTUALISATION, ET LE REGISTRE QUI VA AVEC.

      ⚠️ ICI PLUTÔT QUE DANS `StudentShell` : il doit ENVELOPPER les pages pour
      que chacune puisse enregistrer sa revalidation
      (`useEnregistrerActualisation`). Posé dans la coquille, il serait un
      frère des pages et non leur parent, et le contexte ne les atteindrait
      pas. Il ne rend qu'un indicateur superposé.
    */}
    <TirerPourActualiser>
    {/*
      MÉMOIRE DE SESSION DU RAPPEL PUSH.

      ⚠️ ICI, ET PAS DANS LA PAGE. Ce layout n'est pas remonté quand on passe
      du tableau de bord à la nutrition : seuls les `children` changent. Un
      « Plus tard » enregistré ici survit donc aux changements de route, et
      disparaît au rechargement — c'est-à-dire à la réouverture réelle de
      l'application. Le provider ne tient qu'un booléen : il ne crée aucune
      instance de `useNotificationsPush`.
    */}
    <SessionRappelPushProvider>
    <StudentShell>
      {/*
        Premier des quatre déclencheurs de synchronisation : ouvrir
        l'application suffit à envoyer ce qui attend. Ne rend rien.
      */}
      <SynchronisationOffline />
      {/*
        Dit au service worker quelle page élève est ouverte, pour qu'il en
        garde la coquille. Sans ce message, il n'apprend RIEN d'une session
        de navigation client. Ne rend rien.
      */}
      <PreparationCoquille />
      {/*
        Proposition de visite de l'espace courant. Monté UNE fois ici plutôt
        que page par page : il lit la route et ne rend rien là où aucune
        visite n'est définie.
      */}
      <GuideEspace />
      {/* Ne rend rien hors visite guidée : voir l'en-tête du composant. */}
      <GuideDemonstration />
      {children}
    </StudentShell>
    </SessionRappelPushProvider>
    </TirerPourActualiser>
    </SessionProvider>
  );
}
