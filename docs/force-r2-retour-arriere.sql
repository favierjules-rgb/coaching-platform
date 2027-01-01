-- ════════════════════════════════════════════════════════════════════════════
-- FORCE — LOT R2 : RETOUR ARRIÈRE DE 20261231120000_force_records_eleve_et_rir_realise
-- ════════════════════════════════════════════════════════════════════════════
-- ⚠️ DESTRUCTIF : supprime la table des records ET toutes ses lignes, ainsi
-- que la colonne `exercise_set_feedback.rir` ET toutes ses valeurs. À
-- n'exécuter qu'après une sauvegarde, et seulement sur décision explicite du
-- propriétaire du projet. Rangé HORS de supabase/migrations/ à dessein :
-- `supabase db push` ne peut pas l'appliquer.
--
-- Vérifié sur une base locale reconstruite depuis le schéma de Production :
-- après ce script, le catalogue (colonnes, politiques, fonctions, contraintes,
-- index, privilèges, déclencheurs) est identique à celui d'avant la migration.
--
-- Après exécution sur une base gérée par la CLI Supabase, la ligne
-- `20261231120000` de `supabase_migrations.schema_migrations` doit aussi être
-- retirée (`supabase migration repair --status reverted 20261231120000`),
-- sinon la CLI croira la migration toujours appliquée.
-- ════════════════════════════════════════════════════════════════════════════
begin;
set local lock_timeout = '10s';
set local statement_timeout = '120s';

alter table public.exercise_set_feedback drop constraint if exists exercise_set_feedback_rir_check;
alter table public.exercise_set_feedback drop column if exists rir;

-- Emporte politiques, index, déclencheurs et privilèges de la table.
drop table if exists public.student_strength_records;
drop function if exists public.student_strength_records_avant_insertion();
drop function if exists public.student_strength_records_ajout_seulement();

commit;
