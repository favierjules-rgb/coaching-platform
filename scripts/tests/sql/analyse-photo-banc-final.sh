#!/usr/bin/env bash
# ════════════════════════════════════════════════════════════════════════════
# LOT P3 FINAL — BANC POSTGRESQL JETABLE, HUIT MIGRATIONS (13/12/2026)
#
# ⚠️ MIS À JOUR LE 13/12/2026 POUR LA HUITIÈME MIGRATION — registre des quotas
# (R-COMPTEUR, docs/correction-registre-quotas-p3.md). La migration 8 est
# ajoutée à la liste appliquée ; la section Z lui est propre. UNE assertion
# existante change, consciemment : J-06 attendait `t` pour un marquage répété
# (idempotence « vraie ») ; la décision du 13/12 rend le marquage STRICTEMENT
# idempotent — seule la transition rend `true` —, J-06 attend donc `f`, avec
# le même compteur (20). Aucune autre assertion n'est modifiée.
#
# ⚠️ MIS À JOUR LE 12/12/2026 (SOIR) POUR LA SEPTIÈME MIGRATION — réserves
# R-1 et R-3 de l'audit indépendant final (docs/audit-independant-final-p3.md).
# Aucun contrôle existant n'est retiré ni modifié : la septième migration est
# ajoutée à la liste appliquée, et la section Y lui est propre (colonne
# `details_refus`, clôture à huit paramètres, droits du journal, limites de
# ces droits). Les appels positionnels à sept arguments de la clôture, dans
# les sections A à X, résolvent sur la nouvelle signature grâce à la valeur
# par défaut du huitième paramètre — c'est aussi ce qu'ils prouvent.
#
# ⚠️ MIS À JOUR LE 12/12/2026 POUR LA SIXIÈME MIGRATION (l'élève n'abandonne
# plus une tentative incertaine). Changements, tous écrits ici :
#   · A-10 à A-13 : l'abandon par l'élève n'existe plus ; le repas reste
#     bloqué, puis est libéré par la RÉSOLUTION SERVEUR, sur preuve
#     (`appel_emis = false`) — A-14 à A-16 inchangés ;
#   · G-01/G-02, G-03/G-04 : `abandonner_analyse_incertaine` remplacée par
#     `resoudre_analyse_incertaine_serveur` (serveur seul) ;
#   · G-12, P-19 à P-21 : réécrits pour la nouvelle décision ;
#   · section X ajoutée : la résolution serveur, par exécution, et 100
#     résolutions concurrentes.
# Version à cinq migrations : historique de ce fichier (lot du 11/12).
#
# ⚠️ DÉRIVÉ DE `analyse-photo-banc-complet.sh` (quatre migrations), QUI RESTE
# DANS LE DÉPÔT COMME TRACE DE L'ÉTAT DU 10/12. Les 124 contrôles y sont repris
# à l'identique, à trois différences près, toutes écrites ici :
#   1. la cinquième migration supprime `cloturer_analyse_photo`,
#      `marquer_appel_emis` et `reprendre_analyses_orphelines` ; leurs appels
#      deviennent `…_serveur(public.current_student_id(), …)` — exactement ce
#      que fait la route : passer l'élève qu'elle a dérivé de la session ;
#   2. G-03/G-04 et W-02 à W-07 sont réécrits pour les nouveaux noms et les
#      NOUVEAUX droits décidés le 11/12 (service_role seul) ;
#   3. le socle accorde, comme Supabase, EXECUTE par défaut à anon et
#      authenticated sur toute fonction créée — pour prouver que les
#      `revoke` de la migration sont nécessaires, pas décoratifs.
# La section P éprouve les droits PAR EXÉCUTION, sous `set role`.
#
# Historique de la version à quatre migrations :
#
# ⚠️ DÉRIVÉ DE `banc-audit-final.sh` DU 09/12/2026, SANS EN RETIRER UN SEUL
# CONTRÔLE : les 112 vérifications du second audit sont conservées à
# l'identique. Ce banc ajoute la QUATRIÈME migration (verrous de concurrence)
# et les contrôles W-01 à W-12 qui lui sont propres.
# ════════════════════════════════════════════════════════════════════════════
# Écrit pour le second audit indépendant. Il applique les TROIS migrations
# dans l'ordre, puis exerce RÉELLEMENT les cinq fonctions nouvelles ou
# modifiées. Aucune connexion réseau : socket Unix seulement.
#
# ⚠️ CE QU'IL PROUVE ET CE QU'IL NE PROUVE PAS. Les trois RPC du journal
# (`ajouter_aliment_catalogue`, `_produit`, `_manuel`) sont ici des DOUBLURES
# qui insèrent dans `meal_entries` et rendent l'identifiant. Leur calcul de
# macros n'est donc PAS exercé — c'est du code existant, testé ailleurs. Ce
# banc prouve la TRANSACTION : l'annulation complète, la neutralité du rejeu,
# l'estampille `analysis_id`, les verrous et les deux plafonds.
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
create table public.students (id uuid primary key default gen_random_uuid());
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
create function public.current_student_id() returns uuid
  language sql stable security definer set search_path to 'public','pg_temp' as $$
  select nullif(current_setting('seth.eleve', true), '')::uuid $$;
create function public.student_ids_nutrition_lecture() returns setof uuid
  language sql stable security definer set search_path to 'public','pg_temp'
  as $$ select id from public.students where false $$;
create function public.is_admin() returns boolean language sql stable
  security definer set search_path to 'public','pg_temp' as $$ select false $$;
create role anon; create role authenticated; create role service_role;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
-- ⚠️ COMME SUPABASE : EXECUTE par défaut sur toute fonction créée ensuite.
alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
grant usage on schema public to anon, authenticated, service_role;

-- ⚠️ DOUBLURES des trois RPC du journal. Elles INSÈRENT et rendent l'id,
-- comme les vraies ; leur calcul de macros n'est pas reproduit.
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

cp "$MIG/20261207090000_analyses_photo_repas.sql" "$TMP/m1.sql"
cp "$MIG/20261208090000_analyse_photo_cle_idempotence.sql" "$TMP/m2.sql"
cp "$MIG/20261209090000_analyse_photo_etat_incertain.sql" "$TMP/m3.sql"
cp "$MIG/20261210090000_analyse_photo_verrous_concurrence.sql" "$TMP/m4.sql"
cp "$MIG/20261211090000_analyse_photo_transitions_serveur.sql" "$TMP/m5.sql"
cp "$MIG/20261212090000_analyse_photo_resolution_incertaine.sql" "$TMP/m6.sql"
cp "$MIG/20261213090000_analyse_photo_reserves_audit_final.sql" "$TMP/m7.sql"
cp "$MIG/20261214090000_analyse_photo_registre_quotas.sql" "$TMP/m8.sql"
[ -n "$LANCER" ] && chown -R "$U" "$TMP"
run() { if [ -n "$LANCER" ]; then $LANCER "$P -c \"$1\"" 2>&1 | tr -d '\r'; else $P -c "$1" 2>&1 | tr -d '\r'; fi; }
fich() { if [ -n "$LANCER" ]; then $LANCER "$P -f $1" 2>&1; else $P -f "$1" 2>&1; fi; }

fich "$TMP/socle.sql" >/dev/null || { echo "ÉCHEC socle"; exit 2; }
for m in m1 m2 m3 m4 m5 m6 m7 m8; do
  out=$(fich "$TMP/$m.sql" | grep -viE "notice|^$" | head -3)
  [ -n "$out" ] && { echo "── $m : $out"; }
done
echo "── HUIT migrations appliquées, dans l'ordre, sur un PostgreSQL neuf"
echo

ok=0; ko=0
v() { if [ "$2" = "$3" ]; then ok=$((ok+1)); printf 'ok    - %s\n' "$1";
      else ko=$((ko+1)); printf 'ÉCHEC - %s\n        attendu [%s]  obtenu [%s]\n' "$1" "$2" "$3"; fi; }
q() { run "$1"; }
ouvrir() { q "set seth.eleve='$1'; select code from public.ouvrir_analyse_photo('$2','$3')"; }
clore()  { q "set seth.eleve='$1'; select public.cloturer_analyse_photo_serveur(public.current_student_id(), '$2','$3',null,null,null,$4)"; }
idde()   { q "select id from public.meal_photo_analyses where consumed_meal_id='$1' order by created_at desc limit 1"; }
neuf()   { q "truncate public.meal_photo_analyses cascade; delete from public.meal_entries; delete from public.consumed_meals; delete from public.students" >/dev/null; }

echo "══ A. LES QUATRE STATUTS ET LEURS TRANSITIONS ══"
neuf
E1=$(q "insert into public.students default values returning id")
E2=$(q "insert into public.students default values returning id")
R1=$(q "insert into public.consumed_meals(student_id,kind) values ('$E1','prescribed') returning id")
R2=$(q "insert into public.consumed_meals(student_id,kind) values ('$E1','student') returning id")
RA=$(q "insert into public.consumed_meals(student_id,kind) values ('$E2','prescribed') returning id")

DEF=$(q "select pg_get_constraintdef(oid) from pg_constraint where conname='meal_photo_analyses_status_check'")
for st in running succeeded failed uncertain; do
  v "A-01/$st la contrainte de statut accepte $st" "oui" "$(echo "$DEF" | grep -q "'$st'" && echo oui || echo non)"
done
v "A-01/photo_ia la contrainte REFUSE un statut inventé" "oui" \
  "$(echo "$DEF" | grep -q "photo_ia" && echo non || echo oui)"
v "A-02 ouverture" "ouverte" "$(ouvrir $E1 $R1 cle-aaa-1)"
A=$(idde $R1)
v "A-03 running → uncertain accepté" "t" "$(clore $E1 $A uncertain "'fournisseur_etat_inconnu'")"
v "A-04 le statut est bien uncertain" "uncertain" "$(q "select status from public.meal_photo_analyses where id='$A'")"
v "A-05 finished_at est posé" "f" "$(q "select finished_at is null from public.meal_photo_analyses where id='$A'")"
v "A-06 error_code est obligatoire" "f" "$(q "set seth.eleve='$E1'; select public.cloturer_analyse_photo_serveur(public.current_student_id(), '$A','uncertain',null,null,null,null)")"
v "A-07 uncertain ne se reclôt pas" "f" "$(clore $E1 $A succeeded null)"
v "A-08 une NOUVELLE clé ne rouvre PAS un repas incertain" "incertaine" "$(ouvrir $E1 $R1 cle-bbb-2)"
v "A-09 la MÊME clé rend idempotent" "idempotent" "$(ouvrir $E1 $R1 cle-aaa-1)"
# ⚠️ A-10 À A-13 RÉÉCRITS LE 12/12/2026 : l'élève ne peut plus abandonner.
v "A-10 l'abandon par l'élève n'existe plus" "oui" \
  "$(case "$(q "set seth.eleve='$E1'; select public.abandonner_analyse_incertaine('$A')")" in (*"does not exist"*) echo oui;; (*) echo non;; esac)"
v "A-11 la tentative reste uncertain, motif d'origine intact" "uncertain|fournisseur_etat_inconnu" \
  "$(q "select status||'|'||error_code from public.meal_photo_analyses where id='$A'")"
v "A-12 le repas reste bloqué pour l'élève" "incertaine" "$(ouvrir $E1 $R1 cle-ccc-2)"
v "A-13 résolution SERVEUR sur preuve (appel jamais marqué)" "resolue_non_emis" \
  "$(q "select public.resoudre_analyse_incertaine_serveur('$E1','$A')")"
v "A-13 b appel_emis inchangé (faux) et motif de résolution" "false|failed|incertaine_resolue_non_emis" \
  "$(q "select appel_emis||'|'||status||'|'||error_code from public.meal_photo_analyses where id='$A'")"
v "A-13 c le repas est libéré, justifié par la preuve" "ouverte" "$(ouvrir $E1 $R1 cle-ccc-3)"
B=$(idde $R1)
v "A-14 statut inconnu refusé" "f" "$(clore $E1 $B annule "'x'")"
v "A-15 running → succeeded" "t" "$(clore $E1 $B succeeded null)"
v "A-16 un repas analysé reste analysé" "deja_faite" "$(ouvrir $E1 $R1 cle-ddd-4)"

echo
echo "══ B. CORRECTION A-P3-01 : LE RÉESSAI APRÈS ÉCHEC CERTAIN ══"
neuf
E1=$(q "insert into public.students default values returning id")
R1=$(q "insert into public.consumed_meals(student_id,kind) values ('$E1','student') returning id")
v "B-01 ouverture" "ouverte" "$(ouvrir $E1 $R1 cle-identique)"
A=$(idde $R1)
v "B-02 échec CERTAIN" "t" "$(clore $E1 $A failed "'appel_non_emis'")"
v "B-03 LA MÊME CLÉ ROUVRE — le cul-de-sac est fermé" "ouverte" "$(ouvrir $E1 $R1 cle-identique)"
v "B-04 deux lignes existent, l'historique est conservé" "2" \
  "$(q "select count(*) from public.meal_photo_analyses where consumed_meal_id='$R1'")"
