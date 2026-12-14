#!/usr/bin/env bash
# ════════════════════════════════════════════════════════════════════════════
# PHOTO REPAS IA — LOT 2 : BANC DES AUTORISATIONS INDIVIDUELLES (13/12/2026)
# ════════════════════════════════════════════════════════════════════════════
# PostgreSQL jetable, socket Unix seulement, aucune connexion réseau. Applique
# les NEUF migrations Photo IA (les huit déjà en production, puis
# 20261214100000_photo_ia_autorisations.sql) sur un socle qui reproduit, pour
# ce qui est exercé ici, le modèle de droits réel relevé en production :
#   · `auth.uid()` lu dans `request.jwt.claim.sub`, comme Supabase ;
#   · `is_admin()`, `staff_role()`, `current_staff_id()`, `current_student_id()`
#     et `student_ids_portee()` recopiés des définitions de production
#     (lecture du 13/12/2026) ;
#   · privilèges par défaut de Supabase : TOUT sur les tables et EXECUTE sur
#     les fonctions pour anon, authenticated et service_role — pour prouver que
#     les `revoke` de la migration sont nécessaires, pas décoratifs.
# Les appels clients passent par `set role authenticated` (ou anon) avec un
# `sub` de jeton : les droits et la RLS sont éprouvés PAR EXÉCUTION.
#
# ⚠️ CE QU'IL NE PROUVE PAS : les trois RPC du journal sont des DOUBLURES (leur
# calcul de macros est testé ailleurs) ; la cadence Upstash et la route HTTP
# sont couvertes par les tests TypeScript (analyse-photo-autorisations.mts).
set -uo pipefail
RACINE="$(cd "$(dirname "$0")/../../.." && pwd)"
MIG="$RACINE/supabase/migrations"
BIN="${PG_BIN:-$(pg_config --bindir 2>/dev/null || echo /usr/lib/postgresql/17/bin)}"
echo "PostgreSQL : $("$BIN/initdb" --version)"
TMP="$(mktemp -d)"; PGDATA="$TMP/data"; SOCK="$TMP/sock"; mkdir -p "$PGDATA" "$SOCK"
nettoyer() { "$BIN/pg_ctl" -D "$PGDATA" stop -m immediate >/dev/null 2>&1; rm -rf "$TMP"; }
trap nettoyer EXIT
U=""; LANCER=""
if [ "$(id -u)" = "0" ]; then
  U="postgres"; id "$U" >/dev/null 2>&1 || useradd -m "$U"
  chown -R "$U" "$TMP"; chmod 700 "$PGDATA"; LANCER="su $U -c"
fi
executer() { if [ -n "$LANCER" ]; then $LANCER "$*"; else eval "$*"; fi; }
executer "$BIN/initdb -D '$PGDATA' -A trust --locale=C.UTF-8 --encoding=UTF8" >"$TMP/initdb.log" 2>&1 \
  || { echo "ÉCHEC initdb"; tail -5 "$TMP/initdb.log"; exit 2; }
executer "$BIN/pg_ctl -D '$PGDATA' -o \"-c listen_addresses='' -k $SOCK -c log_min_messages=warning\" -l '$TMP/pg.log' start -w" >/dev/null \
  || { echo "ÉCHEC pg_ctl"; tail -5 "$TMP/pg.log"; exit 2; }
P="$BIN/psql -h $SOCK -d postgres -v ON_ERROR_STOP=1 -tAq"

cat > "$TMP/socle.sql" <<'SOCLE'
create extension if not exists pgcrypto;
create schema auth;
create function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
create function auth.role() returns text language sql stable as $$
  select nullif(current_setting('request.jwt.claim.role', true), '') $$;

create table public.profiles (user_id uuid primary key, role text not null);
create table public.coaches (
  id uuid primary key default gen_random_uuid(),
  user_id uuid, role text not null default 'assistant', status text not null default 'actif',
  created_at timestamptz not null default now());
create table public.students (
  id uuid primary key default gen_random_uuid(),
  user_id uuid,
  coach_id uuid references public.coaches(id) on delete set null,
  access_type text not null default 'coaching'
    check (access_type in ('coaching', 'programme_seul')));
create table public.collaborateur_eleves (
  id uuid primary key default gen_random_uuid(),
  collaborateur_id uuid not null references public.coaches(id) on delete cascade,
  student_id uuid not null references public.students(id) on delete cascade,
  unique (collaborateur_id, student_id));
create table public.consumed_meals (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null references public.students(id) on delete cascade,
  kind text not null);
