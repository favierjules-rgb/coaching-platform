-- ============================================================================
-- PERFORMANCES — LOT 2, OPTIMISATION B : LECTURE DES AFFECTATIONS DE
-- DOCUMENTS PAR ENSEMBLES CALCULÉS UNE FOIS PAR CATÉGORIE.
-- Branche perf/lot2-vague1-sql. Décembre 2026.
-- Source : audit « Lot 2 — Audit SQL / RLS » (document de projet
-- `claude/lot2-audit-sql-rls.md`, optimisation B, sections 3, 4, 7, 8 et
-- annexe B).
-- ============================================================================
--
-- CE QUI CHANGE : une fonction `rls_interne.documents_atteignables(text)` et la
-- politique `document_assignments_select_self_or_staff`.
--
-- CE QUI NE CHANGE PAS : les politiques d'écriture des affectations
-- (`affectation_document_ecrivable`), les politiques de `documents`, les
-- politiques Storage, `document_ids_lecture()` / `_ecriture()`, les fonctions
-- existantes, les politiques calendrier et notifications, les données.
--
-- ⚠️ ÉCARTS AVEC LE PROTOTYPE DE L'AUDIT : schéma `rls_interne` au lieu de
-- `proto`, EXECUTE pour `authenticated` seulement (le prototype l'accordait à
-- `anon`, inutilement : la politique ne vise que `authenticated`), et contrôle
-- de la permission de catégorie DANS la fonction (raison en section 2).
set local search_path = public;
set local lock_timeout = '10s';

-- ════════════════════════════════════════════════════════════════════════════
-- 0. PRÉCONDITIONS
-- ════════════════════════════════════════════════════════════════════════════
-- ⚠️ Empreintes relevées le 19/12/2026 sur la base reconstruite depuis la
-- branche (origin/main fbe0001 + vague 1 + H), sous `search_path = public`.
create temp table b_attendu_avant (t text, p text, h text) on commit drop;
insert into b_attendu_avant (t, p, h) values
  ('document_assignments', 'document_assignments_select_self_or_staff', '2d37a1e456324c656f2e72bdba5ce097');
create temp table b_hors_perimetre on commit drop as
  select schemaname::text s, tablename::text t, policyname::text p, md5(cmd||':'||permissive||':'||roles::text||':'||coalesce(qual,'∅')||'|'||coalesce(with_check,'∅')) h
    from pg_policies
   where (schemaname, tablename, policyname) not in (select 'public', t, p from b_attendu_avant);

do $pre$
declare v_ecarts text;
begin
  select string_agg(a.t||'.'||a.p, ', ') into v_ecarts
    from b_attendu_avant a
    left join (select tablename::text t, policyname::text p, md5(cmd||':'||permissive||':'||roles::text||':'||coalesce(qual,'∅')||'|'||coalesce(with_check,'∅')) h
                 from pg_policies where schemaname = 'public') e using (t, p)
   where e.h is distinct from a.h;
  if v_ecarts is not null then
    raise exception 'B — écart avec l''état attendu, migration annulée : %', v_ecarts;
  end if;
  if to_regprocedure('rls_interne.documents_atteignables(text)') is not null then
    raise exception 'B — rls_interne.documents_atteignables(text) existe déjà';
  end if;
  -- Le schéma, s'il existe déjà (B après E), doit avoir exactement les droits posés par E.
  if exists (select 1 from pg_namespace where nspname = 'rls_interne')
     and (select nspacl::text from pg_namespace where nspname = 'rls_interne')
         is distinct from '{postgres=UC/postgres,authenticated=U/postgres}' then
    raise exception 'B — droits inattendus sur le schéma rls_interne';
  end if;
end
$pre$;

