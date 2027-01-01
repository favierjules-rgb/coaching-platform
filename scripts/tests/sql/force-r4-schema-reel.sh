#!/usr/bin/env bash
# ════════════════════════════════════════════════════════════════════════════
# FORCE — LOTS R4 ET R5 : BANC SUR LE SCHÉMA RÉEL (base locale isolée, SANS DONNÉES)
# ════════════════════════════════════════════════════════════════════════════
# La migration R4 remplace trois fonctions qui lisent une dizaine de tables
# (`save_training_session_blocks`, `provision_program_copy`,
# `build_prescribed_snapshot`) : le socle réduit du banc R2/R3 ne suffit pas.
# Ce banc reconstruit donc une base depuis un EXPORT DE SCHÉMA de la
# Production (`roles.sql`, `schema_auth_storage.sql`, `schema.sql` — le
# fichier `data.sql` n'est JAMAIS lu), applique les migrations postérieures à
# l'export, puis :
#   1. R2, R3, R4 ; écart de catalogue limité au périmètre R4 ; fixture
#      d'identités du lot R2 ; checklist `supabase/tests/force_prescription_r4_checklist.sql` ;
#   2. retour arrière R4 (`docs/force-r4-retour-arriere.sql`) : catalogue égal
#      à celui d'après R3, à une exception documentée (espaces de fin d'une
#      ligne vide de `save_training_session_blocks`) ; rejeu de R4 ;
#   3. checklists R2 (76) et R3 (31) complètes avec R4 appliqué ;
#   4. lot R5 : R2 à R5, fixture, checklist `force_detection_r5_checklist.sql`
#      (détection, idempotence, doublons, droits, retour modifié) ;
#   5. retour arrière R5 (`docs/force-r5-retour-arriere.sql`) : catalogue égal à
#      celui d'après R4 ; rejeu ; checklists R2, R3 et R4 avec R5 appliqué.
#
# ⚠️ IL NE TOUCHE JAMAIS LA PRODUCTION. Cluster dans un dossier temporaire,
# socket Unix seulement (`listen_addresses=''`), arrêté et supprimé en sortant.
# Aucune variable Supabase n'est lue, aucun réseau.
#
#   Lancement :
#     EXPORT_SCHEMA=/chemin/vers/export bash scripts/tests/sql/force-r4-schema-reel.sh
#   Variables : EXPORT_SCHEMA (obligatoire) ; PG_BIN (dossier d'initdb/pg_ctl/psql,
#   PostgreSQL 17) ; MIGRATIONS_APRES_EXPORT (liste séparée par des espaces des
#   migrations postérieures à l'export, sans extension — défaut : les cinq
#   migrations Lot 2 / P67, postérieures à l'export du 26/12/2026).
set -uo pipefail

RACINE="$(cd "$(dirname "$0")/../../.." && pwd)"
M2="$RACINE/supabase/migrations/20261231120000_force_records_eleve_et_rir_realise.sql"
M3="$RACINE/supabase/migrations/20261231130000_force_mouvements_sbd.sql"
M4="$RACINE/supabase/migrations/20261231140000_force_prescription_intensite.sql"
RETOUR4="$RACINE/docs/force-r4-retour-arriere.sql"
FIXTURE="$RACINE/supabase/tests/force_records_r2_fixture_schema_reel.sql"
CK2="$RACINE/supabase/tests/force_records_r2_checklist.sql"
CK3="$RACINE/supabase/tests/force_sbd_r3_checklist.sql"
CK4="$RACINE/supabase/tests/force_prescription_r4_checklist.sql"
M5="$RACINE/supabase/migrations/20261231150000_force_detection_records.sql"
RETOUR5="$RACINE/docs/force-r5-retour-arriere.sql"
CK5="$RACINE/supabase/tests/force_detection_r5_checklist.sql"
MD="$RACINE/supabase/migrations/20270101100000_force_records_r2_durcissement.sql"
CKD="$RACINE/supabase/tests/force_records_r2_durcissement_checklist.sql"
RETOURD="$RACINE/docs/force-r2-durcissement-retour-arriere.sql"
: "${EXPORT_SCHEMA:?EXPORT_SCHEMA doit désigner le dossier du schéma exporté (roles.sql, schema_auth_storage.sql, schema.sql)}"
for f in "$M2" "$M3" "$M4" "$RETOUR4" "$FIXTURE" "$CK2" "$CK3" "$CK4" "$M5" "$RETOUR5" "$CK5" "$MD" "$CKD" "$RETOURD" \
         "$EXPORT_SCHEMA/roles.sql" "$EXPORT_SCHEMA/schema_auth_storage.sql" "$EXPORT_SCHEMA/schema.sql"; do
  [ -f "$f" ] || { echo "introuvable : $f"; exit 2; }