C=$(idde $R1)
v "B-05 la seconde est bien running" "running" "$(q "select status from public.meal_photo_analyses where id='$C'")"
v "B-06 la même clé pendant la tentative vivante : idempotent" "idempotent" "$(ouvrir $E1 $R1 cle-identique)"
v "B-07 une seule tentative active" "1" \
  "$(q "select count(*) from public.meal_photo_analyses where consumed_meal_id='$R1' and status in ('running','succeeded','uncertain')")"
q "set seth.eleve='$E1'; select public.cloturer_analyse_photo_serveur(public.current_student_id(), '$C','uncertain',null,null,null,'fournisseur_delai_depasse')" >/dev/null
v "B-08 après incertitude, la même clé NE rouvre PAS" "idempotent" "$(ouvrir $E1 $R1 cle-identique)"
v "B-09 ni une autre" "incertaine" "$(ouvrir $E1 $R1 cle-autre)"

echo
echo "══ C. CORRECTION A-P3-04 : LE PLAFOND TECHNIQUE ══"
neuf
E1=$(q "insert into public.students default values returning id")
for i in $(seq 1 25); do eval "M$i=$(q "insert into public.consumed_meals(student_id,kind) values ('$E1','student') returning id")"; done
# 20 appels émis puis échoués : le droit commercial reste libre, le plafond technique se remplit.
for i in $(seq 1 20); do
  ouvrir $E1 $(eval echo \$M$i) k$i >/dev/null
  ID=$(idde $(eval echo \$M$i))
  q "set seth.eleve='$E1'; select public.marquer_appel_emis_serveur(public.current_student_id(), '$ID')" >/dev/null
  q "set seth.eleve='$E1'; select public.cloturer_analyse_photo_serveur(public.current_student_id(), '$ID','failed',null,null,null,'reponse_non_conforme')" >/dev/null
done
v "C-01 vingt appels émis comptés" "20" "$(q "select count(*) from public.meal_photo_analyses where student_id='$E1' and appel_emis")"
v "C-02 aucun droit commercial consommé" "0" \
  "$(q "select count(*) from public.meal_photo_analyses where student_id='$E1' and status in ('running','succeeded')")"
v "C-03 le 21e appel est REFUSÉ par le plafond technique" "plafond_technique_atteint" "$(ouvrir $E1 $M21 k21)"
v "C-04 une clé neuve ne le contourne pas" "plafond_technique_atteint" "$(ouvrir $E1 $M21 cle-neuve-xyz)"
v "C-05 un autre repas non plus" "plafond_technique_atteint" "$(ouvrir $E1 $M22 k22)"
v "C-06 la valeur du plafond est bien 20" "20" "$(q "select public.plafond_technique_analyses_photo()")"
q "update public.meal_photo_analyses set created_at = created_at - interval '1 day' where student_id='$E1'" >/dev/null
# ⚠️ MISE EN PLACE COMPLÉTÉE LE 13/12/2026 (migration 8) : « vieillir » les
# tentatives d'un jour doit aussi vieillir leurs consommations, sinon le
# registre — désormais source des comptes — dirait encore « aujourd'hui ».
# L'assertion C-07 est inchangée.
q "update public.meal_photo_quota_consumptions set jour = jour - 1 where student_id='$E1'" >/dev/null
v "C-07 changement de journée : le plafond technique repart" "ouverte" "$(ouvrir $E1 $M23 k23)"
# Un échec AVANT envoi ne consomme pas le plafond technique.
neuf
E1=$(q "insert into public.students default values returning id")
for i in $(seq 1 25); do eval "M$i=$(q "insert into public.consumed_meals(student_id,kind) values ('$E1','student') returning id")"; done
for i in $(seq 1 22); do
  ouvrir $E1 $(eval echo \$M$i) k$i >/dev/null
  ID=$(idde $(eval echo \$M$i))
  q "set seth.eleve='$E1'; select public.cloturer_analyse_photo_serveur(public.current_student_id(), '$ID','failed',null,null,null,'image_incoherente')" >/dev/null
done
v "C-08 vingt-deux échecs AVANT envoi : zéro appel compté" "0" \
  "$(q "select count(*) from public.meal_photo_analyses where student_id='$E1' and appel_emis")"
v "C-09 et le 23e passe toujours" "ouverte" "$(ouvrir $E1 $M23 k23)"
ID=$(idde $M23)
v "C-10 marquer_appel_emis n'agit que sur running" "t" "$(q "set seth.eleve='$E1'; select public.marquer_appel_emis_serveur(public.current_student_id(), '$ID')")"
q "set seth.eleve='$E1'; select public.cloturer_analyse_photo_serveur(public.current_student_id(), '$ID','failed',null,null,null,'x')" >/dev/null
v "C-11 et refuse une tentative close" "f" "$(q "set seth.eleve='$E1'; select public.marquer_appel_emis_serveur(public.current_student_id(), '$ID')")"
E2=$(q "insert into public.students default values returning id")
v "C-12 un autre élève ne peut pas marquer cet appel" "f" "$(q "set seth.eleve='$E2'; select public.marquer_appel_emis_serveur(public.current_student_id(), '$ID')")"

echo
echo "══ D. CORRECTION A-P3-02 : LES ORPHELINES ══"
neuf
E1=$(q "insert into public.students default values returning id")
R1=$(q "insert into public.consumed_meals(student_id,kind) values ('$E1','student') returning id")
R2=$(q "insert into public.consumed_meals(student_id,kind) values ('$E1','student') returning id")
ouvrir $E1 $R1 orph-1 >/dev/null; O1=$(idde $R1)
ouvrir $E1 $R2 orph-2 >/dev/null; O2=$(idde $R2)
q "set seth.eleve='$E1'; select public.marquer_appel_emis_serveur(public.current_student_id(), '$O2')" >/dev/null
q "update public.meal_photo_analyses set created_at = created_at - interval '10 minutes' where id in ('$O1','$O2')" >/dev/null
v "D-01 deux orphelines reprises" "2" "$(q "set seth.eleve='$E1'; select public.reprendre_analyses_orphelines_serveur(public.current_student_id())")"
v "D-02 appel NON émis → failed certain" "failed|appel_non_emis" \
  "$(q "select status||'|'||error_code from public.meal_photo_analyses where id='$O1'")"
v "D-03 appel ÉMIS → uncertain" "uncertain|fournisseur_etat_inconnu" \
  "$(q "select status||'|'||error_code from public.meal_photo_analyses where id='$O2'")"
v "D-04 le repas de l'orpheline certaine est libéré" "ouverte" "$(ouvrir $E1 $R1 orph-1b)"
v "D-05 celui de l'incertaine reste bloqué" "incertaine" "$(ouvrir $E1 $R2 orph-2b)"
v "D-06 seconde passe : rien à reprendre (idempotence)" "0" "$(q "set seth.eleve='$E1'; select public.reprendre_analyses_orphelines_serveur(public.current_student_id())")"
ouvrir $E1 $R1 orph-3 >/dev/null
v "D-07 une tentative RÉCENTE n'est pas reprise" "0" "$(q "set seth.eleve='$E1'; select public.reprendre_analyses_orphelines_serveur(public.current_student_id())")"
E2=$(q "insert into public.students default values returning id")
RB=$(q "insert into public.consumed_meals(student_id,kind) values ('$E2','student') returning id")
ouvrir $E2 $RB autre >/dev/null; OB=$(idde $RB)
q "update public.meal_photo_analyses set created_at = created_at - interval '10 minutes' where id='$OB'" >/dev/null
v "D-08 un élève ne reprend QUE ses propres orphelines" "0" "$(q "set seth.eleve='$E1'; select public.reprendre_analyses_orphelines_serveur(public.current_student_id())")"
v "D-09 l'orpheline de l'autre est intacte" "running" "$(q "select status from public.meal_photo_analyses where id='$OB'")"

echo
echo "══ E. CORRECTIONS A-P3-03 ET A-P3-07 : LE JOURNAL, ATOMIQUE ══"
neuf
E1=$(q "insert into public.students default values returning id")
R1=$(q "insert into public.consumed_meals(student_id,kind) values ('$E1','student') returning id")
for i in 1 2 3 4 5; do eval "F$i=$(q "insert into public.food_catalog(name) values ('aliment $i') returning id")"; done
ouvrir $E1 $R1 journal >/dev/null; AN=$(idde $R1)
q "set seth.eleve='$E1'; select public.cloturer_analyse_photo_serveur(public.current_student_id(), '$AN','succeeded',null,null,'{}'::jsonb,null)" >/dev/null
CINQ="[{\"source_type\":\"catalog_food\",\"food_id\":\"$F1\",\"quantity\":100,\"unit\":\"g\"},{\"source_type\":\"catalog_food\",\"food_id\":\"$F2\",\"quantity\":50,\"unit\":\"g\"},{\"source_type\":\"catalog_food\",\"food_id\":\"$F3\",\"quantity\":30,\"unit\":\"g\"},{\"source_type\":\"catalog_food\",\"food_id\":\"$F4\",\"quantity\":20,\"unit\":\"g\"},{\"source_type\":\"catalog_food\",\"food_id\":\"$F5\",\"quantity\":10,\"unit\":\"g\"}]"
# Le TROISIÈME aliment est volontairement cassé : source_type inconnu.
CASSE="[{\"source_type\":\"catalog_food\",\"food_id\":\"$F1\",\"quantity\":100,\"unit\":\"g\"},{\"source_type\":\"catalog_food\",\"food_id\":\"$F2\",\"quantity\":50,\"unit\":\"g\"},{\"source_type\":\"photo_ia\",\"food_id\":\"$F3\",\"quantity\":30,\"unit\":\"g\"},{\"source_type\":\"catalog_food\",\"food_id\":\"$F4\",\"quantity\":20,\"unit\":\"g\"},{\"source_type\":\"catalog_food\",\"food_id\":\"$F5\",\"quantity\":10,\"unit\":\"g\"}]"
jsonq() { # 1=eleve 2=analyse 3=charge json
  printf "set seth.eleve='%s';\nselect public.enregistrer_analyse_photo('%s','%s'::jsonb);\n" "$1" "$2" "$3" > "$TMP/j.sql"
  [ -n "$LANCER" ] && chown "$U" "$TMP/j.sql"
  fich "$TMP/j.sql" 2>&1 | tr -d '\r' | grep -vE '^SET$|^$' | head -3
}
sortie=$(jsonq "$E1" "$AN" "$CASSE")
v "E-01 le 3e aliment casse l'appel" "oui" "$(echo "$sortie" | grep -qi "source_type inconnu" && echo oui || echo "non : $sortie")"
v "E-02 AUCUNE des cinq lignes n'a survécu" "0" "$(q "select count(*) from public.meal_entries where consumed_meal_id='$R1'")"
v "E-03 validation correcte : cinq lignes" "5" "$(jsonq "$E1" "$AN" "$CINQ")"
v "E-04 cinq lignes en base" "5" "$(q "select count(*) from public.meal_entries where consumed_meal_id='$R1'")"
v "E-05 chaque ligne porte l'analysis_id" "5" "$(q "select count(*) from public.meal_entries where analysis_id='$AN'")"
v "E-06 rejeu : zéro ligne écrite" "0" "$(jsonq "$E1" "$AN" "$CINQ")"
v "E-07 toujours cinq lignes" "5" "$(q "select count(*) from public.meal_entries where consumed_meal_id='$R1'")"
v "E-08 troisième rejeu : zéro" "0" "$(jsonq "$E1" "$AN" "$CINQ")"
v "E-09 TOUJOURS cinq lignes, jamais quinze" "5" "$(q "select count(*) from public.meal_entries where consumed_meal_id='$R1'")"
# Une erreur venant d'une RPC déléguée annule aussi tout.
neuf
E1=$(q "insert into public.students default values returning id")
R1=$(q "insert into public.consumed_meals(student_id,kind) values ('$E1','student') returning id")
F1=$(q "insert into public.food_catalog(name) values ('ok') returning id")
ouvrir $E1 $R1 j2 >/dev/null; AN=$(idde $R1)
q "set seth.eleve='$E1'; select public.cloturer_analyse_photo_serveur(public.current_student_id(), '$AN','succeeded',null,null,'{}'::jsonb,null)" >/dev/null
FANTOME="00000000-0000-4000-8000-000000000000"
MAUVAIS="[{\"source_type\":\"catalog_food\",\"food_id\":\"$F1\",\"quantity\":100,\"unit\":\"g\"},{\"source_type\":\"catalog_food\",\"food_id\":\"$FANTOME\",\"quantity\":50,\"unit\":\"g\"}]"
jsonq "$E1" "$AN" "$MAUVAIS" >/dev/null 2>&1
v "E-10 une erreur de RPC déléguée annule TOUT" "0" "$(q "select count(*) from public.meal_entries where consumed_meal_id='$R1'")"
ZERO="[{\"source_type\":\"catalog_food\",\"food_id\":\"$F1\",\"quantity\":0,\"unit\":\"g\"}]"
jsonq "$E1" "$AN" "$ZERO" >/dev/null 2>&1
v "E-11 une quantité nulle est refusée, et annule tout" "0" \
  "$(q "select count(*) from public.meal_entries where consumed_meal_id='$R1'")"
