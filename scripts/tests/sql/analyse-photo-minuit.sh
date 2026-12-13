#!/usr/bin/env bash
# ════════════════════════════════════════════════════════════════════════════
# LOT P3 FINAL — LE PLAFOND TECHNIQUE À LA BASCULE DE MINUIT, HORLOGE RÉELLE
# ════════════════════════════════════════════════════════════════════════════
# ⚠️ CE BANC FAIT VRAIMENT PASSER MINUIT À POSTGRESQL. Le serveur est lancé
# sous libfaketime, horloge réglée quelques secondes avant minuit de Paris et
# qui AVANCE : `now()` et `clock_timestamp()` franchissent réellement la date.
# Rien n'est simulé côté SQL, aucune fonction n'est modifiée pour le banc.
#
# Deux bases jetables, mêmes scénarios :
#   · AVANT : migrations P1 → 20261210090000 (marquage sur le jour de now()) ;
#   · APRÈS : + 20261211090000 (marquage sur le jour de la tentative).
#
# Scénario répété (par fuseau de bascule) — tout se passe autour d'UN minuit :
#   · 18 appels déjà émis sur le jour J ;
#   · avant minuit : T1 et T2 ouvertes (jour J) ; une transaction LONGUE L
#     ouvre T3 (jour J) puis ATTEND minuit sans se terminer ;
#   · après minuit : L marque T3 puis valide ; en même temps T1 et T2 sont
#     marquées par deux sessions concurrentes, et une requête neuve N ouvre et
#     marque (jour J+1).
# Attendu APRÈS : J = 20 exactement, une seule de T1/T2 marquée, J+1 = 1.
# Mesuré AVANT : T1 et T2 se comptent sur J+1 et passent toutes les deux.
#
# Puis, une fois chacun : ouverture et marquage AVANT minuit ; ouverture APRÈS
# minuit ; plafond commercial à minuit ; tentative ouverte avant le changement
# d'heure et marquée après.
#
# Prérequis : libfaketime (FAKETIME_LIB=…), PostgreSQL (PG_BIN=…).
# ⚠️ MIS À JOUR LE 13/12/2026 : la phase APRÈS applique la CHAÎNE COMPLÈTE
# (migrations 5 à 8, registre des quotas compris) au lieu de s'arrêter à la
# cinquième, et ajoute les deux minuits qui PRÉCÈDENT les changements d'heure
# (MN-07 à MN-10) ainsi qu'un contrôle sur le registre (MN-11). La phase AVANT
# et les contrôles MN-01 à MN-06, U-01 à U-09 sont inchangés.
#
# Usage : PG_BIN=… REPS=100 bash scripts/tests/sql/analyse-photo-minuit.sh
set -uo pipefail
RACINE="$(cd "$(dirname "$0")/../../.." && pwd)"
MIG="$RACINE/supabase/migrations"; SQL="$RACINE/scripts/tests/sql"
BIN="${PG_BIN:-$(pg_config --bindir 2>/dev/null || echo /usr/lib/postgresql/17/bin)}"
FT="${FAKETIME_LIB:-/usr/lib/x86_64-linux-gnu/faketime/libfaketime.so.1}"
REPS="${REPS:-100}"
[ -f "$FT" ] || { echo "libfaketime introuvable ($FT) : banc NON exécuté."; exit 2; }

TMP="$(mktemp -d)"; mkdir -p "$TMP/sock"
U=""; LANCER=""
if [ "$(id -u)" = "0" ]; then U=postgres; id "$U" >/dev/null 2>&1 || useradd -m "$U"; LANCER="su $U -c"; fi
executer() { if [ -n "$LANCER" ]; then $LANCER "$*"; else eval "$*"; fi; }
donner() { [ -n "$U" ] && chown -R "$U" "$@"; return 0; }
ENVPG="LD_LIBRARY_PATH=${LD_LIBRARY_PATH:-}"
arreter_tout() { for d in "$TMP"/avant "$TMP"/apres; do [ -d "$d" ] && executer "$ENVPG $BIN/pg_ctl -D $d stop -m immediate" >/dev/null 2>&1; done; }
trap 'arreter_tout; rm -rf "$TMP"' EXIT
donner "$TMP"

