-- ════════════════════════════════════════════════════════════════════════════
-- P3 — CORRECTIONS DU SECOND AUDIT : les deux défauts de CONCURRENCE
-- ════════════════════════════════════════════════════════════════════════════
-- Migration créée le 10/12/2026. NON APPLIQUÉE.
--
-- Elle répond à deux anomalies de `docs/audit-final-p3.md`, toutes deux
-- trouvées par EXÉCUTION sur un PostgreSQL jetable, et qu'aucune lecture du
-- texte SQL n'aurait pu voir :
--
--   B-01  deux validations simultanées de la même analyse DUPLIQUAIENT les
--         lignes de journal. Mesuré : 15 à 18 doublons sur 25 essais.
--   B-02  le plafond technique était DÉPASSABLE : deux ouvertures simultanées
--         au 20e appel lisaient toutes deux 19 et marquaient toutes deux.
--         Mesuré : 5 dépassements sur 12 essais, 21 appels au lieu de 20.
--
-- ⚠️ LES TROIS MIGRATIONS PRÉCÉDENTES NE SONT PAS RÉÉCRITES. L'historique dit
-- ce qui a été cru à chaque étape, et une migration déjà appliquée ailleurs ne
-- doit jamais changer sous les pieds de qui l'a appliquée.
--
-- ⚠️ AUCUN PRIVILÈGE N'EST ÉLARGI, AUCUNE POLICY N'EST TOUCHÉE, AUCUNE TABLE
-- N'EST MODIFIÉE. Deux fonctions sont remplacées, à signature identique, donc
-- l'ACL posée par les migrations précédentes est conservée.
-- ════════════════════════════════════════════════════════════════════════════

-- ── 1. B-01 : LA LIGNE D'ANALYSE DEVIENT LE MUTEX DE SA VALIDATION ────────
--
-- ⚠️ `for update` SUR LA LECTURE DE L'ANALYSE, ET C'EST TOUT CE QUI MANQUAIT.
-- Le garde de rejeu est une LECTURE suivie d'une ÉCRITURE :
--   `if exists (select 1 from meal_entries where analysis_id = …) then return 0`
-- En `READ COMMITTED` — le niveau par défaut — deux transactions simultanées
-- lisent toutes les deux l'absence de lignes, puis écrivent toutes les deux.
-- Rien ne les sérialisait : contrairement à `ouvrir_analyse_photo`, cette
-- fonction ne prenait AUCUN verrou.
--
-- ⚠️ POURQUOI CETTE LIGNE-LÀ EST LE BON MUTEX. Toutes les validations d'une
-- même analyse passent forcément par cette lecture, puisque la fonction
-- commence par elle : le verrou est donc acquis par TOUTES les transactions
-- concurrentes AVANT le garde de rejeu. Et il porte sur la ligne de
-- `meal_photo_analyses`, qui est unique par analyse — deux validations du même
-- repas visent la même ligne, deux repas différents ne se gênent pas.
--
-- ⚠️ UN VERROU DE LIGNE TIENT JUSQU'AU BOUT DE LA TRANSACTION, et une fonction
-- plpgsql est une transaction : il n'est donc relâché qu'après l'écriture des
-- lignes et l'estampille `analysis_id`. La seconde transaction, libérée
-- ensuite, relit alors des lignes COMMITÉES et rend 0.
--
-- ⚠️ L'ORDRE DES DEUX PREMIÈRES CLAUSES EST INCHANGÉ : identité, puis
-- appartenance et statut. Le verrou ne peut donc pas être pris sur l'analyse
-- d'un autre élève — `a.student_id = v_student_id` est dans la même requête.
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

  -- L'analyse doit être celle de l'appelant, et réussie. `for update` la
  -- verrouille pour toute la durée de la transaction : c'est le mutex.
  select * into v_analyse
    from public.meal_photo_analyses a
   where a.id = p_analyse_id
     and a.student_id = v_student_id
     and a.status = 'succeeded'
     for update;

  if not found then
    return -1;
  end if;

  -- Rejeu : déjà enregistré, on ne refait rien. Désormais sous verrou, donc
  -- la lecture voit l'état réel et non un instantané périmé.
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
      -- Liste NOMMÉE, jamais de joker. Un `source_type` inconnu annule TOUTE
      -- la validation : mieux vaut un refus franc qu'un repas incomplet.
      raise exception 'source_type inconnu: %', coalesce(v_source, '(null)');
    end if;

    update public.meal_entries e
       set analysis_id = p_analyse_id
     where e.id = v_id;

    v_ecrites := v_ecrites + 1;
  end loop;

  return v_ecrites;