# Propriété et statut.
E2=$(q "insert into public.students default values returning id")
v "E-12 un autre élève ne peut pas enregistrer" "-1" "$(jsonq "$E2" "$AN" "$CINQ")"
# ⚠️ DÉFAUT DE BANC CORRIGÉ : la première rédaction rouvrait R1, qui portait
# déjà une analyse `succeeded` — l'ouverture rendait donc `deja_faite` et
# `idde` retrouvait l'analyse RÉUSSIE. La fonction répondait 0 à juste titre.
# Il faut un repas NEUF, avec une tentative réellement `running`.
RN=$(q "insert into public.consumed_meals(student_id,kind) values ('$E1','student') returning id")
ouvrir $E1 $RN j3 >/dev/null
v "E-13 une analyse NON succeeded est refusée" "-1" "$(jsonq "$E1" "$(idde $RN)" "[]")"
v "E-14 une charge non tableau est refusée" "-1" "$(jsonq "$E1" "$AN" '{"a":1}')"

echo
echo "══ F. CONCURRENCE RÉELLE — deux sessions simultanées ══"
neuf
E1=$(q "insert into public.students default values returning id")
R1=$(q "insert into public.consumed_meals(student_id,kind) values ('$E1','student') returning id")
cat > "$TMP/cA.sql" <<SQL
set seth.eleve='$E1';
begin;
select code from public.ouvrir_analyse_photo('$R1','concA');
select pg_sleep(1.5);
commit;
SQL
cat > "$TMP/cB.sql" <<SQL
set seth.eleve='$E1';
select pg_sleep(0.3);
select clock_timestamp() as debut_b \\gset
select code from public.ouvrir_analyse_photo('$R1','concB');
select 'attente_ms=' || round(extract(epoch from clock_timestamp() - :'debut_b'::timestamptz) * 1000)::bigint;
SQL
[ -n "$LANCER" ] && chown -R "$U" "$TMP"
( fich "$TMP/cA.sql" > "$TMP/outA" 2>&1 ) &
( fich "$TMP/cB.sql" > "$TMP/outB" 2>&1 ) &
wait
v "F-01 la session A ouvre" "oui" "$(grep -q ouverte "$TMP/outA" && echo oui || echo non)"
v "F-02 la session B est refusée" "oui" "$(grep -qE 'en_cours' "$TMP/outB" && echo oui || echo "non : $(tr '\n' ' ' < "$TMP/outB")")"
v "F-03 une SEULE ligne active" "1" \
  "$(q "select count(*) from public.meal_photo_analyses where consumed_meal_id='$R1' and status in ('running','succeeded','uncertain')")"
# ⚠️ MESURE CÔTÉ POSTGRESQL (correctif F-04 du 13/12/2026). L'ancienne lecture
# de `\timing` cherchait « Time: N » ; un psql en français écrit « Temps : N ms »
# sous une seconde et « Durée : N ms (…) » au-delà, avec virgule décimale.
# Mesuré : ATT restait vide et F-04 échouait (« ? ms ») alors que B avait
# attendu 1 207 ms. B mesure désormais son propre appel par clock_timestamp(),
# formaté par le serveur, indépendant de la locale du client. Le scénario A/B
# et le seuil de 800 ms sont inchangés ; une mesure absente fait toujours
# échouer F-04. Contre-épreuve mesurée : si A valide AVANT de dormir, B ne
# bloque pas (3 à 5 ms) et F-04 échoue.
ATT=$(sed -n 's/^attente_ms=\([0-9][0-9]*\)$/\1/p' "$TMP/outB" | head -1)
v "F-04 B a réellement attendu le verrou (${ATT:-?} ms)" "oui" \
  "$(awk -v t="${ATT:-0}" 'BEGIN{print (t>800)?"oui":"non"}')"

echo "── F bis. deux validations simultanées du MÊME repas"
neuf
E1=$(q "insert into public.students default values returning id")
R1=$(q "insert into public.consumed_meals(student_id,kind) values ('$E1','student') returning id")
F1=$(q "insert into public.food_catalog(name) values ('riz') returning id")
ouvrir $E1 $R1 vA >/dev/null; AN=$(idde $R1)
q "set seth.eleve='$E1'; select public.cloturer_analyse_photo_serveur(public.current_student_id(), '$AN','succeeded',null,null,'{}'::jsonb,null)" >/dev/null
UN="[{\"source_type\":\"catalog_food\",\"food_id\":\"$F1\",\"quantity\":100,\"unit\":\"g\"}]"
for s in A B; do cat > "$TMP/v$s.sql" <<SQL
set seth.eleve='$E1';
select public.enregistrer_analyse_photo('$AN','$UN'::jsonb);
SQL
done
[ -n "$LANCER" ] && chown -R "$U" "$TMP"
( fich "$TMP/vA.sql" > "$TMP/voutA" 2>&1 ) & ( fich "$TMP/vB.sql" > "$TMP/voutB" 2>&1 ) & wait
v "F-05 pas de doublon : une seule ligne" "1" "$(q "select count(*) from public.meal_entries where analysis_id='$AN'")"
v "F-06 l'une a écrit, l'autre a vu 0 (ou a échoué)" "oui" \
  "$(a=$(cat "$TMP/voutA"); b=$(cat "$TMP/voutB"); echo "$a$b" | grep -q 1 && echo oui || echo "non : [$a][$b]")"

echo "── F ter. deux reprises d'orphelines simultanées"
neuf
E1=$(q "insert into public.students default values returning id")
for i in 1 2 3 4; do eval "R$i=$(q "insert into public.consumed_meals(student_id,kind) values ('$E1','student') returning id")"; done
for i in 1 2 3 4; do ouvrir $E1 $(eval echo \$R$i) orp$i >/dev/null; done
q "update public.meal_photo_analyses set created_at = created_at - interval '10 minutes' where student_id='$E1'" >/dev/null
for s in A B; do cat > "$TMP/o$s.sql" <<SQL
set seth.eleve='$E1';
select public.reprendre_analyses_orphelines_serveur(public.current_student_id());
SQL
done
[ -n "$LANCER" ] && chown -R "$U" "$TMP"
( fich "$TMP/oA.sql" > "$TMP/ooutA" 2>&1 ) & ( fich "$TMP/oB.sql" > "$TMP/ooutB" 2>&1 ) & wait
sA=$(grep -oE '^[0-9]+' "$TMP/ooutA" | head -1); sB=$(grep -oE '^[0-9]+' "$TMP/ooutB" | head -1)
v "F-07 les deux reprises traitent 4 lignes au total (${sA:-?}+${sB:-?})" "4" \
  "$(( ${sA:-0} + ${sB:-0} ))"
v "F-08 aucune ligne restée running" "0" \
  "$(q "select count(*) from public.meal_photo_analyses where student_id='$E1' and status='running'")"

echo "── F quater. concurrence à la limite du plafond TECHNIQUE"
neuf
E1=$(q "insert into public.students default values returning id")
for i in $(seq 1 25); do eval "M$i=$(q "insert into public.consumed_meals(student_id,kind) values ('$E1','student') returning id")"; done
for i in $(seq 1 19); do
  ouvrir $E1 $(eval echo \$M$i) t$i >/dev/null; ID=$(idde $(eval echo \$M$i))
  q "set seth.eleve='$E1'; select public.marquer_appel_emis_serveur(public.current_student_id(), '$ID')" >/dev/null
  q "set seth.eleve='$E1'; select public.cloturer_analyse_photo_serveur(public.current_student_id(), '$ID','failed',null,null,null,'x')" >/dev/null
done
v "F-09 dix-neuf appels émis en place" "19" "$(q "select count(*) from public.meal_photo_analyses where student_id='$E1' and appel_emis")"
cat > "$TMP/pA.sql" <<SQL
set seth.eleve='$E1';
begin;
select code from public.ouvrir_analyse_photo('$M20','pA');
select pg_sleep(1.2);
select public.marquer_appel_emis_serveur(public.current_student_id(), (select id from public.meal_photo_analyses where consumed_meal_id='$M20' order by created_at desc limit 1));
commit;
SQL
cat > "$TMP/pB.sql" <<SQL
set seth.eleve='$E1';
select pg_sleep(0.3);
select code from public.ouvrir_analyse_photo('$M21','pB');
SQL
[ -n "$LANCER" ] && chown -R "$U" "$TMP"
( fich "$TMP/pA.sql" > "$TMP/poutA" 2>&1 ) & ( fich "$TMP/pB.sql" > "$TMP/poutB" 2>&1 ) & wait
v "F-10 A ouvre le 20e" "oui" "$(grep -q ouverte "$TMP/poutA" && echo oui || echo non)"
v "F-11 B passe aussi (20e appel non encore émis à sa lecture)" "oui" \
  "$(grep -qE 'ouverte|plafond_technique_atteint' "$TMP/poutB" && echo oui || echo "non : $(tr '\n' ' ' < "$TMP/poutB")")"
v "F-12 jamais plus de 20 appels émis" "oui" \
  "$(n=$(q "select count(*) from public.meal_photo_analyses where student_id='$E1' and appel_emis"); awk -v n="$n" 'BEGIN{print (n<=20)?"oui":"non ("n")"}')"

echo
echo "══ G. PRIVILÈGES, RLS ET CLOISONNEMENT ══"
v "G-01 les six fonctions sont security definer" "6" \
  "$(q "select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.prosecdef and p.proname in ('ouvrir_analyse_photo','cloturer_analyse_photo_serveur','marquer_appel_emis_serveur','reprendre_analyses_orphelines_serveur','resoudre_analyse_incertaine_serveur','enregistrer_analyse_photo')")"
v "G-02 search_path figé sur les six" "6" \
  "$(q "select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname in ('ouvrir_analyse_photo','cloturer_analyse_photo_serveur','marquer_appel_emis_serveur','reprendre_analyses_orphelines_serveur','resoudre_analyse_incertaine_serveur','enregistrer_analyse_photo') and array_to_string(p.proconfig,',') like '%search_path=public,%'")"
# ⚠️ G-03/G-04 RÉÉCRITS LE 11/12/2026 : la décision a changé pour les trois
# transitions internes. Les fonctions de l'élève gardent le contrôle d'origine ;
# les trois `_serveur` reçoivent le contrôle inverse, plus strict.
for f in enregistrer_analyse_photo plafond_technique_analyses_photo; do
  v "G-03 anon n'exécute pas $f" "f" "$(q "select has_function_privilege('anon', (select p.oid from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname='$f' limit 1), 'execute')")"
  v "G-04 authenticated exécute $f" "t" "$(q "select has_function_privilege('authenticated', (select p.oid from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname='$f' limit 1), 'execute')")"
done
for f in cloturer_analyse_photo_serveur marquer_appel_emis_serveur reprendre_analyses_orphelines_serveur resoudre_analyse_incertaine_serveur; do
  v "G-03 anon n'exécute pas $f" "f" "$(q "select has_function_privilege('anon', (select p.oid from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname='$f' limit 1), 'execute')")"
  v "G-04 authenticated n'exécute PAS $f" "f" "$(q "select has_function_privilege('authenticated', (select p.oid from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname='$f' limit 1), 'execute')")"
  v "G-04 service_role exécute $f" "t" "$(q "select has_function_privilege('service_role', (select p.oid from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname='$f' limit 1), 'execute')")"
done
v "G-05 RLS active sur meal_photo_analyses" "t" \
  "$(q "select relrowsecurity from pg_class where relname='meal_photo_analyses'")"
v "G-06 authenticated n'a PAS update sur la table" "f" \
  "$(q "select has_table_privilege('authenticated','public.meal_photo_analyses','update')")"
v "G-07 ni insert" "f" "$(q "select has_table_privilege('authenticated','public.meal_photo_analyses','insert')")"
v "G-08 ni truncate" "f" "$(q "select has_table_privilege('authenticated','public.meal_photo_analyses','truncate')")"
v "G-09 anon n'a aucun select" "f" \
  "$(q "select has_table_privilege('anon','public.meal_photo_analyses','select')")"
