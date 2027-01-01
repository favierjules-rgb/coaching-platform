-- ════════════════════════════════════════════════════════════════════════════
-- FORCE R2 — CHECKLIST : records de force, RLS, historique, RIR réalisé
-- ════════════════════════════════════════════════════════════════════════════
-- Exécutée APRÈS la migration 20261231120000 et une fixture d'identités
-- (`force_records_r2_fixture_schema_reel.sql` sur le schéma réel, ou le socle
-- de `scripts/tests/sql/force-records-base-jetable.sh`). Chaque contrôle
-- affiche `ok - …` ; le premier écart lève `ECHEC - …` et arrête psql
-- (ON_ERROR_STOP). ⚠️ BASE LOCALE JETABLE UNIQUEMENT.
-- ════════════════════════════════════════════════════════════════════════════
\set ON_ERROR_STOP 1
\set VERBOSITY terse
set client_min_messages = notice;

-- ── Outils de vérification ──────────────────────────────────────────────────
create schema verif;
grant usage on schema verif to anon, authenticated, service_role;

create function verif.ok(condition boolean, libelle text) returns void
language plpgsql as $$
begin
  if condition is not true then raise exception 'ECHEC - %', libelle; end if;
  raise notice 'ok - %', libelle;
end $$;

-- Exécute `requete` avec les droits de l'appelant et exige une erreur dont le
-- SQLSTATE figure dans `etats`. Une absence d'erreur est un ÉCHEC.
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

grant execute on all functions in schema verif to anon, authenticated, service_role;

-- ════════════════════════════════════════════════════════════════════════════
-- S. STRUCTURE (postgres)
-- ════════════════════════════════════════════════════════════════════════════
select verif.ok((select relrowsecurity from pg_class where oid = 'public.student_strength_records'::regclass),
  'S1 RLS activée sur student_strength_records');
select verif.ok((select count(*) = 2 from pg_policies where schemaname = 'public' and tablename = 'student_strength_records'),
  'S2 exactement deux politiques');
select verif.ok((select array_agg(cmd::text order by cmd) = array['INSERT', 'SELECT'] from pg_policies
                  where schemaname = 'public' and tablename = 'student_strength_records'),
  'S3 politiques SELECT et INSERT seulement, aucune UPDATE ni DELETE');
select verif.ok(not exists (select 1 from information_schema.role_table_grants
                             where table_schema = 'public' and table_name = 'student_strength_records' and grantee = 'anon'),
  'S4 aucun privilège pour anon');
select verif.ok((select array_agg(privilege_type::text order by privilege_type) = array['INSERT', 'SELECT']
                   from information_schema.role_table_grants
                  where table_schema = 'public' and table_name = 'student_strength_records' and grantee = 'authenticated'),
  'S5 authenticated : SELECT et INSERT seulement (ni UPDATE, ni DELETE, ni TRUNCATE)');
select verif.ok((select count(*) = 6 from pg_indexes where schemaname = 'public' and tablename = 'student_strength_records'),
  'S6 six index (clé primaire, lecture, unicité du remplacement, trois clés étrangères)');
select verif.ok(not has_function_privilege('authenticated', 'public.student_strength_records_avant_insertion()', 'execute')
                and not has_function_privilege('anon', 'public.student_strength_records_ajout_seulement()', 'execute'),
  'S7 fonctions de déclencheur non exécutables par les rôles clients');
select verif.ok((select data_type = 'numeric' and is_nullable = 'YES' from information_schema.columns
                  where table_schema = 'public' and table_name = 'exercise_set_feedback' and column_name = 'rir'),
  'S8 exercise_set_feedback.rir : numeric, nullable');
select verif.ok((select pg_get_constraintdef(oid) from pg_constraint where conname = 'exercise_set_feedback_rpe_check')
                = 'CHECK (((rpe IS NULL) OR ((rpe >= (1)::numeric) AND (rpe <= (10)::numeric) AND ((rpe * (2)::numeric) = trunc((rpe * (2)::numeric))))))',
  'S9 contrainte RPE existante inchangée');

-- ════════════════════════════════════════════════════════════════════════════
-- C. COACH C — coach principal de l'élève A (écriture entraînement)
-- ════════════════════════════════════════════════════════════════════════════
begin;
select set_config('request.jwt.claims', '{"sub":"a0000000-0000-4000-8000-00000000000c","role":"authenticated"}', true);
set local role authenticated;
insert into public.student_strength_records
  (id, student_id, exercise_library_id, type_record, charge_kg, unite_charge, statut, source, realise_le)
values ('11111111-0000-4000-8000-0000000000c1', 'b0000000-0000-4000-8000-00000000000a',
        'e1000000-0000-4000-8000-000000000001', '5rm', 100, 'totale', 'reel', 'coach', '2026-11-02');
select verif.ok((select cree_par = 'a0000000-0000-4000-8000-00000000000c'::uuid from public.student_strength_records
                  where id = '11111111-0000-4000-8000-0000000000c1'),
  'C1 le coach principal saisit un 5RM pour son élève ; auteur = coach');