done
MIGRATIONS_APRES_EXPORT="${MIGRATIONS_APRES_EXPORT:-20261215120000_perf_lot2_vague1_index_et_rls 20261219090000_perf_lot2_h_court_circuit_admin 20261219100000_perf_lot2_e_ensembles_eleve 20261219110000_perf_lot2_b_affectations_documents 20261220090000_perf_lot2_p67_predicats_aplatis_chemin_admin}"

BIN="${PG_BIN:-$(dirname "$(command -v initdb 2>/dev/null || echo /introuvable/initdb)")}"
[ -x "$BIN/initdb" ] || { echo "PostgreSQL introuvable : définir PG_BIN."; exit 2; }
echo "PostgreSQL : $("$BIN/initdb" --version)"

TMP="$(mktemp -d)"; PGDATA="$TMP/data"; SOCK="$TMP/sock"; J="$TMP/journal"; mkdir -p "$SOCK" "$J"
nettoyer() { "$BIN/pg_ctl" -D "$PGDATA" stop -m immediate >/dev/null 2>&1; rm -rf "$TMP"; }
trap nettoyer EXIT
"$BIN/initdb" -D "$PGDATA" -U postgres -A trust --no-locale -E UTF8 >"$J/initdb.log" 2>&1 || { cat "$J/initdb.log"; exit 2; }
printf "listen_addresses = ''\nunix_socket_directories = '%s'\nport = 54398\njit = off\n" "$SOCK" >> "$PGDATA/postgresql.conf"
"$BIN/pg_ctl" -D "$PGDATA" -l "$J/serveur.log" -w start >/dev/null || { cat "$J/serveur.log"; exit 2; }
BASE=socle
Q() { "$BIN/psql" -h "$SOCK" -p 54398 -U postgres -d "$BASE" -X "$@"; }

ECHECS=0
etape() { echo "── $1"; }
verdict() { if [ "$1" -eq 0 ]; then echo "   ok - $2"; else echo "   ÉCHEC - $2"; ECHECS=$((ECHECS + 1)); fi; }

etape "Socle : schéma réel de l'export, aucune donnée"
"$BIN/psql" -h "$SOCK" -p 54398 -U postgres -d postgres -X -q -c "create database socle" >/dev/null
Q -v ON_ERROR_STOP=1 -q >"$J/roles.log" 2>&1 <<'SQL'
do $$ declare r text; begin
  foreach r in array array['anon','authenticated','service_role','authenticator','dashboard_user','pgbouncer',
    'supabase_admin','supabase_auth_admin','supabase_storage_admin','supabase_functions_admin','supabase_privileged_role',
    'supabase_read_only_user','supabase_realtime_admin','supabase_replication_admin','supabase_etl_admin','cli_login_postgres'] loop
    if not exists (select 1 from pg_roles where rolname = r) then execute format('create role %I nologin', r); end if;
  end loop; end $$;
