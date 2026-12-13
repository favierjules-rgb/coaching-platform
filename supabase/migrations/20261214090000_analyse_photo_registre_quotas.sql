-- ════════════════════════════════════════════════════════════════════════════
-- PHOTO REPAS IA — P3, REGISTRE DES QUOTAS (R-COMPTEUR, 13/12/2026)
-- ════════════════════════════════════════════════════════════════════════════
-- Source : docs/audit-compatibilite-predeploiement-p3.md, § 5.0.
--
-- LE DÉFAUT MESURÉ. Les deux plafonds comptaient des lignes de
-- `meal_photo_analyses`. Or `consumed_meal_id` y référence `consumed_meals`
-- avec `on delete cascade` (migration 20261207090000), et la RPC existante
-- `supprimer_repas_eleve` laisse l'élève supprimer ses repas libres. Supprimer
-- un repas effaçait donc ses tentatives, et avec elles les décomptes : 25 appels
-- autorisés dans la journée pour un plafond de 20 (PostgreSQL 17.12).
--
-- LA CORRECTION. Un REGISTRE de consommation, `meal_photo_quota_consumptions` :
-- une ligne par (tentative, quota), écrite par le serveur dans la même
-- transaction que la transition qui consomme, et SANS clé étrangère vers
-- `consumed_meals` ni vers `meal_photo_analyses` : rien de ce que l'élève peut
-- supprimer ne l'atteint.
--   · quota `technique`  — écrit par `marquer_appel_emis_serveur`, au moment où
--     `appel_emis` passe à vrai, juste avant l'envoi. Une tentative incertaine,
--     refusée ou échouée APRÈS l'envoi reste donc comptée ; un échec AVANT
--     l'envoi (aucun marquage) ne l'est pas ;
--   · quota `commercial` — écrit par `cloturer_analyse_photo_serveur` quand une
--     tentative passe à `succeeded`. Une tentative incertaine ne consomme pas le
--     droit commercial (règle inchangée).
--
-- LES COMPTES.
--   · technique  = | registre `technique` du jour ∪ tentatives `appel_emis` du jour |
--   · commercial = | registre `commercial` du jour ∪ tentatives `succeeded` du jour |
--                  + tentatives `running` du jour (réservations en cours).
-- L'UNION (par identifiant de tentative) garantit qu'aucune suppression ne fait
-- baisser un compte — le registre survit — et qu'une ligne d'analyse sans
-- écriture au registre (antérieure, ou insérée directement) reste comptée.
-- Chaque compte est UNE seule requête : un seul instantané.
--
-- ⚠️ CE N'EST PAS UNE IMMUTABILITÉ. Le propriétaire de la table et les
-- superutilisateurs gardent tous les droits ; la suppression d'un ÉLÈVE emporte
-- ses lignes (clé étrangère `on delete cascade`, obligation d'effacement).
--
-- AUTRES CORRECTIONS DE CETTE MIGRATION
--   · `marquer_appel_emis_serveur` devient STRICTEMENT idempotente : seule
--     l'invocation qui fait la transition rend `true`. Une invocation suivante
--     rend `false` et ne change rien (ni `appel_emis`, ni le registre). Avant,
--     elle rendait `true` (mesuré : `t|t` 39 fois sur 100 en double marquage
--     concurrent), ce qui aurait autorisé deux envois pour un appel compté.
--   · `details_refus` n'est plus lisible par `authenticated` (élève, coach,
--     admin) : le SELECT de table est remplacé par un SELECT de colonnes.
-- ════════════════════════════════════════════════════════════════════════════

-- ─────────────────────────── 1. LE REGISTRE ────────────────────────────────
create table if not exists public.meal_photo_quota_consumptions (
  id uuid primary key default gen_random_uuid(),
  -- La seule clé étrangère : l'effacement d'un élève emporte son registre.
  student_id uuid not null references public.students (id) on delete cascade,
  -- ⚠️ SANS CLÉ ÉTRANGÈRE, À DESSEIN : la tentative peut disparaître avec son
  -- repas, sa consommation reste. L'identifiant sert à la traçabilité et à
  -- l'idempotence.
  analysis_id uuid not null,
  quota text not null,
  -- Jour Europe/Paris de la TENTATIVE (son `created_at`), pas de l'écriture.
  jour date not null,
  created_at timestamptz not null default now(),
  constraint meal_photo_quota_consumptions_quota_check
    check (quota in ('commercial', 'technique')),
  -- Une tentative ne consomme jamais deux fois le même quota.
  constraint meal_photo_quota_consumptions_unique unique (analysis_id, quota)
);

