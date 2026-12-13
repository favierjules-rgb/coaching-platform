-- ════════════════════════════════════════════════════════════════════════
-- PHOTO REPAS IA — LOT P1 : LE DROIT D'ANALYSE
-- ════════════════════════════════════════════════════════════════════════
-- Document de référence : docs/specifications-photo-repas-ia-p0.md.
--
-- Ce lot ne contient AUCUN appel d'intelligence artificielle, aucune clé,
-- aucune capture d'image. Il pose le droit d'analyser, et rien d'autre.
--
-- ⚠️ LA RÈGLE MÉTIER EST PORTÉE PAR DEUX INDEX, PAS PAR DU CODE.
-- « Un repas = un droit, une seule analyse réussie » est une contrainte de
-- base de données. Une vérification applicative « lire puis insérer » perd
-- la course dès que deux requêtes arrivent ensemble ; un index unique, non.
-- C'est la forme que le dépôt emploie déjà pour `student_selected_store`,
-- dont le commentaire dit « au plus un magasin actif est une contrainte de
-- base de données, pas une règle applicative ».
--
-- ⚠️ ET UNE TENTATIVE EN ÉCHEC SORT DE L'INDEX. C'est ainsi, et non par une
-- écriture de remboursement, que « un échec technique ne fait pas perdre le
-- droit » est garanti. Il n'y a rien à rembourser : la ligne cesse
-- simplement d'occuper la place.

-- ── 1. LA TABLE ──────────────────────────────────────────────────────────
create table if not exists public.meal_photo_analyses (
  id uuid primary key default gen_random_uuid(),

  student_id uuid not null references public.students (id) on delete cascade,

  -- LE PORTEUR DU DROIT. `cascade` : si le repas disparaît, la tentative qui
  -- le concernait n'a plus d'objet. Aucune autre table ne porte ce droit, et
  -- surtout aucun compteur.
  consumed_meal_id uuid not null references public.consumed_meals (id) on delete cascade,

  -- Fournie par l'appelant. Deux envois de la MÊME requête retrouvent la
  -- même tentative au lieu d'en ouvrir une seconde.
  idempotency_key text not null,

  status text not null default 'running',

  -- ⚠️ NULLABLE, ET CE N'EST PAS UN OUBLI. En P1 aucun appel n'a lieu : la
  -- colonne reste vide. Elle sera renseignée par P3, à l'appel, et figée.
  model text,

  -- L'objet `usage` d'Anthropic, CONSERVÉ ENTIER.
  -- ⚠️ La liste exacte de ses champs n'a pas pu être lue dans la référence
  -- en ligne le 07/12/2026 : l'en-tête affiche « cache_creation,
  -- cache_creation_input_tokens, cache_read_input_tokens, 7 more ». Figer une
  -- liste de colonnes perdrait donc en silence tout champ nouveau ou renommé.
  -- On stocke le document tel quel et on dérive le coût à la lecture.
  usage jsonb,

  error_code text,
  result jsonb,

  created_at timestamptz not null default now(),
  finished_at timestamptz,

  -- ── Les invariants d'état ──────────────────────────────────────────────
  -- Liste NOMMÉE, jamais un joker : une valeur de statut inventée est
  -- refusée par la base.
  constraint meal_photo_analyses_status_check
    check (status in ('running', 'succeeded', 'failed')),

  -- Une tentative en cours n'a pas de fin ; une tentative terminée en a une.
  constraint meal_photo_analyses_finished_coherent
    check (
      (status = 'running' and finished_at is null)
      or (status in ('succeeded', 'failed') and finished_at is not null)
    ),

  -- Un échec porte un code, un succès n'en porte pas.
  constraint meal_photo_analyses_error_code_coherent
    check (
      (status = 'failed' and error_code is not null)
      or (status <> 'failed' and error_code is null)
    ),

  constraint meal_photo_analyses_idempotency_key_not_blank
    check (length(btrim(idempotency_key)) > 0)
);

comment on table public.meal_photo_analyses is
  'PHOTO REPAS IA — une TENTATIVE d''analyse par photo. Le droit « une analyse réussie par repas » est porté par l''index partiel meal_photo_analyses_actif_par_repas, PAS par un compteur : une ligne `failed` sort de l''index et rouvre donc le droit, sans aucune écriture de remboursement. `usage` conserve l''objet de facturation du fournisseur ENTIER, parce que la liste de ses champs n''est pas stable. Aucune image n''est stockée ici ni ailleurs : la photo transite par le serveur et n''est jamais écrite.';

comment on column public.meal_photo_analyses.consumed_meal_id is
  'Le repas qui PORTE le droit. Un repas planifié sans consumed_meal_id n''a pas encore d''identité stable, et ne reçoit donc aucun droit — c''est voulu.';

