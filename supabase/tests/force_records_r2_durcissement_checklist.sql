-- ════════════════════════════════════════════════════════════════════════════
-- FORCE R2, DURCISSEMENT — CHECKLIST (migration 20270101100000)
-- ════════════════════════════════════════════════════════════════════════════
-- Exécutée sur une base NEUVE après R2 (et éventuellement R3 à R5), la
-- migration 20270101100000 et les identités de test (socle du banc jetable,
-- ou `force_records_r2_fixture_schema_reel.sql`). Chaque contrôle affiche
-- `ok - …` ; le premier écart lève `ECHEC - …` et arrête psql.
-- ⚠️ BASE LOCALE JETABLE UNIQUEMENT.
--
-- Identités (mêmes UUID que la checklist R2) : élève A (user …0a, fiche
-- b…0a), élève B (b…0b), coach C (…0c, écriture sur A), coach E (…0e,
-- écriture sur B), administrateur (…ff).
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
declare
  reussie boolean := false;
  etat text;
  message text;
begin
  begin
    execute requete;
    reussie := true;
  exception when others then
    get stacked diagnostics etat = returned_sqlstate, message = message_text;
  end;
  if reussie then raise exception 'ECHEC - % : aucune erreur levée', libelle; end if;
  if not (etat = any (etats)) then
    raise exception 'ECHEC - % : SQLSTATE % inattendu (%)', libelle, etat, message;
  end if;
  raise notice 'ok - % [%]', libelle, etat;
end $$;
create function verif.nombre(requete text) returns bigint
language plpgsql as $$
declare n bigint;
begin
  execute format('select count(*) from (%s) q', requete) into n;
  return n;
end $$;
-- Date du jour parisienne, celle de la règle en base.
create function verif.aujourdhui() returns date language sql stable as $$ select (now() at time zone 'Europe/Paris')::date $$;
-- Entrées EN VIGUEUR d'un élève / exercice / type : ni annulées, ni remplacées.
create function verif.en_vigueur(p_eleve uuid, p_exercice uuid, p_type text) returns setof public.student_strength_records
language sql stable as $$
  select r.* from public.student_strength_records r
   where r.student_id = p_eleve and r.exercise_library_id = p_exercice and r.type_record = p_type
     and not r.annule
     and not exists (select 1 from public.student_strength_records x where x.remplace_id = r.id)
$$;
grant execute on all functions in schema verif to anon, authenticated, service_role;

-- ════════════════════════════════════════════════════════════════════════════
-- S. STRUCTURE (postgres)
-- ════════════════════════════════════════════════════════════════════════════
select verif.ok((select data_type = 'uuid' and is_nullable = 'YES' from information_schema.columns
                  where table_schema = 'public' and table_name = 'student_strength_records' and column_name = 'retablit_id'),
  'DS1 colonne retablit_id : uuid, facultative');
select verif.ok(exists (select 1 from pg_constraint where conname = 'student_strength_records_retablissement_check'),
  'DS2 contrainte de cohérence du rétablissement présente');
select verif.ok((select count(*) = 2 from pg_trigger
                  where tgrelid = 'public.student_strength_records'::regclass and not tgisinternal
                    and tgname in ('student_strength_records_suppression_protegee', 'student_strength_records_vidage_interdit')),
  'DS3 déclencheurs de suppression protégée et de vidage interdit présents');
select verif.ok(not exists (select 1 from information_schema.role_table_grants
                             where table_schema = 'public' and table_name = 'student_strength_records'
                               and grantee = 'service_role' and privilege_type in ('UPDATE', 'DELETE', 'TRUNCATE')),
  'DS4 service_role : ni UPDATE, ni DELETE, ni TRUNCATE');
select verif.ok((select array_agg(privilege_type::text order by privilege_type) @> array['INSERT', 'SELECT']
                   from information_schema.role_table_grants
                  where table_schema = 'public' and table_name = 'student_strength_records' and grantee = 'service_role'),
  'DS5 service_role garde SELECT et INSERT');
select verif.ok((select count(*) = 2 from pg_policies where schemaname = 'public' and tablename = 'student_strength_records'),
  'DS6 politiques R2 inchangées (deux)');
