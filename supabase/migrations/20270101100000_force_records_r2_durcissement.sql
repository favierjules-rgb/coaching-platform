-- ════════════════════════════════════════════════════════════════════════════
-- FORCE — LOT R2, DURCISSEMENT (01/01/2027) — migration COMPLÉMENTAIRE
-- ════════════════════════════════════════════════════════════════════════════
-- Corrige les écarts relevés par l'audit R2 du 01/01/2027, sans modifier la
-- migration 20261231120000 (règle du projet : une migration écrite ne se
-- réécrit pas ; corrections = migration complémentaire).
--
-- 1. AJOUT SEULEMENT, STRICT.
--    ⚠️ Mesuré à l'audit : aucun déclencheur BEFORE DELETE ; `service_role`
--    (qui reçoit `grant all` en R2) et `postgres` pouvaient supprimer une
--    entrée non référencée — la dernière correction, une annulation — et faire
--    revenir l'état antérieur sans trace. Désormais :
--      · BEFORE DELETE : refus, sauf la suppression EN CASCADE d'un élève
--        (exécutée par la clé étrangère, donc sous un autre déclencheur, et
--        l'élève n'existe plus) ;
--      · BEFORE TRUNCATE : refus ;
--      · `service_role` perd UPDATE, DELETE et TRUNCATE (il garde SELECT et
--        INSERT ; la cascade d'une suppression d'élève s'exécute avec les
--        droits du propriétaire de la table, pas ceux de l'appelant).
--    ⚠️ Limite connue, non contournable en SQL : un superutilisateur peut
--    désactiver les déclencheurs (`session_replication_role = replica`,
--    `alter table … disable trigger`). Aucun rôle applicatif ne le peut.
--
-- 2. AUTEUR IMMUABLE.
--    ⚠️ Mesuré à l'audit : l'exception « mise à NULL de `cree_par` par la clé
--    étrangère » admettait aussi un UPDATE manuel privilégié identique. Les
--    deux exceptions (retour de séance supprimé, compte auteur supprimé) ne
--    valent plus que sous un autre déclencheur (`pg_trigger_depth() > 1`, la
--    clé étrangère) ET si la ligne référencée n'existe plus.
--
-- 3. DATE DE RÉALISATION.
--    Une date postérieure à la date du jour PARISIENNE est refusée à
--    l'insertion (fuseau métier du projet : `FUSEAU_METIER` =
--    « Europe/Paris »). Les dates impossibles (« 2026-02-30 ») sont déjà
--    refusées par le type `date`. Les lignes existantes ne sont jamais
--    relues : aucun record historique n'est invalidé.
--
-- 4. ANNULER UNE CORRECTION RÉTABLIT LA VALEUR PRÉCÉDENTE (règle validée par
--    le propriétaire le 01/01/2027).
--    ⚠️ Avant : annuler C (correction de A) ne laissait AUCUNE valeur en
--    vigueur. Désormais, annuler une entrée E qui remplace P crée une entrée
--    de RÉTABLISSEMENT : `remplace_id = E`, `annule = false`, les valeurs de
--    P (charge, unité, statut, date), et `retablit_id = P`. A, C et toute
--    entrée existante restent intactes. Annuler une saisie d'origine (sans
--    prédécesseur) reste une annulation pure, comme en R2. Annuler un
--    rétablissement rétablit à son tour la valeur qu'il avait remplacée
--    (annulations successives). Chaîne linéaire (index unique de R2) et
--    aucune référence choisie par le client : `retablit_id` est imposé par
--    la base.
--    ⚠️ `retablit_id` sans index dédié : ses lignes ne se suppriment qu'avec
--    l'élève (cascade), jamais une à une.
--
-- CE QUE CETTE MIGRATION NE TOUCHE PAS : les politiques RLS de R2, la table
-- `exercise_set_feedback`, les migrations R3 à R5, le registre et la fonction
-- de détection (R5 n'annule que des entrées sans prédécesseur : annulation
-- pure, inchangée).
-- Retour arrière : docs/force-r2-durcissement-retour-arriere.sql.
-- ════════════════════════════════════════════════════════════════════════════

set local search_path = public;
set local lock_timeout = '10s';
set local statement_timeout = '120s';

-- ── 1. TRAÇABILITÉ DU RÉTABLISSEMENT ─────────────────────────────────────────
alter table public.student_strength_records
  add column retablit_id uuid references public.student_strength_records(id) on delete restrict;

alter table public.student_strength_records
  add constraint student_strength_records_retablissement_check
  check (retablit_id is null
         or (remplace_id is not null and not annule and retablit_id <> id and retablit_id <> remplace_id));

comment on column public.student_strength_records.retablit_id is
  'Rétablissement : entrée dont les valeurs sont rétablies par l''annulation d''une correction (remplace_id = entrée annulée). Imposé par la base, jamais par le client. Durcissement R2.';

-- ── 2. INSERTION : mêmes règles que R2, plus la date et le rétablissement ──
create or replace function public.student_strength_records_avant_insertion()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_cible public.student_strength_records%rowtype;
  v_precedente public.student_strength_records%rowtype;
  v_retour_eleve uuid;
  v_aujourdhui date := (now() at time zone 'Europe/Paris')::date;