comment on column public.meal_photo_analyses.usage is
  'Objet `usage` du fournisseur, conservé INTÉGRALEMENT. Le coût se dérive à la lecture. Renseigné par P3 ; toujours NULL en P1.';

-- ── 2. LES DEUX INDEX QUI PORTENT LA RÈGLE ───────────────────────────────

-- ⚠️ INDEX 1 — « une seule analyse en cours OU réussie par repas ».
-- Le prédicat partiel EST la règle du remboursement : `failed` n'y entre
-- pas, donc une tentative échouée libère la place. Si ce prédicat devenait
-- total, un échec technique coûterait définitivement le droit.
create unique index if not exists meal_photo_analyses_actif_par_repas
  on public.meal_photo_analyses (consumed_meal_id)
  where status in ('running', 'succeeded');

-- ⚠️ INDEX 2 — idempotence. Il est TOTAL, lui, et à dessein : un renvoi de la
-- même requête doit retrouver sa tentative même si elle a échoué, au lieu
-- d'en ouvrir une seconde qui consommerait un appel payant.
create unique index if not exists meal_photo_analyses_idempotence
  on public.meal_photo_analyses (consumed_meal_id, idempotency_key);

-- Recherche par élève et par date : le plafond journalier la fait à chaque
-- ouverture. Un seul index pour les deux usages, pas trois.
create index if not exists meal_photo_analyses_eleve_date_idx
  on public.meal_photo_analyses (student_id, created_at desc);

-- ── 3. LA TRAÇABILITÉ CÔTÉ ENTRÉES DE REPAS ──────────────────────────────
-- ⚠️ `source_type` N'EST PAS TOUCHÉ, ET AUCUNE VALEUR `photo_ia` N'EST
-- AJOUTÉE. Cette colonne dit D'OÙ VIENNENT LES MACROS, pas comment la ligne
-- a été saisie. Une photo est un canal de saisie. Un aliment reconnu PUIS
-- rapproché du catalogue doit rester `catalog_food` avec son `food_id` :
-- ajouter une cinquième valeur lui ferait perdre ce lien.
alter table public.meal_entries
  add column if not exists analysis_id uuid
    references public.meal_photo_analyses (id) on delete set null;

comment on column public.meal_entries.analysis_id is
  'PHOTO REPAS IA — provenance facultative : la tentative d''analyse qui a produit cette ligne. NULLABLE et sans contrainte conditionnelle : les 2 234 lignes existantes restent valides et inchangées. `source_type` continue de décrire la SOURCE DES MACROS, jamais le canal de saisie.';

-- ── 4. PRIVILÈGES DE TABLE ───────────────────────────────────────────────
-- ⚠️ `revoke all … from authenticated` AVANT TOUT GRANT, ET CE N'EST PAS UNE
-- PRÉCAUTION DE STYLE. Supabase applique `alter default privileges in schema
-- public grant all on tables to anon, authenticated, service_role` : une
-- table neuve naît donc avec TOUS les droits pour `authenticated`, **TRUNCATE
-- COMPRIS — et TRUNCATE CONTOURNE LA RLS**. Le défaut est mesuré et
-- documenté dans 20260807090000_nutrition_recipes.sql, qui constate
-- « TRUNCATE authenticated = true » sur trois tables antérieures. On refuse
-- de le reproduire ici.
--
-- ⚠️ ET `authenticated` NE REÇOIT QUE `select`. Pas d'insert, pas d'update,
-- pas de delete : les seules écritures passent par les deux fonctions
-- `security definer` ci-dessous, qui vérifient l'appartenance, le type de
-- repas, l'unicité et le plafond. Un élève ne peut donc pas s'inventer une
-- tentative, ni basculer un statut pour se rouvrir un droit — non parce
-- qu'aucune policy ne l'y autorise, mais parce que le PRIVILÈGE lui manque.
revoke all on table public.meal_photo_analyses from public;
revoke all on table public.meal_photo_analyses from anon;
revoke all on table public.meal_photo_analyses from authenticated;
grant select on table public.meal_photo_analyses to authenticated;
grant all on table public.meal_photo_analyses to service_role;

-- ── 5. RLS ───────────────────────────────────────────────────────────────
alter table public.meal_photo_analyses enable row level security;

-- ⚠️ AUCUNE POLICY `insert`, `update` NI `delete` POUR L'ÉLÈVE, ET C'EST LE
-- CŒUR DE LA SÉCURITÉ DE CE LOT. Un élève ne peut donc ni s'attribuer un
-- `student_id`, ni ouvrir un droit sur le repas d'un autre, ni basculer son
-- propre statut en `failed` pour se rouvrir un droit. Les seules écritures
-- possibles passent par les deux fonctions ci-dessous, qui vérifient tout.
drop policy if exists "meal_photo_analyses_read_own_student" on public.meal_photo_analyses;
create policy "meal_photo_analyses_read_own_student" on public.meal_photo_analyses
  for select to authenticated
  using (student_id = public.current_student_id());