PGD=""   # base courante
psqlc() { executer "$ENVPG $BIN/psql -h $TMP/sock -d postgres -v ON_ERROR_STOP=1 -tAq -c \"$1\"" 2>&1 | tr -d '\r'; }
psqlf() { donner "$1"; executer "$ENVPG $BIN/psql -h $TMP/sock -d postgres -v ON_ERROR_STOP=1 -tAq -f $1" 2>&1 | tr -d '\r'; }
demarrer_a() {  # $1 = instant UTC de départ de l'horloge
  executer "$ENVPG $BIN/pg_ctl -D $PGD stop -m fast" >/dev/null 2>&1
  executer "$ENVPG LD_PRELOAD=$FT FAKETIME='@$1' $BIN/pg_ctl -D $PGD -o \"-c listen_addresses='' -k $TMP/sock\" -l $PGD.log start -w" >/dev/null
}
jour_paris() { psqlc "select (clock_timestamp() at time zone 'Europe/Paris')::date"; }
attendre_jour() {  # attend, par interrogation, que Paris soit au jour $1 (borne : 10 s)
  for _ in $(seq 1 200); do [ "$(jour_paris)" = "$1" ] && return 0; sleep 0.05; done; return 1
}

preparer_base() {  # $1 = dossier, $2 = nombre de migrations P3 (4 ou 5)
  # ⚠️ Une seule base à la fois sur la socket : on arrête la précédente.
  [ -n "$PGD" ] && executer "$ENVPG $BIN/pg_ctl -D $PGD stop -m fast" >/dev/null 2>&1
  PGD="$1"; mkdir -p "$PGD"; donner "$PGD"; chmod 700 "$PGD"
  executer "$ENVPG $BIN/initdb -D $PGD -A trust --locale=C.UTF-8 --encoding=UTF8" >/dev/null 2>&1 || { echo "ÉCHEC initdb"; exit 2; }
  executer "$ENVPG $BIN/pg_ctl -D $PGD -o \"-c listen_addresses='' -k $TMP/sock\" -l $PGD.log start -w" >/dev/null
  cp "$SQL/socle-analyse-photo.sql" "$TMP/socle.sql"; psqlf "$TMP/socle.sql" >/dev/null
  local liste="20261207090000_analyses_photo_repas 20261208090000_analyse_photo_cle_idempotence 20261209090000_analyse_photo_etat_incertain 20261210090000_analyse_photo_verrous_concurrence"
  [ "$2" = "5" ] && liste="$liste 20261211090000_analyse_photo_transitions_serveur"
  [ "$2" = "8" ] && liste="$liste 20261211090000_analyse_photo_transitions_serveur 20261212090000_analyse_photo_resolution_incertaine 20261213090000_analyse_photo_reserves_audit_final 20261214090000_analyse_photo_registre_quotas"
  for m in $liste; do cp "$MIG/$m.sql" "$TMP/m.sql"; psqlf "$TMP/m.sql" | grep -q ERROR && { echo "ÉCHEC migration $m"; exit 2; }; done
}