begin
  -- Traçabilité non falsifiable : l'auteur et l'instant sont ceux de la base.
  new.cree_par := auth.uid();
  new.cree_le := now();
  -- Le rétablissement n'est JAMAIS choisi par le client.
  new.retablit_id := null;

  if new.workout_feedback_id is not null then
    select wf.student_id into v_retour_eleve
      from public.workout_feedback wf
     where wf.id = new.workout_feedback_id;
    if not found or v_retour_eleve <> new.student_id then
      raise exception 'Record refusé : le retour de séance lié n''appartient pas à cet élève'
        using errcode = 'insufficient_privilege';
    end if;
  end if;

  if new.remplace_id is not null then
    select * into v_cible
      from public.student_strength_records r
     where r.id = new.remplace_id;
    if not found then
      raise exception 'Record refusé : entrée remplacée introuvable (%)', new.remplace_id
        using errcode = 'foreign_key_violation';
    end if;
    if v_cible.student_id <> new.student_id
       or v_cible.exercise_library_id <> new.exercise_library_id
       or v_cible.type_record <> new.type_record then
      raise exception 'Record refusé : une correction vise le même élève, le même exercice et le même type'
        using errcode = 'check_violation';
    end if;
    if v_cible.annule then
      raise exception 'Record refusé : une annulation ne se corrige ni ne s''annule ; saisir une nouvelle entrée'
        using errcode = 'check_violation';
    end if;
    if new.annule and v_cible.remplace_id is not null then
      -- Annuler une correction (ou un rétablissement) : la valeur qu'elle
      -- avait remplacée est RÉTABLIE par cette nouvelle entrée.
      select * into v_precedente
        from public.student_strength_records r
       where r.id = v_cible.remplace_id;
      if not found then
        raise exception 'Record refusé : entrée à rétablir introuvable (%)', v_cible.remplace_id
          using errcode = 'foreign_key_violation';
      end if;
      new.annule := false;
      new.retablit_id := v_precedente.id;
      new.charge_kg := v_precedente.charge_kg;
      new.unite_charge := v_precedente.unite_charge;
      new.statut := v_precedente.statut;
      new.realise_le := v_precedente.realise_le;
    elsif new.annule then
      -- Annulation pure (saisie d'origine) : elle recopie les valeurs de sa
      -- cible, pour que l'historique se lise sans ambiguïté (règle R2).
      new.charge_kg := v_cible.charge_kg;
      new.unite_charge := v_cible.unite_charge;
      new.statut := v_cible.statut;
      new.realise_le := v_cible.realise_le;
    end if;
  end if;

  -- Vérifiée APRÈS les recopies : une annulation ou un rétablissement porte
  -- la date de l'entrée d'origine, jamais celle saisie par le client.
  if new.realise_le > v_aujourdhui then
    raise exception 'Record refusé : date de réalisation future (% > %)', new.realise_le, v_aujourdhui
      using errcode = 'check_violation';
  end if;

  return new;
end;
$$;

-- ── 3. MODIFICATION : seules les mises à NULL par clé étrangère ─────────────
create or replace function public.student_strength_records_ajout_seulement()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- `pg_trigger_depth() > 1` : l'UPDATE vient d'un autre déclencheur (l'action
  -- de la clé étrangère), pas d'une requête directe. La ligne référencée doit
  -- en outre avoir disparu.
  if pg_trigger_depth() > 1 then
    if new.workout_feedback_id is null
       and old.workout_feedback_id is not null
       and not exists (select 1 from public.workout_feedback w where w.id = old.workout_feedback_id)
       and (new.id, new.student_id, new.exercise_library_id, new.type_record, new.charge_kg,
            new.unite_charge, new.statut, new.source, new.realise_le, new.set_number,
            new.remplace_id, new.annule, new.motif, new.cree_par, new.cree_le, new.retablit_id)
           is not distinct from
           (old.id, old.student_id, old.exercise_library_id, old.type_record, old.charge_kg,
            old.unite_charge, old.statut, old.source, old.realise_le, old.set_number,
            old.remplace_id, old.annule, old.motif, old.cree_par, old.cree_le, old.retablit_id) then
      return new;
    end if;
    if new.cree_par is null
       and old.cree_par is not null
       and not exists (select 1 from auth.users u where u.id = old.cree_par)
       and (new.id, new.student_id, new.exercise_library_id, new.type_record, new.charge_kg,
            new.unite_charge, new.statut, new.source, new.realise_le, new.set_number,
            new.remplace_id, new.annule, new.motif, new.workout_feedback_id, new.cree_le, new.retablit_id)
           is not distinct from
           (old.id, old.student_id, old.exercise_library_id, old.type_record, old.charge_kg,
            old.unite_charge, old.statut, old.source, old.realise_le, old.set_number,
            old.remplace_id, old.annule, old.motif, old.workout_feedback_id, old.cree_le, old.retablit_id) then
      return new;
    end if;
  end if;
  raise exception 'Record refusé : l''historique des records est en ajout seulement (corriger = nouvelle entrée)'
    using errcode = 'insufficient_privilege';
end;
$$;

-- ── 4. SUPPRESSION : seulement en cascade d'un élève supprimé ───────────────
create function public.student_strength_records_suppression_protegee()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if pg_trigger_depth() > 1
     and not exists (select 1 from public.students s where s.id = old.student_id) then
    return old;
  end if;
  raise exception 'Record refusé : l''historique des records ne se supprime pas (annuler = nouvelle entrée)'
    using errcode = 'insufficient_privilege';
end;
$$;

create trigger student_strength_records_suppression_protegee
  before delete on public.student_strength_records
  for each row execute function public.student_strength_records_suppression_protegee();

create function public.student_strength_records_vidage_interdit()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'Record refusé : l''historique des records ne se vide pas'
    using errcode = 'insufficient_privilege';
end;
$$;

create trigger student_strength_records_vidage_interdit
  before truncate on public.student_strength_records
  for each statement execute function public.student_strength_records_vidage_interdit();

-- ── 5. PRIVILÈGES ───────────────────────────────────────────────────────────
revoke update, delete, truncate on table public.student_strength_records from service_role;
revoke execute on function public.student_strength_records_suppression_protegee() from public, anon, authenticated;
revoke execute on function public.student_strength_records_vidage_interdit() from public, anon, authenticated;
