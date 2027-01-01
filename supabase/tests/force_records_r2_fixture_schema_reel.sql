-- ════════════════════════════════════════════════════════════════════════════
-- FORCE R2 — IDENTITÉS SYNTHÉTIQUES SUR LE SCHÉMA RÉEL (base LOCALE seulement)
-- ════════════════════════════════════════════════════════════════════════════
-- Prépare, sur une base locale reconstruite depuis le schéma de Production
-- (aucune donnée), les identités attendues par
-- `supabase/tests/force_records_r2_checklist.sql`. Les UUID sont fixes et
-- partagés avec le socle de `scripts/tests/sql/force-records-base-jetable.sh`.
--
-- ⚠️ À NE JAMAIS EXÉCUTER SUR LA PRODUCTION : il insère des comptes fictifs.
-- Garde-fou : il s'arrête si la base contient déjà le moindre élève.
--
--   A  élève A (coach principal C)        B  élève B (coach principal E)
--   C  coach principal de A (écriture)    D  collaborateur, LECTURE seule sur A
--   E  coach principal de B               X  administrateur de la plateforme
-- ════════════════════════════════════════════════════════════════════════════
\set ON_ERROR_STOP 1
do $$ begin
  if exists (select 1 from public.students) then
    raise exception 'Fixture refusée : la base contient déjà des élèves (base non jetable ?)';
  end if;
end $$;

insert into auth.users (id, email) values
  ('a0000000-0000-4000-8000-00000000000a', 'eleve-a@exemple.test'),
  ('a0000000-0000-4000-8000-00000000000b', 'eleve-b@exemple.test'),
  ('a0000000-0000-4000-8000-00000000000c', 'coach-c@exemple.test'),
  ('a0000000-0000-4000-8000-00000000000d', 'collab-d@exemple.test'),
  ('a0000000-0000-4000-8000-00000000000e', 'coach-e@exemple.test'),
  ('a0000000-0000-4000-8000-0000000000ff', 'admin-x@exemple.test');

insert into public.profiles (user_id, role) values
  ('a0000000-0000-4000-8000-00000000000a', 'student'),
  ('a0000000-0000-4000-8000-00000000000b', 'student'),
  ('a0000000-0000-4000-8000-00000000000c', 'coach'),
  ('a0000000-0000-4000-8000-00000000000d', 'coach'),
  ('a0000000-0000-4000-8000-00000000000e', 'coach'),
  ('a0000000-0000-4000-8000-0000000000ff', 'admin');

insert into public.coaches (id, user_id, name, role, status) values
  ('c0000000-0000-4000-8000-00000000000c', 'a0000000-0000-4000-8000-00000000000c', 'Coach C', 'admin', 'actif'),
  ('c0000000-0000-4000-8000-00000000000d', 'a0000000-0000-4000-8000-00000000000d', 'Collaborateur D', 'collaborateur', 'actif'),
  ('c0000000-0000-4000-8000-00000000000e', 'a0000000-0000-4000-8000-00000000000e', 'Coach E', 'admin', 'actif');

-- ⚠️ `status` explicite : mesuré sur le schéma réel, la valeur par défaut de
-- la colonne (`actif`) viole sa propre contrainte (`active | paused | completed`).
-- `email` explicite : index unique `students_email_unique` (défaut '').
insert into public.students (id, user_id, coach_id, first_name, last_name, status, email) values
  ('b0000000-0000-4000-8000-00000000000a', 'a0000000-0000-4000-8000-00000000000a', 'c0000000-0000-4000-8000-00000000000c', 'Élève', 'A', 'active', 'eleve-a@exemple.test'),
  ('b0000000-0000-4000-8000-00000000000b', 'a0000000-0000-4000-8000-00000000000b', 'c0000000-0000-4000-8000-00000000000e', 'Élève', 'B', 'active', 'eleve-b@exemple.test');

insert into public.collaborateur_permissions (collaborateur_id, categorie, niveau) values
  ('c0000000-0000-4000-8000-00000000000d', 'entrainement', 'lecture');
insert into public.collaborateur_eleves (collaborateur_id, student_id) values
  ('c0000000-0000-4000-8000-00000000000d', 'b0000000-0000-4000-8000-00000000000a');

insert into public.exercise_library (id, name) values
  ('e1000000-0000-4000-8000-000000000001', 'Squat (test R2)'),
  ('e1000000-0000-4000-8000-000000000002', 'Développé couché (test R2)'),
  ('e1000000-0000-4000-8000-000000000003', 'Exercice supprimable (test R2)');

insert into public.workout_feedback (id, student_id, completed) values
  ('f0000000-0000-4000-8000-00000000000a', 'b0000000-0000-4000-8000-00000000000a', true),
  ('f0000000-0000-4000-8000-00000000000b', 'b0000000-0000-4000-8000-00000000000b', true),
  ('f0000000-0000-4000-8000-0000000000a2', 'b0000000-0000-4000-8000-00000000000a', true);

insert into public.exercise_feedback (id, workout_feedback_id, student_id, exercise_name) values
  ('ef000000-0000-4000-8000-00000000000a', 'f0000000-0000-4000-8000-00000000000a', 'b0000000-0000-4000-8000-00000000000a', 'Squat (test R2)');