# Le marquage tel que le fait le serveur, selon la phase.
marquer_sql() {  # $1 élève, $2 tentative
  if [ "$PHASE" = "avant" ]; then echo "set seth.eleve='$1'; select public.marquer_appel_emis('$2');"
  else echo "set role service_role; select public.marquer_appel_emis_serveur('$1','$2');"; fi
}
ouvrir_sql() { echo "set seth.eleve='$1'; select code from public.ouvrir_analyse_photo('$2','$3');"; }
nouvel_eleve() { psqlc "insert into public.students default values returning id"; }
nouveau_repas() { psqlc "insert into public.consumed_meals(student_id,kind) values ('$1','student') returning id"; }
id_de() { psqlc "select id from public.meal_photo_analyses where consumed_meal_id='$1' order by created_at desc limit 1"; }
jour_de() { psqlc "select (created_at at time zone 'Europe/Paris')::date from public.meal_photo_analyses where id='$1'"; }
compte_jour() { psqlc "select count(*) from public.meal_photo_analyses where student_id='$1' and appel_emis and (created_at at time zone 'Europe/Paris')::date = '$2'"; }
max_par_jour() { psqlc "select coalesce(max(n),0) from (select count(*) n from public.meal_photo_analyses where appel_emis group by student_id, (created_at at time zone 'Europe/Paris')::date) t"; }
emis_sur() {  # $1 élève, $2 jour (Paris), $3 nombre — appels déjà émis, insérés directement
  cat > "$TMP/emis.sql" <<SQLE
do \$\$ declare v uuid; begin
  for i in 1..$3 loop
    insert into public.consumed_meals(student_id,kind) values ('$1','student') returning id into v;
    insert into public.meal_photo_analyses(student_id,consumed_meal_id,idempotency_key,status,appel_emis,error_code,created_at,finished_at)
    values ('$1', v, 'pre'||i, 'failed', true, 'x',
            (timestamp '$2 12:00:00') at time zone 'Europe/Paris',
            (timestamp '$2 12:00:01') at time zone 'Europe/Paris');
  end loop; end \$\$;
SQLE
  psqlf "$TMP/emis.sql" >/dev/null
}
actives_sur() {  # $1 élève, $2 jour, $3 nombre — analyses réussies (droit commercial)
  cat > "$TMP/act.sql" <<SQLA
do \$\$ declare v uuid; begin
  for i in 1..$3 loop
    insert into public.consumed_meals(student_id,kind) values ('$1','student') returning id into v;
    insert into public.meal_photo_analyses(student_id,consumed_meal_id,idempotency_key,status,appel_emis,created_at,finished_at)
    values ('$1', v, 'act'||i, 'succeeded', true,
            (timestamp '$2 12:00:00') at time zone 'Europe/Paris',
            (timestamp '$2 12:00:01') at time zone 'Europe/Paris');
  end loop; end \$\$;
SQLA
  psqlf "$TMP/act.sql" >/dev/null
}

ok=0; ko=0
v() { if [ "$2" = "$3" ]; then ok=$((ok+1)); printf 'ok    - %s\n' "$1"; else ko=$((ko+1)); printf 'ÉCHEC - %s\n        attendu [%s]  obtenu [%s]\n' "$1" "$2" "$3"; fi; }

