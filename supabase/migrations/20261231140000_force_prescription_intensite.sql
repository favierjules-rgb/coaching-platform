-- ════════════════════════════════════════════════════════════════════════════
-- FORCE — LOT R4 : PRESCRIPTION D'INTENSITÉ ET CHARGES INDIVIDUALISÉES (31/12/2026)
-- ════════════════════════════════════════════════════════════════════════════
-- Le coach prescrit l'intensité d'un exercice de musculation selon trois modes,
-- dont le vocabulaire est celui du module pur du lot R1
-- (`lib/force/intensite.ts`, type `PrescriptionIntensite`) :
--   · pourcentage d'une référence : 1RM réel, 1RM estimé (Epley depuis le 5RM
--     en vigueur) ou 5RM en vigueur ;
--   · RPE cible ;
--   · RIR cible.
-- et, si nécessaire, une CHARGE DIRECTE par série, en kg.
--
-- Le TYPE DE CHARGE distingue la charge externe (NULL, tout l'existant), le
-- poids du corps sans charge ajoutée, le poids du corps avec lest et
-- l'exercice assisté. Pour les deux derniers, la charge directe est le lest
-- ou l'assistance, en kg. Un pourcentage de record ne s'applique qu'à une
-- charge externe : les records de force (lot R2) ne décrivent qu'elle.
--
-- Convention des listes, reprise du RPE cible existant (`recommended_rpe`,
-- « 8-8-9 ») et de `PrescriptionIntensite.valeurs` : UNE valeur s'applique à
-- toutes les séries, N valeurs se lisent série par série, et N vaut alors le
-- nombre de séries (contrainte ci-dessous).
--
-- ⚠️ AUCUNE CHARGE CALCULÉE N'EST STOCKÉE. La base garde la PRESCRIPTION (mode,
-- référence, valeurs, charges directes) ; la charge qui en découle est
-- calculée par l'application, avec les seules fonctions du lot R1, depuis
-- l'historique des records — historique en ajout seulement (lot R2), donc
-- relisible à la date de la séance. Recopier Epley ou l'arrondi au quart de
-- kilo en SQL ferait un second moteur de calcul.
--
-- ⚠️ PRESCRIT ET RÉALISÉ RESTENT SÉPARÉS. La prescription vit ici et dans
-- `workout_feedback.prescribed_snapshot` (immuable une fois posé) ; le réalisé
-- vit dans `exercise_set_feedback` (`load_used`, `reps_done`, `rpe`, `rir` —
-- colonne `rir` posée par le lot R2). Aucune fonction de cette migration
-- n'écrit l'un dans l'autre.
--
-- Mesuré le 31/12/2026 sur la base locale reconstruite à l'identique de la
-- Production : trois fonctions lisent ou écrivent `workout_exercises` par
-- colonnes nommées et doivent connaître les nouvelles colonnes —
-- `save_training_session_blocks` (enregistrement du constructeur),
-- `provision_program_copy` (copie individuelle, achat) et
-- `build_prescribed_snapshot` (photographie de la prescription au retour).
-- Elles sont remplacées ci-dessous par leur définition de Production, à
-- laquelle seules les lignes R4 sont ajoutées. Droits et propriétaire sont
-- conservés par `create or replace`.
--
-- `training_prescriptions` porte déjà `target_percentage`, `target_rpe` et
-- `target_rir`, mais n'est écrite par `save_training_session_blocks` que pour
-- les segments cardio, et n'a aucune colonne pour la référence du
-- pourcentage. Elle n'est pas utilisée par ce lot.
--
-- Le RPE cible existant (`recommended_rpe`) reste intact pour tout exercice
-- sans mode d'intensité. Un exercice qui porte un mode ne peut pas porter en
-- plus un RPE cible libre : deux RPE prescrits pour la même série seraient
-- contradictoires.
--
-- Retour arrière : docs/force-r4-retour-arriere.sql.
-- ════════════════════════════════════════════════════════════════════════════

set local search_path = public;
set local lock_timeout = '10s';
set local statement_timeout = '120s';

-- ── 1. FONCTIONS DE CONTRÔLE (pures) ────────────────────────────────────────
-- Une contrainte CHECK ne peut pas parcourir un tableau élément par élément
-- sans fonction : ces trois fonctions IMMUTABLE ne lisent aucune table.

create function public.force_intensites_valides(p_mode text, p_valeurs numeric[])
returns boolean
language sql
immutable
set search_path = ''
as $$
  select coalesce(
    array_ndims(p_valeurs) = 1
    and cardinality(p_valeurs) between 1 and 50
    and not exists (
      select 1
        from unnest(p_valeurs) as v(valeur)
       where v.valeur is null
          or not case p_mode
               -- Bornes du lot R1 (POURCENTAGE_MIN_EXCLU, POURCENTAGE_MAX),
               -- au centième près.
               when 'pourcentage' then v.valeur > 0 and v.valeur <= 100 and v.valeur = round(v.valeur, 2)
               -- RPE 1 à 10 et RIR 0 à 10, par pas de 0,5 (lot R1).
               when 'rpe' then v.valeur >= 1 and v.valeur <= 10 and v.valeur * 2 = trunc(v.valeur * 2)
               when 'rir' then v.valeur >= 0 and v.valeur <= 10 and v.valeur * 2 = trunc(v.valeur * 2)
               else false
             end
    ),
    false
  )
$$;

create function public.force_charges_directes_valides(p_charges numeric[])
returns boolean
language sql
immutable
set search_path = ''
as $$
  select coalesce(
    array_ndims(p_charges) = 1
    and cardinality(p_charges) between 1 and 50
    and not exists (
      select 1
        from unnest(p_charges) as c(charge)
       -- Mêmes bornes qu'une charge de record (lot R2) : 0 exclu à 1000 kg,
       -- au centième près.
       where c.charge is null or not (c.charge > 0 and c.charge <= 1000 and c.charge = round(c.charge, 2))
    ),
    false
  )
$$;

-- Lecture d'une liste JSON en tableau numérique, ordre conservé. Une valeur
-- non numérique fait échouer l'enregistrement (22P02) : rien n'est deviné.
create function public.force_tableau_numerique(p_valeurs jsonb)
returns numeric[]
language sql
immutable
set search_path = ''
as $$
  select case
    when jsonb_typeof(p_valeurs) = 'array' then (
      select array_agg(e.valeur::numeric order by e.rang)
        from jsonb_array_elements_text(p_valeurs) with ordinality as e(valeur, rang)
    )
    else null
  end
$$;

revoke execute on function public.force_intensites_valides(text, numeric[]) from public;
revoke execute on function public.force_intensites_valides(text, numeric[]) from anon;
grant execute on function public.force_intensites_valides(text, numeric[]) to authenticated;
grant execute on function public.force_intensites_valides(text, numeric[]) to service_role;
revoke execute on function public.force_charges_directes_valides(numeric[]) from public;
revoke execute on function public.force_charges_directes_valides(numeric[]) from anon;
grant execute on function public.force_charges_directes_valides(numeric[]) to authenticated;
grant execute on function public.force_charges_directes_valides(numeric[]) to service_role;
revoke execute on function public.force_tableau_numerique(jsonb) from public;
revoke execute on function public.force_tableau_numerique(jsonb) from anon;
grant execute on function public.force_tableau_numerique(jsonb) to authenticated;
grant execute on function public.force_tableau_numerique(jsonb) to service_role;

-- ── 2. LES COLONNES ─────────────────────────────────────────────────────────
alter table public.workout_exercises
  add column intensite_mode text,
  add column intensite_reference text,
  add column intensite_valeurs numeric[],
  add column charges_directes_kg numeric[],
  add column charge_unite text,
  add column type_charge text;

comment on column public.workout_exercises.intensite_mode is
  'Lot R4 : mode de prescription d''intensité (pourcentage, rpe, rir). NULL = aucune prescription structurée (tout l''existant).';
comment on column public.workout_exercises.intensite_reference is
  'Lot R4 : référence du pourcentage (1rm_reel, 1rm_estime = Epley depuis le 5RM en vigueur, 5rm). Renseignée si et seulement si le mode est pourcentage.';
comment on column public.workout_exercises.intensite_valeurs is
  'Lot R4 : intensités prescrites (% , RPE ou RIR). Une valeur = toutes les séries ; N valeurs = une par série.';
comment on column public.workout_exercises.charges_directes_kg is
  'Lot R4 : charges directes saisies par le coach, en kg, dans l''unité charge_unite. Une valeur = toutes les séries ; N valeurs = une par série. Prioritaires sur la charge calculée.';
comment on column public.workout_exercises.type_charge is
  'Lot R4 : type de charge (poids_du_corps, lest, assistance). NULL = charge externe (tout l''existant). Avec lest ou assistance, les charges directes sont le lest ou l''assistance en kg.';
comment on column public.workout_exercises.charge_unite is
  'Lot R4 : unité de charge attendue (totale, par_haltere). Obligatoire avec des charges directes ; sinon, l''unité du record fait foi.';

