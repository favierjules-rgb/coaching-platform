-- ════════════════════════════════════════════════════════════════════════════
-- PHOTO REPAS IA — LOT P3 FINAL : L'ÉLÈVE N'ABANDONNE PLUS UNE TENTATIVE
-- INCERTAINE (12/12/2026)
-- ════════════════════════════════════════════════════════════════════════════
-- DÉCISION DÉFINITIVE : un étudiant ne peut jamais transformer lui-même une
-- tentative `uncertain` en `failed`.
--
-- ⚠️ NON APPLIQUÉE. Éprouvée uniquement sur PostgreSQL 17.12 jetable.
--
-- ────────────────────────────────────────────────────────────────────────────
-- LE MÉCANISME SUPPRIMÉ
-- ────────────────────────────────────────────────────────────────────────────
-- `abandonner_analyse_incertaine(uuid)` (migration 20261209090000), exécutable
-- par `authenticated`, faisait passer une tentative `uncertain` de l'élève à
-- `failed` (`error_code = incertaine_abandonnee`). Le repas était libéré et
-- l'élève pouvait relancer une analyse, alors que l'appel précédent avait pu
-- être traité et facturé. Elle est SUPPRIMÉE.
--
-- ────────────────────────────────────────────────────────────────────────────
-- CE QUI LA REMPLACE : UNE RÉSOLUTION SERVEUR, SUR PREUVE
-- ────────────────────────────────────────────────────────────────────────────
-- `resoudre_analyse_incertaine_serveur(élève, tentative)`, exécutable par
-- `service_role` SEUL. Elle ne fait passer une tentative `uncertain` à
-- `failed` que sur UNE preuve : `appel_emis = false`.
--
-- POURQUOI `appel_emis = false` EST UNE PREUVE FIABLE QUE RIEN N'EST PARTI :
-- l'appel fournisseur n'est invoqué (`fetch`) qu'APRÈS le retour à `true` de
-- `marquer_appel_emis_serveur`, donc après le COMMIT de `appel_emis = true`
-- (rendez-vous `avantEnvoi`, correction B-03). Si le booléen est faux, ce
-- commit n'a pas eu lieu, donc `fetch` n'a pas été appelé. L'inverse n'est pas
-- vrai : `appel_emis = true` ne prouve pas l'envoi (le serveur a pu mourir
-- juste après le marquage) — c'est pourquoi il interdit la résolution.
--
-- AUCUNE AUTRE PREUVE N'EXISTE. Le fournisseur ne permet pas de retrouver une
-- réponse perdue, et SETH ne conserve aucun identifiant de requête qui
-- permettrait de vérifier une facturation. Une tentative `uncertain` dont
-- l'appel a été marqué reste donc `uncertain` : le repas ne peut plus être
-- analysé par photo, la saisie manuelle reste ouverte. Le droit commercial
-- n'est pas consommé (`uncertain` ne compte pas dans les 10, décision 1.2) ;
-- le plafond technique, lui, compte l'appel (`appel_emis` reste vrai).
--
-- Verdicts (liste NOMMÉE) :
--   · `resolue_non_emis`   — `uncertain` et `appel_emis = false` → `failed`,
--                            `error_code = incertaine_resolue_non_emis` ;
--   · `refusee_appel_emis` — `uncertain` et `appel_emis = true` → rien ne change ;
--   · `deja_resolue`       — déjà résolue par cette fonction → rien ne change ;
--   · `etat_incompatible`  — tout autre état → rien ne change ;
--   · `introuvable`        — pas de tentative de cet élève → rien ne change,
--                            rien n'est journalisé (aucune ligne à référencer).
--
-- HISTORIQUE : chaque demande portant sur une tentative existante est
-- journalisée dans `meal_photo_analysis_resolutions`, append-only, avec l'état
-- AVANT la demande (statut, code, `appel_emis`). La ligne d'analyse n'est
-- jamais supprimée ; son `error_code` d'origine reste lisible dans le journal.
--
-- GARANTIES : idempotente (le second appel rend `deja_resolue`) ; ne touche
-- jamais `appel_emis` ni `created_at`, donc ne diminue aucun compteur ;
-- n'appelle rien à l'extérieur (une fonction SQL ne le peut pas) ; verrouille
-- la ligne (`for update`) pour qu'une clôture concurrente ne la requalifie pas
-- entre la lecture et l'écriture.
-- ════════════════════════════════════════════════════════════════════════════