# ─────────── LE SCÉNARIO RÉPÉTÉ : UNE BASCULE, UNE TRANSACTION LONGUE ───────────
# $1 instant UTC de départ (≈ 3 s avant minuit de Paris), $2 jour J, $3 jour J+1
# Rend : « J|T1T2|T3|J+1|max|valide »
une_bascule() {
  local depart="$1" J="$2" J1="$3"
  demarrer_a "$depart"
  local E; E=$(nouvel_eleve)
  emis_sur "$E" "$J" 18
  local R1 R2 R3 RN; R1=$(nouveau_repas "$E"); R2=$(nouveau_repas "$E"); R3=$(nouveau_repas "$E"); RN=$(nouveau_repas "$E")
  psqlc "$(ouvrir_sql "$E" "$R1" k1)" >/dev/null; psqlc "$(ouvrir_sql "$E" "$R2" k2)" >/dev/null
  local T1 T2; T1=$(id_de "$R1"); T2=$(id_de "$R2")
  # La transaction LONGUE : commencée avant minuit, elle ouvre T3, attend
  # minuit (horloge réelle), puis marque T3 — dans la MÊME transaction.
  cat > "$TMP/l.sql" <<SQLL
begin;
set seth.eleve='$E';
select code from public.ouvrir_analyse_photo('$R3','k3');
do \$\$ begin
  while (clock_timestamp() at time zone 'Europe/Paris')::date < date '$J1' loop
    perform pg_sleep(0.02);
  end loop;
end \$\$;
$(if [ "$PHASE" = "avant" ]; then echo "select public.marquer_appel_emis((select id from public.meal_photo_analyses where consumed_meal_id='$R3'));"; else echo "select public.marquer_appel_emis_serveur('$E',(select id from public.meal_photo_analyses where consumed_meal_id='$R3'));"; fi)
commit;
SQLL
  donner "$TMP/l.sql"
  ( psqlf "$TMP/l.sql" > "$TMP/rl" 2>&1 ) &
  local PL=$!
  attendre_jour "$J1" || { echo "INVALIDE"; wait; return; }
  printf '%s\n' "$(marquer_sql "$E" "$T1")" > "$TMP/m1.sql"
  printf '%s\n' "$(marquer_sql "$E" "$T2")" > "$TMP/m2.sql"
  local SN="(select id from public.meal_photo_analyses where consumed_meal_id='$RN')"
  if [ "$PHASE" = "avant" ]; then
    printf '%s\nselect public.marquer_appel_emis(%s);\n' "$(ouvrir_sql "$E" "$RN" kn)" "$SN" > "$TMP/mn.sql"
  else
    # ⚠️ L'identifiant est lu AVANT `set role` : le `service_role` du socle n'a
    # pas BYPASSRLS (celui de Supabase l'a) ; une sous-requête sous ce rôle ne
    # verrait aucune ligne. Les fonctions, `security definer`, n'en dépendent pas.
    printf '%s\nselect id as nid from public.meal_photo_analyses where consumed_meal_id=%s \\gset\nset role service_role;\nselect public.marquer_appel_emis_serveur(%s, :%s);\n' "$(ouvrir_sql "$E" "$RN" kn)" "'$RN'" "'$E'" "'nid'" > "$TMP/mn.sql"
  fi
  donner "$TMP/m1.sql" "$TMP/m2.sql" "$TMP/mn.sql"
  ( psqlf "$TMP/m1.sql" > "$TMP/r1" 2>&1 ) & ( psqlf "$TMP/m2.sql" > "$TMP/r2" 2>&1 ) & ( psqlf "$TMP/mn.sql" > "$TMP/rn" 2>&1 ) &
  wait
  local T3; T3=$(id_de "$R3")
  # Validité : T1, T2, T3 ont bien été ouvertes le jour J (avant minuit).
  local valide="oui"
  for t in "$T1" "$T2" "$T3"; do [ "$(jour_de "$t")" = "$J" ] || valide="non"; done
  local gagnants; gagnants=$(psqlc "select count(*) from public.meal_photo_analyses where id in ('$T1','$T2') and appel_emis")
  local t3; t3=$(psqlc "select appel_emis from public.meal_photo_analyses where id='$T3'")
  echo "$(compte_jour "$E" "$J")|$gagnants|$t3|$(compte_jour "$E" "$J1")|$(max_par_jour)|$valide"
}

serie() {  # $1 libellé, $2 départ UTC, $3 J, $4 J+1, $5 répétitions, $6 attendu
  local n=0 bons=0 invalides=0 depasse=0 premier=""
  for n in $(seq 1 "$5"); do
    local r; r=$(une_bascule "$2" "$3" "$4")
    case "$r" in *"|non"|INVALIDE*) invalides=$((invalides+1)); continue;; esac
    local jJ; jJ=${r%%|*}; [ "$jJ" -gt 20 ] && depasse=$((depasse+1))
    if [ "${r%|*}" = "$6" ]; then bons=$((bons+1)); else [ -z "$premier" ] && premier="$r"; fi
  done
  echo "  $1 : $bons/$5 conformes à [$6], $depasse dépassement(s) du jour J, $invalides invalide(s)${premier:+ — premier écart : $premier}"
  SERIE_BONS=$bons; SERIE_DEPASSE=$depasse; SERIE_INVALIDES=$invalides
}

