/**
 * HARNAIS — LA VRAIE COQUILLE ÉLÈVE, LA VRAIE BARRE, LE VRAI CSS.
 *
 * Réels : `StudentShell` (donc le menu burger et la barre du bas), les
 * `<Link>` de Next, le CSS Tailwind compilé depuis `app/globals.css`.
 * Injectés : l'accès Supabase (`acces.ts`), et le routeur de Next — un
 * `push` change réellement le chemin rendu, comme une navigation client.
 *
 * La page contient une longue liste puis un bouton « Dernier élément » : le
 * test vérifie qu'en bas de page il reste visible au-dessus de la barre.
 */
import { createElement, useEffect, useState, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { PathParamsContext, PathnameContext, SearchParamsContext } from "next/dist/shared/lib/hooks-client-context.shared-runtime";

import { StudentShell } from "@/components/student/StudentShell";
import { ThemeProvider } from "@/components/theme/ThemeProvider";

const fenetre = window as unknown as { __PUSH: string[]; __CHEMIN: string; __naviguer?: (chemin: string) => void };
fenetre.__PUSH = [];

function Contenu() {
  return createElement(
    "div",
    null,
    createElement("h1", { className: "text-xl" }, "Page de test"),
    ...Array.from({ length: 40 }, (_, i) => createElement("p", { key: i, className: "py-2" }, `Ligne de contenu ${i + 1}`)),
    createElement("button", { type: "button", id: "dernier", className: "min-h-11 rounded-control border px-4" }, "Dernier élément"),
  );
}

function Application(): ReactNode {
  const [chemin, setChemin] = useState(fenetre.__CHEMIN ?? "/dashboard");
  useEffect(() => {
    fenetre.__naviguer = setChemin;
  }, []);
  const routeur = {
    push: (url: string) => {
      fenetre.__PUSH.push(url);
      setChemin(url);
    },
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
        createElement(PathParamsContext.Provider, { value: {} }, createElement(StudentShell, null, createElement(Contenu))),
      ),
    ),
  );
}

/*
 * NAVIGATION : `<Link>` de Next passe par le routeur interne de l'App Router
 * (`dispatchNavigateAction`), absent hors de Next. On intercepte donc le clic
 * sur un lien en phase de CAPTURE : `preventDefault` seulement (le gestionnaire
 * `onClick` de la barre s'exécute ensuite normalement, et `<Link>` s'arrête en
 * voyant l'événement déjà traité), puis on change le chemin rendu. Ce qui est
 * prouvé : la cible réelle de chaque lien et la réaction de la barre au
 * changement de route — pas le routeur de Next lui-même.
 */
document.addEventListener(
  "click",
  (evenement) => {
    const lien = (evenement.target as Element | null)?.closest?.("a[href]");
    if (!lien) return;
    evenement.preventDefault();
    const href = lien.getAttribute("href")!;
    fenetre.__PUSH.push(href);
    fenetre.__naviguer?.(href);
  },
  true,
);

createRoot(document.getElementById("racine")!).render(createElement(ThemeProvider, null, createElement(Application)));