create table public.food_catalog (id uuid primary key default gen_random_uuid(), name text not null);
create table public.food_products (id uuid primary key default gen_random_uuid(), product_name text not null);
create table public.meal_entries (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null references public.students(id) on delete cascade,
  consumed_meal_id uuid references public.consumed_meals(id) on delete cascade,
  source_type text not null,
  food_id uuid references public.food_catalog(id) on delete set null,
  product_id uuid references public.food_products(id) on delete set null,
  label text not null, quantity numeric not null, unit text not null,
  protein_g numeric not null, carb_g numeric not null, fat_g numeric not null,
  constraint meal_entries_source_type_check
    check (source_type in ('recipe','catalog_food','product','free')),
  constraint meal_entries_quantity_positive check (quantity > 0));

-- ⚠️ DÉFINITIONS RECOPIÉES DE LA PRODUCTION (lecture du 13/12/2026).
create function public.is_admin() returns boolean language sql stable security definer
  set search_path to 'public' as $$
  select exists (select 1 from public.profiles where user_id = auth.uid() and role = 'admin') $$;
create function public.current_student_id() returns uuid language sql stable security definer
  set search_path to 'public' as $$
  select id from public.students where user_id = auth.uid() $$;
create function public.current_staff_id() returns uuid language sql stable security definer
  set search_path to 'public', 'pg_temp' as $$
  select c.id from public.coaches c where c.user_id = auth.uid() and c.status = 'actif'
   order by c.created_at, c.id limit 1 $$;
create function public.staff_role() returns text language sql stable security definer
  set search_path to 'public', 'pg_temp' as $$
  select c.role from public.coaches c where c.user_id = auth.uid() and c.status = 'actif'
   order by c.created_at, c.id limit 1 $$;
create function public.student_ids_portee() returns setof uuid language sql stable security definer
  set search_path to 'public', 'pg_temp' as $$
  select s.id from public.students s where public.is_admin()
  union
  select s.id from public.students s
   where not public.is_admin()
     and public.staff_role() in ('admin','assistant')
     and s.coach_id is not null
     and s.coach_id = public.current_staff_id()
  union
  select a.student_id from public.collaborateur_eleves a
   where public.staff_role() = 'collaborateur'
     and a.collaborateur_id = public.current_staff_id() $$;
create function public.student_ids_nutrition_lecture() returns setof uuid language sql stable
  security definer set search_path to 'public', 'pg_temp' as $$
  select e.id from public.student_ids_portee() as e(id) $$;

create role anon; create role authenticated; create role service_role;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
grant usage on schema public to anon, authenticated, service_role;
grant usage on schema auth to anon, authenticated, service_role;

-- ⚠️ DOUBLURES des trois RPC du journal (même forme que le banc final).
create function public.ajouter_aliment_catalogue(
  p_consumed_meal_id uuid, p_food_id uuid, p_quantity numeric, p_unit text)
returns uuid language plpgsql security definer set search_path to 'public','pg_temp' as $$
declare v_id uuid; v_eleve uuid; v_nom text;
begin
  select cm.student_id into v_eleve from public.consumed_meals cm where cm.id = p_consumed_meal_id;
  select f.name into strict v_nom from public.food_catalog f where f.id = p_food_id;
  insert into public.meal_entries(student_id, consumed_meal_id, source_type, food_id,
    label, quantity, unit, protein_g, carb_g, fat_g)
  values (v_eleve, p_consumed_meal_id, 'catalog_food', p_food_id, v_nom, p_quantity, p_unit, 1, 1, 1)
  returning id into v_id;
  return v_id;
end $$;
create function public.ajouter_aliment_produit(
  p_consumed_meal_id uuid, p_product_id uuid, p_quantity numeric, p_unit text)
returns uuid language plpgsql security definer set search_path to 'public','pg_temp' as $$
declare v_id uuid; v_eleve uuid; v_nom text;
begin
  select cm.student_id into v_eleve from public.consumed_meals cm where cm.id = p_consumed_meal_id;
  select p.product_name into strict v_nom from public.food_products p where p.id = p_product_id;
  insert into public.meal_entries(student_id, consumed_meal_id, source_type, product_id,
    label, quantity, unit, protein_g, carb_g, fat_g)
  values (v_eleve, p_consumed_meal_id, 'product', p_product_id, v_nom, p_quantity, p_unit, 1, 1, 1)
  returning id into v_id;
  return v_id;
end $$;
create function public.ajouter_aliment_manuel(
  p_consumed_meal_id uuid, p_label text, p_quantity numeric, p_unit text,
  p_protein_per_100 numeric, p_carb_per_100 numeric, p_fat_per_100 numeric)