end;
$$;

comment on function public.enregistrer_analyse_photo(uuid, jsonb) is
  'PHOTO REPAS IA — écrit AU JOURNAL, en UNE transaction, les aliments validés d''une analyse réussie de l''appelant. La ligne d''analyse est verrouillée (`for update`) AVANT le garde de rejeu : deux validations simultanées sont donc sérialisées, et la seconde voit les lignes commitées puis rend 0 (correction B-01 du 10/12/2026 — défaut mesuré à 15-18 doublons sur 25 essais). Délègue aux trois RPC existantes, puis estampille chaque ligne créée avec `analysis_id`. Rend le nombre de lignes écrites, 0 au rejeu, -1 si la demande est refusée.';

-- ── 2. B-02 : LE MARQUAGE REPREND LE VERROU DU COMPTAGE ───────────────────
--
-- ⚠️ LE COMPTAGE ÉTAIT SÉRIALISÉ, LE MARQUAGE NON. `ouvrir_analyse_photo`
-- compte les appels émis sous un verrou consultatif `(élève, jour)`, puis
-- commite. `appel_emis` était posé APRÈS, par cette fonction, hors de ce
-- verrou : deux ouvertures simultanées au 20e appel lisaient toutes les deux
-- 19, étaient toutes les deux accordées, puis marquaient toutes les deux.
--
-- ⚠️ LE MÊME VERROU, PAS UN AUTRE. `hashtext('analyse_photo:' || élève)` et
-- `hashtext(jour)` sont exactement les clés employées par
-- `ouvrir_analyse_photo` : un verrou différent ne sérialiserait rien, puisque
-- les deux fonctions doivent s'exclure l'une l'autre.
--
-- ⚠️ LE COMPTEUR EST RELU APRÈS ACQUISITION, ET DANS LA MÊME TRANSACTION QUE
-- LE MARQUAGE. Compter avant de verrouiller reproduirait le défaut ; compter
-- dans une transaction et marquer dans une autre le reproduirait aussi.
--
-- ⚠️ UN REFUS ICI EMPÊCHE L'APPEL. La route traite déjà un marquage à `false`
-- comme « ne pas envoyer » : elle clôt la tentative en `failed` /
-- `appel_non_emis` et rend 503 sans toucher au fournisseur. Aucun changement
-- n'est donc nécessaire côté TypeScript pour que ce refus soit respecté.
create or replace function public.marquer_appel_emis(p_analyse_id uuid)
returns boolean
  language plpgsql
  volatile
  security definer
  set search_path to 'public', 'pg_temp'
as $$
declare
  v_student_id uuid;
  v_jour date;
  v_emis integer;
  v_maj integer;
begin
  v_student_id := public.current_student_id();
  if v_student_id is null then
    return false;
  end if;

  v_jour := (now() at time zone 'Europe/Paris')::date;

  -- Le MÊME verrou que `ouvrir_analyse_photo`, par (élève, jour).
  perform pg_advisory_xact_lock(
    hashtext('analyse_photo:' || v_student_id::text),
    hashtext(v_jour::text));

  -- Relu APRÈS acquisition : c'est ce qui rend le plafond vrai.
  select count(*) into v_emis
    from public.meal_photo_analyses a
   where a.student_id = v_student_id
     and a.appel_emis
     and (a.created_at at time zone 'Europe/Paris')::date = v_jour;

  if v_emis >= public.plafond_technique_analyses_photo() then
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
  'PHOTO REPAS IA — marque une tentative EN COURS de l''appelant comme potentiellement facturée, juste AVANT la requête au fournisseur. Reprend le MÊME verrou consultatif (élève, jour) que `ouvrir_analyse_photo` et RELIT le compteur d''appels émis après acquisition : le contrôle et le marquage vivent donc dans la même transaction (correction B-02 du 10/12/2026 — dépassement mesuré à 5 sur 12 essais). Rend `false` si le plafond technique est atteint, et la route traite ce refus comme « ne pas envoyer ».';
