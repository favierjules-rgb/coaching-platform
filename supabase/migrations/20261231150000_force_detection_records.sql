-- ════════════════════════════════════════════════════════════════════════════
-- FORCE — LOT R5 : DÉTECTION AUTOMATIQUE DES RECORDS EN SÉANCE (31/12/2026)
-- ════════════════════════════════════════════════════════════════════════════
-- Un nouveau 1RM réel ou un nouveau 5RM est détecté à partir des séries
-- RÉELLEMENT enregistrées d'un retour de séance terminé, et inscrit dans
-- l'historique des records (lot R2) avec la source `detection_seance`.
--
-- ⚠️ QUI PEUT DÉCLENCHER LA DÉTECTION. Mesuré le 31/12/2026 : un élève peut
-- écrire lui-même ses lignes `exercise_set_feedback` par l'API Supabase (la
-- politique d'insertion l'autorise pour ses propres séries). Une fonction
-- appelable par l'élève ne garantirait donc pas que la performance est passée
-- par la validation du serveur. `detecter_records_retour` est donc RÉSERVÉE
-- À `service_role` : aucun droit d'exécution pour anon ni authenticated, et
-- une garde interne refuse tout appel qui ne porte pas ce rôle (42501).
-- Les deux routes de retour l'appellent côté serveur, après un enregistrement
-- réussi, avec le client d'administration existant (`lib/supabase/admin.ts`,
-- « server-only »), sur l'identifiant que la sauvegarde vient de rendre :
--   · route élève : l'élève est imposé par la session ;
--   · route présentielle : les droits du coach sont vérifiés AVANT la
--     sauvegarde par `requireStaffForStudent` (entraînement, écriture), puis
--     par la RLS pendant la sauvegarde, faite avec le client du coach.
-- ⚠️ Mesuré le 31/12/2026 sur la version précédente (droit accordé à
-- authenticated, garde « staff en écriture ») : un coach pouvait appeler la
-- fonction directement, hors route, sur un retour ancien de ses élèves. Ce
-- n'est plus possible : décision du propriétaire du 31/12/2026 (option A).
-- R2 interdit toujours d'insérer une entrée `detection_seance` directement.
--
-- CE QUI EST DÉTECTÉ (aucune extrapolation) :
--   · 1 répétition → 1RM réel ; 5 répétitions → 5RM réel ;
--   · aucune autre répétition ne produit de record, et le 1RM estimé n'est
--     JAMAIS stocké : il reste calculé (Epley depuis le 5RM en vigueur, lot R1).
-- SÉRIE RECEVABLE — toutes les conditions :
--   · retour terminé (`completed`) avec une date de réalisation ;
--   · exercice prescrit de la séance, identifié dans la bibliothèque (le
--     remplaçant s'il y en a un : c'est l'exercice réalisé), fiche active ;
--   · charge EXTERNE (`type_charge` NULL, lot R4) : ni poids du corps, ni lest,
--     ni assistance ;
--   · répétitions exactement « 1 » ou « 5 » ;
--   · charge lisible sans ambiguïté : « 100 », « 100 kg », « 102,5 kg » (totale)
--     ou « 24 kg / haltère » (par haltère, JAMAIS doublée) ; toute autre forme
--     (fourchette, « +10 kg », « machine », texte) est ignorée ;
--   · série complète selon le mode prescrit (lot R4) : RPE réalisé en mode
--     RPE, RIR réalisé en mode RIR.
-- NOUVEAU RECORD : charge strictement supérieure au record EN VIGUEUR (règle du
-- lot R1 : entrée valable la plus récente à la date de la séance ; pour le
-- 1RM, statut réel uniquement), dans la même unité. Un record en vigueur dans
-- une autre unité bloque la détection (pas de conversion). Plusieurs séries
-- recevables du même retour : seule la plus lourde est retenue.
--
-- IDEMPOTENCE :
--   · verrou transactionnel par élève : deux détections ne se croisent pas ;
--   · comparaison au record en vigueur : relancer la détection ne trouve rien
--     de nouveau ;
--   · registre des détections (`student_strength_detections`, clé primaire
--     retour + exercice + type + charge + unité) : une même performance ne peut
--     être inscrite qu'une fois, même si l'entrée détectée a été annulée depuis
--     — une annulation manuelle n'est donc jamais défaite par une nouvelle
--     synchronisation. Le registre est une table distincte : la table des
--     records du lot R2 n'est pas modifiée (ni colonne, ni index).
-- RETOUR MODIFIÉ : une entrée détectée que les séries enregistrées ne
-- soutiennent plus (série corrigée ou retirée) est ANNULÉE par une nouvelle
-- ligne (mécanisme immuable du lot R2), jamais modifiée ni supprimée.
--
-- Auteur : le déclencheur du lot R2 impose `cree_par := auth.uid()`, NULL pour
-- `service_role`. L'entrée garde le lien vers sa performance
-- (`workout_feedback_id`, `set_number`) ; le retour porte lui-même qui l'a
-- saisi (`saisie_mode`, `saisie_par`).
--
-- Retour arrière : docs/force-r5-retour-arriere.sql.
-- ════════════════════════════════════════════════════════════════════════════

set local search_path = public;
set local lock_timeout = '10s';
set local statement_timeout = '120s';

-- ── 1. DOUBLONS BLOQUÉS PAR LA BASE : LE REGISTRE DES DÉTECTIONS ────────────
create table public.student_strength_detections (
  workout_feedback_id uuid not null references public.workout_feedback(id) on delete cascade,
  exercise_library_id uuid not null references public.exercise_library(id) on delete restrict,
  type_record text not null,
  charge_kg numeric(7, 2) not null,
  unite_charge text not null,
  student_id uuid not null references public.students(id) on delete cascade,
  record_id uuid not null references public.student_strength_records(id) on delete cascade,
  detecte_le timestamptz not null default now(),
  constraint student_strength_detections_pkey
    primary key (workout_feedback_id, exercise_library_id, type_record, charge_kg, unite_charge),
  constraint student_strength_detections_type_check check (type_record in ('1rm', '5rm')),
  constraint student_strength_detections_unite_check check (unite_charge in ('totale', 'par_haltere'))
);

comment on table public.student_strength_detections is
  'Lot R5 : registre des performances déjà inscrites comme records par la détection en séance. Aucun accès client : écrit seulement par detecter_records_retour.';

create index student_strength_detections_record_idx on public.student_strength_detections (record_id);
create index student_strength_detections_eleve_idx on public.student_strength_detections (student_id);

-- Aucun accès par l'API : RLS active, aucune politique, privilèges retirés.
alter table public.student_strength_detections enable row level security;
revoke all on table public.student_strength_detections from anon, authenticated;

-- ── 2. LA DÉTECTION ─────────────────────────────────────────────────────────
create function public.detecter_records_retour(p_workout_feedback_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_retour public.workout_feedback%rowtype;
  v_date date;
  v_candidat record;
  v_detecte record;
  v_vigueur public.student_strength_records%rowtype;
  v_cree public.student_strength_records%rowtype;
  v_crees jsonb := '[]'::jsonb;
  v_annules jsonb := '[]'::jsonb;
begin
  select * into v_retour from public.workout_feedback where id = p_workout_feedback_id;

  -- Garde d'appel, AVANT toute réponse : seul le serveur (service_role).
  -- Second rempart derrière l'absence de droit d'exécution : même un rôle qui
  -- recevrait ce droit par erreur serait refusé, sans apprendre si le retour
  -- existe.
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Détection refusée : réservée au serveur'
      using errcode = 'insufficient_privilege';
  end if;

  if v_retour.id is null then
    return jsonb_build_object('etat', 'introuvable', 'crees', v_crees, 'annules', v_annules);
  end if;
  if not v_retour.completed or v_retour.performed_at is null then
    return jsonb_build_object('etat', 'retour-non-termine', 'crees', v_crees, 'annules', v_annules);
  end if;
  v_date := v_retour.performed_at::date;

  -- Une détection à la fois par élève (deux synchronisations simultanées).
  perform pg_advisory_xact_lock(hashtext('force-detection:' || v_retour.student_id::text));

  -- Séries recevables de CE retour, lues dans la base (jamais dans un payload).
  create temporary table if not exists pg_temp.force_candidats (
    exercise_library_id uuid, type_record text, charge_kg numeric, unite_charge text, set_number int
  ) on commit drop;
  truncate pg_temp.force_candidats;
  insert into pg_temp.force_candidats
  select s.exercise_library_id, s.type_record, s.charge_kg, s.unite_charge, s.set_number
    from (
      select coalesce(ef.substitute_exercise_library_id, we.exercise_library_id) as exercise_library_id,
             case btrim(sf.reps_done) when '1' then '1rm' when '5' then '5rm' end as type_record,
             replace(coalesce(
               substring(lower(btrim(sf.load_used)) from '^(\d{1,4}(?:[.,]\d{1,2})?)\s*(?:kg)?$'),
               substring(lower(btrim(sf.load_used)) from '^(\d{1,4}(?:[.,]\d{1,2})?)\s*kg\s*/\s*halt[eè]re$')
             ), ',', '.')::numeric as charge_kg,
             case
               when lower(btrim(sf.load_used)) ~ '^\d{1,4}(?:[.,]\d{1,2})?\s*(?:kg)?$' then 'totale'
               when lower(btrim(sf.load_used)) ~ '^\d{1,4}(?:[.,]\d{1,2})?\s*kg\s*/\s*halt[eè]re$' then 'par_haltere'
             end as unite_charge,
             sf.set_number
        from public.exercise_feedback ef
        join public.exercise_set_feedback sf on sf.exercise_feedback_id = ef.id
        join public.workout_exercises we on we.id = ef.exercise_id
       where ef.workout_feedback_id = v_retour.id
         and we.type_charge is null
         and (we.intensite_mode is distinct from 'rpe' or sf.rpe is not null)
         and (we.intensite_mode is distinct from 'rir' or sf.rir is not null)
    ) s
    join public.exercise_library el on el.id = s.exercise_library_id and el.status = 'active'
   where s.type_record is not null and s.unite_charge is not null
     and s.charge_kg > 0 and s.charge_kg <= 1000;

  -- a. Retour modifié : une entrée détectée que plus aucune série ne soutient
  --    est annulée par une nouvelle ligne. Rien n'est modifié ni supprimé.
  for v_detecte in
    select r.* from public.student_strength_records r
     where r.workout_feedback_id = v_retour.id and r.source = 'detection_seance' and not r.annule
       and not exists (select 1 from public.student_strength_records x where x.remplace_id = r.id)
       and not exists (select 1 from pg_temp.force_candidats c
                        where c.exercise_library_id = r.exercise_library_id and c.type_record = r.type_record
                          and c.unite_charge = r.unite_charge and c.charge_kg = r.charge_kg)
  loop
    insert into public.student_strength_records
      (student_id, exercise_library_id, type_record, charge_kg, unite_charge, statut, source, realise_le,
       workout_feedback_id, remplace_id, annule, motif)
    values (v_detecte.student_id, v_detecte.exercise_library_id, v_detecte.type_record, v_detecte.charge_kg,
            v_detecte.unite_charge, v_detecte.statut, 'detection_seance', v_detecte.realise_le,
            v_retour.id, v_detecte.id, true, 'Performance corrigée ou retirée du retour de séance')
    returning * into v_cree;
    v_annules := v_annules || jsonb_build_object('id', v_cree.id, 'remplace_id', v_detecte.id);
  end loop;

  -- b. Nouveaux records : la série la plus lourde par exercice, type et unité.
  for v_candidat in
    select distinct on (c.exercise_library_id, c.type_record, c.unite_charge) c.*
      from pg_temp.force_candidats c
     order by c.exercise_library_id, c.type_record, c.unite_charge, c.charge_kg desc, c.set_number
  loop
    select r.* into v_vigueur
      from public.student_strength_records r
     where r.student_id = v_retour.student_id
       and r.exercise_library_id = v_candidat.exercise_library_id
       and r.type_record = v_candidat.type_record
       and (v_candidat.type_record <> '1rm' or r.statut = 'reel')
       and not r.annule
       and not exists (select 1 from public.student_strength_records x where x.remplace_id = r.id)
       and r.realise_le <= v_date
     order by r.realise_le desc, r.cree_le desc, r.id desc
     limit 1;
    if found then
      -- Autre unité : aucune conversion, aucune détection.
      continue when v_vigueur.unite_charge <> v_candidat.unite_charge;
      continue when v_vigueur.charge_kg >= v_candidat.charge_kg;
    end if;
    -- Performance déjà inscrite (même si son entrée a été annulée depuis) : rien.
    continue when exists (
      select 1 from public.student_strength_detections d
       where d.workout_feedback_id = v_retour.id and d.exercise_library_id = v_candidat.exercise_library_id
         and d.type_record = v_candidat.type_record and d.charge_kg = v_candidat.charge_kg
         and d.unite_charge = v_candidat.unite_charge);
    insert into public.student_strength_records
      (student_id, exercise_library_id, type_record, charge_kg, unite_charge, statut, source, realise_le,
       workout_feedback_id, set_number, motif)
    values (v_retour.student_id, v_candidat.exercise_library_id, v_candidat.type_record, v_candidat.charge_kg,
            v_candidat.unite_charge, 'reel', 'detection_seance', v_date,
            v_retour.id, v_candidat.set_number, 'Détecté depuis le retour de séance')
    returning * into v_cree;
    -- Clé primaire du registre : un doublon est refusé par la base elle-même.
    insert into public.student_strength_detections
      (workout_feedback_id, exercise_library_id, type_record, charge_kg, unite_charge, student_id, record_id)
    values (v_retour.id, v_cree.exercise_library_id, v_cree.type_record, v_cree.charge_kg, v_cree.unite_charge,
            v_retour.student_id, v_cree.id);
    v_crees := v_crees || jsonb_build_object(
      'id', v_cree.id, 'exercise_library_id', v_cree.exercise_library_id, 'type_record', v_cree.type_record,
      'charge_kg', v_cree.charge_kg, 'unite_charge', v_cree.unite_charge, 'realise_le', v_cree.realise_le,
      'set_number', v_cree.set_number);
  end loop;

  return jsonb_build_object('etat', 'ok', 'crees', v_crees, 'annules', v_annules);
end;
$$;

comment on function public.detecter_records_retour(uuid) is
  'Lot R5 : détecte les nouveaux 1RM réels et 5RM d''un retour de séance terminé, depuis les séries enregistrées. Idempotente. Réservée au serveur (service_role), appelée par les routes de retour après un enregistrement réussi.';

revoke execute on function public.detecter_records_retour(uuid) from public;
revoke execute on function public.detecter_records_retour(uuid) from anon;
-- ⚠️ Révocation explicite : les privilèges par défaut du schéma `public`
-- accordent l'exécution des nouvelles fonctions à authenticated.
revoke execute on function public.detecter_records_retour(uuid) from authenticated;
grant execute on function public.detecter_records_retour(uuid) to service_role;