-- ─────────────────────── 1. LE JOURNAL DES RÉSOLUTIONS ──────────────────────
create table if not exists public.meal_photo_analysis_resolutions (
  id uuid primary key default gen_random_uuid(),
  analysis_id uuid not null references public.meal_photo_analyses(id) on delete cascade,
  student_id uuid not null references public.students(id) on delete cascade,
  verdict text not null,
  statut_avant text not null,
  code_avant text,
  appel_emis_avant boolean not null,
  created_at timestamptz not null default now(),
  constraint meal_photo_analysis_resolutions_verdict_check
    check (verdict in ('resolue_non_emis', 'refusee_appel_emis', 'deja_resolue', 'etat_incompatible'))
);

create index if not exists meal_photo_analysis_resolutions_analyse_idx
  on public.meal_photo_analysis_resolutions (analysis_id);

-- ⚠️ AUCUN DROIT CLIENT. Les privilèges par défaut de Supabase accorderaient
-- tout — TRUNCATE compris, qui ignore la RLS — à anon et authenticated.
revoke all on table public.meal_photo_analysis_resolutions from public;
revoke all on table public.meal_photo_analysis_resolutions from anon;
revoke all on table public.meal_photo_analysis_resolutions from authenticated;
grant select, insert on table public.meal_photo_analysis_resolutions to service_role;
alter table public.meal_photo_analysis_resolutions enable row level security;

comment on table public.meal_photo_analysis_resolutions is
  'PHOTO REPAS IA — journal append-only des demandes de résolution des tentatives incertaines, avec l''état AVANT chaque demande. Écrit uniquement par resoudre_analyse_incertaine_serveur. Aucun droit client.';

-- ─────────────────────── 2. LA RÉSOLUTION, SUR PREUVE ───────────────────────
create or replace function public.resoudre_analyse_incertaine_serveur(
  p_student_id uuid,
  p_analyse_id uuid
) returns text
  language plpgsql
  volatile
  security definer
  set search_path to 'public', 'pg_temp'
as $$
declare
  v_analyse public.meal_photo_analyses;
  v_verdict text;
begin
  if p_student_id is null or p_analyse_id is null then
    return 'introuvable';
  end if;

  -- La ligne, À CET ÉLÈVE, verrouillée jusqu'à la fin de la transaction.
  select * into v_analyse
    from public.meal_photo_analyses a
   where a.id = p_analyse_id
     and a.student_id = p_student_id
     for update;
  if not found then
    return 'introuvable';
  end if;

  if v_analyse.status = 'uncertain' then
    if v_analyse.appel_emis then
      -- ⚠️ L'APPEL A PU PARTIR ET ÊTRE FACTURÉ : aucune preuve du contraire.
      v_verdict := 'refusee_appel_emis';
    else
      update public.meal_photo_analyses a
         set status     = 'failed',
             error_code = 'incertaine_resolue_non_emis'
       where a.id = p_analyse_id
         and a.status = 'uncertain'
         and not a.appel_emis;
      v_verdict := 'resolue_non_emis';
    end if;
  elsif v_analyse.status = 'failed' and v_analyse.error_code = 'incertaine_resolue_non_emis' then
    v_verdict := 'deja_resolue';
  else
    v_verdict := 'etat_incompatible';
  end if;

  insert into public.meal_photo_analysis_resolutions
    (analysis_id, student_id, verdict, statut_avant, code_avant, appel_emis_avant)
  values
    (v_analyse.id, v_analyse.student_id, v_verdict, v_analyse.status, v_analyse.error_code, v_analyse.appel_emis);

  return v_verdict;
end;
$$;

comment on function public.resoudre_analyse_incertaine_serveur(uuid, uuid) is
  'PHOTO REPAS IA — résout une tentative uncertain de l''élève donné SEULEMENT sur preuve que l''appel n''est pas parti (appel_emis = false) : elle passe alors à failed (incertaine_resolue_non_emis). Sinon, rien ne change. Idempotente, journalisée, ne touche jamais appel_emis. Réservée à service_role.';

revoke all on function public.resoudre_analyse_incertaine_serveur(uuid, uuid) from public;
revoke all on function public.resoudre_analyse_incertaine_serveur(uuid, uuid) from anon;
revoke all on function public.resoudre_analyse_incertaine_serveur(uuid, uuid) from authenticated;
grant execute on function public.resoudre_analyse_incertaine_serveur(uuid, uuid) to service_role;

-- ─────────────────────── 3. L'ABANDON PAR L'ÉLÈVE, SUPPRIMÉ ─────────────────
drop function if exists public.abandonner_analyse_incertaine(uuid);