select verif.erreur($q$insert into public.student_strength_records (student_id, exercise_library_id, type_record, charge_kg, unite_charge, statut, source, realise_le)
  values ('b0000000-0000-4000-8000-00000000000b', 'e1000000-0000-4000-8000-000000000001', '1rm', 150, 'totale', 'reel', 'coach', '2026-11-02')$q$,
  array['42501'], 'C2 refus : élève hors de sa portée');
select verif.erreur($q$insert into public.student_strength_records (student_id, exercise_library_id, type_record, charge_kg, unite_charge, statut, source, realise_le)
  values ('b0000000-0000-4000-8000-00000000000a', 'e1000000-0000-4000-8000-000000000001', '1rm', 150, 'totale', 'reel', 'eleve', '2026-11-02')$q$,
  array['42501'], 'C3 refus : un coach ne saisit pas sous la source « eleve »');
select verif.erreur($q$insert into public.student_strength_records (student_id, exercise_library_id, type_record, charge_kg, unite_charge, statut, source, realise_le)
  values ('b0000000-0000-4000-8000-00000000000a', 'e1000000-0000-4000-8000-000000000001', '1rm', 150, 'totale', 'reel', 'detection_seance', '2026-11-02')$q$,
  array['42501'], 'C4 refus : « detection_seance » réservée (lot R5), même pour le staff');
commit;

-- ════════════════════════════════════════════════════════════════════════════
-- E. COACH E — coach principal de l'élève B
-- ════════════════════════════════════════════════════════════════════════════
begin;
select set_config('request.jwt.claims', '{"sub":"a0000000-0000-4000-8000-00000000000e","role":"authenticated"}', true);
set local role authenticated;
insert into public.student_strength_records
  (id, student_id, exercise_library_id, type_record, charge_kg, unite_charge, statut, source, realise_le)
values ('11111111-0000-4000-8000-0000000000e1', 'b0000000-0000-4000-8000-00000000000b',
        'e1000000-0000-4000-8000-000000000001', '1rm', 160, 'totale', 'reel', 'coach', '2026-11-03');
select verif.ok(verif.nombre('select 1 from public.student_strength_records where student_id = ''b0000000-0000-4000-8000-00000000000a''') = 0,
  'E1 le coach de B ne voit aucun record de A');
commit;

-- ════════════════════════════════════════════════════════════════════════════
-- A. ÉLÈVE A
-- ════════════════════════════════════════════════════════════════════════════
begin;
select set_config('request.jwt.claims', '{"sub":"a0000000-0000-4000-8000-00000000000a","role":"authenticated"}', true);
set local role authenticated;
insert into public.student_strength_records
  (id, student_id, exercise_library_id, type_record, charge_kg, unite_charge, statut, source, realise_le, cree_par, cree_le)
values ('11111111-0000-4000-8000-0000000000a1', 'b0000000-0000-4000-8000-00000000000a',
        'e1000000-0000-4000-8000-000000000001', '1rm', 140, 'totale', 'reel', 'eleve', '2026-11-10',
        'a0000000-0000-4000-8000-00000000000b', '2000-01-01');
select verif.ok((select cree_par = 'a0000000-0000-4000-8000-00000000000a'::uuid and cree_le > now() - interval '1 hour'
                   from public.student_strength_records where id = '11111111-0000-4000-8000-0000000000a1'),
  'A1 l''élève saisit son 1RM réel ; auteur et horodatage imposés par la base (falsification ignorée)');
insert into public.student_strength_records
  (id, student_id, exercise_library_id, type_record, charge_kg, unite_charge, statut, source, realise_le)
values ('11111111-0000-4000-8000-0000000000a2', 'b0000000-0000-4000-8000-00000000000a',
        'e1000000-0000-4000-8000-000000000001', '1rm', 150, 'totale', 'estime', 'eleve', '2026-11-12');
select verif.ok(verif.nombre('select 1 from public.student_strength_records where exercise_library_id = ''e1000000-0000-4000-8000-000000000001''
                               and type_record = ''1rm'' and student_id = ''b0000000-0000-4000-8000-00000000000a''') = 2
                and verif.nombre('select 1 from public.student_strength_records where id = ''11111111-0000-4000-8000-0000000000a2'' and statut = ''estime''') = 1,
  'A2 un 1RM estimé coexiste avec le 1RM réel, statut conservé tel que saisi');
insert into public.student_strength_records
  (id, student_id, exercise_library_id, type_record, charge_kg, unite_charge, statut, source, realise_le)
values ('11111111-0000-4000-8000-0000000000a3', 'b0000000-0000-4000-8000-00000000000a',
        'e1000000-0000-4000-8000-000000000002', '1rm', 110, 'totale', 'estime', 'eleve', '2026-11-12');
