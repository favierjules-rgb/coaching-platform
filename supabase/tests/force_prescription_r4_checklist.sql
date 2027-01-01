-- ════════════════════════════════════════════════════════════════════════════
-- FORCE R4 — CHECKLIST : prescription d'intensité et charges individualisées
-- ════════════════════════════════════════════════════════════════════════════
-- Exécutée sur une base reconstruite depuis le schéma RÉEL de la Production
-- (aucune donnée), APRÈS les migrations 20261231120000 (R2), 20261231130000
-- (R3), 20261231140000 (R4) et la fixture d'identités du lot R2
-- (`force_records_r2_fixture_schema_reel.sql`). Chaque contrôle affiche
-- `ok - …` ; le premier écart lève `ECHEC - …` (ON_ERROR_STOP).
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
-- Lecture SANS RLS de l'état d'un exercice (définie par postgres) : le
-- contrôle doit voir la vérité, quel que soit le rôle simulé.
create function verif.prescription(p_id uuid) returns jsonb language sql security definer set search_path = '' as $$
  select jsonb_build_object('mode', intensite_mode, 'reference', intensite_reference, 'valeurs', to_jsonb(intensite_valeurs),
                            'charges', to_jsonb(charges_directes_kg), 'unite', charge_unite, 'type', type_charge, 'rpe', recommended_rpe)
    from public.workout_exercises where id = p_id $$;
create function verif.nombre_exercices(p_session uuid) returns bigint language sql security definer set search_path = '' as $$
  select count(*) from public.workout_exercises where session_id = p_session $$;
create function verif.horodatage(p_session uuid) returns timestamptz language sql security definer set search_path = '' as $$
  select updated_at from public.workout_sessions where id = p_session $$;
create function verif.snapshot(p_feedback uuid) returns jsonb language sql security definer set search_path = '' as $$
  select prescribed_snapshot from public.workout_feedback where id = p_feedback $$;
-- Un exercice tel que le constructeur l'envoie. `p_prescription` : NULL SQL =
-- clé absente (client antérieur au lot R4) ; 'null'::jsonb = prescription retirée.
create function verif.exercice(p_id text, p_nom text, p_series int, p_bibliotheque uuid, p_prescription jsonb)
returns jsonb language sql immutable as $$
  select jsonb_build_object('id', p_id, 'name', p_nom, 'sets', p_series, 'reps', '5', 'rest_seconds', 120, 'tempo', '',
                            'recommended_load', '', 'recommended_rpe', '', 'video_url', '', 'notes', '',
                            'muscle_group', null, 'exercise_library_id', p_bibliotheque)
         || case when p_prescription is null then '{}'::jsonb else jsonb_build_object('prescription_force', p_prescription) end $$;
-- Enregistrement par le constructeur, AVEC LES DROITS DE L'APPELANT
-- (fonction SECURITY INVOKER) ; seul l'horodatage du verrou est lu sans RLS.
create function verif.enregistrer(p_exercices jsonb) returns jsonb language sql as $$
  select public.save_training_session_blocks(jsonb_build_object(
    'session_id', '40000000-0000-4000-8000-000000000003',
    'expected_updated_at', verif.horodatage('40000000-0000-4000-8000-000000000003'),
    'blocks', jsonb_build_array(jsonb_build_object(
      'id', '40000000-0000-4000-8000-000000000004', 'category', 'strength', 'title', '', 'color_key', 'gray',
      'position', 0, 'exercises', p_exercices)))) $$;