alter role service_role bypassrls; alter role authenticator noinherit;
grant anon, authenticated, service_role to authenticator; grant anon, authenticated, service_role to postgres;
grant authenticator to supabase_storage_admin;
create schema if not exists extensions; create schema if not exists vault;
create publication supabase_realtime;
SQL
verdict $? "rôles Supabase créés"
SANS_EXT='s/^(CREATE EXTENSION IF NOT EXISTS "(pg_cron|pg_net|supabase_vault)".*)$/-- [base locale] extension indisponible : \1/'
for f in roles.sql schema_auth_storage.sql schema.sql; do
  sed -E "$SANS_EXT" "$EXPORT_SCHEMA/$f" | Q -v ON_ERROR_STOP=0 -q >"$J/$f.log" 2>&1
  echo "   $f chargé ($(grep -c 'ERROR:' "$J/$f.log") erreur(s) attendues de l'environnement local, voir le rapport R2)"
done
for m in $MIGRATIONS_APRES_EXPORT; do
  { echo 'begin;'; cat "$RACINE/supabase/migrations/$m.sql"; echo; echo 'commit;'; } | Q -v ON_ERROR_STOP=1 -q >"$J/$m.log" 2>&1
  verdict $? "migration postérieure à l'export : $m"
done
[ "$(Q -At -c "select count(*) from public.students")" = "0" ]; verdict $? "aucune donnée élève dans le socle"

catalogue() {
  Q -At -c "select 'T '||table_schema||'.'||table_name||'.'||column_name||':'||data_type||':'||is_nullable||':'||coalesce(column_default,'') from information_schema.columns where table_schema in ('public','auth','storage','rls_interne')" \
        -c "select 'P '||schemaname||'.'||tablename||'|'||policyname||'|'||cmd||'|'||array_to_string(roles,',')||'|'||coalesce(qual,'')||'|'||coalesce(with_check,'') from pg_policies" \
        -c "select 'F '||p.oid::regprocedure::text||' '||md5(pg_get_functiondef(p.oid))||' '||coalesce(array_to_string(p.proacl,','),'') from pg_proc p where p.pronamespace in ('public'::regnamespace,'rls_interne'::regnamespace,'auth'::regnamespace,'storage'::regnamespace) and p.prokind='f'" \
        -c "select 'C '||conrelid::regclass::text||' '||conname||' '||pg_get_constraintdef(oid) from pg_constraint where connamespace in ('public'::regnamespace,'auth'::regnamespace,'storage'::regnamespace)" \
        -c "select 'I '||indexdef from pg_indexes where schemaname in ('public','auth','storage')" \
        -c "select 'G '||table_schema||'.'||table_name||' '||grantee||' '||privilege_type from information_schema.role_table_grants where table_schema in ('public','storage','auth')" \
        -c "select 'D '||event_object_schema||'.'||event_object_table||' '||trigger_name||' '||action_timing||' '||event_manipulation||' '||md5(action_statement) from information_schema.triggers" \
    | LC_ALL=C sort
}
neuve() { BASE=postgres; Q -q -c "drop database if exists $1" -c "create database $1 template socle" >/dev/null 2>&1; BASE=$1; }
appliquer() { { echo 'begin;'; cat "$1"; echo; echo 'commit;'; } | Q -v ON_ERROR_STOP=1 -q >"$J/$2.log" 2>&1; }
compter() { grep -c 'NOTICE:  ok - ' "$1"; }

