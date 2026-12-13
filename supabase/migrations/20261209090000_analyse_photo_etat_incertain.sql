-- ════════════════════════════════════════════════════════════════════════════
-- P3 — CORRECTIONS DE L'AUDIT INDÉPENDANT : l'état INCERTAIN, le compteur
--      technique, la reprise des orphelines et l'écriture atomique du journal
-- ════════════════════════════════════════════════════════════════════════════
-- Migration créée le 09/12/2026. NON APPLIQUÉE : ni en production, ni sur une
-- branche Supabase, ni sur un projet de test.
--
-- Elle répond à cinq anomalies du rapport `docs/audit-independant-p3.md` :
--   A-P3-01  le réessai était impossible, et le contournement facturait deux
--            fois (idempotence trouvée sans filtre de statut) ;
--   A-P3-02  aucune reprise des tentatives `running` orphelines ;
--   A-P3-03  validation du journal non atomique, et rejeu dupliquant ;
--   A-P3-04  le plafond de dix ne bornait pas la dépense ;
--   A-P3-07  `meal_entries.analysis_id` n'était jamais renseigné.
--
-- ⚠️ MIGRATION CORRECTIVE, ET NON RÉÉCRITURE DES PRÉCÉDENTES. P1
-- (20261207090000) et la correction A-01 (20261208090000) restent telles
-- qu'elles ont été écrites : l'historique dit ce qui a été cru à chaque étape,
-- et une migration déjà appliquée ailleurs ne doit jamais changer sous les
-- pieds de qui l'a appliquée.
--
-- ⚠️ AUCUN PRIVILÈGE N'EST ÉLARGI. Les trois fonctions nouvelles suivent la
-- convention du dépôt : `security definer`, `set search_path`, `revoke` de
-- `public` et de `anon`, `grant` à `authenticated` seul. Aucune n'accepte
-- d'identifiant d'élève : toutes dérivent l'identité par
-- `public.current_student_id()`.
-- ════════════════════════════════════════════════════════════════════════════

-- ── 1. LE QUATRIÈME STATUT ────────────────────────────────────────────────
--
-- ⚠️ `uncertain` N'EST PAS UN ÉCHEC, ET C'EST TOUTE LA DIFFÉRENCE. Il dit :
-- « la demande est partie chez le fournisseur, et nous ne savons pas ce qu'il
-- en a fait ». Un échec certain libère le repas ; un état incertain le
-- bloque, parce que relancer reviendrait à payer une seconde fois un travail
-- peut-être déjà fait. Aucune API documentée ne permet de retrouver le
-- résultat d'un appel perdu : on ne l'invente donc pas, on demande une
-- décision à l'élève.

alter table public.meal_photo_analyses
  drop constraint if exists meal_photo_analyses_status_check;

alter table public.meal_photo_analyses
  add constraint meal_photo_analyses_status_check
    check (status in ('running', 'succeeded', 'failed', 'uncertain'));

-- `finished_at` est posé pour TOUT état d'arrivée, `uncertain` compris : une
-- tentative incertaine est arrêtée, pas en cours.
alter table public.meal_photo_analyses
  drop constraint if exists meal_photo_analyses_finished_coherent;

alter table public.meal_photo_analyses
  add constraint meal_photo_analyses_finished_coherent
    check (
      (status = 'running' and finished_at is null)
      or (status in ('succeeded', 'failed', 'uncertain') and finished_at is not null)
    );

-- ⚠️ UN ÉTAT INCERTAIN DOIT DIRE POURQUOI IL L'EST. Sans `error_code`, on ne
-- distinguerait pas un délai dépassé d'une coupure réseau ni d'un processus
-- tué — or la résolution n'est pas la même.
alter table public.meal_photo_analyses
  drop constraint if exists meal_photo_analyses_error_code_coherent;

alter table public.meal_photo_analyses
  add constraint meal_photo_analyses_error_code_coherent
    check (
      (status in ('failed', 'uncertain') and error_code is not null)
      or (status not in ('failed', 'uncertain') and error_code is null)
    );

