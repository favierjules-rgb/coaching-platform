-- ════════════════════════════════════════════════════════════════════════════
-- PHOTO REPAS IA — LOT 2 : AUTORISATION INDIVIDUELLE PAR ÉLÈVE (13/12/2026)
-- ════════════════════════════════════════════════════════════════════════════
-- Décisions validées (audit préalable du lot 2) :
--   D-1  seuls l'ADMINISTRATEUR (`is_admin()`) et le COACH PRINCIPAL
--        (`students.coach_id = current_staff_id()`, fiche `admin` ou
--        `assistant`) modifient l'accès. Un collaborateur, même avec la
--        catégorie `nutrition` en écriture, ne le peut pas ;
--   D-2  absence de ligne = accès INTERDIT. Aucun élève n'est activé par cette
--        migration : élèves existants et futurs commencent désactivés ;
--   D-3  la reprise, la résolution et l'enregistrement d'une analyse existante
--        ne sont PAS soumis à l'autorisation : aucun ne déclenche d'appel au
--        fournisseur ni ne consomme de quota ;
--   D-4  l'analyse est réservée aux élèves `access_type = 'coaching'`.
--
-- ⚠️ POURQUOI UNE TABLE ET NON UNE COLONNE DE `students` — MESURÉ EN
-- PRODUCTION LE 13/12/2026. `authenticated` détient UPDATE sur toutes les
-- colonnes de `students`, et la policy `students_update_self_or_staff` laisse
-- l'élève modifier SA ligne (`user_id = auth.uid()`). Seul le déclencheur
-- `protect_students_ownership_columns` neutralise quatre colonnes nommées. Une
-- colonne d'accès ajoutée à `students` aurait donc été activable par l'élève
-- lui-même. Ici, aucun rôle client n'a de droit d'écriture sur la table :
-- la seule voie d'écriture est `definir_acces_photo_ia`.
--
-- ⚠️ DÉFENSE EN PROFONDEUR DANS `ouvrir_analyse_photo`. La route refuse déjà
-- (403) avant la cadence, la reprise et l'ouverture. Mais `ouvrir_analyse_photo`
-- reste exécutable par `authenticated` via PostgREST : sans contrôle en base, un
-- élève non autorisé pourrait créer une tentative `running`, qui occupe une
-- place du quota commercial jusqu'à sa reprise (5 min). Le contrôle est donc
-- AUSSI posé ici, avant le verrou et avant toute insertion.
--
-- CE QUE CETTE MIGRATION NE TOUCHE PAS : les huit migrations Photo IA, leurs
-- quotas (10 commerciales, 20 techniques), le registre, les transitions
-- `_serveur`, `enregistrer_analyse_photo`, la reprise et la résolution. Le
-- corps de `ouvrir_analyse_photo` est celui de 20261214090000, recopié à
-- l'identique ; seul le bloc « AUTORISATION INDIVIDUELLE » est ajouté.
-- ════════════════════════════════════════════════════════════════════════════

-- ── 1. LA TABLE ─────────────────────────────────────────────────────────────
create table if not exists public.photo_ia_autorisations (
  student_id uuid primary key
    references public.students (id) on delete cascade,
  autorise boolean not null default false,
  -- `auth.uid()` de l'auteur de la dernière modification. Pas de clé
  -- étrangère vers `auth.users` : la trace survit au départ du compte.
  modifie_par uuid,
  modifie_le timestamptz not null default now()
);

comment on table public.photo_ia_autorisations is
  'PHOTO REPAS IA — autorisation individuelle d''analyse photo. ABSENCE DE LIGNE = ACCÈS INTERDIT. Écriture uniquement par definir_acces_photo_ia (administrateur ou coach principal). Lecture : l''élève (sa ligne), le staff dans son périmètre (student_ids_portee).';

alter table public.photo_ia_autorisations enable row level security;

