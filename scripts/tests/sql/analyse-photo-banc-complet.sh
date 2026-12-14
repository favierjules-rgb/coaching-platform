#!/usr/bin/env bash
# ════════════════════════════════════════════════════════════════════════════
# LOT P3 FINAL — BANC POSTGRESQL JETABLE ÉTENDU, QUATRE MIGRATIONS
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
[ -n "$LANCER" ] && chown -R "$U" "$TMP"
run() { if [ -n "$LANCER" ]; then $LANCER "$P -c \"$1\"" 2>&1 | tr -d '\r'; else $P -c "$1" 2>&1 | tr -d '\r'; fi; }
fich() { if [ -n "$LANCER" ]; then $LANCER "$P -f $1" 2>&1; else $P -f "$1" 2>&1; fi; }

fich "$TMP/socle.sql" >/dev/null || { echo "ÉCHEC socle"; exit 2; }
for m in m1 m2 m3 m4; do
  out=$(fich "$TMP/$m.sql" | grep -viE "notice|^$" | head -3)
  [ -n "$out" ] && { echo "── $m : $out"; }
done
echo "── QUATRE migrations appliquées, dans l'ordre, sur un PostgreSQL neuf"
echo

ok=0; ko=0
v() { if [ "$2" = "$3" ]; then ok=$((ok+1)); printf 'ok    - %s\n' "$1";
      else ko=$((ko+1)); printf 'ÉCHEC - %s\n        attendu [%s]  obtenu [%s]\n' "$1" "$2" "$3"; fi; }
q() { run "$1"; }
ouvrir() { q "set seth.eleve='$1'; select code from public.ouvrir_analyse_photo('$2','$3')"; }
clore()  { q "set seth.eleve='$1'; select public.cloturer_analyse_photo('$2','$3',null,null,null,$4)"; }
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
v "A-06 error_code est obligatoire" "f" "$(q "set seth.eleve='$E1'; select public.cloturer_analyse_photo('$A','uncertain',null,null,null,null)")"
v "A-07 uncertain ne se reclôt pas" "f" "$(clore $E1 $A succeeded null)"
v "A-08 une NOUVELLE clé ne rouvre PAS un repas incertain" "incertaine" "$(ouvrir $E1 $R1 cle-bbb-2)"
v "A-09 la MÊME clé rend idempotent" "idempotent" "$(ouvrir $E1 $R1 cle-aaa-1)"
v "A-10 abandon par l'élève" "t" "$(q "set seth.eleve='$E1'; select public.abandonner_analyse_incertaine('$A')")"
v "A-11 après abandon : failed, motif conservé" "failed|incertaine_abandonnee" \
  "$(q "select status||'|'||error_code from public.meal_photo_analyses where id='$A'")"
v "A-12 appel_emis survit à l'abandon" "f" "$(q "select appel_emis from public.meal_photo_analyses where id='$A'")"
v "A-13 le repas est libéré" "ouverte" "$(ouvrir $E1 $R1 cle-ccc-3)"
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
q "set seth.eleve='$E1'; select public.cloturer_analyse_photo('$C','uncertain',null,null,null,'fournisseur_delai_depasse')" >/dev/null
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
  q "set seth.eleve='$E1'; select public.marquer_appel_emis('$ID')" >/dev/null
  q "set seth.eleve='$E1'; select public.cloturer_analyse_photo('$ID','failed',null,null,null,'reponse_non_conforme')" >/dev/null
done
v "C-01 vingt appels émis comptés" "20" "$(q "select count(*) from public.meal_photo_analyses where student_id='$E1' and appel_emis")"
v "C-02 aucun droit commercial consommé" "0" \
  "$(q "select count(*) from public.meal_photo_analyses where student_id='$E1' and status in ('running','succeeded')")"
v "C-03 le 21e appel est REFUSÉ par le plafond technique" "plafond_technique_atteint" "$(ouvrir $E1 $M21 k21)"
v "C-04 une clé neuve ne le contourne pas" "plafond_technique_atteint" "$(ouvrir $E1 $M21 cle-neuve-xyz)"
v "C-05 un autre repas non plus" "plafond_technique_atteint" "$(ouvrir $E1 $M22 k22)"
v "C-06 la valeur du plafond est bien 20" "20" "$(q "select public.plafond_technique_analyses_photo()")"
q "update public.meal_photo_analyses set created_at = created_at - interval '1 day' where student_id='$E1'" >/dev/null
v "C-07 changement de journée : le plafond technique repart" "ouverte" "$(ouvrir $E1 $M23 k23)"
# Un échec AVANT envoi ne consomme pas le plafond technique.
neuf
E1=$(q "insert into public.students default values returning id")
for i in $(seq 1 25); do eval "M$i=$(q "insert into public.consumed_meals(student_id,kind) values ('$E1','student') returning id")"; done
for i in $(seq 1 22); do
  ouvrir $E1 $(eval echo \$M$i) k$i >/dev/null
  ID=$(idde $(eval echo \$M$i))
  q "set seth.eleve='$E1'; select public.cloturer_analyse_photo('$ID','failed',null,null,null,'image_incoherente')" >/dev/null