select verif.ok(verif.nombre('select 1 from public.student_strength_records where exercise_library_id = ''e1000000-0000-4000-8000-000000000002''
                               and statut = ''reel''') = 0,
  'A3 aucun 1RM réel n''est créé à partir d''une estimation');
select verif.ok(verif.nombre('select 1 from public.student_strength_records') = 4
                and verif.nombre('select 1 from public.student_strength_records where student_id <> ''b0000000-0000-4000-8000-00000000000a''') = 0,
  'A4 l''élève voit ses 4 records (dont celui saisi par son coach) et aucun record de B');

-- Refus : portée, source, ajout seulement.
select verif.erreur($q$insert into public.student_strength_records (student_id, exercise_library_id, type_record, charge_kg, unite_charge, statut, source, realise_le)
  values ('b0000000-0000-4000-8000-00000000000b', 'e1000000-0000-4000-8000-000000000001', '1rm', 150, 'totale', 'reel', 'eleve', '2026-11-02')$q$,
  array['42501'], 'A5 refus : record d''un autre élève');
select verif.erreur($q$insert into public.student_strength_records (student_id, exercise_library_id, type_record, charge_kg, unite_charge, statut, source, realise_le)
  values ('b0000000-0000-4000-8000-00000000000a', 'e1000000-0000-4000-8000-000000000001', '1rm', 150, 'totale', 'reel', 'coach', '2026-11-02')$q$,
  array['42501'], 'A6 refus : l''élève ne saisit pas sous la source « coach »');
select verif.erreur($q$insert into public.student_strength_records (student_id, exercise_library_id, type_record, charge_kg, unite_charge, statut, source, realise_le)
  values ('b0000000-0000-4000-8000-00000000000a', 'e1000000-0000-4000-8000-000000000001', '1rm', 150, 'totale', 'reel', 'detection_seance', '2026-11-02')$q$,
  array['42501'], 'A7 refus : l''élève ne fabrique pas de « détection »');
select verif.erreur($q$update public.student_strength_records set charge_kg = 200 where id = '11111111-0000-4000-8000-0000000000a1'$q$,
  array['42501'], 'A8 refus : UPDATE interdit (ajout seulement)');
select verif.erreur($q$delete from public.student_strength_records where id = '11111111-0000-4000-8000-0000000000a1'$q$,
  array['42501'], 'A9 refus : DELETE interdit (ajout seulement)');
select verif.erreur($q$truncate public.student_strength_records$q$,
  array['42501'], 'A10 refus : TRUNCATE interdit');

-- Contraintes de valeurs.
select verif.erreur($q$insert into public.student_strength_records (student_id, exercise_library_id, type_record, charge_kg, unite_charge, statut, source, realise_le)
  values ('b0000000-0000-4000-8000-00000000000a', 'e1000000-0000-4000-8000-000000000001', '1rm', 0, 'totale', 'reel', 'eleve', '2026-11-02')$q$,
  array['23514'], 'A11 charge 0 refusée');
select verif.erreur($q$insert into public.student_strength_records (student_id, exercise_library_id, type_record, charge_kg, unite_charge, statut, source, realise_le)
  values ('b0000000-0000-4000-8000-00000000000a', 'e1000000-0000-4000-8000-000000000001', '1rm', -5, 'totale', 'reel', 'eleve', '2026-11-02')$q$,
  array['23514'], 'A12 charge négative refusée');
select verif.erreur($q$insert into public.student_strength_records (student_id, exercise_library_id, type_record, charge_kg, unite_charge, statut, source, realise_le)
  values ('b0000000-0000-4000-8000-00000000000a', 'e1000000-0000-4000-8000-000000000001', '1rm', 1000.01, 'totale', 'reel', 'eleve', '2026-11-02')$q$,
  array['23514'], 'A13 charge 1000,01 kg refusée');
insert into public.student_strength_records (student_id, exercise_library_id, type_record, charge_kg, unite_charge, statut, source, realise_le)
  values ('b0000000-0000-4000-8000-00000000000a', 'e1000000-0000-4000-8000-000000000002', '5rm', 1000, 'totale', 'reel', 'eleve', '2026-01-01');
select verif.ok(true, 'A14 charge 1000 kg acceptée (borne incluse)');
select verif.erreur($q$insert into public.student_strength_records (student_id, exercise_library_id, type_record, charge_kg, unite_charge, statut, source, realise_le)
  values ('b0000000-0000-4000-8000-00000000000a', 'e1000000-0000-4000-8000-000000000001', '5rm', 20, 'par-haltere', 'reel', 'eleve', '2026-11-02')$q$,
  array['23514'], 'A15 unité « par-haltere » (tiret) refusée : stockage « par_haltere »');
insert into public.student_strength_records (id, student_id, exercise_library_id, type_record, charge_kg, unite_charge, statut, source, realise_le)
  values ('11111111-0000-4000-8000-0000000000a4', 'b0000000-0000-4000-8000-00000000000a', 'e1000000-0000-4000-8000-000000000002', '5rm', 24.25, 'par_haltere', 'reel', 'eleve', '2026-11-02');