alter table public.workout_exercises
  add constraint workout_exercises_intensite_mode_check
  check (intensite_mode is null or intensite_mode in ('pourcentage', 'rpe', 'rir'));

alter table public.workout_exercises
  add constraint workout_exercises_intensite_reference_check
  check (intensite_reference is null or intensite_reference in ('1rm_reel', '1rm_estime', '5rm'));

alter table public.workout_exercises
  add constraint workout_exercises_intensite_reference_coherente_check
  check ((intensite_mode is not distinct from 'pourcentage') = (intensite_reference is not null));

alter table public.workout_exercises
  add constraint workout_exercises_intensite_valeurs_presentes_check
  check ((intensite_mode is null) = (intensite_valeurs is null));

alter table public.workout_exercises
  add constraint workout_exercises_intensite_valeurs_check
  check (intensite_valeurs is null or public.force_intensites_valides(intensite_mode, intensite_valeurs));

alter table public.workout_exercises
  add constraint workout_exercises_intensite_valeurs_series_check
  check (intensite_valeurs is null or cardinality(intensite_valeurs) in (1, sets));

alter table public.workout_exercises
  add constraint workout_exercises_charges_directes_check
  check (charges_directes_kg is null or public.force_charges_directes_valides(charges_directes_kg));

alter table public.workout_exercises
  add constraint workout_exercises_charges_directes_series_check
  check (charges_directes_kg is null or cardinality(charges_directes_kg) in (1, sets));

alter table public.workout_exercises
  add constraint workout_exercises_charge_unite_check
  check (charge_unite is null or charge_unite in ('totale', 'par_haltere'));

alter table public.workout_exercises
  add constraint workout_exercises_charges_directes_unite_check
  check (charges_directes_kg is null or charge_unite is not null);

alter table public.workout_exercises
  add constraint workout_exercises_type_charge_check
  check (type_charge is null or type_charge in ('poids_du_corps', 'lest', 'assistance'));

alter table public.workout_exercises
  add constraint workout_exercises_type_charge_pourcentage_check
  check (intensite_mode is distinct from 'pourcentage' or type_charge is null);

alter table public.workout_exercises
  add constraint workout_exercises_type_charge_sans_charge_check
  check (type_charge is distinct from 'poids_du_corps' or charges_directes_kg is null);

alter table public.workout_exercises
  add constraint workout_exercises_type_charge_unite_check
  check (type_charge is null or type_charge = 'poids_du_corps' or charge_unite is distinct from 'par_haltere');

alter table public.workout_exercises
  add constraint workout_exercises_rpe_cible_exclusif_check
  check (intensite_mode is null or recommended_rpe is null);