select verif.ok(not has_function_privilege('authenticated', 'public.student_strength_records_suppression_protegee()', 'execute')
                and not has_function_privilege('anon', 'public.student_strength_records_vidage_interdit()', 'execute'),
  'DS7 nouvelles fonctions de déclencheur non exécutables par les rôles clients');

-- ════════════════════════════════════════════════════════════════════════════
-- D. DATE DE RÉALISATION
-- ════════════════════════════════════════════════════════════════════════════
begin;
select set_config('request.jwt.claims', '{"sub":"a0000000-0000-4000-8000-00000000000a","role":"authenticated"}', true);
set local role authenticated;
select verif.erreur(format($q$insert into public.student_strength_records (student_id, exercise_library_id, type_record, charge_kg, unite_charge, statut, source, realise_le)
  values ('b0000000-0000-4000-8000-00000000000a', 'e1000000-0000-4000-8000-000000000001', '1rm', 100, 'totale', 'reel', 'eleve', %L)$q$, verif.aujourdhui() + 1),
  array['23514'], 'DD1 date de demain (Paris) refusée');
insert into public.student_strength_records (id, student_id, exercise_library_id, type_record, charge_kg, unite_charge, statut, source, realise_le)
  values ('22222222-0000-4000-8000-0000000000d1', 'b0000000-0000-4000-8000-00000000000a', 'e1000000-0000-4000-8000-000000000002', '5rm', 60, 'totale', 'reel', 'eleve', verif.aujourdhui());
select verif.ok(exists (select 1 from public.student_strength_records where id = '22222222-0000-4000-8000-0000000000d1'),
  'DD2 date du jour (Paris) acceptée');
select verif.erreur($q$insert into public.student_strength_records (student_id, exercise_library_id, type_record, charge_kg, unite_charge, statut, source, realise_le)
  values ('b0000000-0000-4000-8000-00000000000a', 'e1000000-0000-4000-8000-000000000001', '1rm', 100, 'totale', 'reel', 'eleve', '2026-02-30')$q$,
  array['22008'], 'DD3 date impossible (2026-02-30) refusée');
insert into public.student_strength_records (id, student_id, exercise_library_id, type_record, charge_kg, unite_charge, statut, source, realise_le, remplace_id, annule)
  values ('22222222-0000-4000-8000-0000000000d2', 'b0000000-0000-4000-8000-00000000000a', 'e1000000-0000-4000-8000-000000000002', '5rm', 1, 'totale', 'reel', 'eleve', '2099-12-31',
          '22222222-0000-4000-8000-0000000000d1', true);
select verif.ok((select annule and realise_le = verif.aujourdhui() from public.student_strength_records where id = '22222222-0000-4000-8000-0000000000d2'),
  'DD4 annulation : la date future envoyée est ignorée, celle de la cible est recopiée');
commit;
select verif.erreur(format($q$insert into public.student_strength_records (student_id, exercise_library_id, type_record, charge_kg, unite_charge, statut, source, realise_le)
  values ('b0000000-0000-4000-8000-00000000000a', 'e1000000-0000-4000-8000-000000000001', '1rm', 100, 'totale', 'reel', 'detection_seance', %L)$q$, verif.aujourdhui() + 1),
  array['23514'], 'DD5 date future refusée même pour un rôle privilégié');

-- ════════════════════════════════════════════════════════════════════════════
-- H. ANNULER UNE CORRECTION RÉTABLIT LA VALEUR PRÉCÉDENTE
-- ════════════════════════════════════════════════════════════════════════════
begin;
select set_config('request.jwt.claims', '{"sub":"a0000000-0000-4000-8000-00000000000a","role":"authenticated"}', true);
set local role authenticated;
-- A : 100 kg ; C : correction à 105 kg ; annulation de C.
insert into public.student_strength_records (id, student_id, exercise_library_id, type_record, charge_kg, unite_charge, statut, source, realise_le)
  values ('22222222-0000-4000-8000-0000000000a0', 'b0000000-0000-4000-8000-00000000000a', 'e1000000-0000-4000-8000-000000000001', '1rm', 100, 'totale', 'reel', 'eleve', '2026-10-01');