-- ════════════════════════════════════════════════════════════════════════════
-- 1. SCHÉMA INTERNE — NON EXPOSÉ PAR POSTGREST
-- ════════════════════════════════════════════════════════════════════════════
-- Même schéma et mêmes droits que la migration E. Les instructions sont
-- idempotentes, pour que B s'applique avec ou sans E (mesure séparée).
-- ⚠️ `supabase/config.toml` expose `public` et `graphql_public` seulement.
-- Liste réellement configurée en production : à confirmer dans le tableau de
-- bord (API → Exposed schemas).
create schema if not exists rls_interne;
revoke all on schema rls_interne from public;
grant usage on schema rls_interne to authenticated;

-- ════════════════════════════════════════════════════════════════════════════
-- 2. `documents_atteignables(catégorie)` — UN ENSEMBLE PAR CATÉGORIE
-- ════════════════════════════════════════════════════════════════════════════
-- « Atteignable » reprend mot pour mot les deux voies de
-- `affectation_document_lisible` (20261025090000) : propriétaire dans la
-- portée, ou voie P13-B `document_ids_lecture()`, inchangée.
--
-- ⚠️ ÉCART VOLONTAIRE AVEC LE PROTOTYPE DE L'AUDIT : la fonction exige AUSSI la
-- permission de lecture de la catégorie (`administratif` → `suivi_eleve`).
-- Sans elle, un appel direct rendrait à un collaborateur les identifiants des
-- documents des coachs de sa portée dans une catégorie qu'il ne peut pas
-- lire. Avec elle, la fonction ne rend que des documents que l'appelant lit
-- déjà par `documents_manage_staff_select` : (propriétaire dans la portée ET
-- catégorie permise), ou affectation à un élève de sa portée pour cette
-- catégorie (`document_ids_lecture()`). Dans la politique, cette condition
-- doublonne la permission déjà exigée par chaque branche : `X ET X = X`.
create function rls_interne.documents_atteignables(p_categorie text)
returns setof uuid
language sql
stable
security definer
set search_path = public, pg_temp
as $fn$
  select d.id
    from public.documents d
   where d.category = p_categorie
     and coalesce(
           (case p_categorie
              when 'nutrition'     then 'nutrition'
              when 'entrainement'  then 'entrainement'
              when 'administratif' then 'suivi_eleve'
            end) in (select public.categories_lecture()),
           false)
     and ( (d.coach_id is not null and d.coach_id in (select public.coach_ids_portee()))
           or d.id in (select public.document_ids_lecture()) );
$fn$;

revoke execute on function rls_interne.documents_atteignables(text) from public;
grant  execute on function rls_interne.documents_atteignables(text) to authenticated;

-- ════════════════════════════════════════════════════════════════════════════
-- 3. LA POLITIQUE DE LECTURE DES AFFECTATIONS
-- ════════════════════════════════════════════════════════════════════════════
-- Avant : `(student_id = élève) OR affectation_document_lisible(document_id,
-- student_id)`, fonction appelée À CHAQUE LIGNE et qui recalcule à chaque
-- appel `document_ids_lecture()` et les ensembles d'élèves.
-- Après : les mêmes conditions, distribuées par catégorie, avec des ensembles
-- calculés une fois par requête.
--
-- Équivalence : `affectation_document_lisible(doc, élève)` =
--   is_admin() OU ∃ d (d.id = doc ∧ atteignable(d) ∧ branche(d.category, élève)).
-- `documents.id` est unique et `documents.category` est limitée par CHECK à
-- 'nutrition', 'entrainement', 'administratif' : le ∃ se distribue exactement
-- en trois branches, `d.category = c` étant porté par `documents_atteignables(c)`.
-- ⚠️ Mesuré : cette politique était la SEULE à appeler
-- `affectation_document_lisible` (aucune autre politique, aucune autre
-- fonction). Elle n'est plus appelée après B, mais n'est ni modifiée ni
-- supprimée : la retirer sortirait du périmètre de ce lot.
alter policy document_assignments_select_self_or_staff on public.document_assignments
  using (
    (student_id = (select public.current_student_id()))
    or coalesce((select public.is_admin()), false)
    or ( document_id in (select rls_interne.documents_atteignables('nutrition'))
         and coalesce('nutrition' in (select public.categories_lecture()), false)
         and student_id in (select public.student_ids_nutrition_lecture()) )
    or ( document_id in (select rls_interne.documents_atteignables('entrainement'))
         and coalesce('entrainement' in (select public.categories_lecture()), false)
         and student_id in (select public.student_ids_entrainement_lecture()) )
    or ( document_id in (select rls_interne.documents_atteignables('administratif'))
         and coalesce('suivi_eleve' in (select public.categories_lecture()), false)
         and student_id in (select public.student_ids_suivi_eleve_lecture()) ) );

