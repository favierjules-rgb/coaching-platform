-- ============================================================================
-- PERFORMANCES — LOT 2, OPTIMISATION E : BRANCHES « ÉLÈVE AFFECTÉ » EN
-- ENSEMBLES CALCULÉS UNE FOIS.
-- Branche perf/lot2-vague1-sql. Décembre 2026.
-- Source : audit « Lot 2 — Audit SQL / RLS » (document de projet
-- `claude/lot2-audit-sql-rls.md`, optimisation E, sections 3, 4, 7, 8 et
-- annexe B).
-- ============================================================================
--
-- CE QUI CHANGE : quatre fonctions d'ensemble dans un schéma interne
-- `rls_interne` (non exposé), et les cinq politiques `*_select_assigned_student`
-- de workout_sessions, program_weeks, training_blocks, workout_exercises et
-- training_prescriptions, qui s'appuient dessus.
--
-- CE QUI NE CHANGE PAS : aucune autre politique (calendrier et notifications
-- compris), aucune fonction existante (H, `programme_lisible`… intacts),
-- aucune donnée. A2 n'est pas réintroduit : les politiques staff des séances
-- et semaines restent sur `programme_lisible`.
--
-- ⚠️ ÉCART DE TEXTE AVEC LE PROTOTYPE DE L'AUDIT : le prototype créait les
-- fonctions dans un schéma `proto` avec USAGE et EXECUTE accordés à `anon`.
-- Ici : schéma `rls_interne`, droits pour `authenticated` seulement (raison
-- ci-dessous, section 1). Le corps des fonctions et des politiques est celui
-- du prototype.
set local search_path = public;
set local lock_timeout = '10s';

-- ════════════════════════════════════════════════════════════════════════════
-- 0. PRÉCONDITIONS
-- ════════════════════════════════════════════════════════════════════════════
-- ⚠️ Empreintes relevées le 19/12/2026 sur la base reconstruite depuis la
-- branche (origin/main fbe0001 + vague 1 + H), sous `search_path = public`.
create temp table e_attendu_avant (t text, p text, h text) on commit drop;
insert into e_attendu_avant (t, p, h) values
  ('program_weeks', 'program_weeks_select_assigned_student', '5fd3e91e5b144c1dbefcdb158bcbabf1'),
  ('training_blocks', 'training_blocks_select_assigned_student', '3dcb840561ef12ab652583f81497ac4d'),
  ('training_prescriptions', 'training_prescriptions_select_assigned_student', 'c035049bed348d5f9eae072a7573bda5'),
  ('workout_exercises', 'workout_exercises_select_assigned_student', '371f9651440ea95d6065ff1c0c19eac9'),
  ('workout_sessions', 'workout_sessions_select_assigned_student', 'ef0186341e6df41e015ea5ad25849679');
create temp table e_hors_perimetre on commit drop as
  select schemaname::text s, tablename::text t, policyname::text p, md5(cmd||':'||permissive||':'||roles::text||':'||coalesce(qual,'∅')||'|'||coalesce(with_check,'∅')) h
    from pg_policies
   where (schemaname, tablename, policyname) not in (select 'public', t, p from e_attendu_avant);

do $pre$
declare v_ecarts text;
begin
  select string_agg(a.t||'.'||a.p, ', ') into v_ecarts
    from e_attendu_avant a
    left join (select tablename::text t, policyname::text p, md5(cmd||':'||permissive||':'||roles::text||':'||coalesce(qual,'∅')||'|'||coalesce(with_check,'∅')) h
                 from pg_policies where schemaname = 'public') e using (t, p)
   where e.h is distinct from a.h;
  if v_ecarts is not null then
    raise exception 'E — écart avec l''état attendu, migration annulée : %', v_ecarts;
  end if;
  if to_regprocedure('rls_interne.programme_ids_eleve()') is not null then
    raise exception 'E — rls_interne.programme_ids_eleve() existe déjà';
  end if;
  if to_regprocedure('rls_interne.seance_ids_eleve()') is not null then
    raise exception 'E — rls_interne.seance_ids_eleve() existe déjà';
  end if;
  if to_regprocedure('rls_interne.bloc_ids_eleve()') is not null then
    raise exception 'E — rls_interne.bloc_ids_eleve() existe déjà';
  end if;
  if to_regprocedure('rls_interne.exercice_ids_eleve()') is not null then
    raise exception 'E — rls_interne.exercice_ids_eleve() existe déjà';
  end if;
  -- Le schéma, s'il existe déjà (B après E), doit avoir exactement les droits posés par E.
  if exists (select 1 from pg_namespace where nspname = 'rls_interne')
     and (select nspacl::text from pg_namespace where nspname = 'rls_interne')
         is distinct from '{postgres=UC/postgres,authenticated=U/postgres}' then
    raise exception 'E — droits inattendus sur le schéma rls_interne';
  end if;
end
$pre$;