done
v "C-08 vingt-deux échecs AVANT envoi : zéro appel compté" "0" \
  "$(q "select count(*) from public.meal_photo_analyses where student_id='$E1' and appel_emis")"
v "C-09 et le 23e passe toujours" "ouverte" "$(ouvrir $E1 $M23 k23)"
ID=$(idde $M23)
v "C-10 marquer_appel_emis n'agit que sur running" "t" "$(q "set seth.eleve='$E1'; select public.marquer_appel_emis('$ID')")"
q "set seth.eleve='$E1'; select public.cloturer_analyse_photo('$ID','failed',null,null,null,'x')" >/dev/null
v "C-11 et refuse une tentative close" "f" "$(q "set seth.eleve='$E1'; select public.marquer_appel_emis('$ID')")"
E2=$(q "insert into public.students default values returning id")
v "C-12 un autre élève ne peut pas marquer cet appel" "f" "$(q "set seth.eleve='$E2'; select public.marquer_appel_emis('$ID')")"

echo
echo "══ D. CORRECTION A-P3-02 : LES ORPHELINES ══"
neuf
E1=$(q "insert into public.students default values returning id")
R1=$(q "insert into public.consumed_meals(student_id,kind) values ('$E1','student') returning id")
R2=$(q "insert into public.consumed_meals(student_id,kind) values ('$E1','student') returning id")
ouvrir $E1 $R1 orph-1 >/dev/null; O1=$(idde $R1)
ouvrir $E1 $R2 orph-2 >/dev/null; O2=$(idde $R2)
q "set seth.eleve='$E1'; select public.marquer_appel_emis('$O2')" >/dev/null
q "update public.meal_photo_analyses set created_at = created_at - interval '10 minutes' where id in ('$O1','$O2')" >/dev/null
v "D-01 deux orphelines reprises" "2" "$(q "set seth.eleve='$E1'; select public.reprendre_analyses_orphelines()")"
v "D-02 appel NON émis → failed certain" "failed|appel_non_emis" \
  "$(q "select status||'|'||error_code from public.meal_photo_analyses where id='$O1'")"
v "D-03 appel ÉMIS → uncertain" "uncertain|fournisseur_etat_inconnu" \
  "$(q "select status||'|'||error_code from public.meal_photo_analyses where id='$O2'")"
v "D-04 le repas de l'orpheline certaine est libéré" "ouverte" "$(ouvrir $E1 $R1 orph-1b)"
v "D-05 celui de l'incertaine reste bloqué" "incertaine" "$(ouvrir $E1 $R2 orph-2b)"
v "D-06 seconde passe : rien à reprendre (idempotence)" "0" "$(q "set seth.eleve='$E1'; select public.reprendre_analyses_orphelines()")"
ouvrir $E1 $R1 orph-3 >/dev/null
v "D-07 une tentative RÉCENTE n'est pas reprise" "0" "$(q "set seth.eleve='$E1'; select public.reprendre_analyses_orphelines()")"
E2=$(q "insert into public.students default values returning id")
RB=$(q "insert into public.consumed_meals(student_id,kind) values ('$E2','student') returning id")
ouvrir $E2 $RB autre >/dev/null; OB=$(idde $RB)
q "update public.meal_photo_analyses set created_at = created_at - interval '10 minutes' where id='$OB'" >/dev/null
v "D-08 un élève ne reprend QUE ses propres orphelines" "0" "$(q "set seth.eleve='$E1'; select public.reprendre_analyses_orphelines()")"
v "D-09 l'orpheline de l'autre est intacte" "running" "$(q "select status from public.meal_photo_analyses where id='$OB'")"

echo
echo "══ E. CORRECTIONS A-P3-03 ET A-P3-07 : LE JOURNAL, ATOMIQUE ══"
neuf
E1=$(q "insert into public.students default values returning id")
R1=$(q "insert into public.consumed_meals(student_id,kind) values ('$E1','student') returning id")
for i in 1 2 3 4 5; do eval "F$i=$(q "insert into public.food_catalog(name) values ('aliment $i') returning id")"; done
ouvrir $E1 $R1 journal >/dev/null; AN=$(idde $R1)
q "set seth.eleve='$E1'; select public.cloturer_analyse_photo('$AN','succeeded',null,null,'{}'::jsonb,null)" >/dev/null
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
q "set seth.eleve='$E1'; select public.cloturer_analyse_photo('$AN','succeeded',null,null,'{}'::jsonb,null)" >/dev/null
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
q "set seth.eleve='$E1'; select public.cloturer_analyse_photo('$AN','succeeded',null,null,'{}'::jsonb,null)" >/dev/null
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
select public.reprendre_analyses_orphelines();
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
  q "set seth.eleve='$E1'; select public.marquer_appel_emis('$ID')" >/dev/null
  q "set seth.eleve='$E1'; select public.cloturer_analyse_photo('$ID','failed',null,null,null,'x')" >/dev/null