insert into public.student_strength_records (id, student_id, exercise_library_id, type_record, charge_kg, unite_charge, statut, source, realise_le, remplace_id, motif)
  values ('22222222-0000-4000-8000-0000000000c0', 'b0000000-0000-4000-8000-00000000000a', 'e1000000-0000-4000-8000-000000000001', '1rm', 105, 'totale', 'reel', 'eleve', '2026-10-02',
          '22222222-0000-4000-8000-0000000000a0', 'correction');
insert into public.student_strength_records (id, student_id, exercise_library_id, type_record, charge_kg, unite_charge, statut, source, realise_le, remplace_id, annule, motif, retablit_id)
  values ('22222222-0000-4000-8000-0000000000e0', 'b0000000-0000-4000-8000-00000000000a', 'e1000000-0000-4000-8000-000000000001', '1rm', 1, 'totale', 'reel', 'eleve', '2026-01-01',
          '22222222-0000-4000-8000-0000000000c0', true, 'correction erronée', '22222222-0000-4000-8000-0000000000c0');
select verif.ok((select not annule and charge_kg = 100 and realise_le = '2026-10-01' and statut = 'reel'
                        and remplace_id = '22222222-0000-4000-8000-0000000000c0'::uuid
                        and retablit_id = '22222222-0000-4000-8000-0000000000a0'::uuid
                        and cree_par = 'a0000000-0000-4000-8000-00000000000a'::uuid and source = 'eleve'
                   from public.student_strength_records where id = '22222222-0000-4000-8000-0000000000e0'),
  'DH1 annuler C crée une entrée qui RÉTABLIT A (100 kg, date de A, retablit_id = A imposé par la base, pas celui envoyé)');
select verif.ok((select charge_kg = 100 and not annule and remplace_id is null from public.student_strength_records where id = '22222222-0000-4000-8000-0000000000a0')
                and (select charge_kg = 105 and not annule from public.student_strength_records where id = '22222222-0000-4000-8000-0000000000c0'),
  'DH2 A et C restent intactes dans l''historique');
select verif.ok((select count(*) = 1 and min(charge_kg) = 100 from verif.en_vigueur('b0000000-0000-4000-8000-00000000000a', 'e1000000-0000-4000-8000-000000000001', '1rm')),
  'DH3 une seule entrée en vigueur : le rétablissement, 100 kg');
-- Annulations successives : annuler le rétablissement rétablit 105 kg.
insert into public.student_strength_records (id, student_id, exercise_library_id, type_record, charge_kg, unite_charge, statut, source, realise_le, remplace_id, annule)
  values ('22222222-0000-4000-8000-0000000000e1', 'b0000000-0000-4000-8000-00000000000a', 'e1000000-0000-4000-8000-000000000001', '1rm', 1, 'totale', 'reel', 'eleve', '2026-01-01',
          '22222222-0000-4000-8000-0000000000e0', true);
select verif.ok((select not annule and charge_kg = 105 and realise_le = '2026-10-02' and retablit_id = '22222222-0000-4000-8000-0000000000c0'::uuid
                   from public.student_strength_records where id = '22222222-0000-4000-8000-0000000000e1')
                and (select count(*) = 1 and min(charge_kg) = 105 from verif.en_vigueur('b0000000-0000-4000-8000-00000000000a', 'e1000000-0000-4000-8000-000000000001', '1rm')),
  'DH4 annuler le rétablissement rétablit la valeur qu''il avait remplacée (105 kg)');
-- Corrections successives : A2 80 → 85 → 90 ; annuler 90 rétablit 85 ; annuler ce rétablissement rétablit 90.
insert into public.student_strength_records (id, student_id, exercise_library_id, type_record, charge_kg, unite_charge, statut, source, realise_le)
  values ('22222222-0000-4000-8000-0000000000b0', 'b0000000-0000-4000-8000-00000000000a', 'e1000000-0000-4000-8000-000000000002', '1rm', 80, 'totale', 'reel', 'eleve', '2026-09-01');