create index if not exists meal_photo_quota_consumptions_eleve_jour_idx
  on public.meal_photo_quota_consumptions (student_id, jour, quota);

comment on table public.meal_photo_quota_consumptions is
  'PHOTO REPAS IA — registre des consommations de quotas (commercial : analyses réussies ; technique : appels potentiellement facturés), une ligne par (tentative, quota). Écrit uniquement par marquer_appel_emis_serveur et cloturer_analyse_photo_serveur (security definer). Aucune clé étrangère vers consumed_meals ni meal_photo_analyses : la suppression d''un repas ou d''une tentative ne restitue aucun droit. Droits : aucun pour anon et authenticated, select seul pour service_role. NON IMMUABLE : le propriétaire et les superutilisateurs gardent tous les droits, et la suppression d''un élève emporte ses lignes.';

alter table public.meal_photo_quota_consumptions enable row level security;

-- ⚠️ `revoke … from public` NE SUFFIT PAS DANS SUPABASE : les privilèges par
-- défaut accordent ALL à anon, authenticated et service_role.
revoke all on table public.meal_photo_quota_consumptions from public;
revoke all on table public.meal_photo_quota_consumptions from anon;
revoke all on table public.meal_photo_quota_consumptions from authenticated;
revoke all on table public.meal_photo_quota_consumptions from service_role;
grant select on table public.meal_photo_quota_consumptions to service_role;

-- ─────────────── 2. REPRISE DE L'EXISTANT (idempotente) ─────────────────────
-- Aucune base n'a reçu P3 à ce jour ; cette reprise rend la migration sûre si
-- elle s'applique après une période d'usage.
insert into public.meal_photo_quota_consumptions (student_id, analysis_id, quota, jour)
select a.student_id, a.id, 'technique', (a.created_at at time zone 'Europe/Paris')::date
  from public.meal_photo_analyses a
 where a.appel_emis
on conflict (analysis_id, quota) do nothing;

insert into public.meal_photo_quota_consumptions (student_id, analysis_id, quota, jour)
select a.student_id, a.id, 'commercial', (a.created_at at time zone 'Europe/Paris')::date
  from public.meal_photo_analyses a
 where a.status = 'succeeded'
on conflict (analysis_id, quota) do nothing;

-- ─────────────── 3. LES COMPTES, EN UNE REQUÊTE CHACUN ──────────────────────
-- ⚠️ FONCTIONS INTERNES, sans droit client : elles ne sont appelées que par les
-- fonctions definer ci-dessous, sous le verrou consultatif (élève, jour).
create or replace function public._quota_technique_consomme(p_student_id uuid, p_jour date)
returns integer
  language sql
  stable
  set search_path to 'public', 'pg_temp'
as $$
  select count(*)::integer from (
    select c.analysis_id
      from public.meal_photo_quota_consumptions c
     where c.student_id = p_student_id and c.jour = p_jour and c.quota = 'technique'
    union
    select a.id
      from public.meal_photo_analyses a
     where a.student_id = p_student_id and a.appel_emis
       and (a.created_at at time zone 'Europe/Paris')::date = p_jour
  ) t
$$;

create or replace function public._quota_commercial_occupe(p_student_id uuid, p_jour date)
returns integer
  language sql
  stable
  set search_path to 'public', 'pg_temp'
