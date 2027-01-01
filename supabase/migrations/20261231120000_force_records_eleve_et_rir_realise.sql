-- ════════════════════════════════════════════════════════════════════════════
-- FORCE — LOT R2 : RECORDS INDIVIDUELS (1RM / 5RM) ET RIR RÉALISÉ (31/12/2026)
-- ════════════════════════════════════════════════════════════════════════════
-- Persistance du module pur `lib/force/records.ts` (lot R1) et colonne du RIR
-- réellement constaté par série. AUCUNE donnée existante n'est modifiée :
-- une table neuve, une colonne nullable neuve, rien d'autre.
--
-- ⚠️ L'HISTORIQUE EST EN AJOUT SEULEMENT, ET C'EST LA BASE QUI LE GARANTIT.
-- Corriger = insérer une entrée qui nomme celle qu'elle remplace
-- (`remplace_id`) ; supprimer une saisie erronée = insérer une entrée
-- d'ANNULATION (`annule = true`). Aucune politique UPDATE ni DELETE n'existe,
-- les privilèges UPDATE / DELETE / TRUNCATE sont retirés aux rôles clients, et
-- un déclencheur refuse toute modification d'une ligne existante — même par
-- `service_role` — à une seule exception mesurée : la mise à NULL de
-- `workout_feedback_id` par la clé étrangère quand le retour de séance lié est
-- supprimé (sinon la suppression d'un retour échouerait).
--
-- ⚠️ RÉEL ET ESTIMÉ RESTENT DISTINCTS. `statut` est saisi, jamais déduit :
-- aucune fonction ni aucun déclencheur de cette migration ne crée de ligne, et
-- un 1RM estimé (Epley, calculé par `lib/force/records.ts` depuis le 5RM) n'est
-- jamais stocké par calcul.
--
-- ⚠️ `detection_seance` EST RÉSERVÉE. La source existe dans le vocabulaire
-- (lot R1), mais AUCUN rôle client ne peut l'insérer : la politique INSERT ne
-- l'admet pas. La détection automatique (lot R5) devra ouvrir sa propre voie,
-- vérifiée en base contre la série réellement enregistrée. Sans cette
-- fermeture, un élève pourrait fabriquer une « détection » par PostgREST.
--
-- ⚠️ UNITÉS : `totale` et `par_haltere` (tiret bas). Le module R1 utilise le
-- type existant `UniteCharge` (`par-haltere`, tiret) ; la correspondance est
-- faite dans `lib/force/stockage.ts`, jamais par une conversion de charge.
--
-- ⚠️ BORNE DE CHARGE : 0 exclu < charge_kg ≤ 1000, identique à
-- `CHARGE_RECORD_MAX_KG` (R1). Mesuré en Production le 31/12/2026 : la plus
-- lourde charge numérique saisie dans `exercise_set_feedback` est 201 kg, et
-- 90 saisies portent 2 décimales (aucune n'en porte 3) — d'où numeric(7,2).
--
-- RIR RÉALISÉ : `exercise_set_feedback.rir`, nullable, 0 à 10 par pas de 0,5
-- (bornes confirmées par le propriétaire le 31/12/2026). Distinct du RIR
-- PRESCRIT (lot R4, prescription de l'exercice) et du RPE réalisé (`rpe`,
-- contrainte existante inchangée). Mesuré le 31/12/2026 : seule la fonction
-- `enforce_exercise_set_feedback_write` lit cette table, sans liste de
-- colonnes à compléter ; aucune vue ne la sélectionne.
--
-- MATRICE DE PROPRIÉTÉ (suite de celle de 20260821090000, mêmes classes ; le
-- contrôle BB1 de `scripts/tests/training-movement-patterns.mts` exige que
-- chaque colonne des tables de retour y soit classée, dans la migration qui
-- l'ajoute) :
--
-- exercise_set_feedback (suite)
--   rir                      A     CHECK 0..10, pas de 0,5 ; NULL = non saisi
--
-- CE QUE CETTE MIGRATION NE TOUCHE PAS : le moteur de surcharge, les routes,
-- `saveWorkoutFeedback`, le payload, `workout_exercises`, les fonctions
-- `save_training_session_blocks`, `provision_program_copy`,
-- `build_prescribed_snapshot`, les politiques et déclencheurs existants.
-- Retour arrière : docs/force-r2-retour-arriere.sql.
-- ════════════════════════════════════════════════════════════════════════════

set local search_path = public;
-- `alter table … add column` prend un verrou ACCESS EXCLUSIVE, bref (colonne
-- nullable sans défaut : aucune réécriture). On échoue vite plutôt que
-- d'attendre derrière une transaction longue.
set local lock_timeout = '10s';
set local statement_timeout = '120s';

-- ── 1. LA TABLE DES RECORDS ─────────────────────────────────────────────────
create table public.student_strength_records (
  id uuid primary key default gen_random_uuid(),
  -- Cascade comme 34 des 35 clés étrangères vers `students` (mesuré) : la
  -- suppression d'un compte élève emporte ses records.
  student_id uuid not null references public.students(id) on delete cascade,
  -- ⚠️ RESTRICT : supprimer un exercice de bibliothèque qui porte des records
  -- est REFUSÉ, pour ne jamais perdre l'historique. À confirmer.
  exercise_library_id uuid not null references public.exercise_library(id) on delete restrict,
  type_record text not null,
  charge_kg numeric(7, 2) not null,
  unite_charge text not null,
  statut text not null,
  source text not null,
  realise_le date not null,
  workout_feedback_id uuid references public.workout_feedback(id) on delete set null,
  set_number integer,
  remplace_id uuid references public.student_strength_records(id) on delete restrict,
  annule boolean not null default false,
  motif text not null default '',
  cree_par uuid references auth.users(id) on delete set null,
  cree_le timestamptz not null default now(),

  constraint student_strength_records_type_check
    check (type_record in ('1rm', '5rm')),
  constraint student_strength_records_charge_check
    check (charge_kg > 0 and charge_kg <= 1000),
  constraint student_strength_records_unite_check
    check (unite_charge in ('totale', 'par_haltere')),
  constraint student_strength_records_statut_check
    check (statut in ('reel', 'estime')),
  constraint student_strength_records_source_check
    check (source in ('coach', 'eleve', 'detection_seance')),
  constraint student_strength_records_serie_check
    check (set_number is null or set_number between 1 and 50),
  constraint student_strength_records_motif_check
    check (char_length(motif) <= 500),
  -- Une annulation nomme TOUJOURS l'entrée qu'elle annule.
  constraint student_strength_records_annulation_check
    check (not annule or remplace_id is not null),
  constraint student_strength_records_remplace_soi_check
    check (remplace_id is null or remplace_id <> id)
);

comment on table public.student_strength_records is
  'Records de force 1RM / 5RM par élève et exercice de bibliothèque. Historique en ajout seulement : correction = nouvelle ligne (remplace_id), suppression = ligne d''annulation (annule). Lot R2.';
comment on column public.student_strength_records.unite_charge is
  'totale | par_haltere. Charge saisie dans cette unité, jamais convertie.';
comment on column public.student_strength_records.statut is
  'reel | estime. Saisi, jamais déduit : une estimation ne devient pas un record réel par calcul.';

-- ── 2. INDEX ────────────────────────────────────────────────────────────────
-- Lecture du record en vigueur : élève → exercice → type → plus récent.
create index student_strength_records_lecture_idx
  on public.student_strength_records (student_id, exercise_library_id, type_record, realise_le desc, cree_le desc);
-- Une entrée n'est remplacée (ou annulée) QU'UNE fois : la chaîne reste
-- linéaire, et deux corrections concurrentes de la même entrée ne peuvent pas
-- coexister (la seconde échoue sur l'unicité, sans verrou applicatif).
create unique index student_strength_records_remplace_unique
  on public.student_strength_records (remplace_id) where remplace_id is not null;
-- Clés étrangères sans index dédié : suppressions de la ligne référencée.
create index student_strength_records_exercice_idx
  on public.student_strength_records (exercise_library_id);
create index student_strength_records_retour_idx
  on public.student_strength_records (workout_feedback_id) where workout_feedback_id is not null;
create index student_strength_records_auteur_idx
  on public.student_strength_records (cree_par) where cree_par is not null;

-- ── 3. COHÉRENCE À L'INSERTION ──────────────────────────────────────────────
-- `security definer` : la cible d'une correction doit être relue même si elle
-- n'est pas visible par l'appelant, sans quoi « cible introuvable » et
-- « cible d'un autre élève » seraient indiscernables — et la vérification
-- dépendrait des droits de lecture de chacun.
create or replace function public.student_strength_records_avant_insertion()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_cible public.student_strength_records%rowtype;
  v_retour_eleve uuid;
begin
  -- Traçabilité non falsifiable : l'auteur et l'instant sont ceux de la base.
  new.cree_par := auth.uid();
  new.cree_le := now();

  if new.workout_feedback_id is not null then
    select wf.student_id into v_retour_eleve
      from public.workout_feedback wf
     where wf.id = new.workout_feedback_id;
    if not found or v_retour_eleve <> new.student_id then
      raise exception 'Record refusé : le retour de séance lié n''appartient pas à cet élève'
        using errcode = 'insufficient_privilege';
    end if;
  end if;

  if new.remplace_id is not null then
    select * into v_cible
      from public.student_strength_records r
     where r.id = new.remplace_id;
    if not found then
      raise exception 'Record refusé : entrée remplacée introuvable (%)', new.remplace_id
        using errcode = 'foreign_key_violation';
    end if;
    if v_cible.student_id <> new.student_id
       or v_cible.exercise_library_id <> new.exercise_library_id
       or v_cible.type_record <> new.type_record then
      raise exception 'Record refusé : une correction vise le même élève, le même exercice et le même type'
        using errcode = 'check_violation';
    end if;
    if v_cible.annule then
      raise exception 'Record refusé : une annulation ne se corrige ni ne s''annule ; saisir une nouvelle entrée'
        using errcode = 'check_violation';
    end if;
    -- Une annulation ne porte aucune valeur propre : elle recopie celles de
    -- sa cible, pour que l'historique se lise sans ambiguïté.
    if new.annule then
      new.charge_kg := v_cible.charge_kg;
      new.unite_charge := v_cible.unite_charge;
      new.statut := v_cible.statut;
      new.realise_le := v_cible.realise_le;
    end if;
  end if;

  return new;
end;
$$;

create trigger student_strength_records_avant_insertion
  before insert on public.student_strength_records
  for each row execute function public.student_strength_records_avant_insertion();

-- ── 4. AJOUT SEULEMENT ──────────────────────────────────────────────────────
create or replace function public.student_strength_records_ajout_seulement()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  -- Seule modification admise : la clé étrangère qui remet à NULL le lien vers
  -- un retour de séance supprimé. Toute autre colonne doit rester identique.
  if new.workout_feedback_id is null
     and old.workout_feedback_id is not null
     and (new.id, new.student_id, new.exercise_library_id, new.type_record, new.charge_kg,
          new.unite_charge, new.statut, new.source, new.realise_le, new.set_number,
          new.remplace_id, new.annule, new.motif, new.cree_par, new.cree_le)
         is not distinct from
         (old.id, old.student_id, old.exercise_library_id, old.type_record, old.charge_kg,
          old.unite_charge, old.statut, old.source, old.realise_le, old.set_number,
          old.remplace_id, old.annule, old.motif, old.cree_par, old.cree_le) then
    return new;
  end if;
  -- Même exception pour `cree_par` remis à NULL par la suppression d'un compte.
  if new.cree_par is null
     and old.cree_par is not null
     and (new.id, new.student_id, new.exercise_library_id, new.type_record, new.charge_kg,
          new.unite_charge, new.statut, new.source, new.realise_le, new.set_number,
          new.remplace_id, new.annule, new.motif, new.workout_feedback_id, new.cree_le)
         is not distinct from
         (old.id, old.student_id, old.exercise_library_id, old.type_record, old.charge_kg,
          old.unite_charge, old.statut, old.source, old.realise_le, old.set_number,
          old.remplace_id, old.annule, old.motif, old.workout_feedback_id, old.cree_le) then
    return new;
  end if;
  raise exception 'Record refusé : l''historique des records est en ajout seulement (corriger = nouvelle entrée)'
    using errcode = 'insufficient_privilege';
end;
$$;

create trigger student_strength_records_ajout_seulement
  before update on public.student_strength_records
  for each row execute function public.student_strength_records_ajout_seulement();

-- ── 5. PRIVILÈGES ───────────────────────────────────────────────────────────
-- ⚠️ `revoke all` AVANT TOUT GRANT : les privilèges par défaut de Supabase,
-- mesurés le 31/12/2026, donnent `arwdDxtm` (tout, TRUNCATE compris) à anon,
-- authenticated et service_role sur toute nouvelle table de `public`.
revoke all on table public.student_strength_records from public;
revoke all on table public.student_strength_records from anon;
revoke all on table public.student_strength_records from authenticated;
grant select, insert on table public.student_strength_records to authenticated;
grant all on table public.student_strength_records to service_role;

revoke execute on function public.student_strength_records_avant_insertion() from public, anon, authenticated;
revoke execute on function public.student_strength_records_ajout_seulement() from public, anon, authenticated;

-- ── 6. RLS ──────────────────────────────────────────────────────────────────
-- Mêmes aides que `exercise_set_feedback` (mesuré le 31/12/2026) :
-- `current_student_id()`, `student_ids_entrainement_lecture()` et
-- `student_ids_entrainement_ecriture()`.
alter table public.student_strength_records enable row level security;

create policy "student_strength_records_select_eleve_ou_staff"
  on public.student_strength_records
  for select to authenticated
  using (
    student_id = (select public.current_student_id())
    or student_id in (select public.student_ids_entrainement_lecture())
  );

-- L'élève saisit SES records (source `eleve`) ; le staff en écriture
-- « entraînement » saisit ceux de ses élèves (source `coach`). Aucune autre
-- source n'est insérable par un client.
--
-- ⚠️ CORRECTIONS ET ANNULATIONS : décision du propriétaire du 31/12/2026.
-- L'élève corrige ou annule TOUT record qui le concerne, y compris un record
-- saisi par son coach — et inversement pour le staff. Rien ne filtre sur la
-- source ou l'auteur de l'entrée visée : seule compte l'appartenance au même
-- élève (déclencheur `student_strength_records_avant_insertion`). L'entrée
-- d'origine n'est jamais touchée : son auteur (`cree_par`), sa source et sa
-- valeur restent lisibles ; la correction porte son propre auteur.
create policy "student_strength_records_insert_eleve_ou_staff"
  on public.student_strength_records
  for insert to authenticated
  with check (
    (student_id = (select public.current_student_id()) and source = 'eleve')
    or (student_id in (select public.student_ids_entrainement_ecriture()) and source = 'coach')
  );

-- Aucune politique UPDATE ni DELETE : volontaire (ajout seulement).

-- ── 7. RIR RÉALISÉ ──────────────────────────────────────────────────────────
alter table public.exercise_set_feedback
  add column rir numeric;

alter table public.exercise_set_feedback
  add constraint exercise_set_feedback_rir_check
  check (rir is null or (rir >= 0 and rir <= 10 and rir * 2 = trunc(rir * 2)));

comment on column public.exercise_set_feedback.rir is
  'RIR réellement constaté par l''élève (0 à 10, pas de 0,5). Distinct du RIR prescrit et du RPE réalisé. Lot R2.';
