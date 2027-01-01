#!/usr/bin/env bash
# ════════════════════════════════════════════════════════════════════════════
# FORCE — LOTS R2 ET R3 : BANC POSTGRESQL JETABLE
# (records de force, RIR réalisé, désignation des mouvements SBD)
# ════════════════════════════════════════════════════════════════════════════
# PHASE R2 — applique la migration 20261231120000 sur un cluster jetable, exécute la
# checklist `supabase/tests/force_records_r2_checklist.sql` (76 contrôles :
# structure, RLS élève / coach / collaborateur / administrateur / anon,
# ajout seulement, corrections et annulations (y compris par l'élève sur les
# records saisis par son coach), contraintes, unités, RIR
# réalisé, clés étrangères), puis le retour arrière
# (`docs/force-r2-retour-arriere.sql`) et un rejeu de la migration.
# PHASE R3 — sur un second cluster neuf : R2 puis 20261231130000, checklist
# `supabase/tests/force_sbd_r3_checklist.sql` (31 contrôles), retour arrière
# R3 (`docs/force-r3-retour-arriere.sql`), rejeu, puis la checklist R2
# complète avec R3 appliqué (non-régression).
#
# ⚠️ IL NE TOUCHE JAMAIS LA PRODUCTION. Cluster dans un dossier temporaire,
# socket Unix seulement (`listen_addresses=''`), arrêté et supprimé en sortant.
# Aucune variable d'environnement Supabase n'est lue, aucun réseau.
#
# ⚠️ CE QU'IL N'EST PAS : une copie du schéma SETH. Le socle ci-dessous
# reproduit UNIQUEMENT ce que la migration et la checklist référencent —
# `auth.users`, `auth.uid()`, `students`, `exercise_library`,
# `workout_feedback`, `exercise_feedback`, `exercise_set_feedback` (contrainte
# RPE et politiques recopiées de la Production, mesurées le 31/12/2026), les
# trois aides RLS (`current_student_id`, `student_ids_entrainement_lecture`,
# `student_ids_entrainement_ecriture`, ramenées à une table de portée) et les
# privilèges PAR DÉFAUT de Supabase (`grant all … to anon, authenticated,
# service_role`). La même checklist a aussi été exécutée sur une base locale
# reconstruite depuis le schéma réel (voir le rapport du lot R2).
#
#   Lancement :
#     bash scripts/tests/sql/force-records-base-jetable.sh
#     PG_BIN=/chemin/vers/postgresql/17/bin bash scripts/tests/sql/force-records-base-jetable.sh
#   Il lui faut `initdb`, `pg_ctl` et `psql` (PostgreSQL 15 ou plus).
set -uo pipefail

RACINE="$(cd "$(dirname "$0")/../../.." && pwd)"
MIGRATION="$RACINE/supabase/migrations/20261231120000_force_records_eleve_et_rir_realise.sql"
CHECKLIST="$RACINE/supabase/tests/force_records_r2_checklist.sql"
RETOUR="$RACINE/docs/force-r2-retour-arriere.sql"
MIGRATION_R3="$RACINE/supabase/migrations/20261231130000_force_mouvements_sbd.sql"
CHECKLIST_R3="$RACINE/supabase/tests/force_sbd_r3_checklist.sql"
RETOUR_R3="$RACINE/docs/force-r3-retour-arriere.sql"
MIGRATION_D="$RACINE/supabase/migrations/20270101100000_force_records_r2_durcissement.sql"
CHECKLIST_D="$RACINE/supabase/tests/force_records_r2_durcissement_checklist.sql"
RETOUR_D="$RACINE/docs/force-r2-durcissement-retour-arriere.sql"
for f in "$MIGRATION" "$CHECKLIST" "$RETOUR" "$MIGRATION_R3" "$CHECKLIST_R3" "$RETOUR_R3" "$MIGRATION_D" "$CHECKLIST_D" "$RETOUR_D"; do [ -f "$f" ] || { echo "introuvable : $f"; exit 2; }; done

trouver_bin() {
  if [ -n "${PG_BIN:-}" ] && [ -x "$PG_BIN/initdb" ]; then echo "$PG_BIN"; return; fi
  for d in /opt/homebrew/opt/postgresql@17/bin /usr/local/opt/postgresql@17/bin \
           /usr/lib/postgresql/17/bin /usr/lib/postgresql/16/bin /opt/homebrew/opt/postgresql@16/bin; do
    [ -x "$d/initdb" ] && { echo "$d"; return; }
  done
  command -v initdb >/dev/null 2>&1 && { dirname "$(command -v initdb)"; return; }
}
BIN="$(trouver_bin)"
[ -n "$BIN" ] || { echo "PostgreSQL introuvable. Voir l'en-tête de ce fichier."; exit 2; }
echo "PostgreSQL : $("$BIN/initdb" --version)"