# Cloisonnement par les fonctions : un élève ne touche pas l'analyse d'un autre.
neuf
E1=$(q "insert into public.students default values returning id")
E2=$(q "insert into public.students default values returning id")
R1=$(q "insert into public.consumed_meals(student_id,kind) values ('$E1','student') returning id")
RA=$(q "insert into public.consumed_meals(student_id,kind) values ('$E2','student') returning id")
ouvrir $E1 $R1 g1 >/dev/null; A1=$(idde $R1)
v "G-10 E2 ne peut pas ouvrir le repas de E1" "repas_inconnu" "$(ouvrir $E2 $R1 g2)"
v "G-11 E2 ne peut pas clore l'analyse de E1" "f" "$(clore $E2 $A1 succeeded null)"
q "set seth.eleve='$E1'; select public.cloturer_analyse_photo_serveur(public.current_student_id(), '$A1','uncertain',null,null,null,'x')" >/dev/null
# ⚠️ G-12 RÉÉCRIT LE 12/12/2026 : l'abandon n'existe plus ; la résolution
# serveur au nom de E2 ne trouve pas la tentative de E1.
v "G-12 la résolution au nom de E2 ne trouve pas l'incertaine de E1" "introuvable" \
  "$(q "select public.resoudre_analyse_incertaine_serveur('$E2','$A1')")"
v "G-13 l'incertaine de E1 est intacte" "uncertain" "$(q "select status from public.meal_photo_analyses where id='$A1'")"
v "G-14 sans identité, aucune ouverture" "repas_inconnu" "$(q "set seth.eleve=''; select code from public.ouvrir_analyse_photo('$R1','g3')")"
v "G-15 sans identité, aucune reprise" "0" "$(q "set seth.eleve=''; select public.reprendre_analyses_orphelines_serveur(public.current_student_id())")"

echo
echo "══ H. FRONTIÈRE EUROPE/PARIS, POUR LES DEUX COMPTEURS ══"
jour() { q "select (timestamptz '$1' at time zone 'Europe/Paris')::date"; }
v "H-01 été, 21:59 UTC" "2026-07-14" "$(jour '2026-07-14 21:59:00+00')"
v "H-02 été, 22:00 UTC → jour suivant" "2026-07-15" "$(jour '2026-07-14 22:00:00+00')"
v "H-03 hiver, 22:59 UTC" "2026-12-08" "$(jour '2026-12-08 22:59:00+00')"
v "H-04 hiver, 23:00 UTC → jour suivant" "2026-12-09" "$(jour '2026-12-08 23:00:00+00')"
v "H-05 bascule été→hiver (25/10/2026, 00:59 UTC)" "2026-10-25" "$(jour '2026-10-25 00:59:00+00')"
v "H-06 bascule hiver→été (29/03/2026, 01:00 UTC)" "2026-03-29" "$(jour '2026-03-29 01:00:00+00')"
# Les deux compteurs emploient la MÊME expression : on le vérifie sur le texte
# exécuté, puis par un essai réel autour de la frontière.
neuf
E1=$(q "insert into public.students default values returning id")
for i in 1 2; do eval "M$i=$(q "insert into public.consumed_meals(student_id,kind) values ('$E1','student') returning id")"; done
ouvrir $E1 $M1 h1 >/dev/null; ID=$(idde $M1)
q "set seth.eleve='$E1'; select public.marquer_appel_emis_serveur(public.current_student_id(), '$ID')" >/dev/null
q "set seth.eleve='$E1'; select public.cloturer_analyse_photo_serveur(public.current_student_id(), '$ID','failed',null,null,null,'x')" >/dev/null
v "H-07 un appel émis compte aujourd'hui" "1" \
  "$(q "select count(*) from public.meal_photo_analyses where student_id='$E1' and appel_emis and (created_at at time zone 'Europe/Paris')::date = (now() at time zone 'Europe/Paris')::date")"
q "update public.meal_photo_analyses set created_at = (date_trunc('day', now() at time zone 'Europe/Paris') - interval '1 second') at time zone 'Europe/Paris' where id='$ID'" >/dev/null
v "H-08 une seconde avant minuit de Paris : il ne compte plus" "0" \
  "$(q "select count(*) from public.meal_photo_analyses where student_id='$E1' and appel_emis and (created_at at time zone 'Europe/Paris')::date = (now() at time zone 'Europe/Paris')::date")"

echo
echo "══ I. NON-RÉGRESSION DES PROPRIÉTÉS P1 ══"
neuf
E1=$(q "insert into public.students default values returning id")
R1=$(q "insert into public.consumed_meals(student_id,kind) values ('$E1','prescribed') returning id")
RK=$(q "insert into public.consumed_meals(student_id,kind) values ('$E1','autre_type') returning id")
v "I-01 clé vide refusée (A-01)" "cle_invalide" "$(ouvrir $E1 $R1 '')"
v "I-02 clé blanche refusée" "cle_invalide" "$(q "set seth.eleve='$E1'; select code from public.ouvrir_analyse_photo('$R1','   ')")"
v "I-03 aucune ligne créée par une clé vide" "0" "$(q "select count(*) from public.meal_photo_analyses")"
v "I-04 un type de repas inconnu est refusé" "repas_inconnu" "$(ouvrir $E1 $RK k)"
v "I-05 le droit commercial reste à 10" "oui" \
  "$(for i in $(seq 1 11); do eval "N$i=$(q "insert into public.consumed_meals(student_id,kind) values ('$E1','student') returning id")"; done
     for i in $(seq 1 10); do ouvrir $E1 $(eval echo \$N$i) q$i >/dev/null; done
     [ "$(ouvrir $E1 $N11 q11)" = "plafond_atteint" ] && echo oui || echo non)"

# ════════════════════════════════════════════════════════════════════════════
# W — LA QUATRIÈME MIGRATION : VERROUS, SIGNATURES, DROITS
# ════════════════════════════════════════════════════════════════════════════
echo
echo "── W : verrous de concurrence (migration 20261210090000)"
neuf
def() { q "select pg_get_functiondef(p.oid) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname='$1'"; }

v "W-01 enregistrer_analyse_photo verrouille la ligne d'analyse" "t" \
  "$(q "select position('for update' in pg_get_functiondef(p.oid)) > 0 from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname='enregistrer_analyse_photo'")"
v "W-02 marquer_appel_emis prend le verrou consultatif" "t" \
  "$(q "select position('pg_advisory_xact_lock' in pg_get_functiondef(p.oid)) > 0 from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname='marquer_appel_emis_serveur'")"
v "W-03 le verrou de marquage est le MÊME que celui du comptage d'ouverture" "t" \
  "$(q "select position('hashtext(''analyse_photo:'' || p_student_id::text)' in pg_get_functiondef(p.oid)) > 0 from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname='marquer_appel_emis_serveur'")"
# ⚠️ W-04 RÉÉCRITE LE 13/12/2026 (migration 8) : même propriété — le compte est
# relu APRÈS le verrou —, mais le compte vient désormais du registre, par
# `v_emis := public._quota_technique_consomme(…)` au lieu de `select count(*) into v_emis`.
# La recherche du texte est faite avec `> 0` sur les deux positions, pour qu'une
# expression absente ne rende pas un faux vrai (position 0).
v "W-04 le compteur est RELU après acquisition du verrou" "t" \
  "$(q "select position('pg_advisory_xact_lock' in pg_get_functiondef(p.oid)) > 0 and position('v_emis := public._quota_technique_consomme' in pg_get_functiondef(p.oid)) > position('pg_advisory_xact_lock' in pg_get_functiondef(p.oid)) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname='marquer_appel_emis_serveur'")"

# Les signatures : une signature changée aurait créé une NOUVELLE fonction,
# laissant l'ancienne en place avec ses droits — et deux versions actives.
v "W-05 une seule enregistrer_analyse_photo existe" "1" \
  "$(q "select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname='enregistrer_analyse_photo'")"
v "W-06 une seule marquer_appel_emis existe" "1" \
  "$(q "select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname='marquer_appel_emis_serveur'")"
# ⚠️ W-07 RÉÉCRIT LE 11/12/2026 : enregistrer reste à l'élève, le marquage
# passe au serveur.
v "W-07 authenticated : enregistrer oui, marquer NON" "true|false" \
  "$(q "select has_function_privilege('authenticated', p.oid, 'execute')::text from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname in ('enregistrer_analyse_photo','marquer_appel_emis_serveur') order by p.proname" | paste -sd'|' -)"
v "W-08 anon reste sans droit d'exécution" "false|false" \
  "$(q "select has_function_privilege('anon', p.oid, 'execute')::text from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname in ('enregistrer_analyse_photo','marquer_appel_emis_serveur') order by p.proname" | paste -sd'|' -)"
v "W-09 les deux fonctions restent security definer, search_path figé" "true|true" \
  "$(q "select (p.prosecdef and p.proconfig @> array['search_path=public, pg_temp'])::text from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname in ('enregistrer_analyse_photo','marquer_appel_emis_serveur') order by p.proname" | paste -sd'|' -)"

# Le verrou ne casse pas le chemin nominal : une validation seule marche encore.
EW=$(q "insert into public.students default values returning id")
RW=$(q "insert into public.consumed_meals(student_id,kind) values ('$EW','student') returning id")
FW=$(q "insert into public.food_catalog(name) values ('quinoa') returning id")
ouvrir $EW $RW kw >/dev/null
AW=$(idde $RW)
clore $EW $AW succeeded null >/dev/null
q "update public.meal_photo_analyses set result='{}'::jsonb where id='$AW'" >/dev/null
# ⚠️ LA CHARGE JSON PASSE PAR UN FICHIER, PAS PAR `-c` : le wrapper `run`
# entoure la requête de guillemets doubles, qui DÉTRUISENT les clés JSON.
# Défaut de banc déjà rencontré le 09/12, reproduit ici avant correction.
# ⚠️ Second défaut de banc : la fonction rend un ENTIER (nombre d'entrées
# écrites), pas un tableau — `jsonb_array_length` n'y avait pas sa place.
printf "set seth.eleve='%s';\nselect public.enregistrer_analyse_photo('%s','[{\"source_type\":\"catalog_food\",\"food_id\":\"%s\",\"quantity\":100,\"unit\":\"g\"}]'::jsonb);\n" "$EW" "$AW" "$FW" > "$TMP/w10.sql"
printf "set seth.eleve='%s';\nselect public.enregistrer_analyse_photo('%s','[]'::jsonb) is not null;\n" "$EW" "$AW" > "$TMP/w12.sql"
[ -n "$LANCER" ] && chown "$U" "$TMP/w10.sql" "$TMP/w12.sql"
v "W-10 une validation isolée aboutit toujours" "1" "$(fich "$TMP/w10.sql" | tail -1)"
v "W-11 l'estampille analysis_id est posée" "1" \
  "$(q "select count(*) from public.meal_entries where analysis_id='$AW'")"
fich "$TMP/w12.sql" >/dev/null
v "W-12 un rejeu reste neutre : toujours une seule ligne" "1" \
  "$(q "select count(*) from public.meal_entries where analysis_id='$AW'")"

# ════════════════════════════════════════════════════════════════════════════
# P — LES DROITS, PAR EXÉCUTION (`set role`), DÉCISION DU 11/12/2026
# ════════════════════════════════════════════════════════════════════════════
echo
echo "══ P. TRANSITIONS INTERNES : L'ÉLÈVE NE PEUT PLUS LES APPELER ══"
neuf
EA=$(q "insert into public.students default values returning id")
EB=$(q "insert into public.students default values returning id")
RA1=$(q "insert into public.consumed_meals(student_id,kind) values ('$EA','student') returning id")
RA2=$(q "insert into public.consumed_meals(student_id,kind) values ('$EA','student') returning id")
RA3=$(q "insert into public.consumed_meals(student_id,kind) values ('$EA','student') returning id")
RB1=$(q "insert into public.consumed_meals(student_id,kind) values ('$EB','student') returning id")
# A ouvre en tant qu'élève authentifié : demander une analyse RESTE permis.
v "P-00 authenticated peut toujours DEMANDER une analyse" "ouverte" \
  "$(q "set role authenticated; set seth.eleve='$EA'; select code from public.ouvrir_analyse_photo('$RA1','p1')")"
AA1=$(idde $RA1)
ouvrir $EA $RA2 p2 >/dev/null; AA2=$(idde $RA2)
ouvrir $EA $RA3 p3 >/dev/null; AA3=$(idde $RA3)
ouvrir $EB $RB1 p4 >/dev/null; AB1=$(idde $RB1)
# Le serveur marque AA1 (l'appel payant « part »), met AA2 en uncertain, AA3 en succeeded.
q "select public.marquer_appel_emis_serveur('$EA','$AA1')" >/dev/null
q "select public.marquer_appel_emis_serveur('$EA','$AA2')" >/dev/null
q "select public.cloturer_analyse_photo_serveur('$EA','$AA2','uncertain',null,null,null,'fournisseur_etat_inconnu')" >/dev/null
q "select public.cloturer_analyse_photo_serveur('$EA','$AA3','succeeded',null,null,'{}'::jsonb,null)" >/dev/null
EMIS0=$(q "select count(*) from public.meal_photo_analyses where student_id='$EA' and appel_emis")
refus() { echo "$1" | grep -q "permission denied for function" && echo refusé || echo "ACCEPTÉ : $1"; }
v "P-01 A clôt SA tentative running → refusé" "refusé" \
  "$(refus "$(q "set role authenticated; set seth.eleve='$EA'; select public.cloturer_analyse_photo_serveur('$EA','$AA1','failed',null,null,null,'x')")")"