-- ════════════════════════════════════════════════════════════════════════════
-- 1. SCHÉMA INTERNE — NON EXPOSÉ PAR POSTGREST
-- ════════════════════════════════════════════════════════════════════════════
-- ⚠️ `supabase/config.toml` expose `public` et `graphql_public` seulement
-- (`[api] schemas`). Un schéma absent de cette liste n'a aucun point d'entrée
-- REST ni RPC. Liste réellement configurée en production : à confirmer dans le
-- tableau de bord (API → Exposed schemas) ; la valeur par défaut est la même.
-- ⚠️ Mesuré en production (lecture seule, 19/12/2026) : les privilèges par
-- défaut de `postgres` ne couvrent que `public` et `storage`. Dans un schéma
-- neuf, une fonction reçoit donc le droit EXECUTE par défaut de PUBLIC : il
-- est retiré explicitement ci-dessous.
-- USAGE et EXECUTE sont accordés à `authenticated` SEULEMENT : une politique
-- RLS appelle ses fonctions avec les droits de l'utilisateur qui interroge.
-- `anon` ne les reçoit pas. Il n'en a pas besoin : sur ces tables, la
-- politique staff appelle déjà `programme_lisible`, `seance_lisible`… qu'anon
-- ne peut pas exécuter ; sa requête échouait (42501) et échoue de même.
create schema if not exists rls_interne;
revoke all on schema rls_interne from public;
grant usage on schema rls_interne to authenticated;

-- ════════════════════════════════════════════════════════════════════════════
-- 2. LES QUATRE ENSEMBLES ÉLÈVE
-- ════════════════════════════════════════════════════════════════════════════
-- Chacun rend des identifiants de l'élève CONNECTÉ et de lui seul
-- (`current_student_id()`), ou rien pour un compte sans fiche élève. Appelés
-- directement, ils ne révèlent rien que l'élève ne puisse déjà lire.
create function rls_interne.programme_ids_eleve()
returns setof uuid
language sql
stable
security definer
set search_path = public, pg_temp
as $fn$
  select p.id
    from public.programs p
    join public.assignments a on a.content_type = 'programme' and a.content_id = p.id
   where a.student_id = (select public.current_student_id())
     and p.publication_status = 'published';
$fn$;

create function rls_interne.seance_ids_eleve()
returns setof uuid
language sql
stable
security definer
set search_path = public, pg_temp
as $fn$
  select s.id from public.workout_sessions s
   where s.program_id in (select rls_interne.programme_ids_eleve());
$fn$;

create function rls_interne.bloc_ids_eleve()
returns setof uuid
language sql
stable
security definer
set search_path = public, pg_temp
as $fn$
  select b.id from public.training_blocks b
   where b.session_id in (select rls_interne.seance_ids_eleve());
$fn$;

create function rls_interne.exercice_ids_eleve()
returns setof uuid
language sql
stable
security definer
set search_path = public, pg_temp
as $fn$
  select e.id from public.workout_exercises e
   where e.session_id in (select rls_interne.seance_ids_eleve());
$fn$;

revoke execute on function rls_interne.programme_ids_eleve() from public;
revoke execute on function rls_interne.seance_ids_eleve()    from public;
revoke execute on function rls_interne.bloc_ids_eleve()      from public;
revoke execute on function rls_interne.exercice_ids_eleve()  from public;
grant  execute on function rls_interne.programme_ids_eleve() to authenticated;
grant  execute on function rls_interne.seance_ids_eleve()    to authenticated;
grant  execute on function rls_interne.bloc_ids_eleve()      to authenticated;
grant  execute on function rls_interne.exercice_ids_eleve()  to authenticated;

-- ════════════════════════════════════════════════════════════════════════════
-- 3. LES CINQ POLITIQUES « ÉLÈVE AFFECTÉ »
-- ════════════════════════════════════════════════════════════════════════════
-- Avant : un EXISTS par ligne, joignant assignments, programs, workout_sessions
-- (et training_blocks / workout_exercises), chaque table jointe étant à son
-- tour soumise à la RLS de l'utilisateur. Après : un ensemble calculé une fois.
--
-- Lemme (audit, section 4), vérifié sur les définitions actuelles :
--   • compte sans fiche élève : `current_student_id()` vaut NULL ; l'ancienne
--     jointure exige `a.student_id = NULL` → faux ; la nouvelle rend un
--     ensemble vide → `coalesce(…, false)` → faux.
--   • élève : chaque ligne de la jointure SECURITY DEFINER satisfait déjà la
--     politique « élève » de sa propre table : `assignments_select_self_or_staff`
--     (student_id = élève), `programs_select_assigned_student` (publié et
--     affecté), et les politiques « élève affecté » de workout_sessions,
--     training_blocks et workout_exercises, qui portent exactement la même
--     condition. La RLS des tables jointes ne retire donc aucune ligne :
--     contourner cette RLS dans l'ensemble ne change pas le résultat.
--   • `coalesce(…, false)` : l'ancienne forme rend `false`, jamais NULL.
alter policy workout_sessions_select_assigned_student on public.workout_sessions
  using (coalesce(program_id in (select rls_interne.programme_ids_eleve()), false));