TMP="$(mktemp -d)"; PGDATA="$TMP/data"; SOCK="$TMP/sock"; mkdir -p "$SOCK"
nettoyer() { "$BIN/pg_ctl" -D "$PGDATA" stop -m immediate >/dev/null 2>&1; rm -rf "$TMP"; }
trap nettoyer EXIT
cluster_neuf() {
  "$BIN/pg_ctl" -D "$PGDATA" stop -m immediate >/dev/null 2>&1
  rm -rf "$PGDATA"; mkdir -p "$PGDATA"
  "$BIN/initdb" -D "$PGDATA" -U postgres -A trust --no-locale -E UTF8 >"$TMP/initdb.log" 2>&1 \
    || { echo "initdb a échoué :"; cat "$TMP/initdb.log"; exit 2; }
  printf "listen_addresses = ''\nunix_socket_directories = '%s'\nport = 54399\n" "$SOCK" >> "$PGDATA/postgresql.conf"
  "$BIN/pg_ctl" -D "$PGDATA" -l "$TMP/serveur.log" -w start >/dev/null || { echo "démarrage impossible"; cat "$TMP/serveur.log"; exit 2; }
}
cluster_neuf
Q() { "$BIN/psql" -h "$SOCK" -p 54399 -U postgres -X "$@"; }
appliquer() { { echo 'begin;'; cat "$1"; echo; echo 'commit;'; } | Q -v ON_ERROR_STOP=1 -q >"$TMP/$2.log" 2>&1; }