for PHASE in avant apres; do
  echo
  if [ "$PHASE" = "avant" ]; then
    echo "════════ PHASE AVANT : migrations P1 → 20261210090000 ════════"; preparer_base "$TMP/avant" 4
    N="${REPS_AVANT:-30}"
  else
    echo "════════ PHASE APRÈS : CHAÎNE COMPLÈTE, MIGRATIONS 5 À 8 ════════"; preparer_base "$TMP/apres" 8
    N="$REPS"
  fi
  echo "PostgreSQL : $(psqlc 'show server_version') — horloge sous libfaketime"
  # « J|une seule de T1/T2|T3 marquée|J+1|max ≤ 20 » attendu après correction
  ATT="20|1|t|1|20"
  serie "hiver, 12→13/12/2026 (minuit Paris = 23:00 UTC)" "2026-12-12 22:59:57" 2026-12-12 2026-12-13 "$N" "$ATT"
  if [ "$PHASE" = "apres" ]; then
    v "MN-01 hiver : aucun jour au-delà de 20, sur $N bascules" "0" "$SERIE_DEPASSE"
    v "MN-02 hiver : $N bascules conformes" "$N" "$SERIE_BONS"
  else
    AVANT_HIVER_DEPASSE=$SERIE_DEPASSE
  fi
  serie "été, 29→30/03/2026, 1re nuit après le passage à l'heure d'été (minuit = 22:00 UTC)" "2026-03-29 21:59:57" 2026-03-29 2026-03-30 "$N" "$ATT"
  [ "$PHASE" = "apres" ] && { v "MN-03 heure d'été : aucun dépassement" "0" "$SERIE_DEPASSE"; v "MN-04 heure d'été : $N conformes" "$N" "$SERIE_BONS"; }
  serie "hiver, 25→26/10/2026, 1re nuit après le retour à l'heure d'hiver (minuit = 23:00 UTC)" "2026-10-25 22:59:57" 2026-10-25 2026-10-26 "$N" "$ATT"
  [ "$PHASE" = "apres" ] && { v "MN-05 heure d'hiver : aucun dépassement" "0" "$SERIE_DEPASSE"; v "MN-06 heure d'hiver : $N conformes" "$N" "$SERIE_BONS"; }
  if [ "$PHASE" = "apres" ]; then
    serie "veille du passage à l'heure d'été, 28→29/03/2026 (minuit = 23:00 UTC, encore CET)" "2026-03-28 22:59:57" 2026-03-28 2026-03-29 "$N" "$ATT"
    v "MN-07 nuit du 28→29/03 : aucun dépassement" "0" "$SERIE_DEPASSE"; v "MN-08 nuit du 28→29/03 : $N conformes" "$N" "$SERIE_BONS"
    serie "veille du retour à l'heure d'hiver, 24→25/10/2026 (minuit = 22:00 UTC, encore CEST)" "2026-10-24 21:59:57" 2026-10-24 2026-10-25 "$N" "$ATT"
    v "MN-09 nuit du 24→25/10 : aucun dépassement" "0" "$SERIE_DEPASSE"; v "MN-10 nuit du 24→25/10 : $N conformes" "$N" "$SERIE_BONS"
    v "MN-11 registre : chaque marquage accepté y est inscrit, au jour de la tentative" "0" \
      "$(psqlc "select count(*) from public.meal_photo_analyses a where a.appel_emis and a.idempotency_key not like 'pre%' and a.idempotency_key not like 'act%' and not exists (select 1 from public.meal_photo_quota_consumptions c where c.analysis_id = a.id and c.quota = 'technique' and c.jour = (a.created_at at time zone 'Europe/Paris')::date)")"
  fi
  [ "$PHASE" = "avant" ] && echo "  (phase AVANT : la mesure du défaut, aucun contrôle n'y est compté)"
