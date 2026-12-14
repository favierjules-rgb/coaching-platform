#!/usr/bin/env bash
# ════════════════════════════════════════════════════════════════════════
# PHOTO REPAS IA — LOT P1 : BANC POSTGRESQL JETABLE
# ════════════════════════════════════════════════════════════════════════
# Démontre, sur un vrai PostgreSQL, ce qu'aucun test TypeScript ne peut
# démontrer : que deux transactions SIMULTANÉES ne créent pas deux droits,
# et ne dépassent pas le plafond journalier.
#
# ⚠️ IL NE TOUCHE JAMAIS LA PRODUCTION. Il crée un cluster jetable dans un
# dossier temporaire, l'arrête et le supprime en sortant. Aucune variable
# d'environnement Supabase n'est lue, aucune connexion réseau n'est ouverte :
# le serveur n'écoute que sur une socket Unix (`listen_addresses=''`).
#
# ⚠️ CE QU'IL N'EST PAS : une copie du schéma SETH. Le socle ci-dessous
# reproduit UNIQUEMENT les objets que la migration référence — `students`,
# `consumed_meals`, `meal_entries` et les trois fonctions d'aide — plus les
# privilèges PAR DÉFAUT de Supabase, mesurés le 07/12/2026 :
# `alter default privileges … grant all on tables to anon, authenticated,
# service_role`. Sans eux, le banc testerait une base plus restrictive que
# la vraie et manquerait le défaut TRUNCATE que la migration corrige.
#
#   Lancement :
#     bash scripts/tests/sql/analyse-photo-base-jetable.sh
#     PG_BIN=/opt/homebrew/opt/postgresql@17/bin bash scripts/tests/sql/…
#
#   Il lui faut `initdb`, `pg_ctl` et `psql`.
#     macOS  : brew install postgresql@17
#     Debian : apt-get install postgresql-16
set -uo pipefail

RACINE="$(cd "$(dirname "$0")/../../.." && pwd)"
MIGRATION="$RACINE/supabase/migrations/20261207090000_analyses_photo_repas.sql"
[ -f "$MIGRATION" ] || { echo "migration introuvable : $MIGRATION"; exit 2; }

trouver_bin() {
  if [ -n "${PG_BIN:-}" ] && [ -x "$PG_BIN/initdb" ]; then echo "$PG_BIN"; return; fi
  for d in /opt/homebrew/opt/postgresql@17/bin /usr/local/opt/postgresql@17/bin \
           /usr/lib/postgresql/17/bin /usr/lib/postgresql/16/bin \
           /opt/homebrew/opt/postgresql@16/bin; do
    [ -x "$d/initdb" ] && { echo "$d"; return; }
  done
  command -v initdb >/dev/null 2>&1 && { dirname "$(command -v initdb)"; return; }
}
BIN="$(trouver_bin)"
[ -n "$BIN" ] || { echo "PostgreSQL introuvable. Voir l'en-tête de ce fichier."; exit 2; }
echo "PostgreSQL : $("$BIN/initdb" --version)"

TMP="$(mktemp -d)"; PGDATA="$TMP/data"; SOCK="$TMP/sock"; mkdir -p "$PGDATA" "$SOCK"
nettoyer() { "$BIN/pg_ctl" -D "$PGDATA" stop -m immediate >/dev/null 2>&1; rm -rf "$TMP"; }
trap nettoyer EXIT

# `initdb` refuse de tourner en root : on délègue à un compte non privilégié.
LANCER=""
if [ "$(id -u)" -eq 0 ]; then
  U="$(id -u postgres >/dev/null 2>&1 && echo postgres || echo nobody)"
  chown -R "$U" "$TMP"; chmod 700 "$PGDATA"; LANCER="su $U -c"
fi
executer() { if [ -n "$LANCER" ]; then $LANCER "$1"; else eval "$1"; fi; }

executer "$BIN/initdb -D '$PGDATA' -A trust --locale=C.UTF-8 --encoding=UTF8" >"$TMP/initdb.log" 2>&1 \
  || { echo "ÉCHEC initdb"; tail -10 "$TMP/initdb.log"; exit 2; }
