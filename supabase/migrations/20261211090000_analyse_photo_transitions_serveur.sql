-- ════════════════════════════════════════════════════════════════════════════
-- PHOTO REPAS IA — LOT P3 FINAL : LEVÉE DES RÉSERVES (11/12/2026)
-- ════════════════════════════════════════════════════════════════════════════
-- Deux corrections, dans une seule migration parce qu'elles portent sur les
-- MÊMES fonctions :
--
--   1. LE JOUR DE RÉFÉRENCE À LA BASCULE DE MINUIT (Europe/Paris).
--   2. LES TRANSITIONS INTERNES RÉSERVÉES AU SERVEUR (décision du 11/12/2026 :
--      « un étudiant ne doit pas pouvoir modifier directement les transitions
--      internes de facturation et de sécurité de ses analyses »).
--
-- ⚠️ NON APPLIQUÉE. Ni en production, ni sur un projet Supabase. Éprouvée
-- uniquement sur PostgreSQL 17.12 jetable.
--
-- ⚠️ AUCUNE TABLE, AUCUN INDEX, AUCUNE POLICY N'EST MODIFIÉ. Les plafonds
-- restent 10 (commercial, dans `ouvrir_analyse_photo`, inchangée) et 20
-- (technique, `plafond_technique_analyses_photo()`, inchangée).
--
-- ────────────────────────────────────────────────────────────────────────────
-- 1. LE DÉFAUT DE MINUIT, MESURÉ AVANT CETTE MIGRATION
-- ────────────────────────────────────────────────────────────────────────────
-- Une tentative appartient au jour de Paris de sa CRÉATION : c'est ainsi que
-- `ouvrir_analyse_photo` et `marquer_appel_emis` la comptent (`created_at at
-- time zone 'Europe/Paris'`). Mais `marquer_appel_emis` (migration
-- 20261210090000) prenait son verrou et son compte sur le jour de `now()`.
-- Une tentative ouverte à 23:59:59 (jour J) et marquée à 00:00:01 (J+1)
-- était donc ajoutée au compteur de J sous le verrou de J+1, après un
-- comptage de J+1. Avec 19 appels déjà émis sur J, deux tentatives ouvertes
-- avant minuit et marquées après passaient toutes les deux : 21 sur J.
--
-- CONTRAT DÉSORMAIS : le jour de référence d'une tentative est calculé UNE
-- fois, EN SQL, par `(created_at at time zone 'Europe/Paris')::date`, et il
-- est le même pour le verrou, le comptage et le marquage. La route ne calcule
-- et ne transmet AUCUN jour. `created_at` n'est écrit qu'à l'insertion par
-- `ouvrir_analyse_photo` (valeur par défaut `now()`, instant de début de sa
-- transaction, le même que son `v_jour`) ; aucun rôle client n'a le privilège
-- `update` sur la table.
--
-- GARANTIE : toute pose de `appel_emis = true` sur une tentative du jour J se
-- fait sous `pg_advisory_xact_lock(élève, J)` après un recomptage de J dans la
-- même transaction. Le compteur d'un jour J ne peut donc pas dépasser
-- `plafond_technique_analyses_photo()`, quel que soit le moment du marquage.
--
-- ────────────────────────────────────────────────────────────────────────────
-- 2. LES TRANSITIONS INTERNES
-- ────────────────────────────────────────────────────────────────────────────
-- Jusqu'ici, `cloturer_analyse_photo`, `marquer_appel_emis` et
-- `reprendre_analyses_orphelines` étaient exécutables par `authenticated` :
-- la route les appelait avec le client de l'élève. L'élève pouvait donc les
-- appeler lui-même par PostgREST. Chaînes mesurées possibles :
--   · clore en `failed` une tentative `running` pendant que l'appel payant
--     tourne → le repas est libéré, le droit commercial aussi → second appel ;
--   · `reprendre_analyses_orphelines('0 seconds')` sur une tentative en vol
--     déjà marquée → `uncertain` → abandon → `failed` → repas libéré → second
--     appel. L'intervalle était choisi par l'appelant.
--
-- Les trois fonctions sont REMPLACÉES par des variantes `_serveur` :
--   · exécutables par `service_role` SEUL ;
--   · qui reçoivent l'élève en paramètre — l'élève que la route a dérivé de la
--     session authentifiée, jamais une valeur du navigateur — et vérifient que
--     la tentative lui appartient ;
--   · dont la reprise des orphelines a un âge minimal FIXE (5 minutes).
-- Les anciennes sont SUPPRIMÉES : aucun second contrat ne subsiste.
--
-- ⚠️ POURQUOI `service_role`, ET POURQUOI CE N'EST PAS UN CONTOURNEMENT. Toute
-- fonction que la route appelle avec le jeton de l'élève, l'élève peut
-- l'appeler directement. Pour qu'une transition soit hors de sa portée, il faut
-- que le serveur détienne un droit que l'élève n'a pas ; dans Supabase, ce
-- droit est la clé `service_role`, déjà employée côté serveur par d'autres
-- routes (`lib/supabase/admin.ts`, `server-only`). Elle n'est utilisée ici que
-- pour ces trois fonctions, chacune revérifiant la propriété de la tentative.
--
-- RESTENT EXÉCUTABLES PAR L'ÉLÈVE, PAR CONCEPTION :
--   · `ouvrir_analyse_photo` — demander une analyse (plafonds sous verrou) ;
--   · `enregistrer_analyse_photo` — écrire au journal une analyse réussie ;
--   · `abandonner_analyse_incertaine` — sa décision explicite sur une tentative
--     `uncertain` (décision 1.2 : SETH supporte le coût ; `appel_emis` reste
--     vrai, l'appel perdu continue de compter au plafond technique). Une
--     tentative `uncertain` ne peut plus être fabriquée par l'élève.
--   · `plafond_technique_analyses_photo()` — constante en lecture.
-- ════════════════════════════════════════════════════════════════════════════

-- ─────────────────────── 1. MARQUAGE, SUR LE JOUR DE LA TENTATIVE ───────────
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
  v_deja boolean;
  v_jour date;
  v_emis integer;
  v_maj integer;
begin
  if p_student_id is null or p_analyse_id is null then
    return false;
  end if;

  -- La tentative, à cet élève, encore en cours. `created_at` est immuable :
  -- le lire avant le verrou ne change pas le jour qu'il désigne.
  select a.created_at, a.appel_emis into v_cree, v_deja
    from public.meal_photo_analyses a
   where a.id = p_analyse_id
     and a.student_id = p_student_id
     and a.status = 'running';
  if not found then
    return false;
  end if;

  -- Déjà marquée : elle est déjà comptée, rien à ajouter.
  if v_deja then
    return true;
  end if;

  -- ⚠️ LE JOUR DE RÉFÉRENCE EST CELUI DE LA TENTATIVE, PAS CELUI DE L'HORLOGE.
  -- Une variable, trois usages : le verrou, le comptage, le marquage.
  v_jour := (v_cree at time zone 'Europe/Paris')::date;

  -- Le MÊME verrou que `ouvrir_analyse_photo` pour ce jour.
  perform pg_advisory_xact_lock(
    hashtext('analyse_photo:' || p_student_id::text),
    hashtext(v_jour::text));

  -- Relu APRÈS acquisition, sur le jour de la tentative.
  select count(*) into v_emis
    from public.meal_photo_analyses a
   where a.student_id = p_student_id
     and a.appel_emis
     and (a.created_at at time zone 'Europe/Paris')::date = v_jour;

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
  return v_maj = 1;
end;
$$;

comment on function public.marquer_appel_emis_serveur(uuid, uuid) is
  'PHOTO REPAS IA — pose appel_emis sur une tentative running de l''élève donné, JUSTE AVANT l''appel fournisseur. Le jour de référence est celui de la création de la tentative (Europe/Paris) : verrou consultatif, recomptage et marquage portent sur ce même jour — le plafond technique d''un jour ne peut pas être dépassé, même par un marquage après minuit (correction du 11/12/2026). Réservée à service_role ; l''élève est celui que la route a dérivé de la session.';

-- ─────────────────────── 2. CLÔTURE, RÉSERVÉE AU SERVEUR ────────────────────
create or replace function public.cloturer_analyse_photo_serveur(
  p_student_id uuid,
  p_analyse_id uuid,
  p_status text,
  p_model text default null,
  p_usage jsonb default null,
  p_result jsonb default null,
  p_error_code text default null
) returns boolean
  language plpgsql
  volatile
  security definer
  set search_path to 'public', 'pg_temp'
as $$
declare
  v_maj integer;
begin
  if p_student_id is null or p_analyse_id is null then
    return false;
  end if;

  -- Liste NOMMÉE des états d'arrivée. `running` n'en fait pas partie.
  if p_status not in ('succeeded', 'failed', 'uncertain') then
    return false;
  end if;

  if p_status in ('failed', 'uncertain') and coalesce(btrim(p_error_code), '') = '' then
    return false;
  end if;

  -- ⚠️ SEULE UNE TENTATIVE `running` SE CLÔT. `uncertain`, `succeeded` et
  -- `failed` sont des états d'arrivée : aucune transition n'en part ici.
  update public.meal_photo_analyses a
     set status      = p_status,
         model       = coalesce(p_model, a.model),
         usage       = coalesce(p_usage, a.usage),
         result      = case when p_status = 'succeeded' then p_result else a.result end,
         error_code  = case when p_status in ('failed', 'uncertain') then p_error_code else null end,
         finished_at = now()
   where a.id = p_analyse_id
     and a.student_id = p_student_id
     and a.status = 'running';

  get diagnostics v_maj = row_count;
  return v_maj = 1;
end;
$$;

comment on function public.cloturer_analyse_photo_serveur(uuid, uuid, text, text, jsonb, jsonb, text) is
  'PHOTO REPAS IA — clôt une tentative running de l''élève donné en succeeded, failed ou uncertain. Réservée à service_role depuis le 11/12/2026 : l''élève ne peut plus clore, requalifier ni libérer lui-même une tentative.';

-- ─────────────────────── 3. ORPHELINES, ÂGE MINIMAL FIXE ────────────────────
create or replace function public.reprendre_analyses_orphelines_serveur(
  p_student_id uuid
) returns integer
  language plpgsql
  volatile
  security definer
  set search_path to 'public', 'pg_temp'
as $$
declare
  v_ligne record;
  v_traitees integer := 0;
begin
  if p_student_id is null then
    return 0;
  end if;

  -- ⚠️ CINQ MINUTES, EN DUR. L'ancienne fonction laissait l'appelant choisir
  -- l'intervalle : `'0 seconds'` requalifiait une tentative en vol.
  for v_ligne in
    select a.id, a.appel_emis
      from public.meal_photo_analyses a
     where a.student_id = p_student_id
       and a.status = 'running'
       and a.created_at < now() - interval '5 minutes'
     for update skip locked
  loop
    update public.meal_photo_analyses a
       set status      = case when v_ligne.appel_emis then 'uncertain' else 'failed' end,
           error_code  = case when v_ligne.appel_emis
                              then 'fournisseur_etat_inconnu'
                              else 'appel_non_emis' end,
           finished_at = now()
     where a.id = v_ligne.id
       and a.status = 'running';

    v_traitees := v_traitees + 1;
  end loop;

  return v_traitees;
end;
$$;

comment on function public.reprendre_analyses_orphelines_serveur(uuid) is
  'PHOTO REPAS IA — résout les tentatives running de plus de 5 minutes de l''élève donné : uncertain si l''appel était marqué, failed sinon. Âge minimal fixe. Réservée à service_role.';

-- ─────────────────────── 4. LES ANCIENNES, SUPPRIMÉES ───────────────────────
-- ⚠️ SUPPRIMÉES, PAS SEULEMENT RÉVOQUÉES : une fonction révoquée mais présente
-- serait un second contrat, réexposable par un `grant` distrait.
drop function if exists public.cloturer_analyse_photo(uuid, text, text, jsonb, jsonb, text);
drop function if exists public.marquer_appel_emis(uuid);
drop function if exists public.reprendre_analyses_orphelines(interval);

-- ─────────────────────── 5. LES DROITS ──────────────────────────────────────
-- ⚠️ `revoke … from public` NE SUFFIT PAS DANS SUPABASE : les privilèges par
-- défaut du schéma accordent EXECUTE à anon et authenticated sur toute
-- fonction créée. On révoque donc nommément, puis on n'accorde qu'au serveur.
revoke all on function public.marquer_appel_emis_serveur(uuid, uuid) from public;
revoke all on function public.marquer_appel_emis_serveur(uuid, uuid) from anon;
revoke all on function public.marquer_appel_emis_serveur(uuid, uuid) from authenticated;
grant execute on function public.marquer_appel_emis_serveur(uuid, uuid) to service_role;

revoke all on function public.cloturer_analyse_photo_serveur(uuid, uuid, text, text, jsonb, jsonb, text) from public;
revoke all on function public.cloturer_analyse_photo_serveur(uuid, uuid, text, text, jsonb, jsonb, text) from anon;
revoke all on function public.cloturer_analyse_photo_serveur(uuid, uuid, text, text, jsonb, jsonb, text) from authenticated;
grant execute on function public.cloturer_analyse_photo_serveur(uuid, uuid, text, text, jsonb, jsonb, text) to service_role;

revoke all on function public.reprendre_analyses_orphelines_serveur(uuid) from public;
revoke all on function public.reprendre_analyses_orphelines_serveur(uuid) from anon;
revoke all on function public.reprendre_analyses_orphelines_serveur(uuid) from authenticated;
grant execute on function public.reprendre_analyses_orphelines_serveur(uuid) to service_role;