as $$
  select (
    select count(*) from (
      select c.analysis_id
        from public.meal_photo_quota_consumptions c
       where c.student_id = p_student_id and c.jour = p_jour and c.quota = 'commercial'
      union
      select a.id
        from public.meal_photo_analyses a
       where a.student_id = p_student_id and a.status = 'succeeded'
         and (a.created_at at time zone 'Europe/Paris')::date = p_jour
    ) t
  )::integer + (
    select count(*)
      from public.meal_photo_analyses a
     where a.student_id = p_student_id and a.status = 'running'
       and (a.created_at at time zone 'Europe/Paris')::date = p_jour
  )::integer
$$;

comment on function public._quota_technique_consomme(uuid, date) is
  'PHOTO REPAS IA — appels potentiellement facturés d''un élève pour un jour parisien : registre technique ∪ tentatives appel_emis. Interne, sans droit client.';
comment on function public._quota_commercial_occupe(uuid, date) is
  'PHOTO REPAS IA — droits commerciaux d''un élève pour un jour parisien : registre commercial ∪ tentatives succeeded, plus tentatives running. Interne, sans droit client.';

revoke all on function public._quota_technique_consomme(uuid, date) from public;
revoke all on function public._quota_technique_consomme(uuid, date) from anon;
revoke all on function public._quota_technique_consomme(uuid, date) from authenticated;
revoke all on function public._quota_technique_consomme(uuid, date) from service_role;
revoke all on function public._quota_commercial_occupe(uuid, date) from public;
revoke all on function public._quota_commercial_occupe(uuid, date) from anon;
revoke all on function public._quota_commercial_occupe(uuid, date) from authenticated;
revoke all on function public._quota_commercial_occupe(uuid, date) from service_role;

-- ─────────────── 4. OUVERTURE : LES DEUX COMPTES VIENNENT DU REGISTRE ───────
-- Corps identique à 20261209090000, sauf les deux comptes (§ 3).
-- `create or replace` conserve les droits existants (authenticated).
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

-- ─────────────── 5. MARQUAGE : REGISTRE, ET IDEMPOTENCE STRICTE ─────────────
create or replace function public.marquer_appel_emis_serveur(
  p_student_id uuid,
  p_analyse_id uuid
) returns boolean
  language plpgsql
  volatile
  security definer
  set search_path to 'public', 'pg_temp'
as $$
declare
  v_cree timestamptz;
  v_jour date;
  v_emis integer;
  v_maj integer;
begin
  if p_student_id is null or p_analyse_id is null then
    return false;
  end if;

  select a.created_at into v_cree
    from public.meal_photo_analyses a
   where a.id = p_analyse_id
     and a.student_id = p_student_id
     and a.status = 'running';
  if not found then
    return false;
  end if;

  v_jour := (v_cree at time zone 'Europe/Paris')::date;

  perform pg_advisory_xact_lock(
    hashtext('analyse_photo:' || p_student_id::text),
    hashtext(v_jour::text));

  -- ⚠️ IDEMPOTENCE STRICTE (13/12/2026). Une tentative déjà marquée n'autorise
  -- RIEN : `false`, aucune écriture. Seule la transition rend `true`.
  if exists (select 1 from public.meal_photo_analyses a
              where a.id = p_analyse_id and a.appel_emis)
     or exists (select 1 from public.meal_photo_quota_consumptions c
                 where c.analysis_id = p_analyse_id and c.quota = 'technique') then
    return false;
  end if;

  v_emis := public._quota_technique_consomme(p_student_id, v_jour);
  if v_emis >= public.plafond_technique_analyses_photo() then
    return false;
  end if;

  update public.meal_photo_analyses a
     set appel_emis = true
   where a.id = p_analyse_id
     and a.student_id = p_student_id
     and a.status = 'running'
     and not a.appel_emis;

  get diagnostics v_maj = row_count;
  if v_maj <> 1 then
    return false;
  end if;

  -- Dans la MÊME transaction que le marquage : l'un ne va pas sans l'autre.
  insert into public.meal_photo_quota_consumptions (student_id, analysis_id, quota, jour)
       values (p_student_id, p_analyse_id, 'technique', v_jour);

  return true;
end;
$$;

