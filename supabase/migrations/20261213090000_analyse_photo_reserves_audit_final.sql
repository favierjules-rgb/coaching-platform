-- ════════════════════════════════════════════════════════════════════════════
-- PHOTO REPAS IA — P3, RÉSERVES DE L'AUDIT INDÉPENDANT FINAL (12/12/2026)
-- ════════════════════════════════════════════════════════════════════════════
-- Source : docs/audit-independant-final-p3.md. Deux réserves touchent la base ;
-- les trois autres (R-2, R-4, R-5) sont corrigées dans le code serveur.
--
-- R-1 — REFUS DU MODÈLE SUR HTTP 200 (`stop_reason = "refusal"`).
--   Le code le classe désormais `uncertain` / `modele_refus` (repas bloqué,
--   aucune relance). La documentation du fournisseur facture certains refus
--   selon leur catégorie, règle qu'elle dit susceptible de changer : SETH
--   n'en déduit rien et CONSERVE ce que le fournisseur a rendu. `usage` avait
--   déjà sa colonne ; `stop_details` reçoit la sienne, `details_refus`.
--   ⚠️ AUCUNE CONTRAINTE SUR LES VALEURS DE `error_code` n'existe (mesuré :
--   seule la cohérence statut ↔ présence d'un code est contrainte, migration
--   20261209090000). `modele_refus` n'exige donc aucun changement de contrainte.
--
-- R-3 — JOURNAL DES RÉSOLUTIONS.
--   La migration 20261212090000 l'annonçait « append-only » et accordait
--   `select, insert` à service_role. Mesuré sur PostgreSQL 17.12 avec les
--   privilèges par défaut de Supabase : service_role y détenait ALL (select,
--   insert, update, delete, truncate, references, trigger), car `grant
--   select, insert` n'enlève rien de ce que les privilèges par défaut ont
--   déjà donné. Cette migration retire à service_role tout sauf `select`.
--   ⚠️ CE N'EST PAS UNE IMMUTABILITÉ, et le commentaire de table le dit :
--     · le propriétaire de la table (`postgres` chez Supabase) et tout
--       superutilisateur gardent tous les droits ;
--     · `resoudre_analyse_incertaine_serveur`, `security definer`, insère
--       avec les droits de son propriétaire ;
--     · les clés étrangères `on delete cascade` effacent les lignes du journal
--       quand la tentative ou l'élève est supprimé — et service_role garde le
--       droit `delete` sur `meal_photo_analyses` (non modifié ici).
-- ════════════════════════════════════════════════════════════════════════════

-- ─────────────────────── R-1. LA COLONNE `details_refus` ────────────────────
alter table public.meal_photo_analyses
  add column if not exists details_refus jsonb;

alter table public.meal_photo_analyses
  drop constraint if exists meal_photo_analyses_details_refus_objet;
alter table public.meal_photo_analyses
  add constraint meal_photo_analyses_details_refus_objet
  check (details_refus is null or jsonb_typeof(details_refus) = 'object');

comment on column public.meal_photo_analyses.details_refus is
  'PHOTO REPAS IA — stop_details d''un refus du modèle (HTTP 200, stop_reason = refusal), clés du fournisseur : type, category, explanation. Écrit uniquement pour status = uncertain et error_code = modele_refus. Trace d''audit : aucune règle de facturation n''en est déduite.';

-- ─────────────── R-1. LA CLÔTURE ACCEPTE `p_details_refus` ──────────────────
-- ⚠️ UN PARAMÈTRE DE PLUS CHANGE LA SIGNATURE : `create or replace` créerait
-- une SURCHARGE, et deux fonctions de même nom dont l'une a des valeurs par
-- défaut rendent les appels positionnels ambigus. L'ancienne est donc
-- supprimée, la nouvelle créée, puis ses droits refermés.
drop function if exists public.cloturer_analyse_photo_serveur(uuid, uuid, text, text, jsonb, jsonb, text);

create function public.cloturer_analyse_photo_serveur(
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
  -- ⚠️ `details_refus` N'EST ÉCRIT QUE POUR `uncertain` + `modele_refus`, et
  -- seulement si c'est un objet : un autre type est ignoré (null) plutôt que
  -- de faire échouer la clôture sur la contrainte — une clôture refusée
  -- laisserait la tentative `running`.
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
  return v_maj = 1;
end;
$$;

comment on function public.cloturer_analyse_photo_serveur(uuid, uuid, text, text, jsonb, jsonb, text, jsonb) is
  'PHOTO REPAS IA — clôt une tentative running de l''élève donné en succeeded, failed ou uncertain. Réservée à service_role. Depuis le 12/12/2026 (réserve R-1), conserve les stop_details d''un refus du modèle dans details_refus, pour uncertain + modele_refus seulement.';

-- ⚠️ `revoke … from public` NE SUFFIT PAS DANS SUPABASE : les privilèges par
-- défaut accordent EXECUTE à anon et authenticated sur toute fonction créée.
revoke all on function public.cloturer_analyse_photo_serveur(uuid, uuid, text, text, jsonb, jsonb, text, jsonb) from public;
revoke all on function public.cloturer_analyse_photo_serveur(uuid, uuid, text, text, jsonb, jsonb, text, jsonb) from anon;
revoke all on function public.cloturer_analyse_photo_serveur(uuid, uuid, text, text, jsonb, jsonb, text, jsonb) from authenticated;
grant execute on function public.cloturer_analyse_photo_serveur(uuid, uuid, text, text, jsonb, jsonb, text, jsonb) to service_role;

-- ─────────────────────── R-3. LES DROITS DU JOURNAL ─────────────────────────
-- service_role n'a besoin que de LIRE le journal (audit). L'écriture passe
-- par `resoudre_analyse_incertaine_serveur`, security definer.
revoke insert, update, delete, truncate, references, trigger
  on table public.meal_photo_analysis_resolutions from service_role;
grant select on table public.meal_photo_analysis_resolutions to service_role;

comment on table public.meal_photo_analysis_resolutions is
  'PHOTO REPAS IA — journal des demandes de résolution des tentatives incertaines, avec l''état AVANT chaque demande. Écrit uniquement par resoudre_analyse_incertaine_serveur (security definer). Droits (12/12/2026) : aucun pour anon et authenticated, select seul pour service_role. NON IMMUABLE : le propriétaire et les superutilisateurs gardent tous les droits, et les clés étrangères on delete cascade effacent les lignes avec la tentative ou l''élève. (Rédaction du 12/12 « append-only » : inexacte, corrigée ici.)';