insert into public.student_strength_records (id, student_id, exercise_library_id, type_record, charge_kg, unite_charge, statut, source, realise_le, remplace_id)
  values ('22222222-0000-4000-8000-0000000000b1', 'b0000000-0000-4000-8000-00000000000a', 'e1000000-0000-4000-8000-000000000002', '1rm', 85, 'totale', 'reel', 'eleve', '2026-09-01',
          '22222222-0000-4000-8000-0000000000b0');
insert into public.student_strength_records (id, student_id, exercise_library_id, type_record, charge_kg, unite_charge, statut, source, realise_le, remplace_id)
  values ('22222222-0000-4000-8000-0000000000b2', 'b0000000-0000-4000-8000-00000000000a', 'e1000000-0000-4000-8000-000000000002', '1rm', 90, 'par_haltere', 'estime', 'eleve', '2026-09-03',
          '22222222-0000-4000-8000-0000000000b1');
insert into public.student_strength_records (id, student_id, exercise_library_id, type_record, charge_kg, unite_charge, statut, source, realise_le, remplace_id, annule)
  values ('22222222-0000-4000-8000-0000000000b3', 'b0000000-0000-4000-8000-00000000000a', 'e1000000-0000-4000-8000-000000000002', '1rm', 1, 'totale', 'reel', 'eleve', '2026-01-01',
          '22222222-0000-4000-8000-0000000000b2', true);
select verif.ok((select charge_kg = 85 and unite_charge = 'totale' and statut = 'reel' and realise_le = '2026-09-01' and retablit_id = '22222222-0000-4000-8000-0000000000b1'::uuid
                   from public.student_strength_records where id = '22222222-0000-4000-8000-0000000000b3'),
  'DH5 trois corrections successives : annuler la dernière rétablit l''avant-dernière (85 kg, unité, statut et date compris)');
insert into public.student_strength_records (id, student_id, exercise_library_id, type_record, charge_kg, unite_charge, statut, source, realise_le, remplace_id, annule)
  values ('22222222-0000-4000-8000-0000000000b4', 'b0000000-0000-4000-8000-00000000000a', 'e1000000-0000-4000-8000-000000000002', '1rm', 1, 'totale', 'reel', 'eleve', '2026-01-01',
          '22222222-0000-4000-8000-0000000000b3', true);
select verif.ok((select charge_kg = 90 and unite_charge = 'par_haltere' and statut = 'estime' and retablit_id = '22222222-0000-4000-8000-0000000000b2'::uuid
                   from public.student_strength_records where id = '22222222-0000-4000-8000-0000000000b4')
                and verif.nombre('select 1 from public.student_strength_records where id::text like ''22222222-0000-4000-8000-0000000000b%''') = 5,
  'DH6 annulations successives : 90 kg par haltère rétabli, cinq entrées, aucune modifiée');
-- Annuler une saisie d'origine reste une annulation pure (règle R2).
select verif.ok((select annule and retablit_id is null and charge_kg = 60 from public.student_strength_records where id = '22222222-0000-4000-8000-0000000000d2'),
  'DH7 annuler une saisie d''origine reste une annulation pure (aucun rétablissement)');
-- Références incohérentes.
select verif.erreur($q$insert into public.student_strength_records (student_id, exercise_library_id, type_record, charge_kg, unite_charge, statut, source, realise_le, remplace_id, annule)
  values ('b0000000-0000-4000-8000-00000000000a', 'e1000000-0000-4000-8000-000000000002', '1rm', 1, 'totale', 'reel', 'eleve', '2026-01-01', '22222222-0000-4000-8000-0000000000b2', true)$q$,
  array['23505'], 'DH8 une entrée déjà annulée ou corrigée ne s''annule pas deux fois (chaîne linéaire)');
select verif.erreur($q$insert into public.student_strength_records (id, student_id, exercise_library_id, type_record, charge_kg, unite_charge, statut, source, realise_le, remplace_id)
  values ('22222222-0000-4000-8000-0000000000f9', 'b0000000-0000-4000-8000-00000000000a', 'e1000000-0000-4000-8000-000000000002', '1rm', 1, 'totale', 'reel', 'eleve', '2026-01-01', '22222222-0000-4000-8000-0000000000f9')$q$,
  array['23514', '23503'], 'DH9 cycle impossible : une entrée ne se remplace pas elle-même');