# DURCISSEMENT_SEUL=1 : seulement la phase 6 (durcissement R2), quand
# l'environnement limite la durée d'une commande ; SANS_DURCISSEMENT=1 : les
# phases 1 à 5 seules. Par défaut, tout.
if [ -z "${DURCISSEMENT_SEUL:-}" ]; then
etape "1. R2, R3, R4 puis checklist R4"
neuve t1
appliquer "$M2" t1-r2; verdict $? "R2 appliquée"
appliquer "$M3" t1-r3; verdict $? "R3 appliquée"
catalogue > "$J/cat-r3.txt"
appliquer "$M4" t1-r4; verdict $? "R4 appliquée"
catalogue > "$J/cat-r4.txt"
[ "$(LC_ALL=C comm -23 "$J/cat-r3.txt" "$J/cat-r4.txt" | grep -cvE '^F (save_training_session_blocks|provision_program_copy|build_prescribed_snapshot)\(')" -eq 0 ]
verdict $? "R4 ne retire du catalogue que les trois définitions remplacées"
[ "$(LC_ALL=C comm -13 "$J/cat-r3.txt" "$J/cat-r4.txt" | grep -cvE 'workout_exercises(\.| workout_exercises_)(intensite|charge|type_charge|rpe_cible_exclusif)|^F (force_|save_training_session_blocks|provision_program_copy|build_prescribed_snapshot)')" -eq 0 ]
verdict $? "R4 n'ajoute que ses colonnes, contraintes et fonctions (aucune politique, aucun droit de table)"
Q -v ON_ERROR_STOP=1 -q -f "$FIXTURE" >"$J/t1-fixture.log" 2>&1; verdict $? "fixture d'identités chargée"
Q -q -f "$CK4" >"$J/t1-ck4.log" 2>&1; CODE=$?
grep -o 'ok - .*' "$J/t1-ck4.log" | sed 's/^/   /'
verdict $CODE "checklist R4 exécutée jusqu'au bout"
[ "$(compter "$J/t1-ck4.log")" -eq 60 ]; verdict $? "60 contrôles R4 réussis (obtenu : $(compter "$J/t1-ck4.log"))"
grep -E 'ECHEC|ERROR' "$J/t1-ck4.log" | sed 's/^/   /' | head -5

etape "2. Retour arrière R4 puis rejeu"
neuve t2
appliquer "$M2" t2-r2; appliquer "$M3" t2-r3
catalogue > "$J/cat-t2-r3.txt"
sans_espaces='[ \t]+(\n|$)'
Q -At -c "select regexp_replace(pg_get_functiondef('public.save_training_session_blocks'::regproc), '$sans_espaces', '\1', 'g')" > "$J/save-avant.txt"
appliquer "$M4" t2-r4; catalogue > "$J/cat-t2-r4.txt"
Q -v ON_ERROR_STOP=1 -q -f "$RETOUR4" >"$J/t2-retour.log" 2>&1; verdict $? "retour arrière R4 appliqué"
catalogue > "$J/cat-t2-retour.txt"
[ "$(LC_ALL=C diff "$J/cat-t2-r3.txt" "$J/cat-t2-retour.txt" | grep '^[<>]' | grep -cv '^[<>] F save_training_session_blocks(jsonb) ')" -eq 0 ]
verdict $? "catalogue après retour arrière = catalogue après R3 (hors save_training_session_blocks, comparée ci-dessous)"
Q -At -c "select regexp_replace(pg_get_functiondef('public.save_training_session_blocks'::regproc), '$sans_espaces', '\1', 'g')" > "$J/save-apres.txt"
cmp -s "$J/save-avant.txt" "$J/save-apres.txt"; verdict $? "save_training_session_blocks restaurée à l'identique, aux espaces de fin de ligne près"
appliquer "$M4" t2-rejeu; verdict $? "R4 rejouée après retour arrière"
catalogue > "$J/cat-t2-rejeu.txt"
cmp -s "$J/cat-t2-r4.txt" "$J/cat-t2-rejeu.txt"; verdict $? "catalogue après rejeu = catalogue après la première application"

etape "3. Non-régression : checklists R2 et R3 avec R4 appliqué"
neuve t3
appliquer "$M2" t3-r2; appliquer "$M3" t3-r3; appliquer "$M4" t3-r4
Q -v ON_ERROR_STOP=1 -q -f "$FIXTURE" >/dev/null 2>&1
Q -q -f "$CK2" >"$J/t3-ck2.log" 2>&1; CODE=$?
verdict $CODE "checklist R2 exécutée jusqu'au bout"
[ "$(compter "$J/t3-ck2.log")" -eq 76 ]; verdict $? "76 contrôles R2 réussis avec R4 (obtenu : $(compter "$J/t3-ck2.log"))"
neuve t4
appliquer "$M2" t4-r2; appliquer "$M3" t4-r3; appliquer "$M4" t4-r4
Q -v ON_ERROR_STOP=1 -q -f "$FIXTURE" >/dev/null 2>&1
Q -q -f "$CK3" >"$J/t4-ck3.log" 2>&1; CODE=$?
verdict $CODE "checklist R3 exécutée jusqu'au bout"
[ "$(compter "$J/t4-ck3.log")" -eq 31 ]; verdict $? "31 contrôles R3 réussis avec R4 (obtenu : $(compter "$J/t4-ck3.log"))"

