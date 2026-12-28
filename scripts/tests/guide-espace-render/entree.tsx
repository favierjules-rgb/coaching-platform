/**
 * HARNAIS — LE VRAI `GuideEspace`, LA VRAIE `GuideDecouverte`, DANS CHROMIUM.
 *
 * Injectés : le client Supabase (`reseau.ts`) et le routeur de Next. La page
 * rend, pour la route courante, une ancre `data-guide` de chaque étape de la
 * visite correspondante — c'est le signal réel que `GuideEspace` attend.
 */
import { createElement, useEffect, useState, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import {
  PathParamsContext,
  PathnameContext,
  SearchParamsContext,
} from "next/dist/shared/lib/hooks-client-context.shared-runtime";

import { GuideEspace } from "@/components/guide/GuideEspace";
import { espaceGuidePour } from "@/lib/guide-categories";

const fenetre = window as unknown as {
  __CHEMIN: string;
  __naviguer?: (chemin: string) => void;
  __APPELS: string[];
};
fenetre.__APPELS ??= [];

function Ancres({ chemin }: { chemin: string }) {
  const espace = espaceGuidePour(chemin);
  return createElement(
    "main",
    null,
    createElement("h1", null, `Page ${chemin}`),
    ...(espace?.etapes ?? []).map((etape) =>
      createElement("div", { key: etape.id, "data-guide": etape.cible, style: { height: 40 } }, etape.titre),
    ),
  );
}

function Application(): ReactNode {
  const [chemin, setChemin] = useState(fenetre.__CHEMIN ?? "/dashboard");
  useEffect(() => {
    fenetre.__naviguer = setChemin;
  }, []);
  const routeur = {
    push: (url: string) => setChemin(url),
    replace: (url: string) => setChemin(url),
    refresh: () => {},
    back: () => {},
    forward: () => {},
    prefetch: async () => {},
  } as unknown as Parameters<typeof AppRouterContext.Provider>[0]["value"];
  return createElement(
    AppRouterContext.Provider,
    { value: routeur },
    createElement(
      PathnameContext.Provider,
      { value: chemin },
      createElement(
        SearchParamsContext.Provider,
        { value: new URLSearchParams() },
        createElement(
          PathParamsContext.Provider,
          { value: {} },
          createElement(GuideEspace),
          createElement(Ancres, { key: chemin, chemin }),
        ),
      ),
    ),
  );
}

createRoot(document.getElementById("racine")!).render(createElement(Application));