executer "$BIN/pg_ctl -D '$PGDATA' -o \"-c listen_addresses='' -k $SOCK -c log_min_messages=warning\" -l '$TMP/pg.log' start -w" >/dev/null \
  || { echo "ÉCHEC démarrage"; tail -10 "$TMP/pg.log"; exit 2; }

P="psql -h $SOCK -d postgres -v ON_ERROR_STOP=1 -tAq"
SOCLE="$TMP/socle.sql"
cat > "$SOCLE" <<'SOCLE_SQL'
-- Socle MINIMAL reproduisant ce dont la migration dépend. Ce n'est pas une
-- copie du schéma SETH : seulement les objets que le fichier testé référence.
create extension if not exists pgcrypto;
create table public.students (id uuid primary key default gen_random_uuid());
create table public.consumed_meals (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null references public.students(id) on delete cascade,
  kind text not null
);
create table public.meal_entries (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null references public.students(id) on delete cascade,
  source_type text not null,
  label text not null,
  quantity numeric not null,
  unit text not null,
  protein_g numeric not null, carb_g numeric not null, fat_g numeric not null
);
-- L'élève « courant » est piloté par un réglage de session : c'est ainsi
-- qu'on simule deux utilisateurs différents sans auth.
create table public.eleve_courant (id uuid);
create function public.current_student_id() returns uuid
  language sql stable security definer set search_path to 'public','pg_temp' as $$
  select nullif(current_setting('seth.eleve', true), '')::uuid
$$;
create function public.student_ids_nutrition_lecture() returns setof uuid
  language sql stable security definer set search_path to 'public','pg_temp'
  as $$ select id from public.students where false $$;
create function public.is_admin() returns boolean language sql stable
  security definer set search_path to 'public','pg_temp' as $$ select false $$;
create role anon;
create role authenticated;

-- Reproduction du comportement Supabase mesuré : toute table neuve du schéma
-- public naît avec TOUS les droits pour anon, authenticated et service_role.
create role service_role;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
grant usage on schema public to anon, authenticated, service_role;
SOCLE_SQL

cp "$MIGRATION" "$TMP/migration.sql"
if [ -n "$LANCER" ]; then chown -R "$U" "$TMP"; fi

run_sql() { if [ -n "$LANCER" ]; then $LANCER "$P -c \"$1\""; else $P -c "$1"; fi; }

executer "$P -f $SOCLE" >/dev/null 2>&1 || { echo "ÉCHEC du socle"; exit 2; }
executer "$P -f $TMP/migration.sql" 2>&1 | grep -v NOTICE | head -5
echo "── migration appliquée sur un PostgreSQL neuf"
echo

ok=0; ko=0
verifier() { # nom, attendu, obtenu
  if [ "$2" = "$3" ]; then ok=$((ok+1)); printf 'ok   - %s\n' "$1"
  else ko=$((ko+1)); printf 'ÉCHEC- %s\n       attendu [%s]  obtenu [%s]\n' "$1" "$2" "$3"; fi
}
q() { run_sql "$1" 2>&1 | tr -d '\r'; }
raz() { q "truncate public.meal_photo_analyses cascade; delete from public.consumed_meals; delete from public.students;" >/dev/null; }

E1=$(q "insert into public.students default values returning id")
E2=$(q "insert into public.students default values returning id")
R1=$(q "insert into public.consumed_meals(student_id,kind) values ('$E1','prescribed') returning id")
R2=$(q "insert into public.consumed_meals(student_id,kind) values ('$E1','student') returning id")
RA=$(q "insert into public.consumed_meals(student_id,kind) values ('$E2','prescribed') returning id")
ouvrir() { q "set seth.eleve='$1'; select code from public.ouvrir_analyse_photo('$2','$3')"; }
clore()  { q "set seth.eleve='$1'; select public.cloturer_analyse_photo('$2','$3',null,null,null,$4)"; }
idde()   { q "select id from public.meal_photo_analyses where consumed_meal_id='$1' order by created_at desc limit 1"; }