select verif.ok((select charge_kg = 24.25 and unite_charge = 'par_haltere' from public.student_strength_records where id = '11111111-0000-4000-8000-0000000000a4'),
  'A16 record par haltère : 24,25 kg stockés tels quels, jamais doublés');
select verif.erreur($q$insert into public.student_strength_records (student_id, exercise_library_id, type_record, charge_kg, unite_charge, statut, source, realise_le)
  values ('b0000000-0000-4000-8000-00000000000a', 'e1000000-0000-4000-8000-000000000001', '3rm', 100, 'totale', 'reel', 'eleve', '2026-11-02')$q$,
  array['23514'], 'A17 type « 3rm » refusé');
select verif.erreur($q$insert into public.student_strength_records (student_id, exercise_library_id, type_record, charge_kg, unite_charge, statut, source, realise_le)
  values ('b0000000-0000-4000-8000-00000000000a', 'e1000000-0000-4000-8000-000000000001', '1rm', 100, 'totale', 'probable', 'eleve', '2026-11-02')$q$,
  array['23514'], 'A18 statut inconnu refusé');
select verif.erreur($q$insert into public.student_strength_records (student_id, exercise_library_id, type_record, charge_kg, unite_charge, statut, source, realise_le, set_number)
  values ('b0000000-0000-4000-8000-00000000000a', 'e1000000-0000-4000-8000-000000000001', '1rm', 100, 'totale', 'reel', 'eleve', '2026-11-02', 51)$q$,
  array['23514'], 'A19 numéro de série 51 refusé');
select verif.erreur($q$insert into public.student_strength_records (student_id, exercise_library_id, type_record, charge_kg, unite_charge, statut, source, realise_le, motif)
  values ('b0000000-0000-4000-8000-00000000000a', 'e1000000-0000-4000-8000-000000000001', '1rm', 100, 'totale', 'reel', 'eleve', '2026-11-02', repeat('x', 501))$q$,
  array['23514'], 'A20 motif de plus de 500 caractères refusé');

-- Corrections et annulations.
insert into public.student_strength_records (id, student_id, exercise_library_id, type_record, charge_kg, unite_charge, statut, source, realise_le, remplace_id, motif)
  values ('11111111-0000-4000-8000-0000000000a5', 'b0000000-0000-4000-8000-00000000000a', 'e1000000-0000-4000-8000-000000000001', '1rm', 142.5, 'totale', 'reel', 'eleve', '2026-11-10',
          '11111111-0000-4000-8000-0000000000a1', 'faute de saisie');
select verif.ok(verif.nombre('select 1 from public.student_strength_records where id = ''11111111-0000-4000-8000-0000000000a1'' and charge_kg = 140') = 1,
  'A21 correction : nouvelle entrée, l''entrée corrigée reste intacte dans l''historique');
select verif.erreur($q$insert into public.student_strength_records (student_id, exercise_library_id, type_record, charge_kg, unite_charge, statut, source, realise_le, remplace_id)
  values ('b0000000-0000-4000-8000-00000000000a', 'e1000000-0000-4000-8000-000000000001', '1rm', 145, 'totale', 'reel', 'eleve', '2026-11-10', '11111111-0000-4000-8000-0000000000a1')$q$,
  array['23505'], 'A22 une entrée ne se corrige qu''une fois (chaîne linéaire)');
select verif.erreur($q$insert into public.student_strength_records (student_id, exercise_library_id, type_record, charge_kg, unite_charge, statut, source, realise_le, remplace_id)
  values ('b0000000-0000-4000-8000-00000000000a', 'e1000000-0000-4000-8000-000000000002', '1rm', 145, 'totale', 'reel', 'eleve', '2026-11-10', '11111111-0000-4000-8000-0000000000a2')$q$,
  array['23514'], 'A23 une correction vise le même exercice');
select verif.erreur($q$insert into public.student_strength_records (student_id, exercise_library_id, type_record, charge_kg, unite_charge, statut, source, realise_le, remplace_id)
  values ('b0000000-0000-4000-8000-00000000000a', 'e1000000-0000-4000-8000-000000000001', '5rm', 145, 'totale', 'reel', 'eleve', '2026-11-10', '11111111-0000-4000-8000-0000000000a2')$q$,
  array['23514'], 'A24 une correction vise le même type');
select verif.erreur($q$insert into public.student_strength_records (student_id, exercise_library_id, type_record, charge_kg, unite_charge, statut, source, realise_le, remplace_id)
  values ('b0000000-0000-4000-8000-00000000000a', 'e1000000-0000-4000-8000-000000000001', '1rm', 145, 'totale', 'reel', 'eleve', '2026-11-10', '11111111-0000-4000-8000-0000000000e1')$q$,
  array['23514'], 'A25 une correction ne vise pas l''entrée d''un autre élève');
select verif.erreur($q$insert into public.student_strength_records (student_id, exercise_library_id, type_record, charge_kg, unite_charge, statut, source, realise_le, remplace_id)
  values ('b0000000-0000-4000-8000-00000000000a', 'e1000000-0000-4000-8000-000000000001', '1rm', 145, 'totale', 'reel', 'eleve', '2026-11-10', '99999999-0000-4000-8000-000000000000')$q$,
  array['23503'], 'A26 correction d''une entrée inexistante refusée');