installer_socle() {
etape "Socle (objets référencés par les migrations, aucune donnée réelle)"
Q -v ON_ERROR_STOP=1 -q >"$TMP/socle.log" 2>&1 <<'SQL'
create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
grant anon, authenticated, service_role to postgres;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
grant usage on schema public to anon, authenticated, service_role;

create schema auth;
grant usage on schema auth to anon, authenticated, service_role;
create table auth.users (id uuid primary key, email text);
create function auth.uid() returns uuid language sql stable as $$
  select coalesce(nullif(current_setting('request.jwt.claim.sub', true), ''),
                  (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub'))::uuid
$$;

create table public.students (
  id uuid primary key, user_id uuid references auth.users(id) on delete set null,
  coach_id uuid, first_name text not null default '', last_name text not null default '');
create table public.exercise_library (
  id uuid primary key, name text not null, coach_id uuid,
  status text not null default 'active' check (status in ('active', 'archived')));
create table public.workout_feedback (
  id uuid primary key, student_id uuid not null references public.students(id) on delete cascade,
  completed boolean not null default false);
create table public.exercise_feedback (
  id uuid primary key,
  workout_feedback_id uuid not null references public.workout_feedback(id) on delete cascade,
  student_id uuid not null references public.students(id) on delete cascade,
  exercise_name text not null);
create table public.exercise_set_feedback (
  id uuid primary key default gen_random_uuid(),
  exercise_feedback_id uuid not null references public.exercise_feedback(id) on delete cascade,
  student_id uuid not null references public.students(id) on delete cascade,
  set_number integer not null, load_used text not null default '', reps_done text not null default '',
  rpe numeric,
  constraint exercise_set_feedback_rpe_check
    check (((rpe IS NULL) OR ((rpe >= (1)::numeric) AND (rpe <= (10)::numeric) AND ((rpe * (2)::numeric) = trunc((rpe * (2)::numeric)))))));

-- Portée du staff, réduite à une table (les vraies aides lisent coaches,
-- collaborateur_eleves et collaborateur_permissions).
create table public.socle_portee (user_id uuid, student_id uuid, ecriture boolean);
-- Staff « global » (administrateur, coach principal) : seul autorisé à
-- modifier un exercice GLOBAL, comme `exercise_library_manage_staff_update`.
create table public.socle_staff_global (user_id uuid primary key);
create function public.est_staff_global() returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.socle_staff_global where user_id = auth.uid()) $$;
alter table public.exercise_library enable row level security;
create policy socle_library_select on public.exercise_library for select
  using (status = 'active' or (select public.est_staff_global()));
create policy socle_library_update on public.exercise_library for update
  using ((select public.est_staff_global())) with check ((select public.est_staff_global()));
create function public.current_student_id() returns uuid language sql stable security definer set search_path = public as $$
  select id from public.students where user_id = auth.uid() $$;
create function public.student_ids_entrainement_lecture() returns setof uuid language sql stable security definer set search_path = public as $$
  select student_id from public.socle_portee where user_id = auth.uid() $$;
create function public.student_ids_entrainement_ecriture() returns setof uuid language sql stable security definer set search_path = public as $$
  select student_id from public.socle_portee where user_id = auth.uid() and ecriture $$;

-- Politiques de exercise_set_feedback recopiées de la Production (31/12/2026).
alter table public.exercise_set_feedback enable row level security;
create policy exercise_set_feedback_student_or_staff_select on public.exercise_set_feedback for select
  using ((student_id = (select public.current_student_id())) or (student_id in (select public.student_ids_entrainement_lecture())));
create policy exercise_set_feedback_student_or_staff_insert on public.exercise_set_feedback for insert
  with check ((student_id = (select public.current_student_id())) or (student_id in (select public.student_ids_entrainement_ecriture())));

-- Identités : mêmes UUID que supabase/tests/force_records_r2_fixture_schema_reel.sql.
insert into auth.users (id, email) values
  ('a0000000-0000-4000-8000-00000000000a', 'eleve-a@exemple.test'),
  ('a0000000-0000-4000-8000-00000000000b', 'eleve-b@exemple.test'),
  ('a0000000-0000-4000-8000-00000000000c', 'coach-c@exemple.test'),
  ('a0000000-0000-4000-8000-00000000000d', 'collab-d@exemple.test'),
  ('a0000000-0000-4000-8000-00000000000e', 'coach-e@exemple.test'),
  ('a0000000-0000-4000-8000-0000000000ff', 'admin-x@exemple.test');
insert into public.students (id, user_id) values
  ('b0000000-0000-4000-8000-00000000000a', 'a0000000-0000-4000-8000-00000000000a'),
  ('b0000000-0000-4000-8000-00000000000b', 'a0000000-0000-4000-8000-00000000000b');
insert into public.socle_portee values
  ('a0000000-0000-4000-8000-00000000000c', 'b0000000-0000-4000-8000-00000000000a', true),
  ('a0000000-0000-4000-8000-00000000000d', 'b0000000-0000-4000-8000-00000000000a', false),
  ('a0000000-0000-4000-8000-00000000000e', 'b0000000-0000-4000-8000-00000000000b', true),
  ('a0000000-0000-4000-8000-0000000000ff', 'b0000000-0000-4000-8000-00000000000a', true),
  ('a0000000-0000-4000-8000-0000000000ff', 'b0000000-0000-4000-8000-00000000000b', true);
insert into public.socle_staff_global values
  ('a0000000-0000-4000-8000-00000000000c'), ('a0000000-0000-4000-8000-0000000000ff');
insert into public.exercise_library (id, name) values
  ('e1000000-0000-4000-8000-000000000001', 'Squat (test R2)'),
  ('e1000000-0000-4000-8000-000000000002', 'Développé couché (test R2)'),
  ('e1000000-0000-4000-8000-000000000003', 'Exercice supprimable (test R2)');
insert into public.workout_feedback (id, student_id, completed) values
  ('f0000000-0000-4000-8000-00000000000a', 'b0000000-0000-4000-8000-00000000000a', true),
  ('f0000000-0000-4000-8000-00000000000b', 'b0000000-0000-4000-8000-00000000000b', true),
  ('f0000000-0000-4000-8000-0000000000a2', 'b0000000-0000-4000-8000-00000000000a', true);
insert into public.exercise_feedback (id, workout_feedback_id, student_id, exercise_name) values
  ('ef000000-0000-4000-8000-00000000000a', 'f0000000-0000-4000-8000-00000000000a', 'b0000000-0000-4000-8000-00000000000a', 'Squat (test R2)');
SQL
verdict $? "socle installé"
[ "$ECHECS" -eq 0 ] || { cat "$TMP/socle.log"; exit 1; }
}

ECHECS=0
etape() { echo "── $1"; }
verdict() { if [ "$1" -eq 0 ]; then echo "   ok - $2"; else echo "   ÉCHEC - $2"; ECHECS=$((ECHECS + 1)); fi; }

# PHASES : « r2r3 », « durcissement », ou les deux (défaut). Permet de lancer
# chaque moitié séparément quand l'environnement limite la durée d'une
# commande ; le contenu des contrôles est identique.
PHASES="${PHASES:-r2r3 durcissement}"
phase() { case " $PHASES " in *" $1 "*) return 0 ;; *) return 1 ;; esac; }

