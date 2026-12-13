-- ════════════════════════════════════════════════════════════════════════════
-- P3 — ANALYSE PHOTO PAR IA : correction de l'anomalie A-01
-- ════════════════════════════════════════════════════════════════════════════
-- Migration créée le 08/12/2026. NON APPLIQUÉE : ni en production, ni sur une
-- branche Supabase, ni sur un projet de test. Elle attend une autorisation
-- explicite.
--
-- Elle ne fait qu'UNE chose : rendre lisible le refus d'une clé
-- d'idempotence vide. Aucune table n'est touchée, aucun privilège n'est
-- ajouté, aucune policy n'est modifiée, le plafond journalier reste à 10 et
-- les règles P1 sont inchangées.
--
-- ⚠️ LE VOCABULAIRE DES VERDICTS GAGNE UNE VALEUR : `cle_invalide`. La liste
-- est NOMMÉE et épuisée au compilateur côté TypeScript
-- (`CodeVerdictOuverture` dans lib/nutrition/droit-analyse.ts, avec
-- `satisfies Record<…>` et un `const jamais: never`). Ajouter la valeur ici
-- sans l'ajouter là-bas ne compilerait pas — c'est voulu.
-- ════════════════════════════════════════════════════════════════════════════

create or replace function public.ouvrir_analyse_photo(
  p_consumed_meal_id uuid,
  p_idempotency_key text
) returns public.verdict_analyse_photo
  language plpgsql
  volatile
  security definer
  set search_path to 'public', 'pg_temp'
as $$
declare
  v_student_id uuid;
  v_kind text;
  v_jour date;
  v_existante public.meal_photo_analyses;
  v_actives integer;
  v_nouvelle_id uuid;
  v_verdict public.verdict_analyse_photo;
begin
  -- ════════════════════════════════════════════════════════════════════════
  -- ⚠️ CORRECTION DE L'ANOMALIE A-01 — LA CLÉ VIDE, REFUSÉE AVANT TOUT
  -- ════════════════════════════════════════════════════════════════════════
  -- Défaut MESURÉ le 07/12/2026 sur un repas vierge : appelée avec
  -- `p_idempotency_key = ''`, la fonction traversait identité, appartenance,
  -- verrou, idempotence et plafond, puis butait sur l'INSERT et levait
  -- `meal_photo_analyses_idempotency_key_not_blank` — une exception
  -- PostgreSQL brute. Son propre commentaire promettait l'inverse : « Ne lève
  -- jamais d'exception métier : elle rend un verdict. »
  --
  -- ⚠️ CE GARDE EST LE PREMIER DE LA FONCTION, ET CE N'EST PAS COSMÉTIQUE.
  -- Placé plus bas, il aurait laissé prendre le verrou consultatif et compter
  -- le plafond pour une demande qui ne pouvait pas aboutir. La contrainte de
  -- table RESTE en place : elle garde l'invariant pour tout autre chemin
  -- d'écriture, ce garde ne fait que rendre le refus lisible.
  if p_idempotency_key is null or length(btrim(p_idempotency_key)) = 0 then
    v_verdict := row('cle_invalide', null, 0)::public.verdict_analyse_photo;
    return v_verdict;
  end if;

  v_student_id := public.current_student_id();
  if v_student_id is null then
    v_verdict := row('repas_inconnu', null, 0)::public.verdict_analyse_photo;
    return v_verdict;
  end if;

  -- ⚠️ APPARTENANCE ET TYPE DE REPAS, DANS LA MÊME LECTURE. Le repas doit
  -- être celui de l'appelant : on ne fait pas confiance à l'identifiant
  -- reçu. Et son `kind` est vérifié contre une liste NOMMÉE — un type de
  -- repas ajouté plus tard devra être autorisé explicitement.
  select cm.kind into v_kind
    from public.consumed_meals cm
   where cm.id = p_consumed_meal_id
     and cm.student_id = v_student_id;

  if v_kind is null or v_kind not in ('prescribed', 'student') then
    v_verdict := row('repas_inconnu', null, 0)::public.verdict_analyse_photo;
    return v_verdict;
  end if;

  v_jour := (now() at time zone 'Europe/Paris')::date;

  -- ⚠️ LE VERROU EST LA GARANTIE DU PLAFOND, ET LUI SEUL.
  -- Les index uniques protègent « une analyse par repas » ; ils ne peuvent
  -- rien pour « dix analyses par jour », qui est un COMPTAGE. Deux
  -- transactions simultanées liraient toutes deux « 9 » et insèreraient
  -- toutes deux : onze. Ce verrou, pris par (élève, jour), les met en file.
  -- Il est `xact` : il tombe avec la transaction, jamais oublié.
  perform pg_advisory_xact_lock(
    hashtext('analyse_photo:' || v_student_id::text),
    hashtext(v_jour::text)
  );

  -- Idempotence D'ABORD : un renvoi de la même requête ne doit jamais être
  -- refusé pour une raison qui n'existe que parce qu'il a déjà réussi.
  select * into v_existante
    from public.meal_photo_analyses a
   where a.consumed_meal_id = p_consumed_meal_id
     and a.idempotency_key = p_idempotency_key;

  if found then
    v_verdict := row('idempotent', v_existante.id, 0)::public.verdict_analyse_photo;
    return v_verdict;
  end if;

  -- Une tentative active sur ce repas ?
  select * into v_existante
    from public.meal_photo_analyses a
   where a.consumed_meal_id = p_consumed_meal_id
     and a.status in ('running', 'succeeded');

  if found then
    if v_existante.status = 'running' then
      v_verdict := row('en_cours', v_existante.id, 0)::public.verdict_analyse_photo;
    else
      v_verdict := row('deja_faite', v_existante.id, 0)::public.verdict_analyse_photo;
    end if;
    return v_verdict;
  end if;

  -- Le plafond. `failed` n'est pas compté : un échec n'a rien consommé chez
  -- SETH, même s'il a pu coûter un appel chez le fournisseur.
  select count(*) into v_actives
    from public.meal_photo_analyses a
   where a.student_id = v_student_id
     and a.status in ('running', 'succeeded')
     and (a.created_at at time zone 'Europe/Paris')::date = v_jour;

  if v_actives >= 10 then
    v_verdict := row('plafond_atteint', null, v_actives)::public.verdict_analyse_photo;
    return v_verdict;
  end if;

  insert into public.meal_photo_analyses (student_id, consumed_meal_id, idempotency_key)
       values (v_student_id, p_consumed_meal_id, p_idempotency_key)
    returning id into v_nouvelle_id;

  v_verdict := row('ouverte', v_nouvelle_id, v_actives + 1)::public.verdict_analyse_photo;
  return v_verdict;
end;
$$;

comment on function public.ouvrir_analyse_photo(uuid, text) is
  'PHOTO REPAS IA — ouvre une tentative, ou dit pourquoi elle ne s''ouvre pas. Transactionnelle : appartenance, type de repas, idempotence, unicité et plafond journalier (10, heure de Paris) sont évalués sous un verrou consultatif pris par (élève, jour). Ne lève jamais d''exception métier : elle rend un verdict, que l''appelant épuise au compilateur. Une clé d''idempotence vide ou blanche rend `cle_invalide` AVANT toute lecture et avant le verrou (correction A-01, 08/12/2026).';

comment on type public.verdict_analyse_photo is
  'PHOTO REPAS IA — issue d''une demande d''ouverture. `code` vaut ouverte | idempotent | en_cours | deja_faite | plafond_atteint | repas_inconnu | cle_invalide. Liste NOMMÉE : le TypeScript l''épuise au compilateur.';