returns uuid language plpgsql security definer set search_path to 'public','pg_temp' as $$
declare v_id uuid; v_eleve uuid;
begin
  select cm.student_id into v_eleve from public.consumed_meals cm where cm.id = p_consumed_meal_id;
  insert into public.meal_entries(student_id, consumed_meal_id, source_type,
    label, quantity, unit, protein_g, carb_g, fat_g)
  values (v_eleve, p_consumed_meal_id, 'free', p_label, p_quantity, p_unit,
    p_protein_per_100 * p_quantity / 100, p_carb_per_100 * p_quantity / 100,
    p_fat_per_100 * p_quantity / 100)
  returning id into v_id;
  return v_id;
end $$;
SOCLE

MIGRATIONS="20261207090000_analyses_photo_repas
20261208090000_analyse_photo_cle_idempotence
20261209090000_analyse_photo_etat_incertain
20261210090000_analyse_photo_verrous_concurrence
20261211090000_analyse_photo_transitions_serveur
20261212090000_analyse_photo_resolution_incertaine
20261213090000_analyse_photo_reserves_audit_final
20261214090000_analyse_photo_registre_quotas
20261214100000_photo_ia_autorisations"
n=0; for m in $MIGRATIONS; do n=$((n+1)); cp "$MIG/$m.sql" "$TMP/m$n.sql"; done
[ -n "$LANCER" ] && chown -R "$U" "$TMP"
run()  { if [ -n "$LANCER" ]; then $LANCER "$P -c \"$1\"" 2>&1 | tr -d '\r'; else $P -c "$1" 2>&1 | tr -d '\r'; fi; }
fich() { if [ -n "$LANCER" ]; then $LANCER "$P -f $1" 2>&1; else $P -f "$1" 2>&1; fi; }

fich "$TMP/socle.sql" >/dev/null || { echo "ÉCHEC socle"; exit 2; }
for i in 1 2 3 4 5 6 7 8 9; do
  out=$(fich "$TMP/m$i.sql" | grep -viE "notice|^$" | head -3)
  [ -n "$out" ] && { echo "── m$i : $out"; }
done
echo "── NEUF migrations appliquées, dans l'ordre, sur un PostgreSQL neuf"
echo

ok=0; ko=0
v() { if [ "$2" = "$3" ]; then ok=$((ok+1)); printf 'ok    - %s\n' "$1";
      else ko=$((ko+1)); printf 'ÉCHEC - %s\n        attendu [%s]  obtenu [%s]\n' "$1" "$2" "$3"; fi; }
q() { run "$1"; }
# Un appel CLIENT : rôle, puis identité du jeton. ⚠️ AUCUN GUILLEMET DOUBLE
# DANS LE SQL : `run` le passe à `su -c "…"`.
en() { q "set role $1; set request.jwt.claim.sub = '$2'; $3"; }
# `refuse` : l'appel a-t-il été rejeté par un DROIT (et non par une erreur quelconque) ?
refuse() { case "$1" in (*"permission denied"*) echo "refusé";; (*) echo "accepté : $1";; esac; }
ouvrir() { en authenticated "$1" "select code from public.ouvrir_analyse_photo('$2','$3')"; }
definir() { en authenticated "$1" "select public.definir_acces_photo_ia('$2', $3)"; }
nb_analyses() { q "select count(*) from public.meal_photo_analyses where student_id='$1'"; }
nb_registre() { q "select count(*) from public.meal_photo_quota_consumptions where student_id='$1'"; }
repas() { q "insert into public.consumed_meals(student_id,kind) values ('$1','student') returning id"; }

# ── LES ACTEURS ────────────────────────────────────────────────────────────
UADMIN=$(q "select gen_random_uuid()"); UCA=$(q "select gen_random_uuid()"); UCB=$(q "select gen_random_uuid()")
UCOL=$(q "select gen_random_uuid()"); US1=$(q "select gen_random_uuid()"); US2=$(q "select gen_random_uuid()")
US3=$(q "select gen_random_uuid()"); US4=$(q "select gen_random_uuid()")
q "insert into public.profiles(user_id, role) values ('$UADMIN','admin'), ('$UCA','coach'), ('$UCB','coach'), ('$UCOL','coach'), ('$US1','student'), ('$US2','student'), ('$US3','student'), ('$US4','student')" >/dev/null
CA=$(q "insert into public.coaches(user_id, role) values ('$UCA','assistant') returning id")
CB=$(q "insert into public.coaches(user_id, role) values ('$UCB','assistant') returning id")
COL=$(q "insert into public.coaches(user_id, role) values ('$UCOL','collaborateur') returning id")
S1=$(q "insert into public.students(user_id, coach_id) values ('$US1','$CA') returning id")
S2=$(q "insert into public.students(user_id, coach_id) values ('$US2','$CB') returning id")
S3=$(q "insert into public.students(user_id, coach_id, access_type) values ('$US3','$CA','programme_seul') returning id")
q "insert into public.collaborateur_eleves(collaborateur_id, student_id) values ('$COL','$S1')" >/dev/null