-- ── 3. LES TROIS FONCTIONS QUI CONNAISSENT LES COLONNES ─────────────────────
-- 3a. Enregistrement du constructeur.
CREATE OR REPLACE FUNCTION public.save_training_session_blocks(p_payload jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  c_uuid_re constant text := '^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$';

  v_session_id uuid;
  v_expected_updated_at timestamptz;
  v_current_updated_at timestamptz;
  v_new_updated_at timestamptz;
  v_blocks jsonb;
  v_patch jsonb;

  v_block jsonb;
  v_exercise jsonb;
  v_prescription jsonb;

  v_raw_block_id text;
  v_category text;
  v_raw_ex_id text;
  v_raw_presc_id text;

  v_legacy_seen boolean := false;
  v_temp_block_ids text[] := array[]::text[];
  v_temp_ex_ids text[] := array[]::text[];
  v_temp_presc_ids text[] := array[]::text[];

  v_incoming_block_uuids uuid[] := array[]::uuid[];
  v_incoming_ex_uuids uuid[] := array[]::uuid[];

  v_existing_block_uuids uuid[];
  v_existing_ex_uuids uuid[];

  v_kept_block_uuids uuid[] := array[]::uuid[];
  v_kept_ex_uuids uuid[] := array[]::uuid[];

  v_block_uuid uuid;
  v_ex_uuid uuid;
  v_block_pos int;
  v_ex_order int;

  v_block_map jsonb := '{}'::jsonb;
  v_ex_map jsonb := '{}'::jsonb;
  v_presc_map jsonb := '{}'::jsonb;

  -- Prescriptions CONSERVÉES pour le bloc cardio en cours de traitement.
  -- ⚠️ REMIS À VIDE À CHAQUE BLOC, et c'est ce qui borne la suppression : une
  -- liste cumulée sur toute la séance laisserait un bloc effacer les lignes
  -- d'un autre.
  v_kept_presc_uuids uuid[] := array[]::uuid[];
  v_presc_uuid uuid;
  v_incoming_presc_uuids uuid[];
  v_existing_presc_uuids uuid[];

  v_ex_ids_to_delete uuid[];
  v_detached_feedback_count int := 0;

  v_has_strength boolean := false;
  v_has_cardio boolean := false;
  v_derived_type text;
  v_column_type text;

  v_result_blocks jsonb;
  v_scheduled_date date;

  -- PORTÉE DE LA SAUVEGARDE — voir l'en-tête de la migration.
  v_scope text;
  v_existing_cardio_uuids uuid[];
  v_existing_strength_uuids uuid[];
  v_position_explicite boolean;
begin
  -- ── 0. Authentification : coach/admin uniquement ──────────────────────
  if not public.is_coach_or_admin() then
    raise exception 'NOT_AUTHORIZED' using errcode = '42501';
  end if;

  -- ── 1. Enveloppe ──────────────────────────────────────────────────────
  v_session_id := nullif(p_payload->>'session_id', '')::uuid;
  if v_session_id is null then
    raise exception 'INVALID_PAYLOAD: session_id manquant';
  end if;
  if (p_payload ? 'expected_updated_at') = false or (p_payload->>'expected_updated_at') is null then
    raise exception 'INVALID_PAYLOAD: expected_updated_at obligatoire';
  end if;
  v_expected_updated_at := (p_payload->>'expected_updated_at')::timestamptz;
  v_blocks := coalesce(p_payload->'blocks', '[]'::jsonb);
  if jsonb_typeof(v_blocks) <> 'array' then
    raise exception 'INVALID_PAYLOAD: blocks doit être un tableau';
  end if;
  v_patch := p_payload->'session_patch';

  -- ── 1bis. LA PORTÉE : 'all', 'cardio' ou 'strength' ───────────────────
  --
  -- ⚠️ C'EST LA GARANTIE CENTRALE DE CE CHANTIER. Un appel de portée 'cardio'
  -- ne peut PAS supprimer, modifier ni même déplacer une ligne de musculation :
  -- il ne lit les exercices que pour les compter, et ses suppressions sont
  -- bornées aux blocs `cardio` de la séance. Un appel de portée 'strength' est
  -- l'exact symétrique. 'all' (le défaut, donc le comportement inchangé de tous
  -- les appelants existants) remplace la séance entière, et c'est la seule
  -- portée qui en a le pouvoir.
  v_scope := coalesce(nullif(p_payload->>'scope', ''), 'all');
  if v_scope not in ('all', 'cardio', 'strength') then
    raise exception 'INVALID_SCOPE: %', v_scope;
  end if;
  -- Hors portée 'all', l'ordre des blocs de la séance n'est pas déductible du
  -- payload (il ne porte qu'une catégorie) : la position doit être FOURNIE.
  v_position_explicite := v_scope <> 'all';

  -- ── 2. Verrou de séance + appartenance ────────────────────────────────
  select ws.updated_at into v_current_updated_at
  from public.workout_sessions ws
  where ws.id = v_session_id
  for update;
  if not found then
    raise exception 'SESSION_NOT_FOUND_OR_FORBIDDEN';
  end if;

  -- ── 3. Optimistic lock (APRÈS le verrou, AVANT toute mutation) ────────
  if v_current_updated_at is distinct from v_expected_updated_at then
    raise exception 'STALE_TRAINING_SESSION';
  end if;

  -- ── 3bis. Validation STRICTE de session_patch (aucune mutation encore) ─
  if v_patch is not null then
    if jsonb_typeof(v_patch) <> 'object' then
      raise exception 'INVALID_SESSION_PATCH: doit être un objet';
    end if;
    if exists (
      select 1 from jsonb_object_keys(v_patch) k
      where k not in ('day','name','muscle_group','duration_minutes','warmup','coach_notes','banner_url','scheduled_date')
    ) then
      raise exception 'INVALID_SESSION_PATCH: clé non autorisée';
    end if;
  end if;

  -- ── 4. Validation STRICTE des ids + collecte ──────────────────────────
  for v_block in select * from jsonb_array_elements(v_blocks) loop
    v_raw_block_id := v_block->>'id';
    v_category := v_block->>'category';
    if v_category not in ('strength', 'cardio') then
      raise exception 'INVALID_BLOCK_CATEGORY: %', coalesce(v_category, '(null)');
    end if;
    -- ⚠️ UN BLOC HORS PORTÉE EST UN REFUS, PAS UNE TOLÉRANCE. Accepter un bloc
    -- de musculation dans un enregistrement cardio rouvrirait exactement le
    -- trou que la portée ferme.
    if v_scope <> 'all' and v_category <> v_scope then
      raise exception 'SCOPE_VIOLATION: bloc % refusé par la portée %', v_category, v_scope;
    end if;
    if v_category = 'strength' then v_has_strength := true; else v_has_cardio := true; end if;

    if v_position_explicite and (v_block ? 'position') = false then
      raise exception 'MISSING_BLOCK_POSITION: la portée % exige une position par bloc', v_scope;
    end if;

    if v_raw_block_id like 'legacy-strength:%' then
      if substring(v_raw_block_id from length('legacy-strength:') + 1) <> v_session_id::text then
        raise exception 'INVALID_LEGACY_BLOCK_ID: % (séance attendue %)', v_raw_block_id, v_session_id;
      end if;
      if v_category <> 'strength' then
        raise exception 'LEGACY_BLOCK_MUST_BE_STRENGTH: %', v_raw_block_id;
      end if;
      if v_legacy_seen then
        raise exception 'MULTIPLE_LEGACY_BLOCKS';
      end if;
      v_legacy_seen := true;
      if v_raw_block_id = any(v_temp_block_ids) then raise exception 'DUPLICATE_TEMP_BLOCK_ID: %', v_raw_block_id; end if;
      v_temp_block_ids := array_append(v_temp_block_ids, v_raw_block_id);
    elsif v_raw_block_id like 'new-block:%' then
      if substring(v_raw_block_id from length('new-block:') + 1) !~* c_uuid_re then
        raise exception 'INVALID_NEW_BLOCK_ID: %', v_raw_block_id;
      end if;
      if v_raw_block_id = any(v_temp_block_ids) then raise exception 'DUPLICATE_TEMP_BLOCK_ID: %', v_raw_block_id; end if;
      v_temp_block_ids := array_append(v_temp_block_ids, v_raw_block_id);
    elsif v_raw_block_id ~* c_uuid_re then
      v_incoming_block_uuids := array_append(v_incoming_block_uuids, v_raw_block_id::uuid);
    else
      raise exception 'UNRECOGNIZED_BLOCK_ID: %', coalesce(v_raw_block_id, '(null)');
    end if;

    -- ⚠️ LES PRESCRIPTIONS ONT MAINTENANT UNE IDENTITÉ, DONC UNE VALIDATION.
    -- Elles n'en avaient pas : la charge ne portait aucun `id`, et le moteur
    -- supprimait puis réinsérait tout le bloc. Même grammaire que les blocs et
    -- les exercices — UUID réel, ou `new-prescription:<uuid>`, et rien d'autre.
    -- L'APPARTENANCE, elle, se vérifie au moment de l'écriture (étape 6) :
    -- pour un bloc neuf, l'UUID du bloc n'existe pas encore ici.
    if v_category = 'cardio' then
      for v_prescription in select * from jsonb_array_elements(coalesce(v_block->'prescriptions', '[]'::jsonb)) loop
        v_raw_presc_id := v_prescription->>'id';
        if v_raw_presc_id is null then
          -- ⚠️ CHARGE D'UN CLIENT ANTÉRIEUR À CE LOT : aucune identité envoyée.
          -- Traitée comme une ligne NEUVE, jamais comme une erreur — sinon
          -- cette migration casserait toute version du client non encore
          -- déployée, et le déploiement progressif deviendrait impossible.
          continue;
        end if;
        if v_raw_presc_id ~* c_uuid_re then
          continue;
        end if;
        if v_raw_presc_id like 'new-prescription:%' then
          if substring(v_raw_presc_id from length('new-prescription:') + 1) !~* c_uuid_re then
            raise exception 'INVALID_NEW_PRESCRIPTION_ID: %', v_raw_presc_id;
          end if;
          if v_raw_presc_id = any(v_temp_presc_ids) then
            raise exception 'DUPLICATE_TEMP_PRESCRIPTION_ID: %', v_raw_presc_id;
          end if;
          v_temp_presc_ids := array_append(v_temp_presc_ids, v_raw_presc_id);
        else
          raise exception 'UNRECOGNIZED_PRESCRIPTION_ID: %', v_raw_presc_id;
        end if;
      end loop;
    end if;

    if v_category = 'strength' then
      for v_exercise in select * from jsonb_array_elements(coalesce(v_block->'exercises', '[]'::jsonb)) loop
        v_raw_ex_id := v_exercise->>'id';
        if v_raw_ex_id like 'new-exercise:%' then
          if substring(v_raw_ex_id from length('new-exercise:') + 1) !~* c_uuid_re then
            raise exception 'INVALID_NEW_EXERCISE_ID: %', v_raw_ex_id;
          end if;
          if v_raw_ex_id = any(v_temp_ex_ids) then raise exception 'DUPLICATE_TEMP_EXERCISE_ID: %', v_raw_ex_id; end if;
          v_temp_ex_ids := array_append(v_temp_ex_ids, v_raw_ex_id);
        elsif v_raw_ex_id ~* c_uuid_re then
          v_incoming_ex_uuids := array_append(v_incoming_ex_uuids, v_raw_ex_id::uuid);
        else
          raise exception 'UNRECOGNIZED_EXERCISE_ID: %', coalesce(v_raw_ex_id, '(null)');
        end if;
      end loop;
    end if;
  end loop;

  -- ── 5. Vérifier que tout UUID entrant appartient à CETTE séance ───────
  select coalesce(array_agg(id), array[]::uuid[]) into v_existing_block_uuids
  from public.training_blocks where session_id = v_session_id;
  select coalesce(array_agg(id), array[]::uuid[]) into v_existing_ex_uuids
  from public.workout_exercises where session_id = v_session_id;

  select coalesce(array_agg(id), array[]::uuid[]) into v_existing_cardio_uuids
  from public.training_blocks where session_id = v_session_id and block_type = 'cardio';
  select coalesce(array_agg(id), array[]::uuid[]) into v_existing_strength_uuids
  from public.training_blocks where session_id = v_session_id and block_type <> 'cardio';

  if exists (select 1 from unnest(v_incoming_block_uuids) x where x <> all(v_existing_block_uuids)) then
    raise exception 'FOREIGN_BLOCK_ID';
  end if;
  /*
   * ⚠️ UN BLOC EXISTANT NE CHANGE PAS DE CATÉGORIE DANS UN APPEL DE PORTÉE.
   * Sans ce contrôle, un enregistrement 'cardio' pouvait nommer l'UUID d'un bloc
   * de musculation : l'UPDATE aurait basculé son `block_type` à 'cardio' et
   * orphelinné ses exercices — une suppression de musculation déguisée en
   * modification.
   */
  if v_scope = 'cardio' and exists (
    select 1 from unnest(v_incoming_block_uuids) x where x <> all(v_existing_cardio_uuids)
  ) then
    raise exception 'SCOPE_VIOLATION: un bloc visé n''est pas un bloc cardio de cette séance';
  end if;
  if v_scope = 'strength' and exists (
    select 1 from unnest(v_incoming_block_uuids) x where x <> all(v_existing_strength_uuids)
  ) then
    raise exception 'SCOPE_VIOLATION: un bloc visé n''est pas un bloc de musculation de cette séance';
  end if;
  if exists (select 1 from unnest(v_incoming_ex_uuids) x where x <> all(v_existing_ex_uuids)) then
    raise exception 'FOREIGN_EXERCISE_ID';
  end if;

  -- ── 6. Appliquer les blocs (création/mise à jour) ─────────────────────
  --     position = index du tableau en portée 'all' (inchangé), valeur
  --     FOURNIE par l'appelant sinon (il est seul à connaître l'ordre complet
  --     de la séance, l'autre catégorie n'étant pas dans son payload).
  v_block_pos := 0;
  for v_block in select * from jsonb_array_elements(v_blocks) loop
    v_raw_block_id := v_block->>'id';
    v_category := v_block->>'category';
    if v_position_explicite then
      v_block_pos := (v_block->>'position')::int;
    end if;

    if v_raw_block_id ~* c_uuid_re then
      v_block_uuid := v_raw_block_id::uuid;
      update public.training_blocks set
        block_type = v_category,
        title = coalesce(v_block->>'title', ''),
        color_key = coalesce(v_block->>'color_key', 'gray'),
        position = v_block_pos,
        cardio_type = case when v_category = 'cardio' then v_block->>'cardio_type' else null end,
        machine_type = case when v_category = 'cardio' then v_block->>'machine_type' else null end,
        -- ⚠️ `sport` ET `rounds` NE SONT ÉCRITS QUE POUR UN BLOC CARDIO. Un bloc
        -- de musculation garde son `rounds` tel quel : la colonne existe depuis
        -- juillet 2026 pour les formats AMRAP/EMOM, et l'écraser à NULL depuis
        -- un enregistrement cardio détruirait une donnée que ce chantier ne
        -- touche pas.
        sport = case when v_category = 'cardio' then nullif(v_block->>'sport', '') else sport end,
        rounds = case when v_category = 'cardio' then (v_block->>'rounds')::int else rounds end,
        updated_at = now()
      where id = v_block_uuid and session_id = v_session_id;
    else
      insert into public.training_blocks (session_id, block_type, title, color_key, position, cardio_type, machine_type, sport, rounds)
      values (
        v_session_id,
        v_category,
        coalesce(v_block->>'title', ''),
        coalesce(v_block->>'color_key', 'gray'),
        v_block_pos,
        case when v_category = 'cardio' then v_block->>'cardio_type' else null end,
        case when v_category = 'cardio' then v_block->>'machine_type' else null end,
        case when v_category = 'cardio' then nullif(v_block->>'sport', '') else null end,
        case when v_category = 'cardio' then (v_block->>'rounds')::int else null end
      )
      returning id into v_block_uuid;
      v_block_map := v_block_map || jsonb_build_object(v_raw_block_id, v_block_uuid::text);
    end if;
    v_kept_block_uuids := array_append(v_kept_block_uuids, v_block_uuid);

    if v_category = 'strength' then
      v_ex_order := 0;
      for v_exercise in select * from jsonb_array_elements(coalesce(v_block->'exercises', '[]'::jsonb)) loop
        v_raw_ex_id := v_exercise->>'id';
        if v_raw_ex_id ~* c_uuid_re then
          v_ex_uuid := v_raw_ex_id::uuid;
          update public.workout_exercises set
            block_id = v_block_uuid,
            order_index = v_ex_order,
            name = coalesce(v_exercise->>'name', ''),
            sets = coalesce((v_exercise->>'sets')::int, 0),
            reps = coalesce(v_exercise->>'reps', ''),
            rest_seconds = coalesce((v_exercise->>'rest_seconds')::int, 0),
            tempo = coalesce(v_exercise->>'tempo', ''),
            recommended_load = coalesce(v_exercise->>'recommended_load', ''),
            -- RPE CIBLE (feat/student-previous-set-performance) : texte libre
            -- nullable, '' normalisé en NULL (aucune prescription).
            recommended_rpe = nullif(v_exercise->>'recommended_rpe', ''),
            -- PRESCRIPTION D'INTENSITÉ (lot R4) : clé `prescription_force`
            -- ABSENTE = colonnes conservées (client antérieur au lot R4, qui
            -- ne connaît pas ces champs et ne doit pas les effacer) ; `null`
            -- = prescription retirée ; objet = prescription posée.
            intensite_mode = case when v_exercise ? 'prescription_force'
              then nullif(v_exercise->'prescription_force'->>'mode', '') else intensite_mode end,
            intensite_reference = case when v_exercise ? 'prescription_force'
              then nullif(v_exercise->'prescription_force'->>'reference', '') else intensite_reference end,
            intensite_valeurs = case when v_exercise ? 'prescription_force'
              then public.force_tableau_numerique(v_exercise->'prescription_force'->'valeurs') else intensite_valeurs end,
            charges_directes_kg = case when v_exercise ? 'prescription_force'
              then public.force_tableau_numerique(v_exercise->'prescription_force'->'charges_directes_kg') else charges_directes_kg end,
            charge_unite = case when v_exercise ? 'prescription_force'
              then nullif(v_exercise->'prescription_force'->>'charge_unite', '') else charge_unite end,
            type_charge = case when v_exercise ? 'prescription_force'
              then nullif(v_exercise->'prescription_force'->>'type_charge', '') else type_charge end,
            video_url = coalesce(v_exercise->>'video_url', ''),
            notes = coalesce(v_exercise->>'notes', ''),
            muscle_group = v_exercise->>'muscle_group',
            exercise_library_id = nullif(v_exercise->>'exercise_library_id', '')::uuid,
            updated_at = now()
          where id = v_ex_uuid and session_id = v_session_id;
        else
          insert into public.workout_exercises (
            session_id, block_id, order_index, name, sets, reps, rest_seconds, tempo,
            recommended_load, recommended_rpe, video_url, notes, muscle_group, exercise_library_id,
            intensite_mode, intensite_reference, intensite_valeurs, charges_directes_kg, charge_unite, type_charge
          ) values (
            v_session_id, v_block_uuid, v_ex_order,
            coalesce(v_exercise->>'name', ''),
            coalesce((v_exercise->>'sets')::int, 0),
            coalesce(v_exercise->>'reps', ''),
            coalesce((v_exercise->>'rest_seconds')::int, 0),
            coalesce(v_exercise->>'tempo', ''),
            coalesce(v_exercise->>'recommended_load', ''),
            nullif(v_exercise->>'recommended_rpe', ''),
            coalesce(v_exercise->>'video_url', ''),
            coalesce(v_exercise->>'notes', ''),
            v_exercise->>'muscle_group',
            nullif(v_exercise->>'exercise_library_id', '')::uuid,
            nullif(v_exercise->'prescription_force'->>'mode', ''),
            nullif(v_exercise->'prescription_force'->>'reference', ''),
            public.force_tableau_numerique(v_exercise->'prescription_force'->'valeurs'),
            public.force_tableau_numerique(v_exercise->'prescription_force'->'charges_directes_kg'),
            nullif(v_exercise->'prescription_force'->>'charge_unite', ''),
            nullif(v_exercise->'prescription_force'->>'type_charge', '')
          ) returning id into v_ex_uuid;
          v_ex_map := v_ex_map || jsonb_build_object(v_raw_ex_id, v_ex_uuid::text);
        end if;
        v_kept_ex_uuids := array_append(v_kept_ex_uuids, v_ex_uuid);
        v_ex_order := v_ex_order + 1;
      end loop;
    else
      /*
       * ════════════════════════════════════════════════════════════════════
       * SYNCHRONISATION DIFFÉRENTIELLE DES PRESCRIPTIONS
       * ════════════════════════════════════════════════════════════════════
       * Avant : `delete from training_prescriptions where block_id = …` suivi
       * de la réinsertion de toute la liste. Les lignes étaient donc DÉTRUITES
       * et RECRÉÉES à chaque enregistrement de la séance, même sans aucune
       * modification : leurs `id` changeaient, leur `created_at` était perdu,
       * et tout ce qui pointait vers elles se détachait. C'est le mécanisme
       * qui a produit les 228 retours d'exercice orphelins relevés en
       * production — ce lot ne les répare pas, il ferme la cause.
       *
       * Désormais, le même traitement que les blocs et les exercices :
       *   · UUID réel → la ligne EXISTE : mise à jour EN PLACE, id conservé ;
       *   · autre id  → ligne NEUVE : insertion, et l'identifiant réel est
       *                 rendu au client dans `id_mapping.prescriptions` ;
       *   · absente de la liste du bloc → retirée par le coach : supprimée,
       *     et UNIQUEMENT elle.
       *
       * ⚠️ LA MISE À JOUR EST CONDITIONNELLE, ET CE N'EST PAS UNE MICRO-
       * OPTIMISATION. Le `where … is distinct from …` compare l'ancienne ligne
       * à la nouvelle : sans lui, le déclencheur `set_updated_at` bougerait
       * `updated_at` à chaque enregistrement de la séance, y compris quand
       * rien n'a changé dans le segment. `updated_at` doit dire « cette
       * prescription a été modifiée », pas « la séance a été enregistrée ».
       *
       * ⚠️ `block_id` ET `exercise_id` NE SONT JAMAIS DANS LE `SET`. Une
       * prescription ne change pas de parent : elle serait déplacée dans un
       * autre bloc, en silence. Le rattachement est posé à l'insertion et ne
       * bouge plus. `created_at` n'y figure pas davantage — c'est un
       * horodatage métier, et le perdre était le défaut corrigé ici.
       *
       * ⚠️ LES 28 COLONNES DU `SET`, DU `ROW(…)` ET DE L'`INSERT` SONT LA MÊME
       * LISTE, dérivée de l'INSERT d'origine. `target_zone` et
       * `target_power_percentage` y figurent : elles ont été ajoutées au moteur
       * après la migration 20260722120000, et une liste recopiée à la main les
       * aurait oubliées — donc jamais mises à jour, en silence.
       */
      /*
       * ⚠️ L'APPARTENANCE EST VÉRIFIÉE UNE FOIS PAR BLOC, PAS UNE FOIS PAR
       * LIGNE — et c'est une mesure, pas une élégance. La première version
       * posait un `exists (…)` par prescription : chacun est une instruction
       * SQL distincte, qui paie son évaluation de politique RLS. Sur le pire
       * cas du banc (91 séances, ~54 prescriptions), cela coûtait environ
       * 1,5 s et faisait passer l'appel de ~5,5 s à ~7,2 s, pour un plafond
       * `statement_timeout` de 8 s : la marge tombait à 366 ms.
       *
       * Deux instructions par bloc cardio suffisent, et c'est exactement le
       * motif que le moteur applique déjà aux blocs et aux exercices à
       * l'étape 5 (`array_agg` puis `unnest … <> all(…)`).
       */
      select coalesce(array_agg((p->>'id')::uuid), array[]::uuid[])
        into v_incoming_presc_uuids
        from jsonb_array_elements(coalesce(v_block->'prescriptions', '[]'::jsonb)) p
       where p->>'id' is not null and p->>'id' ~* c_uuid_re;

      if array_length(v_incoming_presc_uuids, 1) is not null then
        select coalesce(array_agg(id), array[]::uuid[]) into v_existing_presc_uuids
          from public.training_prescriptions where block_id = v_block_uuid;
        /*
         * Un UUID entrant qui n'est pas une prescription de CE bloc est refusé.
         * Se contenter de « elle appartient à cette séance » laisserait une
         * charge mal formée réécrire la prescription d'un bloc voisin — et
         * comme `block_id` n'est pas modifiable, la ligne resterait sur son
         * bloc d'origine avec le contenu d'un autre, puis disparaîtrait au
         * bornage de son vrai bloc. Symétrique de `FOREIGN_BLOCK_ID` et
         * `FOREIGN_EXERCISE_ID`.
         */
        if exists (
          select 1 from unnest(v_incoming_presc_uuids) x
           where x <> all(v_existing_presc_uuids)
        ) then
          raise exception 'FOREIGN_PRESCRIPTION_ID: %',
            (select x::text from unnest(v_incoming_presc_uuids) x
              where x <> all(v_existing_presc_uuids) limit 1);
        end if;
      end if;

      v_kept_presc_uuids := array[]::uuid[];
      v_ex_order := 0;
      for v_prescription in select * from jsonb_array_elements(coalesce(v_block->'prescriptions', '[]'::jsonb)) loop
        v_raw_presc_id := v_prescription->>'id';

        if v_raw_presc_id is not null and v_raw_presc_id ~* c_uuid_re then
          v_presc_uuid := v_raw_presc_id::uuid;

          -- L'appartenance a déjà été prouvée pour tout le bloc, juste avant
          -- la boucle : inutile de la redemander ligne par ligne.
          /*
           * ⚠️ UNE CLÉ ABSENTE DE LA CHARGE NE TOUCHE PAS SA COLONNE, et c'est
           * la différence entre « mettre à jour » et « remplacer ». Écrire
           * `colonne = (v_prescription->>'clé')::type` sans garde met la
           * colonne à NULL dès que la clé manque : une charge partielle
           * EFFACERAIT en silence tout ce qu'elle ne mentionne pas.
           *
           * Le `case when v_prescription ? 'clé'` distingue les deux cas que le
           * JSON confond autrement :
           *   · clé ABSENTE          → la valeur en base est conservée ;
           *   · clé présente à null  → la valeur est effacée, comme demandé.
           *
           * C'est exactement le contrat de `session_patch`, déjà en place dans
           * ce moteur pour les métadonnées de séance — on l'étend aux
           * prescriptions plutôt que d'inventer une seconde règle.
           *
           * ⚠️ `set_number`, `position` et `set_type` restent INCONDITIONNELS :
           * ils ne viennent pas de la charge. Les deux premiers sont dérivés du
           * rang dans la liste — c'est ce qui fait qu'un réordonnancement
           * s'écrit — et le troisième est une constante du modèle cardio.
           *
           * ⚠️ J'AI ESSAYÉ UN CHEMIN RAPIDE, ET LA MESURE L'A REFUSÉ. La garde
           * se paie deux fois par colonne (dans le `set` et dans le
           * `row(…) is distinct from row(…)`), soit 50 opérations jsonb par
           * prescription. J'ai donc ajouté un branchement `v_prescription ?&
           * array[…25 clés…]` prenant un `update` sans garde quand la charge est
           * exhaustive — ce que `serializeBlock` garantit. Mesuré sur le banc,
           * pire cas, trois passages :
           *
           *   garde partout ...... 7 316 · 7 374 · 7 707 ms
           *   avec chemin rapide . 7 197 · 8 592 · 7 505 ms
           *
           * Aucun gain : l'écart est dans le bruit de la machine. Le
           * branchement dupliquait une liste de 28 colonnes pour rien, et une
           * liste dupliquée est une liste qui finit par diverger. Retiré.
           *
           * Le coût réel du diff est ailleurs et il est mesuré — voir la note
           * sur la marge au `statement_timeout`, plus bas dans cet en-tête.
           */
          update public.training_prescriptions set
            set_number = v_ex_order,
            set_type = 'normal',
            segment_type =
              case when v_prescription ? 'segment_type' then coalesce(v_prescription->>'segment_type', 'single') else segment_type end,
            title =
              case when v_prescription ? 'title' then nullif(v_prescription->>'title', '') else title end,
            position = v_ex_order,
            repetitions =
              case when v_prescription ? 'repetitions' then (v_prescription->>'repetitions')::int else repetitions end,
            work_duration_seconds =
              case when v_prescription ? 'work_duration_seconds' then (v_prescription->>'work_duration_seconds')::int else work_duration_seconds end,
            distance_meters =
              case when v_prescription ? 'distance_meters' then (v_prescription->>'distance_meters')::numeric else distance_meters end,
            elevation_gain_meters =
              case when v_prescription ? 'elevation_gain_meters' then (v_prescription->>'elevation_gain_meters')::numeric else elevation_gain_meters end,
            incline_percentage =
              case when v_prescription ? 'incline_percentage' then (v_prescription->>'incline_percentage')::numeric else incline_percentage end,
            recovery_duration_seconds =
              case when v_prescription ? 'recovery_duration_seconds' then (v_prescription->>'recovery_duration_seconds')::int else recovery_duration_seconds end,
            recovery_distance_meters =
              case when v_prescription ? 'recovery_distance_meters' then (v_prescription->>'recovery_distance_meters')::numeric else recovery_distance_meters end,
            intensity_target_type =
              case when v_prescription ? 'intensity_target_type' then coalesce(v_prescription->>'intensity_target_type', 'free') else intensity_target_type end,
            target_vma_percentage =
              case when v_prescription ? 'target_vma_percentage' then (v_prescription->>'target_vma_percentage')::numeric else target_vma_percentage end,
            target_speed_kmh =
              case when v_prescription ? 'target_speed_kmh' then (v_prescription->>'target_speed_kmh')::numeric else target_speed_kmh end,
            target_pace_seconds_per_km =
              case when v_prescription ? 'target_pace_seconds_per_km' then (v_prescription->>'target_pace_seconds_per_km')::int else target_pace_seconds_per_km end,
            target_hr_percentage =
              case when v_prescription ? 'target_hr_percentage' then (v_prescription->>'target_hr_percentage')::numeric else target_hr_percentage end,
            target_hr_zone =
              case when v_prescription ? 'target_hr_zone' then nullif(v_prescription->>'target_hr_zone', '') else target_hr_zone end,
            target_power_watts =
              case when v_prescription ? 'target_power_watts' then (v_prescription->>'target_power_watts')::numeric else target_power_watts end,
            target_cadence =
              case when v_prescription ? 'target_cadence' then (v_prescription->>'target_cadence')::numeric else target_cadence end,
            intensity_min =
              case when v_prescription ? 'intensity_min' then (v_prescription->>'intensity_min')::numeric else intensity_min end,
            intensity_max =
              case when v_prescription ? 'intensity_max' then (v_prescription->>'intensity_max')::numeric else intensity_max end,
            target_zone =
              case when v_prescription ? 'target_zone' then (v_prescription->>'target_zone')::smallint else target_zone end,
            target_power_percentage =
              case when v_prescription ? 'target_power_percentage' then (v_prescription->>'target_power_percentage')::numeric else target_power_percentage end,
            surface =
              case when v_prescription ? 'surface' then nullif(v_prescription->>'surface', '') else surface end,
            terrain =
              case when v_prescription ? 'terrain' then nullif(v_prescription->>'terrain', '') else terrain end,
            equipment_type =
              case when v_prescription ? 'equipment_type' then nullif(v_prescription->>'equipment_type', '') else equipment_type end,
            coach_notes =
              case when v_prescription ? 'coach_notes' then coalesce(v_prescription->>'coach_notes', '') else coach_notes end
          where id = v_presc_uuid
            and row(
              set_number,
              set_type,
              segment_type,
              title,
              position,
              repetitions,
              work_duration_seconds,
              distance_meters,
              elevation_gain_meters,
              incline_percentage,
              recovery_duration_seconds,
              recovery_distance_meters,
              intensity_target_type,
              target_vma_percentage,
              target_speed_kmh,
              target_pace_seconds_per_km,
              target_hr_percentage,
              target_hr_zone,
              target_power_watts,
              target_cadence,
              intensity_min,
              intensity_max,
              target_zone,
              target_power_percentage,
              surface,
              terrain,
              equipment_type,
              coach_notes
            ) is distinct from row(
              v_ex_order,
              'normal',
              case when v_prescription ? 'segment_type' then coalesce(v_prescription->>'segment_type', 'single') else segment_type end,
              case when v_prescription ? 'title' then nullif(v_prescription->>'title', '') else title end,
              v_ex_order,
              case when v_prescription ? 'repetitions' then (v_prescription->>'repetitions')::int else repetitions end,
              case when v_prescription ? 'work_duration_seconds' then (v_prescription->>'work_duration_seconds')::int else work_duration_seconds end,
              case when v_prescription ? 'distance_meters' then (v_prescription->>'distance_meters')::numeric else distance_meters end,
              case when v_prescription ? 'elevation_gain_meters' then (v_prescription->>'elevation_gain_meters')::numeric else elevation_gain_meters end,
              case when v_prescription ? 'incline_percentage' then (v_prescription->>'incline_percentage')::numeric else incline_percentage end,
              case when v_prescription ? 'recovery_duration_seconds' then (v_prescription->>'recovery_duration_seconds')::int else recovery_duration_seconds end,
              case when v_prescription ? 'recovery_distance_meters' then (v_prescription->>'recovery_distance_meters')::numeric else recovery_distance_meters end,
              case when v_prescription ? 'intensity_target_type' then coalesce(v_prescription->>'intensity_target_type', 'free') else intensity_target_type end,
              case when v_prescription ? 'target_vma_percentage' then (v_prescription->>'target_vma_percentage')::numeric else target_vma_percentage end,
              case when v_prescription ? 'target_speed_kmh' then (v_prescription->>'target_speed_kmh')::numeric else target_speed_kmh end,
              case when v_prescription ? 'target_pace_seconds_per_km' then (v_prescription->>'target_pace_seconds_per_km')::int else target_pace_seconds_per_km end,
              case when v_prescription ? 'target_hr_percentage' then (v_prescription->>'target_hr_percentage')::numeric else target_hr_percentage end,
              case when v_prescription ? 'target_hr_zone' then nullif(v_prescription->>'target_hr_zone', '') else target_hr_zone end,
              case when v_prescription ? 'target_power_watts' then (v_prescription->>'target_power_watts')::numeric else target_power_watts end,
              case when v_prescription ? 'target_cadence' then (v_prescription->>'target_cadence')::numeric else target_cadence end,
              case when v_prescription ? 'intensity_min' then (v_prescription->>'intensity_min')::numeric else intensity_min end,
              case when v_prescription ? 'intensity_max' then (v_prescription->>'intensity_max')::numeric else intensity_max end,
              case when v_prescription ? 'target_zone' then (v_prescription->>'target_zone')::smallint else target_zone end,
              case when v_prescription ? 'target_power_percentage' then (v_prescription->>'target_power_percentage')::numeric else target_power_percentage end,
              case when v_prescription ? 'surface' then nullif(v_prescription->>'surface', '') else surface end,
              case when v_prescription ? 'terrain' then nullif(v_prescription->>'terrain', '') else terrain end,
              case when v_prescription ? 'equipment_type' then nullif(v_prescription->>'equipment_type', '') else equipment_type end,
              case when v_prescription ? 'coach_notes' then coalesce(v_prescription->>'coach_notes', '') else coach_notes end
            );
        else
          insert into public.training_prescriptions (
                    block_id, exercise_id, set_number, set_type, segment_type, title, position,
          repetitions, work_duration_seconds, distance_meters, elevation_gain_meters, incline_percentage,
          recovery_duration_seconds, recovery_distance_meters, intensity_target_type,
          target_vma_percentage, target_speed_kmh, target_pace_seconds_per_km, target_hr_percentage,
          target_hr_zone, target_power_watts, target_cadence, intensity_min, intensity_max,
          target_zone, target_power_percentage,
          surface, terrain, equipment_type, coach_notes

          ) values (

          v_block_uuid, null, v_ex_order, 'normal',
          coalesce(v_prescription->>'segment_type', 'single'),
          nullif(v_prescription->>'title', ''), v_ex_order,
          (v_prescription->>'repetitions')::int,
          (v_prescription->>'work_duration_seconds')::int,
          (v_prescription->>'distance_meters')::numeric,
          (v_prescription->>'elevation_gain_meters')::numeric,
          (v_prescription->>'incline_percentage')::numeric,
          (v_prescription->>'recovery_duration_seconds')::int,
          (v_prescription->>'recovery_distance_meters')::numeric,
          coalesce(v_prescription->>'intensity_target_type', 'free'),
          (v_prescription->>'target_vma_percentage')::numeric,
          (v_prescription->>'target_speed_kmh')::numeric,
          (v_prescription->>'target_pace_seconds_per_km')::int,
          (v_prescription->>'target_hr_percentage')::numeric,
          nullif(v_prescription->>'target_hr_zone', ''),
          (v_prescription->>'target_power_watts')::numeric,
          (v_prescription->>'target_cadence')::numeric,
          (v_prescription->>'intensity_min')::numeric,
          (v_prescription->>'intensity_max')::numeric,
          (v_prescription->>'target_zone')::smallint,
          (v_prescription->>'target_power_percentage')::numeric,
          nullif(v_prescription->>'surface', ''),
          nullif(v_prescription->>'terrain', ''),
          nullif(v_prescription->>'equipment_type', ''),
          coalesce(v_prescription->>'coach_notes', '')
          ) returning id into v_presc_uuid;
          if v_raw_presc_id is not null then
            v_presc_map := v_presc_map || jsonb_build_object(v_raw_presc_id, v_presc_uuid::text);
          end if;
        end if;

        v_kept_presc_uuids := array_append(v_kept_presc_uuids, v_presc_uuid);
        v_ex_order := v_ex_order + 1;
      end loop;

      /*
       * Suppression BORNÉE À CE BLOC — seules les lignes que le coach a
       * retirées de la liste disparaissent.
       *
       * ⚠️ LA LISTE D'UN BLOC EST EXHAUSTIVE, et c'est ce qui autorise cette
       * suppression. Contrairement aux séances d'une programmation — où
       * « absente de la charge » signifie « inchangée » — l'éditeur détient le
       * bloc ENTIER : une prescription qui n'y figure plus a bien été retirée.
       * Le bornage à `block_id = v_block_uuid` préserve de surcroît
       * l'isolation de portée (`SaveScope`) : un enregistrement `strength` ne
       * touche aucun bloc cardio, puisqu'aucun bloc cardio n'entre dans cette
       * boucle.
       */
      delete from public.training_prescriptions
       where block_id = v_block_uuid
         and id <> all(v_kept_presc_uuids);
    end if;    v_block_pos := v_block_pos + 1;
  end loop;

  -- ── 7. Suppressions TARDIVES, STRICTEMENT BORNÉES À LA PORTÉE ─────────
  --
  -- ⚠️ EN PORTÉE 'cardio', AUCUN EXERCICE N'EST MÊME REGARDÉ. `v_ex_ids_to_delete`
  -- reste vide, le DELETE sur `workout_exercises` n'est pas exécuté, et la
  -- suppression de blocs est filtrée sur `block_type = 'cardio'`. C'est la
  -- raison d'être de cette portée : un enregistrement cardio N'A PAS le pouvoir
  -- de supprimer de la musculation, indépendamment de ce que le client envoie.
  if v_scope = 'cardio' then
    v_ex_ids_to_delete := array[]::uuid[];
  else
    select coalesce(array_agg(id), array[]::uuid[]) into v_ex_ids_to_delete
    from public.workout_exercises
    where session_id = v_session_id and id <> all(v_kept_ex_uuids);
  end if;

  select count(*) into v_detached_feedback_count
  from public.exercise_feedback
  where exercise_id = any(v_ex_ids_to_delete);

  if array_length(v_ex_ids_to_delete, 1) is not null then
    delete from public.workout_exercises where id = any(v_ex_ids_to_delete);
  end if;

  if v_scope = 'all' then
    delete from public.training_blocks
    where session_id = v_session_id and id <> all(v_kept_block_uuids);
  elsif v_scope = 'cardio' then
    delete from public.training_blocks
    where session_id = v_session_id and block_type = 'cardio' and id <> all(v_kept_block_uuids);
  else
    delete from public.training_blocks
    where session_id = v_session_id and block_type <> 'cardio' and id <> all(v_kept_block_uuids);
  end if;

  -- ── 8. session_type dérivé + UPDATE FINAL unique (métadonnées incluses) ─
  --
  -- ⚠️ DÉRIVÉ DE LA SÉANCE TELLE QU'ELLE EST MAINTENANT, PAS DU PAYLOAD. En
  -- portée 'cardio', le payload ne contient aucun bloc de musculation : dériver
  -- le type depuis lui aurait transformé une séance MIXTE en séance « cardio »
  -- à chaque modification d'un bloc cardio — un mensonge sur une séance dont la
  -- musculation est toujours là.
  select
    bool_or(block_type <> 'cardio'),
    bool_or(block_type = 'cardio')
  into v_has_strength, v_has_cardio
  from public.training_blocks where session_id = v_session_id;
  v_has_strength := coalesce(v_has_strength, false);
  v_has_cardio := coalesce(v_has_cardio, false);

  v_derived_type := case
    when not v_has_strength and not v_has_cardio then 'rest'
    when v_has_strength and v_has_cardio then 'mixed'
    when v_has_strength then 'strength'
    else 'cardio'
  end;
  v_column_type := case when v_derived_type = 'rest' then 'strength' else v_derived_type end;

  update public.workout_sessions
    set session_type = v_column_type,
        is_rest_day = (v_derived_type = 'rest'),
        day = case when v_patch ? 'day' then coalesce(v_patch->>'day', day) else day end,
        name = case when v_patch ? 'name' then coalesce(v_patch->>'name', '') else name end,
        muscle_group = case when v_patch ? 'muscle_group' then coalesce(v_patch->>'muscle_group', '') else muscle_group end,
        duration_minutes = case when v_patch ? 'duration_minutes' then (v_patch->>'duration_minutes')::int else duration_minutes end,
        warmup = case when v_patch ? 'warmup' then coalesce(v_patch->>'warmup', '') else warmup end,
        coach_notes = case when v_patch ? 'coach_notes' then coalesce(v_patch->>'coach_notes', '') else coach_notes end,
        banner_url = case when v_patch ? 'banner_url' then nullif(v_patch->>'banner_url', '') else banner_url end,
        -- ⚠️ LA DATE N'EST TOUCHÉE QUE SI LA CLÉ EST PRÉSENTE. Une séance non
        -- datée (`scheduled_date` NULL) garde son calcul historique ; un patch
        -- qui ne parle pas de date ne peut pas la faire disparaître.
        scheduled_date = case when v_patch ? 'scheduled_date' then nullif(v_patch->>'scheduled_date', '')::date else scheduled_date end,
        updated_at = now()
    where id = v_session_id
    returning updated_at into v_new_updated_at;

  -- ── 9. Modèle canonique retourné (recomposé depuis la base) ──────────
  select coalesce(jsonb_agg(blk order by blk_position), '[]'::jsonb) into v_result_blocks
  from (
    select
      tb.position as blk_position,
      jsonb_build_object(
        'id', tb.id,
        'sessionId', tb.session_id,
        'category', case when tb.block_type = 'cardio' then 'cardio' else 'strength' end,
        'position', tb.position,
        'title', case when tb.title = '' then null else tb.title end,
        'colorKey', tb.color_key,
        'cardioType', tb.cardio_type,
        'sport', tb.sport,
        'rounds', tb.rounds,
        'machineType', tb.machine_type,
        'exercises', case when tb.block_type = 'cardio' then '[]'::jsonb else coalesce((
          select jsonb_agg(jsonb_build_object(
            'id', we.id, 'order', we.order_index, 'name', we.name, 'sets', we.sets, 'reps', we.reps,
            'restSeconds', we.rest_seconds, 'tempo', we.tempo, 'recommendedLoad', we.recommended_load,
            'recommendedRpe', we.recommended_rpe,
            'videoUrl', we.video_url, 'notes', we.notes, 'muscleGroup', we.muscle_group,
            'libraryExerciseId', we.exercise_library_id
          ) order by we.order_index)
          from public.workout_exercises we where we.block_id = tb.id
        ), '[]'::jsonb) end,
        'prescriptions', case when tb.block_type <> 'cardio' then '[]'::jsonb else coalesce((
          select jsonb_agg(jsonb_build_object(
            'id', tp.id, 'order', tp.position, 'segmentType', tp.segment_type, 'title', tp.title
          ) order by tp.position)
          from public.training_prescriptions tp where tp.block_id = tb.id
        ), '[]'::jsonb) end
      ) as blk
    from public.training_blocks tb
    where tb.session_id = v_session_id
  ) s;

  select ws.scheduled_date into v_scheduled_date from public.workout_sessions ws where ws.id = v_session_id;

  return jsonb_build_object(
    'session_id', v_session_id,
    'updated_at', v_new_updated_at,
    'scheduled_date', v_scheduled_date,
    'session_type', v_derived_type,
    'blocks', v_result_blocks,
    'id_mapping', jsonb_build_object('blocks', v_block_map, 'exercises', v_ex_map, 'prescriptions', v_presc_map),
    'warnings', jsonb_build_object('detached_exercise_feedback_count', v_detached_feedback_count)
  );