-- ── 2. LE MARQUEUR FINANCIER ──────────────────────────────────────────────
--
-- ⚠️ CE BOOLÉEN EST LE SEUL FAIT QUI COMPTE POUR LA FACTURE. Le statut dit ce
-- que SETH a pu conclure ; `appel_emis` dit si la requête est partie. Les deux
-- ne coïncident pas : un `failed` peut avoir été facturé (réponse non
-- conforme) et un autre pas (MIME refusé avant envoi). Compter la dépense sur
-- le statut, comme le faisait P3, laissait filer les appels échoués —
-- anomalie A-P3-04.
alter table public.meal_photo_analyses
  add column if not exists appel_emis boolean not null default false;

comment on column public.meal_photo_analyses.appel_emis is
  'PHOTO REPAS IA — vrai dès que la requête a été remise au fournisseur, donc dès qu''elle est potentiellement facturée. Posé par `marquer_appel_emis` AVANT le `fetch`, jamais après : une requête partie dont le processus meurt doit rester comptée. C''est ce booléen, et non le statut, qui alimente le plafond technique de dépense.';

-- ── 3. LES INDEX, ÉTENDUS À L'ÉTAT INCERTAIN ──────────────────────────────
--
-- ⚠️ UNE TENTATIVE INCERTAINE OCCUPE LE REPAS. Sans cela, l'élève relancerait
-- immédiatement et paierait deux fois le même repas — exactement le défaut
-- A-P3-01.
drop index if exists public.meal_photo_analyses_actif_par_repas;

create unique index meal_photo_analyses_actif_par_repas
  on public.meal_photo_analyses (consumed_meal_id)
  where status in ('running', 'succeeded', 'uncertain');

-- ⚠️ L'IDEMPOTENCE DEVIENT PARTIELLE, ET C'EST LA CORRECTION DE A-P3-01.
-- L'index total de P1 interdisait toute seconde ligne portant la même clé sur
-- un repas : après un échec CERTAIN, un réessai légitime était donc
-- impossible, et `ouvrir_analyse_photo` rendait `idempotent` sur une
-- tentative morte. Restreint aux états actifs, l'index garde ce qu'il
-- protégeait — jamais deux tentatives VIVANTES pour une même clé, donc jamais
-- de double appel sur un renvoi de requête — et laisse repartir une clé dont
-- la tentative a échoué sans rien coûter.
drop index if exists public.meal_photo_analyses_idempotence;

create unique index meal_photo_analyses_idempotence
  on public.meal_photo_analyses (consumed_meal_id, idempotency_key)
  where status in ('running', 'succeeded', 'uncertain');

-- Le compteur technique interroge (élève, jour, appel_emis) à chaque
-- ouverture : un index partiel sert cette lecture sans peser sur les
-- insertions des tentatives non émises.
create index if not exists meal_photo_analyses_appels_emis_idx
  on public.meal_photo_analyses (student_id, created_at)
  where appel_emis;