drop policy if exists "meal_photo_analyses_select_own_coach" on public.meal_photo_analyses;
create policy "meal_photo_analyses_select_own_coach" on public.meal_photo_analyses
  for select to authenticated
  using (student_id in (select public.student_ids_nutrition_lecture()));

drop policy if exists "meal_photo_analyses_manage_admin" on public.meal_photo_analyses;
create policy "meal_photo_analyses_manage_admin" on public.meal_photo_analyses
  for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

-- ── 6. LE VERDICT, ET LES DEUX FONCTIONS ─────────────────────────────────

-- Un verdict plutôt qu'une exception : l'appelant TypeScript peut alors
-- l'épuiser au compilateur (`const jamais: never`), ce qu'un message
-- d'erreur ne permet pas.
do $$
begin
  if not exists (select 1 from pg_type where typname = 'verdict_analyse_photo') then
    create type public.verdict_analyse_photo as (
      code text,
      analyse_id uuid,
      analyses_du_jour integer
    );
  end if;
end $$;

comment on type public.verdict_analyse_photo is
  'PHOTO REPAS IA — issue d''une demande d''ouverture. `code` vaut ouverte | idempotent | en_cours | deja_faite | plafond_atteint | repas_inconnu. Liste NOMMÉE : le TypeScript l''épuise au compilateur.';

-- ⚠️ LE PLAFOND JOURNALIER SE COMPTE EN HEURE DE PARIS, pas en UTC.
-- `Europe/Paris` est le fuseau métier du projet : la colonne
-- `appointments.timezone` y a sa valeur par défaut, et les rappels
-- s'expriment déjà `(current_date + time '08:00') at time zone 'Europe/Paris'`.
-- Compter en UTC déplacerait la frontière de la journée d'une ou deux heures
-- selon la saison, et un élève qui dîne à 23 h 30 en été verrait son quota
-- imputé au lendemain.
--
-- ⚠️ CHANGEMENTS D'HEURE. `at time zone 'Europe/Paris'` suit la base de
-- fuseaux de PostgreSQL : la journée du passage à l'heure d'hiver dure 25 h,
-- celle du passage à l'heure d'été 23 h. Le plafond reste « 10 par journée
-- civile parisienne », ce qui est la règle que lit un humain. Aucune
-- correction n'est appliquée, et c'est délibéré.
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
  v_nouvelle_id uuid;
  v_verdict public.verdict_analyse_photo;
begin
  v_student_id := public.current_student_id();
  if v_student_id is null then
    v_verdict := row('repas_inconnu', null, 0)::public.verdict_analyse_photo;
    return v_verdict;
  end if;

  -- ⚠️ APPARTENANCE ET TYPE DE REPAS, DANS LA MÊME LECTURE. Le repas doit
  -- être celui de l'appelant : on ne fait pas confiance à l'identifiant
  -- reçu. Et son `kind` est vérifié contre une liste NOMMÉE — un type de
  -- repas ajouté plus tard devra être autorisé explicitement.
  select cm.kind into v_kind
    from public.consumed_meals cm
   where cm.id = p_consumed_meal_id
     and cm.student_id = v_student_id;

  if v_kind is null or v_kind not in ('prescribed', 'student') then
    v_verdict := row('repas_inconnu', null, 0)::public.verdict_analyse_photo;
    return v_verdict;
  end if;

  v_jour := (now() at time zone 'Europe/Paris')::date;

  -- ⚠️ LE VERROU EST LA GARANTIE DU PLAFOND, ET LUI SEUL.
  -- Les index uniques protègent « une analyse par repas » ; ils ne peuvent
  -- rien pour « dix analyses par jour », qui est un COMPTAGE. Deux
  -- transactions simultanées liraient toutes deux « 9 » et insèreraient
  -- toutes deux : onze. Ce verrou, pris par (élève, jour), les met en file.
  -- Il est `xact` : il tombe avec la transaction, jamais oublié.
  perform pg_advisory_xact_lock(
    hashtext('analyse_photo:' || v_student_id::text),
    hashtext(v_jour::text)
  );

  -- Idempotence D'ABORD : un renvoi de la même requête ne doit jamais être
  -- refusé pour une raison qui n'existe que parce qu'il a déjà réussi.
  select * into v_existante
    from public.meal_photo_analyses a
   where a.consumed_meal_id = p_consumed_meal_id
     and a.idempotency_key = p_idempotency_key;

  if found then
    v_verdict := row('idempotent', v_existante.id, 0)::public.verdict_analyse_photo;
    return v_verdict;
  end if;

  -- Une tentative active sur ce repas ?
  select * into v_existante
    from public.meal_photo_analyses a
   where a.consumed_meal_id = p_consumed_meal_id
     and a.status in ('running', 'succeeded');

  if found then
    if v_existante.status = 'running' then
      v_verdict := row('en_cours', v_existante.id, 0)::public.verdict_analyse_photo;
    else
      v_verdict := row('deja_faite', v_existante.id, 0)::public.verdict_analyse_photo;
    end if;
    return v_verdict;
  end if;

  -- Le plafond. `failed` n'est pas compté : un échec n'a rien consommé chez
  -- SETH, même s'il a pu coûter un appel chez le fournisseur.
  select count(*) into v_actives
    from public.meal_photo_analyses a
   where a.student_id = v_student_id
     and a.status in ('running', 'succeeded')
     and (a.created_at at time zone 'Europe/Paris')::date = v_jour;

  if v_actives >= 10 then
    v_verdict := row('plafond_atteint', null, v_actives)::public.verdict_analyse_photo;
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
  'PHOTO REPAS IA — ouvre une tentative, ou dit pourquoi elle ne s''ouvre pas. Transactionnelle : appartenance, type de repas, idempotence, unicité et plafond journalier (10, heure de Paris) sont évalués sous un verrou consultatif pris par (élève, jour). Ne lève jamais d''exception métier : elle rend un verdict, que l''appelant épuise au compilateur.';