done

# ─────────── LES CAS UNITAIRES, SUR LA BASE CORRIGÉE ───────────
echo
echo "════════ CAS UNITAIRES (base APRÈS) ════════"
PHASE=apres   # la base APRÈS est la base courante

# U-01 ouverte ET marquée avant minuit → jour J.
demarrer_a "2026-12-12 22:59:50"; E=$(nouvel_eleve); R=$(nouveau_repas "$E")
psqlc "$(ouvrir_sql "$E" "$R" u1)" >/dev/null; T=$(id_de "$R")
v "U-01 avant minuit : marquage accepté" "t" "$(psqlc "$(marquer_sql "$E" "$T")")"
v "U-01 …et compté sur le 12/12" "1|0" "$(compte_jour "$E" 2026-12-12)|$(compte_jour "$E" 2026-12-13)"

# U-02 ouverte avant, marquée après → jour J, refusée si J est plein.
demarrer_a "2026-12-12 22:59:57"; E=$(nouvel_eleve); emis_sur "$E" 2026-12-12 20; R=$(nouveau_repas "$E")
v "U-02 J plein : l'ouverture avant minuit est refusée (plafond technique)" "plafond_technique_atteint" "$(psqlc "$(ouvrir_sql "$E" "$R" u2)")"
E=$(nouvel_eleve); emis_sur "$E" 2026-12-12 19; R=$(nouveau_repas "$E"); R2=$(nouveau_repas "$E")
psqlc "$(ouvrir_sql "$E" "$R" u2a)" >/dev/null; psqlc "$(ouvrir_sql "$E" "$R2" u2b)" >/dev/null
T=$(id_de "$R"); T2=$(id_de "$R2")
attendre_jour 2026-12-13
v "U-02 après minuit, 1re tentative de la veille : acceptée (20e du 12)" "t" "$(psqlc "$(marquer_sql "$E" "$T")")"
v "U-02 2e tentative de la veille : REFUSÉE (le 12 est plein)" "f" "$(psqlc "$(marquer_sql "$E" "$T2")")"
v "U-02 le 12 compte 20, le 13 compte 0" "20|0" "$(compte_jour "$E" 2026-12-12)|$(compte_jour "$E" 2026-12-13)"

# U-03 ouverte après minuit → jour J+1.
demarrer_a "2026-12-12 23:00:02"; E=$(nouvel_eleve); emis_sur "$E" 2026-12-12 20; R=$(nouveau_repas "$E")
v "U-03 après minuit, la veille pleine n'empêche pas d'ouvrir" "ouverte" "$(psqlc "$(ouvrir_sql "$E" "$R" u3)")"
T=$(id_de "$R")
v "U-03 marquage accepté, compté sur le 13" "t|1" "$(psqlc "$(marquer_sql "$E" "$T")")|$(compte_jour "$E" 2026-12-13)"