echo "══ A. PAR DÉFAUT : AUCUN ACCÈS ══"
v "A-01 élève existant sans ligne : photo_ia_autorisee = faux" "f" "$(en service_role "" "select public.photo_ia_autorisee('$S1')")"
R1=$(repas "$S1")
v "A-02 élève existant sans ligne : ouvrir rend non_autorise" "non_autorise" "$(ouvrir "$US1" "$R1" cle-a-0002)"
S4=$(q "insert into public.students(user_id, coach_id) values ('$US4','$CA') returning id")
R4=$(repas "$S4")
v "A-03 NOUVEL élève : aucune ligne créée par défaut" "0" "$(q "select count(*) from public.photo_ia_autorisations where student_id='$S4'")"
v "A-04 nouvel élève : ouvrir rend non_autorise" "non_autorise" "$(ouvrir "$US4" "$R4" cle-a-0004)"
v "A-05 refus : AUCUNE tentative créée (S1 et S4)" "0|0" "$(nb_analyses "$S1")|$(nb_analyses "$S4")"
v "A-06 refus : AUCUNE consommation au registre (S1 et S4)" "0|0" "$(nb_registre "$S1")|$(nb_registre "$S4")"
v "A-07 refus : quotas du jour inchangés (technique|commercial)" "0|0" \
  "$(q "select public._quota_technique_consomme('$S1', (now() at time zone 'Europe/Paris')::date)||'|'||public._quota_commercial_occupe('$S1', (now() at time zone 'Europe/Paris')::date)")"
v "A-08 clé vide : cle_invalide reste prioritaire (contrat inchangé)" "cle_invalide" "$(ouvrir "$US1" "$R1" "")"

echo
echo "══ B. QUI PEUT MODIFIER L'ACCÈS ══"
v "B-01 coach A, son élève S1 : enregistre" "enregistre" "$(definir "$UCA" "$S1" true)"
v "B-02 la ligne porte l'auteur et la valeur" "true|true" \
  "$(q "select autorise||'|'||(modifie_par = '$UCA') from public.photo_ia_autorisations where student_id='$S1'")"
v "B-03 coach B sur l'élève de A : non_autorise" "non_autorise" "$(definir "$UCB" "$S1" false)"
v "B-04 …et la valeur n'a pas bougé" "t" "$(q "select autorise from public.photo_ia_autorisations where student_id='$S1'")"
v "B-05 coach A sur l'élève de B : non_autorise" "non_autorise" "$(definir "$UCA" "$S2" true)"
v "B-06 …et aucune ligne créée pour S2" "0" "$(q "select count(*) from public.photo_ia_autorisations where student_id='$S2'")"
v "B-07 collaborateur affecté à S1 : non_autorise (D-1)" "non_autorise" "$(definir "$UCOL" "$S1" false)"
v "B-08 l'élève sur lui-même : non_autorise" "non_autorise" "$(definir "$US1" "$S1" true)"
v "B-09 administrateur sans fiche coaches, sur S2 : enregistre" "enregistre" "$(en authenticated "$UADMIN" "select public.definir_acces_photo_ia('$S2', true)")"
v "B-10 sans jeton (sub vide) : non_autorise" "non_autorise" "$(en authenticated "" "select public.definir_acces_photo_ia('$S1', false)")"
v "B-11 élève inexistant : non_autorise (indiscernable)" "non_autorise" "$(definir "$UCA" "00000000-0000-4000-8000-000000000000" true)"
v "B-12 paramètre nul : parametre_invalide" "parametre_invalide" "$(definir "$UCA" "$S1" null)"
v "B-13 anon n'exécute pas definir_acces_photo_ia" "refusé" "$(refuse "$(en anon "" "select public.definir_acces_photo_ia('$S1', true)")")"
# ⚠️ AJOUTÉ LE 14/12/2026 (audit complémentaire, décision 2) : service_role révoqué.
v "B-14 service_role n'exécute pas definir_acces_photo_ia" "refusé" "$(refuse "$(en service_role "" "select public.definir_acces_photo_ia('$S1', true)")")"