select verif.erreur($q$insert into public.student_strength_records (student_id, exercise_library_id, type_record, charge_kg, unite_charge, statut, source, realise_le, annule)
  values ('b0000000-0000-4000-8000-00000000000a', 'e1000000-0000-4000-8000-000000000001', '1rm', 145, 'totale', 'reel', 'eleve', '2026-11-10', true)$q$,
  array['23514'], 'A27 une annulation nomme toujours sa cible');
insert into public.student_strength_records (id, student_id, exercise_library_id, type_record, charge_kg, unite_charge, statut, source, realise_le, remplace_id, annule, motif)
  values ('11111111-0000-4000-8000-0000000000a6', 'b0000000-0000-4000-8000-00000000000a', 'e1000000-0000-4000-8000-000000000001', '1rm', 1, 'totale', 'estime', 'eleve', '2099-01-01',
          '11111111-0000-4000-8000-0000000000a2', true, 'estimation erronée');
select verif.ok((select charge_kg = 150 and statut = 'estime' and realise_le = '2026-11-12' and annule
                   from public.student_strength_records where id = '11111111-0000-4000-8000-0000000000a6'),
  'A28 annulation : elle recopie les valeurs de sa cible (aucune valeur propre)');
select verif.erreur($q$insert into public.student_strength_records (student_id, exercise_library_id, type_record, charge_kg, unite_charge, statut, source, realise_le, remplace_id, annule)
  values ('b0000000-0000-4000-8000-00000000000a', 'e1000000-0000-4000-8000-000000000001', '1rm', 1, 'totale', 'reel', 'eleve', '2026-11-10', '11111111-0000-4000-8000-0000000000a6', true)$q$,
  array['23514'], 'A29 une annulation ne s''annule pas');
select verif.erreur($q$insert into public.student_strength_records (student_id, exercise_library_id, type_record, charge_kg, unite_charge, statut, source, realise_le, remplace_id)
  values ('b0000000-0000-4000-8000-00000000000a', 'e1000000-0000-4000-8000-000000000001', '1rm', 151, 'totale', 'estime', 'eleve', '2026-11-12', '11111111-0000-4000-8000-0000000000a6')$q$,
  array['23514'], 'A30 une annulation ne se corrige pas');

-- Lien vers un retour de séance.
insert into public.student_strength_records (id, student_id, exercise_library_id, type_record, charge_kg, unite_charge, statut, source, realise_le, workout_feedback_id, set_number)
  values ('11111111-0000-4000-8000-0000000000a7', 'b0000000-0000-4000-8000-00000000000a', 'e1000000-0000-4000-8000-000000000002', '5rm', 80, 'totale', 'reel', 'eleve', '2026-11-20',
          'f0000000-0000-4000-8000-0000000000a2', 3);
select verif.ok(true, 'A31 lien vers SON retour de séance accepté');
select verif.erreur($q$insert into public.student_strength_records (student_id, exercise_library_id, type_record, charge_kg, unite_charge, statut, source, realise_le, workout_feedback_id)
  values ('b0000000-0000-4000-8000-00000000000a', 'e1000000-0000-4000-8000-000000000002', '5rm', 80, 'totale', 'reel', 'eleve', '2026-11-20', 'f0000000-0000-4000-8000-00000000000b')$q$,
  array['42501'], 'A32 lien vers le retour d''un autre élève refusé');

-- RIR réalisé (colonne de exercise_set_feedback), par la politique existante.
insert into public.exercise_set_feedback (exercise_feedback_id, student_id, set_number, load_used, reps_done, rpe, rir) values
  ('ef000000-0000-4000-8000-00000000000a', 'b0000000-0000-4000-8000-00000000000a', 1, '100', '5', null, 2),
  ('ef000000-0000-4000-8000-00000000000a', 'b0000000-0000-4000-8000-00000000000a', 2, '100', '5', null, 2.5),
  ('ef000000-0000-4000-8000-00000000000a', 'b0000000-0000-4000-8000-00000000000a', 3, '100', '5', null, 0),
  ('ef000000-0000-4000-8000-00000000000a', 'b0000000-0000-4000-8000-00000000000a', 4, '100', '5', null, 10),
  ('ef000000-0000-4000-8000-00000000000a', 'b0000000-0000-4000-8000-00000000000a', 5, '100', '5', 8, 2),
  ('ef000000-0000-4000-8000-00000000000a', 'b0000000-0000-4000-8000-00000000000a', 6, '100', '5', 8, null);
select verif.ok(verif.nombre('select 1 from public.exercise_set_feedback where exercise_feedback_id = ''ef000000-0000-4000-8000-00000000000a''') = 6,
  'A33 RIR réalisé 0, 2, 2,5 et 10 acceptés ; RPE et RIR indépendants (seuls, ensemble)');