comment on function public.marquer_appel_emis_serveur(uuid, uuid) is
  'PHOTO REPAS IA — pose appel_emis sur une tentative running de l''élève donné, JUSTE AVANT l''appel fournisseur, et inscrit la consommation technique au registre dans la même transaction. Verrou consultatif (élève, jour de la tentative), compte depuis le registre. STRICTEMENT idempotente depuis le 13/12/2026 : seule l''invocation qui fait la transition rend true. Réservée à service_role.';

-- ─────────────── 6. CLÔTURE : LE SUCCÈS CONSOMME LE DROIT COMMERCIAL ────────
-- Corps identique à 20261213090000, plus l'écriture au registre commercial.
create or replace function public.cloturer_analyse_photo_serveur(
  p_student_id uuid,
  p_analyse_id uuid,
  p_status text,
  p_model text default null,
  p_usage jsonb default null,
  p_result jsonb default null,
  p_error_code text default null,
  p_details_refus jsonb default null
) returns boolean
  language plpgsql
  volatile
  security definer
  set search_path to 'public', 'pg_temp'
as $$
declare
  v_maj integer;
  v_cree timestamptz;
  v_jour date;
begin
  if p_student_id is null or p_analyse_id is null then
    return false;
  end if;

  if p_status not in ('succeeded', 'failed', 'uncertain') then
    return false;
  end if;

  if p_status in ('failed', 'uncertain') and coalesce(btrim(p_error_code), '') = '' then
    return false;
  end if;

  -- ⚠️ UN SUCCÈS PREND LE VERROU (élève, jour de la tentative) AVANT D'ÉCRIRE :
  -- la conversion « en cours → réussie + registre » est sérialisée avec
  -- l'ouverture, qui compte les deux.
  if p_status = 'succeeded' then
    select a.created_at into v_cree
      from public.meal_photo_analyses a
     where a.id = p_analyse_id and a.student_id = p_student_id;
    if not found then
      return false;
    end if;
    v_jour := (v_cree at time zone 'Europe/Paris')::date;
    perform pg_advisory_xact_lock(
      hashtext('analyse_photo:' || p_student_id::text),
      hashtext(v_jour::text));
  end if;

  update public.meal_photo_analyses a
     set status        = p_status,
         model         = coalesce(p_model, a.model),
         usage         = coalesce(p_usage, a.usage),
         result        = case when p_status = 'succeeded' then p_result else a.result end,
         error_code    = case when p_status in ('failed', 'uncertain') then p_error_code else null end,
         details_refus = case
                           when p_status = 'uncertain'
                            and p_error_code = 'modele_refus'
                            and jsonb_typeof(p_details_refus) = 'object'
                           then p_details_refus
                           else null
                         end,
         finished_at   = now()
   where a.id = p_analyse_id
     and a.student_id = p_student_id
     and a.status = 'running';

  get diagnostics v_maj = row_count;
  if v_maj <> 1 then
    return false;
  end if;

  if p_status = 'succeeded' then
    insert into public.meal_photo_quota_consumptions (student_id, analysis_id, quota, jour)
         values (p_student_id, p_analyse_id, 'commercial', v_jour)
    on conflict (analysis_id, quota) do nothing;
  end if;

  return true;
end;
$$;

comment on function public.cloturer_analyse_photo_serveur(uuid, uuid, text, text, jsonb, jsonb, text, jsonb) is
  'PHOTO REPAS IA — clôt une tentative running de l''élève donné en succeeded, failed ou uncertain. Réservée à service_role. Un succès inscrit la consommation commerciale au registre dans la même transaction (13/12/2026). Conserve les stop_details d''un refus du modèle dans details_refus, pour uncertain + modele_refus seulement.';

-- ─────────────── 7. `details_refus` HORS DE PORTÉE DES CLIENTS ──────────────
-- Le SELECT de table d'authenticated (migration 20261207090000) est remplacé
-- par un SELECT de colonnes qui n'inclut pas `details_refus`. Les politiques RLS
-- (élève, coach, admin) restent ; elles filtrent des lignes, pas des colonnes.
revoke select on table public.meal_photo_analyses from authenticated;
grant select (id, student_id, consumed_meal_id, idempotency_key, status, model, usage,
              error_code, result, created_at, finished_at, appel_emis)
  on table public.meal_photo_analyses to authenticated;
