-- ════════════════════════════════════════════════════════════════════════════
-- RETOUR ARRIÈRE — FORCE, LOT R2, DURCISSEMENT (migration 20270101100000)
-- ════════════════════════════════════════════════════════════════════════════
-- Rétablit EXACTEMENT l'état laissé par la migration 20261231120000 (lot R2) :
--   · les deux fonctions de déclencheur R2, texte recopié octet pour octet de
--     20261231120000 (la fonction `ajout_seulement` redevient SECURITY
--     INVOKER, comme en R2) ;
--   · suppression des déclencheurs et fonctions de suppression protégée et de
--     vidage interdit ;
--   · suppression de la contrainte et de la colonne `retablit_id` ;
--   · `service_role` retrouve UPDATE, DELETE et TRUNCATE (état R2).
--
-- ⚠️ REFUSÉ S'IL EXISTE DES RÉTABLISSEMENTS. Supprimer `retablit_id` ferait
-- perdre la trace « cette entrée rétablit telle autre » : les lignes
-- resteraient valides (de simples corrections), mais l'historique perdrait
-- une information. Le script s'arrête alors sans rien modifier ; la décision
-- revient au propriétaire.
--
-- Vérifié sur les bancs PostgreSQL jetables (socle réduit et schéma réel sans
-- données) : catalogue après retour arrière = catalogue après R2 (resp. R5).
-- ⚠️ BASE JETABLE D'ABORD. Jamais exécuté en Production sans décision.
-- Ordre : ce script AVANT `docs/force-r2-retour-arriere.sql` (celui-ci ne
-- connaît pas les fonctions ajoutées ici). Sur une base gérée par la CLI
-- Supabase, retirer ensuite la ligne `20270101100000` de
-- `supabase_migrations.schema_migrations`
-- (`supabase migration repair --status reverted 20270101100000`).
-- ════════════════════════════════════════════════════════════════════════════

begin;
set local search_path = public;
set local lock_timeout = '10s';
set local statement_timeout = '120s';

do $$
begin
  if exists (select 1 from public.student_strength_records where retablit_id is not null) then
    raise exception 'Retour arrière refusé : des rétablissements existent (retablit_id renseigné) ; rien n''a été modifié';
  end if;
end $$;

drop trigger student_strength_records_vidage_interdit on public.student_strength_records;
drop trigger student_strength_records_suppression_protegee on public.student_strength_records;
drop function public.student_strength_records_vidage_interdit();
drop function public.student_strength_records_suppression_protegee();

-- Texte R2, recopié de 20261231120000.
create or replace function public.student_strength_records_avant_insertion()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_cible public.student_strength_records%rowtype;
  v_retour_eleve uuid;
begin
  -- Traçabilité non falsifiable : l'auteur et l'instant sont ceux de la base.
  new.cree_par := auth.uid();
  new.cree_le := now();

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
    -- Une annulation ne porte aucune valeur propre : elle recopie celles de
    -- sa cible, pour que l'historique se lise sans ambiguïté.
    if new.annule then
      new.charge_kg := v_cible.charge_kg;
      new.unite_charge := v_cible.unite_charge;
      new.statut := v_cible.statut;
      new.realise_le := v_cible.realise_le;
    end if;
  end if;

  return new;
end;
$$;

-- Texte R2, recopié de 20261231120000 (SECURITY INVOKER explicite, voir l'en-tête).
create or replace function public.student_strength_records_ajout_seulement()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  -- Seule modification admise : la clé étrangère qui remet à NULL le lien vers
  -- un retour de séance supprimé. Toute autre colonne doit rester identique.
  if new.workout_feedback_id is null
     and old.workout_feedback_id is not null
     and (new.id, new.student_id, new.exercise_library_id, new.type_record, new.charge_kg,
          new.unite_charge, new.statut, new.source, new.realise_le, new.set_number,
          new.remplace_id, new.annule, new.motif, new.cree_par, new.cree_le)
         is not distinct from
         (old.id, old.student_id, old.exercise_library_id, old.type_record, old.charge_kg,
          old.unite_charge, old.statut, old.source, old.realise_le, old.set_number,
          old.remplace_id, old.annule, old.motif, old.cree_par, old.cree_le) then
    return new;
  end if;
  -- Même exception pour `cree_par` remis à NULL par la suppression d'un compte.
  if new.cree_par is null
     and old.cree_par is not null
     and (new.id, new.student_id, new.exercise_library_id, new.type_record, new.charge_kg,
          new.unite_charge, new.statut, new.source, new.realise_le, new.set_number,
          new.remplace_id, new.annule, new.motif, new.workout_feedback_id, new.cree_le)
         is not distinct from
         (old.id, old.student_id, old.exercise_library_id, old.type_record, old.charge_kg,
          old.unite_charge, old.statut, old.source, old.realise_le, old.set_number,
          old.remplace_id, old.annule, old.motif, old.workout_feedback_id, old.cree_le) then
    return new;
  end if;
  raise exception 'Record refusé : l''historique des records est en ajout seulement (corriger = nouvelle entrée)'
    using errcode = 'insufficient_privilege';
end;
$$;

alter table public.student_strength_records drop constraint student_strength_records_retablissement_check;
alter table public.student_strength_records drop column retablit_id;

grant update, delete, truncate on table public.student_strength_records to service_role;

commit;