echo "── I. TRANSITIONS"
verifier "T-01 ouverture d'un repas prescrit"            "ouverte"    "$(ouvrir $E1 $R1 k1)"
A=$(idde $R1)
verifier "T-02 running → succeeded"                      "t"          "$(clore $E1 $A succeeded null)"
verifier "T-03 seconde analyse après succès refusée"     "deja_faite" "$(ouvrir $E1 $R1 k2)"
verifier "T-04 une tentative close ne se rejoue pas"     "f"          "$(clore $E1 $A succeeded null)"
verifier "T-05 ouverture d'un repas libre"               "ouverte"    "$(ouvrir $E1 $R2 k1)"
B=$(idde $R2)
verifier "T-06 running → failed"                         "t"          "$(clore $E1 $B failed "'reseau'")"
verifier "T-07 l'échec ROUVRE le droit"                  "ouverte"    "$(ouvrir $E1 $R2 k3)"
C=$(idde $R2)
verifier "T-08 seconde pendant une tentative en cours"   "en_cours"   "$(ouvrir $E1 $R2 k4)"
verifier "T-09 transition vers running refusée"          "f"          "$(clore $E1 $C running null)"

echo "── II. IDEMPOTENCE"
raz
E1=$(q "insert into public.students default values returning id"); R1=$(q "insert into public.consumed_meals(student_id,kind) values ('$E1','prescribed') returning id")
verifier "I-01 première requête"                         "ouverte"    "$(ouvrir $E1 $R1 cle-A)"
verifier "I-02 même clé renvoyée"                        "idempotent" "$(ouvrir $E1 $R1 cle-A)"
verifier "I-03 une seule ligne créée"                    "1"          "$(q "select count(*) from public.meal_photo_analyses where consumed_meal_id='$R1'")"
A=$(idde $R1); clore $E1 $A failed "'reseau'" >/dev/null
verifier "I-04 même clé après échec → la retrouve"       "idempotent" "$(ouvrir $E1 $R1 cle-A)"
verifier "I-05 nouvelle clé après échec → nouvelle"      "ouverte"    "$(ouvrir $E1 $R1 cle-B)"
B=$(idde $R1); clore $E1 $B succeeded null >/dev/null
verifier "I-06 nouvelle clé après succès → refusée"      "deja_faite" "$(ouvrir $E1 $R1 cle-C)"

echo "── III. PLAFOND JOURNALIER (10, heure de Paris)"
raz
E1=$(q "insert into public.students default values returning id")
for i in $(seq 1 12); do eval "M$i=$(q "insert into public.consumed_meals(student_id,kind) values ('$E1','student') returning id")"; done
res=""
for i in $(seq 1 10); do v=$(ouvrir $E1 $(eval echo \$M$i) k$i); res="$res$v,"; done
verifier "Q-01 les 10 premières passent"                 "10"         "$(echo $res | tr ',' '\n' | grep -c ouverte)"
verifier "Q-02 la 11e est refusée"                       "plafond_atteint" "$(ouvrir $E1 $M11 k11)"
A=$(idde $M1); clore $E1 $A failed "'reseau'" >/dev/null
verifier "Q-03 un échec LIBÈRE une place"                "ouverte"    "$(ouvrir $E1 $M11 k11b)"
verifier "Q-04 et la place suivante est de nouveau prise" "plafond_atteint" "$(ouvrir $E1 $M12 k12)"
verifier "Q-05 une tentative running COMPTE"             "10"         "$(q "select count(*) from public.meal_photo_analyses where student_id='$E1' and status in ('running','succeeded')")"
q "update public.meal_photo_analyses set created_at = created_at - interval '1 day' where student_id='$E1'" >/dev/null
verifier "Q-06 changement de journée : le quota repart"  "ouverte"    "$(ouvrir $E1 $M12 k12b)"