end;
$function$;

-- 3b. Copie individuelle et achat.
CREATE OR REPLACE FUNCTION public.provision_program_copy(p_program_id uuid, p_student_id uuid, p_checkout_session_id text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_role text;
  v_source public.programs%rowtype;
  v_copy_id uuid;
  v_week record;
  v_new_week_id uuid;
  v_session record;
  v_new_session_id uuid;
  v_block record;
  v_new_block_id uuid;
  v_exercise public.workout_exercises%rowtype;
  v_new_exercise_id uuid;
  v_prescription public.training_prescriptions%rowtype;
  v_child public.training_prescriptions%rowtype;
  v_new_prescription_id uuid;
begin
  -- ── AUTORISATION (P13-B/5, 11/10/2026) ──────────────────────────────────
  -- L'ancienne garde lisait `profiles.role in ('service','admin','coach')`.
  -- Elle était juste avant P13-B — `coach` y désignait un staff forcément
  -- global. Depuis P13-B, `profiles.role` vaut 'coach' pour TOUT le staff non
  -- administrateur, collaborateurs compris : la garde laissait donc un
  -- collaborateur SANS permission ni affectation créer un programme et une
  -- affectation pour n'importe quel élève, hors RLS (cette fonction est
  -- SECURITY DEFINER). Mesuré sur PostgreSQL 16 local : élèves visibles 0,
  -- programmes visibles 0, catégories {} — et la copie créée quand même.
  --
  -- Quatre chemins, dans cet ordre, et rien d'autre :
  --   1. `service_role` — webhook Stripe et cron. Inchangé.
  --   2. l'ADMINISTRATEUR RÉEL, par `public.is_admin()` (profiles.role =
  --      'admin'), et non par l'étiquette `coaches.role` ni par le simple
  --      fait d'être 'coach'.
  --   3. tout autre appelant doit avoir l'élève dans
  --      `public.student_ids_entrainement_ecriture()` — l'intersection de sa
  --      PORTÉE et de la catégorie `entrainement` au niveau `ecriture`. Pour
  --      un coach autonome c'est l'ensemble de SES élèves ; pour un
  --      collaborateur, l'affectation explicite ET la permission, les deux
  --      étant nécessaires puisque l'ensemble est construit par leur
  --      intersection (migration 20261011090000).
  --   4. tout le reste est refusé.
  --
  -- FAIL-CLOSED SUR LES NULL. `x in (select …)` vaut NULL — et non false —
  -- quand `x` est NULL : un `elsif NULL then` ne prend pas la branche, mais
  -- on ne s'en remet pas à cette subtilité. `p_student_id is null` est refusé
  -- explicitement AVANT, et le test d'appartenance est enveloppé dans
  -- `coalesce(…, false)`. Un identifiant inconnu n'appartient à aucun
  -- ensemble : il tombe dans le même refus.
  v_role := coalesce(public.staff_role(), 'inconnu');
  if coalesce(auth.role(), '') = 'service_role' then
    null;
  elsif auth.uid() is null then
    raise exception 'provision_program_copy : accès refusé' using errcode = 'insufficient_privilege';
  elsif coalesce(public.is_admin(), false) then
    null;
  elsif p_student_id is null then
    raise exception 'provision_program_copy : accès refusé' using errcode = 'insufficient_privilege';
  elsif coalesce(
          p_student_id in (select public.student_ids_entrainement_ecriture()),
          false
        ) then
    null;
  else
    raise exception 'provision_program_copy : accès refusé' using errcode = 'insufficient_privilege';
  end if;


  -- Sérialisation des appels concurrents pour ce couple (élève, source).
  perform pg_advisory_xact_lock(hashtext(p_student_id::text || '/' || p_program_id::text));

  select * into v_source from public.programs where id = p_program_id;
  if not found then
    return null;
  end if;

  if v_source.owner_student_id = p_student_id then
    v_copy_id := v_source.id;
  end if;

  if v_copy_id is null and p_checkout_session_id is not null then
    select id into v_copy_id from public.programs
     where source_checkout_session_id = p_checkout_session_id;
  end if;

  if v_copy_id is null and p_checkout_session_id is null then
    select id into v_copy_id from public.programs
     where owner_student_id = p_student_id and source_template_id = p_program_id
     limit 1;
  end if;

  if v_copy_id is null then
    insert into public.programs (
      coach_id, name, goal, level, duration_weeks, description, status,
      program_type, banner_url, program_mode, group_start_date,
      is_public, public_subscription_template_id,
      owner_student_id, source_template_id, source_checkout_session_id
    )
    values (
      v_source.coach_id, v_source.name, v_source.goal, v_source.level,
      v_source.duration_weeks, v_source.description, v_source.status,
      v_source.program_type, v_source.banner_url, 'individuel', null,
      false, null,
      p_student_id, p_program_id, p_checkout_session_id
    )
    returning id into v_copy_id;

    for v_week in select * from public.program_weeks where program_id = p_program_id order by week_number loop
      insert into public.program_weeks (program_id, week_number)
      values (v_copy_id, v_week.week_number)
      returning id into v_new_week_id;

      for v_session in select * from public.workout_sessions
                        where program_week_id = v_week.id order by day loop
        insert into public.workout_sessions (
          program_id, program_week_id, day, is_rest_day, name, muscle_group,
          duration_minutes, warmup, coach_notes, session_type, banner_url
        ) values (
          v_copy_id, v_new_week_id, v_session.day, v_session.is_rest_day,
          v_session.name, v_session.muscle_group, v_session.duration_minutes,
          v_session.warmup, v_session.coach_notes, v_session.session_type,
          v_session.banner_url
        ) returning id into v_new_session_id;

        for v_block in select * from public.training_blocks
                        where session_id = v_session.id order by position loop
          insert into public.training_blocks (
            session_id, block_type, title, description, scoring_type,
            color_key, rounds, time_cap_seconds, duration_seconds,
            work_seconds, rest_seconds, rest_between_rounds_seconds,
            emom_minutes, position, media_path, cardio_type, machine_type
          ) values (
            v_new_session_id, v_block.block_type, v_block.title,
            v_block.description, v_block.scoring_type, v_block.color_key,
            v_block.rounds, v_block.time_cap_seconds, v_block.duration_seconds,
            v_block.work_seconds, v_block.rest_seconds,
            v_block.rest_between_rounds_seconds, v_block.emom_minutes,
            v_block.position, v_block.media_path, v_block.cardio_type,
            v_block.machine_type
          ) returning id into v_new_block_id;

          -- Exercices : copie LIGNE À LIGNE (le mapping id source → id copie
          -- est indispensable pour rattacher leurs prescriptions).
          -- recommended_rpe ajouté (migration 20260803190000) : la liste de
          -- colonnes est EXPLICITE — sans cet ajout, copies individuelles et
          -- achats perdraient la prescription RPE.
          for v_exercise in select * from public.workout_exercises we
                             where we.block_id = v_block.id order by we.order_index loop
            insert into public.workout_exercises (
              session_id, block_id, order_index, name, sets, reps, rest_seconds,
              tempo, recommended_load, recommended_rpe, video_url, notes, muscle_group,
              exercise_library_id, superset_label,
              -- Prescription d'intensité (lot R4) : sans ces colonnes, une
              -- copie individuelle ou un achat perdrait la prescription.
              intensite_mode, intensite_reference, intensite_valeurs,
              charges_directes_kg, charge_unite, type_charge
            ) values (
              v_new_session_id, v_new_block_id, v_exercise.order_index, v_exercise.name,
              v_exercise.sets, v_exercise.reps, v_exercise.rest_seconds,
              v_exercise.tempo, v_exercise.recommended_load, v_exercise.recommended_rpe,
              v_exercise.video_url, v_exercise.notes, v_exercise.muscle_group,
              v_exercise.exercise_library_id, v_exercise.superset_label,
              v_exercise.intensite_mode, v_exercise.intensite_reference, v_exercise.intensite_valeurs,
              v_exercise.charges_directes_kg, v_exercise.charge_unite, v_exercise.type_charge
            ) returning id into v_new_exercise_id;

            -- Prescriptions PAR EXERCICE : parents puis enfants, ordre
            -- conservé, rattachées aux NOUVEAUX identifiants.
            for v_prescription in select * from public.training_prescriptions tp
                                   where tp.exercise_id = v_exercise.id
                                     and tp.parent_prescription_id is null
                                   order by tp.position, tp.set_number loop
              v_new_prescription_id := gen_random_uuid();
              declare
                v_source_prescription_id uuid := v_prescription.id;
              begin
                v_prescription.id := v_new_prescription_id;
                v_prescription.exercise_id := v_new_exercise_id;
                v_prescription.block_id := null;
                v_prescription.parent_prescription_id := null;
                v_prescription.created_at := now();
                v_prescription.updated_at := now();
                insert into public.training_prescriptions values (v_prescription.*);

                for v_child in select * from public.training_prescriptions c
                                where c.parent_prescription_id = v_source_prescription_id
                                order by c.position, c.set_number loop
                  v_child.id := gen_random_uuid();
                  v_child.exercise_id := v_new_exercise_id;
                  v_child.block_id := null;
                  v_child.parent_prescription_id := v_new_prescription_id;
                  v_child.created_at := now();
                  v_child.updated_at := now();
                  insert into public.training_prescriptions values (v_child.*);
                end loop;
              end;
            end loop;
          end loop;

          -- Prescriptions PAR BLOC (segments cardio) : parents (segments
          -- simples et repeat_group) puis leurs enfants, rattachés aux
          -- NOUVEAUX identifiants — jamais ceux du modèle.
          for v_prescription in select * from public.training_prescriptions tp
                                 where tp.block_id = v_block.id
                                   and tp.parent_prescription_id is null
                                 order by tp.position, tp.set_number loop
            v_new_prescription_id := gen_random_uuid();
            declare
              v_source_prescription_id uuid := v_prescription.id;
            begin
              v_prescription.id := v_new_prescription_id;
              v_prescription.block_id := v_new_block_id;
              v_prescription.exercise_id := null;
              v_prescription.parent_prescription_id := null;
              v_prescription.created_at := now();
              v_prescription.updated_at := now();
              insert into public.training_prescriptions values (v_prescription.*);

              for v_child in select * from public.training_prescriptions c
                              where c.parent_prescription_id = v_source_prescription_id
                              order by c.position, c.set_number loop
                v_child.id := gen_random_uuid();
                v_child.block_id := v_new_block_id;
                v_child.exercise_id := null;
                v_child.parent_prescription_id := v_new_prescription_id;
                v_child.created_at := now();
                v_child.updated_at := now();
                insert into public.training_prescriptions values (v_child.*);
              end loop;
            end;
          end loop;
        end loop;
      end loop;
    end loop;
  end if;

  insert into public.assignments (student_id, content_type, content_id)
  values (p_student_id, 'programme', v_copy_id)
  on conflict do nothing;

  return v_copy_id;
