#!/usr/bin/env bash
# ════════════════════════════════════════════════════════════════════════════
# BANC DE CONCURRENCE — B-01 ET B-02, SUR POSTGRESQL 17, 100+ RÉPÉTITIONS.
#
# ⚠️ UNE SEULE INSTANCE JETABLE, DEUX PHASES. Phase AVANT : les trois
# migrations P1/P3a/P3b seules — on remesure les deux défauts. Phase APRÈS :
# la quatrième migration réelle (20261210090000) est appliquée SUR la même
# base, et les deux sondes sont rejouées à l'identique. Le même banc mesure
# donc le défaut et sa correction, et prouve au passage que la migration
# s'applique sur l'état existant.
#
# ⚠️ AUCUN CORRECTIF AD HOC : la phase APRÈS applique le FICHIER DE MIGRATION
# du dépôt, pas un fragment SQL écrit pour le banc.
#
# ⚠️ PHASE APRÈS-8 AJOUTÉE LE 13/12/2026 : les migrations 6, 7 et 8 (registre
# des quotas) sont appliquées sur la même base, et les deux sondes rejouées sur
# la CHAÎNE COMPLÈTE. Les phases précédentes et leurs critères sont inchangés.
# ════════════════════════════════════════════════════════════════════════════
set -uo pipefail
RACINE="$(cd "$(dirname "$0")/../../.." && pwd)"
MIG="$RACINE/supabase/migrations"
SQL="$RACINE/scripts/tests/sql"
BIN="${PG_BIN:-$(pg_config --bindir 2>/dev/null || echo /usr/lib/postgresql/17/bin)}"
REPS="${REPS:-100}"
TMP="$(mktemp -d)"; PGDATA="$TMP/data"; SOCK="$TMP/sock"; mkdir -p "$PGDATA" "$SOCK"
nettoyer() { "$BIN/pg_ctl" -D "$PGDATA" stop -m immediate >/dev/null 2>&1; rm -rf "$TMP"; }
trap nettoyer EXIT
# ⚠️ initdb refuse root : sous root on passe par l'utilisateur postgres, sinon
# (poste de développement) on lance directement.
U=""; LANCER=""
if [ "$(id -u)" = "0" ]; then
  U="postgres"; id "$U" >/dev/null 2>&1 || useradd -m "$U"; LANCER="su $U -c"
fi
executer() { if [ -n "$LANCER" ]; then $LANCER "$*"; else eval "$*"; fi; }
donner() { [ -n "$U" ] && chown "$U" "$@"; return 0; }
[ -n "$U" ] && chown -R "$U" "$TMP"; chmod 700 "$PGDATA"
executer "$BIN/initdb -D '$PGDATA' -A trust --locale=C.UTF-8 --encoding=UTF8" >/dev/null 2>&1 || { echo "ÉCHEC initdb"; exit 2; }
executer "$BIN/pg_ctl -D '$PGDATA' -o \"-c listen_addresses='' -k $SOCK\" -l '$TMP/pg.log' start -w" >/dev/null || { echo "ÉCHEC pg_ctl"; exit 2; }
P="$BIN/psql -h $SOCK -d postgres -v ON_ERROR_STOP=1 -tAq"
fich() { executer "$P -f $1" 2>&1; }
run()  { executer "$P -c \"$1\"" 2>&1 | tr -d '\r'; }
poser() { cp "$1" "$TMP/$(basename "$1")"; donner "$TMP/$(basename "$1")"; fich "$TMP/$(basename "$1")"; }

poser "$SQL/socle-analyse-photo.sql" >/dev/null
for m in 20261207090000_analyses_photo_repas.sql \
         20261208090000_analyse_photo_cle_idempotence.sql \
         20261209090000_analyse_photo_etat_incertain.sql; do
  poser "$MIG/$m" >/dev/null || { echo "ÉCHEC migration $m"; exit 1; }
done
echo "PostgreSQL mesuré : $(run "select version()")"
echo "Répétitions par sonde et par phase : $REPS"

# ─────────────────────── SONDE B-01 : deux validations du même repas ───────
sonde_doublon() {
  local doublons=0 n lignes
  for n in $(seq 1 "$REPS"); do
    run "truncate public.meal_photo_analyses cascade; delete from public.meal_entries; delete from public.consumed_meals; delete from public.students" >/dev/null
    local E R F A
    E=$(run "insert into public.students default values returning id")
    R=$(run "insert into public.consumed_meals(student_id,kind) values ('$E','student') returning id")
    F=$(run "insert into public.food_catalog(name) values ('riz') returning id")
    run "set seth.eleve='$E'; select code from public.ouvrir_analyse_photo('$R','k$n')" >/dev/null
    A=$(run "select id from public.meal_photo_analyses where consumed_meal_id='$R' limit 1")
    run "set seth.eleve='$E'; select $(clore_expr "'$A'" "'succeeded',null,null,'{}'::jsonb,null")" >/dev/null
    local s
    for s in A B; do
      printf "set seth.eleve='%s';\nselect public.enregistrer_analyse_photo('%s','[{\"source_type\":\"catalog_food\",\"food_id\":\"%s\",\"quantity\":100,\"unit\":\"g\"}]'::jsonb);\n" "$E" "$A" "$F" > "$TMP/s$s.sql"
    done
    donner "$TMP/sA.sql" "$TMP/sB.sql"
    ( fich "$TMP/sA.sql" >"$TMP/rA" 2>&1 ) & ( fich "$TMP/sB.sql" >"$TMP/rB" 2>&1 ) & wait
    lignes=$(run "select count(*) from public.meal_entries where analysis_id='$A'")
    if [ "$lignes" != "1" ]; then
      doublons=$((doublons+1))
      [ "$doublons" -le 3 ] && printf '    essai %3d : %s ligne(s)\n' "$n" "$lignes"
    fi
  done
  echo "  B-01 → $doublons doublon(s) sur $REPS"
  DERNIER_DOUBLONS=$doublons
}