echo
echo "══ C. ÉCRITURES ET LECTURES DIRECTES ══"
v "C-01 l'élève INSERT directement : refusé" "refusé" "$(refuse "$(en authenticated "$US2" "insert into public.photo_ia_autorisations(student_id, autorise) values ('$S2', true)")")"
v "C-02 l'élève UPDATE directement : refusé" "refusé" "$(refuse "$(en authenticated "$US1" "update public.photo_ia_autorisations set autorise = true")")"
v "C-03 l'élève DELETE directement : refusé" "refusé" "$(refuse "$(en authenticated "$US1" "delete from public.photo_ia_autorisations")")"
v "C-04 le coach UPDATE directement : refusé" "refusé" "$(refuse "$(en authenticated "$UCA" "update public.photo_ia_autorisations set autorise = false")")"
v "C-05 anon SELECT : refusé" "refusé" "$(refuse "$(en anon "" "select count(*) from public.photo_ia_autorisations")")"
v "C-06 authenticated n'exécute pas photo_ia_autorisee" "refusé" "$(refuse "$(en authenticated "$US1" "select public.photo_ia_autorisee('$S1')")")"
v "C-07 anon n'exécute pas photo_ia_autorisee" "refusé" "$(refuse "$(en anon "" "select public.photo_ia_autorisee('$S1')")")"
v "C-08 modifie_par n'est pas lisible par authenticated" "refusé" "$(refuse "$(en authenticated "$UCA" "select modifie_par from public.photo_ia_autorisations")")"
v "C-09 l'élève S1 lit SA ligne, et seulement elle" "1|true" "$(en authenticated "$US1" "select count(*)||'|'||bool_and(student_id = '$S1') from public.photo_ia_autorisations")"
v "C-10 l'élève S2 ne voit pas la ligne de S1" "0" "$(en authenticated "$US2" "select count(*) from public.photo_ia_autorisations where student_id = '$S1'")"
v "C-11 coach A voit S1, pas S2" "1|0" "$(en authenticated "$UCA" "select count(*) filter (where student_id='$S1')||'|'||count(*) filter (where student_id='$S2') from public.photo_ia_autorisations")"
v "C-12 administrateur voit toutes les lignes (S1, S2)" "2" "$(en authenticated "$UADMIN" "select count(*) from public.photo_ia_autorisations")"
v "C-13 collaborateur voit l'élève affecté (lecture seule)" "1" "$(en authenticated "$UCOL" "select count(*) from public.photo_ia_autorisations where student_id = '$S1'")"
v "C-14 RLS active sur la table" "t" "$(q "select relrowsecurity from pg_class where oid = 'public.photo_ia_autorisations'::regclass")"

echo
echo "══ D. ACTIVÉ, PUIS DÉSACTIVÉ ══"
v "D-01 S1 activé : ouvrir rend ouverte" "ouverte" "$(ouvrir "$US1" "$R1" cle-d-0001)"
AN1=$(q "select id from public.meal_photo_analyses where consumed_meal_id='$R1' and status='running'")
v "D-02 marquage serveur (quota technique consommé)" "t" "$(en service_role "" "select public.marquer_appel_emis_serveur('$S1','$AN1')")"
v "D-03 clôture succeeded (quota commercial consommé)" "t" \
  "$(en service_role "" "select public.cloturer_analyse_photo_serveur('$S1','$AN1','succeeded','claude-sonnet-5-5','{}'::jsonb,'{}'::jsonb,null,null)")"
AVANT="$(nb_analyses "$S1")|$(nb_registre "$S1")|$(q "select public._quota_technique_consomme('$S1', (now() at time zone 'Europe/Paris')::date)||'/'||public._quota_commercial_occupe('$S1', (now() at time zone 'Europe/Paris')::date)")"
v "D-04 état avant désactivation (analyses|registre|technique/commercial)" "1|2|1/1" "$AVANT"
v "D-05 coach A désactive S1 : enregistre" "enregistre" "$(definir "$UCA" "$S1" false)"
v "D-06 HISTORIQUE CONSERVÉ : analyses, registre et quotas identiques" "$AVANT" \
  "$(nb_analyses "$S1")|$(nb_registre "$S1")|$(q "select public._quota_technique_consomme('$S1', (now() at time zone 'Europe/Paris')::date)||'/'||public._quota_commercial_occupe('$S1', (now() at time zone 'Europe/Paris')::date)")"