if phase r2r3; then
installer_socle

schema_signature() {
  Q -At -c "select string_agg(x, E'\n' order by x) from (
    select 'T '||table_schema||'.'||table_name||'.'||column_name||':'||data_type||':'||is_nullable as x from information_schema.columns where table_schema = 'public'
    union all select 'P '||tablename||' '||policyname||' '||cmd||' '||coalesce(qual,'')||' '||coalesce(with_check,'') from pg_policies where schemaname = 'public'
    union all select 'C '||conrelid::regclass::text||' '||conname||' '||pg_get_constraintdef(oid) from pg_constraint where connamespace = 'public'::regnamespace
    union all select 'F '||p.oid::regprocedure::text from pg_proc p where p.pronamespace = 'public'::regnamespace
    union all select 'I '||indexdef from pg_indexes where schemaname = 'public') s"
}
AVANT="$(schema_signature)"
# Une signature vide rendrait les comparaisons ci-dessous vraies sans rien
# prouver : on exige qu'elle décrive réellement le socle.
[ "$(printf '%s\n' "$AVANT" | grep -c '^T public.exercise_set_feedback.rpe:')" -eq 1 ]; verdict $? "signature du schéma non vide (socle décrit)"

etape "Migration 20261231120000"
{ echo 'begin;'; cat "$MIGRATION"; echo; echo 'commit;'; } | Q -v ON_ERROR_STOP=1 -q >"$TMP/migration.log" 2>&1
verdict $? "migration appliquée sans erreur"
APRES="$(schema_signature)"
[ "$(printf '%s\n' "$APRES" | grep -c '^T public.exercise_set_feedback.rir:numeric:YES$')" -eq 1 ]; verdict $? "signature après migration : colonne rir présente"

etape "Checklist"
Q -q -f "$CHECKLIST" >"$TMP/checklist.log" 2>&1
CODE=$?
grep -o 'ok - .*' "$TMP/checklist.log" | sed 's/^/   /'
NB_OK=$(grep -c 'NOTICE:  ok - ' "$TMP/checklist.log")
verdict $CODE "checklist exécutée jusqu'au bout"
[ "$NB_OK" -eq 76 ]; verdict $? "76 contrôles réussis (obtenu : $NB_OK)"
grep -E 'ECHEC|ERROR' "$TMP/checklist.log" | sed 's/^/   /' | head -5

etape "Retour arrière puis rejeu"
Q -v ON_ERROR_STOP=1 -q -f "$RETOUR" >"$TMP/retour.log" 2>&1
verdict $? "retour arrière appliqué"
[ "$(schema_signature)" = "$AVANT" ]; verdict $? "schéma après retour arrière = schéma d'avant la migration"
{ echo 'begin;'; cat "$MIGRATION"; echo; echo 'commit;'; } | Q -v ON_ERROR_STOP=1 -q >"$TMP/rejeu.log" 2>&1
verdict $? "migration rejouée après retour arrière"
[ "$(schema_signature)" = "$APRES" ]; verdict $? "schéma après rejeu = schéma après la première application"

echo
etape "PHASE R3 — second cluster neuf"
cluster_neuf
installer_socle
appliquer "$MIGRATION" r2; verdict $? "migration R2 appliquée"
APRES_R2="$(schema_signature)"
appliquer "$MIGRATION_R3" r3; verdict $? "migration R3 appliquée"
APRES_R3="$(schema_signature)"
[ "$(printf '%s\n' "$APRES_R3" | grep -c '^T public.exercise_library.mouvement_sbd:text:YES$')" -eq 1 ]; verdict $? "signature après R3 : colonne mouvement_sbd présente"
Q -q -f "$CHECKLIST_R3" >"$TMP/checklist-r3.log" 2>&1
CODE=$?
grep -o 'ok - .*' "$TMP/checklist-r3.log" | sed 's/^/   /'
NB_OK=$(grep -c 'NOTICE:  ok - ' "$TMP/checklist-r3.log")
verdict $CODE "checklist R3 exécutée jusqu'au bout"
[ "$NB_OK" -eq 31 ]; verdict $? "31 contrôles R3 réussis (obtenu : $NB_OK)"
grep -E 'ECHEC|ERROR' "$TMP/checklist-r3.log" | sed 's/^/   /' | head -5
Q -v ON_ERROR_STOP=1 -q -f "$RETOUR_R3" >"$TMP/retour-r3.log" 2>&1
verdict $? "retour arrière R3 appliqué"
[ "$(schema_signature)" = "$APRES_R2" ]; verdict $? "schéma après retour arrière R3 = schéma après R2"
appliquer "$MIGRATION_R3" rejeu-r3; verdict $? "migration R3 rejouée"
[ "$(schema_signature)" = "$APRES_R3" ]; verdict $? "schéma après rejeu R3 = schéma après la première application"