-- ⚠️ Les privilèges par défaut de Supabase accordent TOUT sur une table neuve
-- à anon et authenticated (mesuré en production le 13/12/2026) : chaque droit
-- est donc retiré explicitement, puis la seule lecture nécessaire est rendue,
-- colonne par colonne (`modifie_par` n'est pas exposé aux clients).
revoke all on table public.photo_ia_autorisations from public;
revoke all on table public.photo_ia_autorisations from anon;
revoke all on table public.photo_ia_autorisations from authenticated;
revoke all on table public.photo_ia_autorisations from service_role;
grant select (student_id, autorise, modifie_le) on table public.photo_ia_autorisations to authenticated;
grant select on table public.photo_ia_autorisations to service_role;

drop policy if exists "photo_ia_autorisations_lecture_eleve" on public.photo_ia_autorisations;
create policy "photo_ia_autorisations_lecture_eleve" on public.photo_ia_autorisations
  for select to authenticated
  using (student_id = public.current_student_id());

drop policy if exists "photo_ia_autorisations_lecture_staff" on public.photo_ia_autorisations;
create policy "photo_ia_autorisations_lecture_staff" on public.photo_ia_autorisations
  for select to authenticated
  using (student_id in (select public.student_ids_portee()));

-- ── 2. LA VÉRIFICATION, RÉSERVÉE AU SERVEUR ─────────────────────────────────
-- Vrai si et seulement si une ligne `autorise = true` existe ET que l'élève est
-- en coaching (D-4). Tout autre cas, élève inconnu compris, rend faux.
create or replace function public.photo_ia_autorisee(p_student_id uuid)
returns boolean
  language sql
  stable
  security definer
  set search_path to 'public', 'pg_temp'
as $$
  select coalesce((
    select a.autorise
      from public.photo_ia_autorisations a
      join public.students s on s.id = a.student_id
     where a.student_id = p_student_id
       and s.access_type = 'coaching'
  ), false);
$$;

comment on function public.photo_ia_autorisee(uuid) is
  'PHOTO REPAS IA — l''élève peut-il lancer une analyse ? Vrai seulement avec une ligne autorise = true ET access_type = coaching. Réservée au rôle serveur ; appelée aussi par ouvrir_analyse_photo.';

revoke all on function public.photo_ia_autorisee(uuid) from public;
revoke all on function public.photo_ia_autorisee(uuid) from anon;
revoke all on function public.photo_ia_autorisee(uuid) from authenticated;
grant execute on function public.photo_ia_autorisee(uuid) to service_role;

-- ── 3. LA MODIFICATION, PAR L'ADMINISTRATEUR OU LE COACH PRINCIPAL ──────────
-- Rend un code NOMMÉ, jamais une exception métier :
--   enregistre          — la valeur demandée est en base ;
--   non_autorise        — appelant hors périmètre, OU élève inexistant : les
--                         deux cas sont volontairement indiscernables ;
--   programme_seul      — activation demandée pour un élève hors coaching
--                         (la DÉSACTIVATION reste toujours permise) ;
--   parametre_invalide  — identifiant ou valeur absents.
-- ⚠️ MÊME RÈGLE QUE `requireStaffForStudent` (lib/api/authz.ts) : une fiche
-- `admin` qui n'est pas l'administrateur applicatif ne gère que les élèves dont
-- elle est le coach principal ; un collaborateur ne gère rien.
create or replace function public.definir_acces_photo_ia(
  p_student_id uuid,
  p_autorise boolean
) returns text
  language plpgsql
  volatile
  security definer
  set search_path to 'public', 'pg_temp'
as $$
declare
  v_auteur uuid;
  v_est_admin boolean;
  v_staff_id uuid;
  v_coach_id uuid;
  v_access_type text;
begin
  if p_student_id is null or p_autorise is null then
    return 'parametre_invalide';
  end if;

  v_auteur := auth.uid();
  if v_auteur is null then
    return 'non_autorise';
  end if;

  -- ⚠️ 1. AUTORISATION AVANT TOUT VERROU (audit complémentaire du 14/12/2026).
  -- Un appelant hors périmètre repart sans avoir verrouillé la moindre ligne
  -- `students` : il ne peut ni bloquer ni ralentir une écriture légitime. La
  -- lecture se fait sans verrou ; « introuvable » et « refusé » rendent le même
  -- `non_autorise`.
  v_est_admin := coalesce(public.is_admin(), false);
  if not v_est_admin then
    if not coalesce(public.staff_role() in ('admin', 'assistant'), false) then
      return 'non_autorise';
    end if;
    v_staff_id := public.current_staff_id();
    if v_staff_id is null then
      return 'non_autorise';
    end if;
  end if;

  select s.coach_id
    into v_coach_id
    from public.students s
   where s.id = p_student_id;

  if not found then
    return 'non_autorise';
  end if;
  if not v_est_admin and v_coach_id is distinct from v_staff_id then
    return 'non_autorise';
  end if;

  -- ⚠️ 2. PUIS LE VERROU, ET LE MÊME CONTRÔLE SUR LA LIGNE VERROUILLÉE. Deux
  -- modifications simultanées du même élève s'exécutent l'une après l'autre.
  -- En READ COMMITTED, `for update` relit la DERNIÈRE version validée : si
  -- l'élève a changé de coach, a été supprimé ou est passé en `programme_seul`
  -- entre la lecture ci-dessus et le verrou, c'est cette version qui décide.
  select s.coach_id, s.access_type
    into v_coach_id, v_access_type
    from public.students s
   where s.id = p_student_id
     for update;

  if not found then
    return 'non_autorise';
  end if;
  if not v_est_admin and v_coach_id is distinct from v_staff_id then
    return 'non_autorise';
  end if;

  if p_autorise and v_access_type is distinct from 'coaching' then
    return 'programme_seul';
  end if;

  insert into public.photo_ia_autorisations (student_id, autorise, modifie_par, modifie_le)
       values (p_student_id, p_autorise, v_auteur, now())
  on conflict (student_id) do update
     set autorise = excluded.autorise,
         modifie_par = excluded.modifie_par,
         modifie_le = excluded.modifie_le;

  return 'enregistre';
end;
$$;

comment on function public.definir_acces_photo_ia(uuid, boolean) is
  'PHOTO REPAS IA — active ou désactive l''analyse photo d''un élève. Administrateur, ou coach principal (students.coach_id = current_staff_id(), fiche admin ou assistant). Collaborateur, élève et anon : non_autorise. Codes : enregistre | non_autorise | programme_seul | parametre_invalide. Ne supprime aucune analyse ni aucune consommation de quota.';

revoke all on function public.definir_acces_photo_ia(uuid, boolean) from public;
revoke all on function public.definir_acces_photo_ia(uuid, boolean) from anon;
-- ⚠️ `service_role` RÉVOQUÉ EXPLICITEMENT (audit complémentaire du 14/12/2026) :
-- les privilèges par défaut de production le lui accordent. Sans identité de
-- jeton, l'appel rendait déjà `non_autorise` ; il n'a désormais plus de droit.
revoke all on function public.definir_acces_photo_ia(uuid, boolean) from service_role;
grant execute on function public.definir_acces_photo_ia(uuid, boolean) to authenticated;

-- ── 4. L'OUVERTURE, AVEC LE CONTRÔLE D'AUTORISATION ─────────────────────────
-- Corps de 20261214090000 recopié à l'identique ; seul le bloc
-- « AUTORISATION INDIVIDUELLE » est ajouté. Les droits d'exécution existants
-- (authenticated, révoqué à anon et public) sont conservés par
-- `create or replace`.
create or replace function public.ouvrir_analyse_photo(
  p_consumed_meal_id uuid,
  p_idempotency_key text
) returns public.verdict_analyse_photo
  language plpgsql
  volatile
  security definer
  set search_path to 'public', 'pg_temp'
as $$
declare
  v_student_id uuid;
  v_kind text;
  v_jour date;
  v_existante public.meal_photo_analyses;
  v_actives integer;
  v_emis integer;
  v_nouvelle_id uuid;
  v_verdict public.verdict_analyse_photo;
begin
  if p_idempotency_key is null or length(btrim(p_idempotency_key)) = 0 then
    v_verdict := row('cle_invalide', null, 0)::public.verdict_analyse_photo;
    return v_verdict;
  end if;

  v_student_id := public.current_student_id();
  if v_student_id is null then
    v_verdict := row('repas_inconnu', null, 0)::public.verdict_analyse_photo;
    return v_verdict;
  end if;

  -- ⚠️ AUTORISATION INDIVIDUELLE — LOT 2 (13/12/2026). Avant le verrou et avant
  -- toute insertion : un élève non autorisé (ou hors coaching) n'ouvre rien,
  -- n'occupe aucune place du quota commercial et ne marque aucun appel.
  if not public.photo_ia_autorisee(v_student_id) then
    v_verdict := row('non_autorise', null, 0)::public.verdict_analyse_photo;
    return v_verdict;
  end if;

  select cm.kind into v_kind
    from public.consumed_meals cm
   where cm.id = p_consumed_meal_id
     and cm.student_id = v_student_id;

  if v_kind is null or v_kind not in ('prescribed', 'student') then
    v_verdict := row('repas_inconnu', null, 0)::public.verdict_analyse_photo;
    return v_verdict;
  end if;

  v_jour := (now() at time zone 'Europe/Paris')::date;

  perform pg_advisory_xact_lock(
    hashtext('analyse_photo:' || v_student_id::text),
    hashtext(v_jour::text));

  select * into v_existante
    from public.meal_photo_analyses a
   where a.consumed_meal_id = p_consumed_meal_id
     and a.idempotency_key = p_idempotency_key
     and a.status in ('running', 'succeeded', 'uncertain');

  if found then
    v_verdict := row('idempotent', v_existante.id, 0)::public.verdict_analyse_photo;
    return v_verdict;
  end if;

  select * into v_existante
    from public.meal_photo_analyses a
   where a.consumed_meal_id = p_consumed_meal_id
     and a.status in ('running', 'succeeded', 'uncertain');

  if found then
    if v_existante.status = 'running' then
      v_verdict := row('en_cours', v_existante.id, 0)::public.verdict_analyse_photo;
    elsif v_existante.status = 'uncertain' then
      v_verdict := row('incertaine', v_existante.id, 0)::public.verdict_analyse_photo;
    else
      v_verdict := row('deja_faite', v_existante.id, 0)::public.verdict_analyse_photo;
    end if;
    return v_verdict;
  end if;

  -- ⚠️ DROIT COMMERCIAL — DEPUIS LE REGISTRE (13/12/2026). Une analyse réussie
  -- reste comptée même si son repas a été supprimé.
  v_actives := public._quota_commercial_occupe(v_student_id, v_jour);
  if v_actives >= 10 then
    v_verdict := row('plafond_atteint', null, v_actives)::public.verdict_analyse_photo;
    return v_verdict;
  end if;

  -- ⚠️ PLAFOND TECHNIQUE — DEPUIS LE REGISTRE (13/12/2026).
  v_emis := public._quota_technique_consomme(v_student_id, v_jour);
  if v_emis >= public.plafond_technique_analyses_photo() then
    v_verdict := row('plafond_technique_atteint', null, v_emis)::public.verdict_analyse_photo;
    return v_verdict;
  end if;

  insert into public.meal_photo_analyses (student_id, consumed_meal_id, idempotency_key)
       values (v_student_id, p_consumed_meal_id, p_idempotency_key)
    returning id into v_nouvelle_id;

  v_verdict := row('ouverte', v_nouvelle_id, v_actives + 1)::public.verdict_analyse_photo;
  return v_verdict;
end;
$$;

comment on function public.ouvrir_analyse_photo(uuid, text) is
  'PHOTO REPAS IA — ouvre une tentative, ou dit pourquoi elle ne s''ouvre pas. `code` vaut ouverte | idempotent | en_cours | deja_faite | incertaine | plafond_atteint | plafond_technique_atteint | repas_inconnu | cle_invalide | non_autorise. Le contrôle d''autorisation individuelle (photo_ia_autorisee) précède le verrou et toute insertion. Plafonds depuis le registre des quotas (20261214090000), inchangés.';

comment on type public.verdict_analyse_photo is
  'PHOTO REPAS IA — issue d''une demande d''ouverture. `code` vaut ouverte | idempotent | en_cours | deja_faite | incertaine | plafond_atteint | plafond_technique_atteint | repas_inconnu | cle_invalide | non_autorise. Liste NOMMÉE : le TypeScript l''épuise au compilateur.';
