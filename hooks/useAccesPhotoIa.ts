"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import {
  definirAccesPhotoIa,
  lireAccesPhotoIaParEleve,
  messageDefinitionAcces,
} from "@/lib/supabase/acces-photo-ia-lecture";
import { createSupabaseBrowserClient } from "@/lib/supabase/browser";

/**
 * ════════════════════════════════════════════════════════════════════════════
 * PHOTO IA — LOT 2 : LA CASE « ACCÈS PHOTO IA » DE LA LISTE DES ÉLÈVES
 * ════════════════════════════════════════════════════════════════════════════
 * Charge l'état des élèves affichés et le modifie par
 * `definir_acces_photo_ia`, la seule voie d'écriture. La base décide : un refus
 * (`non_autorise`, `programme_seul`) remet la case dans son état précédent.
 *
 * ⚠️ UNE MODIFICATION À LA FOIS PAR ÉLÈVE. Tant qu'une écriture est en vol,
 * la case de cet élève est désactivée et un second clic est ignoré : deux
 * requêtes contradictoires ne peuvent pas partir de cet écran.
 *
 * ⚠️ APRÈS CHAQUE ÉCRITURE, LA VALEUR EST RELUE EN BASE. Si un autre écran a
 * modifié l'accès entre-temps, c'est la valeur en base qui s'affiche, pas
 * celle que cet écran a supposée.
 */
export interface AccesPhotoIaListe {
  /** Vrai tant que la première lecture n'est pas terminée. */
  readonly chargement: boolean;
  /** La lecture a échoué : aucune case n'est alors modifiable. */
  readonly lectureEnEchec: boolean;
  readonly acces: (studentId: string) => boolean;
  readonly enCours: (studentId: string) => boolean;
  /** Dernier message (succès ou refus) par élève. */
  readonly message: (studentId: string) => { readonly texte: string; readonly erreur: boolean } | null;
  readonly basculer: (studentId: string, autorise: boolean) => Promise<void>;
}

export function useAccesPhotoIa(studentIds: readonly string[], actif: boolean): AccesPhotoIaListe {
  // ⚠️ `chargement` EST DÉRIVÉ : vrai tant que la liste affichée (`cle`) n'a
  // pas encore été lue. Changer de liste rend donc la case inactive jusqu'à la
  // lecture suivante, sans `setState` synchrone dans l'effet.
  const [cleChargee, setCleChargee] = useState<string | null>(null);
  const [lectureEnEchec, setLectureEnEchec] = useState(false);
  const [etat, setEtatBrut] = useState<ReadonlyMap<string, boolean>>(() => new Map());
  // ⚠️ MIROIR SYNCHRONE de l'état : la valeur précédente d'une case doit être
  // connue AU CLIC, pas au prochain rendu.
  const etatRef = useRef<ReadonlyMap<string, boolean>>(new Map());
  const setEtat = useCallback((suivant: ReadonlyMap<string, boolean>) => {
    etatRef.current = suivant;
    setEtatBrut(suivant);
  }, []);
  const [enVol, setEnVol] = useState<ReadonlySet<string>>(() => new Set());
  const enVolRef = useRef<Set<string>>(new Set());
  const [messages, setMessages] = useState<ReadonlyMap<string, { texte: string; erreur: boolean }>>(
    () => new Map(),
  );
  const cle = [...studentIds].sort().join(",");
  const chargement = actif && cleChargee !== cle;

  useEffect(() => {
    if (!actif) return;
    let annule = false;
    async function charger() {
      const supabase = createSupabaseBrowserClient();
      const ids = cle === "" ? [] : cle.split(",");
      const lu = supabase ? await lireAccesPhotoIaParEleve(supabase, ids) : null;
      if (annule) return;
      setLectureEnEchec(lu === null);
      setEtat(lu ?? new Map());
      setCleChargee(cle);
    }
    void charger();
    return () => {
      annule = true;
    };
  }, [actif, cle, setEtat]);

  const basculer = useCallback(async (studentId: string, autorise: boolean) => {
    if (enVolRef.current.has(studentId)) return;
    const supabase = createSupabaseBrowserClient();
    if (!supabase) return;
    enVolRef.current.add(studentId);
    setEnVol(new Set(enVolRef.current));

    const precedent = etatRef.current.get(studentId) === true;
    const optimiste = new Map(etatRef.current);
    optimiste.set(studentId, autorise);
    setEtat(optimiste);

    let resultat: Awaited<ReturnType<typeof definirAccesPhotoIa>> = "indisponible";
    let valeurFinale = precedent;
    try {
      resultat = await definirAccesPhotoIa(supabase, studentId, autorise);
      // ⚠️ LA BASE FAIT FOI : relue après l'écriture, quel qu'en soit le résultat.
      const relu = await lireAccesPhotoIaParEleve(supabase, [studentId]);
      valeurFinale = relu?.get(studentId) ?? (resultat === "enregistre" ? autorise : precedent);
    } finally {
      // ⚠️ Même sur exception inattendue, la case revient à une valeur connue et
      // redevient cliquable : jamais bloquée « en cours ».
      const final = new Map(etatRef.current);
      final.set(studentId, valeurFinale);
      setEtat(final);
      setMessages((courant) => {
        const suivant = new Map(courant);
        suivant.set(studentId, { texte: messageDefinitionAcces(resultat), erreur: resultat !== "enregistre" });
        return suivant;
      });
      enVolRef.current.delete(studentId);
      setEnVol(new Set(enVolRef.current));
    }
  }, [setEtat]);

  return {
    chargement,
    lectureEnEchec,
    acces: (id) => etat.get(id) === true,
    enCours: (id) => enVol.has(id),
    message: (id) => messages.get(id) ?? null,
    basculer,
  };
}