# U-04 tentative ouverte avant le changement d'heure, marquée après : même jour.
demarrer_a "2026-10-25 00:59:58"; E=$(nouvel_eleve); emis_sur "$E" 2026-10-25 19; R=$(nouveau_repas "$E"); R2=$(nouveau_repas "$E")
psqlc "$(ouvrir_sql "$E" "$R" u4a)" >/dev/null; psqlc "$(ouvrir_sql "$E" "$R2" u4b)" >/dev/null; T=$(id_de "$R"); T2=$(id_de "$R2")
for _ in $(seq 1 200); do [ "$(psqlc "select clock_timestamp() >= timestamptz '2026-10-25 01:00:01+00'")" = "t" ] && break; sleep 0.05; done
v "U-04 heure d'hiver : 02:59 CEST puis 02:00 CET, toujours le 25/10" "2026-10-25|2026-10-25" "$(jour_de "$T")|$(jour_paris)"
v "U-04 marquage après le changement : accepté puis refusé (20 atteint)" "t|f" "$(psqlc "$(marquer_sql "$E" "$T")")|$(psqlc "$(marquer_sql "$E" "$T2")")"
demarrer_a "2026-03-29 00:59:58"; E=$(nouvel_eleve); emis_sur "$E" 2026-03-29 19; R=$(nouveau_repas "$E"); R2=$(nouveau_repas "$E")
psqlc "$(ouvrir_sql "$E" "$R" u5a)" >/dev/null; psqlc "$(ouvrir_sql "$E" "$R2" u5b)" >/dev/null; T=$(id_de "$R"); T2=$(id_de "$R2")
for _ in $(seq 1 200); do [ "$(psqlc "select clock_timestamp() >= timestamptz '2026-03-29 01:00:01+00'")" = "t" ] && break; sleep 0.05; done
v "U-05 heure d'été : 01:59 CET puis 03:00 CEST, toujours le 29/03" "2026-03-29|2026-03-29" "$(jour_de "$T")|$(jour_paris)"
v "U-05 marquage après le changement : accepté puis refusé" "t|f" "$(psqlc "$(marquer_sql "$E" "$T")")|$(psqlc "$(marquer_sql "$E" "$T2")")"

# U-06 plafond commercial à minuit : 9 actives sur J, deux demandes concurrentes
# avant minuit, une après.
demarrer_a "2026-12-12 22:59:57"; E=$(nouvel_eleve); actives_sur "$E" 2026-12-12 9
RA=$(nouveau_repas "$E"); RB=$(nouveau_repas "$E"); RC=$(nouveau_repas "$E")
printf '%s\n' "$(ouvrir_sql "$E" "$RA" ca)" > "$TMP/ca.sql"; printf '%s\n' "$(ouvrir_sql "$E" "$RB" cb)" > "$TMP/cb.sql"; donner "$TMP/ca.sql" "$TMP/cb.sql"
( psqlf "$TMP/ca.sql" > "$TMP/rca" ) & ( psqlf "$TMP/cb.sql" > "$TMP/rcb" ) & wait
v "U-06 avant minuit : une seule des deux devient la 10e" "1|1" \
  "$(cat "$TMP/rca" "$TMP/rcb" | grep -c '^ouverte$')|$(cat "$TMP/rca" "$TMP/rcb" | grep -c '^plafond_atteint$')"
# Transaction longue commencée avant minuit : elle reste sur J, donc refusée.
cat > "$TMP/cl.sql" <<SQLC
begin;
do \$\$ begin
  while (clock_timestamp() at time zone 'Europe/Paris')::date < date '2026-12-13' loop perform pg_sleep(0.02); end loop;
end \$\$;
set seth.eleve='$E';
select code from public.ouvrir_analyse_photo('$RC','cl');
commit;
SQLC
v "U-07 transaction longue commencée avant minuit : comptée sur J, refusée" "plafond_atteint" "$(psqlf "$TMP/cl.sql" | grep -E '^(ouverte|plafond_atteint)$')"
RD=$(nouveau_repas "$E")
v "U-08 requête neuve après minuit : nouveau jour, ouverte" "ouverte" "$(psqlc "$(ouvrir_sql "$E" "$RD" cd)")"
v "U-09 le 12 garde 10 analyses actives, jamais 11" "10" \
  "$(psqlc "select count(*) from public.meal_photo_analyses where student_id='$E' and status in ('running','succeeded') and (created_at at time zone 'Europe/Paris')::date = '2026-12-12'")"

echo
if [ -n "${AVANT_HIVER_DEPASSE:-}" ]; then echo "Rappel du défaut mesuré AVANT (hiver) : $AVANT_HIVER_DEPASSE dépassement(s) sur ${REPS_AVANT:-30} bascules."; fi
printf '\n%s réussi(s), %s échec(s).\n' "$ok" "$ko"
[ "$ko" -gt 0 ] && exit 1 || exit 0