v "D-07 l'analyse réussie reste succeeded" "succeeded" "$(q "select status from public.meal_photo_analyses where id='$AN1'")"
R1B=$(repas "$S1")
v "D-08 S1 désactivé : un nouveau repas rend non_autorise" "non_autorise" "$(ouvrir "$US1" "$R1B" cle-d-0008)"
v "D-09 …et rien n'est créé ni consommé" "1|2" "$(nb_analyses "$S1")|$(nb_registre "$S1")"
F1=$(q "insert into public.food_catalog(name) values ('riz') returning id")
# ⚠️ LE JSON PASSE PAR UN FICHIER : ses guillemets doubles casseraient `su -c "…"`.
printf "set role authenticated;\nset request.jwt.claim.sub = '%s';\nselect public.enregistrer_analyse_photo('%s', '[{\"source_type\":\"catalog_food\",\"food_id\":\"%s\",\"quantity\":100,\"unit\":\"g\"}]'::jsonb);\n" "$US1" "$AN1" "$F1" > "$TMP/d10.sql"
[ -n "$LANCER" ] && chown "$U" "$TMP/d10.sql"
v "D-10 ENREGISTREMENT après désactivation : permis (D-3), 1 ligne écrite" "1" \
  "$(fich "$TMP/d10.sql" | tr -d '\r' | grep -vE '^SET$|^$' | head -3)"
v "D-11 la ligne du journal est estampillée" "1" "$(q "select count(*) from public.meal_entries where analysis_id='$AN1'")"

echo
echo "══ E. REPRISE ET RÉSOLUTION APRÈS DÉSACTIVATION (D-3) ══"
v "E-01 admin active S2 (déjà fait en B-09) : ouvrir rend ouverte" "ouverte" "$(ouvrir "$US2" "$(repas "$S2")" cle-e-0001)"
AN2=$(q "select id from public.meal_photo_analyses where student_id='$S2' and status='running'")
q "update public.meal_photo_analyses set created_at = now() - interval '10 minutes' where id='$AN2'" >/dev/null
v "E-02 admin désactive S2" "enregistre" "$(en authenticated "$UADMIN" "select public.definir_acces_photo_ia('$S2', false)")"
v "E-03 reprise serveur des orphelines de S2 : 1 traitée" "1" "$(en service_role "" "select public.reprendre_analyses_orphelines_serveur('$S2')")"
v "E-04 …non marquée : failed (appel_non_emis), quota technique intact" "failed|appel_non_emis|0" \
  "$(q "select status||'|'||error_code||'|'||public._quota_technique_consomme('$S2', (now() at time zone 'Europe/Paris')::date) from public.meal_photo_analyses where id='$AN2'")"
# Une tentative incertaine sans appel émis, posée directement (le chemin qui la
# produit est éprouvé par le banc final, section X).
R2C=$(repas "$S2")
AN3=$(q "insert into public.meal_photo_analyses(student_id, consumed_meal_id, idempotency_key, status, appel_emis, error_code, finished_at) values ('$S2','$R2C','cle-e-0005','uncertain', false, 'fournisseur_etat_inconnu', now()) returning id")
v "E-05 résolution serveur sur preuve, S2 désactivé : resolue_non_emis" "resolue_non_emis" \
  "$(en service_role "" "select public.resoudre_analyse_incertaine_serveur('$S2','$AN3')")"

echo
echo "══ F. PROGRAMME SEUL (D-4) ══"
v "F-01 coach A active S3 (programme_seul) : programme_seul" "programme_seul" "$(definir "$UCA" "$S3" true)"
v "F-02 …aucune ligne créée" "0" "$(q "select count(*) from public.photo_ia_autorisations where student_id='$S3'")"
v "F-03 la désactivation reste permise : enregistre" "enregistre" "$(definir "$UCA" "$S3" false)"
q "update public.photo_ia_autorisations set autorise = true where student_id='$S3'" >/dev/null
v "F-04 ligne vraie MAIS programme_seul : photo_ia_autorisee = faux" "f" "$(en service_role "" "select public.photo_ia_autorisee('$S3')")"
v "F-05 …et ouvrir rend non_autorise, rien créé" "non_autorise|0" "$(ouvrir "$US3" "$(repas "$S3")" cle-f-0005)|$(nb_analyses "$S3")"

