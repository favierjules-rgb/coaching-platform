-- ════════════════════════════════════════════════════════════════════════════
-- FORCE R5 — CHECKLIST : détection automatique des records en séance
-- ════════════════════════════════════════════════════════════════════════════
-- Exécutée sur une base reconstruite depuis le schéma RÉEL de la Production
-- (aucune donnée), APRÈS R2, R3, R4, R5 et la fixture d'identités du lot R2.
-- Les retours de séance sont écrits comme le fait `saveWorkoutFeedback`
-- (retour, lignes d'exercice, séries ; une re-soumission remplace les lignes
-- d'exercice), puis la détection est appelée comme le fait le serveur, avec
-- le rôle `service_role` et sans identité.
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
grant execute on all functions in schema verif to anon, authenticated, service_role;

-- Vue de contrôle : entrées VALABLES (ni annulations, ni remplacées), règle du lot R1.
create view verif.valables as
  select r.* from public.student_strength_records r
   where not r.annule and not exists (select 1 from public.student_strength_records x where x.remplace_id = r.id);

-- Bibliothèque : exercices de ce lot (même pattern pour le remplacement).
insert into public.exercise_library (id, name, movement_pattern) values
  ('e5000000-0000-4000-8000-000000000001', 'Curl haltères (test R5)', null),
  ('e5000000-0000-4000-8000-000000000002', 'Dips (test R5)', null),
  ('e5000000-0000-4000-8000-000000000004', 'Presse à cuisses (test R5)', 'squat'),
  ('e5000000-0000-4000-8000-000000000005', 'Hack squat (test R5)', 'squat'),
  ('e5000000-0000-4000-8000-000000000006', 'Rowing (test R5)', null);
insert into public.exercise_library (id, name, status) values
  ('e5000000-0000-4000-8000-000000000003', 'Exercice archivé (test R5)', 'archived');

-- Programme PROPRE à l'élève A (copie individuelle) : une séance, un bloc.
insert into public.programs (id, coach_id, name, owner_student_id) values
  ('50000000-0000-4000-8000-000000000001', 'c0000000-0000-4000-8000-00000000000c', 'Copie test R5', 'b0000000-0000-4000-8000-00000000000a');
insert into public.program_weeks (id, program_id, week_number) values
  ('50000000-0000-4000-8000-000000000002', '50000000-0000-4000-8000-000000000001', 1);
insert into public.workout_sessions (id, program_id, program_week_id, day, name) values
  ('50000000-0000-4000-8000-000000000003', '50000000-0000-4000-8000-000000000001', '50000000-0000-4000-8000-000000000002', 'Lundi', 'Séance R5');
insert into public.training_blocks (id, session_id, block_type, title, color_key, position) values
  ('50000000-0000-4000-8000-000000000004', '50000000-0000-4000-8000-000000000003', 'strength', '', 'gray', 0);
insert into public.workout_exercises (id, session_id, block_id, order_index, name, sets, reps, exercise_library_id,
                                      intensite_mode, intensite_valeurs, type_charge) values
  -- Squat prescrit en RPE : le RPE réalisé est exigé.
  ('50000000-0000-4000-8000-000000000011', '50000000-0000-4000-8000-000000000003', '50000000-0000-4000-8000-000000000004', 0,
   'Squat (test R2)', 3, '5', 'e1000000-0000-4000-8000-000000000001', 'rpe', '{8}', null),
  -- Développé couché sans prescription structurée.
  ('50000000-0000-4000-8000-000000000012', '50000000-0000-4000-8000-000000000003', '50000000-0000-4000-8000-000000000004', 1,
   'Développé couché (test R2)', 3, '5', 'e1000000-0000-4000-8000-000000000002', null, null, null),
  ('50000000-0000-4000-8000-000000000013', '50000000-0000-4000-8000-000000000003', '50000000-0000-4000-8000-000000000004', 2,
   'Curl haltères (test R5)', 3, '5', 'e5000000-0000-4000-8000-000000000001', null, null, null),
  -- Dips lestés : charge non externe.
  ('50000000-0000-4000-8000-000000000014', '50000000-0000-4000-8000-000000000003', '50000000-0000-4000-8000-000000000004', 3,
   'Dips (test R5)', 3, '5', 'e5000000-0000-4000-8000-000000000002', 'rir', '{2}', 'lest'),
  ('50000000-0000-4000-8000-000000000015', '50000000-0000-4000-8000-000000000003', '50000000-0000-4000-8000-000000000004', 4,
   'Exercice archivé (test R5)', 3, '5', 'e5000000-0000-4000-8000-000000000003', null, null, null),
  ('50000000-0000-4000-8000-000000000016', '50000000-0000-4000-8000-000000000003', '50000000-0000-4000-8000-000000000004', 5,
   'Hack squat (test R5)', 3, '5', 'e5000000-0000-4000-8000-000000000005', null, null, null),
  -- Exercice en texte libre : hors bibliothèque.
  ('50000000-0000-4000-8000-000000000017', '50000000-0000-4000-8000-000000000003', '50000000-0000-4000-8000-000000000004', 6,
   'Exercice libre (test R5)', 3, '5', null, null, null, null),
  -- Rowing prescrit en RIR, charge externe : le RIR réalisé est exigé.
  ('50000000-0000-4000-8000-000000000018', '50000000-0000-4000-8000-000000000003', '50000000-0000-4000-8000-000000000004', 7,
   'Rowing (test R5)', 3, '1', 'e5000000-0000-4000-8000-000000000006', 'rir', '{2}', null);

-- Un seul retour par élève et par séance (index unique de la base) : chaque
-- retour de ce test a sa séance, aux mêmes exercices.
insert into public.workout_sessions (id, program_id, program_week_id, day, name)
select ('50000000-0000-4000-8000-00000000003' || n)::uuid, '50000000-0000-4000-8000-000000000001',
       '50000000-0000-4000-8000-000000000002', 'Lundi', 'Séance R5 n° ' || n
  from generate_series(1, 8) n;
insert into public.training_blocks (session_id, block_type, title, color_key, position)
select ('50000000-0000-4000-8000-00000000003' || n)::uuid, 'strength', '', 'gray', 0 from generate_series(1, 8) n;
insert into public.workout_exercises (session_id, block_id, order_index, name, sets, reps, exercise_library_id,
                                      intensite_mode, intensite_valeurs, type_charge)
select tb.session_id, tb.id, we.order_index, we.name, we.sets, we.reps, we.exercise_library_id,
       we.intensite_mode, we.intensite_valeurs, we.type_charge
  from public.training_blocks tb
  join public.workout_exercises we on we.session_id = '50000000-0000-4000-8000-000000000003'
 where tb.session_id::text like '50000000-0000-4000-8000-00000000003_';

-- Écriture d'un retour comme `saveWorkoutFeedback` : retour terminé, puis lignes
-- d'exercice et séries. `p_series` : [[exercice, n°, charge, reps, rpe, rir, remplaçant], …].
create function verif.retour(p_id uuid, p_date date, p_termine boolean, p_series jsonb) returns void
language plpgsql as $$
declare s jsonb; v_ef uuid; v_ex uuid;
  -- Retour n° k → séance n° k (5f…0001 → séance …0031).
  v_session uuid := ('50000000-0000-4000-8000-00000000003' || right(p_id::text, 1))::uuid;
begin
  if exists (select 1 from public.workout_feedback where id = p_id) then
    -- Re-soumission : les lignes d'exercice sont remplacées (séries en cascade).
    delete from public.exercise_feedback where workout_feedback_id = p_id;
  else
    insert into public.workout_feedback (id, student_id, session_id, completed, performed_at)
    values (p_id, 'b0000000-0000-4000-8000-00000000000a', v_session, p_termine, p_date);
  end if;
  for s in select * from jsonb_array_elements(p_series) loop
    -- `s->>0` désigne l'exercice de la séance témoin : on prend son homologue
    -- (même rang) dans la séance de ce retour.
    select we.id into v_ex from public.workout_exercises we
     where we.session_id = v_session
       and we.order_index = (select order_index from public.workout_exercises where id = (s->>0)::uuid);
    v_ef := null;
    select id into v_ef from public.exercise_feedback
     where workout_feedback_id = p_id and exercise_id = v_ex;
    if v_ef is null then
      insert into public.exercise_feedback (workout_feedback_id, student_id, exercise_id, exercise_name, substitute_exercise_library_id)
      values (p_id, 'b0000000-0000-4000-8000-00000000000a', v_ex, 'x', nullif(s->>6, '')::uuid)
      returning id into v_ef;
    end if;
    insert into public.exercise_set_feedback (exercise_feedback_id, student_id, set_number, load_used, reps_done, rpe, rir)
    values (v_ef, 'b0000000-0000-4000-8000-00000000000a', (s->>1)::int, s->>2, s->>3, replace(nullif(s->>4, ''), ',', '.')::numeric, replace(nullif(s->>5, ''), ',', '.')::numeric);
  end loop;
end $$;
-- Détection appelée comme le serveur : rôle service_role, aucune identité.
create function verif.detecter(p_id uuid) returns jsonb language plpgsql as $$
declare r jsonb;
begin
  -- Comme le client d'administration : jeton au rôle service_role, sans `sub`.
  perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
  set local role service_role;
  r := public.detecter_records_retour(p_id);
  reset role;
  return r;
end $$;
create function verif.nb(p_exercice uuid, p_type text) returns bigint language sql as $$
  select count(*) from verif.valables where student_id = 'b0000000-0000-4000-8000-00000000000a'
     and exercise_library_id = p_exercice and type_record = p_type $$;

-- ── S. Structure et droits ──────────────────────────────────────────────────
select verif.ok((select prosecdef and proconfig = array['search_path=""']
                   from pg_proc where oid = 'public.detecter_records_retour(uuid)'::regprocedure),
  'S1 detecter_records_retour : SECURITY DEFINER, search_path vide');
select verif.ok(has_function_privilege('service_role', 'public.detecter_records_retour(uuid)', 'execute')
                and not has_function_privilege('authenticated', 'public.detecter_records_retour(uuid)', 'execute')
                and not has_function_privilege('anon', 'public.detecter_records_retour(uuid)', 'execute')
                and not exists (select 1 from aclexplode((select proacl from pg_proc
                                  where oid = 'public.detecter_records_retour(uuid)'::regprocedure)) a where a.grantee = 0),
  'S2 droit d''exécution : service_role SEUL (ni authenticated, ni anon, ni PUBLIC)');
select verif.ok((select relrowsecurity from pg_class where oid = 'public.student_strength_detections'::regclass)
                and not exists (select 1 from pg_policies where tablename = 'student_strength_detections')
                and not exists (select 1 from information_schema.role_table_grants
                                 where table_name = 'student_strength_detections' and grantee in ('anon', 'authenticated'))
                and exists (select 1 from pg_constraint where conname = 'student_strength_detections_pkey' and contype = 'p'),
  'S3 registre des détections : clé primaire anti-doublons, RLS sans politique, aucun droit pour anon ni authenticated');
select verif.ok((select count(*) = 6 from pg_indexes where schemaname = 'public' and tablename = 'student_strength_records'),
  'S3b la table des records du lot R2 n''est pas modifiée (toujours six index)');
select verif.ok((select count(*) = 0 from public.student_strength_records where source = 'detection_seance'),
  'S4 la migration ne détecte rien d''elle-même');

begin;
select set_config('request.jwt.claims', '{"sub":"a0000000-0000-4000-8000-00000000000a","role":"authenticated"}', true);
set local role authenticated;
select verif.erreur($q$select public.detecter_records_retour('5f000000-0000-4000-8000-000000000001')$q$, array['42501'],
  'S5 l''élève ne peut pas déclencher la détection lui-même');
select verif.erreur($q$insert into public.student_strength_records (student_id, exercise_library_id, type_record, charge_kg, unite_charge, statut, source, realise_le)
    values ('b0000000-0000-4000-8000-00000000000a', 'e1000000-0000-4000-8000-000000000001', '1rm', 300, 'totale', 'reel', 'detection_seance', '2026-12-01')$q$,
  array['42501'], 'S6 l''élève ne peut pas fabriquer une entrée « detection_seance » (RLS du lot R2)');
commit;
begin;
set local role anon;
select verif.erreur($q$select public.detecter_records_retour('5f000000-0000-4000-8000-000000000001')$q$, array['42501'],
  'S8 anon refusé');
commit;

-- ── D. Détection ────────────────────────────────────────────────────────────
select verif.retour('5f000000-0000-4000-8000-000000000001', '2026-12-01', true, '[
  ["50000000-0000-4000-8000-000000000011", 1, "95 kg", "5", "7", "", ""],
  ["50000000-0000-4000-8000-000000000011", 2, "100 kg", "5", "8", "", ""],
  ["50000000-0000-4000-8000-000000000011", 3, "110", "5", "", "", ""],
  ["50000000-0000-4000-8000-000000000012", 1, "80", "1", "", "", ""],
  ["50000000-0000-4000-8000-000000000012", 2, "75", "3", "", "", ""],
  ["50000000-0000-4000-8000-000000000013", 1, "24 kg / haltère", "5", "", "", ""],
  ["50000000-0000-4000-8000-000000000014", 1, "+20 kg", "5", "", "2", ""],
  ["50000000-0000-4000-8000-000000000014", 2, "25", "5", "", "2", ""],
  ["50000000-0000-4000-8000-000000000015", 1, "50", "5", "", "", ""],
  ["50000000-0000-4000-8000-000000000016", 1, "140", "5", "", "", "e5000000-0000-4000-8000-000000000004"],
  ["50000000-0000-4000-8000-000000000017", 1, "60", "5", "", "", ""]
]'::jsonb);
create table verif.res1 as select verif.detecter('5f000000-0000-4000-8000-000000000001') as r;
select verif.ok((select count(*) = 1 and min(charge_kg) = 100 and min(unite_charge) = 'totale' and bool_and(statut = 'reel')
                        and bool_and(set_number = 2) and bool_and(realise_le = '2026-12-01') and bool_and(cree_par is null)
                        and bool_and(workout_feedback_id = '5f000000-0000-4000-8000-000000000001')
                   from verif.valables where exercise_library_id = 'e1000000-0000-4000-8000-000000000001' and type_record = '5rm'),
  'D1 5RM détecté : la série complète la plus lourde (100 kg, série 2), date de la séance, lien vers la performance');
select verif.ok(verif.nb('e1000000-0000-4000-8000-000000000001', '5rm') = 1,
  'D2 la série à 110 kg SANS RPE (prescription en RPE) n''est pas une série complète : ignorée');
select verif.ok((select count(*) = 1 and min(charge_kg) = 80 and bool_and(statut = 'reel') from verif.valables
                  where exercise_library_id = 'e1000000-0000-4000-8000-000000000002' and type_record = '1rm'),
  'D3 1RM réel détecté depuis une répétition unique');
select verif.ok(verif.nb('e1000000-0000-4000-8000-000000000002', '5rm') = 0,
  'D4 aucune extrapolation : 3 répétitions ne produisent ni 5RM ni 1RM');
select verif.ok((select count(*) = 1 and min(charge_kg) = 24 and min(unite_charge) = 'par_haltere' from verif.valables
                  where exercise_library_id = 'e5000000-0000-4000-8000-000000000001'),
  'D5 haltères : 24 kg par haltère, jamais doublés');
select verif.ok(verif.nb('e5000000-0000-4000-8000-000000000002', '5rm') = 0,
  'D6 exercice lesté : aucun record (charge non externe), même saisi « 25 » sans signe');
select verif.ok(verif.nb('e5000000-0000-4000-8000-000000000003', '5rm') = 0,
  'D7 exercice archivé : aucun record');
select verif.ok(verif.nb('e5000000-0000-4000-8000-000000000004', '5rm') = 1 and verif.nb('e5000000-0000-4000-8000-000000000005', '5rm') = 0,
  'D8 exercice remplacé : le record va à l''exercice RÉALISÉ (le remplaçant)');
select verif.ok((select count(*) = 4 from public.student_strength_records where source = 'detection_seance'),
  'D9 exercice hors bibliothèque : aucun record (quatre détections au total)');
select verif.ok((select jsonb_array_length(r->'crees') = 4 and r->>'etat' = 'ok' and jsonb_array_length(r->'annules') = 0 from verif.res1),
  'D10 la fonction rend les entrées créées');
select verif.ok(not exists (select 1 from public.student_strength_records where source = 'detection_seance' and statut = 'estime'),
  'D11 aucun 1RM estimé n''est stocké (il reste calculé depuis le 5RM, lot R1)');

-- ── I. Idempotence et doublons ──────────────────────────────────────────────
select verif.ok((select jsonb_array_length(verif.detecter('5f000000-0000-4000-8000-000000000001')->'crees') = 0),
  'I1 seconde détection du même retour : rien de nouveau');
select verif.ok((select jsonb_array_length(verif.detecter('5f000000-0000-4000-8000-000000000001')->'crees') = 0)
                and (select count(*) = 4 from public.student_strength_records where source = 'detection_seance'),
  'I2 troisième synchronisation : toujours quatre entrées, aucun doublon');
select verif.erreur($q$insert into public.student_strength_detections (workout_feedback_id, exercise_library_id, type_record, charge_kg, unite_charge, student_id, record_id)
    select workout_feedback_id, exercise_library_id, type_record, charge_kg, unite_charge, student_id, id
      from public.student_strength_records where source = 'detection_seance' and type_record = '5rm'
       and exercise_library_id = 'e1000000-0000-4000-8000-000000000001' limit 1$q$,
  array['23505'], 'I3 la base refuse elle-même un doublon de détection (clé primaire du registre)');
select verif.ok((select count(*) = 4 from public.student_strength_detections),
  'I4 le registre compte exactement les quatre performances inscrites');
begin;
select set_config('request.jwt.claims', '{"sub":"a0000000-0000-4000-8000-00000000000a","role":"authenticated"}', true);
set local role authenticated;
select verif.erreur($q$select count(*) from public.student_strength_detections$q$, array['42501'], 'I5 l''élève ne lit pas le registre');
select verif.erreur($q$delete from public.student_strength_detections$q$, array['42501'], 'I6 l''élève ne vide pas le registre pour forcer une nouvelle détection');
commit;

-- ── P. Qui peut déclencher la détection d'un retour existant ────────────────
begin;
select set_config('request.jwt.claims', '{"sub":"a0000000-0000-4000-8000-00000000000a","role":"authenticated"}', true);
set local role authenticated;
select verif.erreur($q$select public.detecter_records_retour('5f000000-0000-4000-8000-000000000001')$q$, array['42501'],
  'P1 l''élève ne déclenche pas la détection de SON propre retour (seul le serveur le fait pour lui)');
commit;
begin;
select set_config('request.jwt.claims', '{"sub":"a0000000-0000-4000-8000-00000000000d","role":"authenticated"}', true);
set local role authenticated;
select verif.erreur($q$select public.detecter_records_retour('5f000000-0000-4000-8000-000000000001')$q$, array['42501'],
  'P2 un collaborateur en lecture seule est refusé');
commit;
begin;
select set_config('request.jwt.claims', '{"sub":"a0000000-0000-4000-8000-00000000000e","role":"authenticated"}', true);
set local role authenticated;
select verif.erreur($q$select public.detecter_records_retour('5f000000-0000-4000-8000-000000000001')$q$, array['42501'],
  'P3 un coach hors périmètre est refusé');
commit;
begin;
select set_config('request.jwt.claims', '{"sub":"a0000000-0000-4000-8000-00000000000c","role":"authenticated"}', true);
set local role authenticated;
select verif.erreur($q$select public.detecter_records_retour('5f000000-0000-4000-8000-000000000001')$q$, array['42501'],
  'P4 même le coach en écriture sur l''élève ne peut pas appeler la fonction directement (la route présentielle passe par le serveur)');
commit;
begin;
select set_config('request.jwt.claims', '{"sub":"a0000000-0000-4000-8000-00000000000c","role":"authenticated"}', true);
set local role authenticated;
select verif.erreur($q$select public.detecter_records_retour('5f000000-0000-4000-8000-0000000000ee')$q$, array['42501'],
  'P5 retour inconnu hors serveur : refus, sans révéler s''il existe');
commit;

-- Garde interne, second rempart : un rôle qui DÉTIENT le droit d'exécution
-- (ici le propriétaire) est refusé si son jeton ne porte pas service_role.
select set_config('request.jwt.claims', '{"sub":"a0000000-0000-4000-8000-00000000000c","role":"authenticated"}', false);
select verif.erreur($q$select public.detecter_records_retour('5f000000-0000-4000-8000-000000000001')$q$, array['42501'],
  'P6 garde interne : un jeton de coach en écriture est refusé même avec le droit d''exécution');
select set_config('request.jwt.claims', '{"sub":"a0000000-0000-4000-8000-00000000000a","role":"authenticated"}', false);
select verif.erreur($q$select public.detecter_records_retour('5f000000-0000-4000-8000-000000000001')$q$, array['42501'],
  'P7 garde interne : un jeton d''élève est refusé même avec le droit d''exécution');
select set_config('request.jwt.claims', '', false);

-- ── C. Comparaison à l'historique en vigueur ────────────────────────────────
select verif.retour('5f000000-0000-4000-8000-000000000002', '2026-12-08', true, '[
  ["50000000-0000-4000-8000-000000000011", 1, "100 kg", "5", "8", "", ""],
  ["50000000-0000-4000-8000-000000000012", 1, "77,5", "1", "", "", ""],
  ["50000000-0000-4000-8000-000000000013", 1, "50", "5", "", "", ""]
]'::jsonb);
select verif.detecter('5f000000-0000-4000-8000-000000000002');
select verif.ok(verif.nb('e1000000-0000-4000-8000-000000000001', '5rm') = 1 and verif.nb('e1000000-0000-4000-8000-000000000002', '1rm') = 1,
  'C1 égal ou inférieur au record en vigueur : pas de nouvelle entrée');
select verif.ok(verif.nb('e5000000-0000-4000-8000-000000000001', '5rm') = 1
                and not exists (select 1 from public.student_strength_records where workout_feedback_id = '5f000000-0000-4000-8000-000000000002'
                                  and exercise_library_id = 'e5000000-0000-4000-8000-000000000001'),
  'C2 record en vigueur dans une autre unité (par haltère) : aucune conversion, aucune détection');
select verif.retour('5f000000-0000-4000-8000-000000000003', '2026-12-15', true, '[
  ["50000000-0000-4000-8000-000000000011", 1, "102,5 kg", "5", "8,5", "", ""]
]'::jsonb);
select verif.detecter('5f000000-0000-4000-8000-000000000003');
select verif.ok((select count(*) = 2 from public.student_strength_records where source = 'detection_seance'
                  and exercise_library_id = 'e1000000-0000-4000-8000-000000000001' and type_record = '5rm' and not annule)
                and (select charge_kg = 102.5 from verif.valables where exercise_library_id = 'e1000000-0000-4000-8000-000000000001'
                       and type_record = '5rm' order by realise_le desc limit 1),
  'C3 nouveau record : nouvelle entrée, l''ancienne (100 kg) reste intacte dans l''historique');
insert into public.student_strength_records (student_id, exercise_library_id, type_record, charge_kg, unite_charge, statut, source, realise_le)
values ('b0000000-0000-4000-8000-00000000000a', 'e1000000-0000-4000-8000-000000000002', '1rm', 150, 'totale', 'estime', 'coach', '2026-12-16');
select verif.retour('5f000000-0000-4000-8000-000000000004', '2026-12-17', true, '[
  ["50000000-0000-4000-8000-000000000012", 1, "85", "1", "", "", ""]
]'::jsonb);
select verif.detecter('5f000000-0000-4000-8000-000000000004');
select verif.ok((select count(*) = 1 from verif.valables where workout_feedback_id = '5f000000-0000-4000-8000-000000000004'
                  and type_record = '1rm' and statut = 'reel' and charge_kg = 85)
                and (select count(*) = 1 from public.student_strength_records where statut = 'estime' and charge_kg = 150),
  'C4 1RM réel comparé aux seuls 1RM réels : un 1RM « estimé » saisi à 150 kg ne bloque rien et n''est jamais transformé');

-- ── M. Retour modifié, séance interrompue, annulation ───────────────────────
select verif.retour('5f000000-0000-4000-8000-000000000003', '2026-12-15', true, '[
  ["50000000-0000-4000-8000-000000000011", 1, "105 kg", "5", "9", "", ""]
]'::jsonb);
create table verif.res2 as select verif.detecter('5f000000-0000-4000-8000-000000000003') as r;
select verif.ok((select jsonb_array_length(r->'annules') = 1 and jsonb_array_length(r->'crees') = 1 from verif.res2)
                and (select charge_kg = 105 from verif.valables where exercise_library_id = 'e1000000-0000-4000-8000-000000000001'
                       and type_record = '5rm' order by realise_le desc, cree_le desc limit 1)
                and exists (select 1 from public.student_strength_records where annule and source = 'detection_seance' and charge_kg = 102.5
                              and motif = 'Performance corrigée ou retirée du retour de séance'),
  'M1 série corrigée à la hausse : 102,5 kg annulé par une nouvelle ligne, 105 kg détecté');
select verif.retour('5f000000-0000-4000-8000-000000000003', '2026-12-15', true, '[
  ["50000000-0000-4000-8000-000000000011", 1, "97,5 kg", "5", "9", "", ""]
]'::jsonb);
select verif.detecter('5f000000-0000-4000-8000-000000000003');
select verif.ok((select charge_kg = 100 from verif.valables where exercise_library_id = 'e1000000-0000-4000-8000-000000000001'
                   and type_record = '5rm' order by realise_le desc, cree_le desc limit 1)
                and not exists (select 1 from verif.valables where charge_kg in (105, 97.5) and exercise_library_id = 'e1000000-0000-4000-8000-000000000001'),
  'M2 série corrigée à la baisse sous le record d''avant : 105 kg annulé, rien de nouveau, le 5RM en vigueur redevient 100 kg');
select verif.ok((select count(*) from public.student_strength_records where source = 'detection_seance'
                  and exercise_library_id = 'e1000000-0000-4000-8000-000000000001' and type_record = '5rm') = 5,
  'M3 aucune ligne supprimée ni modifiée : 100, 102,5, 105 et les deux annulations restent dans l''historique');
select verif.retour('5f000000-0000-4000-8000-000000000005', '2026-12-18', false, '[
  ["50000000-0000-4000-8000-000000000012", 1, "200", "1", "", "", ""]
]'::jsonb);
select verif.ok((select verif.detecter('5f000000-0000-4000-8000-000000000005')->>'etat' = 'retour-non-termine')
                and not exists (select 1 from public.student_strength_records where workout_feedback_id = '5f000000-0000-4000-8000-000000000005'),
  'M4 séance non terminée : aucune détection');
-- L'élève annule lui-même un record détecté (mécanisme du lot R2) ; une
-- nouvelle synchronisation du même retour ne le recrée pas.
begin;
select set_config('request.jwt.claims', '{"sub":"a0000000-0000-4000-8000-00000000000a","role":"authenticated"}', true);
set local role authenticated;
insert into public.student_strength_records (student_id, exercise_library_id, type_record, charge_kg, unite_charge, statut, source, realise_le, remplace_id, annule, motif)
select student_id, exercise_library_id, type_record, charge_kg, unite_charge, statut, 'eleve', realise_le, id, true, 'Erreur de saisie'
  from public.student_strength_records
 where workout_feedback_id = '5f000000-0000-4000-8000-000000000004' and type_record = '1rm' and not annule;
commit;
select verif.detecter('5f000000-0000-4000-8000-000000000004');
select verif.ok(not exists (select 1 from verif.valables where workout_feedback_id = '5f000000-0000-4000-8000-000000000004'),
  'M5 un record détecté puis annulé par l''élève n''est jamais recréé par une nouvelle synchronisation');
select verif.ok((select count(*) = 1 from public.student_strength_records where annule and source = 'eleve' and motif = 'Erreur de saisie'),
  'M6 la correction manuelle passe par le mécanisme immuable du lot R2');
delete from public.workout_feedback where id = '5f000000-0000-4000-8000-000000000002';
select verif.ok((select count(*) = 1 from public.student_strength_records where source = 'detection_seance'
                  and exercise_library_id = 'e1000000-0000-4000-8000-000000000002' and type_record = '1rm' and charge_kg = 80),
  'M7 supprimer un autre retour ne touche à aucun record détecté');
select verif.ok((select verif.detecter('5f000000-0000-4000-8000-0000000000ff')->>'etat') = 'introuvable',
  'M8 retour inconnu : réponse nommée, aucune écriture');

-- ── Y. Synchronisation différée ─────────────────────────────────────────────
-- Une séance du 20/11 synchronisée après les retours de décembre : elle est
-- comparée à l'historique À SA DATE, et ne déplace pas le record en vigueur.
select verif.retour('5f000000-0000-4000-8000-000000000006', '2026-11-20', true, '[
  ["50000000-0000-4000-8000-000000000011", 1, "98 kg", "5", "8", "", ""]
]'::jsonb);
select verif.detecter('5f000000-0000-4000-8000-000000000006');
select verif.ok(exists (select 1 from verif.valables where workout_feedback_id = '5f000000-0000-4000-8000-000000000006'
                          and charge_kg = 98 and realise_le = '2026-11-20')
                and (select charge_kg = 100 from verif.valables where exercise_library_id = 'e1000000-0000-4000-8000-000000000001'
                       and type_record = '5rm' order by realise_le desc, cree_le desc limit 1),
  'Y1 synchronisation différée : record inscrit à la date de la séance, le 5RM en vigueur (100 kg, plus récent) inchangé');

-- ── D (suite). Prescription en RIR ──────────────────────────────────────────
-- Retour séparé (n° 7) : les décomptes des sections précédentes restent ceux
-- d'avant l'ajout de ce cas.
select verif.retour('5f000000-0000-4000-8000-000000000007', '2026-12-08', true, '[
  ["50000000-0000-4000-8000-000000000018", 1, "70", "1", "", "", ""],
  ["50000000-0000-4000-8000-000000000018", 2, "65", "1", "", "1,5", ""]
]'::jsonb);
select verif.detecter('5f000000-0000-4000-8000-000000000007');
select verif.ok((select count(*) = 1 and min(charge_kg) = 65 and bool_and(set_number = 2) from verif.valables
                  where exercise_library_id = 'e5000000-0000-4000-8000-000000000006' and type_record = '1rm'),
  'D12 prescription en RIR : la série à 70 kg SANS RIR est ignorée, la série à 65 kg avec RIR est le 1RM réel');

-- ── C (suite). Le record en vigueur est le PLUS RÉCENT, pas le plus lourd ───
-- Règle du lot R1. Historique du hack squat saisi par le coach : 150 kg le
-- 01/11, puis 120 kg le 15/11 (correction à la baisse). Le 20/12, 130 kg × 5
-- dépasse le record en vigueur (120 kg) : c'est un nouveau record, même si
-- une entrée plus ancienne était plus lourde.
insert into public.student_strength_records (student_id, exercise_library_id, type_record, charge_kg, unite_charge, statut, source, realise_le)
values ('b0000000-0000-4000-8000-00000000000a', 'e5000000-0000-4000-8000-000000000005', '5rm', 150, 'totale', 'reel', 'coach', '2026-11-01'),
       ('b0000000-0000-4000-8000-00000000000a', 'e5000000-0000-4000-8000-000000000005', '5rm', 120, 'totale', 'reel', 'coach', '2026-11-15');
select verif.retour('5f000000-0000-4000-8000-000000000008', '2026-12-20', true, '[
  ["50000000-0000-4000-8000-000000000016", 1, "130", "5", "", "", ""]
]'::jsonb);
select verif.detecter('5f000000-0000-4000-8000-000000000008');
select verif.ok((select count(*) = 1 from verif.valables where workout_feedback_id = '5f000000-0000-4000-8000-000000000008'
                  and exercise_library_id = 'e5000000-0000-4000-8000-000000000005' and charge_kg = 130)
                and (select count(*) = 2 from public.student_strength_records
                      where exercise_library_id = 'e5000000-0000-4000-8000-000000000005' and source = 'coach' and not annule),
  'C5 comparaison au record EN VIGUEUR (le plus récent, 120 kg) et non au plus lourd de l''historique (150 kg) ; l''historique reste intact');
