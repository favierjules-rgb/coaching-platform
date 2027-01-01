-- ════════════════════════════════════════════════════════════════════════════
-- FORCE — LOT R3 : DÉSIGNATION EXPLICITE DES MOUVEMENTS SBD (31/12/2026)
-- ════════════════════════════════════════════════════════════════════════════
-- Le total SBD additionne Squat, Bench Press et Deadlift. Quel exercice de la
-- bibliothèque EST le squat de référence ne se devine pas : « Front squat »,
-- « Box squat » ou « Pin squat » ne sont pas le squat de compétition. Mesuré
-- en Production le 31/12/2026 : 32 noms d'exercices évoquent un des trois
-- mouvements, et `movement_pattern` est NULL pour 52 des 146 exercices, dont
-- « Squat (POWER) » et « Deadlift traditionel ». La désignation est donc
-- EXPLICITE, posée par un humain, et contrôlée par la base.
--
-- Décisions du propriétaire (31/12/2026) :
--   · AU PLUS UN exercice par mouvement, pour toute la plateforme (index
--     unique) : aucune association ambiguë n'est représentable ;
--   · un exercice porte AU PLUS un mouvement (une seule colonne) ;
--   · uniquement sur un exercice GLOBAL de la bibliothèque (`coach_id` NULL) :
--     la désignation vaut pour tous les élèves, un exercice privé d'un coach
--     ne peut pas la porter. Mesuré le 31/12/2026 : les 146 exercices sont
--     globaux ;
--   · désignée ou retirée par qui peut déjà modifier un exercice global :
--     la politique existante `exercise_library_manage_staff_update` réserve
--     cette modification à `est_staff_global()` (administrateur de la
--     plateforme, coach principal ou assistant). Aucune politique n'est
--     modifiée par cette migration.
--
-- ⚠️ L'HISTORIQUE DES RECORDS N'EST PAS TOUCHÉ. Les records pointent vers
-- l'exercice (`exercise_library_id`), pas vers le mouvement : changer ou
-- retirer une désignation ne modifie, ne déplace ni ne supprime aucun record.
-- Seul le calcul du total, fait côté application (`lib/force/sbd.ts`), lit la
-- désignation en vigueur.
--
-- `definir_mouvement_sbd` (SECURITY INVOKER) fait le changement en une seule
-- transaction : retirer l'ancienne désignation du mouvement puis poser la
-- nouvelle, sans fenêtre où l'index unique serait violé, avec les droits
-- RLS de l'appelant.
--
-- Mesuré le 31/12/2026 : `save_training_session_blocks`,
-- `provision_program_copy`, `list_exercise_substitutes`,
-- `build_prescribed_snapshot` et `enforce_exercise_feedback_write` lisent
-- `exercise_library` par colonnes nommées ; une colonne nullable ajoutée ne
-- change aucune d'elles.
--
-- Retour arrière : docs/force-r3-retour-arriere.sql.
-- ════════════════════════════════════════════════════════════════════════════

set local search_path = public;
set local lock_timeout = '10s';
set local statement_timeout = '120s';

-- ── 1. LA COLONNE ───────────────────────────────────────────────────────────
alter table public.exercise_library
  add column mouvement_sbd text;

alter table public.exercise_library
  add constraint exercise_library_mouvement_sbd_check
  check (mouvement_sbd is null or mouvement_sbd in ('squat', 'bench', 'deadlift'));

alter table public.exercise_library
  add constraint exercise_library_mouvement_sbd_global_check
  check (mouvement_sbd is null or coach_id is null);

create unique index exercise_library_mouvement_sbd_unique
  on public.exercise_library (mouvement_sbd) where mouvement_sbd is not null;

comment on column public.exercise_library.mouvement_sbd is
  'Mouvement SBD de référence (squat | bench | deadlift), posé explicitement. Au plus un exercice global par mouvement. Lot R3.';

-- ── 2. DÉSIGNER OU RETIRER, EN UNE TRANSACTION ──────────────────────────────
create or replace function public.definir_mouvement_sbd(p_mouvement text, p_exercice uuid)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_actuel text;
  v_coach uuid;
  v_statut text;
begin
  if p_mouvement is null or p_mouvement not in ('squat', 'bench', 'deadlift') then
    raise exception 'Désignation refusée : mouvement inconnu (%)', p_mouvement
      using errcode = 'check_violation';
  end if;

  if p_exercice is not null then
    select l.mouvement_sbd, l.coach_id, l.status
      into v_actuel, v_coach, v_statut
      from public.exercise_library l
     where l.id = p_exercice;
    if not found then
      raise exception 'Désignation refusée : exercice introuvable ou non visible'
        using errcode = 'insufficient_privilege';
    end if;
    if v_coach is not null then
      raise exception 'Désignation refusée : seul un exercice global de la bibliothèque peut être un mouvement SBD'
        using errcode = 'check_violation';
    end if;
    if v_statut <> 'active' then
      raise exception 'Désignation refusée : exercice archivé'
        using errcode = 'check_violation';
    end if;
    -- Un exercice porte un seul mouvement : le changer de mouvement exige de
    -- retirer d'abord l'ancienne désignation, jamais un glissement silencieux.
    if v_actuel is not null and v_actuel <> p_mouvement then
      raise exception 'Désignation refusée : cet exercice est déjà désigné « % »', v_actuel
        using errcode = 'check_violation';
    end if;
  end if;

  update public.exercise_library
     set mouvement_sbd = null
   where mouvement_sbd = p_mouvement
     and (p_exercice is null or id <> p_exercice);

  if p_exercice is not null then
    update public.exercise_library
       set mouvement_sbd = p_mouvement
     where id = p_exercice;
    -- RLS : sans droit d'écriture, la mise à jour ne touche aucune ligne.
    -- On vérifie l'état final plutôt que de faire confiance au silence.
    if not exists (select 1 from public.exercise_library l
                    where l.id = p_exercice and l.mouvement_sbd = p_mouvement) then
      raise exception 'Désignation refusée : droits insuffisants sur la bibliothèque'
        using errcode = 'insufficient_privilege';
    end if;
  elsif exists (select 1 from public.exercise_library l where l.mouvement_sbd = p_mouvement) then
    raise exception 'Retrait refusé : droits insuffisants sur la bibliothèque'
      using errcode = 'insufficient_privilege';
  end if;
end;
$$;

comment on function public.definir_mouvement_sbd(text, uuid) is
  'Désigne (p_exercice) ou retire (NULL) l''exercice de référence d''un mouvement SBD, avec les droits RLS de l''appelant. Lot R3.';

revoke execute on function public.definir_mouvement_sbd(text, uuid) from public;
revoke execute on function public.definir_mouvement_sbd(text, uuid) from anon;
grant execute on function public.definir_mouvement_sbd(text, uuid) to authenticated;
grant execute on function public.definir_mouvement_sbd(text, uuid) to service_role;
