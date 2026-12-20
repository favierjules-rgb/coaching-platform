-- ============================================================================
-- PERFORMANCES — LOT 2 : P67, PRÉDICATS D'ENTRAÎNEMENT « APLATIS » (P6) ET
-- CHEMIN ADMINISTRATEUR SÉPARÉ DANS LES POLITIQUES STAFF (P7).
-- Branche perf/lot2-vague1-sql. Décembre 2026.
-- Sources : `claude/lot2-audit-sql-rls.md` ; `claude/perf-lot2-a2bis-investigation.md` ;
-- prototypes `proto-P6.sql` (sha256 cf7977f7…) et `proto-P7.sql` (sha256 54054587…),
-- recopiés MOT POUR MOT dans les sections 1, 2 et 4.
-- ============================================================================
--
-- ════════════════════════════════════════════════════════════════════════════
-- POURQUOI — CAUSES MESURÉES (investigation A2 bis, décor K, track_functions)
-- ════════════════════════════════════════════════════════════════════════════
-- ⚠️ Lecture des séances par un coach assistant : 1 237 ms, dont
-- `programme_lisible` × 1 393 (une fois par ligne pour 29 programmes) →
-- `student_ids_portee` × 966 → `current_staff_id` × 62 629. Une fonction SQL
-- appelée depuis une autre fonction SQL est replanifiée à chaque appel ; les
-- politiques staff, combinées par OU, sont aussi évaluées pour les élèves.
-- ⚠️ Les ensembles (ancienne A2, P3, P4) accélèrent les lectures mais coûtent
-- un temps fixe à CHAQUE instruction : +17 à +51 % sur la sauvegarde groupée
-- des non-administrateurs. Écartés.
--
-- ════════════════════════════════════════════════════════════════════════════
-- CE QUI CHANGE
-- ════════════════════════════════════════════════════════════════════════════
--   1. Les 9 prédicats de `20261028090000` (programme_lisible, programme_ecrivable
--      — dans leur forme H —, seance_*, bloc_entrainement_*, exercice_*,
--      exercice_ecrivable_par_id) gardent leur nom, leur signature, leurs droits
--      et leurs attributs ; leur CORPS lit directement profiles, coaches,
--      collaborateur_permissions, collaborateur_eleves, students et la chaîne
--      programs ← workout_sessions ← training_blocks ← workout_exercises, sans
--      appeler aucune autre fonction que auth.uid().
--   2. Quatre fonctions d'existence `rls_interne.*_existe(uuid)`.
--   3. Les 20 politiques `*_manage_staff_*` de workout_sessions, program_weeks,
--      training_blocks, workout_exercises et training_prescriptions :
--      `case when (select is_admin()) then <existence> else <prédicat> end`.
--      Sur séances et semaines, la branche non-administrateur porte la garde F.
--
-- CE QUI NE CHANGE PAS : les fonctions d'ensemble (`program_ids_*`,
-- `workout_session_ids_*`, `training_block_ids_*`, `workout_exercise_ids_*`) et
-- toutes les fonctions de portée (`is_admin`, `categories_*`, `student_ids_*`,
-- `coach_ids_portee`…) sont conservées telles quelles : elles servent de
-- RÉFÉRENCE à la preuve (section 3) et restent utilisées ailleurs. Aucune
-- autre politique (calendrier et notifications compris), aucune donnée.
-- A2, P1 seul, P2, P3, P4, P5 : non appliqués.
--
-- ════════════════════════════════════════════════════════════════════════════
-- LA RÈGLE MÉTIER, TRANSCRITE (voir proto-P5.sql / proto-P6.sql)
-- ════════════════════════════════════════════════════════════════════════════
--   is_admin()           ⇔ ∃ profiles(user_id = uid, role = 'admin')
--   staff (rôle, id)     = première fiche coaches(user_id = uid, status = 'actif')
--                          ORDER BY created_at, id   (= staff_role(), current_staff_id())
--   est_staff_global()   ⇔ is_admin ∨ staff.role ∈ {admin, assistant}
--   'entrainement' lisible  ⇔ est_staff_global ∨ (staff.role = 'collaborateur' ∧
--                          ∃ collaborateur_permissions(staff.id, 'entrainement'))
--                          (écriture : idem avec niveau = 'ecriture')
--   élève e dans la portée ⇔ is_admin
--                          ∨ staff.role ∈ {admin, assistant} ∧ students(e).coach_id = staff.id
--                          ∨ staff.role = 'collaborateur' ∧ ∃ collaborateur_eleves(staff.id, e)
--   coach c dans la portée ⇔ is_admin ∧ c ∈ coaches
--                          ∨ staff.role ∈ {admin, assistant} ∧ c = staff.id
--                          ∨ staff.role = 'collaborateur' ∧ ∃ élève e de sa liste, students(e).coach_id = c
-- ⚠️ C'EST UNE SECONDE TRANSCRIPTION des fonctions de portée : toute évolution
-- de ces règles devra être reportée ici. La preuve de la section 3 la confronte
-- aux fonctions d'ensemble historiques sur les données présentes.
--
-- ════════════════════════════════════════════════════════════════════════════
-- CHEMIN ADMINISTRATEUR ET CODE D'ERREUR
-- ════════════════════════════════════════════════════════════════════════════
-- Lemme H : is_admin() ⇒ programme_*(p) vrai pour tout programme existant.
-- workout_sessions.program_id, program_weeks.program_id, training_blocks.session_id
-- et workout_exercises.session_id sont NOT NULL avec clé étrangère validée et non
-- différable (précondition 0.3). Donc, pour l'administrateur :
-- seance_*(s) ⇔ la séance s existe ; bloc_*(b) ⇔ le bloc b existe ;
-- exercice_*(s, b) ⇔ s existe ou (b non NULL et b existe) ;
-- exercice_ecrivable_par_id(e) ⇔ l'exercice e existe.
-- ⚠️ Mesuré : le chemin administrateur vérifie l'EXISTENCE du parent (il ne rend
-- pas `true`). Un administrateur qui insère une ligne pointant vers un parent
-- inexistant reste refusé par la politique, avec le MÊME code qu'avant (42501),
-- et non 23503 comme l'investigation l'envisageait pour un chemin `true`.
-- Banc local (décor K) : 13 cas × 4 acteurs (admin avec fiche, admin sans fiche,
-- assistant, collaborateur en écriture), codes SQLSTATE avant/après identiques
-- sur les 52 cas. Les seuls 23503 observés existent déjà AVANT P67 : exercice
-- dont la séance est inexistante mais le bloc existant (ou l'inverse), car
-- exercice_ecrivable(s, b) est un OU sur s et b ; la clé étrangère refuse alors.
-- L'opération reste refusée dans tous les cas.
set local search_path = public;
set local lock_timeout = '10s';
set local statement_timeout = '300s';

-- ════════════════════════════════════════════════════════════════════════════
-- 0. PRÉCONDITIONS — L'ÉTAT DE DÉPART EST EXACTEMENT CELUI MESURÉ
-- ════════════════════════════════════════════════════════════════════════════
create temp table p67_attendu_avant (t text, p text, h text) on commit drop;
insert into p67_attendu_avant (t, p, h) values
  ('workout_sessions', 'workout_sessions_manage_staff_select', 'e1586a836f2dc9bb9761f3158a7b23e6'),
  ('workout_sessions', 'workout_sessions_manage_staff_insert', '97a4b30e0f191d8c03109f091923a7d2'),
  ('workout_sessions', 'workout_sessions_manage_staff_update', '7942ae89610456a43f475f276ec00300'),
  ('workout_sessions', 'workout_sessions_manage_staff_delete', 'e52c8ddd605ecfbf4388efae73a80195'),
  ('program_weeks', 'program_weeks_manage_staff_select', 'e1586a836f2dc9bb9761f3158a7b23e6'),
  ('program_weeks', 'program_weeks_manage_staff_insert', '97a4b30e0f191d8c03109f091923a7d2'),
  ('program_weeks', 'program_weeks_manage_staff_update', '7942ae89610456a43f475f276ec00300'),
  ('program_weeks', 'program_weeks_manage_staff_delete', 'e52c8ddd605ecfbf4388efae73a80195'),
  ('training_blocks', 'training_blocks_manage_staff_select', 'eb0fb5bfa0690c1a1cac57423e9abf3c'),
  ('training_blocks', 'training_blocks_manage_staff_insert', '10f5d70482d57855c601f39563abe54d'),
  ('training_blocks', 'training_blocks_manage_staff_update', '4e5c5e24748bb30be107ae38b7d29c0e'),
  ('training_blocks', 'training_blocks_manage_staff_delete', '7fc563c43c7a92b0e3c605c5659a80e4'),
  ('workout_exercises', 'workout_exercises_manage_staff_select', 'f7655d85cce9ce7b240a669ed727a18b'),
  ('workout_exercises', 'workout_exercises_manage_staff_insert', '2279f6373a6f4c7f1b0f829c035c9628'),
  ('workout_exercises', 'workout_exercises_manage_staff_update', '8b0caa9ab1647e32d3a71c7c55904887'),
  ('workout_exercises', 'workout_exercises_manage_staff_delete', '6f76b1415b91bc98772c5d5af573047a'),
  ('training_prescriptions', 'training_prescriptions_manage_staff_select', '3547946eae726669e0fdb7f1b5bded51'),
  ('training_prescriptions', 'training_prescriptions_manage_staff_insert', '0ae86b5d06a0e93e5ea49a61ab82c9b5'),
  ('training_prescriptions', 'training_prescriptions_manage_staff_update', 'c5ea00cdf006046850ddfe372351d493'),
  ('training_prescriptions', 'training_prescriptions_manage_staff_delete', '05f907dad35292e9364e2f7fbd34b73c');
create temp table p67_hors_perimetre on commit drop as
  select schemaname::text s, tablename::text t, policyname::text p, md5(cmd||':'||permissive||':'||roles::text||':'||coalesce(qual,'∅')||'|'||coalesce(with_check,'∅')) h from pg_policies
   where (schemaname, tablename, policyname) not in (select 'public', t, p from p67_attendu_avant);
create temp table p67_attributs_avant on commit drop as
  select p.oid::regprocedure::text f, p.proowner, p.proacl::text acl, p.proconfig::text config, p.prosecdef,
         p.provolatile, p.proparallel, p.proleakproof, p.prorettype, p.proretset
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname in ('programme_lisible', 'programme_ecrivable', 'seance_lisible', 'seance_ecrivable', 'bloc_entrainement_lisible', 'bloc_entrainement_ecrivable', 'exercice_lisible', 'exercice_ecrivable', 'exercice_ecrivable_par_id');

do $pre$
declare v_n int; v_ecarts text;
begin
  -- 0.1 Les 9 prédicats : corps, signature, attributs, propriétaire, droits.
  select count(*) into v_n from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.prosecdef and p.provolatile = 's' and not p.proretset
     and p.prorettype = 'boolean'::regtype and p.proconfig = array['search_path=public, pg_temp']
     and p.proowner = 'postgres'::regrole and p.proacl::text = '{postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}'
     and (p.proname, md5(p.prosrc), pg_get_function_identity_arguments(p.oid)) in (values
       ('programme_lisible', '529c2745664da50196fc44aa736d72bf', 'p_program_id uuid'),
       ('programme_ecrivable', '3860ec05c68119fb622bd9dd6a528c2a', 'p_program_id uuid'),
       ('seance_lisible', '10369726164afb87b097c6cec58302cc', 'p_session_id uuid'),
       ('seance_ecrivable', 'e99241b0edcc6f4e943ccd332f2d7f3e', 'p_session_id uuid'),
       ('bloc_entrainement_lisible', '720b0a080067a4ce5f1871ed36707acd', 'p_block_id uuid'),
       ('bloc_entrainement_ecrivable', '9b554d452844eef28529833478982f94', 'p_block_id uuid'),
       ('exercice_lisible', 'd6068e792debfc99baf6557b4a3eb26e', 'p_session_id uuid, p_block_id uuid'),
       ('exercice_ecrivable', '5fe77d7c08665fb157d59c000b670e55', 'p_session_id uuid, p_block_id uuid'),
       ('exercice_ecrivable_par_id', 'd6eb33b7d5093ad4591535c627f7f2ca', 'p_exercise_id uuid'));
  if v_n <> 9 then raise exception 'P67 — écart sur les prédicats, migration annulée : % conforme(s) sur 9', v_n; end if;
  select count(*) into v_n from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname in ('programme_lisible', 'programme_ecrivable', 'seance_lisible', 'seance_ecrivable', 'bloc_entrainement_lisible', 'bloc_entrainement_ecrivable', 'exercice_lisible', 'exercice_ecrivable', 'exercice_ecrivable_par_id');
  if v_n <> 9 then raise exception 'P67 — surcharge inattendue des prédicats : % fonction(s)', v_n; end if;

  -- 0.2 Les fonctions d'ensemble de référence de la preuve existent et n'ont pas changé.
  select count(*) into v_n from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proretset and p.pronargs = 0 and p.prosecdef
     and (p.proname, md5(p.prosrc)) in (values
       ('program_ids_lecture', '6c5665a9e77d4594f82ce2d461650b58'),
       ('program_ids_ecriture', '1a738be5b006ed279d2e371453de96b3'),
       ('workout_session_ids_lecture', 'f5e44c990064ab1b8eeb7553bf32faa6'),
       ('workout_session_ids_ecriture', '04092a6373c3f1f0afb1990e5aaaee92'),
       ('training_block_ids_lecture', '14d67d3e69411cc6eab702a774e35276'),
       ('training_block_ids_ecriture', '4a3f57e3c28b49c6b11cfc8d3332593b'),
       ('workout_exercise_ids_ecriture', '18cf8f97d55c9ca059d9cac37a9f041e'));
  if v_n <> 7 then raise exception 'P67 — fonctions de référence modifiées : % conforme(s) sur 7', v_n; end if;

  -- 0.3 Clés étrangères validées, non différables ; colonnes parentes obligatoires.
  if not exists (select 1 from pg_constraint k
                  where k.contype = 'f' and k.conrelid = 'public.workout_sessions'::regclass and k.confrelid = 'public.programs'::regclass
                    and k.convalidated and not k.condeferrable and array_length(k.conkey, 1) = 1
                    and k.conkey[1] = (select attnum from pg_attribute where attrelid = 'public.workout_sessions'::regclass and attname = 'program_id')) then
    raise exception 'P67 — clé étrangère workout_sessions.program_id → programs absente, non validée ou différable';
  end if;
  if not (select attnotnull from pg_attribute where attrelid = 'public.workout_sessions'::regclass and attname = 'program_id') then
    raise exception 'P67 — workout_sessions.program_id n''est plus obligatoire';
  end if;
  if not exists (select 1 from pg_constraint k
                  where k.contype = 'f' and k.conrelid = 'public.program_weeks'::regclass and k.confrelid = 'public.programs'::regclass
                    and k.convalidated and not k.condeferrable and array_length(k.conkey, 1) = 1
                    and k.conkey[1] = (select attnum from pg_attribute where attrelid = 'public.program_weeks'::regclass and attname = 'program_id')) then
    raise exception 'P67 — clé étrangère program_weeks.program_id → programs absente, non validée ou différable';
  end if;
  if not (select attnotnull from pg_attribute where attrelid = 'public.program_weeks'::regclass and attname = 'program_id') then
    raise exception 'P67 — program_weeks.program_id n''est plus obligatoire';
  end if;
  if not exists (select 1 from pg_constraint k
                  where k.contype = 'f' and k.conrelid = 'public.training_blocks'::regclass and k.confrelid = 'public.workout_sessions'::regclass
                    and k.convalidated and not k.condeferrable and array_length(k.conkey, 1) = 1
                    and k.conkey[1] = (select attnum from pg_attribute where attrelid = 'public.training_blocks'::regclass and attname = 'session_id')) then
    raise exception 'P67 — clé étrangère training_blocks.session_id → workout_sessions absente, non validée ou différable';
  end if;
  if not (select attnotnull from pg_attribute where attrelid = 'public.training_blocks'::regclass and attname = 'session_id') then
    raise exception 'P67 — training_blocks.session_id n''est plus obligatoire';
  end if;
  if not exists (select 1 from pg_constraint k
                  where k.contype = 'f' and k.conrelid = 'public.workout_exercises'::regclass and k.confrelid = 'public.workout_sessions'::regclass
                    and k.convalidated and not k.condeferrable and array_length(k.conkey, 1) = 1
                    and k.conkey[1] = (select attnum from pg_attribute where attrelid = 'public.workout_exercises'::regclass and attname = 'session_id')) then
    raise exception 'P67 — clé étrangère workout_exercises.session_id → workout_sessions absente, non validée ou différable';
  end if;
  if not (select attnotnull from pg_attribute where attrelid = 'public.workout_exercises'::regclass and attname = 'session_id') then
    raise exception 'P67 — workout_exercises.session_id n''est plus obligatoire';
  end if;
  if not exists (select 1 from pg_constraint k
                  where k.contype = 'f' and k.conrelid = 'public.workout_exercises'::regclass and k.confrelid = 'public.training_blocks'::regclass
                    and k.convalidated and not k.condeferrable and array_length(k.conkey, 1) = 1
                    and k.conkey[1] = (select attnum from pg_attribute where attrelid = 'public.workout_exercises'::regclass and attname = 'block_id')) then
    raise exception 'P67 — clé étrangère workout_exercises.block_id → training_blocks absente, non validée ou différable';
  end if;
  if not exists (select 1 from pg_constraint k
                  where k.contype = 'f' and k.conrelid = 'public.training_prescriptions'::regclass and k.confrelid = 'public.training_blocks'::regclass
                    and k.convalidated and not k.condeferrable and array_length(k.conkey, 1) = 1
                    and k.conkey[1] = (select attnum from pg_attribute where attrelid = 'public.training_prescriptions'::regclass and attname = 'block_id')) then
    raise exception 'P67 — clé étrangère training_prescriptions.block_id → training_blocks absente, non validée ou différable';
  end if;
  if not exists (select 1 from pg_constraint k
                  where k.contype = 'f' and k.conrelid = 'public.training_prescriptions'::regclass and k.confrelid = 'public.workout_exercises'::regclass
                    and k.convalidated and not k.condeferrable and array_length(k.conkey, 1) = 1
                    and k.conkey[1] = (select attnum from pg_attribute where attrelid = 'public.training_prescriptions'::regclass and attname = 'exercise_id')) then
    raise exception 'P67 — clé étrangère training_prescriptions.exercise_id → workout_exercises absente, non validée ou différable';
  end if;

  -- 0.4 Schéma interne (posé par E/B) et absence des fonctions d'existence.
  if (select nspacl::text from pg_namespace where nspname = 'rls_interne') is distinct from '{postgres=UC/postgres,authenticated=U/postgres}' then
    raise exception 'P67 — schéma rls_interne absent ou droits inattendus';
  end if;
  if to_regprocedure('rls_interne.programme_existe(uuid)') is not null then raise exception 'P67 — rls_interne.programme_existe existe déjà'; end if;
  if to_regprocedure('rls_interne.seance_existe(uuid)') is not null then raise exception 'P67 — rls_interne.seance_existe existe déjà'; end if;
  if to_regprocedure('rls_interne.bloc_existe(uuid)') is not null then raise exception 'P67 — rls_interne.bloc_existe existe déjà'; end if;
  if to_regprocedure('rls_interne.exercice_existe(uuid)') is not null then raise exception 'P67 — rls_interne.exercice_existe existe déjà'; end if;

  -- 0.5 Les 20 politiques ont exactement la définition mesurée.
  select string_agg(a.t||'.'||a.p, ', ') into v_ecarts from p67_attendu_avant a
    left join (select tablename::text t, policyname::text p, md5(cmd||':'||permissive||':'||roles::text||':'||coalesce(qual,'∅')||'|'||coalesce(with_check,'∅')) h from pg_policies where schemaname = 'public') e using (t, p)
   where e.h is distinct from a.h;
  if v_ecarts is not null then raise exception 'P67 — écart sur les politiques, migration annulée : %', v_ecarts; end if;

  -- 0.6 Dépendances : seules ces 20 politiques (tous schémas) et les 7 prédicats imbriqués (schémas public et
  --     rls_interne, ceux de l'application) appellent les 9 prédicats.
  select count(*) into v_n from pg_policies
   where (coalesce(qual, '')||' '||coalesce(with_check, '')) ~ '(programme|seance|bloc_entrainement|exercice)_(lisible|ecrivable)';
  if v_n <> 20 then raise exception 'P67 — % politique(s) appellent les prédicats (20 attendues)', v_n; end if;
  select string_agg(p.oid::regprocedure::text, ', ') into v_ecarts from pg_proc p
   where p.pronamespace in ('public'::regnamespace, 'rls_interne'::regnamespace)
     and p.prosrc ~ '(programme|seance|bloc_entrainement|exercice)_(lisible|ecrivable)\M'
     and p.proname not in ('seance_lisible', 'seance_ecrivable', 'bloc_entrainement_lisible', 'bloc_entrainement_ecrivable',
                           'exercice_lisible', 'exercice_ecrivable', 'exercice_ecrivable_par_id');
  if v_ecarts is not null then raise exception 'P67 — fonction(s) dépendante(s) inattendue(s) : %', v_ecarts; end if;
end
$pre$;

-- ════════════════════════════════════════════════════════════════════════════
-- 1. LES 9 PRÉDICATS APLATIS (proto-P6.sql, recopié mot pour mot)
-- ════════════════════════════════════════════════════════════════════════════
-- `CREATE OR REPLACE` conserve propriétaire, droits EXECUTE et attributs ;
-- vérifié en postcondition 5.4.
create or replace function public.programme_lisible(p_program_id uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp as $fn$
  with i as (
    select exists (select 1 from public.profiles pr where pr.user_id = auth.uid() and pr.role = 'admin') as admin,
           st.id as staff_id, st.role as staff_role
      from (select 1) un
      left join lateral (select c.id, c.role from public.coaches c
                          where c.user_id = auth.uid() and c.status = 'actif'
                          order by c.created_at, c.id limit 1) st on true
  )
  select exists (select 1 from public.programs p, i where p.id = p_program_id and ( i.admin
         or ( ( coalesce(i.staff_role in ('admin', 'assistant'), false)
             or ( i.staff_role = 'collaborateur'
                  and exists (select 1 from public.collaborateur_permissions cp
                               where cp.collaborateur_id = i.staff_id and cp.categorie = 'entrainement') ) )
              and ( ( p.owner_student_id is not null
                      and ( ( i.staff_role in ('admin', 'assistant')
                              and exists (select 1 from public.students s
                                           where s.id = p.owner_student_id and s.coach_id is not null and s.coach_id = i.staff_id) )
                            or ( i.staff_role = 'collaborateur'
                                 and exists (select 1 from public.collaborateur_eleves a
                                              where a.collaborateur_id = i.staff_id and a.student_id = p.owner_student_id) ) ) )
                    or ( p.owner_student_id is null and p.coach_id is not null
                         and ( ( i.staff_role in ('admin', 'assistant') and p.coach_id = i.staff_id )
                               or ( i.staff_role = 'collaborateur'
                                    and exists (select 1 from public.collaborateur_eleves a
                                                  join public.students s on s.id = a.student_id
                                                 where a.collaborateur_id = i.staff_id and s.coach_id = p.coach_id) ) ) ) ) ) ));
$fn$;

create or replace function public.seance_lisible(p_session_id uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp as $fn$
  with i as (
    select exists (select 1 from public.profiles pr where pr.user_id = auth.uid() and pr.role = 'admin') as admin,
           st.id as staff_id, st.role as staff_role
      from (select 1) un
      left join lateral (select c.id, c.role from public.coaches c
                          where c.user_id = auth.uid() and c.status = 'actif'
                          order by c.created_at, c.id limit 1) st on true
  )
  select exists (select 1 from public.workout_sessions ws join public.programs p on p.id = ws.program_id, i
   where ws.id = p_session_id and ( i.admin
         or ( ( coalesce(i.staff_role in ('admin', 'assistant'), false)
             or ( i.staff_role = 'collaborateur'
                  and exists (select 1 from public.collaborateur_permissions cp
                               where cp.collaborateur_id = i.staff_id and cp.categorie = 'entrainement') ) )
              and ( ( p.owner_student_id is not null
                      and ( ( i.staff_role in ('admin', 'assistant')
                              and exists (select 1 from public.students s
                                           where s.id = p.owner_student_id and s.coach_id is not null and s.coach_id = i.staff_id) )
                            or ( i.staff_role = 'collaborateur'
                                 and exists (select 1 from public.collaborateur_eleves a
                                              where a.collaborateur_id = i.staff_id and a.student_id = p.owner_student_id) ) ) )
                    or ( p.owner_student_id is null and p.coach_id is not null
                         and ( ( i.staff_role in ('admin', 'assistant') and p.coach_id = i.staff_id )
                               or ( i.staff_role = 'collaborateur'
                                    and exists (select 1 from public.collaborateur_eleves a
                                                  join public.students s on s.id = a.student_id
                                                 where a.collaborateur_id = i.staff_id and s.coach_id = p.coach_id) ) ) ) ) ) ));
$fn$;

create or replace function public.bloc_entrainement_lisible(p_block_id uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp as $fn$
  with i as (
    select exists (select 1 from public.profiles pr where pr.user_id = auth.uid() and pr.role = 'admin') as admin,
           st.id as staff_id, st.role as staff_role
      from (select 1) un
      left join lateral (select c.id, c.role from public.coaches c
                          where c.user_id = auth.uid() and c.status = 'actif'
                          order by c.created_at, c.id limit 1) st on true
  )
  select exists (select 1 from public.training_blocks tb join public.workout_sessions ws on ws.id = tb.session_id
                  join public.programs p on p.id = ws.program_id, i
   where tb.id = p_block_id and ( i.admin
         or ( ( coalesce(i.staff_role in ('admin', 'assistant'), false)
             or ( i.staff_role = 'collaborateur'
                  and exists (select 1 from public.collaborateur_permissions cp
                               where cp.collaborateur_id = i.staff_id and cp.categorie = 'entrainement') ) )
              and ( ( p.owner_student_id is not null
                      and ( ( i.staff_role in ('admin', 'assistant')
                              and exists (select 1 from public.students s
                                           where s.id = p.owner_student_id and s.coach_id is not null and s.coach_id = i.staff_id) )
                            or ( i.staff_role = 'collaborateur'
                                 and exists (select 1 from public.collaborateur_eleves a
                                              where a.collaborateur_id = i.staff_id and a.student_id = p.owner_student_id) ) ) )
                    or ( p.owner_student_id is null and p.coach_id is not null
                         and ( ( i.staff_role in ('admin', 'assistant') and p.coach_id = i.staff_id )
                               or ( i.staff_role = 'collaborateur'
                                    and exists (select 1 from public.collaborateur_eleves a
                                                  join public.students s on s.id = a.student_id
                                                 where a.collaborateur_id = i.staff_id and s.coach_id = p.coach_id) ) ) ) ) ) ));
$fn$;

create or replace function public.exercice_lisible(p_session_id uuid, p_block_id uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp as $fn$
  with i as (
    select exists (select 1 from public.profiles pr where pr.user_id = auth.uid() and pr.role = 'admin') as admin,
           st.id as staff_id, st.role as staff_role
      from (select 1) un
      left join lateral (select c.id, c.role from public.coaches c
                          where c.user_id = auth.uid() and c.status = 'actif'
                          order by c.created_at, c.id limit 1) st on true
  )
  select ( p_session_id is not null
           and exists (select 1 from public.workout_sessions ws join public.programs p on p.id = ws.program_id, i
                        where ws.id = p_session_id and ( i.admin
         or ( ( coalesce(i.staff_role in ('admin', 'assistant'), false)
             or ( i.staff_role = 'collaborateur'
                  and exists (select 1 from public.collaborateur_permissions cp
                               where cp.collaborateur_id = i.staff_id and cp.categorie = 'entrainement') ) )
              and ( ( p.owner_student_id is not null
                      and ( ( i.staff_role in ('admin', 'assistant')
                              and exists (select 1 from public.students s
                                           where s.id = p.owner_student_id and s.coach_id is not null and s.coach_id = i.staff_id) )
                            or ( i.staff_role = 'collaborateur'
                                 and exists (select 1 from public.collaborateur_eleves a
                                              where a.collaborateur_id = i.staff_id and a.student_id = p.owner_student_id) ) ) )
                    or ( p.owner_student_id is null and p.coach_id is not null
                         and ( ( i.staff_role in ('admin', 'assistant') and p.coach_id = i.staff_id )
                               or ( i.staff_role = 'collaborateur'
                                    and exists (select 1 from public.collaborateur_eleves a
                                                  join public.students s on s.id = a.student_id
                                                 where a.collaborateur_id = i.staff_id and s.coach_id = p.coach_id) ) ) ) ) ) )) )
      or ( p_block_id is not null
           and exists (select 1 from public.training_blocks tb join public.workout_sessions ws on ws.id = tb.session_id
                         join public.programs p on p.id = ws.program_id, i
                        where tb.id = p_block_id and ( i.admin
         or ( ( coalesce(i.staff_role in ('admin', 'assistant'), false)
             or ( i.staff_role = 'collaborateur'
                  and exists (select 1 from public.collaborateur_permissions cp
                               where cp.collaborateur_id = i.staff_id and cp.categorie = 'entrainement') ) )
              and ( ( p.owner_student_id is not null
                      and ( ( i.staff_role in ('admin', 'assistant')
                              and exists (select 1 from public.students s
                                           where s.id = p.owner_student_id and s.coach_id is not null and s.coach_id = i.staff_id) )
                            or ( i.staff_role = 'collaborateur'
                                 and exists (select 1 from public.collaborateur_eleves a
                                              where a.collaborateur_id = i.staff_id and a.student_id = p.owner_student_id) ) ) )
                    or ( p.owner_student_id is null and p.coach_id is not null
                         and ( ( i.staff_role in ('admin', 'assistant') and p.coach_id = i.staff_id )
                               or ( i.staff_role = 'collaborateur'
                                    and exists (select 1 from public.collaborateur_eleves a
                                                  join public.students s on s.id = a.student_id
                                                 where a.collaborateur_id = i.staff_id and s.coach_id = p.coach_id) ) ) ) ) ) )) );
$fn$;

create or replace function public.programme_ecrivable(p_program_id uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp as $fn$
  with i as (
    select exists (select 1 from public.profiles pr where pr.user_id = auth.uid() and pr.role = 'admin') as admin,
           st.id as staff_id, st.role as staff_role
      from (select 1) un
      left join lateral (select c.id, c.role from public.coaches c
                          where c.user_id = auth.uid() and c.status = 'actif'
                          order by c.created_at, c.id limit 1) st on true
  )
  select exists (select 1 from public.programs p, i where p.id = p_program_id and ( i.admin
         or ( ( coalesce(i.staff_role in ('admin', 'assistant'), false)
             or ( i.staff_role = 'collaborateur'
                  and exists (select 1 from public.collaborateur_permissions cp
                               where cp.collaborateur_id = i.staff_id and cp.categorie = 'entrainement' and cp.niveau = 'ecriture') ) )
              and ( ( p.owner_student_id is not null
                      and ( ( i.staff_role in ('admin', 'assistant')
                              and exists (select 1 from public.students s
                                           where s.id = p.owner_student_id and s.coach_id is not null and s.coach_id = i.staff_id) )
                            or ( i.staff_role = 'collaborateur'
                                 and exists (select 1 from public.collaborateur_eleves a
                                              where a.collaborateur_id = i.staff_id and a.student_id = p.owner_student_id) ) ) )
                    or ( p.owner_student_id is null and p.coach_id is not null
                         and ( ( i.staff_role in ('admin', 'assistant') and p.coach_id = i.staff_id )
                               or ( i.staff_role = 'collaborateur'
                                    and exists (select 1 from public.collaborateur_eleves a
                                                  join public.students s on s.id = a.student_id
                                                 where a.collaborateur_id = i.staff_id and s.coach_id = p.coach_id) ) ) ) ) ) ));
$fn$;

create or replace function public.seance_ecrivable(p_session_id uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp as $fn$
  with i as (
    select exists (select 1 from public.profiles pr where pr.user_id = auth.uid() and pr.role = 'admin') as admin,
           st.id as staff_id, st.role as staff_role
      from (select 1) un
      left join lateral (select c.id, c.role from public.coaches c
                          where c.user_id = auth.uid() and c.status = 'actif'
                          order by c.created_at, c.id limit 1) st on true
  )
  select exists (select 1 from public.workout_sessions ws join public.programs p on p.id = ws.program_id, i
   where ws.id = p_session_id and ( i.admin
         or ( ( coalesce(i.staff_role in ('admin', 'assistant'), false)
             or ( i.staff_role = 'collaborateur'
                  and exists (select 1 from public.collaborateur_permissions cp
                               where cp.collaborateur_id = i.staff_id and cp.categorie = 'entrainement' and cp.niveau = 'ecriture') ) )
              and ( ( p.owner_student_id is not null
                      and ( ( i.staff_role in ('admin', 'assistant')
                              and exists (select 1 from public.students s
                                           where s.id = p.owner_student_id and s.coach_id is not null and s.coach_id = i.staff_id) )
                            or ( i.staff_role = 'collaborateur'
                                 and exists (select 1 from public.collaborateur_eleves a
                                              where a.collaborateur_id = i.staff_id and a.student_id = p.owner_student_id) ) ) )
                    or ( p.owner_student_id is null and p.coach_id is not null
                         and ( ( i.staff_role in ('admin', 'assistant') and p.coach_id = i.staff_id )
                               or ( i.staff_role = 'collaborateur'
                                    and exists (select 1 from public.collaborateur_eleves a
                                                  join public.students s on s.id = a.student_id
                                                 where a.collaborateur_id = i.staff_id and s.coach_id = p.coach_id) ) ) ) ) ) ));
$fn$;

create or replace function public.bloc_entrainement_ecrivable(p_block_id uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp as $fn$
  with i as (
    select exists (select 1 from public.profiles pr where pr.user_id = auth.uid() and pr.role = 'admin') as admin,
           st.id as staff_id, st.role as staff_role
      from (select 1) un
      left join lateral (select c.id, c.role from public.coaches c
                          where c.user_id = auth.uid() and c.status = 'actif'
                          order by c.created_at, c.id limit 1) st on true
  )
  select exists (select 1 from public.training_blocks tb join public.workout_sessions ws on ws.id = tb.session_id
                  join public.programs p on p.id = ws.program_id, i
   where tb.id = p_block_id and ( i.admin
         or ( ( coalesce(i.staff_role in ('admin', 'assistant'), false)
             or ( i.staff_role = 'collaborateur'
                  and exists (select 1 from public.collaborateur_permissions cp
                               where cp.collaborateur_id = i.staff_id and cp.categorie = 'entrainement' and cp.niveau = 'ecriture') ) )
              and ( ( p.owner_student_id is not null
                      and ( ( i.staff_role in ('admin', 'assistant')
                              and exists (select 1 from public.students s
                                           where s.id = p.owner_student_id and s.coach_id is not null and s.coach_id = i.staff_id) )
                            or ( i.staff_role = 'collaborateur'
                                 and exists (select 1 from public.collaborateur_eleves a
                                              where a.collaborateur_id = i.staff_id and a.student_id = p.owner_student_id) ) ) )
                    or ( p.owner_student_id is null and p.coach_id is not null
                         and ( ( i.staff_role in ('admin', 'assistant') and p.coach_id = i.staff_id )
                               or ( i.staff_role = 'collaborateur'
                                    and exists (select 1 from public.collaborateur_eleves a
                                                  join public.students s on s.id = a.student_id
                                                 where a.collaborateur_id = i.staff_id and s.coach_id = p.coach_id) ) ) ) ) ) ));
$fn$;

create or replace function public.exercice_ecrivable(p_session_id uuid, p_block_id uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp as $fn$
  with i as (
    select exists (select 1 from public.profiles pr where pr.user_id = auth.uid() and pr.role = 'admin') as admin,
           st.id as staff_id, st.role as staff_role
      from (select 1) un
      left join lateral (select c.id, c.role from public.coaches c
                          where c.user_id = auth.uid() and c.status = 'actif'
                          order by c.created_at, c.id limit 1) st on true
  )
  select ( p_session_id is not null
           and exists (select 1 from public.workout_sessions ws join public.programs p on p.id = ws.program_id, i
                        where ws.id = p_session_id and ( i.admin
         or ( ( coalesce(i.staff_role in ('admin', 'assistant'), false)
             or ( i.staff_role = 'collaborateur'
                  and exists (select 1 from public.collaborateur_permissions cp
                               where cp.collaborateur_id = i.staff_id and cp.categorie = 'entrainement' and cp.niveau = 'ecriture') ) )
              and ( ( p.owner_student_id is not null
                      and ( ( i.staff_role in ('admin', 'assistant')
                              and exists (select 1 from public.students s
                                           where s.id = p.owner_student_id and s.coach_id is not null and s.coach_id = i.staff_id) )
                            or ( i.staff_role = 'collaborateur'
                                 and exists (select 1 from public.collaborateur_eleves a
                                              where a.collaborateur_id = i.staff_id and a.student_id = p.owner_student_id) ) ) )
                    or ( p.owner_student_id is null and p.coach_id is not null
                         and ( ( i.staff_role in ('admin', 'assistant') and p.coach_id = i.staff_id )
                               or ( i.staff_role = 'collaborateur'
                                    and exists (select 1 from public.collaborateur_eleves a
                                                  join public.students s on s.id = a.student_id
                                                 where a.collaborateur_id = i.staff_id and s.coach_id = p.coach_id) ) ) ) ) ) )) )
      or ( p_block_id is not null
           and exists (select 1 from public.training_blocks tb join public.workout_sessions ws on ws.id = tb.session_id
                         join public.programs p on p.id = ws.program_id, i
                        where tb.id = p_block_id and ( i.admin
         or ( ( coalesce(i.staff_role in ('admin', 'assistant'), false)
             or ( i.staff_role = 'collaborateur'
                  and exists (select 1 from public.collaborateur_permissions cp
                               where cp.collaborateur_id = i.staff_id and cp.categorie = 'entrainement' and cp.niveau = 'ecriture') ) )
              and ( ( p.owner_student_id is not null
                      and ( ( i.staff_role in ('admin', 'assistant')
                              and exists (select 1 from public.students s
                                           where s.id = p.owner_student_id and s.coach_id is not null and s.coach_id = i.staff_id) )
                            or ( i.staff_role = 'collaborateur'
                                 and exists (select 1 from public.collaborateur_eleves a
                                              where a.collaborateur_id = i.staff_id and a.student_id = p.owner_student_id) ) ) )
                    or ( p.owner_student_id is null and p.coach_id is not null
                         and ( ( i.staff_role in ('admin', 'assistant') and p.coach_id = i.staff_id )
                               or ( i.staff_role = 'collaborateur'
                                    and exists (select 1 from public.collaborateur_eleves a
                                                  join public.students s on s.id = a.student_id
                                                 where a.collaborateur_id = i.staff_id and s.coach_id = p.coach_id) ) ) ) ) ) )) );
$fn$;

create or replace function public.exercice_ecrivable_par_id(p_exercise_id uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp as $fn$
  with i as (
    select exists (select 1 from public.profiles pr where pr.user_id = auth.uid() and pr.role = 'admin') as admin,
           st.id as staff_id, st.role as staff_role
      from (select 1) un
      left join lateral (select c.id, c.role from public.coaches c
                          where c.user_id = auth.uid() and c.status = 'actif'
                          order by c.created_at, c.id limit 1) st on true
  )
  select exists (select 1 from public.workout_exercises we
   where we.id = p_exercise_id
     and ( ( we.session_id is not null
             and exists (select 1 from public.workout_sessions ws join public.programs p on p.id = ws.program_id, i
                          where ws.id = we.session_id and ( i.admin
         or ( ( coalesce(i.staff_role in ('admin', 'assistant'), false)
             or ( i.staff_role = 'collaborateur'
                  and exists (select 1 from public.collaborateur_permissions cp
                               where cp.collaborateur_id = i.staff_id and cp.categorie = 'entrainement' and cp.niveau = 'ecriture') ) )
              and ( ( p.owner_student_id is not null
                      and ( ( i.staff_role in ('admin', 'assistant')
                              and exists (select 1 from public.students s
                                           where s.id = p.owner_student_id and s.coach_id is not null and s.coach_id = i.staff_id) )
                            or ( i.staff_role = 'collaborateur'
                                 and exists (select 1 from public.collaborateur_eleves a
                                              where a.collaborateur_id = i.staff_id and a.student_id = p.owner_student_id) ) ) )
                    or ( p.owner_student_id is null and p.coach_id is not null
                         and ( ( i.staff_role in ('admin', 'assistant') and p.coach_id = i.staff_id )
                               or ( i.staff_role = 'collaborateur'
                                    and exists (select 1 from public.collaborateur_eleves a
                                                  join public.students s on s.id = a.student_id
                                                 where a.collaborateur_id = i.staff_id and s.coach_id = p.coach_id) ) ) ) ) ) )) )
           or ( we.block_id is not null
                and exists (select 1 from public.training_blocks tb join public.workout_sessions ws on ws.id = tb.session_id
                              join public.programs p on p.id = ws.program_id, i
                             where tb.id = we.block_id and ( i.admin
         or ( ( coalesce(i.staff_role in ('admin', 'assistant'), false)
             or ( i.staff_role = 'collaborateur'
                  and exists (select 1 from public.collaborateur_permissions cp
                               where cp.collaborateur_id = i.staff_id and cp.categorie = 'entrainement' and cp.niveau = 'ecriture') ) )
              and ( ( p.owner_student_id is not null
                      and ( ( i.staff_role in ('admin', 'assistant')
                              and exists (select 1 from public.students s
                                           where s.id = p.owner_student_id and s.coach_id is not null and s.coach_id = i.staff_id) )
                            or ( i.staff_role = 'collaborateur'
                                 and exists (select 1 from public.collaborateur_eleves a
                                              where a.collaborateur_id = i.staff_id and a.student_id = p.owner_student_id) ) ) )
                    or ( p.owner_student_id is null and p.coach_id is not null
                         and ( ( i.staff_role in ('admin', 'assistant') and p.coach_id = i.staff_id )
                               or ( i.staff_role = 'collaborateur'
                                    and exists (select 1 from public.collaborateur_eleves a
                                                  join public.students s on s.id = a.student_id
                                                 where a.collaborateur_id = i.staff_id and s.coach_id = p.coach_id) ) ) ) ) ) )) ) ));
$fn$;

-- ════════════════════════════════════════════════════════════════════════════
-- 2. LES 4 FONCTIONS D'EXISTENCE (proto-P7.sql, recopié mot pour mot)
-- ════════════════════════════════════════════════════════════════════════════
-- Schéma `rls_interne` (non exposé par PostgREST d'après `supabase/config.toml` ;
-- configuration réelle de production à confirmer). EXECUTE : authenticated
-- seulement. Appelées directement, elles ne disent que si un identifiant
-- existe dans sa table.
create function rls_interne.programme_existe(p_id uuid) returns boolean language sql stable security definer
  set search_path = public, pg_temp as $fn$ select exists (select 1 from public.programs where id = p_id); $fn$;
revoke execute on function rls_interne.programme_existe(uuid) from public;
grant execute on function rls_interne.programme_existe(uuid) to authenticated;

create function rls_interne.seance_existe(p_id uuid) returns boolean language sql stable security definer
  set search_path = public, pg_temp as $fn$ select exists (select 1 from public.workout_sessions where id = p_id); $fn$;
revoke execute on function rls_interne.seance_existe(uuid) from public;
grant execute on function rls_interne.seance_existe(uuid) to authenticated;

create function rls_interne.bloc_existe(p_id uuid) returns boolean language sql stable security definer
  set search_path = public, pg_temp as $fn$ select exists (select 1 from public.training_blocks where id = p_id); $fn$;
revoke execute on function rls_interne.bloc_existe(uuid) from public;
grant execute on function rls_interne.bloc_existe(uuid) to authenticated;

create function rls_interne.exercice_existe(p_id uuid) returns boolean language sql stable security definer
  set search_path = public, pg_temp as $fn$ select exists (select 1 from public.workout_exercises where id = p_id); $fn$;
revoke execute on function rls_interne.exercice_existe(uuid) from public;
grant execute on function rls_interne.exercice_existe(uuid) to authenticated;

-- ════════════════════════════════════════════════════════════════════════════
-- 3. PREUVE D'ÉQUIVALENCE — AVANT DE TOUCHER LA MOINDRE POLITIQUE
-- ════════════════════════════════════════════════════════════════════════════
-- Pour CHAQUE identité présente (tout profil, toute fiche coach, toute fiche
-- élève, et l'absence d'identité) — sans réduction par classes :
--   3a. chaque prédicat aplati rend EXACTEMENT l'appartenance à la fonction
--       d'ensemble historique correspondante, inchangée, sur toutes les lignes
--       (programmes, séances, blocs, couples séance/bloc, exercices), et faux
--       pour un identifiant inexistant ou NULL ;
--   3b. administrateur : la fonction d'existence de la branche `case` rend la
--       même valeur que les prédicats, sur toutes les lignes ;
--   3c. non-administrateur dont la garde F est fausse : aucun prédicat de
--       lecture n'est vrai (lemme F), donc `garde ∧ prédicat` = `prédicat`.
-- Avec 3a à 3c, chaque nouvelle politique rend, pour chaque identité et chaque
-- ligne présente, la valeur de l'ancienne. Un seul désaccord annule tout.
-- `set_config(…, true)` est local à la transaction ; `{}` (objet JSON vide) est
-- l'identité anonyme, comme dans `20261028090000`.
do $preuve$
declare
  v_u record; v_admin boolean; v_garde boolean; v_n bigint;
  v_identites int := 0; v_comparaisons bigint := 0; v_admins int := 0; v_sans_garde int := 0;
  c_inexistant constant uuid := '00000000-0000-4000-8000-000000000000';
  v_claims text := current_setting('request.jwt.claims', true);
begin
  if exists (select 1 from public.programs where id = c_inexistant)
     or exists (select 1 from public.workout_sessions where id = c_inexistant)
     or exists (select 1 from public.training_blocks where id = c_inexistant)
     or exists (select 1 from public.workout_exercises where id = c_inexistant) then
    raise exception 'P67 — l''identifiant témoin % existe : preuve impossible', c_inexistant;
  end if;

  for v_u in
    select u as user_id from (
      select user_id as u from public.profiles where user_id is not null
      union select user_id from public.coaches where user_id is not null
      union select user_id from public.students where user_id is not null
      union select null::uuid
    ) q order by u nulls first
  loop
    perform set_config('request.jwt.claims',
      case when v_u.user_id is null then '{}'
           else json_build_object('sub', v_u.user_id::text, 'role', 'authenticated')::text end, true);
    v_admin := coalesce(public.is_admin(), false);
    v_garde := v_admin or coalesce('entrainement' in (select public.categories_lecture()), false);
    v_identites := v_identites + 1;

    -- 3a. programmes
    select count(*) into v_n from public.programs p
     where coalesce(p.id in (select public.program_ids_lecture()), false)  is distinct from public.programme_lisible(p.id)
        or coalesce(p.id in (select public.program_ids_ecriture()), false) is distinct from public.programme_ecrivable(p.id);
    if v_n > 0 then raise exception 'P67 — ÉQUIVALENCE ROMPUE (programmes) : % désaccord(s) pour %', v_n, coalesce(v_u.user_id::text, '(anonyme)'); end if;
    -- 3a. séances
    select count(*) into v_n from public.workout_sessions ws
     where coalesce(ws.id in (select public.workout_session_ids_lecture()), false)  is distinct from public.seance_lisible(ws.id)
        or coalesce(ws.id in (select public.workout_session_ids_ecriture()), false) is distinct from public.seance_ecrivable(ws.id);
    if v_n > 0 then raise exception 'P67 — ÉQUIVALENCE ROMPUE (séances) : % désaccord(s) pour %', v_n, coalesce(v_u.user_id::text, '(anonyme)'); end if;
    -- 3a. blocs
    select count(*) into v_n from public.training_blocks tb
     where coalesce(tb.id in (select public.training_block_ids_lecture()), false)  is distinct from public.bloc_entrainement_lisible(tb.id)
        or coalesce(tb.id in (select public.training_block_ids_ecriture()), false) is distinct from public.bloc_entrainement_ecrivable(tb.id);
    if v_n > 0 then raise exception 'P67 — ÉQUIVALENCE ROMPUE (blocs) : % désaccord(s) pour %', v_n, coalesce(v_u.user_id::text, '(anonyme)'); end if;
    -- 3a. couples (séance, bloc) : présents dans workout_exercises, plus (s, NULL)
    --     pour toute séance, (NULL, b) pour tout bloc, et (NULL, NULL) — ce qui
    --     couvre aussi les lignes qu'une insertion pourrait proposer.
    select count(*) into v_n from (
        select distinct we.session_id s, we.block_id b from public.workout_exercises we
        union select ws.id, null from public.workout_sessions ws
        union select null, tb.id from public.training_blocks tb
        union select null::uuid, null::uuid) c
     where ( coalesce(c.s in (select public.workout_session_ids_lecture()), false)
             or coalesce(c.b in (select public.training_block_ids_lecture()), false) ) is distinct from public.exercice_lisible(c.s, c.b)
        or ( coalesce(c.s in (select public.workout_session_ids_ecriture()), false)
             or coalesce(c.b in (select public.training_block_ids_ecriture()), false) ) is distinct from public.exercice_ecrivable(c.s, c.b);
    if v_n > 0 then raise exception 'P67 — ÉQUIVALENCE ROMPUE (couples séance/bloc) : % désaccord(s) pour %', v_n, coalesce(v_u.user_id::text, '(anonyme)'); end if;
    -- 3a. exercices par identifiant
    select count(*) into v_n from public.workout_exercises we
     where coalesce(we.id in (select public.workout_exercise_ids_ecriture()), false) is distinct from public.exercice_ecrivable_par_id(we.id);
    if v_n > 0 then raise exception 'P67 — ÉQUIVALENCE ROMPUE (exercices par identifiant) : % désaccord(s) pour %', v_n, coalesce(v_u.user_id::text, '(anonyme)'); end if;
    -- 3a. identifiant inexistant et NULL : tout est faux
    if public.programme_lisible(c_inexistant) or public.programme_ecrivable(c_inexistant)
       or public.programme_lisible(null) or public.programme_ecrivable(null)
       or public.seance_lisible(c_inexistant) or public.seance_ecrivable(c_inexistant)
       or public.seance_lisible(null) or public.seance_ecrivable(null)
       or public.bloc_entrainement_lisible(c_inexistant) or public.bloc_entrainement_ecrivable(c_inexistant)
       or public.bloc_entrainement_lisible(null) or public.bloc_entrainement_ecrivable(null)
       or public.exercice_lisible(c_inexistant, c_inexistant) or public.exercice_ecrivable(c_inexistant, c_inexistant)
       or public.exercice_ecrivable_par_id(c_inexistant) or public.exercice_ecrivable_par_id(null) then
      raise exception 'P67 — prédicat vrai sur un identifiant inexistant ou NULL pour %', coalesce(v_u.user_id::text, '(anonyme)');
    end if;

    -- 3b. administrateur : existence = prédicat, à chaque niveau
    if v_admin then
      v_admins := v_admins + 1;
      select count(*) into v_n from public.programs p
       where rls_interne.programme_existe(p.id) is distinct from public.programme_lisible(p.id)
          or rls_interne.programme_existe(p.id) is distinct from public.programme_ecrivable(p.id);
      if v_n > 0 then raise exception 'P67 — CHEMIN ADMIN (programmes) : % désaccord(s) pour %', v_n, v_u.user_id; end if;
      select count(*) into v_n from public.workout_sessions ws
       where rls_interne.seance_existe(ws.id) is distinct from public.seance_lisible(ws.id)
          or rls_interne.seance_existe(ws.id) is distinct from public.seance_ecrivable(ws.id);
      if v_n > 0 then raise exception 'P67 — CHEMIN ADMIN (séances) : % désaccord(s) pour %', v_n, v_u.user_id; end if;
      select count(*) into v_n from public.training_blocks tb
       where rls_interne.bloc_existe(tb.id) is distinct from public.bloc_entrainement_lisible(tb.id)
          or rls_interne.bloc_existe(tb.id) is distinct from public.bloc_entrainement_ecrivable(tb.id);
      if v_n > 0 then raise exception 'P67 — CHEMIN ADMIN (blocs) : % désaccord(s) pour %', v_n, v_u.user_id; end if;
      select count(*) into v_n from (
          select distinct we.session_id s, we.block_id b from public.workout_exercises we
          union select ws.id, null from public.workout_sessions ws
          union select null, tb.id from public.training_blocks tb
          union select null::uuid, null::uuid
          union select c_inexistant, c_inexistant) c
       where (rls_interne.seance_existe(c.s) or (c.b is not null and rls_interne.bloc_existe(c.b))) is distinct from public.exercice_lisible(c.s, c.b)
          or (rls_interne.seance_existe(c.s) or (c.b is not null and rls_interne.bloc_existe(c.b))) is distinct from public.exercice_ecrivable(c.s, c.b);
      if v_n > 0 then raise exception 'P67 — CHEMIN ADMIN (couples séance/bloc) : % désaccord(s) pour %', v_n, v_u.user_id; end if;
      select count(*) into v_n from public.workout_exercises we
       where rls_interne.exercice_existe(we.id) is distinct from public.exercice_ecrivable_par_id(we.id);
      if v_n > 0 then raise exception 'P67 — CHEMIN ADMIN (exercices) : % désaccord(s) pour %', v_n, v_u.user_id; end if;
      if rls_interne.programme_existe(c_inexistant) or rls_interne.seance_existe(c_inexistant)
         or rls_interne.bloc_existe(c_inexistant) or rls_interne.exercice_existe(c_inexistant)
         or rls_interne.programme_existe(null) or rls_interne.seance_existe(null)
         or rls_interne.bloc_existe(null) or rls_interne.exercice_existe(null) then
        raise exception 'P67 — fonction d''existence vraie sur un identifiant inexistant ou NULL';
      end if;
    end if;

    -- 3c. garde F fausse : aucun prédicat de lecture vrai
    if not v_garde then
      v_sans_garde := v_sans_garde + 1;
      select (select count(*) from public.programs p where public.programme_lisible(p.id))
           + (select count(*) from public.workout_sessions ws where public.seance_lisible(ws.id))
           + (select count(*) from public.training_blocks tb where public.bloc_entrainement_lisible(tb.id))
           + (select count(*) from (select distinct session_id, block_id from public.workout_exercises) c
               where public.exercice_lisible(c.session_id, c.block_id))
        into v_n;
      if v_n > 0 then raise exception 'P67 — LEMME F ROMPU : % ligne(s) lisible(s) sans la garde pour %', v_n, coalesce(v_u.user_id::text, '(anonyme)'); end if;
    end if;

    select v_comparaisons
           + (select count(*) from public.programs) + (select count(*) from public.workout_sessions)
           + (select count(*) from public.training_blocks) + (select count(*) from public.workout_exercises)
      into v_comparaisons;
  end loop;

  perform set_config('request.jwt.claims', coalesce(v_claims, ''), true);
  raise notice 'P67 — ÉQUIVALENCE PROUVÉE : % identité(s) (dont % administrateur(s), % sans garde F), % ligne(s) comparée(s) par prédicat, 0 désaccord',
    v_identites, v_admins, v_sans_garde, v_comparaisons;
end
$preuve$;

-- ════════════════════════════════════════════════════════════════════════════
-- 4. LES 20 POLITIQUES (proto-P7.sql, recopié mot pour mot)
-- ════════════════════════════════════════════════════════════════════════════
-- Prises APRÈS la preuve : les verrous ACCESS EXCLUSIVE des 5 tables ne sont
-- tenus que pour ces 20 instructions et les postconditions, pas pendant la
-- preuve.
alter policy workout_sessions_manage_staff_select on public.workout_sessions
  using (case when coalesce((select public.is_admin()), false) then rls_interne.programme_existe(program_id) else ((coalesce((select public.is_admin()), false) or coalesce('entrainement' in (select public.categories_lecture()), false)) and public.programme_lisible(program_id)) end);
alter policy workout_sessions_manage_staff_insert on public.workout_sessions
  with check (case when coalesce((select public.is_admin()), false) then rls_interne.programme_existe(program_id) else public.programme_ecrivable(program_id) end);
alter policy workout_sessions_manage_staff_update on public.workout_sessions
  using (case when coalesce((select public.is_admin()), false) then rls_interne.programme_existe(program_id) else public.programme_ecrivable(program_id) end)
  with check (case when coalesce((select public.is_admin()), false) then rls_interne.programme_existe(program_id) else public.programme_ecrivable(program_id) end);
alter policy workout_sessions_manage_staff_delete on public.workout_sessions
  using (case when coalesce((select public.is_admin()), false) then rls_interne.programme_existe(program_id) else public.programme_ecrivable(program_id) end);
alter policy program_weeks_manage_staff_select on public.program_weeks
  using (case when coalesce((select public.is_admin()), false) then rls_interne.programme_existe(program_id) else ((coalesce((select public.is_admin()), false) or coalesce('entrainement' in (select public.categories_lecture()), false)) and public.programme_lisible(program_id)) end);
alter policy program_weeks_manage_staff_insert on public.program_weeks
  with check (case when coalesce((select public.is_admin()), false) then rls_interne.programme_existe(program_id) else public.programme_ecrivable(program_id) end);
alter policy program_weeks_manage_staff_update on public.program_weeks
  using (case when coalesce((select public.is_admin()), false) then rls_interne.programme_existe(program_id) else public.programme_ecrivable(program_id) end)
  with check (case when coalesce((select public.is_admin()), false) then rls_interne.programme_existe(program_id) else public.programme_ecrivable(program_id) end);
alter policy program_weeks_manage_staff_delete on public.program_weeks
  using (case when coalesce((select public.is_admin()), false) then rls_interne.programme_existe(program_id) else public.programme_ecrivable(program_id) end);
alter policy training_blocks_manage_staff_select on public.training_blocks
  using (case when coalesce((select public.is_admin()), false) then rls_interne.seance_existe(session_id) else ((coalesce((select public.is_admin()), false) or coalesce('entrainement' in (select public.categories_lecture()), false)) and public.seance_lisible(session_id)) end);
alter policy training_blocks_manage_staff_insert on public.training_blocks
  with check (case when coalesce((select public.is_admin()), false) then rls_interne.seance_existe(session_id) else public.seance_ecrivable(session_id) end);
alter policy training_blocks_manage_staff_update on public.training_blocks
  using (case when coalesce((select public.is_admin()), false) then rls_interne.seance_existe(session_id) else public.seance_ecrivable(session_id) end)
  with check (case when coalesce((select public.is_admin()), false) then rls_interne.seance_existe(session_id) else public.seance_ecrivable(session_id) end);
alter policy training_blocks_manage_staff_delete on public.training_blocks
  using (case when coalesce((select public.is_admin()), false) then rls_interne.seance_existe(session_id) else public.seance_ecrivable(session_id) end);
alter policy workout_exercises_manage_staff_select on public.workout_exercises
  using (case when coalesce((select public.is_admin()), false) then (rls_interne.seance_existe(session_id) or (block_id is not null and rls_interne.bloc_existe(block_id))) else ((coalesce((select public.is_admin()), false) or coalesce('entrainement' in (select public.categories_lecture()), false)) and public.exercice_lisible(session_id, block_id)) end);
alter policy workout_exercises_manage_staff_insert on public.workout_exercises
  with check (case when coalesce((select public.is_admin()), false) then (rls_interne.seance_existe(session_id) or (block_id is not null and rls_interne.bloc_existe(block_id))) else public.exercice_ecrivable(session_id, block_id) end);
alter policy workout_exercises_manage_staff_update on public.workout_exercises
  using (case when coalesce((select public.is_admin()), false) then (rls_interne.seance_existe(session_id) or (block_id is not null and rls_interne.bloc_existe(block_id))) else public.exercice_ecrivable(session_id, block_id) end)
  with check (case when coalesce((select public.is_admin()), false) then (rls_interne.seance_existe(session_id) or (block_id is not null and rls_interne.bloc_existe(block_id))) else public.exercice_ecrivable(session_id, block_id) end);
alter policy workout_exercises_manage_staff_delete on public.workout_exercises
  using (case when coalesce((select public.is_admin()), false) then (rls_interne.seance_existe(session_id) or (block_id is not null and rls_interne.bloc_existe(block_id))) else public.exercice_ecrivable(session_id, block_id) end);
alter policy training_prescriptions_manage_staff_select on public.training_prescriptions
  using (case when coalesce((select public.is_admin()), false) then (block_id is not null and rls_interne.bloc_existe(block_id)) else ((coalesce((select public.is_admin()), false) or coalesce('entrainement' in (select public.categories_lecture()), false)) and public.bloc_entrainement_lisible(block_id)) end);
alter policy training_prescriptions_manage_staff_insert on public.training_prescriptions
  with check (case when coalesce((select public.is_admin()), false) then ((block_id is not null and rls_interne.bloc_existe(block_id)) or (exercise_id is not null and rls_interne.exercice_existe(exercise_id))) else (((block_id is not null) and public.bloc_entrainement_ecrivable(block_id)) or ((exercise_id is not null) and public.exercice_ecrivable_par_id(exercise_id))) end);
alter policy training_prescriptions_manage_staff_update on public.training_prescriptions
  using (case when coalesce((select public.is_admin()), false) then (block_id is not null and rls_interne.bloc_existe(block_id)) else public.bloc_entrainement_ecrivable(block_id) end)
  with check (case when coalesce((select public.is_admin()), false) then (block_id is not null and rls_interne.bloc_existe(block_id)) else public.bloc_entrainement_ecrivable(block_id) end);
alter policy training_prescriptions_manage_staff_delete on public.training_prescriptions
  using (case when coalesce((select public.is_admin()), false) then (block_id is not null and rls_interne.bloc_existe(block_id)) else public.bloc_entrainement_ecrivable(block_id) end);

-- ════════════════════════════════════════════════════════════════════════════
-- 5. POSTCONDITIONS
-- ════════════════════════════════════════════════════════════════════════════
create temp table p67_attendu_apres (t text, p text, h text) on commit drop;
insert into p67_attendu_apres (t, p, h) values
  ('workout_sessions', 'workout_sessions_manage_staff_select', '51904c0905e4ca874c9a3801cde61711'),
  ('workout_sessions', 'workout_sessions_manage_staff_insert', 'b0c0fc0bd14109ca27bca2e9b8190cae'),
  ('workout_sessions', 'workout_sessions_manage_staff_update', '7ac9fb49ca0cc3daca3a6947a4bf6fe4'),
  ('workout_sessions', 'workout_sessions_manage_staff_delete', '4f1ba35c4f40d389b8e942558616be0b'),
  ('program_weeks', 'program_weeks_manage_staff_select', '51904c0905e4ca874c9a3801cde61711'),
  ('program_weeks', 'program_weeks_manage_staff_insert', 'b0c0fc0bd14109ca27bca2e9b8190cae'),
  ('program_weeks', 'program_weeks_manage_staff_update', '7ac9fb49ca0cc3daca3a6947a4bf6fe4'),
  ('program_weeks', 'program_weeks_manage_staff_delete', '4f1ba35c4f40d389b8e942558616be0b'),
  ('training_blocks', 'training_blocks_manage_staff_select', '05ce352e959c5f33f058da4c1e76b552'),
  ('training_blocks', 'training_blocks_manage_staff_insert', '1013ac7367096f3ec881c172b96443b4'),
  ('training_blocks', 'training_blocks_manage_staff_update', '9d751296a7a63471e84882bac7d84566'),
  ('training_blocks', 'training_blocks_manage_staff_delete', 'f3e53abdce332c9b2ffc81abe8e53386'),
  ('workout_exercises', 'workout_exercises_manage_staff_select', 'eb9e6346a326efac3bb64b2c99a7b82a'),
  ('workout_exercises', 'workout_exercises_manage_staff_insert', '0981e3364f25d194e68d5715fb8b8eef'),
  ('workout_exercises', 'workout_exercises_manage_staff_update', '2e58460b752be55f6bdeacc0a589c584'),
  ('workout_exercises', 'workout_exercises_manage_staff_delete', '3e51560614e530afd8e6e4b5a6279519'),
  ('training_prescriptions', 'training_prescriptions_manage_staff_select', 'dcf4456f37383b1a5b52caac592bb28e'),
  ('training_prescriptions', 'training_prescriptions_manage_staff_insert', 'c185b0ba67a9ab9f8e61db88c76a4ff6'),
  ('training_prescriptions', 'training_prescriptions_manage_staff_update', '239cef2a1dbe81700c6d8710eac88d87'),
  ('training_prescriptions', 'training_prescriptions_manage_staff_delete', '13c96a422f5e5ab09a8dc41f3acc1cf9');
do $post$
declare v_n int; v_ecarts text;
begin
  -- 5.1 Les 20 politiques ont exactement la définition testée.
  select string_agg(a.t||'.'||a.p, ', ') into v_ecarts from p67_attendu_apres a
    left join (select tablename::text t, policyname::text p, md5(cmd||':'||permissive||':'||roles::text||':'||coalesce(qual,'∅')||'|'||coalesce(with_check,'∅')) h from pg_policies where schemaname = 'public') e using (t, p)
   where e.h is distinct from a.h;
  if v_ecarts is not null then raise exception 'P67 — définition inattendue : %', v_ecarts; end if;
  -- 5.2 Aucune autre politique, de quelque schéma que ce soit, n'a bougé (calendrier et notifications compris).
  select count(*) into v_n from p67_hors_perimetre h
    full join (select schemaname::text s, tablename::text t, policyname::text p, md5(cmd||':'||permissive||':'||roles::text||':'||coalesce(qual,'∅')||'|'||coalesce(with_check,'∅')) h from pg_policies
                where (schemaname, tablename, policyname) not in (select 'public', t, p from p67_attendu_avant)) e using (s, t, p)
   where h.h is distinct from e.h;
  if v_n <> 0 then raise exception 'P67 — % politique(s) hors périmètre modifiée(s)', v_n; end if;
  -- 5.3 Les 9 prédicats ont exactement le corps testé.
  select count(*) into v_n from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and (p.proname, md5(p.prosrc)) in (values
       ('programme_lisible', '34e7f33751b168bd8acc80080c67a7cf'),
       ('programme_ecrivable', '9706a5e630abd43a06ed9173b73b70d9'),
       ('seance_lisible', 'b701d476f702c27585c268d34d91be59'),
       ('seance_ecrivable', '80d3915e54deeffa38332dedbdc57030'),
       ('bloc_entrainement_lisible', '06de6973e469ded257ef7bd84ba595f8'),
       ('bloc_entrainement_ecrivable', '4e04897bee4188a975de0f6319b6c228'),
       ('exercice_lisible', '22d48d19a175617579bb613c40e4474f'),
       ('exercice_ecrivable', '6128fb9aac3cefc332978b1ce255df56'),
       ('exercice_ecrivable_par_id', '74cadb9f810b936f3630bc1bb29d11cb'));
  if v_n <> 9 then raise exception 'P67 — corps inattendu : % prédicat(s) conforme(s) sur 9', v_n; end if;
  -- 5.4 Attributs des 9 prédicats inchangés (propriétaire, droits, search_path, SECURITY DEFINER, STABLE…).
  select count(*) into v_n from p67_attributs_avant a
    join (select p.oid::regprocedure::text f, p.proowner, p.proacl::text acl, p.proconfig::text config, p.prosecdef,
                 p.provolatile, p.proparallel, p.proleakproof, p.prorettype, p.proretset
            from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public') b using (f)
   where (a.proowner, a.acl, a.config, a.prosecdef, a.provolatile, a.proparallel, a.proleakproof, a.prorettype, a.proretset)
         is not distinct from (b.proowner, b.acl, b.config, b.prosecdef, b.provolatile, b.proparallel, b.proleakproof, b.prorettype, b.proretset);
  if v_n <> 9 then raise exception 'P67 — attributs modifiés : % prédicat(s) inchangé(s) sur 9', v_n; end if;
  -- 5.5 Fonctions d'existence : STABLE, SECURITY DEFINER, search_path figé, propriétaire postgres,
  --     EXECUTE pour postgres et authenticated SEULEMENT.
  select count(*) into v_n from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'rls_interne' and p.proname in ('programme_existe', 'seance_existe', 'bloc_existe', 'exercice_existe')
     and pg_get_function_identity_arguments(p.oid) = 'p_id uuid' and p.prorettype = 'boolean'::regtype
     and p.prosecdef and p.provolatile = 's' and p.proconfig = array['search_path=public, pg_temp']
     and p.proowner = 'postgres'::regrole and p.proacl::text = '{postgres=X/postgres,authenticated=X/postgres}';
  if v_n <> 4 then raise exception 'P67 — fonctions d''existence mal déclarées : % conforme(s) sur 4', v_n; end if;
  if has_function_privilege('anon', 'rls_interne.programme_existe(uuid)', 'execute')
     or has_schema_privilege('anon', 'rls_interne', 'usage')
     or (select nspacl::text from pg_namespace where nspname = 'rls_interne') is distinct from '{postgres=UC/postgres,authenticated=U/postgres}' then
    raise exception 'P67 — droits inattendus sur rls_interne';
  end if;
  -- 5.6 Dépendances après : les 9 prédicats ne s'appellent plus entre eux.
  select string_agg(p.oid::regprocedure::text, ', ') into v_ecarts from pg_proc p
   where p.pronamespace in ('public'::regnamespace, 'rls_interne'::regnamespace)
     and p.prosrc ~ '(programme|seance|bloc_entrainement|exercice)_(lisible|ecrivable)\M';
  if v_ecarts is not null then raise exception 'P67 — appel imbriqué restant : %', v_ecarts; end if;
end
$post$;