select verif.erreur($q$insert into public.exercise_set_feedback (exercise_feedback_id, student_id, set_number, load_used, reps_done, rir)
  values ('ef000000-0000-4000-8000-00000000000a', 'b0000000-0000-4000-8000-00000000000a', 7, '100', '5', -0.5)$q$,
  array['23514'], 'A34 RIR -0,5 refusé');
select verif.erreur($q$insert into public.exercise_set_feedback (exercise_feedback_id, student_id, set_number, load_used, reps_done, rir)
  values ('ef000000-0000-4000-8000-00000000000a', 'b0000000-0000-4000-8000-00000000000a', 7, '100', '5', 10.5)$q$,
  array['23514'], 'A35 RIR 10,5 refusé');
select verif.erreur($q$insert into public.exercise_set_feedback (exercise_feedback_id, student_id, set_number, load_used, reps_done, rir)
  values ('ef000000-0000-4000-8000-00000000000a', 'b0000000-0000-4000-8000-00000000000a', 7, '100', '5', 2.3)$q$,
  array['23514'], 'A36 RIR 2,3 refusé (pas de 0,5)');
select verif.erreur($q$insert into public.exercise_set_feedback (exercise_feedback_id, student_id, set_number, load_used, reps_done, rpe)
  values ('ef000000-0000-4000-8000-00000000000a', 'b0000000-0000-4000-8000-00000000000a', 7, '100', '5', 0)$q$,
  array['23514'], 'A37 RPE 0 toujours refusé (règle existante)');
commit;

-- ════════════════════════════════════════════════════════════════════════════
-- D. COLLABORATEUR D — lecture seule « entraînement » sur A
-- ════════════════════════════════════════════════════════════════════════════
begin;
select set_config('request.jwt.claims', '{"sub":"a0000000-0000-4000-8000-00000000000d","role":"authenticated"}', true);
set local role authenticated;
select verif.ok(verif.nombre('select 1 from public.student_strength_records where student_id = ''b0000000-0000-4000-8000-00000000000a''') > 0
                and verif.nombre('select 1 from public.student_strength_records where student_id = ''b0000000-0000-4000-8000-00000000000b''') = 0,
  'D1 le collaborateur en lecture voit les records de A, pas ceux de B');
select verif.erreur($q$insert into public.student_strength_records (student_id, exercise_library_id, type_record, charge_kg, unite_charge, statut, source, realise_le)
  values ('b0000000-0000-4000-8000-00000000000a', 'e1000000-0000-4000-8000-000000000001', '1rm', 150, 'totale', 'reel', 'coach', '2026-11-02')$q$,
  array['42501'], 'D2 refus : lecture seule, aucune saisie');
commit;

-- ════════════════════════════════════════════════════════════════════════════
-- R. DROITS DE CORRECTION — décision du propriétaire du 31/12/2026
-- ════════════════════════════════════════════════════════════════════════════
-- L'élève corrige ou annule un record qui le concerne, MÊME saisi par son
-- coach ; l'entrée d'origine reste intacte (auteur, source, valeur) et la
-- nouvelle entrée porte son propre auteur. Jamais sur un autre élève.
begin;
select set_config('request.jwt.claims', '{"sub":"a0000000-0000-4000-8000-00000000000c","role":"authenticated"}', true);
set local role authenticated;
insert into public.student_strength_records
  (id, student_id, exercise_library_id, type_record, charge_kg, unite_charge, statut, source, realise_le)
values ('11111111-0000-4000-8000-0000000000c2', 'b0000000-0000-4000-8000-00000000000a',
        'e1000000-0000-4000-8000-000000000002', '5rm', 70, 'totale', 'reel', 'coach', '2026-11-04');
insert into public.student_strength_records
  (id, student_id, exercise_library_id, type_record, charge_kg, unite_charge, statut, source, realise_le, remplace_id, motif)
values ('11111111-0000-4000-8000-0000000000c3', 'b0000000-0000-4000-8000-00000000000a',
        'e1000000-0000-4000-8000-000000000002', '1rm', 112.5, 'totale', 'estime', 'coach', '2026-11-12',
        '11111111-0000-4000-8000-0000000000a3', 'estimation du coach');
select verif.ok((select cree_par = 'a0000000-0000-4000-8000-00000000000c'::uuid and source = 'coach' from public.student_strength_records where id = '11111111-0000-4000-8000-0000000000c3')
                and (select cree_par = 'a0000000-0000-4000-8000-00000000000a'::uuid and source = 'eleve' and charge_kg = 110
                       from public.student_strength_records where id = '11111111-0000-4000-8000-0000000000a3'),
  'R1 le coach corrige un record saisi par l''élève ; l''entrée de l''élève reste intacte (auteur, source, valeur)');
commit;

begin;
select set_config('request.jwt.claims', '{"sub":"a0000000-0000-4000-8000-00000000000a","role":"authenticated"}', true);
set local role authenticated;
insert into public.student_strength_records
  (id, student_id, exercise_library_id, type_record, charge_kg, unite_charge, statut, source, realise_le, remplace_id, motif)