-- ════════════════════════════════════════════════════════════════════════════
-- POSTCONDITIONS
-- ════════════════════════════════════════════════════════════════════════════
create temp table b_attendu_apres (t text, p text, h text) on commit drop;
insert into b_attendu_apres (t, p, h) values
  ('document_assignments', 'document_assignments_select_self_or_staff', '734315c33ef01631cd1c113370566215');
do $post$
declare v_ecarts text; v_n int;
begin
  -- 1. Les politiques modifiées ont exactement la définition testée.
  select string_agg(a.t||'.'||a.p, ', ') into v_ecarts
    from b_attendu_apres a
    left join (select tablename::text t, policyname::text p, md5(cmd||':'||permissive||':'||roles::text||':'||coalesce(qual,'∅')||'|'||coalesce(with_check,'∅')) h
                 from pg_policies where schemaname = 'public') e using (t, p)
   where e.h is distinct from a.h;
  if v_ecarts is not null then raise exception 'B — définition inattendue : %', v_ecarts; end if;
  -- 2. Aucune autre politique, de quelque schéma que ce soit, n'a bougé.
  select count(*) into v_n from b_hors_perimetre h
    full join (select schemaname::text s, tablename::text t, policyname::text p, md5(cmd||':'||permissive||':'||roles::text||':'||coalesce(qual,'∅')||'|'||coalesce(with_check,'∅')) h
                 from pg_policies
                where (schemaname, tablename, policyname) not in (select 'public', t, p from b_attendu_avant)) e
      using (s, t, p)
   where h.h is distinct from e.h;
  if v_n <> 0 then raise exception 'B — % politique(s) hors périmètre modifiée(s)', v_n; end if;
  -- 3. Schéma : propriétaire postgres, USAGE pour authenticated seulement.
  if (select nspacl::text from pg_namespace where nspname = 'rls_interne')
       is distinct from '{postgres=UC/postgres,authenticated=U/postgres}'
     or (select nspowner::regrole::text from pg_namespace where nspname = 'rls_interne') <> 'postgres' then
    raise exception 'B — droits inattendus sur le schéma rls_interne';
  end if;
  -- 4. Fonctions : STABLE, SECURITY DEFINER, search_path figé, propriétaire
  --    postgres, EXECUTE pour postgres et authenticated SEULEMENT (ni PUBLIC,
  --    ni anon, ni service_role).
  select count(*) into v_n
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'rls_interne'
     and p.oid in (to_regprocedure('rls_interne.documents_atteignables(text)'))
     and p.prosecdef and p.provolatile = 's' and p.proretset
     and p.proconfig = array['search_path=public, pg_temp']
     and p.proowner = 'postgres'::regrole
     and p.proacl::text = '{postgres=X/postgres,authenticated=X/postgres}';
  if v_n <> 1 then
    raise exception 'B — fonctions mal déclarées : % conforme(s) sur 1', v_n;
  end if;
  if has_function_privilege('anon', 'rls_interne.documents_atteignables(text)', 'execute')
     or has_schema_privilege('anon', 'rls_interne', 'usage') then
    raise exception 'B — anon peut atteindre rls_interne';
  end if;
end
$post$;