insert into public.student_strength_records (id, student_id, exercise_library_id, type_record, charge_kg, unite_charge, statut, source, realise_le, retablit_id)
  values ('22222222-0000-4000-8000-0000000000f1', 'b0000000-0000-4000-8000-00000000000a', 'e1000000-0000-4000-8000-000000000002', '5rm', 50, 'totale', 'reel', 'eleve', '2026-08-01',
          '22222222-0000-4000-8000-0000000000b0');
select verif.ok((select retablit_id is null from public.student_strength_records where id = '22222222-0000-4000-8000-0000000000f1'),
  'DH10 un retablit_id envoyé par le client est ignoré (saisie neuve)');
commit;

-- Le coach annule la correction de l'élève : rétablissement, auteur = coach.
begin;
select set_config('request.jwt.claims', '{"sub":"a0000000-0000-4000-8000-00000000000c","role":"authenticated"}', true);
set local role authenticated;
insert into public.student_strength_records (id, student_id, exercise_library_id, type_record, charge_kg, unite_charge, statut, source, realise_le, remplace_id, annule)
  values ('22222222-0000-4000-8000-0000000000e2', 'b0000000-0000-4000-8000-00000000000a', 'e1000000-0000-4000-8000-000000000001', '1rm', 1, 'totale', 'reel', 'coach', '2026-01-01',
          '22222222-0000-4000-8000-0000000000e1', true);
select verif.ok((select charge_kg = 100 and source = 'coach' and cree_par = 'a0000000-0000-4000-8000-00000000000c'::uuid
                   from public.student_strength_records where id = '22222222-0000-4000-8000-0000000000e2'),
  'DH11 le coach annule le rétablissement de l''élève : 100 kg rétablis, la nouvelle entrée porte le coach');
commit;

-- L'élève B ne touche pas aux chaînes de A.
begin;
select set_config('request.jwt.claims', '{"sub":"a0000000-0000-4000-8000-00000000000b","role":"authenticated"}', true);
set local role authenticated;
select verif.erreur($q$insert into public.student_strength_records (student_id, exercise_library_id, type_record, charge_kg, unite_charge, statut, source, realise_le, remplace_id, annule)
  values ('b0000000-0000-4000-8000-00000000000b', 'e1000000-0000-4000-8000-000000000001', '1rm', 1, 'totale', 'reel', 'eleve', '2026-01-01', '22222222-0000-4000-8000-0000000000e2', true)$q$,
  array['23514'], 'DH12 refus : un autre élève n''annule pas une entrée de A');
commit;

-- ════════════════════════════════════════════════════════════════════════════
-- P. RÔLES PRIVILÉGIÉS — suppression, vidage, auteur
-- ════════════════════════════════════════════════════════════════════════════
select verif.erreur($q$delete from public.student_strength_records where id = '22222222-0000-4000-8000-0000000000e2'$q$,
  array['42501'], 'DP1 postgres : suppression de la DERNIÈRE entrée d''une chaîne refusée (plus de retour silencieux)');
select verif.erreur($q$delete from public.student_strength_records where id = '22222222-0000-4000-8000-0000000000d2'$q$,
  array['42501'], 'DP2 postgres : suppression d''une annulation refusée');
select verif.erreur($q$delete from public.student_strength_records where id = '22222222-0000-4000-8000-0000000000a0'$q$,
  array['42501'], 'DP3 postgres : suppression d''une entrée référencée refusée');
-- `cascade` : avec R5, le registre des détections référence la table et un
-- TRUNCATE simple est refusé par PostgreSQL lui-même (0A000, mesuré sur le
-- schéma réel) AVANT tout déclencheur ; en cascade, c'est bien le
-- déclencheur de vidage interdit qui refuse, avec ou sans R5.
select verif.erreur($q$truncate public.student_strength_records cascade$q$,
  array['42501'], 'DP4 postgres : vidage de la table refusé, même en cascade (déclencheur)');
select verif.erreur($q$update public.student_strength_records set cree_par = null where id = '22222222-0000-4000-8000-0000000000a0'$q$,
  array['42501'], 'DP5 postgres : effacer l''auteur à la main est refusé');