etape "4. Lot R5 : R2 à R5 puis checklist R5"
neuve t5
appliquer "$M2" t5-r2; appliquer "$M3" t5-r3; appliquer "$M4" t5-r4
catalogue > "$J/cat-t5-r4.txt"
appliquer "$M5" t5-r5; verdict $? "R5 appliquée"
catalogue > "$J/cat-t5-r5.txt"
[ "$(LC_ALL=C comm -23 "$J/cat-t5-r4.txt" "$J/cat-t5-r5.txt" | wc -l)" -eq 0 ]; verdict $? "R5 ne retire rien du catalogue (la table des records du lot R2 est intacte)"
[ "$(LC_ALL=C comm -13 "$J/cat-t5-r4.txt" "$J/cat-t5-r5.txt" | grep -cvE 'student_strength_detections|detecter_records_retour')" -eq 0 ]
verdict $? "R5 n'ajoute que le registre des détections et la fonction de détection"
Q -v ON_ERROR_STOP=1 -q -f "$FIXTURE" >"$J/t5-fixture.log" 2>&1; verdict $? "fixture d'identités chargée"
Q -q -f "$CK5" >"$J/t5-ck5.log" 2>&1; CODE=$?
grep -o 'ok - .*' "$J/t5-ck5.log" | sed 's/^/   /'
verdict $CODE "checklist R5 exécutée jusqu'au bout"
[ "$(compter "$J/t5-ck5.log")" -eq 47 ]; verdict $? "47 contrôles R5 réussis (obtenu : $(compter "$J/t5-ck5.log"))"
grep -E 'ECHEC|ERROR' "$J/t5-ck5.log" | sed 's/^/   /' | head -5

etape "5. Retour arrière R5, rejeu, non-régression R2 à R4 avec R5"
neuve t6
appliquer "$M2" t6-r2; appliquer "$M3" t6-r3; appliquer "$M4" t6-r4
catalogue > "$J/cat-t6-r4.txt"
appliquer "$M5" t6-r5; catalogue > "$J/cat-t6-r5.txt"
Q -v ON_ERROR_STOP=1 -q -f "$RETOUR5" >"$J/t6-retour.log" 2>&1; verdict $? "retour arrière R5 appliqué"
catalogue > "$J/cat-t6-retour.txt"
cmp -s "$J/cat-t6-r4.txt" "$J/cat-t6-retour.txt"; verdict $? "catalogue après retour arrière R5 = catalogue après R4"
appliquer "$M5" t6-rejeu; verdict $? "R5 rejouée"
catalogue > "$J/cat-t6-rejeu.txt"
cmp -s "$J/cat-t6-r5.txt" "$J/cat-t6-rejeu.txt"; verdict $? "catalogue après rejeu R5 = catalogue après la première application"
for paire in "$CK2:76" "$CK3:31" "$CK4:60"; do
  ck="${paire%%:*}"; attendu="${paire##*:}"; nom="$(basename "$ck" .sql)"
  neuve "t7_${attendu}"
  appliquer "$M2" "$nom-r2"; appliquer "$M3" "$nom-r3"; appliquer "$M4" "$nom-r4"; appliquer "$M5" "$nom-r5"
  Q -v ON_ERROR_STOP=1 -q -f "$FIXTURE" >/dev/null 2>&1
  Q -q -f "$ck" >"$J/$nom-r5.log" 2>&1; CODE=$?
  [ "$CODE" -eq 0 ] && [ "$(compter "$J/$nom-r5.log")" -eq "$attendu" ]
  verdict $? "$nom avec R5 : $attendu contrôles (obtenu : $(compter "$J/$nom-r5.log"))"