values ('11111111-0000-4000-8000-0000000000a8', 'b0000000-0000-4000-8000-00000000000a',
        'e1000000-0000-4000-8000-000000000001', '5rm', 102.5, 'totale', 'reel', 'eleve', '2026-11-02',
        '11111111-0000-4000-8000-0000000000c1', 'charge réelle : 102,5 kg');
select verif.ok((select cree_par = 'a0000000-0000-4000-8000-00000000000a'::uuid and source = 'eleve' and remplace_id = '11111111-0000-4000-8000-0000000000c1'::uuid
                   from public.student_strength_records where id = '11111111-0000-4000-8000-0000000000a8'),
  'R2 l''élève corrige un record saisi par son coach ; la correction porte l''élève comme auteur');
select verif.ok((select cree_par = 'a0000000-0000-4000-8000-00000000000c'::uuid and source = 'coach' and charge_kg = 100 and not annule
                   from public.student_strength_records where id = '11111111-0000-4000-8000-0000000000c1'),
  'R3 l''entrée du coach reste intacte : auteur initial, source et valeur conservés');
insert into public.student_strength_records
  (id, student_id, exercise_library_id, type_record, charge_kg, unite_charge, statut, source, realise_le, remplace_id, annule, motif)
values ('11111111-0000-4000-8000-0000000000a9', 'b0000000-0000-4000-8000-00000000000a',
        'e1000000-0000-4000-8000-000000000002', '5rm', 1, 'totale', 'reel', 'eleve', '2026-01-01',
        '11111111-0000-4000-8000-0000000000c2', true, 'jamais réalisé');
select verif.ok((select annule and cree_par = 'a0000000-0000-4000-8000-00000000000a'::uuid and charge_kg = 70 and realise_le = '2026-11-04'
                   from public.student_strength_records where id = '11111111-0000-4000-8000-0000000000a9')
                and (select cree_par = 'a0000000-0000-4000-8000-00000000000c'::uuid and not annule and charge_kg = 70
                       from public.student_strength_records where id = '11111111-0000-4000-8000-0000000000c2'),
  'R4 l''élève annule un record saisi par son coach ; l''annulation recopie les valeurs, l''entrée du coach reste intacte');
select verif.erreur($q$update public.student_strength_records set annule = true where id = '11111111-0000-4000-8000-0000000000c2'$q$,
  array['42501'], 'R5 refus : l''élève ne modifie pas directement l''entrée de son coach');
select verif.erreur($q$delete from public.student_strength_records where id = '11111111-0000-4000-8000-0000000000c2'$q$,
  array['42501'], 'R6 refus : l''élève ne supprime pas l''entrée de son coach');
select verif.erreur($q$insert into public.student_strength_records (student_id, exercise_library_id, type_record, charge_kg, unite_charge, statut, source, realise_le, remplace_id, annule)
  values ('b0000000-0000-4000-8000-00000000000a', 'e1000000-0000-4000-8000-000000000001', '1rm', 1, 'totale', 'reel', 'eleve', '2026-01-01', '11111111-0000-4000-8000-0000000000e1', true)$q$,
  array['23514'], 'R7 refus : l''élève n''annule pas le record d''un autre élève (même saisi par un coach)');
select verif.erreur($q$insert into public.student_strength_records (student_id, exercise_library_id, type_record, charge_kg, unite_charge, statut, source, realise_le, remplace_id, annule)
  values ('b0000000-0000-4000-8000-00000000000b', 'e1000000-0000-4000-8000-000000000001', '1rm', 1, 'totale', 'reel', 'eleve', '2026-01-01', '11111111-0000-4000-8000-0000000000e1', true)$q$,
  array['42501'], 'R8 refus : l''élève n''écrit pas au nom d''un autre élève');
select verif.ok(verif.nombre('select 1 from public.student_strength_records where id in (''11111111-0000-4000-8000-0000000000c1'', ''11111111-0000-4000-8000-0000000000a8'')') = 2,
  'R9 traçabilité : l''entrée corrigée et sa correction sont toutes deux lisibles par l''élève');
commit;

-- ════════════════════════════════════════════════════════════════════════════
-- X. ADMINISTRATEUR — ANON
-- ════════════════════════════════════════════════════════════════════════════
begin;
select set_config('request.jwt.claims', '{"sub":"a0000000-0000-4000-8000-0000000000ff","role":"authenticated"}', true);
set local role authenticated;
select verif.ok(verif.nombre('select distinct student_id from public.student_strength_records') = 2,
  'X1 l''administrateur voit les records des deux élèves');
insert into public.student_strength_records (student_id, exercise_library_id, type_record, charge_kg, unite_charge, statut, source, realise_le)
  values ('b0000000-0000-4000-8000-00000000000b', 'e1000000-0000-4000-8000-000000000002', '5rm', 90, 'totale', 'reel', 'coach', '2026-11-05');
