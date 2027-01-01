-- ════════════════════════════════════════════════════════════════════════════
-- FORCE R3 — CHECKLIST : désignation explicite des mouvements SBD
-- ════════════════════════════════════════════════════════════════════════════
-- Exécutée sur une base jetable APRÈS les migrations 20261231120000 (R2) et
-- 20261231130000 (R3) et la fixture d'identités du lot R2. Chaque contrôle
-- affiche `ok - …` ; le premier écart lève `ECHEC - …` (ON_ERROR_STOP).
-- ⚠️ BASE LOCALE JETABLE UNIQUEMENT.
-- ════════════════════════════════════════════════════════════════════════════
\set ON_ERROR_STOP 1
\set VERBOSITY terse
set client_min_messages = notice;

create schema verif;
grant usage on schema verif to anon, authenticated, service_role;
create function verif.ok(condition boolean, libelle text) returns void
language plpgsql as $$
begin
  if condition is not true then raise exception 'ECHEC - %', libelle; end if;
  raise notice 'ok - %', libelle;
end $$;
create function verif.erreur(requete text, etats text[], libelle text) returns void
language plpgsql as $$
declare reussie boolean := false; etat text; message text;
begin
  begin execute requete; reussie := true;
  exception when others then get stacked diagnostics etat = returned_sqlstate, message = message_text;
  end;
  if reussie then raise exception 'ECHEC - % : aucune erreur levée', libelle; end if;
  if not (etat = any (etats)) then raise exception 'ECHEC - % : SQLSTATE % inattendu (%)', libelle, etat, message; end if;
  raise notice 'ok - % [%]', libelle, etat;
end $$;
create function verif.designe(p_id uuid) returns text language sql security definer set search_path = '' as $$
  select mouvement_sbd from public.exercise_library where id = p_id $$;
create function verif.nombre_designes(p_mouvement text) returns bigint language sql security definer set search_path = '' as $$
  select count(*) from public.exercise_library where mouvement_sbd = p_mouvement $$;
grant execute on all functions in schema verif to anon, authenticated, service_role;

-- Exercices supplémentaires (postgres) : un exercice PRIVÉ d'un coach, un
-- exercice ARCHIVÉ, et un record existant pour vérifier qu'il traverse les
-- changements de désignation.
insert into public.exercise_library (id, name, coach_id) values
  ('e1000000-0000-4000-8000-000000000004', 'Squat privé du coach C (test R3)', 'c0000000-0000-4000-8000-00000000000c');
insert into public.exercise_library (id, name, status) values
  ('e1000000-0000-4000-8000-000000000005', 'Squat archivé (test R3)', 'archived');
insert into public.student_strength_records
  (id, student_id, exercise_library_id, type_record, charge_kg, unite_charge, statut, source, realise_le)
values ('22222222-0000-4000-8000-0000000000a1', 'b0000000-0000-4000-8000-00000000000a',
        'e1000000-0000-4000-8000-000000000001', '1rm', 150, 'totale', 'reel', 'eleve', '2026-11-10');

-- ── S. Structure ────────────────────────────────────────────────────────────
select verif.ok((select data_type = 'text' and is_nullable = 'YES' from information_schema.columns
                  where table_schema = 'public' and table_name = 'exercise_library' and column_name = 'mouvement_sbd'),
  'S1 exercise_library.mouvement_sbd : text, nullable');
select verif.ok(exists (select 1 from pg_indexes where schemaname = 'public' and indexname = 'exercise_library_mouvement_sbd_unique'
                          and indexdef like '%UNIQUE%WHERE (mouvement_sbd IS NOT NULL)%'),
  'S2 index unique partiel : au plus un exercice par mouvement');
select verif.ok(not has_function_privilege('anon', 'public.definir_mouvement_sbd(text, uuid)', 'execute')
                and has_function_privilege('authenticated', 'public.definir_mouvement_sbd(text, uuid)', 'execute'),
  'S3 definir_mouvement_sbd : exécutable par authenticated, pas par anon');
select verif.ok((select not prosecdef from pg_proc where oid = 'public.definir_mouvement_sbd(text, uuid)'::regprocedure),
  'S4 definir_mouvement_sbd est SECURITY INVOKER (droits RLS de l''appelant)');
select verif.ok((select count(*) = 0 from public.exercise_library where mouvement_sbd is not null),
  'S5 aucune désignation posée par la migration (rien n''est déduit)');