alter policy program_weeks_select_assigned_student on public.program_weeks
  using (coalesce(program_id in (select rls_interne.programme_ids_eleve()), false));
alter policy training_blocks_select_assigned_student on public.training_blocks
  using (coalesce(session_id in (select rls_interne.seance_ids_eleve()), false));
alter policy workout_exercises_select_assigned_student on public.workout_exercises
  using (coalesce(session_id in (select rls_interne.seance_ids_eleve()), false));
alter policy training_prescriptions_select_assigned_student on public.training_prescriptions
  using (coalesce(exercise_id in (select rls_interne.exercice_ids_eleve()), false)
         or coalesce(block_id in (select rls_interne.bloc_ids_eleve()), false));

-- ════════════════════════════════════════════════════════════════════════════
-- POSTCONDITIONS
-- ════════════════════════════════════════════════════════════════════════════
create temp table e_attendu_apres (t text, p text, h text) on commit drop;
insert into e_attendu_apres (t, p, h) values
  ('program_weeks', 'program_weeks_select_assigned_student', 'e87d282bafccd4fbabf9d5ca6749a24f'),
  ('training_blocks', 'training_blocks_select_assigned_student', '04d475f241d5c1ea2d78849ff36dc784'),
  ('training_prescriptions', 'training_prescriptions_select_assigned_student', 'c8895148c8238b148c0d1b4246259f5e'),
  ('workout_exercises', 'workout_exercises_select_assigned_student', '04d475f241d5c1ea2d78849ff36dc784'),
  ('workout_sessions', 'workout_sessions_select_assigned_student', 'e87d282bafccd4fbabf9d5ca6749a24f');
do $post$
declare v_ecarts text; v_n int;
begin
  -- 1. Les politiques modifiées ont exactement la définition testée.
  select string_agg(a.t||'.'||a.p, ', ') into v_ecarts
    from e_attendu_apres a
    left join (select tablename::text t, policyname::text p, md5(cmd||':'||permissive||':'||roles::text||':'||coalesce(qual,'∅')||'|'||coalesce(with_check,'∅')) h
                 from pg_policies where schemaname = 'public') e using (t, p)
   where e.h is distinct from a.h;
  if v_ecarts is not null then raise exception 'E — définition inattendue : %', v_ecarts; end if;
  -- 2. Aucune autre politique, de quelque schéma que ce soit, n'a bougé.
  select count(*) into v_n from e_hors_perimetre h
    full join (select schemaname::text s, tablename::text t, policyname::text p, md5(cmd||':'||permissive||':'||roles::text||':'||coalesce(qual,'∅')||'|'||coalesce(with_check,'∅')) h
                 from pg_policies
                where (schemaname, tablename, policyname) not in (select 'public', t, p from e_attendu_avant)) e
      using (s, t, p)
   where h.h is distinct from e.h;
  if v_n <> 0 then raise exception 'E — % politique(s) hors périmètre modifiée(s)', v_n; end if;
  -- 3. Schéma : propriétaire postgres, USAGE pour authenticated seulement.
  if (select nspacl::text from pg_namespace where nspname = 'rls_interne')
       is distinct from '{postgres=UC/postgres,authenticated=U/postgres}'
     or (select nspowner::regrole::text from pg_namespace where nspname = 'rls_interne') <> 'postgres' then
    raise exception 'E — droits inattendus sur le schéma rls_interne';
  end if;
  -- 4. Fonctions : STABLE, SECURITY DEFINER, search_path figé, propriétaire
  --    postgres, EXECUTE pour postgres et authenticated SEULEMENT (ni PUBLIC,
  --    ni anon, ni service_role).
  select count(*) into v_n
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'rls_interne'
     and p.oid in (to_regprocedure('rls_interne.programme_ids_eleve()'), to_regprocedure('rls_interne.seance_ids_eleve()'), to_regprocedure('rls_interne.bloc_ids_eleve()'), to_regprocedure('rls_interne.exercice_ids_eleve()'))
     and p.prosecdef and p.provolatile = 's' and p.proretset
     and p.proconfig = array['search_path=public, pg_temp']
     and p.proowner = 'postgres'::regrole
     and p.proacl::text = '{postgres=X/postgres,authenticated=X/postgres}';
  if v_n <> 4 then
    raise exception 'E — fonctions mal déclarées : % conforme(s) sur 4', v_n;
  end if;
  if has_function_privilege('anon', 'rls_interne.programme_ids_eleve()', 'execute')
     or has_schema_privilege('anon', 'rls_interne', 'usage') then
    raise exception 'E — anon peut atteindre rls_interne';
  end if;
end
$post$;