echo
echo "══ G. CONTRAT D'OUVERTURE INCHANGÉ POUR UN ÉLÈVE AUTORISÉ ══"
q "update public.photo_ia_autorisations set autorise = true where student_id='$S1'" >/dev/null
RG=$(repas "$S1")
v "G-01 ouverte" "ouverte" "$(ouvrir "$US1" "$RG" cle-g-0001)"
v "G-02 même clé : idempotent" "idempotent" "$(ouvrir "$US1" "$RG" cle-g-0001)"
v "G-03 autre clé, même repas : en_cours" "en_cours" "$(ouvrir "$US1" "$RG" cle-g-0003)"
v "G-04 repas d'un autre élève : repas_inconnu" "repas_inconnu" "$(ouvrir "$US1" "$R4" cle-g-0004)"
# Plafond commercial : huit analyses réussies de plus aujourd'hui, posées directement.
for g in 1 2 3 4 5 6 7 8; do
  RX=$(repas "$S1")
  q "insert into public.meal_photo_analyses(student_id, consumed_meal_id, idempotency_key, status, finished_at) values ('$S1','$RX','cle-p-000$g','succeeded', now())" >/dev/null
done
v "G-05 dix analyses occupées (1 réussie + 1 en cours + 8)" "10" "$(q "select public._quota_commercial_occupe('$S1', (now() at time zone 'Europe/Paris')::date)")"
v "G-06 la onzième : plafond_atteint (plafond inchangé)" "plafond_atteint" "$(ouvrir "$US1" "$(repas "$S1")" cle-g-0006)"

echo
echo "══ H. SUPPRESSION D'UN ÉLÈVE ══"
v "H-01 coach A active S4" "enregistre" "$(definir "$UCA" "$S4" true)"
q "delete from public.students where id='$S4'" >/dev/null
v "H-02 la ligne d'autorisation part en cascade" "0" "$(q "select count(*) from public.photo_ia_autorisations where student_id='$S4'")"

echo
echo "══ J. VERROU : AUTORISATION AVANT VERROU, CONTRÔLE REFAIT SOUS VERROU ══"
# ⚠️ AJOUTÉ LE 14/12/2026 (audit complémentaire, décision 1).
# MESURE SANS DÉLAI : verrouiller une ligne (`for update`) attribue un
# identifiant de transaction ; `txid_current_if_assigned()` reste NULL tant que
# la transaction n'a rien verrouillé ni écrit. Un refus doit le laisser NULL.
sans_verrou() { en authenticated "$1" "select public.definir_acces_photo_ia('$2', $3); select txid_current_if_assigned() is null" | tr '\n' '|' | sed 's/|$//'; }
SJ=$(q "insert into public.students(user_id, coach_id) values (gen_random_uuid(),'$CA') returning id")
v "J-01 témoin : un for update attribue bien un identifiant (la mesure est sensible)" "f" \
  "$(q "select 1 from public.students where id='$SJ' for update; select txid_current_if_assigned() is null" | tail -1)"
v "J-02 coach B sur l'élève de A : refusé SANS verrou" "non_autorise|t" "$(sans_verrou "$UCB" "$SJ" true)"
v "J-03 collaborateur : refusé SANS verrou" "non_autorise|t" "$(sans_verrou "$UCOL" "$S1" true)"
v "J-04 élève sur lui-même : refusé SANS verrou" "non_autorise|t" "$(sans_verrou "$US1" "$S1" true)"
v "J-05 élève inexistant (coach A) : refusé SANS verrou" "non_autorise|t" "$(sans_verrou "$UCA" "00000000-0000-4000-8000-000000000000" true)"
v "J-06 coach A sur son élève : enregistre (écrit, donc identifiant attribué)" "enregistre|f" "$(sans_verrou "$UCA" "$SJ" true)"

# Course déterministe : la session 1 modifie l'élève et GARDE sa transaction
# ouverte ; la session 2 (coach A, autorisé au moment de sa première lecture)
# appelle definir et ATTEND le verrou ; la session 1 valide ; la session 2
# repart et doit décider sur la version validée. Aucun délai : on attend des
# ÉTATS observés dans pg_stat_activity.
attendre() { local i; for i in $(seq 1 400); do [ "$(q "$1")" = "1" ] && return 0; done; return 1; }
course() { # $1 = SQL de la session 1 ; $2 = sub de la session 2 ; $3 = élève ; $4 = valeur
  rm -f "$TMP/f1" "$TMP/s1.out" "$TMP/s2.out"; mkfifo "$TMP/f1"; [ -n "$LANCER" ] && chown "$U" "$TMP/f1"
  if [ -n "$LANCER" ]; then $LANCER "$P -f $TMP/f1" > "$TMP/s1.out" 2>&1 & else $P -f "$TMP/f1" > "$TMP/s1.out" 2>&1 & fi
  local p1=$!; exec 7>"$TMP/f1"
  echo "begin; $1" >&7
  attendre "select count(*) from pg_stat_activity where state = 'idle in transaction'" || echo "session 1 non ouverte" >&2
  ( en authenticated "$2" "select public.definir_acces_photo_ia('$3', $4)" > "$TMP/s2.out" ) & local p2=$!
  local attente=non
  attendre "select count(*) from pg_stat_activity where wait_event_type = 'Lock'" && attente=oui
  echo "commit;" >&7; exec 7>&-; wait $p1; wait $p2
  echo "$(tr -d '\r' < "$TMP/s2.out" | tail -1)|attente=$attente"
}
SK=$(q "insert into public.students(user_id, coach_id) values (gen_random_uuid(),'$CA') returning id")
v "J-10 témoin : modification sans effet sur le droit → la session 2 attend, puis enregistre" "enregistre|attente=oui" \
  "$(course "update public.students set user_id = user_id where id='$SK';" "$UCA" "$SK" true)"