-- Tentative dont l'issue est RAPPORTÉE (SQLSTATE ou « aucune erreur ») : pour
-- un refus par RLS, la propriété vérifiée est l'absence de modification, pas
-- la forme du refus (une mise à jour filtrée par RLS ne lève pas d'erreur).
create function verif.tenter(requete text) returns text language plpgsql as $$
declare etat text;
begin
  begin execute requete; return 'aucune erreur';
  exception when others then get stacked diagnostics etat = returned_sqlstate; return etat;
  end;
end $$;
grant execute on all functions in schema verif to anon, authenticated, service_role;

-- Programme du coach C : une séance, un bloc de force, deux exercices SANS prescription.
insert into public.programs (id, coach_id, name) values
  ('40000000-0000-4000-8000-000000000001', 'c0000000-0000-4000-8000-00000000000c', 'Programme test R4');
insert into public.program_weeks (id, program_id, week_number) values
  ('40000000-0000-4000-8000-000000000002', '40000000-0000-4000-8000-000000000001', 1);
insert into public.workout_sessions (id, program_id, program_week_id, day, name) values
  ('40000000-0000-4000-8000-000000000003', '40000000-0000-4000-8000-000000000001',
   '40000000-0000-4000-8000-000000000002', 'Lundi', 'Séance test R4');
insert into public.training_blocks (id, session_id, block_type, title, color_key, position) values
  ('40000000-0000-4000-8000-000000000004', '40000000-0000-4000-8000-000000000003', 'strength', '', 'gray', 0);
insert into public.workout_exercises (id, session_id, block_id, order_index, name, sets, reps, exercise_library_id) values
  ('40000000-0000-4000-8000-000000000011', '40000000-0000-4000-8000-000000000003', '40000000-0000-4000-8000-000000000004',
   0, 'Squat (test R2)', 3, '5', 'e1000000-0000-4000-8000-000000000001'),
  ('40000000-0000-4000-8000-000000000012', '40000000-0000-4000-8000-000000000003', '40000000-0000-4000-8000-000000000004',
   1, 'Développé couché (test R2)', 4, '8', 'e1000000-0000-4000-8000-000000000002');

-- ── S. Structure ────────────────────────────────────────────────────────────
select verif.ok((select count(*) = 6 from information_schema.columns
                  where table_schema = 'public' and table_name = 'workout_exercises' and is_nullable = 'YES'
                    and ((column_name in ('intensite_mode', 'intensite_reference', 'charge_unite', 'type_charge') and data_type = 'text')
                      or (column_name in ('intensite_valeurs', 'charges_directes_kg') and data_type = 'ARRAY' and udt_name = '_numeric'))),
  'S1 six colonnes nullables : intensite_mode, intensite_reference, charge_unite, type_charge (text), intensite_valeurs, charges_directes_kg (numeric[])');
select verif.ok((select count(*) = 15 from pg_constraint where conrelid = 'public.workout_exercises'::regclass and conname in (
                  'workout_exercises_intensite_mode_check', 'workout_exercises_intensite_reference_check',
                  'workout_exercises_intensite_reference_coherente_check', 'workout_exercises_intensite_valeurs_presentes_check',
                  'workout_exercises_intensite_valeurs_check', 'workout_exercises_intensite_valeurs_series_check',
                  'workout_exercises_charges_directes_check', 'workout_exercises_charges_directes_series_check',
                  'workout_exercises_charge_unite_check', 'workout_exercises_charges_directes_unite_check',
                  'workout_exercises_rpe_cible_exclusif_check', 'workout_exercises_type_charge_check',
                  'workout_exercises_type_charge_pourcentage_check', 'workout_exercises_type_charge_sans_charge_check',
                  'workout_exercises_type_charge_unite_check')),
  'S2 quinze contraintes CHECK nommées');
select verif.ok((select count(*) = 3 from pg_proc where pronamespace = 'public'::regnamespace
                  and proname in ('force_intensites_valides', 'force_charges_directes_valides', 'force_tableau_numerique')
                  and provolatile = 'i' and not prosecdef and proconfig = array['search_path=""']),
  'S3 trois fonctions de contrôle IMMUTABLE, SECURITY INVOKER, search_path vide');
select verif.ok(not has_function_privilege('anon', 'public.force_intensites_valides(text, numeric[])', 'execute')
                and not has_function_privilege('anon', 'public.force_tableau_numerique(jsonb)', 'execute')
                and has_function_privilege('authenticated', 'public.force_charges_directes_valides(numeric[])', 'execute')
                and has_function_privilege('authenticated', 'public.force_tableau_numerique(jsonb)', 'execute'),
  'S4 fonctions de contrôle : exécutables par authenticated, pas par anon');
select verif.ok((select bool_and(case proname
                    when 'save_training_session_blocks' then not prosecdef and proacl::text = '{postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}'
                    when 'provision_program_copy' then prosecdef and proacl::text = '{postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}'
                    when 'build_prescribed_snapshot' then prosecdef and proacl::text = '{postgres=X/postgres,service_role=X/postgres}'
                  end) and count(*) = 3
                  from pg_proc where pronamespace = 'public'::regnamespace
                   and proname in ('save_training_session_blocks', 'provision_program_copy', 'build_prescribed_snapshot')),
  'S5 les trois fonctions remplacées gardent leur mode (INVOKER / DEFINER) et leurs droits');
select verif.ok((select count(*) = 0 from public.workout_exercises
                  where intensite_mode is not null or intensite_reference is not null or intensite_valeurs is not null
                     or charges_directes_kg is not null or charge_unite is not null or type_charge is not null),
  'S6 aucune prescription posée par la migration (l''existant reste sans mode)');

-- ── K. Contraintes (postgres) ───────────────────────────────────────────────
select verif.erreur($q$update public.workout_exercises set intensite_mode = 'vitesse', intensite_valeurs = '{1}' where id = '40000000-0000-4000-8000-000000000011'$q$,
  array['23514'], 'K1 mode inconnu refusé');
select verif.erreur($q$update public.workout_exercises set intensite_mode = 'pourcentage', intensite_valeurs = '{80}' where id = '40000000-0000-4000-8000-000000000011'$q$,
  array['23514'], 'K2 pourcentage sans référence refusé');
select verif.erreur($q$update public.workout_exercises set intensite_mode = 'rpe', intensite_reference = '1rm_reel', intensite_valeurs = '{8}' where id = '40000000-0000-4000-8000-000000000011'$q$,
  array['23514'], 'K3 référence hors mode pourcentage refusée');
select verif.erreur($q$update public.workout_exercises set intensite_mode = 'rir' where id = '40000000-0000-4000-8000-000000000011'$q$,
  array['23514'], 'K4 mode sans intensités refusé');
select verif.erreur($q$update public.workout_exercises set intensite_valeurs = '{8}' where id = '40000000-0000-4000-8000-000000000011'$q$,
  array['23514'], 'K5 intensités sans mode refusées');
select verif.erreur($q$update public.workout_exercises set intensite_mode = 'pourcentage', intensite_reference = '1rm_reel', intensite_valeurs = '{0}' where id = '40000000-0000-4000-8000-000000000011'$q$,
  array['23514'], 'K6 pourcentage 0 refusé');
select verif.erreur($q$update public.workout_exercises set intensite_mode = 'pourcentage', intensite_reference = '1rm_reel', intensite_valeurs = '{100.5}' where id = '40000000-0000-4000-8000-000000000011'$q$,
  array['23514'], 'K7 pourcentage au-delà de 100 refusé');
select verif.erreur($q$update public.workout_exercises set intensite_mode = 'pourcentage', intensite_reference = '5rm', intensite_valeurs = '{72.555}' where id = '40000000-0000-4000-8000-000000000011'$q$,
  array['23514'], 'K8 pourcentage au-delà du centième refusé');
select verif.erreur($q$update public.workout_exercises set intensite_mode = 'rpe', intensite_valeurs = '{8.3}' where id = '40000000-0000-4000-8000-000000000011'$q$,
  array['23514'], 'K9 RPE hors grille de 0,5 refusé');
select verif.erreur($q$update public.workout_exercises set intensite_mode = 'rpe', intensite_valeurs = '{0.5}' where id = '40000000-0000-4000-8000-000000000011'$q$,
  array['23514'], 'K10 RPE sous 1 refusé');
select verif.erreur($q$update public.workout_exercises set intensite_mode = 'rir', intensite_valeurs = '{10.5}' where id = '40000000-0000-4000-8000-000000000011'$q$,
  array['23514'], 'K11 RIR au-delà de 10 refusé');
select verif.erreur($q$update public.workout_exercises set intensite_mode = 'rir', intensite_valeurs = '{2.25}' where id = '40000000-0000-4000-8000-000000000011'$q$,
  array['23514'], 'K12 RIR hors grille de 0,5 refusé');
select verif.erreur($q$update public.workout_exercises set intensite_mode = 'rir', intensite_valeurs = '{3,2}' where id = '40000000-0000-4000-8000-000000000011'$q$,
  array['23514'], 'K13 deux intensités pour trois séries refusées');
select verif.erreur($q$update public.workout_exercises set intensite_mode = 'rir', intensite_valeurs = '{3,NULL,1}' where id = '40000000-0000-4000-8000-000000000011'$q$,
  array['23514'], 'K14 intensité NULL dans la liste refusée');
select verif.erreur($q$update public.workout_exercises set intensite_mode = 'rir', intensite_valeurs = '{}' where id = '40000000-0000-4000-8000-000000000011'$q$,
  array['23514'], 'K15 liste d''intensités vide refusée');
select verif.erreur($q$update public.workout_exercises set charges_directes_kg = '{100}' where id = '40000000-0000-4000-8000-000000000011'$q$,
  array['23514'], 'K16 charges directes sans unité refusées');
select verif.erreur($q$update public.workout_exercises set charges_directes_kg = '{0}', charge_unite = 'totale' where id = '40000000-0000-4000-8000-000000000011'$q$,
  array['23514'], 'K17 charge directe nulle refusée');
select verif.erreur($q$update public.workout_exercises set charges_directes_kg = '{1000.01}', charge_unite = 'totale' where id = '40000000-0000-4000-8000-000000000011'$q$,
  array['23514'], 'K18 charge directe au-delà de 1000 kg refusée');
select verif.erreur($q$update public.workout_exercises set charges_directes_kg = '{60,70}', charge_unite = 'totale' where id = '40000000-0000-4000-8000-000000000011'$q$,
  array['23514'], 'K19 deux charges pour trois séries refusées');
select verif.erreur($q$update public.workout_exercises set charges_directes_kg = '{60}', charge_unite = 'paire' where id = '40000000-0000-4000-8000-000000000011'$q$,
  array['23514'], 'K20 unité inconnue refusée');
select verif.erreur($q$update public.workout_exercises set intensite_mode = 'rpe', intensite_valeurs = '{8}', recommended_rpe = '8' where id = '40000000-0000-4000-8000-000000000011'$q$,
  array['23514'], 'K21 un mode et un RPE cible libre ne coexistent pas');
update public.workout_exercises
   set intensite_mode = 'pourcentage', intensite_reference = '1rm_estime', intensite_valeurs = '{70,75,82.5}',
       charges_directes_kg = '{24.5}', charge_unite = 'par_haltere'
 where id = '40000000-0000-4000-8000-000000000011';
select verif.ok(verif.prescription('40000000-0000-4000-8000-000000000011')
                = '{"mode":"pourcentage","reference":"1rm_estime","valeurs":[70,75,82.5],"charges":[24.5],"unite":"par_haltere","type":null,"rpe":null}'::jsonb,
  'K22 prescription complète acceptée telle quelle (une intensité par série, une charge pour toutes)');
select verif.erreur($q$update public.workout_exercises set type_charge = 'machine' where id = '40000000-0000-4000-8000-000000000011'$q$,
  array['23514'], 'K23 type de charge inconnu refusé');
select verif.erreur($q$update public.workout_exercises set type_charge = 'lest', charges_directes_kg = '{10}', charge_unite = 'totale' where id = '40000000-0000-4000-8000-000000000011'$q$,
  array['23514'], 'K24 un pourcentage de record ne s''applique pas à un lest');
update public.workout_exercises set intensite_mode = null, intensite_reference = null, intensite_valeurs = null,
       charges_directes_kg = null, charge_unite = null where id = '40000000-0000-4000-8000-000000000011';
select verif.erreur($q$update public.workout_exercises set type_charge = 'poids_du_corps', charges_directes_kg = '{10}', charge_unite = 'totale' where id = '40000000-0000-4000-8000-000000000011'$q$,
  array['23514'], 'K25 poids du corps sans lest : aucune charge directe');
select verif.erreur($q$update public.workout_exercises set type_charge = 'assistance', charges_directes_kg = '{20}', charge_unite = 'par_haltere' where id = '40000000-0000-4000-8000-000000000011'$q$,
  array['23514'], 'K26 une assistance ne s''exprime pas par haltère');
update public.workout_exercises set type_charge = 'poids_du_corps', intensite_mode = 'rir', intensite_valeurs = '{2}'
 where id = '40000000-0000-4000-8000-000000000011';
select verif.ok(verif.prescription('40000000-0000-4000-8000-000000000011')
                = '{"mode":"rir","reference":null,"valeurs":[2],"charges":null,"unite":null,"type":"poids_du_corps","rpe":null}'::jsonb,
  'K27 poids du corps en RIR, sans aucune charge, accepté');
update public.workout_exercises set type_charge = 'assistance', charges_directes_kg = '{30,20,10}', charge_unite = 'totale'
 where id = '40000000-0000-4000-8000-000000000011';
select verif.ok(verif.prescription('40000000-0000-4000-8000-000000000011')->>'type' = 'assistance',
  'K28 exercice assisté avec une assistance par série, accepté');
update public.workout_exercises set intensite_mode = null, intensite_reference = null, intensite_valeurs = null,
       charges_directes_kg = null, charge_unite = null, type_charge = null where id = '40000000-0000-4000-8000-000000000011';

-- ── R. Enregistrement par le constructeur — coach principal C ──────────────
begin;
select set_config('request.jwt.claims', '{"sub":"a0000000-0000-4000-8000-00000000000c","role":"authenticated"}', true);
set local role authenticated;
select verif.enregistrer(jsonb_build_array(
  verif.exercice('40000000-0000-4000-8000-000000000011', 'Squat (test R2)', 3, 'e1000000-0000-4000-8000-000000000001',
    '{"mode":"pourcentage","reference":"1rm_reel","valeurs":[70,75,80],"charges_directes_kg":null,"charge_unite":null}'),
  verif.exercice('40000000-0000-4000-8000-000000000012', 'Développé couché (test R2)', 4, 'e1000000-0000-4000-8000-000000000002', null),
  verif.exercice('new-exercise:40000000-0000-4000-8000-000000000013', 'Tractions (test R4)', 3, null,
    '{"mode":"rir","reference":null,"valeurs":[2],"charges_directes_kg":[10],"charge_unite":"totale","type_charge":"lest"}')));
select verif.ok(verif.prescription('40000000-0000-4000-8000-000000000011')
                = '{"mode":"pourcentage","reference":"1rm_reel","valeurs":[70,75,80],"charges":null,"unite":null,"type":null,"rpe":null}'::jsonb,
  'R1 le coach pose un pourcentage du 1RM réel, différent par série');
select verif.ok((select count(*) = 1 from public.workout_exercises where session_id = '40000000-0000-4000-8000-000000000003'
                  and name = 'Tractions (test R4)' and intensite_mode = 'rir' and intensite_valeurs = '{2}'
                  and charges_directes_kg = '{10}' and charge_unite = 'totale' and type_charge = 'lest'),
  'R2 un exercice créé porte sa prescription RIR, son lest et son type de charge');
select verif.ok(verif.prescription('40000000-0000-4000-8000-000000000012')
                = '{"mode":null,"reference":null,"valeurs":null,"charges":null,"unite":null,"type":null,"rpe":null}'::jsonb,
  'R3 un exercice envoyé sans la clé reste sans prescription');
commit;

begin;
select set_config('request.jwt.claims', '{"sub":"a0000000-0000-4000-8000-00000000000c","role":"authenticated"}', true);
set local role authenticated;
select verif.enregistrer((select jsonb_agg(verif.exercice(id::text, name, sets, exercise_library_id, null) order by order_index)
                            from public.workout_exercises where session_id = '40000000-0000-4000-8000-000000000003'));
select verif.ok(verif.prescription('40000000-0000-4000-8000-000000000011')->>'mode' = 'pourcentage'
                and (select count(*) = 1 from public.workout_exercises where name = 'Tractions (test R4)' and intensite_mode = 'rir'),
  'R4 un client antérieur au lot R4 (clé absente) n''efface aucune prescription');
select verif.erreur($q$select verif.enregistrer(jsonb_build_array(
    verif.exercice('40000000-0000-4000-8000-000000000011', 'Squat (test R2)', 3, 'e1000000-0000-4000-8000-000000000001',
      '{"mode":"rpe","reference":null,"valeurs":[8.3],"charges_directes_kg":null,"charge_unite":null}')))$q$,
  array['23514'], 'R5 une prescription invalide est refusée par la base, même via la RPC');
select verif.erreur($q$select verif.enregistrer(jsonb_build_array(
    verif.exercice('40000000-0000-4000-8000-000000000011', 'Squat (test R2)', 3, 'e1000000-0000-4000-8000-000000000001',
      '{"mode":"rpe","reference":null,"valeurs":["huit"],"charges_directes_kg":null,"charge_unite":null}')))$q$,
  array['22P02'], 'R6 une valeur non numérique est refusée, jamais devinée');
select verif.ok(verif.prescription('40000000-0000-4000-8000-000000000011')
                = '{"mode":"pourcentage","reference":"1rm_reel","valeurs":[70,75,80],"charges":null,"unite":null,"type":null,"rpe":null}'::jsonb,
  'R7 après les refus, la prescription en place est intacte');
commit;

-- ── D. Collaborateur en lecture — E. Coach d'un autre élève — L. Élève — N. anon ──
begin;
select set_config('request.jwt.claims', '{"sub":"a0000000-0000-4000-8000-00000000000d","role":"authenticated"}', true);
set local role authenticated;
select verif.ok(verif.tenter($q$select verif.enregistrer(jsonb_build_array(
    verif.exercice('40000000-0000-4000-8000-000000000011', 'Squat (test R2)', 3, 'e1000000-0000-4000-8000-000000000001', 'null'::jsonb)))$q$) is not null
                and verif.prescription('40000000-0000-4000-8000-000000000011')->>'mode' = 'pourcentage'
                and verif.prescription('40000000-0000-4000-8000-000000000012')->>'mode' is null
                and verif.nombre_exercices('40000000-0000-4000-8000-000000000003') = 3,
  'D1 un collaborateur en lecture ne modifie ni ne retire aucune prescription, ni aucun exercice');
commit;
begin;
select set_config('request.jwt.claims', '{"sub":"a0000000-0000-4000-8000-00000000000e","role":"authenticated"}', true);
set local role authenticated;
select verif.ok(verif.tenter($q$select verif.enregistrer(jsonb_build_array(
    verif.exercice('40000000-0000-4000-8000-000000000011', 'Squat (test R2)', 3, 'e1000000-0000-4000-8000-000000000001', 'null'::jsonb)))$q$) is not null
                and verif.prescription('40000000-0000-4000-8000-000000000011')->>'mode' = 'pourcentage'
                and verif.nombre_exercices('40000000-0000-4000-8000-000000000003') = 3,
  'E1 un coach hors périmètre ne modifie ni ne retire aucune prescription, ni aucun exercice');
commit;
begin;
select set_config('request.jwt.claims', '{"sub":"a0000000-0000-4000-8000-00000000000a","role":"authenticated"}', true);
set local role authenticated;
select verif.erreur($q$select verif.enregistrer(jsonb_build_array(
    verif.exercice('40000000-0000-4000-8000-000000000011', 'Squat (test R2)', 3, 'e1000000-0000-4000-8000-000000000001', 'null'::jsonb)))$q$,
  array['42501'], 'L1 refus : un élève n''écrit pas de prescription');
update public.workout_exercises set intensite_valeurs = '{50,50,50}' where id = '40000000-0000-4000-8000-000000000011';
select verif.ok(verif.prescription('40000000-0000-4000-8000-000000000011')->'valeurs' = '[70, 75, 80]'::jsonb,
  'L2 une mise à jour directe par l''élève ne modifie rien (RLS)');
commit;
begin;
set local role anon;
select verif.erreur($q$select verif.enregistrer('[]'::jsonb)$q$, array['42501'], 'N1 refus : anon n''appelle pas l''enregistrement');
commit;
select verif.ok(verif.prescription('40000000-0000-4000-8000-000000000011')
                = '{"mode":"pourcentage","reference":"1rm_reel","valeurs":[70,75,80],"charges":null,"unite":null,"type":null,"rpe":null}'::jsonb,
  'D2 après les refus D, E, L et N, la prescription est intacte');

-- ── A. Administrateur de la plateforme ──────────────────────────────────────
begin;
select set_config('request.jwt.claims', '{"sub":"a0000000-0000-4000-8000-0000000000ff","role":"authenticated"}', true);
set local role authenticated;
select verif.enregistrer((select jsonb_agg(verif.exercice(id::text, name, sets, exercise_library_id,
                            case when id = '40000000-0000-4000-8000-000000000012'
                                 then '{"mode":"rpe","reference":null,"valeurs":[7,7.5,8,8.5],"charges_directes_kg":[60,62.5,65,67.5],"charge_unite":"totale"}'::jsonb
                            end) order by order_index)
                            from public.workout_exercises where session_id = '40000000-0000-4000-8000-000000000003'));
select verif.ok(verif.prescription('40000000-0000-4000-8000-000000000012')
                = '{"mode":"rpe","reference":null,"valeurs":[7,7.5,8,8.5],"charges":[60,62.5,65,67.5],"unite":"totale","type":null,"rpe":null}'::jsonb,
  'A1 l''administrateur pose un RPE et une charge directe différents par série');
commit;

begin;
select set_config('request.jwt.claims', '{"sub":"a0000000-0000-4000-8000-00000000000c","role":"authenticated"}', true);
set local role authenticated;
select verif.enregistrer((select jsonb_agg(verif.exercice(id::text, name, sets, exercise_library_id,
                            case when name = 'Tractions (test R4)' then 'null'::jsonb end) order by order_index)
                            from public.workout_exercises where session_id = '40000000-0000-4000-8000-000000000003'));
select verif.ok((select intensite_mode is null and intensite_valeurs is null and charges_directes_kg is null and charge_unite is null
                        and type_charge is null
                   from public.workout_exercises where name = 'Tractions (test R4)'),
  'R8 « prescription_force »: null retire la prescription (et elle seule)');
select verif.ok(verif.prescription('40000000-0000-4000-8000-000000000011')->>'mode' = 'pourcentage'
                and verif.prescription('40000000-0000-4000-8000-000000000012')->>'mode' = 'rpe',
  'R9 les autres exercices gardent leur prescription');
select verif.enregistrer((select jsonb_agg(verif.exercice(id::text, name, sets, exercise_library_id,
                            case when name = 'Tractions (test R4)'
                                 then '{"mode":null,"reference":null,"valeurs":null,"charges_directes_kg":null,"charge_unite":null,"type_charge":"poids_du_corps"}'::jsonb end)
                            order by order_index)
                            from public.workout_exercises where session_id = '40000000-0000-4000-8000-000000000003'));
select verif.ok((select type_charge = 'poids_du_corps' and intensite_mode is null and charges_directes_kg is null
                   from public.workout_exercises where name = 'Tractions (test R4)'),
  'R10 « poids du corps » seul, sans intensité ni charge, est enregistré');
commit;

-- ── P. Copie individuelle pour l'élève A, lecture par l'élève ───────────────
begin;
select set_config('request.jwt.claims', '{"sub":"a0000000-0000-4000-8000-00000000000c","role":"authenticated"}', true);
set local role authenticated;
create temporary table copie_r4 on commit drop as
  select public.provision_program_copy('40000000-0000-4000-8000-000000000001', 'b0000000-0000-4000-8000-00000000000a') as id;
reset role;
select verif.ok((select count(*) = 3
                   from public.workout_exercises ce
                   join public.workout_sessions cs on cs.id = ce.session_id
                   join public.workout_exercises oe on oe.name = ce.name and oe.session_id = '40000000-0000-4000-8000-000000000003'
                  where cs.program_id = (select id from copie_r4) and cs.program_id <> '40000000-0000-4000-8000-000000000001'
                    and ce.intensite_mode is not distinct from oe.intensite_mode
                    and ce.intensite_reference is not distinct from oe.intensite_reference
                    and ce.intensite_valeurs is not distinct from oe.intensite_valeurs
                    and ce.charges_directes_kg is not distinct from oe.charges_directes_kg
                    and ce.charge_unite is not distinct from oe.charge_unite
                    and ce.type_charge is not distinct from oe.type_charge),
  'P1 la copie individuelle reprend la prescription de chaque exercice, à l''identique');
create table verif.copie as select id from copie_r4;
grant select on verif.copie to authenticated;
commit;

begin;
select set_config('request.jwt.claims', '{"sub":"a0000000-0000-4000-8000-00000000000a","role":"authenticated"}', true);
set local role authenticated;
select verif.ok((select count(*) = 2 from public.workout_exercises we join public.workout_sessions ws on ws.id = we.session_id
                  where ws.program_id = (select id from verif.copie) and we.intensite_mode is not null),
  'P2 l''élève lit la prescription de sa copie (deux exercices prescrits)');
commit;

-- ── F. Retour de séance : prescrit figé, réalisé séparé ─────────────────────
begin;
select set_config('request.jwt.claims', '{"sub":"a0000000-0000-4000-8000-00000000000a","role":"authenticated"}', true);
set local role authenticated;
insert into public.workout_feedback (id, student_id, completed, session_id)
select '4f000000-0000-4000-8000-000000000001', 'b0000000-0000-4000-8000-00000000000a', true, ws.id
  from public.workout_sessions ws where ws.program_id = (select id from verif.copie);
insert into public.exercise_feedback (id, workout_feedback_id, student_id, exercise_name)
values ('4e000000-0000-4000-8000-000000000001', '4f000000-0000-4000-8000-000000000001', 'b0000000-0000-4000-8000-00000000000a', 'Développé couché (test R2)');
insert into public.exercise_set_feedback (exercise_feedback_id, student_id, set_number, load_used, reps_done, rpe, rir)
values ('4e000000-0000-4000-8000-000000000001', 'b0000000-0000-4000-8000-00000000000a', 1, '61 kg', '8', 8, null),
       ('4e000000-0000-4000-8000-000000000001', 'b0000000-0000-4000-8000-00000000000a', 2, '62,5 kg', '8', null, 2);
select verif.erreur($q$insert into public.exercise_set_feedback (exercise_feedback_id, student_id, set_number, load_used, reps_done, rir)
    values ('4e000000-0000-4000-8000-000000000001', 'b0000000-0000-4000-8000-00000000000a', 3, '65 kg', '8', 2.3)$q$,
  array['23514'], 'F1 un RIR réalisé hors grille est refusé');
commit;
select verif.ok((select count(*) = 2 from public.exercise_set_feedback where exercise_feedback_id = '4e000000-0000-4000-8000-000000000001'
                  and ((set_number = 1 and load_used = '61 kg' and rpe = 8 and rir is null)
                    or (set_number = 2 and load_used = '62,5 kg' and rpe is null and rir = 2))),
  'F2 le réalisé (charge, répétitions, RPE, RIR) est stocké dans exercise_set_feedback, RPE et RIR séparés');
select verif.ok((select bool_and(e ? 'intensiteMode') filter (where e->>'name' in ('Squat (test R2)', 'Développé couché (test R2)'))
                    and bool_and(e->>'typeCharge' = 'poids_du_corps'
                                 and not (e ?| array['intensiteMode', 'intensiteReference', 'intensiteValeurs', 'chargesDirectesKg', 'chargeUnite']))
                          filter (where e->>'name' = 'Tractions (test R4)')
                   from jsonb_array_elements(verif.snapshot('4f000000-0000-4000-8000-000000000001')->'blocks') b,
                        jsonb_array_elements(b->'exercises') e),
  'F3 le snapshot fige chaque prescription, clé par clé, et seulement les clés renseignées (poids du corps seul : typeCharge)');
select verif.ok((select e->'intensiteValeurs' = '[7, 7.5, 8, 8.5]'::jsonb and e->'chargesDirectesKg' = '[60, 62.5, 65, 67.5]'::jsonb
                        and e->>'intensiteMode' = 'rpe' and e->>'chargeUnite' = 'totale' and not (e ? 'intensiteReference')
                        and not (e ? 'typeCharge')
                   from jsonb_array_elements(verif.snapshot('4f000000-0000-4000-8000-000000000001')->'blocks') b,
                        jsonb_array_elements(b->'exercises') e where e->>'name' = 'Développé couché (test R2)'),
  'F4 les valeurs prescrites figées sont celles de la prescription, distinctes des valeurs réalisées');
update public.workout_exercises set intensite_valeurs = '{9}'
 where session_id in (select id from public.workout_sessions where program_id = (select id from verif.copie))
   and name = 'Développé couché (test R2)';
select verif.ok((select e->'intensiteValeurs' = '[7, 7.5, 8, 8.5]'::jsonb
                   from jsonb_array_elements(verif.snapshot('4f000000-0000-4000-8000-000000000001')->'blocks') b,
                        jsonb_array_elements(b->'exercises') e where e->>'name' = 'Développé couché (test R2)')
                and (select count(*) = 2 from public.exercise_set_feedback where exercise_feedback_id = '4e000000-0000-4000-8000-000000000001'),
  'F5 modifier la prescription ensuite ne change ni le snapshot ni le réalisé');
select verif.ok((select (build ->> 'version') = '1'
                   from (select public.build_prescribed_snapshot('40000000-0000-4000-8000-000000000003') as build) s),
  'F6 le snapshot garde sa version 1 (clés R4 additives)');
insert into public.workout_sessions (id, program_id, program_week_id, day, name) values
  ('40000000-0000-4000-8000-000000000005', '40000000-0000-4000-8000-000000000001',
   '40000000-0000-4000-8000-000000000002', 'Mardi', 'Séance sans prescription (test R4)');
insert into public.training_blocks (id, session_id, block_type, title, color_key, position) values
  ('40000000-0000-4000-8000-000000000006', '40000000-0000-4000-8000-000000000005', 'strength', '', 'gray', 0);
insert into public.workout_exercises (session_id, block_id, order_index, name, sets, reps) values
  ('40000000-0000-4000-8000-000000000005', '40000000-0000-4000-8000-000000000006', 0, 'Curl (test R4)', 3, '12');
select verif.ok((select array_agg(k order by k) = array['exerciseLibraryId', 'name', 'notes', 'order', 'recommendedLoad',
                                                       'recommendedRpe', 'reps', 'restSeconds', 'sets', 'tempo']
                   from jsonb_array_elements(public.build_prescribed_snapshot('40000000-0000-4000-8000-000000000005')->'blocks') b,
                        jsonb_array_elements(b->'exercises') e,
                        jsonb_object_keys(e) k),
  'F7 un exercice sans prescription garde exactement les clés de snapshot d''avant le lot R4');