select verif.erreur($q$update public.student_strength_records set cree_par = 'a0000000-0000-4000-8000-00000000000c' where id = '22222222-0000-4000-8000-0000000000a0'$q$,
  array['42501'], 'DP6 postgres : changer l''auteur est refusé');
begin;
set local role service_role;
select verif.erreur($q$delete from public.student_strength_records where id = '22222222-0000-4000-8000-0000000000e2'$q$,
  array['42501'], 'DP7 service_role : suppression refusée');
select verif.erreur($q$truncate public.student_strength_records$q$,
  array['42501'], 'DP8 service_role : vidage refusé');
select verif.erreur($q$update public.student_strength_records set cree_par = null where id = '22222222-0000-4000-8000-0000000000a0'$q$,
  array['42501'], 'DP9 service_role : modification de l''auteur refusée');
commit;
select verif.ok(verif.nombre('select 1 from public.student_strength_records where student_id = ''b0000000-0000-4000-8000-00000000000a''') = 13,
  'DP10 les treize entrées de A sont toujours là');

-- Comportements légitimes des clés étrangères.
insert into public.student_strength_records (id, student_id, exercise_library_id, type_record, charge_kg, unite_charge, statut, source, realise_le, workout_feedback_id, set_number)
  values ('22222222-0000-4000-8000-0000000000aa', 'b0000000-0000-4000-8000-00000000000a', 'e1000000-0000-4000-8000-000000000002', '5rm', 70, 'totale', 'reel', 'coach', '2026-11-20',
          'f0000000-0000-4000-8000-0000000000a2', 2);
select verif.erreur($q$update public.student_strength_records set workout_feedback_id = null where id = '22222222-0000-4000-8000-0000000000aa'$q$,
  array['42501'], 'DP11 postgres : effacer à la main le lien vers un retour EXISTANT est refusé');
delete from public.workout_feedback where id = 'f0000000-0000-4000-8000-0000000000a2';
select verif.ok((select workout_feedback_id is null and charge_kg = 70 and set_number = 2 from public.student_strength_records where id = '22222222-0000-4000-8000-0000000000aa'),
  'DP12 retour de séance supprimé : le record reste, seul le lien passe à NULL (clé étrangère)');
delete from auth.users where id = 'a0000000-0000-4000-8000-00000000000c';
select verif.ok((select cree_par is null and charge_kg = 100 and source = 'coach' from public.student_strength_records where id = '22222222-0000-4000-8000-0000000000e2'),
  'DP13 compte auteur supprimé : le record reste, l''auteur passe à NULL (clé étrangère)');
select verif.erreur($q$delete from public.exercise_library where id = 'e1000000-0000-4000-8000-000000000001'$q$,
  array['23503', '42501'], 'DP14 exercice portant des records : suppression toujours refusée');
-- Cascade : B garde ses records, A perd tous les siens (chaînes et rétablissements compris).
begin;
select set_config('request.jwt.claims', '{"sub":"a0000000-0000-4000-8000-00000000000b","role":"authenticated"}', true);
set local role authenticated;
insert into public.student_strength_records (id, student_id, exercise_library_id, type_record, charge_kg, unite_charge, statut, source, realise_le)
  values ('22222222-0000-4000-8000-0000000000bb', 'b0000000-0000-4000-8000-00000000000b', 'e1000000-0000-4000-8000-000000000001', '1rm', 120, 'totale', 'reel', 'eleve', '2026-10-05');
commit;
delete from public.students where id = 'b0000000-0000-4000-8000-00000000000a';
select verif.ok(verif.nombre('select 1 from public.student_strength_records where student_id = ''b0000000-0000-4000-8000-00000000000a''') = 0
                and verif.nombre('select 1 from public.student_strength_records where id = ''22222222-0000-4000-8000-0000000000bb''') = 1,
  'DP15 suppression d''un élève : ses records partent en cascade (rétablissements compris), ceux de B restent');
select verif.erreur($q$delete from public.student_strength_records where id = '22222222-0000-4000-8000-0000000000bb'$q$,
  array['42501'], 'DP16 après la cascade, la suppression directe reste refusée');

drop schema verif cascade;
\echo 'CHECKLIST FORCE R2 DURCISSEMENT TERMINEE'