done

fi

if [ -z "${SANS_DURCISSEMENT:-}" ]; then
etape "6. Durcissement R2 (migration 20270101100000) après R2 à R5"
neuve t8
appliquer "$M2" t8-r2; appliquer "$M3" t8-r3; appliquer "$M4" t8-r4; appliquer "$M5" t8-r5
catalogue > "$J/cat-t8-r5.txt"
appliquer "$MD" t8-d; verdict $? "durcissement appliqué après R5"
catalogue > "$J/cat-t8-d.txt"
[ "$(LC_ALL=C comm -13 "$J/cat-t8-r5.txt" "$J/cat-t8-d.txt" | grep -cvE 'student_strength_records|retablit')" -eq 0 ]
verdict $? "le durcissement ne touche que la table des records et ses fonctions"
Q -v ON_ERROR_STOP=1 -q -f "$FIXTURE" >"$J/t8-fixture.log" 2>&1; verdict $? "fixture d'identités chargée"
Q -q -f "$CKD" >"$J/t8-ckd.log" 2>&1; CODE=$?
grep -o 'ok - .*' "$J/t8-ckd.log" | sed 's/^/   /'
verdict $CODE "checklist du durcissement exécutée jusqu'au bout (schéma réel)"
[ "$(compter "$J/t8-ckd.log")" -eq 40 ]; verdict $? "40 contrôles du durcissement réussis (obtenu : $(compter "$J/t8-ckd.log"))"
grep -E 'ECHEC|ERROR' "$J/t8-ckd.log" | sed 's/^/   /' | head -5

neuve t9
appliquer "$M2" t9-r2; appliquer "$M3" t9-r3; appliquer "$M4" t9-r4; appliquer "$M5" t9-r5
catalogue > "$J/cat-t9-r5.txt"
appliquer "$MD" t9-d; catalogue > "$J/cat-t9-d.txt"
Q -v ON_ERROR_STOP=1 -q -f "$RETOURD" >"$J/t9-retour.log" 2>&1; verdict $? "retour arrière du durcissement appliqué"
catalogue > "$J/cat-t9-retour.txt"
cmp -s "$J/cat-t9-r5.txt" "$J/cat-t9-retour.txt"; verdict $? "catalogue après retour arrière = catalogue après R5"
appliquer "$MD" t9-rejeu; verdict $? "durcissement rejoué"
catalogue > "$J/cat-t9-rejeu.txt"
cmp -s "$J/cat-t9-d.txt" "$J/cat-t9-rejeu.txt"; verdict $? "catalogue après rejeu = catalogue après la première application"

for paire in "$CK2:76" "$CK3:31" "$CK4:60" "$CK5:47"; do
  ck="${paire%%:*}"; attendu="${paire##*:}"; nom="$(basename "$ck" .sql)"
  neuve "t10_${attendu}"
  appliquer "$M2" "$nom-d-r2"; appliquer "$M3" "$nom-d-r3"; appliquer "$M4" "$nom-d-r4"; appliquer "$M5" "$nom-d-r5"; appliquer "$MD" "$nom-d-d"
  Q -v ON_ERROR_STOP=1 -q -f "$FIXTURE" >/dev/null 2>&1
  Q -q -f "$ck" >"$J/$nom-d.log" 2>&1; CODE=$?
  [ "$CODE" -eq 0 ] && [ "$(compter "$J/$nom-d.log")" -eq "$attendu" ]
  verdict $? "$nom avec R5 et le durcissement : $attendu contrôles (obtenu : $(compter "$J/$nom-d.log"))"
  grep -E 'ECHEC|ERROR' "$J/$nom-d.log" | sed 's/^/   /' | head -3
done
fi

echo
if [ "$ECHECS" -eq 0 ]; then echo "BANC FORCE R4 + R5 (SCHÉMA RÉEL) : TOUT EST VERT"; exit 0; fi
echo "BANC FORCE R4 + R5 (SCHÉMA RÉEL) : $ECHECS ÉCHEC(S)"; exit 1