echo "── III bis. LA FRONTIÈRE DE JOURNÉE, CÔTÉ BASE"
# ⚠️ CONTRÔLE CROISÉ avec jourParisien() de lib/nutrition/droit-analyse.ts.
# Les deux doivent répondre la même chose, sinon l'écran et le quota
# compteraient des journées différentes.
jour() { q "select (timestamptz '$1' at time zone 'Europe/Paris')::date"; }
verifier "F-01 été : 21:59:59Z est encore la veille"     "2026-07-14" "$(jour 2026-07-14T21:59:59Z)"
verifier "F-02 été : 22:00:00Z bascule"                  "2026-07-15" "$(jour 2026-07-14T22:00:00Z)"
verifier "F-03 hiver : 22:59:59Z est encore la veille"   "2026-01-14" "$(jour 2026-01-14T22:59:59Z)"
verifier "F-04 hiver : 23:00:00Z bascule"                "2026-01-15" "$(jour 2026-01-14T23:00:00Z)"
verifier "F-05 la bascule n'est PAS à la même heure UTC" "2026-01-14" "$(jour 2026-01-14T22:30:00Z)"
verifier "F-06 …alors qu'en été elle l'a déjà passée"    "2026-07-15" "$(jour 2026-07-14T22:30:00Z)"

echo "── IV. SÉCURITÉ"
raz
E1=$(q "insert into public.students default values returning id"); E2=$(q "insert into public.students default values returning id")
R1=$(q "insert into public.consumed_meals(student_id,kind) values ('$E1','prescribed') returning id")
RA=$(q "insert into public.consumed_meals(student_id,kind) values ('$E2','prescribed') returning id")
verifier "S-01 repas d'un AUTRE élève refusé"            "repas_inconnu" "$(ouvrir $E1 $RA kx)"
verifier "S-02 sans élève courant, refusé"               "repas_inconnu" "$(q "select code from public.ouvrir_analyse_photo('$R1','ky')")"
ouvrir $E1 $R1 kz >/dev/null; A=$(idde $R1)
verifier "S-03 un élève ne clôt pas la tentative d'un autre" "f"      "$(clore $E2 $A succeeded null)"
verifier "S-04 RLS : l'élève ne voit QUE les siennes"    "0"          "$(q "set role authenticated; set seth.eleve='$E2'; select count(*) from public.meal_photo_analyses")"
verifier "S-05 RLS : l'élève voit bien les siennes"      "1"          "$(q "set role authenticated; set seth.eleve='$E1'; select count(*) from public.meal_photo_analyses")"
verifier "S-06 RLS : aucune policy d'écriture pour l'élève" "0"       "$(q "select count(*) from pg_policies where tablename='meal_photo_analyses' and cmd in ('INSERT','UPDATE','DELETE') and policyname not like '%admin%'")"
U=$(q "set role authenticated; set seth.eleve='$E1'; update public.meal_photo_analyses set status='failed' where id='$A'; select 'ecrit'" 2>&1 | tail -1)
verifier "S-07 un élève ne peut PAS écrire un statut"    "0"          "$(q "select count(*) from public.meal_photo_analyses where id='$A' and status='failed'")"
verifier "S-08 anon n'exécute pas la fonction"           "f"          "$(q "select has_function_privilege('anon','public.ouvrir_analyse_photo(uuid,text)','execute')")"
verifier "S-09 authenticated l'exécute"                  "t"          "$(q "select has_function_privilege('authenticated','public.ouvrir_analyse_photo(uuid,text)','execute')")"
verifier "S-11 TRUNCATE retiré à authenticated (contourne la RLS)" "f" "$(q "select has_table_privilege('authenticated','public.meal_photo_analyses','truncate')")"
verifier "S-12 authenticated n'a PAS insert"            "f"          "$(q "select has_table_privilege('authenticated','public.meal_photo_analyses','insert')")"
verifier "S-13 authenticated n'a PAS update"            "f"          "$(q "select has_table_privilege('authenticated','public.meal_photo_analyses','update')")"
verifier "S-14 authenticated a bien select"             "t"          "$(q "select has_table_privilege('authenticated','public.meal_photo_analyses','select')")"
verifier "S-15 anon n'a aucun select"                   "f"          "$(q "select has_table_privilege('anon','public.meal_photo_analyses','select')")"
verifier "S-16 service_role garde tout"                 "t"          "$(q "select has_table_privilege('service_role','public.meal_photo_analyses','insert')")"
verifier "S-10 RLS activée"                              "t"          "$(q "select relrowsecurity from pg_class where oid='public.meal_photo_analyses'::regclass")"