etape "Checklist R2 complète, R3 appliqué (troisième cluster neuf)"
cluster_neuf
installer_socle
appliquer "$MIGRATION" r2-bis; appliquer "$MIGRATION_R3" r3-bis
Q -q -f "$CHECKLIST" >"$TMP/checklist-r2-bis.log" 2>&1
CODE=$?
NB_OK=$(grep -c 'NOTICE:  ok - ' "$TMP/checklist-r2-bis.log")
verdict $CODE "checklist R2 exécutée jusqu'au bout avec R3 appliqué"
[ "$NB_OK" -eq 76 ]; verdict $? "76 contrôles R2 réussis avec R3 appliqué (obtenu : $NB_OK)"

fi

if phase durcissement; then
echo
etape "PHASE DURCISSEMENT R2 (migration 20270101100000)"
# Signature RICHE : le durcissement remplace le CORPS de deux fonctions et
# ajoute des déclencheurs et des révocations ; la signature courte ci-dessus
# (noms de fonctions seulement) ne les verrait pas.
signature_riche() {
  Q -At -c "select string_agg(x, E'\n' order by x) from (
    select 'T '||table_schema||'.'||table_name||'.'||column_name||':'||data_type||':'||is_nullable as x from information_schema.columns where table_schema = 'public'
    union all select 'P '||tablename||' '||policyname||' '||cmd||' '||coalesce(qual,'')||' '||coalesce(with_check,'') from pg_policies where schemaname = 'public'
    union all select 'C '||conrelid::regclass::text||' '||conname||' '||pg_get_constraintdef(oid) from pg_constraint where connamespace = 'public'::regnamespace
    union all select 'F '||p.oid::regprocedure::text||' '||md5(pg_get_functiondef(p.oid))||' '||coalesce(array_to_string(p.proacl, ','), '') from pg_proc p where p.pronamespace = 'public'::regnamespace
    union all select 'I '||indexdef from pg_indexes where schemaname = 'public'
    union all select 'G '||table_name||' '||grantee||' '||privilege_type from information_schema.role_table_grants where table_schema = 'public'
    union all select 'D '||tgrelid::regclass::text||' '||tgname||' '||md5(pg_get_triggerdef(oid)) from pg_trigger where not tgisinternal) s"
}
cluster_neuf
installer_socle
appliquer "$MIGRATION" d-r2; verdict $? "migration R2 appliquée"
SIG_R2="$(signature_riche)"
[ "$(printf '%s\n' "$SIG_R2" | grep -c '^D student_strength_records ')" -eq 2 ]; verdict $? "signature riche non vide (deux déclencheurs R2 décrits)"
appliquer "$MIGRATION_D" d-d; verdict $? "migration de durcissement appliquée"
SIG_D="$(signature_riche)"
[ "$SIG_D" != "$SIG_R2" ]; verdict $? "le durcissement change bien le catalogue"
Q -q -f "$CHECKLIST" >"$TMP/checklist-r2-d.log" 2>&1; CODE=$?
NB_OK=$(grep -c 'NOTICE:  ok - ' "$TMP/checklist-r2-d.log")
verdict $CODE "checklist R2 exécutée jusqu'au bout avec le durcissement"
[ "$NB_OK" -eq 76 ]; verdict $? "76 contrôles R2 réussis avec le durcissement (obtenu : $NB_OK)"
grep -E 'ECHEC|ERROR' "$TMP/checklist-r2-d.log" | sed 's/^/   /' | head -5