# ─────────────────── SONDE B-02 : deux marquages au voisinage du 20e ───────
sonde_plafond() {
  local depass=0 sous=0 n emis
  for n in $(seq 1 "$REPS"); do
    run "truncate public.meal_photo_analyses cascade; delete from public.meal_entries; delete from public.consumed_meals; delete from public.students" >/dev/null
    local E
    E=$(run "insert into public.students default values returning id")
    # ⚠️ LA MISE EN PLACE DES 19 APPELS DÉJÀ ÉMIS EST SÉQUENTIELLE ET GROUPÉE
    # EN UN SEUL FICHIER : elle n'est pas l'objet de la mesure, seule la paire
    # finale est concurrente. 19 × 3 appels psql séparés rendaient 100
    # répétitions impraticables.
    {
      echo "set seth.eleve='$E';"
      echo "do \$\$ declare v_repas uuid; v_id uuid; begin"
      echo "  for i in 1..19 loop"
      echo "    insert into public.consumed_meals(student_id,kind) values ('$E','student') returning id into v_repas;"
      echo "    perform public.ouvrir_analyse_photo(v_repas, 't'||i);"
      echo "    select id into v_id from public.meal_photo_analyses where consumed_meal_id = v_repas limit 1;"
      echo "    perform $(marquer_expr v_id);"
      echo "    perform $(clore_expr v_id "'failed',null,null,null,'x'");"
      echo "  end loop;"
      echo "end \$\$;"
    } > "$TMP/mise.sql"
    donner "$TMP/mise.sql"; fich "$TMP/mise.sql" >/dev/null
    local emis19
    emis19=$(run "select count(*) from public.meal_photo_analyses where student_id='$E' and appel_emis")
    [ "$emis19" = "19" ] || { echo "    MISE EN PLACE INVALIDE à l'essai $n : $emis19 appels émis au lieu de 19"; return 1; }
    # ⚠️ LES DEUX REPAS LIBRES SONT CRÉÉS ICI, UN PAR UN, ET LEURS IDENTIFIANTS
    # SONT LUS DIRECTEMENT. Une version précédente de ce banc les retrouvait par
    # `order by created_at` — colonne qui N'EXISTE PAS sur `consumed_meals` :
    # psql renvoyait son message d'erreur, le shell le découpait en 15 mots, et
    # le banc annonçait « 15 repas libres ». Défaut de banc, pas de code.
    local M1 M2
    M1=$(run "insert into public.consumed_meals(student_id,kind) values ('$E','student') returning id")
    M2=$(run "insert into public.consumed_meals(student_id,kind) values ('$E','student') returning id")
    case "$M1$M2" in
      *[!0-9a-f-]*|"") echo "    MISE EN PLACE INVALIDE à l'essai $n : [$M1] [$M2]"; return 1;;
    esac
    local i=0 r
    for r in "$M1" "$M2"; do
      i=$((i+1))
      # Deux CLÉS D'IDEMPOTENCE DIFFÉRENTES : la protection ne doit pas en dépendre.
      printf "set seth.eleve='%s';\nselect code from public.ouvrir_analyse_photo('%s','c%s-%s');\nselect $(marquer_expr "(select id from public.meal_photo_analyses where consumed_meal_id='%s' order by created_at desc limit 1)");\n" \
        "$E" "$r" "$n" "$i" "$r" > "$TMP/c$i.sql"
    done
    donner "$TMP/c1.sql" "$TMP/c2.sql"
    ( fich "$TMP/c1.sql" >"$TMP/r1" 2>&1 ) & ( fich "$TMP/c2.sql" >"$TMP/r2" 2>&1 ) & wait
    emis=$(run "select count(*) from public.meal_photo_analyses where student_id='$E' and appel_emis")
    if [ "$emis" -gt 20 ]; then
      depass=$((depass+1))
      [ "$depass" -le 3 ] && printf '    essai %3d : %s appels émis (plafond 20)\n' "$n" "$emis"
    fi
    # ⚠️ CONTRE-CONTRÔLE : « zéro dépassement » ne vaut que si l'un des deux
    # marquages a RÉELLEMENT abouti. Deux échecs donneraient 19 et un faux vert.
    [ "$emis" -lt 20 ] && sous=$((sous+1))
  done
  echo "  B-02 → $depass dépassement(s) sur $REPS ; essais sans aucun 20e marquage : $sous"
  [ "$sous" -gt 0 ] && depass=$((depass+sous))
  DERNIER_DEPASS=$depass
}