-- ── A. Administrateur de la plateforme ──────────────────────────────────────
begin;
select set_config('request.jwt.claims', '{"sub":"a0000000-0000-4000-8000-0000000000ff","role":"authenticated"}', true);
set local role authenticated;
select public.definir_mouvement_sbd('squat', 'e1000000-0000-4000-8000-000000000001');
select public.definir_mouvement_sbd('bench', 'e1000000-0000-4000-8000-000000000002');
select verif.ok(verif.designe('e1000000-0000-4000-8000-000000000001') = 'squat'
                and verif.designe('e1000000-0000-4000-8000-000000000002') = 'bench',
  'A1 l''administrateur désigne le squat et le bench de référence');
select verif.erreur($q$update public.exercise_library set mouvement_sbd = 'squat' where id = 'e1000000-0000-4000-8000-000000000003'$q$,
  array['23505'], 'A2 un second exercice « squat » est refusé (index unique)');
select verif.erreur($q$select public.definir_mouvement_sbd('deadlift', 'e1000000-0000-4000-8000-000000000001')$q$,
  array['23514'], 'A3 un exercice déjà « squat » ne glisse pas silencieusement vers « deadlift »');
select verif.erreur($q$select public.definir_mouvement_sbd('squat', 'e1000000-0000-4000-8000-000000000004')$q$,
  array['23514'], 'A4 un exercice privé d''un coach ne peut pas être un mouvement SBD (fonction)');
select verif.erreur($q$update public.exercise_library set mouvement_sbd = 'deadlift' where id = 'e1000000-0000-4000-8000-000000000004'$q$,
  array['23514'], 'A5 un exercice privé d''un coach ne peut pas être un mouvement SBD (contrainte)');
select verif.erreur($q$select public.definir_mouvement_sbd('deadlift', 'e1000000-0000-4000-8000-000000000005')$q$,
  array['23514'], 'A6 un exercice archivé n''est pas désignable');
select verif.erreur($q$select public.definir_mouvement_sbd('ohp', 'e1000000-0000-4000-8000-000000000003')$q$,
  array['23514'], 'A7 mouvement inconnu refusé (fonction)');
select verif.erreur($q$update public.exercise_library set mouvement_sbd = 'Squat' where id = 'e1000000-0000-4000-8000-000000000003'$q$,
  array['23514'], 'A8 valeur hors vocabulaire refusée (contrainte, casse comprise)');
select verif.erreur($q$select public.definir_mouvement_sbd('deadlift', '99999999-0000-4000-8000-000000000000')$q$,
  array['42501'], 'A9 exercice inexistant refusé');
commit;

-- ── C. Coach principal (est_staff_global) ───────────────────────────────────
begin;
select set_config('request.jwt.claims', '{"sub":"a0000000-0000-4000-8000-00000000000c","role":"authenticated"}', true);
set local role authenticated;
select public.definir_mouvement_sbd('squat', 'e1000000-0000-4000-8000-000000000003');
select verif.ok(verif.designe('e1000000-0000-4000-8000-000000000003') = 'squat'
                and verif.designe('e1000000-0000-4000-8000-000000000001') is null
                and verif.nombre_designes('squat') = 1,
  'C1 le coach principal change le squat de référence : l''ancien est retiré dans la même transaction');
select verif.ok((select count(*) = 1 and min(charge_kg) = 150 from public.student_strength_records
                  where id = '22222222-0000-4000-8000-0000000000a1' and exercise_library_id = 'e1000000-0000-4000-8000-000000000001'),
  'C2 le record de l''ancien exercice de référence est intact (historique conservé)');
select public.definir_mouvement_sbd('squat', 'e1000000-0000-4000-8000-000000000003');
select verif.ok(verif.nombre_designes('squat') = 1, 'C3 redésigner le même exercice est sans effet (idempotent)');
commit;

-- ── D. Collaborateur (lecture seule) — E. Élève — N. anon ───────────────────
begin;
select set_config('request.jwt.claims', '{"sub":"a0000000-0000-4000-8000-00000000000d","role":"authenticated"}', true);
set local role authenticated;
select verif.erreur($q$select public.definir_mouvement_sbd('deadlift', 'e1000000-0000-4000-8000-000000000001')$q$,
  array['42501'], 'D1 refus : un collaborateur ne désigne pas');
select verif.erreur($q$select public.definir_mouvement_sbd('squat', null)$q$,
  array['42501'], 'D2 refus : un collaborateur ne retire pas');
commit;

begin;
select set_config('request.jwt.claims', '{"sub":"a0000000-0000-4000-8000-00000000000a","role":"authenticated"}', true);
set local role authenticated;
select verif.erreur($q$select public.definir_mouvement_sbd('deadlift', 'e1000000-0000-4000-8000-000000000001')$q$,
  array['42501'], 'E1 refus : un élève ne désigne pas');
