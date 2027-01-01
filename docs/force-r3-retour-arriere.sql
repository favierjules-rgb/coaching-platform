-- ════════════════════════════════════════════════════════════════════════════
-- FORCE — LOT R3 : RETOUR ARRIÈRE DE 20261231130000_force_mouvements_sbd
-- ════════════════════════════════════════════════════════════════════════════
-- ⚠️ DESTRUCTIF POUR LES DÉSIGNATIONS : supprime la colonne
-- `exercise_library.mouvement_sbd` et ses valeurs. AUCUN record n'est touché
-- (les records référencent l'exercice, pas le mouvement). À exécuter AVANT le
-- retour arrière du lot R2 si les deux doivent être défaits. Rangé hors de
-- supabase/migrations/ à dessein. Sur une base gérée par la CLI :
-- `supabase migration repair --status reverted 20261231130000`.
-- ════════════════════════════════════════════════════════════════════════════
begin;
set local lock_timeout = '10s';
set local statement_timeout = '120s';

drop function if exists public.definir_mouvement_sbd(text, uuid);
drop index if exists public.exercise_library_mouvement_sbd_unique;
alter table public.exercise_library drop constraint if exists exercise_library_mouvement_sbd_global_check;
alter table public.exercise_library drop constraint if exists exercise_library_mouvement_sbd_check;
alter table public.exercise_library drop column if exists mouvement_sbd;

commit;