echo
# ⚠️ LES FONCTIONS APPELÉES DÉPENDENT DE LA PHASE. Jusqu'à la quatrième
# migration, l'élève appelait lui-même `marquer_appel_emis` et
# `cloturer_analyse_photo` ; la cinquième les remplace par des variantes
# `_serveur` qui reçoivent l'élève dérivé par la route
# (`public.current_student_id()` ici, lu dans `seth.eleve`).
SERVEUR=0
marquer_expr() { if [ "$SERVEUR" = 1 ]; then echo "public.marquer_appel_emis_serveur(public.current_student_id(), $1)"; else echo "public.marquer_appel_emis($1)"; fi; }
clore_expr() { if [ "$SERVEUR" = 1 ]; then echo "public.cloturer_analyse_photo_serveur(public.current_student_id(), $1, $2)"; else echo "public.cloturer_analyse_photo($1, $2)"; fi; }

echo "════════ PHASE AVANT : trois migrations seules ════════"
sonde_doublon
sonde_plafond

echo
echo "════════ APPLICATION DE LA QUATRIÈME MIGRATION ════════"
poser "$MIG/20261210090000_analyse_photo_verrous_concurrence.sql" || { echo "ÉCHEC"; exit 1; }
echo "20261210090000_analyse_photo_verrous_concurrence.sql appliquée."
echo "  enregistrer_analyse_photo contient 'for update' : $(run "select position('for update' in pg_get_functiondef(p.oid)) > 0 from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname='enregistrer_analyse_photo'")"
echo "  marquer_appel_emis contient 'pg_advisory_xact_lock' : $(run "select position('pg_advisory_xact_lock' in pg_get_functiondef(p.oid)) > 0 from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname='marquer_appel_emis'")"

echo
echo "════════ PHASE APRÈS : avec la quatrième migration ════════"
sonde_doublon
sonde_plafond

RESULTAT_4="$DERNIER_DOUBLONS|$DERNIER_DEPASS"
echo
echo "════════ APPLICATION DE LA CINQUIÈME MIGRATION ════════"
poser "$MIG/20261211090000_analyse_photo_transitions_serveur.sql" | grep ERROR && { echo "ÉCHEC"; exit 1; }
echo "20261211090000_analyse_photo_transitions_serveur.sql appliquée."
SERVEUR=1
echo
echo "════════ PHASE APRÈS-5 : transitions serveur, jour de la tentative ════════"
sonde_doublon
sonde_plafond
RESULTAT_5="$DERNIER_DOUBLONS|$DERNIER_DEPASS"
echo
echo "════════ APPLICATION DES MIGRATIONS 6, 7 ET 8 (chaîne complète) ════════"
for m in 20261212090000_analyse_photo_resolution_incertaine.sql \
         20261213090000_analyse_photo_reserves_audit_final.sql \
         20261214090000_analyse_photo_registre_quotas.sql; do
  poser "$MIG/$m" | grep ERROR && { echo "ÉCHEC $m"; exit 1; }
  echo "$m appliquée."
done
echo
echo "════════ PHASE APRÈS-8 : chaîne complète, registre des quotas ════════"
sonde_doublon
sonde_plafond
echo "  registre : $(run "select count(*) from public.meal_photo_quota_consumptions") consommation(s) inscrite(s) par la dernière sonde ; max technique par élève et par jour = $(run "select coalesce(max(n),0) from (select count(*) n from public.meal_photo_quota_consumptions where quota='technique' group by student_id, jour) t")"
echo "RÉSULTATS : après-4 $RESULTAT_4 ; après-5 $RESULTAT_5 ; après-8 $DERNIER_DOUBLONS|$DERNIER_DEPASS"
if [ "$RESULTAT_4" != "0|0" ] || [ "$RESULTAT_5" != "0|0" ]; then DERNIER_DOUBLONS=1; fi

# ⚠️ SEULE LA PHASE APRÈS DÉCIDE DU CODE DE SORTIE. La phase AVANT est une
# mesure du défaut : qu'elle trouve des doublons est attendu, pas un échec.
if [ "${DERNIER_DOUBLONS:-1}" = "0" ] && [ "${DERNIER_DEPASS:-1}" = "0" ]; then
  echo; echo "VERDICT : zéro doublon, zéro dépassement après la quatrième, la cinquième ET la huitième migration (chaîne complète)."; exit 0
fi
echo; echo "VERDICT : ÉCHEC (après la 4e : $RESULTAT_4 ; après la 5e : ${DERNIER_DOUBLONS:-?}|${DERNIER_DEPASS:-?})."; exit 1