end;
$function$;

-- 3c. Photographie de la prescription au retour de séance.
CREATE OR REPLACE FUNCTION public.build_prescribed_snapshot(p_session_id uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select jsonb_build_object(
    'version', 1,
    'sessionId', s.id::text,
    'sessionName', coalesce(s.name, ''),
    'day', s.day,
    'weekNumber', pw.week_number,
    -- Même format que `new Date().toISOString()` : le récapitulatif le passe
    -- directement à `new Date(...)`.
    'capturedAt', to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'blocks', coalesce((
      select jsonb_agg(t.bloc order by t.position, t.id)
        from (
          select b.id,
                 coalesce(b.position, 0) as position,
                 jsonb_build_object(
                   'title', b.title,
                   'category', b.block_type,
                   'position', coalesce(b.position, 0),
                   'exercises', coalesce((
                     select jsonb_agg(
                              jsonb_build_object(
                                'exerciseLibraryId', we.exercise_library_id,
                                'name', coalesce(we.name, ''),
                                'order', coalesce(we.order_index, 0),
                                'sets', we.sets,
                                'reps', we.reps,
                                'recommendedLoad', we.recommended_load,
                                'recommendedRpe', we.recommended_rpe,
                                'restSeconds', we.rest_seconds,
                                'tempo', we.tempo,
                                'notes', we.notes
                              )
                              -- Prescription d'intensité (lot R4) : clés posées
                              -- SEULEMENT quand elles portent une valeur. Un
                              -- exercice sans prescription garde exactement le
                              -- snapshot d'avant.
                              || jsonb_strip_nulls(jsonb_build_object(
                                'intensiteMode', we.intensite_mode,
                                'intensiteReference', we.intensite_reference,
                                'intensiteValeurs', to_jsonb(we.intensite_valeurs),
                                'chargesDirectesKg', to_jsonb(we.charges_directes_kg),
                                'chargeUnite', we.charge_unite,
                                'typeCharge', we.type_charge
                              ))
                              order by coalesce(we.order_index, 0), we.id
                            )
                       from public.workout_exercises we
                      where we.block_id = b.id
                   ), '[]'::jsonb)
                 ) as bloc
            from public.training_blocks b
           where b.session_id = s.id
        ) t
    ), '[]'::jsonb)
  )
  from public.workout_sessions s
  left join public.program_weeks pw on pw.id = s.program_week_id
  where s.id = p_session_id;
$function$;
