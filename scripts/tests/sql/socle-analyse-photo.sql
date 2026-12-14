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
