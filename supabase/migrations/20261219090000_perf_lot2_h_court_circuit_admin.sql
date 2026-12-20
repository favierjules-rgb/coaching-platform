-- ============================================================================
-- PERFORMANCES — LOT 2, VAGUE 2 : H, COURT-CIRCUIT ADMINISTRATEUR EN TÊTE DE
-- `programme_lisible` ET `programme_ecrivable`.
-- Branche perf/lot2-vague1-sql. Décembre 2026.
-- Source : audit « Lot 2 — Audit SQL / RLS » (document de projet
-- `claude/lot2-audit-sql-rls.md`, optimisation H, sections 3, 4 et 8).
-- ============================================================================
--
-- ════════════════════════════════════════════════════════════════════════════
-- CE QUI CHANGE
-- ════════════════════════════════════════════════════════════════════════════
-- Dans les deux fonctions, `coalesce(public.is_admin(), false) or` est ajouté
-- EN TÊTE du filtre. Le reste du corps est recopié À L'IDENTIQUE, caractère
-- pour caractère, y compris le `coalesce(public.is_admin(), false)` déjà
-- présent dans la branche des programmes modèles : nouvelle forme =
-- `is_admin() OU ancienne forme`.
--
-- ⚠️ ÉCART DE TEXTE AVEC LE PROTOTYPE DE L'AUDIT (annexe B, proto-H) : le
-- prototype retirait ce `is_admin()` intérieur, devenu redondant. Il est
-- conservé ici pour que l'ancienne condition subsiste mot pour mot. Les deux
-- formes sont équivalentes (preuve ci-dessous) ; le coût mesuré est le même.
--
-- ════════════════════════════════════════════════════════════════════════════
-- POURQUOI C'EST SANS EFFET SUR LES DROITS — LEMME `is_admin() ⇒ ancienne forme`
-- ════════════════════════════════════════════════════════════════════════════
-- Pour tout programme existant, si `is_admin()` est vrai :
--   • programme modèle (`owner_student_id` NULL) : la branche contient déjà
--     `coalesce(public.is_admin(), false)` → vraie ;
--   • copie individuelle (`owner_student_id` non NULL) :
--     – `est_staff_global()` vaut `is_admin() ∨ …` → vrai, donc
--       `categories_lecture()` et `categories_ecriture()` contiennent
--       'entrainement' ;
--     – `student_ids_portee()` rend `select s.id from students s where
--       is_admin()` → TOUS les élèves ;
--     – `programs_owner_student_id_fkey` (validée, non différable, ON DELETE
--       CASCADE) garantit que `owner_student_id` est un `students.id` ;
--     → `owner_student_id ∈ student_ids_entrainement_lecture()` (resp.
--       `_ecriture()`) → vraie.
-- `is_admin()` ne dépend que de `profiles.role = 'admin'`, pas de la fiche
-- coach : le lemme vaut pour l'administrateur avec ou sans fiche.
-- Si `is_admin()` est faux, le nouveau disjoint est faux et la fonction rend
-- exactement l'ancienne valeur. `exists` ne rend jamais NULL.
--
-- ════════════════════════════════════════════════════════════════════════════
-- CE QUI NE CHANGE PAS
-- ════════════════════════════════════════════════════════════════════════════
-- Signature, `STABLE`, `SECURITY DEFINER`, `search_path = public, pg_temp`,
-- propriétaire et droits d'exécution (`CREATE OR REPLACE` les conserve ;
-- vérifié en postcondition). Aucune politique, aucune autre fonction, aucune
-- donnée. Calendrier, notifications, A2, E et B : non touchés.
--
-- ⚠️ Mesuré le 19/12/2026, lecture seule en production : `prosrc` des deux
-- fonctions identique au dépôt (md5 f12b672b… et 25b07a65…), propriétaire
-- `postgres` (BYPASSRLS), droits `{postgres,authenticated,service_role}=X`,
-- 44 profils, 31 programmes. La précondition fige ces valeurs.

-- ════════════════════════════════════════════════════════════════════════════
-- 0. PRÉCONDITIONS — LES DEUX FONCTIONS SONT EXACTEMENT CELLES DE L'AUDIT
-- ════════════════════════════════════════════════════════════════════════════
create temp table h_attributs_avant on commit drop as
  select p.proname::text nom, p.proowner, p.proacl::text acl, p.proconfig::text config,
         p.prosecdef, p.provolatile, p.proparallel, p.proleakproof, p.prorettype, p.proargtypes::text args
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname in ('programme_lisible', 'programme_ecrivable');

do $pre$
declare v_n int;
begin
  select count(*) into v_n
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public'
     and ( (p.proname = 'programme_lisible'   and md5(p.prosrc) = 'f12b672b9b9b1240497c2a523ae86e6c')
        or (p.proname = 'programme_ecrivable' and md5(p.prosrc) = '25b07a6579936501d2c976b7a3dfaf6d') )
     and p.pronargs = 1 and p.proargtypes[0] = 'uuid'::regtype
     and p.prosecdef and p.provolatile = 's'
     and p.proconfig = array['search_path=public, pg_temp']
     and p.proowner = 'postgres'::regrole
     and p.proacl::text = '{postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}';
  if v_n <> 2 then
    raise exception 'H — écart avec l''audit, migration annulée : % fonction(s) conforme(s) sur 2', v_n;
  end if;
  select count(*) into v_n from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname in ('programme_lisible', 'programme_ecrivable');
  if v_n <> 2 then
    raise exception 'H — surcharge inattendue : % fonction(s) de ce nom', v_n;
  end if;
  -- Le lemme repose sur la clé étrangère du propriétaire.
  if not exists (
    select 1 from pg_constraint
     where conname = 'programs_owner_student_id_fkey'
       and conrelid = 'public.programs'::regclass and confrelid = 'public.students'::regclass
       and contype = 'f' and convalidated and not condeferrable) then
    raise exception 'H — la clé étrangère programs.owner_student_id → students est absente, non validée ou différable';
  end if;