v "P-02 A clôt la tentative de B → refusé" "refusé" \
  "$(refus "$(q "set role authenticated; set seth.eleve='$EA'; select public.cloturer_analyse_photo_serveur('$EB','$AB1','failed',null,null,null,'x')")")"
v "P-03 A requalifie sa tentative uncertain → refusé" "refusé" \
  "$(refus "$(q "set role authenticated; set seth.eleve='$EA'; select public.cloturer_analyse_photo_serveur('$EA','$AA2','failed',null,null,null,'x')")")"
v "P-04 A modifie sa tentative succeeded → refusé" "refusé" \
  "$(refus "$(q "set role authenticated; set seth.eleve='$EA'; select public.cloturer_analyse_photo_serveur('$EA','$AA3','failed',null,null,null,'x')")")"
v "P-05 A marque lui-même un appel → refusé" "refusé" \
  "$(refus "$(q "set role authenticated; set seth.eleve='$EA'; select public.marquer_appel_emis_serveur('$EA','$AA1')")")"
v "P-06 A force une reprise des orphelines → refusé" "refusé" \
  "$(refus "$(q "set role authenticated; set seth.eleve='$EA'; select public.reprendre_analyses_orphelines_serveur('$EA')")")"
for f in "cloturer_analyse_photo_serveur('$EA','$AA1','failed',null,null,null,'x')" "marquer_appel_emis_serveur('$EA','$AA1')" "reprendre_analyses_orphelines_serveur('$EA')"; do
  v "P-07 anon appelle ${f%%(*} → refusé" "refusé" "$(refus "$(q "set role anon; select public.$f")")"
done
v "P-08 les anciennes fonctions n'existent plus" "0" \
  "$(q "select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname in ('cloturer_analyse_photo','marquer_appel_emis','reprendre_analyses_orphelines')")"
contient() { case "$1" in *"$2"*) echo oui;; *) echo "non : $1";; esac; }
v "P-09 un appel à l'ancien nom échoue (fonction inexistante)" "oui" \
  "$(contient "$(q "set role authenticated; set seth.eleve='$EA'; select public.cloturer_analyse_photo('$AA1','failed',null,null,null,'x')")" "does not exist")"
v "P-10 A ne met pas à jour la table directement" "oui" \
  "$(contient "$(q "set role authenticated; update public.meal_photo_analyses set status='failed', error_code='x' where id='$AA1'")" "permission denied for table")"
v "P-11 rien n'a bougé : statuts intacts" "running|uncertain|succeeded|running" \
  "$(q "select status from public.meal_photo_analyses where id in ('$AA1','$AA2','$AA3','$AB1') order by array_position(array['$AA1','$AA2','$AA3','$AB1']::uuid[], id)" | paste -sd'|' -)"
v "P-12 compteur technique intact" "$EMIS0" "$(q "select count(*) from public.meal_photo_analyses where student_id='$EA' and appel_emis")"
v "P-13 la tentative en vol bloque toujours le repas : pas de second appel" "en_cours" \
  "$(q "set role authenticated; set seth.eleve='$EA'; select code from public.ouvrir_analyse_photo('$RA1','autre-cle')")"
# Le serveur, lui, garde toutes ses transitions.
v "P-14 service_role clôt une tentative running" "t" \
  "$(q "set role service_role; select public.cloturer_analyse_photo_serveur('$EA','$AA1','succeeded',null,null,'{}'::jsonb,null)")"
v "P-15 service_role, mauvais élève → refusé par la fonction" "f" \
  "$(q "set role service_role; select public.cloturer_analyse_photo_serveur('$EA','$AB1','failed',null,null,null,'x')")"
v "P-16 service_role marque l'appel de B" "t" "$(q "set role service_role; select public.marquer_appel_emis_serveur('$EB','$AB1')")"
v "P-17 service_role, élève nul → refusé" "f" "$(q "set role service_role; select public.marquer_appel_emis_serveur(null,'$AB1')")"
v "P-18 service_role reprend (rien de vieux) sans erreur" "0" "$(q "set role service_role; select public.reprendre_analyses_orphelines_serveur('$EA')")"
# ⚠️ P-19 À P-21 RÉÉCRITS LE 12/12/2026 — décision définitive : l'élève ne
# transforme jamais lui-même une tentative `uncertain` en `failed`.
v "P-19 A tente d'abandonner SA tentative uncertain → la fonction n'existe plus" "oui" \
  "$(contient "$(q "set role authenticated; set seth.eleve='$EA'; select public.abandonner_analyse_incertaine('$AA2')")" "does not exist")"
v "P-20 …elle reste uncertain, l'appel compte toujours" "uncertain|true" "$(q "select status||'|'||appel_emis from public.meal_photo_analyses where id='$AA2'")"
v "P-21 A appelle lui-même la résolution serveur → refusé" "refusé" \
  "$(refus "$(q "set role authenticated; set seth.eleve='$EA'; select public.resoudre_analyse_incertaine_serveur('$EA','$AA2')")")"
v "P-22 transitions cohérentes : un état d'arrivée ne se reclôt pas (serveur)" "f" \
  "$(q "set role service_role; select public.cloturer_analyse_photo_serveur('$EA','$AA3','failed',null,null,null,'x')")"