cluster_neuf
installer_socle
appliquer "$MIGRATION" d2-r2; appliquer "$MIGRATION_D" d2-d
Q -q -f "$CHECKLIST_D" >"$TMP/checklist-d.log" 2>&1; CODE=$?
grep -o 'ok - .*' "$TMP/checklist-d.log" | sed 's/^/   /'
NB_OK=$(grep -c 'NOTICE:  ok - ' "$TMP/checklist-d.log")
verdict $CODE "checklist du durcissement exécutée jusqu'au bout"
[ "$NB_OK" -eq 40 ]; verdict $? "40 contrôles du durcissement réussis (obtenu : $NB_OK)"
grep -E 'ECHEC|ERROR' "$TMP/checklist-d.log" | sed 's/^/   /' | head -5

etape "Retour arrière du durcissement"
cluster_neuf
installer_socle
appliquer "$MIGRATION" d3-r2; SIG_R2="$(signature_riche)"
appliquer "$MIGRATION_D" d3-d; SIG_D="$(signature_riche)"
Q -v ON_ERROR_STOP=1 -q -f "$RETOUR_D" >"$TMP/retour-d.log" 2>&1
verdict $? "retour arrière du durcissement appliqué"
[ "$(signature_riche)" = "$SIG_R2" ]; verdict $? "catalogue après retour arrière = catalogue après R2 (corps des fonctions, déclencheurs et privilèges compris)"
appliquer "$MIGRATION_D" d3-rejeu; verdict $? "durcissement rejoué après retour arrière"
[ "$(signature_riche)" = "$SIG_D" ]; verdict $? "catalogue après rejeu = catalogue après la première application"
# Un rétablissement existe : le retour arrière doit REFUSER, sans rien modifier.
Q -v ON_ERROR_STOP=1 -q >"$TMP/d3-retablissement.log" 2>&1 <<'SQL'
insert into public.student_strength_records (id, student_id, exercise_library_id, type_record, charge_kg, unite_charge, statut, source, realise_le)
  values ('33333333-0000-4000-8000-0000000000a0', 'b0000000-0000-4000-8000-00000000000a', 'e1000000-0000-4000-8000-000000000001', '1rm', 100, 'totale', 'reel', 'coach', '2026-10-01');
insert into public.student_strength_records (id, student_id, exercise_library_id, type_record, charge_kg, unite_charge, statut, source, realise_le, remplace_id)
  values ('33333333-0000-4000-8000-0000000000c0', 'b0000000-0000-4000-8000-00000000000a', 'e1000000-0000-4000-8000-000000000001', '1rm', 105, 'totale', 'reel', 'coach', '2026-10-01', '33333333-0000-4000-8000-0000000000a0');
insert into public.student_strength_records (student_id, exercise_library_id, type_record, charge_kg, unite_charge, statut, source, realise_le, remplace_id, annule)
  values ('b0000000-0000-4000-8000-00000000000a', 'e1000000-0000-4000-8000-000000000001', '1rm', 1, 'totale', 'reel', 'coach', '2026-10-01', '33333333-0000-4000-8000-0000000000c0', true);
SQL
verdict $? "un rétablissement créé"
Q -v ON_ERROR_STOP=1 -q -f "$RETOUR_D" >"$TMP/retour-d-refus.log" 2>&1
[ $? -ne 0 ] && grep -q "Retour arrière refusé" "$TMP/retour-d-refus.log"; verdict $? "retour arrière refusé tant qu'un rétablissement existe"
[ "$(signature_riche)" = "$SIG_D" ]; verdict $? "refus : catalogue inchangé"

etape "R3 par-dessus le durcissement"
cluster_neuf
installer_socle
appliquer "$MIGRATION" d4-r2; appliquer "$MIGRATION_D" d4-d; appliquer "$MIGRATION_R3" d4-r3; verdict $? "R3 appliquée après le durcissement"
Q -q -f "$CHECKLIST_R3" >"$TMP/checklist-r3-d.log" 2>&1; CODE=$?
NB_OK=$(grep -c 'NOTICE:  ok - ' "$TMP/checklist-r3-d.log")
[ "$CODE" -eq 0 ] && [ "$NB_OK" -eq 31 ]; verdict $? "31 contrôles R3 réussis avec le durcissement (obtenu : $NB_OK)"
fi

echo
if [ "$ECHECS" -eq 0 ]; then echo "BANC FORCE R2 + R3 + DURCISSEMENT : TOUT EST VERT"; exit 0; fi
echo "BANC FORCE R2 + R3 + DURCISSEMENT : $ECHECS ÉCHEC(S)"; exit 1