-- ── 4. LE PLAFOND TECHNIQUE ───────────────────────────────────────────────
--
-- ⚠️ DEUX PLAFONDS, DEUX NATURES. Le droit commercial de l'élève reste de DIX
-- analyses réussies ou en cours par jour parisien : c'est ce qu'il a acheté.
-- Le plafond technique borne les APPELS POTENTIELLEMENT FACTURÉS du même
-- jour, parce qu'un échec après envoi coûte de l'argent sans consommer de
-- droit. Sans lui, la cadence de route (12 par quart d'heure) était la seule
-- borne de dépense, soit jusqu'à 1 152 appels par jour pour un plafond
-- affiché de dix.
--
-- ⚠️ VINGT EST UN CHOIX CONSERVATEUR, PAS UNE VALEUR MESURÉE, et il attend
-- une décision du propriétaire du projet. Il laisse dix réessais par jour
-- au-delà des dix analyses dues, ce qui couvre une panne fournisseur passagère
-- sans ouvrir le robinet. Le changer ne demande que de modifier cette
-- fonction et la constante TypeScript jumelle.
create or replace function public.plafond_technique_analyses_photo()
returns integer
  language sql
  immutable
  set search_path to 'public', 'pg_temp'
as $$ select 20 $$;

comment on function public.plafond_technique_analyses_photo() is
  'PHOTO REPAS IA — nombre maximal d''APPELS POTENTIELLEMENT FACTURÉS par élève et par jour parisien. Distinct du droit commercial (dix analyses). Valeur conservatoire de 20, à confirmer par le propriétaire du projet.';

revoke execute on function public.plafond_technique_analyses_photo() from public;
revoke execute on function public.plafond_technique_analyses_photo() from anon;
grant execute on function public.plafond_technique_analyses_photo() to authenticated;

-- ── 5. OUVERTURE, TROISIÈME RÉDACTION ─────────────────────────────────────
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
  -- Correction A-01 : la clé vide est refusée avant tout, verrou compris.
  if p_idempotency_key is null or length(btrim(p_idempotency_key)) = 0 then
    v_verdict := row('cle_invalide', null, 0)::public.verdict_analyse_photo;
    return v_verdict;
  end if;

  v_student_id := public.current_student_id();
  if v_student_id is null then
    v_verdict := row('repas_inconnu', null, 0)::public.verdict_analyse_photo;
    return v_verdict;
  end if;

  -- Appartenance et type de repas dans la même lecture : l'identifiant reçu
  -- n'est jamais cru.
  select cm.kind into v_kind
    from public.consumed_meals cm
   where cm.id = p_consumed_meal_id
     and cm.student_id = v_student_id;

  if v_kind is null or v_kind not in ('prescribed', 'student') then
    v_verdict := row('repas_inconnu', null, 0)::public.verdict_analyse_photo;
    return v_verdict;
  end if;

  v_jour := (now() at time zone 'Europe/Paris')::date;

  -- Tout ce qui suit est sérialisé par élève et par jour : c'est ce verrou
  -- qui rend les deux plafonds vrais sous concurrence, et non les `count`.
  perform pg_advisory_xact_lock(
    hashtext('analyse_photo:' || v_student_id::text),
    hashtext(v_jour::text));

  -- ⚠️ IDEMPOTENCE FILTRÉE SUR LES ÉTATS ACTIFS — CORRECTION A-P3-01.
  -- P1 cherchait la clé sans regarder le statut : une tentative morte rendait
  -- `idempotent` et interdisait tout réessai. Désormais seule une tentative
  -- VIVANTE court-circuite — ce qui est bien le rôle d'une clé
  -- d'idempotence : empêcher un double appel, pas une reprise légitime.
  select * into v_existante
    from public.meal_photo_analyses a
   where a.consumed_meal_id = p_consumed_meal_id
     and a.idempotency_key = p_idempotency_key
     and a.status in ('running', 'succeeded', 'uncertain');

  if found then
    v_verdict := row('idempotent', v_existante.id, 0)::public.verdict_analyse_photo;
    return v_verdict;
  end if;

  -- Une tentative active sur ce repas, quelle qu'en soit la clé ?
  select * into v_existante
    from public.meal_photo_analyses a
   where a.consumed_meal_id = p_consumed_meal_id
     and a.status in ('running', 'succeeded', 'uncertain');

  if found then
    if v_existante.status = 'running' then
      v_verdict := row('en_cours', v_existante.id, 0)::public.verdict_analyse_photo;
    elsif v_existante.status = 'uncertain' then
      -- ⚠️ CODE DISTINCT, ET AUCUN RÉESSAI AUTOMATIQUE. L'écran doit expliquer
      -- que le résultat est à vérifier et proposer une résolution explicite.
      v_verdict := row('incertaine', v_existante.id, 0)::public.verdict_analyse_photo;
    else
      v_verdict := row('deja_faite', v_existante.id, 0)::public.verdict_analyse_photo;
    end if;
    return v_verdict;
  end if;

  -- Droit commercial : dix analyses réussies ou en cours par jour parisien.
  -- `failed` et `uncertain` n'en consomment pas — une panne ne se paie pas en
  -- droits, décision 1.2.
  select count(*) into v_actives
    from public.meal_photo_analyses a
   where a.student_id = v_student_id
     and a.status in ('running', 'succeeded')
     and (a.created_at at time zone 'Europe/Paris')::date = v_jour;

  if v_actives >= 10 then
    v_verdict := row('plafond_atteint', null, v_actives)::public.verdict_analyse_photo;
    return v_verdict;
  end if;

  -- ⚠️ PLAFOND TECHNIQUE — CORRECTION A-P3-04. Compte les appels PARTIS, quel
  -- que soit leur statut d'arrivée. Une erreur survenue AVANT l'envoi ne le
  -- consomme pas : `appel_emis` reste faux dans ce cas.
  select count(*) into v_emis
    from public.meal_photo_analyses a
   where a.student_id = v_student_id
     and a.appel_emis
     and (a.created_at at time zone 'Europe/Paris')::date = v_jour;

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
  'PHOTO REPAS IA — ouvre une tentative, ou dit pourquoi elle ne s''ouvre pas. `code` vaut ouverte | idempotent | en_cours | deja_faite | incertaine | plafond_atteint | plafond_technique_atteint | repas_inconnu | cle_invalide. Transactionnelle : appartenance, type de repas, idempotence (restreinte aux états ACTIFS), unicité par repas, droit commercial (dix) et plafond technique d''appels émis sont évalués sous un verrou consultatif pris par (élève, jour). Ne lève jamais d''exception métier.';

comment on type public.verdict_analyse_photo is
  'PHOTO REPAS IA — issue d''une demande d''ouverture. `code` vaut ouverte | idempotent | en_cours | deja_faite | incertaine | plafond_atteint | plafond_technique_atteint | repas_inconnu | cle_invalide. Liste NOMMÉE : le TypeScript l''épuise au compilateur.';

-- ── 6. MARQUER L'APPEL COMME ÉMIS ─────────────────────────────────────────
--
-- ⚠️ APPELÉE AVANT LE `fetch`, JAMAIS APRÈS. Si le processus meurt entre le
-- marquage et l'envoi, on aura compté un appel qui n'est pas parti : c'est
-- l'erreur acceptable. L'inverse — marquer après réception — ne compterait
-- jamais les appels dont la réponse est perdue, c'est-à-dire précisément ceux
-- qu'il faut compter.
create or replace function public.marquer_appel_emis(p_analyse_id uuid)
returns boolean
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

  update public.meal_photo_analyses a
     set appel_emis = true
   where a.id = p_analyse_id
     and a.student_id = v_student_id
     and a.status = 'running';

  get diagnostics v_maj = row_count;
  return v_maj = 1;
end;
$$;

comment on function public.marquer_appel_emis(uuid) is
  'PHOTO REPAS IA — marque une tentative EN COURS de l''appelant comme potentiellement facturée. Appelée juste AVANT la requête au fournisseur. Idempotente : réappliquée, elle remet la même valeur et rend `true` tant que la tentative est `running`.';

revoke execute on function public.marquer_appel_emis(uuid) from public;
revoke execute on function public.marquer_appel_emis(uuid) from anon;
grant execute on function public.marquer_appel_emis(uuid) to authenticated;

-- ── 7. CLÔTURE, ÉTENDUE À L'ÉTAT INCERTAIN ────────────────────────────────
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
  if p_status not in ('succeeded', 'failed', 'uncertain') then
    return false;
  end if;

  -- ⚠️ `failed` ET `uncertain` EXIGENT UNE RAISON. La contrainte de table le
  -- vérifie aussi ; on refuse ici pour rendre un `false` lisible plutôt
  -- qu'une exception.
  if p_status in ('failed', 'uncertain') and coalesce(btrim(p_error_code), '') = '' then
    return false;
  end if;

  update public.meal_photo_analyses a
     set status      = p_status,
         model       = coalesce(p_model, a.model),
         usage       = coalesce(p_usage, a.usage),
         result      = case when p_status = 'succeeded' then p_result else a.result end,
         error_code  = case when p_status in ('failed', 'uncertain') then p_error_code else null end,
         finished_at = now()
   where a.id = p_analyse_id
     and a.student_id = v_student_id
     and a.status = 'running';

  get diagnostics v_maj = row_count;
  return v_maj = 1;
end;
$$;

comment on function public.cloturer_analyse_photo(uuid, text, text, jsonb, jsonb, text) is
  'PHOTO REPAS IA — clôt une tentative EN COURS de l''appelant en `succeeded`, `failed` ou `uncertain`. Toute autre transition est refusée par la clause `status = ''running''`. `failed` et `uncertain` exigent un `error_code`. Rend `true` si et seulement si une ligne a changé.';

revoke execute on function public.cloturer_analyse_photo(uuid, text, text, jsonb, jsonb, text) from public;
revoke execute on function public.cloturer_analyse_photo(uuid, text, text, jsonb, jsonb, text) from anon;
grant execute on function public.cloturer_analyse_photo(uuid, text, text, jsonb, jsonb, text) to authenticated;

-- ── 8. REPRISE DES TENTATIVES ORPHELINES — CORRECTION A-P3-02 ─────────────
--
-- ⚠️ CECI EST L'IMPLÉMENTATION QUE P1 AVAIT RÉSERVÉE À P3, et que P3 n'avait
-- pas écrite : `estOrpheline` et `DELAI_ORPHELINE_MS` existaient en TypeScript
-- sans qu'aucun appelant ne s'en serve. Une constante inutilisée n'est pas une
-- implémentation.
--
-- ⚠️ ELLE NE DÉCIDE PAS QU'UN DÉLAI SIGNIFIE « NON TRAITÉ ». C'est
-- `appel_emis` qui tranche, et lui seul :
--   · appel non parti  ⇒ `failed` certain, le repas est libéré ;
--   · appel parti      ⇒ `uncertain`, le repas reste bloqué, aucun réessai.
--
-- ⚠️ SÛRE EN CONCURRENCE : `for update skip locked` fait que deux exécutions
-- simultanées se partagent les lignes sans s'attendre ni se doubler, et le
-- prédicat `status = 'running'` rend l'opération idempotente — une seconde
-- passe ne trouve plus rien.
--
-- ⚠️ AUCUN `service_role` : la fonction est `security definer` mais bornée à
-- `current_student_id()`. Elle ne peut toucher que les tentatives de
-- l'appelant, et elle est donc appelable depuis la session de l'élève — ce qui
-- est le seul moment où l'on sait qu'un écran attend.
create or replace function public.reprendre_analyses_orphelines(
  p_age_minimal interval default interval '5 minutes'
) returns integer
  language plpgsql
  volatile
  security definer
  set search_path to 'public', 'pg_temp'
as $$
declare
  v_student_id uuid;
  v_ligne record;
  v_traitees integer := 0;
begin
  v_student_id := public.current_student_id();
  if v_student_id is null then
    return 0;
  end if;

  for v_ligne in
    select a.id, a.appel_emis
      from public.meal_photo_analyses a
     where a.student_id = v_student_id
       and a.status = 'running'
       and a.created_at < now() - p_age_minimal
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

comment on function public.reprendre_analyses_orphelines(interval) is
  'PHOTO REPAS IA — résout les tentatives `running` de l''appelant restées ouvertes au-delà de `p_age_minimal`. Une tentative dont l''appel N''A PAS été émis devient `failed` (`appel_non_emis`) et libère le repas ; une tentative dont l''appel a été émis devient `uncertain` (`fournisseur_etat_inconnu`) et le garde bloqué, car relancer paierait peut-être deux fois. Idempotente, et sûre en exécutions concurrentes (`for update skip locked`). Ne déclenche AUCUN nouvel appel.';

revoke execute on function public.reprendre_analyses_orphelines(interval) from public;
revoke execute on function public.reprendre_analyses_orphelines(interval) from anon;
grant execute on function public.reprendre_analyses_orphelines(interval) to authenticated;

-- ── 9. RÉSOLUTION CONTRÔLÉE D'UNE TENTATIVE INCERTAINE ────────────────────
--
-- ⚠️ SEULE L'ÉLÈVE DÉCIDE, ET LA DÉCISION EST TRACÉE. Aucune API documentée
-- d'Anthropic ne permet de retrouver le résultat d'un appel dont la réponse a
-- été perdue : on ne l'invente pas. Il reste donc deux issues honnêtes —
-- abandonner la tentative, ce qui libère le repas pour une NOUVELLE analyse
-- (qui consommera le plafond technique), ou la laisser incertaine.
--
-- ⚠️ L'ABANDON N'EST PAS UN ÉCHEC CERTAIN DÉGUISÉ : `error_code` conserve
-- `incertaine_abandonnee`, et `appel_emis` reste vrai, donc l'appel continue
-- de peser sur le plafond technique du jour. L'historique n'est pas réécrit.
create or replace function public.abandonner_analyse_incertaine(p_analyse_id uuid)
returns boolean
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

  update public.meal_photo_analyses a
     set status      = 'failed',
         error_code  = 'incertaine_abandonnee',
         finished_at = now()
   where a.id = p_analyse_id
     and a.student_id = v_student_id
     and a.status = 'uncertain';

  get diagnostics v_maj = row_count;
  return v_maj = 1;
end;
$$;

comment on function public.abandonner_analyse_incertaine(uuid) is
  'PHOTO REPAS IA — l''élève abandonne une tentative INCERTAINE : elle passe à `failed` avec `error_code = incertaine_abandonnee`, ce qui libère le repas pour une nouvelle analyse. `appel_emis` reste vrai : l''appel perdu continue de peser sur le plafond technique du jour. Ne déclenche AUCUN nouvel appel.';

revoke execute on function public.abandonner_analyse_incertaine(uuid) from public;
revoke execute on function public.abandonner_analyse_incertaine(uuid) from anon;
grant execute on function public.abandonner_analyse_incertaine(uuid) to authenticated;

-- ── 10. ÉCRITURE ATOMIQUE DU JOURNAL — CORRECTIONS A-P3-03 ET A-P3-07 ─────
--
-- ⚠️ ELLE N'ÉCRIT PAS DANS `meal_entries`, ELLE DÉLÈGUE. Les trois RPC du
-- journal (`ajouter_aliment_catalogue`, `ajouter_aliment_produit`,
-- `ajouter_aliment_manuel`) recalculent les macros depuis la source et figent
-- l'instantané : réimplémenter cela ici créerait le second système de journal
-- que la consigne interdit, et les deux divergeraient au premier correctif.
-- Cette fonction les appelle, dans UNE transaction, puis estampille les lignes
-- créées avec `analysis_id`.
--
-- ⚠️ UNE FONCTION PLPGSQL EST UNE TRANSACTION : une exception sur le troisième
-- aliment annule les deux premiers. C'est la correction de A-P3-03, où une
-- boucle côté navigateur laissait des lignes partielles puis les dupliquait au
-- rejeu.
--
-- ⚠️ LE REJEU EST NEUTRE, ET C'EST LE GARDE D'ENTRÉE QUI S'EN CHARGE : si des
-- lignes portent déjà cet `analysis_id`, la fonction ne fait RIEN et rend 0.
-- Cinq aliments validés deux fois donnent donc cinq lignes, jamais neuf.
create or replace function public.enregistrer_analyse_photo(
  p_analyse_id uuid,
  p_entrees jsonb
) returns integer
  language plpgsql
  volatile
  security definer
  set search_path to 'public', 'pg_temp'
as $$
declare
  v_student_id uuid;
  v_analyse public.meal_photo_analyses;
  v_entree jsonb;
  v_source text;
  v_id uuid;
  v_ecrites integer := 0;
begin
  v_student_id := public.current_student_id();
  if v_student_id is null then
    return -1;
  end if;

  -- L'analyse doit être celle de l'appelant, et réussie : on n'enregistre pas
  -- le journal d'une tentative en cours, échouée ou incertaine.
  select * into v_analyse
    from public.meal_photo_analyses a
   where a.id = p_analyse_id
     and a.student_id = v_student_id
     and a.status = 'succeeded';

  if not found then
    return -1;
  end if;

  -- Rejeu : déjà enregistré, on ne refait rien.
  if exists (
    select 1 from public.meal_entries e where e.analysis_id = p_analyse_id
  ) then
    return 0;
  end if;

  if p_entrees is null or jsonb_typeof(p_entrees) <> 'array' then
    return -1;
  end if;

  for v_entree in select * from jsonb_array_elements(p_entrees)
  loop
    v_source := v_entree ->> 'source_type';

    if v_source = 'catalog_food' then
      v_id := public.ajouter_aliment_catalogue(
        v_analyse.consumed_meal_id,
        (v_entree ->> 'food_id')::uuid,
        (v_entree ->> 'quantity')::numeric,
        v_entree ->> 'unit');
    elsif v_source = 'product' then
      v_id := public.ajouter_aliment_produit(
        v_analyse.consumed_meal_id,
        (v_entree ->> 'product_id')::uuid,
        (v_entree ->> 'quantity')::numeric,
        v_entree ->> 'unit');
    elsif v_source = 'free' then
      v_id := public.ajouter_aliment_manuel(
        v_analyse.consumed_meal_id,
        v_entree ->> 'label',
        (v_entree ->> 'quantity')::numeric,
        v_entree ->> 'unit',
        (v_entree ->> 'protein_per_100')::numeric,
        (v_entree ->> 'carb_per_100')::numeric,
        (v_entree ->> 'fat_per_100')::numeric);
    else
      -- ⚠️ LISTE NOMMÉE, JAMAIS DE JOKER. Un `source_type` inconnu annule
      -- TOUTE la validation : mieux vaut un refus franc qu'un repas
      -- silencieusement incomplet.
      raise exception 'source_type inconnu: %', coalesce(v_source, '(null)');
    end if;

    -- La traçabilité, enfin posée — correction A-P3-07.
    update public.meal_entries e
       set analysis_id = p_analyse_id
     where e.id = v_id;

    v_ecrites := v_ecrites + 1;
  end loop;

  return v_ecrites;
end;
$$;

comment on function public.enregistrer_analyse_photo(uuid, jsonb) is
  'PHOTO REPAS IA — écrit AU JOURNAL, en UNE transaction, les aliments validés d''une analyse réussie de l''appelant. Délègue aux trois RPC existantes (catalogue, produit, manuel), qui recalculent les macros depuis la source, puis estampille chaque ligne créée avec `analysis_id`. Rend le nombre de lignes écrites, 0 si cette analyse était déjà enregistrée (rejeu neutre), -1 si la demande est refusée. Une exception sur un aliment annule tous les autres.';

revoke execute on function public.enregistrer_analyse_photo(uuid, jsonb) from public;
revoke execute on function public.enregistrer_analyse_photo(uuid, jsonb) from anon;
grant execute on function public.enregistrer_analyse_photo(uuid, jsonb) to authenticated;

-- Lecture par `analysis_id` à chaque validation : sans index, c'est un
-- parcours complet de `meal_entries`.
create index if not exists meal_entries_analysis_id_idx
  on public.meal_entries (analysis_id) where analysis_id is not null;