update public.exercise_library set mouvement_sbd = 'deadlift' where id = 'e1000000-0000-4000-8000-000000000001';
select verif.ok(verif.designe('e1000000-0000-4000-8000-000000000001') is null,
  'E2 une mise à jour directe par l''élève ne touche aucune ligne (RLS existante)');
select verif.ok((select mouvement_sbd = 'squat' from public.exercise_library where id = 'e1000000-0000-4000-8000-000000000003'),
  'E3 l''élève lit la désignation d''un exercice actif (calcul de son total)');
commit;

begin;
set local role anon;
select verif.erreur($q$select public.definir_mouvement_sbd('deadlift', 'e1000000-0000-4000-8000-000000000001')$q$,
  array['42501'], 'N1 refus : anon n''exécute pas la fonction');
commit;

-- ── H. Archivage de l'exercice désigné ──────────────────────────────────────
-- Un record sur l'exercice de référence actuel (postgres), puis archivage par
-- l'administrateur : rien n'est supprimé, rien n'est réassocié.
insert into public.student_strength_records
  (id, student_id, exercise_library_id, type_record, charge_kg, unite_charge, statut, source, realise_le)
values ('22222222-0000-4000-8000-0000000000a3', 'b0000000-0000-4000-8000-00000000000a',
        'e1000000-0000-4000-8000-000000000003', '1rm', 170, 'totale', 'reel', 'eleve', '2026-12-01');

begin;
select set_config('request.jwt.claims', '{"sub":"a0000000-0000-4000-8000-0000000000ff","role":"authenticated"}', true);
set local role authenticated;
update public.exercise_library set status = 'archived' where id = 'e1000000-0000-4000-8000-000000000003';
select verif.ok(verif.designe('e1000000-0000-4000-8000-000000000003') = 'squat' and verif.nombre_designes('squat') = 1,
  'H1 archiver l''exercice désigné ne retire ni ne déplace la désignation (aucune association automatique)');
select verif.ok((select count(*) = 1 and min(charge_kg) = 170 from public.student_strength_records where id = '22222222-0000-4000-8000-0000000000a3'),
  'H2 l''archivage ne supprime aucun record');
commit;

begin;
select set_config('request.jwt.claims', '{"sub":"a0000000-0000-4000-8000-00000000000a","role":"authenticated"}', true);
set local role authenticated;
select verif.ok((select count(*) = 0 from public.exercise_library where id = 'e1000000-0000-4000-8000-000000000003')
                and (select count(*) = 1 from public.student_strength_records where id = '22222222-0000-4000-8000-0000000000a3'),
  'H3 l''élève ne lit plus l''exercice archivé (RLS existante) mais consulte toujours son record');
commit;

begin;
select set_config('request.jwt.claims', '{"sub":"a0000000-0000-4000-8000-0000000000ff","role":"authenticated"}', true);
set local role authenticated;
select public.definir_mouvement_sbd('squat', 'e1000000-0000-4000-8000-000000000001');
select verif.ok(verif.designe('e1000000-0000-4000-8000-000000000001') = 'squat'
                and verif.designe('e1000000-0000-4000-8000-000000000003') is null
                and verif.nombre_designes('squat') = 1,
  'H4 désigner explicitement un exercice actif remplace l''exercice archivé');
select verif.ok((select count(*) = 2 from public.student_strength_records
                  where id in ('22222222-0000-4000-8000-0000000000a1', '22222222-0000-4000-8000-0000000000a3')),
  'H5 les records des deux exercices (ancien et nouveau) restent intacts');
commit;

-- ── R. Retrait ──────────────────────────────────────────────────────────────
begin;
select set_config('request.jwt.claims', '{"sub":"a0000000-0000-4000-8000-0000000000ff","role":"authenticated"}', true);
set local role authenticated;
select public.definir_mouvement_sbd('squat', null);
select verif.ok(verif.nombre_designes('squat') = 0 and verif.designe('e1000000-0000-4000-8000-000000000002') = 'bench',
  'R1 retrait du squat : aucun exercice désigné, le bench est inchangé');
select verif.ok((select count(*) = 1 from public.student_strength_records where id = '22222222-0000-4000-8000-0000000000a1'),
  'R2 le retrait ne touche aucun record');
commit;

-- ── P. Contexte système ─────────────────────────────────────────────────────
delete from public.exercise_library where id = 'e1000000-0000-4000-8000-000000000002';
select verif.ok(verif.nombre_designes('bench') = 0, 'P1 supprimer un exercice désigné sans record libère le mouvement');

drop schema verif cascade;
\echo 'CHECKLIST FORCE R3 TERMINEE'