-- Clôture — la SEULE transition autorisée, et elle part toujours de `running`.
create or replace function public.cloturer_analyse_photo(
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
  v_student_id uuid;
  v_maj integer;
begin
  v_student_id := public.current_student_id();
  if v_student_id is null then
    return false;
  end if;

  -- Liste NOMMÉE des états d'arrivée. `running` n'en fait pas partie : on ne
  -- rouvre pas une tentative, on en ouvre une autre.
  if p_status not in ('succeeded', 'failed') then
    return false;
  end if;

  -- ⚠️ `where status = 'running'` EST LA TRANSITION. Une tentative déjà
  -- close ne peut pas être rejouée, ni par une relance, ni par un élève
  -- qui rappellerait la fonction : la clause ne trouve rien, zéro ligne
  -- est mise à jour, et la fonction rend `false`.
  update public.meal_photo_analyses a
     set status      = p_status,
         model       = coalesce(p_model, a.model),
         usage       = coalesce(p_usage, a.usage),
         result      = case when p_status = 'succeeded' then p_result else a.result end,
         error_code  = case when p_status = 'failed' then coalesce(p_error_code, 'inconnu') else null end,
         finished_at = now()
   where a.id = p_analyse_id
     and a.student_id = v_student_id
     and a.status = 'running';

  get diagnostics v_maj = row_count;
  return v_maj = 1;
end;
$$;

comment on function public.cloturer_analyse_photo(uuid, text, text, jsonb, jsonb, text) is
  'PHOTO REPAS IA — clôt une tentative EN COURS de l''appelant, en succès ou en échec. Toute autre transition est refusée par la clause `status = ''running''` : une tentative close ne se rejoue pas. Rend `true` si et seulement si une ligne a changé.';

-- ── 7. DROITS D'EXÉCUTION DES FONCTIONS ──────────────────────────────────
-- Convention du dépôt (migration B2) : on retire à `public` et à `anon`, on
-- laisse à `authenticated`. Ces fonctions sont `security definer` : sans ce
-- retrait, un visiteur anonyme pourrait les appeler.
revoke execute on function public.ouvrir_analyse_photo(uuid, text) from public;
revoke execute on function public.ouvrir_analyse_photo(uuid, text) from anon;
revoke execute on function public.cloturer_analyse_photo(uuid, text, text, jsonb, jsonb, text) from public;
revoke execute on function public.cloturer_analyse_photo(uuid, text, text, jsonb, jsonb, text) from anon;
grant execute on function public.ouvrir_analyse_photo(uuid, text) to authenticated;
grant execute on function public.cloturer_analyse_photo(uuid, text, text, jsonb, jsonb, text) to authenticated;

-- ⚠️ AUCUNE TÂCHE PLANIFIÉE N'EST CRÉÉE ICI. Les tentatives `running`
-- orphelines — processus interrompu après l'insertion — se repèrent par
-- `status = 'running' and created_at < now() - interval '5 minutes'`. Leur
-- reprise appartient à P3, qui saura si l'appel a été facturé ; la basculer
-- ici en `failed` rouvrirait un droit alors que l'appel peut être en vol.