# ════════════════════════════════════════════════════════════════════════════
# J — LE JOUR DE RÉFÉRENCE (sans horloge truquée : tentative datée d'hier)
# ════════════════════════════════════════════════════════════════════════════
echo
echo "══ J. JOUR DE RÉFÉRENCE : UNE TENTATIVE D'HIER SE COMPTE HIER ══"
neuf
EJ=$(q "insert into public.students default values returning id")
# ⚠️ LA MISE EN PLACE PASSE PAR UN FICHIER : `$$` dans `-c` serait développé
# par le shell de `su` en numéro de processus (défaut de banc constaté).
cat > "$TMP/j.sql" <<SQLJ
do \$\$
declare v uuid;
begin
  for i in 1..21 loop
    insert into public.consumed_meals(student_id, kind) values ('$EJ', 'student') returning id into v;
    insert into public.meal_photo_analyses
      (student_id, consumed_meal_id, idempotency_key, status, appel_emis, error_code, created_at, finished_at)
    values ('$EJ', v, 'h' || i,
            case when i <= 19 then 'failed' else 'running' end,
            i <= 19,
            case when i <= 19 then 'x' end,
            (date_trunc('day', now() at time zone 'Europe/Paris') - interval '1 second') at time zone 'Europe/Paris',
            -- La contrainte \`meal_photo_analyses_finished_coherent\` exige une
            -- fin pour un état d'arrivée, et l'interdit à \`running\`.
            case when i <= 19 then (date_trunc('day', now() at time zone 'Europe/Paris') - interval '1 second') at time zone 'Europe/Paris' end);
  end loop;
end \$\$;
SQLJ
[ -n "$LANCER" ] && chown "$U" "$TMP/j.sql"
J_SORTIE=$(fich "$TMP/j.sql"); case "$J_SORTIE" in *ERROR*) echo "MISE EN PLACE J : $J_SORTIE";; esac
J1=$(q "select id from public.meal_photo_analyses where student_id='$EJ' and status='running' order by idempotency_key limit 1")
J2=$(q "select id from public.meal_photo_analyses where student_id='$EJ' and status='running' and id<>'$J1' limit 1")
v "J-01 mise en place : 19 appels émis hier, 2 tentatives d'hier encore running" "19|2" \
  "$(q "select count(*) filter (where appel_emis)||'|'||count(*) filter (where status='running') from public.meal_photo_analyses where student_id='$EJ'")"
v "J-02 marquage AUJOURD'HUI d'une tentative d'hier : accepté (20e d'hier)" "t" "$(q "select public.marquer_appel_emis_serveur('$EJ','$J1')")"
v "J-03 la seconde tentative d'hier : REFUSÉE, hier est plein" "f" "$(q "select public.marquer_appel_emis_serveur('$EJ','$J2')")"
v "J-04 hier compte exactement 20" "20" \
  "$(q "select count(*) from public.meal_photo_analyses where student_id='$EJ' and appel_emis and (created_at at time zone 'Europe/Paris')::date = (now() at time zone 'Europe/Paris')::date - 1")"
v "J-05 aujourd'hui n'a rien reçu d'hier" "0" \
  "$(q "select count(*) from public.meal_photo_analyses where student_id='$EJ' and appel_emis and (created_at at time zone 'Europe/Paris')::date = (now() at time zone 'Europe/Paris')::date")"
# ⚠️ J-06 MODIFIÉE CONSCIEMMENT LE 13/12/2026 : `t` → `f` (idempotence stricte).
v "J-06 un marquage répété ne compte pas deux fois, et n'autorise rien" "f|20" \
  "$(q "select public.marquer_appel_emis_serveur('$EJ','$J1')")|$(q "select count(*) from public.meal_photo_analyses where student_id='$EJ' and appel_emis")"

# ════════════════════════════════════════════════════════════════════════════
# X — LA TENTATIVE INCERTAINE : PLUS D'ABANDON, UNE RÉSOLUTION SERVEUR SUR
#     PREUVE (12/12/2026)
# ════════════════════════════════════════════════════════════════════════════
echo
echo "══ X. TENTATIVE INCERTAINE : L'ÉLÈVE NE LA LIBÈRE PLUS ══"
# ⚠️ Un booléen concaténé en texte s'écrit `true`/`false`, pas `t`/`f` :
# défaut de banc corrigé le 12/12 (six attentes écrites en `t`/`f`).
neuf
EX=$(q "insert into public.students default values returning id")
EY=$(q "insert into public.students default values returning id")
for n in U1 U0 RUN SUC; do eval "M_$n=$(q "insert into public.consumed_meals(student_id,kind) values ('$EX','student') returning id")"; done
M_UY=$(q "insert into public.consumed_meals(student_id,kind) values ('$EY','student') returning id")
ouvrir $EX $M_U1 x1 >/dev/null; U1=$(idde $M_U1)
ouvrir $EX $M_U0 x0 >/dev/null; U0=$(idde $M_U0)
ouvrir $EX $M_RUN xr >/dev/null; RUN=$(idde $M_RUN)
ouvrir $EX $M_SUC xs >/dev/null; SUC=$(idde $M_SUC)
ouvrir $EY $M_UY xy >/dev/null; UY=$(idde $M_UY)
# U1 : appel marqué puis incertain (le cas réel). U0 : incertain sans marquage.
q "select public.marquer_appel_emis_serveur('$EX','$U1')" >/dev/null
q "select public.cloturer_analyse_photo_serveur('$EX','$U1','uncertain',null,null,null,'fournisseur_etat_inconnu')" >/dev/null
q "select public.cloturer_analyse_photo_serveur('$EX','$U0','uncertain',null,null,null,'fournisseur_etat_inconnu')" >/dev/null
q "select public.marquer_appel_emis_serveur('$EX','$SUC')" >/dev/null
q "select public.cloturer_analyse_photo_serveur('$EX','$SUC','succeeded',null,null,'{}'::jsonb,null)" >/dev/null
q "select public.marquer_appel_emis_serveur('$EY','$UY')" >/dev/null
q "select public.cloturer_analyse_photo_serveur('$EY','$UY','uncertain',null,null,null,'fournisseur_delai_depasse')" >/dev/null
v "X-00 mise en place : U1 uncertain marqué, U0 uncertain non marqué" "uncertain|true|uncertain|false" \
  "$(q "select (select status||'|'||appel_emis from public.meal_photo_analyses where id='$U1')||'|'||(select status||'|'||appel_emis from public.meal_photo_analyses where id='$U0')")"
EMIS_X=$(q "select count(*) from public.meal_photo_analyses where student_id='$EX' and appel_emis")
LIGNES_X=$(q "select count(*) from public.meal_photo_analyses where student_id='$EX'")

# L'élève, sous son propre rôle.
v "X-01 l'élève tente d'abandonner son uncertain → la fonction n'existe plus" "oui" \
  "$(contient "$(q "set role authenticated; set seth.eleve='$EX'; select public.abandonner_analyse_incertaine('$U1')")" "does not exist")"
v "X-02 l'élève tente de clôturer son uncertain → refusé" "refusé" \
  "$(refus "$(q "set role authenticated; set seth.eleve='$EX'; select public.cloturer_analyse_photo_serveur('$EX','$U1','failed',null,null,null,'x')")")"
v "X-03 l'élève tente de clôturer l'uncertain d'un autre → refusé" "refusé" \
  "$(refus "$(q "set role authenticated; set seth.eleve='$EX'; select public.cloturer_analyse_photo_serveur('$EY','$UY','failed',null,null,null,'x')")")"
v "X-04 l'élève tente la résolution serveur → refusé" "refusé" \
  "$(refus "$(q "set role authenticated; set seth.eleve='$EX'; select public.resoudre_analyse_incertaine_serveur('$EX','$U0')")")"
v "X-05 l'élève tente une mise à jour directe → refusé" "oui" \
  "$(contient "$(q "set role authenticated; update public.meal_photo_analyses set status='failed' where id='$U1'")" "permission denied for table")"
v "X-06 rien n'a bougé" "uncertain|uncertain|uncertain" \
  "$(q "select string_agg(status, '|' order by array_position(array['$U1','$U0','$UY']::uuid[], id)) from public.meal_photo_analyses where id in ('$U1','$U0','$UY')")"
# Persistance : de nouvelles clés (feuille refermée puis rouverte) n'y changent rien.
v "X-07 trois demandes avec des clés neuves : toujours « incertaine », aucune ligne créée" "incertaine|incertaine|incertaine|$LIGNES_X" \
  "$(ouvrir $EX $M_U1 n1)|$(ouvrir $EX $M_U1 n2)|$(ouvrir $EX $M_U1 n3)|$(q "select count(*) from public.meal_photo_analyses where student_id='$EX'")"

# Le serveur.
v "X-08 résolution d'un uncertain MARQUÉ → refusée" "refusee_appel_emis" "$(q "set role service_role; select public.resoudre_analyse_incertaine_serveur('$EX','$U1')")"
v "X-09 …il reste uncertain, motif d'origine intact" "uncertain|fournisseur_etat_inconnu|true" \
  "$(q "select status||'|'||error_code||'|'||appel_emis from public.meal_photo_analyses where id='$U1'")"
v "X-10 …et le repas N'EST PAS libéré" "incertaine" "$(ouvrir $EX $M_U1 n4)"
v "X-11 résolution d'un uncertain NON marqué → résolue" "resolue_non_emis" "$(q "set role service_role; select public.resoudre_analyse_incertaine_serveur('$EX','$U0')")"
v "X-12 …failed, motif de résolution, appel_emis faux inchangé" "failed|incertaine_resolue_non_emis|false" \
  "$(q "select status||'|'||error_code||'|'||appel_emis from public.meal_photo_analyses where id='$U0'")"
v "X-13 idempotence : second appel → déjà résolue, état inchangé" "deja_resolue|failed|incertaine_resolue_non_emis" \
  "$(q "set role service_role; select public.resoudre_analyse_incertaine_serveur('$EX','$U0')")|$(q "select status||'|'||error_code from public.meal_photo_analyses where id='$U0'")"
v "X-14 une tentative running → état incompatible, inchangée" "etat_incompatible|running" \
  "$(q "set role service_role; select public.resoudre_analyse_incertaine_serveur('$EX','$RUN')")|$(q "select status from public.meal_photo_analyses where id='$RUN'")"
v "X-15 une tentative succeeded → état incompatible, inchangée" "etat_incompatible|succeeded" \
  "$(q "set role service_role; select public.resoudre_analyse_incertaine_serveur('$EX','$SUC')")|$(q "select status from public.meal_photo_analyses where id='$SUC'")"
v "X-16 la tentative d'un autre élève → introuvable, inchangée" "introuvable|uncertain" \
  "$(q "set role service_role; select public.resoudre_analyse_incertaine_serveur('$EX','$UY')")|$(q "select status from public.meal_photo_analyses where id='$UY'")"
v "X-17 identifiants nuls → introuvable" "introuvable|introuvable" \
  "$(q "set role service_role; select public.resoudre_analyse_incertaine_serveur(null,'$U0')")|$(q "set role service_role; select public.resoudre_analyse_incertaine_serveur('$EX',null)")"
v "X-18 compteur technique INCHANGÉ par toutes ces demandes" "$EMIS_X" \
  "$(q "select count(*) from public.meal_photo_analyses where student_id='$EX' and appel_emis")"
v "X-19 aucune ligne d'analyse créée ni supprimée" "$LIGNES_X" "$(q "select count(*) from public.meal_photo_analyses where student_id='$EX'")"
v "X-20 historique : chaque demande journalisée, avec l'état AVANT" \
  "refusee_appel_emis:uncertain:fournisseur_etat_inconnu:true|resolue_non_emis:uncertain:fournisseur_etat_inconnu:false|deja_resolue:failed:incertaine_resolue_non_emis:false|etat_incompatible:running::false|etat_incompatible:succeeded::true" \
  "$(q "select string_agg(verdict||':'||statut_avant||':'||coalesce(code_avant,'')||':'||appel_emis_avant, '|' order by created_at, id) from public.meal_photo_analysis_resolutions where student_id='$EX'")"
v "X-21 « introuvable » n'est pas journalisé (aucune ligne de l'autre élève)" "0" \
  "$(q "select count(*) from public.meal_photo_analysis_resolutions where student_id='$EY'")"
v "X-22 le repas résolu sur preuve est libéré : nouvelle tentative possible" "ouverte" "$(ouvrir $EX $M_U0 n5)"
for priv in select insert update delete truncate; do
  v "X-23 authenticated n'a pas $priv sur le journal" "f" "$(q "select has_table_privilege('authenticated','public.meal_photo_analysis_resolutions','$priv')")"
  v "X-23 anon n'a pas $priv sur le journal" "f" "$(q "select has_table_privilege('anon','public.meal_photo_analysis_resolutions','$priv')")"
done
v "X-24 l'élève ne lit pas le journal (exécution)" "oui" \
  "$(contient "$(q "set role authenticated; select count(*) from public.meal_photo_analysis_resolutions")" "permission denied")"
v "X-25 RLS active sur le journal" "t" "$(q "select relrowsecurity from pg_class where relname='meal_photo_analysis_resolutions'")"

# Concurrence : deux résolutions simultanées de la même tentative.
CONC_OK=0; CONC_N=${REPS_RESOLUTION:-100}
for n in $(seq 1 "$CONC_N"); do
  EZ=$(q "insert into public.students default values returning id")
  MZ=$(q "insert into public.consumed_meals(student_id,kind) values ('$EZ','student') returning id")
  ouvrir $EZ $MZ z$n >/dev/null; UZ=$(idde $MZ)
  q "select public.cloturer_analyse_photo_serveur('$EZ','$UZ','uncertain',null,null,null,'fournisseur_etat_inconnu')" >/dev/null
  printf "select public.resoudre_analyse_incertaine_serveur('%s','%s');\n" "$EZ" "$UZ" > "$TMP/xr.sql"
  [ -n "$LANCER" ] && chown "$U" "$TMP/xr.sql"
  ( fich "$TMP/xr.sql" > "$TMP/xr1" 2>&1 ) & ( fich "$TMP/xr.sql" > "$TMP/xr2" 2>&1 ) & wait
  verdicts=$(cat "$TMP/xr1" "$TMP/xr2" | sort | paste -sd'|' -)
  journal=$(q "select count(*) from public.meal_photo_analysis_resolutions where analysis_id='$UZ'")
  [ "$verdicts" = "deja_resolue|resolue_non_emis" ] && [ "$journal" = "2" ] && CONC_OK=$((CONC_OK+1))
done
v "X-26 $CONC_N paires de résolutions simultanées : exactement une résolution, une « déjà résolue », deux entrées au journal" "$CONC_N" "$CONC_OK"

# ════════════════════════════════════════════════════════════════════════════
# Y — RÉSERVES R-1 ET R-3 DE L'AUDIT INDÉPENDANT FINAL (migration 20261213)
# ════════════════════════════════════════════════════════════════════════════
echo
echo "══ Y. REFUS DU MODÈLE CONSERVÉ, DROITS DU JOURNAL (MIGRATION 7) ══"
neuf
EW=$(q "insert into public.students default values returning id")
for n in RF RFX FR INC TXT LIB; do eval "W_$n=$(q "insert into public.consumed_meals(student_id,kind) values ('$EW','student') returning id")"; done
# ⚠️ AUCUN GUILLEMET DOUBLE DANS LE SQL : `run` le passe à `su -c "…"`.
DETAILS="jsonb_build_object('type','refusal','category','bio','explanation','non')"
cl8() { q "select public.cloturer_analyse_photo_serveur('$EW','$1','$2',null,jsonb_build_object('input_tokens',1800,'output_tokens',0),null,'$3',$4)"; }

v "Y-01 colonne details_refus : jsonb, facultative" "jsonb|YES" \
  "$(q "select data_type||'|'||is_nullable from information_schema.columns where table_name='meal_photo_analyses' and column_name='details_refus'")"
v "Y-02 l'ancienne clôture à sept paramètres n'existe plus" "" \
  "$(q "select to_regprocedure('public.cloturer_analyse_photo_serveur(uuid,uuid,text,text,jsonb,jsonb,text)')")"
SIG8="public.cloturer_analyse_photo_serveur(uuid,uuid,text,text,jsonb,jsonb,text,jsonb)"
v "Y-03 la clôture à huit paramètres existe, une seule surcharge" "1|1" \
  "$(q "select count(*) from pg_proc where oid = to_regprocedure('$SIG8')")|$(q "select count(*) from pg_proc where proname='cloturer_analyse_photo_serveur'")"
v "Y-04 droits : anon f, authenticated f, service_role t" "f|f|t" \
  "$(q "select has_function_privilege('anon','$SIG8','execute')")|$(q "select has_function_privilege('authenticated','$SIG8','execute')")|$(q "select has_function_privilege('service_role','$SIG8','execute')")"
v "Y-05 security definer, search_path figé" "t|search_path=public, pg_temp" \
  "$(q "select prosecdef from pg_proc where oid = to_regprocedure('$SIG8')")|$(q "select array_to_string(proconfig, ',') from pg_proc where oid = to_regprocedure('$SIG8')")"
v "Y-06 l'élève ne peut pas l'exécuter (exécution)" "refusé" \
  "$(refus "$(q "set role authenticated; set seth.eleve='$EW'; select public.cloturer_analyse_photo_serveur('$EW','00000000-0000-0000-0000-000000000000','failed',null,null,null,'x',null)")")"

# Le refus du modèle : ouvert, marqué, puis clos en uncertain / modele_refus.
ouvrir $EW $W_RF y1 >/dev/null; RF=$(idde $W_RF)
q "select public.marquer_appel_emis_serveur('$EW','$RF')" >/dev/null
EMIS_AVANT=$(q "select count(*) from public.meal_photo_analyses where student_id='$EW' and appel_emis")
v "Y-07 clôture uncertain / modele_refus avec stop_details" "t" "$(cl8 $RF uncertain modele_refus "$DETAILS")"
v "Y-08 stop_details et usage conservés tels quels" "bio|non|1800" \
  "$(q "select details_refus->>'category'||'|'||(details_refus->>'explanation')||'|'||(usage->>'input_tokens') from public.meal_photo_analyses where id='$RF'")"
v "Y-09 statut uncertain, appel_emis intact" "uncertain|modele_refus|true" \
  "$(q "select status||'|'||error_code||'|'||appel_emis from public.meal_photo_analyses where id='$RF'")"
v "Y-10 le plafond technique n'a pas bougé (la tentative était déjà comptée)" "$EMIS_AVANT" \
  "$(q "select count(*) from public.meal_photo_analyses where student_id='$EW' and appel_emis")"
v "Y-11 le repas N'EST PAS libéré : une nouvelle clé rend « incertaine »" "incertaine" "$(ouvrir $EW $W_RF y2)"
v "Y-12 la résolution serveur est refusée (appel marqué), rien ne change" "refusee_appel_emis|uncertain|modele_refus" \
  "$(q "set role service_role; select public.resoudre_analyse_incertaine_serveur('$EW','$RF')")|$(q "select status||'|'||error_code from public.meal_photo_analyses where id='$RF'")"
v "Y-13 quota commercial : un AUTRE repas reste analysable (uncertain n'y compte pas)" "ouverte" "$(ouvrir $EW $W_LIB y3)"

# details_refus n'est écrit QUE pour uncertain + modele_refus, et que si c'est un objet.
ouvrir $EW $W_FR y4 >/dev/null; FR=$(idde $W_FR)
v "Y-14 failed / fournisseur_refus avec des détails → clos, détails ignorés" "t|" \
  "$(cl8 $FR failed fournisseur_refus "$DETAILS")|$(q "select coalesce(details_refus::text,'') from public.meal_photo_analyses where id='$FR'")"
ouvrir $EW $W_INC y5 >/dev/null; INC=$(idde $W_INC)
v "Y-15 uncertain / fournisseur_etat_inconnu avec des détails → clos, détails ignorés" "t|" \
  "$(cl8 $INC uncertain fournisseur_etat_inconnu "$DETAILS")|$(q "select coalesce(details_refus::text,'') from public.meal_photo_analyses where id='$INC'")"
ouvrir $EW $W_TXT y6 >/dev/null; TXT=$(idde $W_TXT)
v "Y-16 modele_refus avec un détail NON objet → clos quand même, détail ignoré" "t|" \
  "$(cl8 $TXT uncertain modele_refus "to_jsonb('texte'::text)")|$(q "select coalesce(details_refus::text,'') from public.meal_photo_analyses where id='$TXT'")"
v "Y-17 la contrainte refuse un details_refus non objet écrit directement" "oui" \
  "$(contient "$(q "update public.meal_photo_analyses set details_refus='[1]'::jsonb where id='$RF'")" "meal_photo_analyses_details_refus_objet")"
ouvrir $EW $W_RFX y7 >/dev/null; RFX=$(idde $W_RFX)
v "Y-18 modele_refus sans détails (stop_details absent) → clos, null" "t|" \
  "$(cl8 $RFX uncertain modele_refus null)|$(q "select coalesce(details_refus::text,'') from public.meal_photo_analyses where id='$RFX'")"

# R-3 — les droits du journal, puis leurs limites. Comme Supabase : service_role BYPASSRLS.
q "alter role service_role bypassrls" >/dev/null
for priv in select; do
  v "Y-19 service_role a $priv sur le journal" "t" "$(q "select has_table_privilege('service_role','public.meal_photo_analysis_resolutions','$priv')")"
done
for priv in insert update delete truncate references trigger; do
  v "Y-19 service_role n'a PAS $priv sur le journal" "f" "$(q "select has_table_privilege('service_role','public.meal_photo_analysis_resolutions','$priv')")"
done
JOUR_W=$(q "select count(*) from public.meal_photo_analysis_resolutions where analysis_id='$RF'")
v "Y-20 service_role lit le journal (exécution)" "$JOUR_W" \
  "$(q "set role service_role; select count(*) from public.meal_photo_analysis_resolutions where analysis_id='$RF'")"
v "Y-21 service_role ne modifie pas une ligne du journal (exécution)" "oui" \
  "$(contient "$(q "set role service_role; update public.meal_photo_analysis_resolutions set verdict='resolue_non_emis'")" "permission denied")"
v "Y-22 service_role ne supprime pas une ligne du journal (exécution)" "oui" \
  "$(contient "$(q "set role service_role; delete from public.meal_photo_analysis_resolutions")" "permission denied")"
v "Y-23 service_role ne vide pas le journal (exécution)" "oui" \
  "$(contient "$(q "set role service_role; truncate public.meal_photo_analysis_resolutions")" "permission denied")"
v "Y-24 service_role n'insère pas de ligne forgée (exécution)" "oui" \
  "$(contient "$(q "set role service_role; insert into public.meal_photo_analysis_resolutions(analysis_id,student_id,verdict,statut_avant,appel_emis_avant) values ('$RF','$EW','resolue_non_emis','uncertain',false)")" "permission denied")"
v "Y-25 la résolution serveur journalise toujours (security definer)" "$((JOUR_W+1))" \
  "$(q "set role service_role; select public.resoudre_analyse_incertaine_serveur('$EW','$RF')" >/dev/null; q "select count(*) from public.meal_photo_analysis_resolutions where analysis_id='$RF'")"
v "Y-26 commentaire de table : NON IMMUABLE, plus « append-only » comme promesse" "oui|non" \
  "$(q "select obj_description('public.meal_photo_analysis_resolutions'::regclass)" | grep -q "NON IMMUABLE" && echo oui || echo non)|$(q "select obj_description('public.meal_photo_analysis_resolutions'::regclass)" | grep -q "journal append-only" && echo oui || echo non)"
# ⚠️ LIMITES MESURÉES, PAS CORRIGÉES — elles sont écrites dans le commentaire de table.
v "Y-27 LIMITE : le propriétaire de la table modifie encore le journal" "1" \
  "$(q "with m as (update public.meal_photo_analysis_resolutions set verdict=verdict where id=(select id from public.meal_photo_analysis_resolutions where analysis_id='$RF' limit 1) returning 1) select count(*) from m")"
v "Y-28 LIMITE : service_role supprime la tentative, et la cascade efface son journal" "0" \
  "$(q "set role service_role; delete from public.meal_photo_analyses where id='$RF'" >/dev/null; q "select count(*) from public.meal_photo_analysis_resolutions where analysis_id='$RF'")"
q "alter role service_role nobypassrls" >/dev/null

# ════════════════════════════════════════════════════════════════════════════
# Z — REGISTRE DES QUOTAS (migration 20261214090000, R-COMPTEUR, 13/12/2026)
# ════════════════════════════════════════════════════════════════════════════
echo
echo "══ Z. REGISTRE DES QUOTAS : AUCUNE SUPPRESSION NE RESTITUE UN DROIT ══"
neuf
# ⚠️ DOUBLURE FIDÈLE : corps de `supprimer_repas_eleve` copié à l'identique de
# supabase/migrations/20260901090000_consumed_meals.sql (RPC existante, élève).
cat > "$TMP/z-suppr.sql" <<'SQLZ'
create or replace function public.supprimer_repas_eleve(p_consumed_meal_id uuid)
returns void language plpgsql security definer set search_path = public as $fn$
declare v_touche int;
begin
  delete from public.consumed_meals
   where id = p_consumed_meal_id
     and student_id = public.current_student_id()
     and kind = 'student';
  get diagnostics v_touche = row_count;
  if v_touche = 0 then
    raise exception 'REPAS_NON_SUPPRIMABLE' using errcode = '42501';
  end if;
end;
$fn$;
revoke all on function public.supprimer_repas_eleve(uuid) from public;
revoke execute on function public.supprimer_repas_eleve(uuid) from anon;
grant execute on function public.supprimer_repas_eleve(uuid) to authenticated, service_role;
SQLZ
[ -n "$LANCER" ] && chown "$U" "$TMP/z-suppr.sql"
fich "$TMP/z-suppr.sql" >/dev/null
REG=public.meal_photo_quota_consumptions
za() { # $1 élève, $2 statut final, $3 code ; nouveau repas libre, ouverture, marquage, clôture
  local R A v m
  R=$(q "insert into public.consumed_meals(student_id,kind) values ('$1','student') returning id")
  v=$(ouvrir "$1" "$R" "z-$R")
  if [ "$v" != "ouverte" ]; then echo "$v|-|$R|-"; return; fi
  A=$(idde "$R")
  m=$(q "select public.marquer_appel_emis_serveur('$1','$A')")
  if [ "$2" = succeeded ]; then
    q "select public.cloturer_analyse_photo_serveur('$1','$A','succeeded',null,null,'{}'::jsonb,null,null)" >/dev/null
  else
    q "select public.cloturer_analyse_photo_serveur('$1','$A','$2',null,null,null,'$3',null)" >/dev/null
  fi
  echo "$v|$m|$R|$A"
}
supprimer() { q "set role authenticated; set seth.eleve='$1'; select public.supprimer_repas_eleve('$2')"; }
tech() { q "select count(*) from $REG where student_id='$1' and quota='technique'"; }
comm() { q "select count(*) from $REG where student_id='$1' and quota='commercial'"; }
nouveau_repas() { q "insert into public.consumed_meals(student_id,kind) values ('$1','student') returning id"; }
repas_de() { q "select string_agg(consumed_meal_id::text, ' ') from (select consumed_meal_id from public.meal_photo_analyses where student_id='$1' $2 limit $3) t"; }

# Z-01 à Z-04 : structure et droits
v "Z-01 une seule clé étrangère, vers students (aucune vers consumed_meals ni meal_photo_analyses)" "students" \
  "$(q "select string_agg(confrelid::regclass::text, ',') from pg_constraint where conrelid='$REG'::regclass and contype='f'")"
v "Z-01 b unicité (tentative, quota), contrôle des quotas, RLS active" "1|1|t" \
  "$(q "select count(*) from pg_constraint where conrelid='$REG'::regclass and contype='u'")|$(q "select count(*) from pg_constraint where conrelid='$REG'::regclass and contype='c' and pg_get_constraintdef(oid) like '%commercial%technique%'")|$(q "select relrowsecurity from pg_class where oid='$REG'::regclass")"
for r in anon authenticated service_role; do
  v "Z-02 privilèges de $r sur le registre" "$( [ $r = service_role ] && echo select || echo '(aucun)')" \
    "$(q "select coalesce(string_agg(p, ','),'(aucun)') from unnest(array['select','insert','update','delete','truncate','references','trigger']) p where has_table_privilege('$r','$REG',p)")"
done
v "Z-03 l'élève ne lit pas le registre (exécution)" "oui" "$(contient "$(q "set role authenticated; select count(*) from $REG")" "permission denied")"
for ordre in "insert into $REG(student_id,analysis_id,quota,jour) values (gen_random_uuid(),gen_random_uuid(),'technique',current_date)" "update $REG set jour = jour" "delete from $REG" "truncate $REG"; do
  v "Z-03 service_role refusé : ${ordre%% *}" "oui" "$(contient "$(q "set role service_role; $ordre")" "permission denied")"
  v "Z-03 élève refusé : ${ordre%% *}" "oui" "$(contient "$(q "set role authenticated; $ordre")" "permission denied")"
done
for fn in "_quota_technique_consomme(uuid,date)" "_quota_commercial_occupe(uuid,date)"; do
  v "Z-04 $fn : ni anon, ni authenticated, ni service_role" "f|f|f" \
    "$(q "select has_function_privilege('anon','public.$fn','execute')")|$(q "select has_function_privilege('authenticated','public.$fn','execute')")|$(q "select has_function_privilege('service_role','public.$fn','execute')")"
done

# Z-05 TEST 1 : 20 appels techniques, suppressions de repas, le 21e reste refusé
E1=$(q "insert into public.students default values returning id")
for i in $(seq 1 20); do za "$E1" failed fournisseur_refus >/dev/null; done
v "Z-05 20 appels techniques inscrits" "20" "$(tech $E1)"
v "Z-05 b la 21e demande est refusée" "plafond_technique_atteint" "$(ouvrir $E1 "$(nouveau_repas $E1)" z21)"
for R in $(repas_de "$E1" "and appel_emis" 6); do supprimer "$E1" "$R" >/dev/null; done
v "Z-05 c six repas supprimés par l'élève : leurs tentatives ont disparu" "14" "$(q "select count(*) from public.meal_photo_analyses where student_id='$E1'")"
v "Z-05 d …le registre, lui, est intact" "20" "$(tech $E1)"
v "Z-05 e la 21e demande RESTE refusée" "plafond_technique_atteint" "$(ouvrir $E1 "$(nouveau_repas $E1)" z21b)"
E1B=$(q "insert into public.students default values returning id")
for i in $(seq 1 19); do za "$E1B" failed fournisseur_refus >/dev/null; done
RX=$(nouveau_repas $E1B); ouvrir $E1B $RX zx >/dev/null; X=$(idde $RX)
za "$E1B" failed fournisseur_refus >/dev/null
for R in $(repas_de "$E1B" "and appel_emis" 6); do supprimer "$E1B" "$R" >/dev/null; done
v "Z-05 f tentative ouverte avant le 20e appel, 6 repas supprimés ensuite : marquage REFUSÉ" "f|20" \
  "$(q "select public.marquer_appel_emis_serveur('$E1B','$X')")|$(tech $E1B)"

# Z-06 TEST 2 : 10 analyses réussies, suppression des repas, la 11e reste refusée
E2=$(q "insert into public.students default values returning id")
for i in $(seq 1 10); do za "$E2" succeeded >/dev/null; done
v "Z-06 10 consommations commerciales inscrites" "10" "$(comm $E2)"
v "Z-06 b la 11e est refusée" "plafond_atteint" "$(ouvrir $E2 "$(nouveau_repas $E2)" z11)"
for R in $(repas_de "$E2" "and status='succeeded'" 10); do supprimer "$E2" "$R" >/dev/null; done
v "Z-06 c les dix repas sont supprimés, aucune tentative ne reste" "0" "$(q "select count(*) from public.meal_photo_analyses where student_id='$E2'")"
v "Z-06 d la 11e RESTE refusée, le registre garde 10" "plafond_atteint|10" "$(ouvrir $E2 "$(nouveau_repas $E2)" z11b)|$(comm $E2)"

# Z-07 TEST 3 : une incertaine compte techniquement, pas commercialement
E3=$(q "insert into public.students default values returning id")
za "$E3" uncertain fournisseur_etat_inconnu >/dev/null
v "Z-07 incertaine : technique 1, commercial 0" "1|0" "$(tech $E3)|$(comm $E3)"
for i in $(seq 1 9); do za "$E3" succeeded >/dev/null; done
v "Z-07 b 9 réussies + 1 incertaine : la 10e analyse commerciale reste ouvrable" "ouverte" "$(ouvrir $E3 "$(nouveau_repas $E3)" z10)"

# Z-08 TEST 4 : un échec certain AVANT l'envoi ne consomme aucun appel technique
E4=$(q "insert into public.students default values returning id")
for code in appel_non_emis configuration_absente; do
  R=$(nouveau_repas $E4); ouvrir $E4 $R "z-$code" >/dev/null; A=$(idde $R)
  q "select public.cloturer_analyse_photo_serveur('$E4','$A','failed',null,null,null,'$code',null)" >/dev/null
done
v "Z-08 deux échecs avant envoi : technique 0, commercial 0, aucun appel_emis" "0|0|0" \
  "$(tech $E4)|$(comm $E4)|$(q "select count(*) from public.meal_photo_analyses where student_id='$E4' and appel_emis")"

# Z-09 TEST 5 : double marquage séquentiel
E5=$(q "insert into public.students default values returning id"); R=$(nouveau_repas $E5); ouvrir $E5 $R z5 >/dev/null; A5=$(idde $R)
v "Z-09 premier marquage : t ; second : f ; registre 1 ; appel_emis vrai" "t|f|1|true" \
  "$(q "select public.marquer_appel_emis_serveur('$E5','$A5')")|$(q "select public.marquer_appel_emis_serveur('$E5','$A5')")|$(tech $E5)|$(q "select appel_emis::text from public.meal_photo_analyses where id='$A5'")"

# Z-10 TEST 5 : double marquage concurrent
Z_N=${REPS_REGISTRE:-100}; bad=0
for n in $(seq 1 "$Z_N"); do
  EZ=$(q "insert into public.students default values returning id"); R=$(nouveau_repas $EZ); ouvrir $EZ $R "c$n" >/dev/null; AZ=$(idde $R)
  printf "select public.marquer_appel_emis_serveur('%s','%s');\n" "$EZ" "$AZ" > "$TMP/zm.sql"; [ -n "$LANCER" ] && chown "$U" "$TMP/zm.sql"
  ( fich "$TMP/zm.sql" > "$TMP/zm1" 2>&1 ) & ( fich "$TMP/zm.sql" > "$TMP/zm2" 2>&1 ) & wait
  r="$(cat "$TMP/zm1" "$TMP/zm2" | sort | paste -sd'|' -)|$(tech $EZ)"
  [ "$r" = "f|t|1" ] || { bad=$((bad+1)); [ $bad -le 3 ] && echo "    essai $n : $r"; }
done
v "Z-10 $Z_N doubles marquages concurrents : exactement UNE autorisation, une inscription" "0" "$bad"

# Z-11 TEST 6 : suppressions de repas PENDANT des marquages concurrents (19 consommés)
bad=0
for n in $(seq 1 "$Z_N"); do
  EZ=$(q "insert into public.students default values returning id")
  cat > "$TMP/z19.sql" <<SQLP
do \$\$ declare v uuid; a uuid; begin
  for i in 1..19 loop
    insert into public.consumed_meals(student_id,kind) values ('$EZ','student') returning id into v;
    insert into public.meal_photo_analyses(student_id,consumed_meal_id,idempotency_key,status,appel_emis,error_code,finished_at)
      values ('$EZ', v, 'p'||i, 'failed', true, 'fournisseur_refus', now()) returning id into a;
    insert into public.meal_photo_quota_consumptions(student_id,analysis_id,quota,jour)
      values ('$EZ', a, 'technique', (now() at time zone 'Europe/Paris')::date);
  end loop; end \$\$;
SQLP
  [ -n "$LANCER" ] && chown "$U" "$TMP/z19.sql"; fich "$TMP/z19.sql" >/dev/null
  RA=$(nouveau_repas $EZ); ouvrir $EZ $RA "a$n" >/dev/null; AA=$(idde $RA)
  RB=$(nouveau_repas $EZ); ouvrir $EZ $RB "b$n" >/dev/null; AB=$(idde $RB)
  set -- $(repas_de "$EZ" "and appel_emis" 2)
  printf "select public.marquer_appel_emis_serveur('%s','%s');\n" "$EZ" "$AA" > "$TMP/z1.sql"
  printf "select public.marquer_appel_emis_serveur('%s','%s');\n" "$EZ" "$AB" > "$TMP/z2.sql"
  printf "set role authenticated;\nset seth.eleve='%s';\nselect public.supprimer_repas_eleve('%s');\n" "$EZ" "$1" > "$TMP/z3.sql"
  printf "set role authenticated;\nset seth.eleve='%s';\nselect public.supprimer_repas_eleve('%s');\n" "$EZ" "$RA" > "$TMP/z4.sql"
  for i in 1 2 3 4; do [ -n "$LANCER" ] && chown "$U" "$TMP/z$i.sql"; ( fich "$TMP/z$i.sql" > "$TMP/zo$i" 2>&1 ) & done; wait
  autorises=$(cat "$TMP/zo1" "$TMP/zo2" | grep -c '^t$'); t=$(tech $EZ)
  [ "$autorises" -le 1 ] && [ "$t" = "$((19 + autorises))" ] && [ "$t" -le 20 ] || { bad=$((bad+1)); [ $bad -le 3 ] && echo "    essai $n : $autorises autorisé(s), registre $t"; }
done
v "Z-11 $Z_N essais : 2 marquages + 2 suppressions de repas simultanés à 19/20 — au plus 1 autorisation, registre = 19 + autorisations ≤ 20" "0" "$bad"

# Z-12 commercial : clôture en succès, suppressions et nouvelle demande simultanées (9 réussies)
bad=0; Z_NC=$(( Z_N / 2 ))
for n in $(seq 1 "$Z_NC"); do
  EZ=$(q "insert into public.students default values returning id")
  cat > "$TMP/z9.sql" <<SQLP
do \$\$ declare v uuid; a uuid; begin
  for i in 1..9 loop
    insert into public.consumed_meals(student_id,kind) values ('$EZ','student') returning id into v;
    insert into public.meal_photo_analyses(student_id,consumed_meal_id,idempotency_key,status,appel_emis,result,finished_at)
      values ('$EZ', v, 'p'||i, 'succeeded', true, '{}'::jsonb, now()) returning id into a;
    insert into public.meal_photo_quota_consumptions(student_id,analysis_id,quota,jour)
      values ('$EZ', a, 'commercial', (now() at time zone 'Europe/Paris')::date);
  end loop; end \$\$;
SQLP
  [ -n "$LANCER" ] && chown "$U" "$TMP/z9.sql"; fich "$TMP/z9.sql" >/dev/null
  RA=$(nouveau_repas $EZ); ouvrir $EZ $RA "a$n" >/dev/null; AA=$(idde $RA)
  q "select public.marquer_appel_emis_serveur('$EZ','$AA')" >/dev/null
  RN=$(nouveau_repas $EZ); set -- $(repas_de "$EZ" "and status='succeeded'" 1)
  printf "select public.cloturer_analyse_photo_serveur('%s','%s','succeeded',null,null,'{}'::jsonb,null,null);\n" "$EZ" "$AA" > "$TMP/z1.sql"
  printf "set role authenticated;\nset seth.eleve='%s';\nselect public.supprimer_repas_eleve('%s');\n" "$EZ" "$RA" > "$TMP/z2.sql"
  printf "set role authenticated;\nset seth.eleve='%s';\nselect public.supprimer_repas_eleve('%s');\n" "$EZ" "$1" > "$TMP/z3.sql"
  printf "set seth.eleve='%s';\nselect code from public.ouvrir_analyse_photo('%s','n%s');\n" "$EZ" "$RN" "$n" > "$TMP/z4.sql"
  for i in 1 2 3 4; do [ -n "$LANCER" ] && chown "$U" "$TMP/z$i.sql"; ( fich "$TMP/z$i.sql" > "$TMP/zo$i" 2>&1 ) & done; wait
  c=$(comm $EZ); run_=$(q "select count(*) from public.meal_photo_analyses where student_id='$EZ' and status='running'")
  [ "$c" -le 10 ] && [ "$((c + run_))" -le 10 ] || { bad=$((bad+1)); [ $bad -le 3 ] && echo "    essai $n : commercial $c, en cours $run_"; }
done
v "Z-12 $Z_NC essais : succès + 2 suppressions + nouvelle demande simultanés à 9/10 — jamais plus de 10 droits" "0" "$bad"

# Z-13 TEST 9 : aucune issue d'appel ne contourne le plafond technique
E8=$(q "insert into public.students default values returning id")
i=0
for issue in failed:fournisseur_refus failed:fournisseur_cadence uncertain:fournisseur_delai_depasse uncertain:fournisseur_etat_inconnu uncertain:modele_refus uncertain:fournisseur_indisponible uncertain:reponse_illisible uncertain:reponse_non_conforme uncertain:reponse_interrompue succeeded:-; do
  for k in 1 2; do i=$((i+1)); za "$E8" "${issue%%:*}" "${issue##*:}" >/dev/null; done
done
v "Z-13 vingt appels aux dix issues possibles : 20 inscrits" "20" "$(tech $E8)"
for R in $(repas_de "$E8" "and status='failed'" 4); do supprimer "$E8" "$R" >/dev/null; done
v "Z-13 b repas des refus 4xx supprimés : la 21e demande reste refusée" "plafond_technique_atteint|20" "$(ouvrir $E8 "$(nouveau_repas $E8)" z21)|$(tech $E8)"

# Z-14 reprise et résolution ne touchent pas le registre ; double clôture
E9=$(q "insert into public.students default values returning id")
R=$(nouveau_repas $E9); ouvrir $E9 $R zo >/dev/null; AO=$(idde $R)
q "select public.marquer_appel_emis_serveur('$E9','$AO')" >/dev/null
q "update public.meal_photo_analyses set created_at = now() - interval '6 minutes' where id='$AO'" >/dev/null
q "select public.reprendre_analyses_orphelines_serveur('$E9')" >/dev/null
v "Z-14 orpheline marquée reprise : uncertain, technique 1, commercial 0" "uncertain|1|0" \
  "$(q "select status from public.meal_photo_analyses where id='$AO'")|$(tech $E9)|$(comm $E9)"
R=$(nouveau_repas $E9); ouvrir $E9 $R zu >/dev/null; AU=$(idde $R)
q "select public.cloturer_analyse_photo_serveur('$E9','$AU','uncertain',null,null,null,'fournisseur_etat_inconnu',null)" >/dev/null
v "Z-14 b résolution d'une incertaine non marquée : registre inchangé" "resolue_non_emis|1|0" \
  "$(q "set role service_role; select public.resoudre_analyse_incertaine_serveur('$E9','$AU')")|$(tech $E9)|$(comm $E9)"
R=$(nouveau_repas $E9); ouvrir $E9 $R zs >/dev/null; AS=$(idde $R); q "select public.marquer_appel_emis_serveur('$E9','$AS')" >/dev/null
v "Z-15 double clôture en succès : t puis f, une seule consommation commerciale" "t|f|1" \
  "$(q "select public.cloturer_analyse_photo_serveur('$E9','$AS','succeeded',null,null,'{}'::jsonb,null,null)")|$(q "select public.cloturer_analyse_photo_serveur('$E9','$AS','succeeded',null,null,'{}'::jsonb,null,null)")|$(comm $E9)"
v "Z-15 b le jour inscrit est celui de la tentative (Europe/Paris)" "t" \
  "$(q "select bool_and(c.jour = (a.created_at at time zone 'Europe/Paris')::date) from $REG c join public.meal_photo_analyses a on a.id = c.analysis_id where c.student_id='$E9'")"

# Z-16 LIMITE : l'effacement d'un élève emporte son registre (obligation d'effacement)
v "Z-16 LIMITE : suppression de l'élève E2 → registre vidé" "0" "$(q "delete from public.students where id='$E2'" >/dev/null; comm $E2)"

# Z-17 details_refus hors de portée d'authenticated
E10=$(q "insert into public.students default values returning id"); R=$(nouveau_repas $E10); ouvrir $E10 $R zd >/dev/null; AD=$(idde $R)
q "select public.marquer_appel_emis_serveur('$E10','$AD')" >/dev/null
q "select public.cloturer_analyse_photo_serveur('$E10','$AD','uncertain',null,null,null,'modele_refus',jsonb_build_object('type','refusal','category','bio','explanation','x'))" >/dev/null
v "Z-17 authenticated n'a pas SELECT sur details_refus, l'a sur status" "f|t" \
  "$(q "select has_column_privilege('authenticated','public.meal_photo_analyses','details_refus','select')")|$(q "select has_column_privilege('authenticated','public.meal_photo_analyses','status','select')")"
v "Z-17 b l'élève lit ses colonnes autorisées (exécution, RLS appliquée)" "1" \
  "$(q "set role authenticated; set seth.eleve='$E10'; select count(*) from (select id, status, error_code, appel_emis from public.meal_photo_analyses) t")"
v "Z-17 c l'élève ne lit pas details_refus (exécution)" "oui" \
  "$(contient "$(q "set role authenticated; set seth.eleve='$E10'; select details_refus from public.meal_photo_analyses")" "permission denied")"
v "Z-17 d le serveur conserve l'information" "bio" "$(q "select details_refus->>'category' from public.meal_photo_analyses where id='$AD'")"
v "Z-17 e aucune colonne de meal_photo_analyses n'est modifiable par authenticated" "0" \
  "$(q "select count(*) from information_schema.column_privileges where table_name='meal_photo_analyses' and grantee='authenticated' and privilege_type<>'SELECT'")"

echo
printf '\n%s réussi(s), %s échec(s).\n' "$ok" "$ko"
[ "$ko" -gt 0 ] && exit 1 || exit 0
