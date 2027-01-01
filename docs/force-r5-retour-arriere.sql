-- ════════════════════════════════════════════════════════════════════════════
-- RETOUR ARRIÈRE DU LOT R5 (migration 20261231150000_force_detection_records)
-- ════════════════════════════════════════════════════════════════════════════
-- Retire la fonction de détection et le registre des détections. Les entrées déjà
-- détectées (source `detection_seance`) RESTENT dans l'historique : il est en
-- ajout seulement (lot R2) et ce script n'y touche pas.
-- À exécuter dans une transaction.
-- ════════════════════════════════════════════════════════════════════════════

set local search_path = public;
set local lock_timeout = '10s';

drop function public.detecter_records_retour(uuid);
drop table public.student_strength_detections;