end
$pre$;

-- ════════════════════════════════════════════════════════════════════════════
-- 1. LES DEUX FONCTIONS
-- ════════════════════════════════════════════════════════════════════════════
create or replace function public.programme_lisible(p_program_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $fn$
  select exists (
    select 1 from public.programs p
     where p.id = p_program_id
       and (
         -- ⚠️ H : court-circuit administrateur. Implique le reste (voir l'en-tête).
         coalesce(public.is_admin(), false)
         or
         ( p.owner_student_id is not null
           and p.owner_student_id in (select public.student_ids_entrainement_lecture()) )
         or
         ( p.owner_student_id is null
           and ( coalesce(public.is_admin(), false)
                 or ( p.coach_id is not null
                      and p.coach_id in (select public.coach_ids_portee())
                      and 'entrainement' in (select public.categories_lecture()) ) ) )
       )
  );
$fn$;

create or replace function public.programme_ecrivable(p_program_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $fn$
  select exists (
    select 1 from public.programs p
     where p.id = p_program_id
       and (
         -- ⚠️ H : court-circuit administrateur. Implique le reste (voir l'en-tête).
         coalesce(public.is_admin(), false)
         or
         ( p.owner_student_id is not null
           and p.owner_student_id in (select public.student_ids_entrainement_ecriture()) )
         or
         ( p.owner_student_id is null
           and ( coalesce(public.is_admin(), false)
                 or ( p.coach_id is not null
                      and p.coach_id in (select public.coach_ids_portee())
                      and 'entrainement' in (select public.categories_ecriture()) ) ) )
       )
  );
$fn$;

-- ════════════════════════════════════════════════════════════════════════════
-- 2. POSTCONDITIONS ET PREUVE SUR LES DONNÉES PRÉSENTES
-- ════════════════════════════════════════════════════════════════════════════
do $post$
declare
  v_n int; v_u uuid; v_desaccords bigint := 0; v_identites int := 0;
  v_claims text := current_setting('request.jwt.claims', true);
begin
  -- 1. Corps attendus.
  select count(*) into v_n
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public'
     and ( (p.proname = 'programme_lisible'   and md5(p.prosrc) = '529c2745664da50196fc44aa736d72bf')
        or (p.proname = 'programme_ecrivable' and md5(p.prosrc) = '3860ec05c68119fb622bd9dd6a528c2a') );
  if v_n <> 2 then
    raise exception 'H — corps inattendu après remplacement : % conforme(s) sur 2', v_n;
  end if;

  -- 2. Attributs inchangés : propriétaire, droits, search_path, SECURITY
  --    DEFINER, STABLE, parallélisme, signature.
  select count(*) into v_n
    from h_attributs_avant a
    join (select p.proname::text nom, p.proowner, p.proacl::text acl, p.proconfig::text config,
                 p.prosecdef, p.provolatile, p.proparallel, p.proleakproof, p.prorettype, p.proargtypes::text args
            from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.proname in ('programme_lisible', 'programme_ecrivable')) b
      using (nom)
   where (a.proowner, a.acl, a.config, a.prosecdef, a.provolatile, a.proparallel, a.proleakproof, a.prorettype, a.args)
         is not distinct from
         (b.proowner, b.acl, b.config, b.prosecdef, b.provolatile, b.proparallel, b.proleakproof, b.prorettype, b.args);
  if v_n <> 2 then
    raise exception 'H — attributs modifiés : % fonction(s) inchangée(s) sur 2', v_n;
  end if;

  -- 3. PREUVE sur les données présentes : pour chaque identité connue
  --    (profils, fiches coach, fiches élève, et l'absence d'identité), chaque
  --    programme, la nouvelle fonction rend EXACTEMENT l'appartenance à
  --    l'ensemble historique non modifié (`program_ids_lecture()` /
  --    `program_ids_ecriture()`, dont les prédicats sont la transcription
  --    littérale — `20261028090000`). `set_config(…, true)` est local à la
  --    transaction ; la valeur d'origine est restaurée à la fin.
  for v_u in
    select null::uuid
    union select user_id from public.profiles where user_id is not null
    union select user_id from public.coaches  where user_id is not null
    union select user_id from public.students where user_id is not null
  loop
    perform set_config('request.jwt.claims',
      case when v_u is null then '{"role":"anon"}'
           else json_build_object('sub', v_u, 'role', 'authenticated')::text end, true);
    select count(*) into v_n
      from public.programs p
     where public.programme_lisible(p.id)   is distinct from (p.id in (select public.program_ids_lecture()))
        or public.programme_ecrivable(p.id) is distinct from (p.id in (select public.program_ids_ecriture()));
    v_desaccords := v_desaccords + v_n;
    v_identites := v_identites + 1;
  end loop;
  perform set_config('request.jwt.claims', coalesce(v_claims, ''), true);
  if v_desaccords <> 0 then
    raise exception 'H — ÉQUIVALENCE ROMPUE : % désaccord(s) sur % identité(s)', v_desaccords, v_identites;
  end if;
  raise notice 'H — preuve : 0 désaccord, % identité(s) × % programme(s) × 2 fonctions',
    v_identites, (select count(*) from public.programs);
end
$post$;