echo "── V. CONCURRENCE RÉELLE — deux sessions simultanées"
raz
E1=$(q "insert into public.students default values returning id")
R1=$(q "insert into public.consumed_meals(student_id,kind) values ('$E1','prescribed') returning id")
# Session A prend le verrou et le garde 2 s avant de valider. Session B part
# 0,4 s plus tard : elle DOIT se bloquer sur le verrou consultatif.
( run_sql "set seth.eleve='$E1'; begin; select code from public.ouvrir_analyse_photo('$R1','cA'); select pg_sleep(2); commit;" > "$TMP/a.out" 2>&1 ) &
PA=$!
sleep 0.4
DEB=$(date +%s%N)
( run_sql "set seth.eleve='$E1'; begin; select code from public.ouvrir_analyse_photo('$R1','cB'); commit;" > "$TMP/b.out" 2>&1 ) &
PB=$!
wait $PA; wait $PB
FIN=$(date +%s%N); MS=$(( (FIN-DEB)/1000000 ))
VA=$(grep -oE 'ouverte|en_cours|deja_faite|plafond_atteint|idempotent' $TMP/a.out | head -1)
VB=$(grep -oE 'ouverte|en_cours|deja_faite|plafond_atteint|idempotent' $TMP/b.out | head -1)
verifier "C-01 la session A ouvre"                       "ouverte"    "$VA"
verifier "C-02 la session B est refusée"                 "en_cours"   "$VB"
verifier "C-03 une SEULE ligne active"                   "1"          "$(q "select count(*) from public.meal_photo_analyses where consumed_meal_id='$R1' and status in ('running','succeeded')")"
# ⚠️ CONTRÔLE DU CONTRÔLE : si B n'avait pas attendu, les deux auraient pu
# passer par hasard. On exige la PREUVE du blocage.
if [ "$MS" -ge 1200 ]; then ok=$((ok+1)); printf 'ok   - C-04 la session B a RÉELLEMENT attendu le verrou (%s ms)\n' "$MS"
else ko=$((ko+1)); printf 'ÉCHEC- C-04 B n%ba pas attendu (%s ms) : le banc ne prouve rien\n' 39 "$MS"; fi

echo "── VI. CONCURRENCE SUR LE PLAFOND"
raz
E1=$(q "insert into public.students default values returning id")
for i in $(seq 1 11); do eval "M$i=$(q "insert into public.consumed_meals(student_id,kind) values ('$E1','student') returning id")"; done
for i in $(seq 1 9); do ouvrir $E1 $(eval echo \$M$i) q$i >/dev/null; done
verifier "P-00 neuf analyses actives en place"           "9"          "$(q "select count(*) from public.meal_photo_analyses where student_id='$E1' and status in ('running','succeeded')")"
( run_sql "set seth.eleve='$E1'; begin; select code from public.ouvrir_analyse_photo('$M10','x1'); select pg_sleep(1.5); commit;" > "$TMP/c.out" 2>&1 ) &
PC=$!
sleep 0.3
( run_sql "set seth.eleve='$E1'; begin; select code from public.ouvrir_analyse_photo('$M11','x2'); commit;" > "$TMP/d.out" 2>&1 ) &
PD=$!
wait $PC; wait $PD
VC=$(grep -oE 'ouverte|plafond_atteint' $TMP/c.out | head -1); VD=$(grep -oE 'ouverte|plafond_atteint' $TMP/d.out | head -1)
verifier "P-01 une seule des deux ouvre"                 "1"          "$(printf '%s\n%s\n' "$VC" "$VD" | grep -c ouverte)"
verifier "P-02 l'autre voit le plafond"                  "1"          "$(printf '%s\n%s\n' "$VC" "$VD" | grep -c plafond_atteint)"
verifier "P-03 JAMAIS plus de 10"                        "10"         "$(q "select count(*) from public.meal_photo_analyses where student_id='$E1' and status in ('running','succeeded')")"

printf '\n%s réussi(s), %s échec(s).\n' "$ok" "$ko"
[ "$ko" -eq 0 ] || exit 1