SL=$(q "insert into public.students(user_id, coach_id) values (gen_random_uuid(),'$CA') returning id")
v "J-11 l'élève passe au coach B pendant l'attente → non_autorise" "non_autorise|attente=oui" \
  "$(course "update public.students set coach_id='$CB' where id='$SL';" "$UCA" "$SL" true)"
v "J-12 …et aucune ligne n'a été écrite" "0" "$(q "select count(*) from public.photo_ia_autorisations where student_id='$SL'")"
SM=$(q "insert into public.students(user_id, coach_id) values (gen_random_uuid(),'$CA') returning id")
v "J-13 l'élève passe en programme_seul pendant l'attente → programme_seul" "programme_seul|attente=oui" \
  "$(course "update public.students set access_type='programme_seul' where id='$SM';" "$UCA" "$SM" true)"
SN=$(q "insert into public.students(user_id, coach_id) values (gen_random_uuid(),'$CA') returning id")
v "J-14 l'élève est supprimé pendant l'attente → non_autorise, aucune ligne" "non_autorise|attente=oui|0" \
  "$(course "delete from public.students where id='$SN';" "$UCA" "$SN" true)|$(q "select count(*) from public.photo_ia_autorisations where student_id='$SN'")"

echo
echo "══ I. DROITS FINAUX (catalogue) ══"
v "I-01 anon n'exécute aucune fonction Photo IA" "aucune" \
  "$(q "select coalesce(string_agg(p.proname, ','), 'aucune') from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname in ('ouvrir_analyse_photo','enregistrer_analyse_photo','plafond_technique_analyses_photo','photo_ia_autorisee','definir_acces_photo_ia','marquer_appel_emis_serveur','cloturer_analyse_photo_serveur','reprendre_analyses_orphelines_serveur','resoudre_analyse_incertaine_serveur') and has_function_privilege('anon', p.oid, 'execute')")"
v "I-02 authenticated : definir, enregistrer, ouvrir, plafond — rien d'autre" "definir_acces_photo_ia,enregistrer_analyse_photo,ouvrir_analyse_photo,plafond_technique_analyses_photo" \
  "$(q "select string_agg(p.proname, ',' order by p.proname) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname in ('ouvrir_analyse_photo','enregistrer_analyse_photo','plafond_technique_analyses_photo','photo_ia_autorisee','definir_acces_photo_ia','marquer_appel_emis_serveur','cloturer_analyse_photo_serveur','reprendre_analyses_orphelines_serveur','resoudre_analyse_incertaine_serveur') and has_function_privilege('authenticated', p.oid, 'execute')")"
v "I-03 aucun droit d'écriture client sur la table" "aucun" \
  "$(q "select coalesce(string_agg(grantee||':'||privilege_type, ','), 'aucun') from information_schema.role_table_grants where table_name = 'photo_ia_autorisations' and grantee in ('anon','authenticated') and privilege_type <> 'SELECT'")"
# ⚠️ AJOUTÉ LE 14/12/2026 (audit complémentaire, décision 2).
v "I-04 definir_acces_photo_ia : seuls postgres et authenticated l'exécutent" "authenticated,postgres" \
  "$(q "select string_agg(r.rolname, ',' order by r.rolname) from pg_roles r where r.rolname in ('anon','authenticated','service_role','postgres','public') and has_function_privilege(r.oid, 'public.definir_acces_photo_ia(uuid, boolean)', 'execute')")"

echo
echo "$ok réussi(s), $ko échec(s)."
[ "$ko" -eq 0 ]