select verif.ok(true, 'X2 l''administrateur saisit pour n''importe quel élève (source coach)');
insert into public.student_strength_records
  (id, student_id, exercise_library_id, type_record, charge_kg, unite_charge, statut, source, realise_le, remplace_id, annule, motif)
values ('11111111-0000-4000-8000-0000000000f1', 'b0000000-0000-4000-8000-00000000000b',
        'e1000000-0000-4000-8000-000000000001', '1rm', 1, 'totale', 'reel', 'coach', '2026-01-01',
        '11111111-0000-4000-8000-0000000000e1', true, 'doublon');
select verif.ok((select annule and cree_par = 'a0000000-0000-4000-8000-0000000000ff'::uuid and charge_kg = 160
                   from public.student_strength_records where id = '11111111-0000-4000-8000-0000000000f1')
                and (select cree_par = 'a0000000-0000-4000-8000-00000000000e'::uuid and not annule
                       from public.student_strength_records where id = '11111111-0000-4000-8000-0000000000e1'),
  'X3 l''administrateur annule le record saisi par un autre coach ; l''entrée d''origine reste intacte');
commit;

begin;
set local role anon;
select verif.erreur($q$select count(*) from public.student_strength_records$q$, array['42501'], 'N1 anon : lecture refusée');
select verif.erreur($q$insert into public.student_strength_records (student_id, exercise_library_id, type_record, charge_kg, unite_charge, statut, source, realise_le)
  values ('b0000000-0000-4000-8000-00000000000a', 'e1000000-0000-4000-8000-000000000001', '1rm', 150, 'totale', 'reel', 'eleve', '2026-11-02')$q$,
  array['42501'], 'N2 anon : saisie refusée');
commit;

-- ════════════════════════════════════════════════════════════════════════════
-- P. CONTEXTE SYSTÈME (postgres) — ajout seulement et clés étrangères
-- ════════════════════════════════════════════════════════════════════════════
select verif.erreur($q$update public.student_strength_records set charge_kg = 999 where id = '11111111-0000-4000-8000-0000000000a1'$q$,
  array['42501'], 'P1 même un rôle privilégié ne modifie pas une entrée (déclencheur)');
select verif.erreur($q$update public.student_strength_records set workout_feedback_id = 'f0000000-0000-4000-8000-00000000000a' where id = '11111111-0000-4000-8000-0000000000a7'$q$,
  array['42501'], 'P2 repointer un lien de retour est refusé');
delete from public.workout_feedback where id = 'f0000000-0000-4000-8000-0000000000a2';
select verif.ok((select workout_feedback_id is null and charge_kg = 80 and set_number = 3 from public.student_strength_records
                  where id = '11111111-0000-4000-8000-0000000000a7'),
  'P3 suppression d''un retour de séance : le record reste, seul le lien passe à NULL');
select verif.erreur($q$delete from public.exercise_library where id = 'e1000000-0000-4000-8000-000000000001'$q$,
  array['23503'], 'P4 exercice de bibliothèque portant des records : suppression refusée (historique protégé)');
delete from public.exercise_library where id = 'e1000000-0000-4000-8000-000000000003';
select verif.ok(true, 'P5 exercice sans record : suppression inchangée');
-- ⚠️ SQLSTATE ÉLARGI CONSCIEMMENT (durcissement R2 du 01/01/2027, raison
-- écrite) : la propriété vérifiée est inchangée — la suppression est REFUSÉE
-- et l'entrée reste. Avec la seule migration R2, c'est la clé étrangère qui
-- refuse (23503) ; avec la migration complémentaire 20270101100000, le
-- déclencheur de suppression protégée refuse AVANT elle (42501). La
-- checklist du durcissement exige 42501 seul (DP3).
select verif.erreur($q$delete from public.student_strength_records where id = '11111111-0000-4000-8000-0000000000a1'$q$,
  array['23503', '42501'], 'P6 une entrée remplacée ne peut pas disparaître (chaîne protégée)');
delete from auth.users where id = 'a0000000-0000-4000-8000-00000000000c';
select verif.ok((select cree_par is null and charge_kg = 100 from public.student_strength_records where id = '11111111-0000-4000-8000-0000000000c1'),
  'P7 suppression du compte auteur : le record reste, l''auteur passe à NULL');
delete from public.students where id = 'b0000000-0000-4000-8000-00000000000b';
select verif.ok(verif.nombre('select 1 from public.student_strength_records where student_id = ''b0000000-0000-4000-8000-00000000000b''') = 0,
  'P8 suppression d''un élève : ses records partent en cascade, rien ne bloque (chaîne d''annulation comprise)');
delete from public.students where id = 'b0000000-0000-4000-8000-00000000000a';
select verif.ok(verif.nombre('select 1 from public.student_strength_records') = 0,
  'P9 suppression d''un élève aux chaînes de corrections et d''annulations : tout part, rien ne bloque');

drop schema verif cascade;
\echo 'CHECKLIST FORCE R2 TERMINEE'