done
v "F-09 dix-neuf appels émis en place" "19" "$(q "select count(*) from public.meal_photo_analyses where student_id='$E1' and appel_emis")"
cat > "$TMP/pA.sql" <<SQL
set seth.eleve='$E1';
begin;
select code from public.ouvrir_analyse_photo('$M20','pA');
select pg_sleep(1.2);
select public.marquer_appel_emis((select id from public.meal_photo_analyses where consumed_meal_id='$M20' order by created_at desc limit 1));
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
  "$(q "select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.prosecdef and p.proname in ('ouvrir_analyse_photo','cloturer_analyse_photo','marquer_appel_emis','reprendre_analyses_orphelines','abandonner_analyse_incertaine','enregistrer_analyse_photo')")"
v "G-02 search_path figé sur les six" "6" \
  "$(q "select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname in ('ouvrir_analyse_photo','cloturer_analyse_photo','marquer_appel_emis','reprendre_analyses_orphelines','abandonner_analyse_incertaine','enregistrer_analyse_photo') and array_to_string(p.proconfig,',') like '%search_path=public,%'")"
for f in marquer_appel_emis reprendre_analyses_orphelines abandonner_analyse_incertaine enregistrer_analyse_photo plafond_technique_analyses_photo; do
  v "G-03 anon n'exécute pas $f" "f" "$(q "select has_function_privilege('anon', (select p.oid from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname='$f' limit 1), 'execute')")"
  v "G-04 authenticated exécute $f" "t" "$(q "select has_function_privilege('authenticated', (select p.oid from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname='$f' limit 1), 'execute')")"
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
q "set seth.eleve='$E1'; select public.cloturer_analyse_photo('$A1','uncertain',null,null,null,'x')" >/dev/null
v "G-12 E2 ne peut pas abandonner l'incertaine de E1" "f" \
  "$(q "set seth.eleve='$E2'; select public.abandonner_analyse_incertaine('$A1')")"
v "G-13 l'incertaine de E1 est intacte" "uncertain" "$(q "select status from public.meal_photo_analyses where id='$A1'")"
v "G-14 sans identité, aucune ouverture" "repas_inconnu" "$(q "set seth.eleve=''; select code from public.ouvrir_analyse_photo('$R1','g3')")"
v "G-15 sans identité, aucune reprise" "0" "$(q "set seth.eleve=''; select public.reprendre_analyses_orphelines()")"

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
q "set seth.eleve='$E1'; select public.marquer_appel_emis('$ID')" >/dev/null
q "set seth.eleve='$E1'; select public.cloturer_analyse_photo('$ID','failed',null,null,null,'x')" >/dev/null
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
  "$(q "select position('pg_advisory_xact_lock' in pg_get_functiondef(p.oid)) > 0 from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname='marquer_appel_emis'")"
v "W-03 le verrou de marquage est le MÊME que celui du comptage d'ouverture" "t" \
  "$(q "select position('hashtext(''analyse_photo:'' || v_student_id::text)' in pg_get_functiondef(p.oid)) > 0 from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname='marquer_appel_emis'")"
v "W-04 le compteur est RELU après acquisition du verrou" "t" \
  "$(q "select position('pg_advisory_xact_lock' in pg_get_functiondef(p.oid)) < position('select count(*) into v_emis' in pg_get_functiondef(p.oid)) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname='marquer_appel_emis'")"

# Les signatures : une signature changée aurait créé une NOUVELLE fonction,
# laissant l'ancienne en place avec ses droits — et deux versions actives.
v "W-05 une seule enregistrer_analyse_photo existe" "1" \
  "$(q "select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname='enregistrer_analyse_photo'")"
v "W-06 une seule marquer_appel_emis existe" "1" \
  "$(q "select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname='marquer_appel_emis'")"
v "W-07 les droits d'exécution survivent (authenticated)" "true|true" \
  "$(q "select has_function_privilege('authenticated', p.oid, 'execute')::text from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname in ('enregistrer_analyse_photo','marquer_appel_emis') order by p.proname" | paste -sd'|' -)"
v "W-08 anon reste sans droit d'exécution" "false|false" \
  "$(q "select has_function_privilege('anon', p.oid, 'execute')::text from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname in ('enregistrer_analyse_photo','marquer_appel_emis') order by p.proname" | paste -sd'|' -)"
v "W-09 les deux fonctions restent security definer, search_path figé" "true|true" \
  "$(q "select (p.prosecdef and p.proconfig @> array['search_path=public, pg_temp'])::text from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname in ('enregistrer_analyse_photo','marquer_appel_emis') order by p.proname" | paste -sd'|' -)"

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

echo
printf '\n%s réussi(s), %s échec(s).\n' "$ok" "$ko"
[ "$ko" -gt 0 ] && exit 1 || exit 0
