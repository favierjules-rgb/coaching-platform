-- ============================================================================
-- PERFORMANCES — LOT 2, VAGUE 1 : INDEX ET POLITIQUES RLS (D, G, F, C).
-- Branche perf/lot2-vague1-sql. Décembre 2026.
-- Source : audit « Lot 2 — Audit SQL / RLS (lecture seule) — 15/12/2026 »
-- (document de projet `claude/lot2-audit-sql-rls.md`, sections 3, 4, 7, 8).
-- ============================================================================
--
-- ════════════════════════════════════════════════════════════════════════════
-- CE QUE CETTE MIGRATION CHANGE
-- ════════════════════════════════════════════════════════════════════════════
--   D  six index sous les prédicats RLS et les filtres de l'application ;
--   G  suppression de cinq politiques strictement identiques à une autre ;
--   F  garde `is_admin() ∨ 'entrainement' ∈ categories_lecture()` calculée une
--      fois devant les prédicats des blocs, exercices et prescriptions ;
--   C  `(select f())` autour des fonctions sans argument, dans les politiques
--      hors calendrier et notifications.
--
-- ════════════════════════════════════════════════════════════════════════════
-- CE QU'ELLE NE CHANGE PAS
-- ════════════════════════════════════════════════════════════════════════════
-- ⚠️ AUCUN DROIT N'EST ÉLARGI NI RÉDUIT. Chaque réécriture rend, pour chaque
-- ligne et chaque identité, la même valeur que l'expression d'origine (lemmes de
-- l'audit, section 4 ; comparaison stricte `is distinct from` rejouée sur la
-- base locale avant livraison).
-- ⚠️ AUCUNE FONCTION N'EST CRÉÉE NI REMPLACÉE : `programme_lisible`,
-- `programme_ecrivable` (H) et les fonctions d'ensemble élève (E) ou documents
-- (B) de l'audit ne sont pas dans cette vague.
-- ⚠️ A2 (séances et semaines staff par `program_ids_lecture()`), prévu dans la
-- vague 1, N'EST PAS APPLIQUÉ. Mesuré le 15/12/2026, banc
-- `bench_sauvegarde_groupee.sh` (administrateur, décor « copies », même base,
-- 3 répétitions) : 84 séances 2 509 / 2 638 ms sans la vague → 3 724 / 3 346 ms
-- avec A2, contre 2 467 / 2 443 ms avec la vague sans A2. L'audit annonçait des
-- écritures neutres pour A2 ; l'écart est documenté, la décision est réservée.
-- ⚠️ AUCUNE POLITIQUE DES TABLES CALENDRIER ET NOTIFICATIONS N'EST TOUCHÉE :
-- appointment_email_logs, appointments, booking_settings, coach_availabilities,
-- coach_unavailabilities, email_logs, notification_campaign_targets,
-- notification_campaigns, notification_deliveries, notification_occurrences,
-- push_subscriptions (31 politiques à appel nu, laissées telles quelles).
-- ⚠️ AUCUNE DONNÉE MÉTIER N'EST LUE, ÉCRITE NI SUPPRIMÉE, et aucune politique Storage
-- n'est modifiée.
--
-- ════════════════════════════════════════════════════════════════════════════
-- GARDE-FOUS
-- ════════════════════════════════════════════════════════════════════════════
-- Préconditions : chaque politique touchée doit avoir exactement l'empreinte
-- relevée lors de l'audit ; sinon la migration lève une exception et rien n'est
-- appliqué. Postconditions : définitions finales égales à celles testées, plus
-- aucun appel nu hors calendrier et notifications, toutes les autres politiques
-- (tous schémas) inchangées, six index valides.
--
-- ⚠️ `SET LOCAL`, COMME DANS `20261028090000` : le CLI applique chaque fichier
-- dans une transaction ; le réglage ne fuit pas sur les migrations suivantes.
-- `search_path = public` fixe la restitution des expressions comparées aux
-- empreintes et la résolution des noms non qualifiés.
-- `lock_timeout` : `ALTER POLICY` / `DROP POLICY` prennent un verrou ACCESS
-- EXCLUSIVE et `CREATE INDEX` un verrou SHARE, sur 53 tables au total, gardés
-- jusqu'au commit ; si l'un n'est pas obtenu en 10 s, la migration échoue
-- entière au lieu de bloquer l'application.
--
-- ⚠️ Les empreintes de postcondition ont été calculées sur PostgreSQL 17.12
-- (base locale) ; la production est en 17.6. La restitution des expressions
-- ne devrait pas changer entre versions mineures — à confirmer à l'application.
-- Si elle différait, la migration échouerait entière (aucun effet partiel).
set local search_path = public;
set local lock_timeout = '10s';

-- ════════════════════════════════════════════════════════════════════════════
-- 0. PRÉCONDITIONS — CHAQUE POLITIQUE TOUCHÉE EST EXACTEMENT CELLE DE L'AUDIT
-- ════════════════════════════════════════════════════════════════════════════
-- ⚠️ Empreinte = md5(cmd:permissive:roles:USING|WITH CHECK), expressions lues
-- sous `search_path = public`. Relevées le 15/12/2026 sur la base reconstruite
-- depuis origin/main (fbe0001) ; les 80 tables `public` portant des politiques
-- y ont la même empreinte qu'en production (lecture seule du même jour).
-- 148 politiques : 137 de C, les 5 doublons de G et leurs jumelles, les
-- 3 de F (certaines appartiennent à plusieurs ensembles).
create temp table vague1_attendu_avant (t text, p text, h text) on commit drop;
insert into vague1_attendu_avant (t, p, h) values
    ('activity_events', 'activity_events_insert_own_student', '94e6f9183480fece34f9c15f2ea48097'),
    ('activity_events', 'activity_events_manage_staff_delete', 'fb574636e2ad4c32c92bba7294fe78b5'),
    ('activity_events', 'activity_events_manage_staff_insert', '078fffe6ed3a1fd1cffab6d4605ae9c2'),
    ('activity_events', 'activity_events_manage_staff_select', '2ca1d721a5357da6b875fb9b211cdafc'),
    ('activity_events', 'activity_events_manage_staff_update', '665d3a7b2c5421447b552a7c7f2dbc81'),
    ('activity_events', 'activity_events_staff_delete', 'fb574636e2ad4c32c92bba7294fe78b5'),
    ('activity_events', 'activity_events_staff_insert', '078fffe6ed3a1fd1cffab6d4605ae9c2'),
    ('activity_events', 'activity_events_staff_select', '2ca1d721a5357da6b875fb9b211cdafc'),
    ('activity_events', 'activity_events_staff_update', '665d3a7b2c5421447b552a7c7f2dbc81'),
    ('activity_events', 'activity_events_student_insert_own', 'd7290f70ccc1733aa1021e6f5e451a51'),
    ('assignments', 'assignments_select_self_or_staff', '84480737c306123c59d7ad2dd2c0ca62'),
    ('billing_customers', 'billing_customers_select_own_student', '5cf7e6884feb4719cf336c3cdf29458c'),
    ('body_measurements', 'body_measurements_student_or_staff_delete', '745e8d7c8bbb9f23a8245f0d96287a28'),
    ('body_measurements', 'body_measurements_student_or_staff_insert', 'ca82a3d9f2c51c29ff7688d009354bff'),
    ('body_measurements', 'body_measurements_student_or_staff_select', 'b4bb8e09f0fafe5cc7c83e2a90c30917'),
    ('body_measurements', 'body_measurements_student_or_staff_update', '153264f7ffa445bd043cd6065325f137'),
    ('consumed_meals', 'consumed_meals_manage_admin', '431a72a604f0062754b7c157be974efd'),
    ('consumed_meals', 'consumed_meals_read_own_student', '385595d0d6c8c0858ca8d8356534c008'),
    ('custom_measurements', 'custom_measurements_student_or_staff_delete', '745e8d7c8bbb9f23a8245f0d96287a28'),
    ('custom_measurements', 'custom_measurements_student_or_staff_insert', 'ca82a3d9f2c51c29ff7688d009354bff'),
    ('custom_measurements', 'custom_measurements_student_or_staff_select', 'b4bb8e09f0fafe5cc7c83e2a90c30917'),
    ('custom_measurements', 'custom_measurements_student_or_staff_update', '153264f7ffa445bd043cd6065325f137'),
    ('document_levels', 'document_levels_manage_staff_delete', '847a5b44e892220e09a10db316bdc968'),
    ('document_levels', 'document_levels_manage_staff_insert', '0ea126e041cdb5063d03f10961bcfe63'),
    ('document_levels', 'document_levels_manage_staff_select', 'c6b1c5866a95caacdf61f8fbc0c369ca'),
    ('document_levels', 'document_levels_manage_staff_update', 'a60c929cde025b01de8c4eb9048749f0'),
    ('documents', 'documents_manage_staff_delete', '06bf40c679eb4633a6ea1b3903bf40e9'),
    ('documents', 'documents_manage_staff_insert', 'ce53e44d498ee96529edd09ed8985161'),
    ('documents', 'documents_manage_staff_select', 'fe64b643e007095f2d7020c4794a301f'),
    ('documents', 'documents_manage_staff_update', '4eb771deef5020b65fd59a58360724e0'),
    ('exercise_feedback', 'exercise_feedback_student_or_staff_delete', 'b447c94852ba42795d6faad84c620c41'),
    ('exercise_feedback', 'exercise_feedback_student_or_staff_insert', '9d978cd0cba33359fb1d01a57d07801f'),
    ('exercise_feedback', 'exercise_feedback_student_or_staff_select', '84480737c306123c59d7ad2dd2c0ca62'),
    ('exercise_feedback', 'exercise_feedback_student_or_staff_update', '0e78dad059dab692b1af23fdd489166b'),
    ('exercise_library', 'exercise_library_manage_staff_delete', '0980681d5e2d800d936cc83527cd99b0'),
    ('exercise_library', 'exercise_library_manage_staff_insert', '21010c7619346ea2aa85a30c99a96890'),
    ('exercise_library', 'exercise_library_manage_staff_select', '58a0e9207624a86591ab57047d674864'),
    ('exercise_library', 'exercise_library_manage_staff_update', '4b2e14caf8eff7aeb40402dc881fce33'),
    ('exercise_set_feedback', 'exercise_set_feedback_student_or_staff_delete', 'b447c94852ba42795d6faad84c620c41'),
    ('exercise_set_feedback', 'exercise_set_feedback_student_or_staff_insert', '9d978cd0cba33359fb1d01a57d07801f'),
    ('exercise_set_feedback', 'exercise_set_feedback_student_or_staff_select', '84480737c306123c59d7ad2dd2c0ca62'),
    ('exercise_set_feedback', 'exercise_set_feedback_student_or_staff_update', '0e78dad059dab692b1af23fdd489166b'),
    ('food_aliases', 'food_aliases_manage_admin', '431a72a604f0062754b7c157be974efd'),
    ('food_aliases', 'food_aliases_manage_own_coach', 'b93efd2b5fc795c9367588cf7230b815'),
    ('food_catalog', 'food_catalog_manage_admin', '431a72a604f0062754b7c157be974efd'),
    ('food_catalog', 'food_catalog_manage_own_coach', '4c0b9d01544310c40531f937509f339f'),
    ('food_catalog_retail_review', 'food_catalog_retail_review_select_admin', '6a5b430b63923e9ed116f9b8f6281387'),
    ('food_favorites', 'food_favorites_crud_own_student', '34bd717f4f6a1c69815087dbc4bc844c'),
    ('food_favorites', 'food_favorites_manage_admin', '431a72a604f0062754b7c157be974efd'),
    ('food_list_items', 'food_list_items_manage_admin', '431a72a604f0062754b7c157be974efd'),
    ('food_list_items', 'food_list_items_manage_own_coach', 'd1a1a45ee86534ebeae4930e6e0a009c'),
    ('food_lists', 'food_lists_manage_admin', '431a72a604f0062754b7c157be974efd'),
    ('food_lists', 'food_lists_manage_own_coach', 'a025a84fa242996997104168846f1245'),
    ('food_price_estimates', 'food_price_estimates_manage_admin', '431a72a604f0062754b7c157be974efd'),
    ('legal_consents', 'legal_consents_insert_own_health_or_staff', 'a07678430d239df1628491057859fa3e'),
    ('legal_consents', 'legal_consents_select_self_or_staff', 'b4bb8e09f0fafe5cc7c83e2a90c30917'),
    ('meal_entries', 'meal_entries_crud_own_student', '34bd717f4f6a1c69815087dbc4bc844c'),
    ('meal_entries', 'meal_entries_manage_admin', '431a72a604f0062754b7c157be974efd'),
    ('meal_photo_analyses', 'meal_photo_analyses_manage_admin', '431a72a604f0062754b7c157be974efd'),
    ('meal_photo_analyses', 'meal_photo_analyses_read_own_student', '385595d0d6c8c0858ca8d8356534c008'),
    ('newsletter_subscribers', 'newsletter_subscribers_delete_staff', '847a5b44e892220e09a10db316bdc968'),
    ('newsletter_subscribers', 'newsletter_subscribers_select_staff', 'c6b1c5866a95caacdf61f8fbc0c369ca'),
    ('newsletter_subscribers', 'newsletter_subscribers_update_staff', 'a60c929cde025b01de8c4eb9048749f0'),
    ('nutrition_days', 'nutrition_days_update_self', 'e879896e00ed13739122a17645540771'),
    ('nutrition_plans', 'nutrition_plans_delete_own_coach', 'dfe43787c134384f684caf76d462d11f'),
    ('nutrition_plans', 'nutrition_plans_insert_own_coach', '9a4e7b50e65718ae5b3fa081f0b77b95'),
    ('nutrition_plans', 'nutrition_plans_select_own_coach', '62ca53a797021f6625e2affd9cf7de71'),
    ('nutrition_plans', 'nutrition_plans_update_own_coach', '91d5b1da220b91e6fbcfed0bc1d0c65a'),
    ('nutrition_recipe_ingredients', 'nutrition_recipe_ingredients_manage_admin', 'a0952164d25284751870c93f4b3f54fe'),
    ('nutrition_recipe_ingredients', 'nutrition_recipe_ingredients_manage_own_coach', '858ab2c7b3faf897e419d509065002bf'),
    ('nutrition_recipe_ingredients', 'nutrition_recipe_ingredients_select_student', '10abeac76023526cf5df832bedd244f1'),
    ('nutrition_recipe_tags', 'nutrition_recipe_tags_manage_admin', 'a0952164d25284751870c93f4b3f54fe'),
    ('nutrition_recipe_tags', 'nutrition_recipe_tags_manage_own_coach', '860e764fb51d8c6c04ebcd4a2dbd778b'),
    ('nutrition_recipe_tags', 'nutrition_recipe_tags_select_student', '7ef46d16d6f2942a646afda2413e5a2d'),
    ('nutrition_recipes', 'nutrition_recipes_manage_admin', 'a0952164d25284751870c93f4b3f54fe'),
    ('nutrition_recipes', 'nutrition_recipes_manage_own_coach', '9bce8f82d40736cda4d165ebe4caa275'),
    ('nutrition_recipes', 'nutrition_recipes_select_student', '146bbdf89aabc94895986385f7109a0a'),
    ('payment_entries', 'payment_entries_select_self_or_staff', '8f18ba5f93b8b20bb0af301bd895f402'),
    ('payments', 'payments_select_self_or_staff', '8f18ba5f93b8b20bb0af301bd895f402'),
    ('photo_ia_autorisations', 'photo_ia_autorisations_lecture_eleve', '385595d0d6c8c0858ca8d8356534c008'),
    ('planned_meal_items', 'planned_meal_items_manage_admin', '431a72a604f0062754b7c157be974efd'),
    ('planned_meal_items', 'planned_meal_items_select_own_student', '385595d0d6c8c0858ca8d8356534c008'),
    ('planned_meal_skipped_slots', 'planned_meal_skipped_slots_manage_admin', '431a72a604f0062754b7c157be974efd'),
    ('planned_meal_skipped_slots', 'planned_meal_skipped_slots_select_own_student', '385595d0d6c8c0858ca8d8356534c008'),
    ('planned_meals', 'planned_meals_manage_admin', '431a72a604f0062754b7c157be974efd'),
    ('planned_meals', 'planned_meals_select_own_student', '385595d0d6c8c0858ca8d8356534c008'),
    ('profiles', 'profiles_insert_self_or_admin', '52c235687bb7d4ee63f8844fe465928a'),
    ('profiles', 'profiles_select_self_or_staff', '46e93d961899ec2de96b6b6a494ba20f'),
    ('profiles', 'profiles_update_self_or_admin', 'e2034813ecf80098f8a92379ecd7432a'),
    ('program_exercise_progression', 'program_exercise_progression_select_assigned_student', '4103047f17818850b6561f598c93ecb9'),
    ('program_weeks', 'program_weeks_select_assigned_student', 'c63bc33ced57349f5a983d7afee04758'),
    ('programs', 'programs_manage_staff_delete', '16fc422da08a353035c9c8c4cee81c0f'),
    ('programs', 'programs_manage_staff_insert', '34c4b4ed7fdef7d55ae067a077e6db25'),
    ('programs', 'programs_manage_staff_select', '245e644bdd4b73e1fe8b848bf9be1951'),
    ('programs', 'programs_manage_staff_update', 'e0043f83b094849e843f83af41ba8b00'),
    ('programs', 'programs_select_assigned_student', 'adedb209e2e5918f8a02b29bf35f5c73'),
    ('progress_photos', 'progress_photos_student_or_staff_delete', '745e8d7c8bbb9f23a8245f0d96287a28'),
    ('progress_photos', 'progress_photos_student_or_staff_insert', 'ca82a3d9f2c51c29ff7688d009354bff'),
    ('progress_photos', 'progress_photos_student_or_staff_select', 'b4bb8e09f0fafe5cc7c83e2a90c30917'),
    ('progress_photos', 'progress_photos_student_or_staff_update', '153264f7ffa445bd043cd6065325f137'),
    ('session_templates', 'session_templates_manage_staff_delete', '0980681d5e2d800d936cc83527cd99b0'),
    ('session_templates', 'session_templates_manage_staff_insert', '21010c7619346ea2aa85a30c99a96890'),
    ('session_templates', 'session_templates_manage_staff_select', '58a0e9207624a86591ab57047d674864'),
    ('session_templates', 'session_templates_manage_staff_update', '4b2e14caf8eff7aeb40402dc881fce33'),
    ('shopping_list_items', 'shopping_list_items_delete_manual_own_student', 'd15d2d475eb12f47d6bc43ed9254d46b'),
    ('shopping_list_items', 'shopping_list_items_insert_manual_own_student', 'ae4449bdc177d0b11a7e9cdafefd338b'),
    ('shopping_list_items', 'shopping_list_items_manage_admin', '431a72a604f0062754b7c157be974efd'),
    ('shopping_list_items', 'shopping_list_items_select_own_student', '385595d0d6c8c0858ca8d8356534c008'),
    ('shopping_list_items', 'shopping_list_items_update_own_student', '2f57a39a35bd0e8d4b1da6961bef638b'),
    ('shopping_lists', 'shopping_lists_manage_admin', '431a72a604f0062754b7c157be974efd'),
    ('shopping_lists', 'shopping_lists_select_own_student', '385595d0d6c8c0858ca8d8356534c008'),
    ('shopping_lists', 'shopping_lists_update_budget_own_student', '2f57a39a35bd0e8d4b1da6961bef638b'),
    ('stripe_payments', 'stripe_payments_select_own_student', '5cf7e6884feb4719cf336c3cdf29458c'),
    ('student_profiles', 'Students can read own student profile', 'c74d980e8a20d88a00289200d50b5b96'),
    ('student_profiles', 'Students can update own student profile', 'ced2338b0b24afd192550b17ec633da2'),
    ('student_profiles', 'student_profiles_manage_self_or_staff_delete', '745e8d7c8bbb9f23a8245f0d96287a28'),
    ('student_profiles', 'student_profiles_manage_self_or_staff_insert', 'ca82a3d9f2c51c29ff7688d009354bff'),
    ('student_profiles', 'student_profiles_manage_self_or_staff_select', 'b4bb8e09f0fafe5cc7c83e2a90c30917'),
    ('student_profiles', 'student_profiles_manage_self_or_staff_update', '153264f7ffa445bd043cd6065325f137'),
    ('student_profiles', 'student_profiles_select_self_or_staff', 'b4bb8e09f0fafe5cc7c83e2a90c30917'),
    ('student_selected_store', 'student_selected_store_delete_own_student', 'a5fe5a859a3ca4c78a96fa3d4a4db51c'),
    ('student_selected_store', 'student_selected_store_insert_own_student', 'c2e044982ecf524683ca161bbe09ae5d'),
    ('student_selected_store', 'student_selected_store_manage_admin', '431a72a604f0062754b7c157be974efd'),
    ('student_selected_store', 'student_selected_store_select_own_student', '385595d0d6c8c0858ca8d8356534c008'),
    ('student_selected_store', 'student_selected_store_update_own_student', '2f57a39a35bd0e8d4b1da6961bef638b'),
    ('students', 'Students can read own student row', 'd4d3ca952873a501d09c9888b6f79f31'),
    ('students', 'students_manage_staff', '188dee5d71ad76feb38dc0a3d8f5fa5d'),
    ('students', 'students_select_self_or_staff', '45112a971f6dfad7b997ff069aa53b82'),
    ('students', 'students_update_self_or_staff', '670d8a38436ad678b58b92af3cc272b2'),
    ('subscriptions', 'subscriptions_select_own_student', '5cf7e6884feb4719cf336c3cdf29458c'),
    ('training_blocks', 'training_blocks_manage_staff_select', '627b8ca48095f3692ff245339abc08aa'),
    ('training_blocks', 'training_blocks_select_assigned_student', '9399515ef0a90d16e1de60f647d23a02'),
    ('training_prescriptions', 'training_prescriptions_manage_staff_select', 'b41fff0b0dd3a45017bc0aeb8068d469'),
    ('training_prescriptions', 'training_prescriptions_select_assigned_student', '8545124350300ffa31cf58aaf7cf29cb'),
    ('weight_entries', 'Students can insert own weight entries', '9be7e438f5bd8e996121bb9860806217'),
    ('weight_entries', 'Students can read own weight entries', '8be257b0a7a3f7702e3536dde02fb143'),
    ('weight_entries', 'Students can update own weight entries', '4f4650703ca7e75428067fefa9deafe2'),
    ('weight_entries', 'weight_entries_student_or_staff_delete', '745e8d7c8bbb9f23a8245f0d96287a28'),
    ('weight_entries', 'weight_entries_student_or_staff_insert', 'ca82a3d9f2c51c29ff7688d009354bff'),
    ('weight_entries', 'weight_entries_student_or_staff_select', 'b4bb8e09f0fafe5cc7c83e2a90c30917'),
    ('weight_entries', 'weight_entries_student_or_staff_update', '153264f7ffa445bd043cd6065325f137'),
    ('workout_exercises', 'workout_exercises_manage_staff_select', 'f8e1314c465f938a563521c33b6f76ff'),
    ('workout_exercises', 'workout_exercises_select_assigned_student', '8163d7cbc06d0435b3d1c085c8e4eace'),
    ('workout_feedback', 'workout_feedback_student_or_staff_delete', 'b447c94852ba42795d6faad84c620c41'),
    ('workout_feedback', 'workout_feedback_student_or_staff_insert', '9d978cd0cba33359fb1d01a57d07801f'),
    ('workout_feedback', 'workout_feedback_student_or_staff_select', '84480737c306123c59d7ad2dd2c0ca62'),
    ('workout_feedback', 'workout_feedback_student_or_staff_update', '0e78dad059dab692b1af23fdd489166b'),
    ('workout_sessions', 'workout_sessions_select_assigned_student', 'de992f62837c793232041fb6572a830a');

-- Instantané de TOUTES les politiques non modifiées par cette migration :
-- la postcondition vérifie qu'elles n'ont pas bougé (calendrier et
-- notifications compris), sans figer leur contenu dans ce fichier.
create temp table vague1_hors_perimetre on commit drop as
  select schemaname::text s, tablename::text t, policyname::text p,
         md5(cmd||':'||permissive||':'||roles::text||':'||coalesce(qual,'∅')||'|'||coalesce(with_check,'∅')) h
    from pg_policies
   where (schemaname, tablename, policyname) not in (select 'public', t, p from vague1_attendu_avant);

do $pre$
declare v_ecarts text; v_n int;
begin
  select string_agg(a.t||'.'||a.p||coalesce(' (empreinte '||e.h||')', ' (absente)'), ', ' order by a.t, a.p)
    into v_ecarts
    from vague1_attendu_avant a
    left join (select tablename::text t, policyname::text p,
                      md5(cmd||':'||permissive||':'||roles::text||':'||coalesce(qual,'∅')||'|'||coalesce(with_check,'∅')) h
                 from pg_policies where schemaname = 'public') e using (t, p)
   where e.h is distinct from a.h;
  if v_ecarts is not null then
    raise exception 'VAGUE 1 — écart avec l''audit, migration annulée : %', v_ecarts;
  end if;

  -- G : chaque doublon a encore sa jumelle strictement identique.
  select count(*) into v_n
    from (values
      ('activity_events', 'activity_events_staff_delete', 'activity_events_manage_staff_delete'),
      ('activity_events', 'activity_events_staff_insert', 'activity_events_manage_staff_insert'),
      ('activity_events', 'activity_events_staff_select', 'activity_events_manage_staff_select'),
      ('activity_events', 'activity_events_staff_update', 'activity_events_manage_staff_update'),
      ('student_profiles', 'student_profiles_select_self_or_staff', 'student_profiles_manage_self_or_staff_select')
    ) g(t, d, j)
    join pg_policies a on a.schemaname = 'public' and a.tablename = g.t and a.policyname = g.d
    join pg_policies b on b.schemaname = 'public' and b.tablename = g.t and b.policyname = g.j
   where a.cmd = b.cmd and a.permissive = b.permissive and a.roles = b.roles
     and a.qual is not distinct from b.qual and a.with_check is not distinct from b.with_check;
  if v_n <> 5 then
    raise exception 'VAGUE 1 — G : % paire(s) strictement identique(s) sur 5', v_n;
  end if;

  -- D : aucun index existant ne commence déjà par ces colonnes, et les noms sont libres.
  select string_agg(t.relname||'('||a.attname||') → '||i.relname, ', ') into v_ecarts
    from pg_index x
    join pg_class t on t.oid = x.indrelid
    join pg_namespace n on n.oid = t.relnamespace and n.nspname = 'public'
    join pg_class i on i.oid = x.indexrelid
    join pg_attribute a on a.attrelid = t.oid and a.attnum = x.indkey[0]
   where (t.relname::text, a.attname::text) in (
     ('students', 'user_id'),
     ('exercise_set_feedback', 'exercise_feedback_id'),
     ('exercise_set_feedback', 'student_id'),
     ('exercise_feedback', 'workout_feedback_id'),
     ('exercise_feedback', 'student_id'),
     ('document_assignments', 'student_id'));
  if v_ecarts is not null then
    raise exception 'VAGUE 1 — D : index déjà présent(s) : %', v_ecarts;
  end if;
  if to_regclass('public.students_user_id_idx') is not null
     or to_regclass('public.exercise_set_feedback_exercise_feedback_id_idx') is not null
     or to_regclass('public.exercise_set_feedback_student_id_idx') is not null
     or to_regclass('public.exercise_feedback_workout_feedback_id_idx') is not null
     or to_regclass('public.exercise_feedback_student_id_idx') is not null
     or to_regclass('public.document_assignments_student_id_idx') is not null then
    raise exception 'VAGUE 1 — D : un nom d''index est déjà pris';
  end if;
end
$pre$;

-- ════════════════════════════════════════════════════════════════════════════
-- 1. D — SIX INDEX
-- ════════════════════════════════════════════════════════════════════════════
-- ⚠️ Mesuré en production le 15/12/2026 : `students` n'a que sa clé primaire et
-- `students_email_unique` ; `exercise_set_feedback` que sa clé primaire ;
-- `exercise_feedback` sa clé primaire et l'index sur `substitute_exercise_id` ;
-- `document_assignments` sa clé primaire et l'unicité (document_id, student_id),
-- inutilisable pour un filtre sur `student_id` seul.
-- `current_student_id()` (`where user_id = auth.uid()`) parcourait `students`
-- en entier à chaque appel.
-- ⚠️ Pas de `CONCURRENTLY` : interdit dans la transaction de migration. Le
-- verrou `SHARE` bloque les écritures sur ces quatre tables le temps de la
-- construction (tables de quelques milliers de lignes au plus).
-- `coaches(user_id)`, présent dans le prototype de l'audit (annexe B) mais pas
-- dans sa liste de six index (sections 3 et 8), n'est PAS créé ici.
create index students_user_id_idx
  on public.students (user_id);
create index exercise_set_feedback_exercise_feedback_id_idx
  on public.exercise_set_feedback (exercise_feedback_id);
create index exercise_set_feedback_student_id_idx
  on public.exercise_set_feedback (student_id);
create index exercise_feedback_workout_feedback_id_idx
  on public.exercise_feedback (workout_feedback_id);
create index exercise_feedback_student_id_idx
  on public.exercise_feedback (student_id);
create index document_assignments_student_id_idx
  on public.document_assignments (student_id);

-- ════════════════════════════════════════════════════════════════════════════
-- 2. G — CINQ POLITIQUES STRICTEMENT IDENTIQUES
-- ════════════════════════════════════════════════════════════════════════════
-- Même table, même commande, mêmes rôles, même caractère permissif, même USING,
-- même WITH CHECK (vérifié en précondition). Les politiques permissives se
-- combinent par OU : `X OR X = X`. La jumelle conservée porte le nom de la
-- convention `*_manage_*` des autres tables.
-- ⚠️ Les quatre paires `activity_events` ont été créées ensemble par
-- `20261011100000_p13b_policies_cloisonnees.sql`. Aucune référence à ces noms
-- dans `scripts/tests`, `supabase/tests`, `lib`, `app` ni `components`.
drop policy activity_events_staff_delete on public.activity_events;   -- jumelle : activity_events_manage_staff_delete
drop policy activity_events_staff_insert on public.activity_events;   -- jumelle : activity_events_manage_staff_insert
drop policy activity_events_staff_select on public.activity_events;   -- jumelle : activity_events_manage_staff_select
drop policy activity_events_staff_update on public.activity_events;   -- jumelle : activity_events_manage_staff_update
drop policy student_profiles_select_self_or_staff on public.student_profiles; -- jumelle : student_profiles_manage_self_or_staff_select

-- ════════════════════════════════════════════════════════════════════════════
-- 3. F — GARDE STAFF CALCULÉE UNE FOIS
-- ════════════════════════════════════════════════════════════════════════════
-- Lemme : `programme_lisible(p) ⇒ is_admin() ∨ 'entrainement' ∈ categories_lecture()`.
-- Ses deux branches : (a) programme individuel : `owner_student_id ∈
-- student_ids_entrainement_lecture()`, ensemble vide sans la catégorie
-- `entrainement` ni le statut administrateur ; (b) programme modèle :
-- `is_admin()` ou `'entrainement' ∈ categories_lecture()` écrit en toutes
-- lettres. `seance_lisible`, `exercice_lisible` et `bloc_entrainement_lisible`
-- passent tous par `programme_lisible`. Ajouter la garde en conjonction ne
-- retire donc aucune ligne ; elle évite seulement d'appeler le prédicat profond
-- pour qui ne peut rien voir (élève, compte sans catégorie).
-- La garde vaut `false`, jamais NULL (`coalesce`) ; le prédicat d'origine rend
-- `false` ou `true` : la conjonction rend la même valeur.
alter policy training_blocks_manage_staff_select on public.training_blocks
  using (
    (coalesce((select public.is_admin()), false)
     or coalesce('entrainement' in (select public.categories_lecture()), false))
    and public.seance_lisible(session_id));
alter policy workout_exercises_manage_staff_select on public.workout_exercises
  using (
    (coalesce((select public.is_admin()), false)
     or coalesce('entrainement' in (select public.categories_lecture()), false))
    and public.exercice_lisible(session_id, block_id));
alter policy training_prescriptions_manage_staff_select on public.training_prescriptions
  using (
    (coalesce((select public.is_admin()), false)
     or coalesce('entrainement' in (select public.categories_lecture()), false))
    and public.bloc_entrainement_lisible(block_id));

-- ════════════════════════════════════════════════════════════════════════════
-- 4. C — `(select …)` AUTOUR DES FONCTIONS SANS ARGUMENT (136 POLITIQUES)
-- ════════════════════════════════════════════════════════════════════════════
-- ⚠️ 137 politiques hors calendrier et notifications portaient au moins un appel
-- nu à `current_student_id()`, `is_admin()`, `est_staff_global()`,
-- `current_coach_id()`, `staff_role()` ou `auth.uid()` ; l'une d'elles,
-- `student_profiles_select_self_or_staff`, vient d'être supprimée par G : il en
-- reste 136. Les quatre doublons `activity_events_staff_*` n'appelaient aucune de
-- ces fonctions.
--
-- ⚠️ Chaque expression ci-dessous est l'expression ACTUELLE, recopiée telle que
-- PostgreSQL la restitue (`pg_policies`, `search_path = public`), dans laquelle
-- seul chaque appel nu `f()` devient `(SELECT public.f())` — ou
-- `(SELECT auth.uid())`. Les appels déjà enveloppés (`SELECT f() AS f`) sont
-- laissés tels quels. Une clause inchangée n'est pas réécrite.
--
-- Pourquoi c'est sans effet sur les droits : ces six fonctions sont STABLE et
-- scalaires ; `(SELECT f())` rend la même valeur (NULL compris) une fois par
-- requête au lieu d'une fois par ligne (InitPlan).

-- ── activity_events ─────────────────────────────────────────────────────────
alter policy activity_events_insert_own_student on public.activity_events
  with check ((student_id = (SELECT public.current_student_id())));
alter policy activity_events_student_insert_own on public.activity_events
  with check ((student_id IN ( SELECT s.id
   FROM students s
  WHERE (s.user_id = (SELECT auth.uid())))));

-- ── assignments ─────────────────────────────────────────────────────────────
alter policy assignments_select_self_or_staff on public.assignments
  using (((student_id = (SELECT public.current_student_id())) OR (student_id IN ( SELECT student_ids_entrainement_lecture() AS student_ids_entrainement_lecture))));

-- ── billing_customers ───────────────────────────────────────────────────────
alter policy billing_customers_select_own_student on public.billing_customers
  using ((student_id = (SELECT public.current_student_id())));

-- ── body_measurements ───────────────────────────────────────────────────────
alter policy body_measurements_student_or_staff_delete on public.body_measurements
  using (((student_id = (SELECT public.current_student_id())) OR (student_id IN ( SELECT student_ids_suivi_eleve_ecriture() AS student_ids_suivi_eleve_ecriture))));
alter policy body_measurements_student_or_staff_insert on public.body_measurements
  with check (((student_id = (SELECT public.current_student_id())) OR (student_id IN ( SELECT student_ids_suivi_eleve_ecriture() AS student_ids_suivi_eleve_ecriture))));
alter policy body_measurements_student_or_staff_select on public.body_measurements
  using (((student_id = (SELECT public.current_student_id())) OR (student_id IN ( SELECT student_ids_suivi_eleve_lecture() AS student_ids_suivi_eleve_lecture))));
alter policy body_measurements_student_or_staff_update on public.body_measurements
  using (((student_id = (SELECT public.current_student_id())) OR (student_id IN ( SELECT student_ids_suivi_eleve_ecriture() AS student_ids_suivi_eleve_ecriture))))
  with check (((student_id = (SELECT public.current_student_id())) OR (student_id IN ( SELECT student_ids_suivi_eleve_ecriture() AS student_ids_suivi_eleve_ecriture))));

-- ── consumed_meals ──────────────────────────────────────────────────────────
alter policy consumed_meals_manage_admin on public.consumed_meals
  using ((SELECT public.is_admin()))
  with check ((SELECT public.is_admin()));
alter policy consumed_meals_read_own_student on public.consumed_meals
  using ((student_id = (SELECT public.current_student_id())));

-- ── custom_measurements ─────────────────────────────────────────────────────
alter policy custom_measurements_student_or_staff_delete on public.custom_measurements
  using (((student_id = (SELECT public.current_student_id())) OR (student_id IN ( SELECT student_ids_suivi_eleve_ecriture() AS student_ids_suivi_eleve_ecriture))));
alter policy custom_measurements_student_or_staff_insert on public.custom_measurements
  with check (((student_id = (SELECT public.current_student_id())) OR (student_id IN ( SELECT student_ids_suivi_eleve_ecriture() AS student_ids_suivi_eleve_ecriture))));
alter policy custom_measurements_student_or_staff_select on public.custom_measurements
  using (((student_id = (SELECT public.current_student_id())) OR (student_id IN ( SELECT student_ids_suivi_eleve_lecture() AS student_ids_suivi_eleve_lecture))));
alter policy custom_measurements_student_or_staff_update on public.custom_measurements
  using (((student_id = (SELECT public.current_student_id())) OR (student_id IN ( SELECT student_ids_suivi_eleve_ecriture() AS student_ids_suivi_eleve_ecriture))))
  with check (((student_id = (SELECT public.current_student_id())) OR (student_id IN ( SELECT student_ids_suivi_eleve_ecriture() AS student_ids_suivi_eleve_ecriture))));

-- ── document_levels ─────────────────────────────────────────────────────────
alter policy document_levels_manage_staff_delete on public.document_levels
  using ((SELECT public.est_staff_global()));
alter policy document_levels_manage_staff_insert on public.document_levels
  with check ((SELECT public.est_staff_global()));
alter policy document_levels_manage_staff_select on public.document_levels
  using ((SELECT public.est_staff_global()));
alter policy document_levels_manage_staff_update on public.document_levels
  using ((SELECT public.est_staff_global()))
  with check ((SELECT public.est_staff_global()));

-- ── documents ───────────────────────────────────────────────────────────────
alter policy documents_manage_staff_delete on public.documents
  using ((COALESCE((SELECT public.is_admin()), false) OR ((coach_id IS NOT NULL) AND (coach_id IN ( SELECT coach_ids_portee() AS coach_ids_portee)) AND (((category = 'nutrition'::text) AND COALESCE(('nutrition'::text IN ( SELECT categories_ecriture() AS categories_ecriture)), false)) OR ((category = 'entrainement'::text) AND COALESCE(('entrainement'::text IN ( SELECT categories_ecriture() AS categories_ecriture)), false)) OR ((category = 'administratif'::text) AND COALESCE(('suivi_eleve'::text IN ( SELECT categories_ecriture() AS categories_ecriture)), false))))));
alter policy documents_manage_staff_insert on public.documents
  with check ((COALESCE((SELECT public.is_admin()), false) OR ((coach_id IS NOT NULL) AND (coach_id = ( SELECT current_staff_id() AS current_staff_id)) AND (((category = 'nutrition'::text) AND COALESCE(('nutrition'::text IN ( SELECT categories_ecriture() AS categories_ecriture)), false)) OR ((category = 'entrainement'::text) AND COALESCE(('entrainement'::text IN ( SELECT categories_ecriture() AS categories_ecriture)), false)) OR ((category = 'administratif'::text) AND COALESCE(('suivi_eleve'::text IN ( SELECT categories_ecriture() AS categories_ecriture)), false))))));
alter policy documents_manage_staff_select on public.documents
  using ((COALESCE((SELECT public.is_admin()), false) OR ((coach_id IS NOT NULL) AND (coach_id IN ( SELECT coach_ids_portee() AS coach_ids_portee)) AND (((category = 'nutrition'::text) AND COALESCE(('nutrition'::text IN ( SELECT categories_lecture() AS categories_lecture)), false)) OR ((category = 'entrainement'::text) AND COALESCE(('entrainement'::text IN ( SELECT categories_lecture() AS categories_lecture)), false)) OR ((category = 'administratif'::text) AND COALESCE(('suivi_eleve'::text IN ( SELECT categories_lecture() AS categories_lecture)), false)))) OR (EXISTS ( SELECT 1
   FROM document_assignments da
  WHERE ((da.document_id = documents.id) AND (((documents.category = 'nutrition'::text) AND (da.student_id IN ( SELECT student_ids_nutrition_lecture() AS student_ids_nutrition_lecture))) OR ((documents.category = 'entrainement'::text) AND (da.student_id IN ( SELECT student_ids_entrainement_lecture() AS student_ids_entrainement_lecture))) OR ((documents.category = 'administratif'::text) AND (da.student_id IN ( SELECT student_ids_suivi_eleve_lecture() AS student_ids_suivi_eleve_lecture)))))))));
alter policy documents_manage_staff_update on public.documents
  using ((COALESCE((SELECT public.is_admin()), false) OR ((coach_id IS NOT NULL) AND (coach_id IN ( SELECT coach_ids_portee() AS coach_ids_portee)) AND (((category = 'nutrition'::text) AND COALESCE(('nutrition'::text IN ( SELECT categories_ecriture() AS categories_ecriture)), false)) OR ((category = 'entrainement'::text) AND COALESCE(('entrainement'::text IN ( SELECT categories_ecriture() AS categories_ecriture)), false)) OR ((category = 'administratif'::text) AND COALESCE(('suivi_eleve'::text IN ( SELECT categories_ecriture() AS categories_ecriture)), false))))))
  with check ((COALESCE((SELECT public.is_admin()), false) OR ((coach_id IS NOT NULL) AND (coach_id IN ( SELECT coach_ids_portee() AS coach_ids_portee)) AND (((category = 'nutrition'::text) AND COALESCE(('nutrition'::text IN ( SELECT categories_ecriture() AS categories_ecriture)), false)) OR ((category = 'entrainement'::text) AND COALESCE(('entrainement'::text IN ( SELECT categories_ecriture() AS categories_ecriture)), false)) OR ((category = 'administratif'::text) AND COALESCE(('suivi_eleve'::text IN ( SELECT categories_ecriture() AS categories_ecriture)), false))))));

-- ── exercise_feedback ───────────────────────────────────────────────────────
alter policy exercise_feedback_student_or_staff_delete on public.exercise_feedback
  using (((student_id = (SELECT public.current_student_id())) OR (student_id IN ( SELECT student_ids_entrainement_ecriture() AS student_ids_entrainement_ecriture))));
alter policy exercise_feedback_student_or_staff_insert on public.exercise_feedback
  with check (((student_id = (SELECT public.current_student_id())) OR (student_id IN ( SELECT student_ids_entrainement_ecriture() AS student_ids_entrainement_ecriture))));
alter policy exercise_feedback_student_or_staff_select on public.exercise_feedback
  using (((student_id = (SELECT public.current_student_id())) OR (student_id IN ( SELECT student_ids_entrainement_lecture() AS student_ids_entrainement_lecture))));
alter policy exercise_feedback_student_or_staff_update on public.exercise_feedback
  using (((student_id = (SELECT public.current_student_id())) OR (student_id IN ( SELECT student_ids_entrainement_ecriture() AS student_ids_entrainement_ecriture))))
  with check (((student_id = (SELECT public.current_student_id())) OR (student_id IN ( SELECT student_ids_entrainement_ecriture() AS student_ids_entrainement_ecriture))));

-- ── exercise_library ────────────────────────────────────────────────────────
alter policy exercise_library_manage_staff_delete on public.exercise_library
  using (((SELECT public.est_staff_global()) OR ((coach_id IS NOT NULL) AND (coach_id IN ( SELECT coach_ids_portee() AS coach_ids_portee)) AND ('entrainement'::text IN ( SELECT categories_ecriture() AS categories_ecriture)))));
alter policy exercise_library_manage_staff_insert on public.exercise_library
  with check (((SELECT public.est_staff_global()) OR ((coach_id IS NOT NULL) AND (coach_id IN ( SELECT coach_ids_portee() AS coach_ids_portee)) AND ('entrainement'::text IN ( SELECT categories_ecriture() AS categories_ecriture)))));
alter policy exercise_library_manage_staff_select on public.exercise_library
  using (((SELECT public.est_staff_global()) OR ((coach_id IS NOT NULL) AND (coach_id IN ( SELECT coach_ids_portee() AS coach_ids_portee)) AND ('entrainement'::text IN ( SELECT categories_lecture() AS categories_lecture)))));
alter policy exercise_library_manage_staff_update on public.exercise_library
  using (((SELECT public.est_staff_global()) OR ((coach_id IS NOT NULL) AND (coach_id IN ( SELECT coach_ids_portee() AS coach_ids_portee)) AND ('entrainement'::text IN ( SELECT categories_ecriture() AS categories_ecriture)))))
  with check (((SELECT public.est_staff_global()) OR ((coach_id IS NOT NULL) AND (coach_id IN ( SELECT coach_ids_portee() AS coach_ids_portee)) AND ('entrainement'::text IN ( SELECT categories_ecriture() AS categories_ecriture)))));

-- ── exercise_set_feedback ───────────────────────────────────────────────────
alter policy exercise_set_feedback_student_or_staff_delete on public.exercise_set_feedback
  using (((student_id = (SELECT public.current_student_id())) OR (student_id IN ( SELECT student_ids_entrainement_ecriture() AS student_ids_entrainement_ecriture))));
alter policy exercise_set_feedback_student_or_staff_insert on public.exercise_set_feedback
  with check (((student_id = (SELECT public.current_student_id())) OR (student_id IN ( SELECT student_ids_entrainement_ecriture() AS student_ids_entrainement_ecriture))));
alter policy exercise_set_feedback_student_or_staff_select on public.exercise_set_feedback
  using (((student_id = (SELECT public.current_student_id())) OR (student_id IN ( SELECT student_ids_entrainement_lecture() AS student_ids_entrainement_lecture))));
alter policy exercise_set_feedback_student_or_staff_update on public.exercise_set_feedback
  using (((student_id = (SELECT public.current_student_id())) OR (student_id IN ( SELECT student_ids_entrainement_ecriture() AS student_ids_entrainement_ecriture))))
  with check (((student_id = (SELECT public.current_student_id())) OR (student_id IN ( SELECT student_ids_entrainement_ecriture() AS student_ids_entrainement_ecriture))));

-- ── food_aliases ────────────────────────────────────────────────────────────
alter policy food_aliases_manage_admin on public.food_aliases
  using ((SELECT public.is_admin()))
  with check ((SELECT public.is_admin()));
alter policy food_aliases_manage_own_coach on public.food_aliases
  using ((EXISTS ( SELECT 1
   FROM food_catalog f
  WHERE ((f.id = food_aliases.food_id) AND (f.owner_coach_id IS NOT NULL) AND (f.owner_coach_id = (SELECT public.current_coach_id()))))))
  with check ((EXISTS ( SELECT 1
   FROM food_catalog f
  WHERE ((f.id = food_aliases.food_id) AND (f.owner_coach_id IS NOT NULL) AND (f.owner_coach_id = (SELECT public.current_coach_id()))))));

-- ── food_catalog ────────────────────────────────────────────────────────────
alter policy food_catalog_manage_admin on public.food_catalog
  using ((SELECT public.is_admin()))
  with check ((SELECT public.is_admin()));
alter policy food_catalog_manage_own_coach on public.food_catalog
  using (((owner_coach_id IS NOT NULL) AND (owner_coach_id = (SELECT public.current_coach_id()))))
  with check (((owner_coach_id IS NOT NULL) AND (owner_coach_id = (SELECT public.current_coach_id()))));

-- ── food_catalog_retail_review ──────────────────────────────────────────────
alter policy food_catalog_retail_review_select_admin on public.food_catalog_retail_review
  using ((SELECT public.is_admin()));

-- ── food_favorites ──────────────────────────────────────────────────────────
alter policy food_favorites_crud_own_student on public.food_favorites
  using ((student_id = (SELECT public.current_student_id())))
  with check ((student_id = (SELECT public.current_student_id())));
alter policy food_favorites_manage_admin on public.food_favorites
  using ((SELECT public.is_admin()))
  with check ((SELECT public.is_admin()));

-- ── food_list_items ─────────────────────────────────────────────────────────
alter policy food_list_items_manage_admin on public.food_list_items
  using ((SELECT public.is_admin()))
  with check ((SELECT public.is_admin()));
alter policy food_list_items_manage_own_coach on public.food_list_items
  using ((EXISTS ( SELECT 1
   FROM food_lists l
  WHERE ((l.id = food_list_items.list_id) AND (l.coach_id = (SELECT public.current_coach_id()))))))
  with check ((EXISTS ( SELECT 1
   FROM food_lists l
  WHERE ((l.id = food_list_items.list_id) AND (l.coach_id = (SELECT public.current_coach_id()))))));

-- ── food_lists ──────────────────────────────────────────────────────────────
alter policy food_lists_manage_admin on public.food_lists
  using ((SELECT public.is_admin()))
  with check ((SELECT public.is_admin()));
alter policy food_lists_manage_own_coach on public.food_lists
  using ((coach_id = (SELECT public.current_coach_id())))
  with check ((coach_id = (SELECT public.current_coach_id())));

-- ── food_price_estimates ────────────────────────────────────────────────────
alter policy food_price_estimates_manage_admin on public.food_price_estimates
  using ((SELECT public.is_admin()))
  with check ((SELECT public.is_admin()));

-- ── legal_consents ──────────────────────────────────────────────────────────
alter policy legal_consents_insert_own_health_or_staff on public.legal_consents
  with check ((((student_id = (SELECT public.current_student_id())) AND (consent_type = 'sante_onboarding'::text)) OR (student_id IN ( SELECT student_ids_suivi_eleve_ecriture() AS student_ids_suivi_eleve_ecriture))));
alter policy legal_consents_select_self_or_staff on public.legal_consents
  using (((student_id = (SELECT public.current_student_id())) OR (student_id IN ( SELECT student_ids_suivi_eleve_lecture() AS student_ids_suivi_eleve_lecture))));

-- ── meal_entries ────────────────────────────────────────────────────────────
alter policy meal_entries_crud_own_student on public.meal_entries
  using ((student_id = (SELECT public.current_student_id())))
  with check ((student_id = (SELECT public.current_student_id())));
alter policy meal_entries_manage_admin on public.meal_entries
  using ((SELECT public.is_admin()))
  with check ((SELECT public.is_admin()));

-- ── meal_photo_analyses ─────────────────────────────────────────────────────
alter policy meal_photo_analyses_manage_admin on public.meal_photo_analyses
  using ((SELECT public.is_admin()))
  with check ((SELECT public.is_admin()));
alter policy meal_photo_analyses_read_own_student on public.meal_photo_analyses
  using ((student_id = (SELECT public.current_student_id())));

-- ── newsletter_subscribers ──────────────────────────────────────────────────
alter policy newsletter_subscribers_delete_staff on public.newsletter_subscribers
  using ((SELECT public.est_staff_global()));
alter policy newsletter_subscribers_select_staff on public.newsletter_subscribers
  using ((SELECT public.est_staff_global()));
alter policy newsletter_subscribers_update_staff on public.newsletter_subscribers
  using ((SELECT public.est_staff_global()))
  with check ((SELECT public.est_staff_global()));

-- ── nutrition_days ──────────────────────────────────────────────────────────
alter policy nutrition_days_update_self on public.nutrition_days
  with check ((EXISTS ( SELECT 1
   FROM nutrition_plans p
  WHERE ((p.id = nutrition_days.plan_id) AND (p.student_id = (SELECT public.current_student_id())) AND (p.status <> 'prochain'::text)))));

-- ── nutrition_plans ─────────────────────────────────────────────────────────
alter policy nutrition_plans_delete_own_coach on public.nutrition_plans
  using (((NOT ( SELECT is_admin() AS is_admin)) AND (student_id IS NULL) AND (coach_id IS NOT NULL) AND (coach_id = ( SELECT current_coach_id() AS current_coach_id)) AND (SELECT public.est_staff_global())));
alter policy nutrition_plans_insert_own_coach on public.nutrition_plans
  with check (((NOT ( SELECT is_admin() AS is_admin)) AND (((student_id IS NOT NULL) AND (student_id IN ( SELECT student_ids_nutrition_ecriture() AS student_ids_nutrition_ecriture))) OR ((student_id IS NULL) AND (coach_id IS NOT NULL) AND (coach_id = ( SELECT current_coach_id() AS current_coach_id)) AND (SELECT public.est_staff_global())))));
alter policy nutrition_plans_select_own_coach on public.nutrition_plans
  using ((((student_id IS NOT NULL) AND (student_id IN ( SELECT student_ids_nutrition_lecture() AS student_ids_nutrition_lecture))) OR ((student_id IS NULL) AND (coach_id IS NOT NULL) AND (coach_id = ( SELECT current_coach_id() AS current_coach_id)) AND COALESCE((SELECT public.est_staff_global()), false))));
alter policy nutrition_plans_update_own_coach on public.nutrition_plans
  using ((((student_id IS NOT NULL) AND (student_id IN ( SELECT student_ids_nutrition_ecriture() AS student_ids_nutrition_ecriture))) OR ((student_id IS NULL) AND (coach_id IS NOT NULL) AND (coach_id = ( SELECT current_coach_id() AS current_coach_id)) AND COALESCE((SELECT public.est_staff_global()), false))))
  with check ((((student_id IS NOT NULL) AND (student_id IN ( SELECT student_ids_nutrition_ecriture() AS student_ids_nutrition_ecriture))) OR ((student_id IS NULL) AND (coach_id IS NOT NULL) AND (coach_id = ( SELECT current_coach_id() AS current_coach_id)) AND COALESCE((SELECT public.est_staff_global()), false))));

-- ── nutrition_recipe_ingredients ────────────────────────────────────────────
alter policy nutrition_recipe_ingredients_manage_admin on public.nutrition_recipe_ingredients
  using ((SELECT public.is_admin()))
  with check ((SELECT public.is_admin()));
alter policy nutrition_recipe_ingredients_manage_own_coach on public.nutrition_recipe_ingredients
  using ((EXISTS ( SELECT 1
   FROM nutrition_recipes r
  WHERE ((r.id = nutrition_recipe_ingredients.recipe_id) AND (r.coach_id = (SELECT public.current_coach_id()))))))
  with check ((EXISTS ( SELECT 1
   FROM nutrition_recipes r
  WHERE ((r.id = nutrition_recipe_ingredients.recipe_id) AND (r.coach_id = (SELECT public.current_coach_id()))))));
alter policy nutrition_recipe_ingredients_select_student on public.nutrition_recipe_ingredients
  using ((EXISTS ( SELECT 1
   FROM (nutrition_recipes r
     JOIN nutrition_plans p ON ((p.coach_id = r.coach_id)))
  WHERE ((r.id = nutrition_recipe_ingredients.recipe_id) AND (r.status = 'active'::text) AND (p.student_id = (SELECT public.current_student_id())) AND (p.status <> 'prochain'::text) AND (p.coach_id IS NOT NULL)))));

-- ── nutrition_recipe_tags ───────────────────────────────────────────────────
alter policy nutrition_recipe_tags_manage_admin on public.nutrition_recipe_tags
  using ((SELECT public.is_admin()))
  with check ((SELECT public.is_admin()));
alter policy nutrition_recipe_tags_manage_own_coach on public.nutrition_recipe_tags
  using ((EXISTS ( SELECT 1
   FROM nutrition_recipes r
  WHERE ((r.id = nutrition_recipe_tags.recipe_id) AND (r.coach_id = (SELECT public.current_coach_id()))))))
  with check ((EXISTS ( SELECT 1
   FROM nutrition_recipes r
  WHERE ((r.id = nutrition_recipe_tags.recipe_id) AND (r.coach_id = (SELECT public.current_coach_id()))))));
alter policy nutrition_recipe_tags_select_student on public.nutrition_recipe_tags
  using ((EXISTS ( SELECT 1
   FROM (nutrition_recipes r
     JOIN nutrition_plans p ON ((p.coach_id = r.coach_id)))
  WHERE ((r.id = nutrition_recipe_tags.recipe_id) AND (r.status = 'active'::text) AND (p.student_id = (SELECT public.current_student_id())) AND (p.status <> 'prochain'::text) AND (p.coach_id IS NOT NULL)))));

-- ── nutrition_recipes ───────────────────────────────────────────────────────
alter policy nutrition_recipes_manage_admin on public.nutrition_recipes
  using ((SELECT public.is_admin()))
  with check ((SELECT public.is_admin()));
alter policy nutrition_recipes_manage_own_coach on public.nutrition_recipes
  using ((coach_id = (SELECT public.current_coach_id())))
  with check ((coach_id = (SELECT public.current_coach_id())));
alter policy nutrition_recipes_select_student on public.nutrition_recipes
  using (((status = 'active'::text) AND (EXISTS ( SELECT 1
   FROM nutrition_plans p
  WHERE ((p.student_id = (SELECT public.current_student_id())) AND (p.status <> 'prochain'::text) AND (p.coach_id IS NOT NULL) AND (p.coach_id = nutrition_recipes.coach_id))))));

-- ── payment_entries ─────────────────────────────────────────────────────────
alter policy payment_entries_select_self_or_staff on public.payment_entries
  using (((student_id = (SELECT public.current_student_id())) OR ( SELECT is_admin() AS is_admin)));

-- ── payments ────────────────────────────────────────────────────────────────
alter policy payments_select_self_or_staff on public.payments
  using (((student_id = (SELECT public.current_student_id())) OR ( SELECT is_admin() AS is_admin)));

-- ── photo_ia_autorisations ──────────────────────────────────────────────────
alter policy photo_ia_autorisations_lecture_eleve on public.photo_ia_autorisations
  using ((student_id = (SELECT public.current_student_id())));

-- ── planned_meal_items ──────────────────────────────────────────────────────
alter policy planned_meal_items_manage_admin on public.planned_meal_items
  using ((SELECT public.is_admin()))
  with check ((SELECT public.is_admin()));
alter policy planned_meal_items_select_own_student on public.planned_meal_items
  using ((student_id = (SELECT public.current_student_id())));

-- ── planned_meal_skipped_slots ──────────────────────────────────────────────
alter policy planned_meal_skipped_slots_manage_admin on public.planned_meal_skipped_slots
  using ((SELECT public.is_admin()))
  with check ((SELECT public.is_admin()));
alter policy planned_meal_skipped_slots_select_own_student on public.planned_meal_skipped_slots
  using ((student_id = (SELECT public.current_student_id())));

-- ── planned_meals ───────────────────────────────────────────────────────────
alter policy planned_meals_manage_admin on public.planned_meals
  using ((SELECT public.is_admin()))
  with check ((SELECT public.is_admin()));
alter policy planned_meals_select_own_student on public.planned_meals
  using ((student_id = (SELECT public.current_student_id())));

-- ── profiles ────────────────────────────────────────────────────────────────
alter policy profiles_insert_self_or_admin on public.profiles
  with check (((user_id = (SELECT auth.uid())) OR ( SELECT is_admin() AS is_admin)));
alter policy profiles_select_self_or_staff on public.profiles
  using (((user_id = (SELECT auth.uid())) OR ( SELECT is_admin() AS is_admin)));
alter policy profiles_update_self_or_admin on public.profiles
  using (((user_id = (SELECT auth.uid())) OR ( SELECT is_admin() AS is_admin)))
  with check (((user_id = (SELECT auth.uid())) OR ( SELECT is_admin() AS is_admin)));

-- ── program_exercise_progression ────────────────────────────────────────────
alter policy program_exercise_progression_select_assigned_student on public.program_exercise_progression
  using ((EXISTS ( SELECT 1
   FROM (assignments a
     JOIN programs p ON ((p.id = a.content_id)))
  WHERE ((a.content_type = 'programme'::text) AND (a.content_id = program_exercise_progression.program_id) AND (a.student_id = (SELECT public.current_student_id())) AND (p.publication_status = 'published'::text)))));

-- ── program_weeks ───────────────────────────────────────────────────────────
alter policy program_weeks_select_assigned_student on public.program_weeks
  using ((EXISTS ( SELECT 1
   FROM (assignments a
     JOIN programs p ON ((p.id = a.content_id)))
  WHERE ((a.content_type = 'programme'::text) AND (a.content_id = program_weeks.program_id) AND (a.student_id = (SELECT public.current_student_id())) AND (p.publication_status = 'published'::text)))));

-- ── programs ────────────────────────────────────────────────────────────────
alter policy programs_manage_staff_delete on public.programs
  using ((((owner_student_id IS NOT NULL) AND (owner_student_id IN ( SELECT student_ids_entrainement_ecriture() AS student_ids_entrainement_ecriture))) OR ((owner_student_id IS NULL) AND (COALESCE((SELECT public.is_admin()), false) OR ((coach_id IS NOT NULL) AND (coach_id IN ( SELECT coach_ids_portee() AS coach_ids_portee)) AND COALESCE(('entrainement'::text IN ( SELECT categories_ecriture() AS categories_ecriture)), false))))));
alter policy programs_manage_staff_insert on public.programs
  with check ((((owner_student_id IS NOT NULL) AND (owner_student_id IN ( SELECT student_ids_entrainement_ecriture() AS student_ids_entrainement_ecriture))) OR ((owner_student_id IS NULL) AND (COALESCE((SELECT public.is_admin()), false) OR ((coach_id IS NOT NULL) AND (coach_id IN ( SELECT coach_ids_portee() AS coach_ids_portee)) AND COALESCE(('entrainement'::text IN ( SELECT categories_ecriture() AS categories_ecriture)), false))))));
alter policy programs_manage_staff_select on public.programs
  using ((((owner_student_id IS NOT NULL) AND (owner_student_id IN ( SELECT student_ids_entrainement_lecture() AS student_ids_entrainement_lecture))) OR ((owner_student_id IS NULL) AND (COALESCE((SELECT public.is_admin()), false) OR ((coach_id IS NOT NULL) AND (coach_id IN ( SELECT coach_ids_portee() AS coach_ids_portee)) AND COALESCE(('entrainement'::text IN ( SELECT categories_lecture() AS categories_lecture)), false))))));
alter policy programs_manage_staff_update on public.programs
  using ((((owner_student_id IS NOT NULL) AND (owner_student_id IN ( SELECT student_ids_entrainement_ecriture() AS student_ids_entrainement_ecriture))) OR ((owner_student_id IS NULL) AND (COALESCE((SELECT public.is_admin()), false) OR ((coach_id IS NOT NULL) AND (coach_id IN ( SELECT coach_ids_portee() AS coach_ids_portee)) AND COALESCE(('entrainement'::text IN ( SELECT categories_ecriture() AS categories_ecriture)), false))))))
  with check ((((owner_student_id IS NOT NULL) AND (owner_student_id IN ( SELECT student_ids_entrainement_ecriture() AS student_ids_entrainement_ecriture))) OR ((owner_student_id IS NULL) AND (COALESCE((SELECT public.is_admin()), false) OR ((coach_id IS NOT NULL) AND (coach_id IN ( SELECT coach_ids_portee() AS coach_ids_portee)) AND COALESCE(('entrainement'::text IN ( SELECT categories_ecriture() AS categories_ecriture)), false))))));
alter policy programs_select_assigned_student on public.programs
  using (((publication_status = 'published'::text) AND (EXISTS ( SELECT 1
   FROM assignments a
  WHERE ((a.content_type = 'programme'::text) AND (a.content_id = programs.id) AND (a.student_id = (SELECT public.current_student_id())))))));

-- ── progress_photos ─────────────────────────────────────────────────────────
alter policy progress_photos_student_or_staff_delete on public.progress_photos
  using (((student_id = (SELECT public.current_student_id())) OR (student_id IN ( SELECT student_ids_suivi_eleve_ecriture() AS student_ids_suivi_eleve_ecriture))));
alter policy progress_photos_student_or_staff_insert on public.progress_photos
  with check (((student_id = (SELECT public.current_student_id())) OR (student_id IN ( SELECT student_ids_suivi_eleve_ecriture() AS student_ids_suivi_eleve_ecriture))));
alter policy progress_photos_student_or_staff_select on public.progress_photos
  using (((student_id = (SELECT public.current_student_id())) OR (student_id IN ( SELECT student_ids_suivi_eleve_lecture() AS student_ids_suivi_eleve_lecture))));
alter policy progress_photos_student_or_staff_update on public.progress_photos
  using (((student_id = (SELECT public.current_student_id())) OR (student_id IN ( SELECT student_ids_suivi_eleve_ecriture() AS student_ids_suivi_eleve_ecriture))))
  with check (((student_id = (SELECT public.current_student_id())) OR (student_id IN ( SELECT student_ids_suivi_eleve_ecriture() AS student_ids_suivi_eleve_ecriture))));

-- ── session_templates ───────────────────────────────────────────────────────
alter policy session_templates_manage_staff_delete on public.session_templates
  using (((SELECT public.est_staff_global()) OR ((coach_id IS NOT NULL) AND (coach_id IN ( SELECT coach_ids_portee() AS coach_ids_portee)) AND ('entrainement'::text IN ( SELECT categories_ecriture() AS categories_ecriture)))));
alter policy session_templates_manage_staff_insert on public.session_templates
  with check (((SELECT public.est_staff_global()) OR ((coach_id IS NOT NULL) AND (coach_id IN ( SELECT coach_ids_portee() AS coach_ids_portee)) AND ('entrainement'::text IN ( SELECT categories_ecriture() AS categories_ecriture)))));
alter policy session_templates_manage_staff_select on public.session_templates
  using (((SELECT public.est_staff_global()) OR ((coach_id IS NOT NULL) AND (coach_id IN ( SELECT coach_ids_portee() AS coach_ids_portee)) AND ('entrainement'::text IN ( SELECT categories_lecture() AS categories_lecture)))));
alter policy session_templates_manage_staff_update on public.session_templates
  using (((SELECT public.est_staff_global()) OR ((coach_id IS NOT NULL) AND (coach_id IN ( SELECT coach_ids_portee() AS coach_ids_portee)) AND ('entrainement'::text IN ( SELECT categories_ecriture() AS categories_ecriture)))))
  with check (((SELECT public.est_staff_global()) OR ((coach_id IS NOT NULL) AND (coach_id IN ( SELECT coach_ids_portee() AS coach_ids_portee)) AND ('entrainement'::text IN ( SELECT categories_ecriture() AS categories_ecriture)))));

-- ── shopping_list_items ─────────────────────────────────────────────────────
alter policy shopping_list_items_delete_manual_own_student on public.shopping_list_items
  using (((student_id = (SELECT public.current_student_id())) AND (source = 'manual'::text)));
alter policy shopping_list_items_insert_manual_own_student on public.shopping_list_items
  with check (((student_id = (SELECT public.current_student_id())) AND (source = 'manual'::text)));
alter policy shopping_list_items_manage_admin on public.shopping_list_items
  using ((SELECT public.is_admin()))
  with check ((SELECT public.is_admin()));
alter policy shopping_list_items_select_own_student on public.shopping_list_items
  using ((student_id = (SELECT public.current_student_id())));
alter policy shopping_list_items_update_own_student on public.shopping_list_items
  using ((student_id = (SELECT public.current_student_id())))
  with check ((student_id = (SELECT public.current_student_id())));

-- ── shopping_lists ──────────────────────────────────────────────────────────
alter policy shopping_lists_manage_admin on public.shopping_lists
  using ((SELECT public.is_admin()))
  with check ((SELECT public.is_admin()));
alter policy shopping_lists_select_own_student on public.shopping_lists
  using ((student_id = (SELECT public.current_student_id())));
alter policy shopping_lists_update_budget_own_student on public.shopping_lists
  using ((student_id = (SELECT public.current_student_id())))
  with check ((student_id = (SELECT public.current_student_id())));

-- ── stripe_payments ─────────────────────────────────────────────────────────
alter policy stripe_payments_select_own_student on public.stripe_payments
  using ((student_id = (SELECT public.current_student_id())));

-- ── student_profiles ────────────────────────────────────────────────────────
alter policy "Students can read own student profile" on public.student_profiles
  using ((EXISTS ( SELECT 1
   FROM students s
  WHERE ((s.id = student_profiles.student_id) AND (s.user_id = (SELECT auth.uid()))))));
alter policy "Students can update own student profile" on public.student_profiles
  using ((EXISTS ( SELECT 1
   FROM students s
  WHERE ((s.id = student_profiles.student_id) AND (s.user_id = (SELECT auth.uid()))))))
  with check ((EXISTS ( SELECT 1
   FROM students s
  WHERE ((s.id = student_profiles.student_id) AND (s.user_id = (SELECT auth.uid()))))));
alter policy student_profiles_manage_self_or_staff_delete on public.student_profiles
  using (((student_id = (SELECT public.current_student_id())) OR (student_id IN ( SELECT student_ids_suivi_eleve_ecriture() AS student_ids_suivi_eleve_ecriture))));
alter policy student_profiles_manage_self_or_staff_insert on public.student_profiles
  with check (((student_id = (SELECT public.current_student_id())) OR (student_id IN ( SELECT student_ids_suivi_eleve_ecriture() AS student_ids_suivi_eleve_ecriture))));
alter policy student_profiles_manage_self_or_staff_select on public.student_profiles
  using (((student_id = (SELECT public.current_student_id())) OR (student_id IN ( SELECT student_ids_suivi_eleve_lecture() AS student_ids_suivi_eleve_lecture))));
alter policy student_profiles_manage_self_or_staff_update on public.student_profiles
  using (((student_id = (SELECT public.current_student_id())) OR (student_id IN ( SELECT student_ids_suivi_eleve_ecriture() AS student_ids_suivi_eleve_ecriture))))
  with check (((student_id = (SELECT public.current_student_id())) OR (student_id IN ( SELECT student_ids_suivi_eleve_ecriture() AS student_ids_suivi_eleve_ecriture))));

-- ── student_selected_store ──────────────────────────────────────────────────
alter policy student_selected_store_delete_own_student on public.student_selected_store
  using ((student_id = (SELECT public.current_student_id())));
alter policy student_selected_store_insert_own_student on public.student_selected_store
  with check ((student_id = (SELECT public.current_student_id())));
alter policy student_selected_store_manage_admin on public.student_selected_store
  using ((SELECT public.is_admin()))
  with check ((SELECT public.is_admin()));
alter policy student_selected_store_select_own_student on public.student_selected_store
  using ((student_id = (SELECT public.current_student_id())));
alter policy student_selected_store_update_own_student on public.student_selected_store
  using ((student_id = (SELECT public.current_student_id())))
  with check ((student_id = (SELECT public.current_student_id())));

-- ── students ────────────────────────────────────────────────────────────────
alter policy "Students can read own student row" on public.students
  using ((user_id = (SELECT auth.uid())));
alter policy students_manage_staff on public.students
  with check ((COALESCE((SELECT public.est_staff_global()), false) AND ((coach_id IS NULL) OR (coach_id IN ( SELECT coach_ids_portee() AS coach_ids_portee)))));
alter policy students_select_self_or_staff on public.students
  using (((user_id = (SELECT auth.uid())) OR COALESCE((SELECT public.is_admin()), false) OR ((NOT COALESCE((SELECT public.is_admin()), false)) AND COALESCE(((SELECT public.staff_role()) = ANY (ARRAY['admin'::text, 'assistant'::text])), false) AND (coach_id IS NOT NULL) AND (coach_id = ( SELECT current_staff_id() AS current_staff_id))) OR (id IN ( SELECT student_ids_collaborateur() AS student_ids_collaborateur))));
alter policy students_update_self_or_staff on public.students
  using (((user_id = (SELECT auth.uid())) OR (id IN ( SELECT student_ids_suivi_eleve_ecriture() AS student_ids_suivi_eleve_ecriture))))
  with check (((user_id = (SELECT auth.uid())) OR (id IN ( SELECT student_ids_suivi_eleve_ecriture() AS student_ids_suivi_eleve_ecriture))));

-- ── subscriptions ───────────────────────────────────────────────────────────
alter policy subscriptions_select_own_student on public.subscriptions
  using ((student_id = (SELECT public.current_student_id())));

-- ── training_blocks ─────────────────────────────────────────────────────────
alter policy training_blocks_select_assigned_student on public.training_blocks
  using ((EXISTS ( SELECT 1
   FROM ((workout_sessions s
     JOIN programs p ON ((p.id = s.program_id)))
     JOIN assignments a ON (((a.content_type = 'programme'::text) AND (a.content_id = p.id))))
  WHERE ((s.id = training_blocks.session_id) AND (a.student_id = (SELECT public.current_student_id())) AND (p.publication_status = 'published'::text)))));

-- ── training_prescriptions ──────────────────────────────────────────────────
alter policy training_prescriptions_select_assigned_student on public.training_prescriptions
  using (((EXISTS ( SELECT 1
   FROM (((workout_exercises e
     JOIN workout_sessions s ON ((s.id = e.session_id)))
     JOIN programs p ON ((p.id = s.program_id)))
     JOIN assignments a ON (((a.content_type = 'programme'::text) AND (a.content_id = p.id))))
  WHERE ((e.id = training_prescriptions.exercise_id) AND (a.student_id = (SELECT public.current_student_id())) AND (p.publication_status = 'published'::text)))) OR (EXISTS ( SELECT 1
   FROM (((training_blocks b
     JOIN workout_sessions s ON ((s.id = b.session_id)))
     JOIN programs p ON ((p.id = s.program_id)))
     JOIN assignments a ON (((a.content_type = 'programme'::text) AND (a.content_id = p.id))))
  WHERE ((b.id = training_prescriptions.block_id) AND (a.student_id = (SELECT public.current_student_id())) AND (p.publication_status = 'published'::text))))));

-- ── weight_entries ──────────────────────────────────────────────────────────
alter policy "Students can insert own weight entries" on public.weight_entries
  with check ((EXISTS ( SELECT 1
   FROM students s
  WHERE ((s.id = weight_entries.student_id) AND (s.user_id = (SELECT auth.uid()))))));
alter policy "Students can read own weight entries" on public.weight_entries
  using ((EXISTS ( SELECT 1
   FROM students s
  WHERE ((s.id = weight_entries.student_id) AND (s.user_id = (SELECT auth.uid()))))));
alter policy "Students can update own weight entries" on public.weight_entries
  using ((EXISTS ( SELECT 1
   FROM students s
  WHERE ((s.id = weight_entries.student_id) AND (s.user_id = (SELECT auth.uid()))))))
  with check ((EXISTS ( SELECT 1
   FROM students s
  WHERE ((s.id = weight_entries.student_id) AND (s.user_id = (SELECT auth.uid()))))));
alter policy weight_entries_student_or_staff_delete on public.weight_entries
  using (((student_id = (SELECT public.current_student_id())) OR (student_id IN ( SELECT student_ids_suivi_eleve_ecriture() AS student_ids_suivi_eleve_ecriture))));
alter policy weight_entries_student_or_staff_insert on public.weight_entries
  with check (((student_id = (SELECT public.current_student_id())) OR (student_id IN ( SELECT student_ids_suivi_eleve_ecriture() AS student_ids_suivi_eleve_ecriture))));
alter policy weight_entries_student_or_staff_select on public.weight_entries
  using (((student_id = (SELECT public.current_student_id())) OR (student_id IN ( SELECT student_ids_suivi_eleve_lecture() AS student_ids_suivi_eleve_lecture))));
alter policy weight_entries_student_or_staff_update on public.weight_entries
  using (((student_id = (SELECT public.current_student_id())) OR (student_id IN ( SELECT student_ids_suivi_eleve_ecriture() AS student_ids_suivi_eleve_ecriture))))
  with check (((student_id = (SELECT public.current_student_id())) OR (student_id IN ( SELECT student_ids_suivi_eleve_ecriture() AS student_ids_suivi_eleve_ecriture))));

-- ── workout_exercises ───────────────────────────────────────────────────────
alter policy workout_exercises_select_assigned_student on public.workout_exercises
  using ((EXISTS ( SELECT 1
   FROM ((workout_sessions s
     JOIN programs p ON ((p.id = s.program_id)))
     JOIN assignments a ON (((a.content_type = 'programme'::text) AND (a.content_id = s.program_id))))
  WHERE ((s.id = workout_exercises.session_id) AND (a.student_id = (SELECT public.current_student_id())) AND (p.publication_status = 'published'::text)))));

-- ── workout_feedback ────────────────────────────────────────────────────────
alter policy workout_feedback_student_or_staff_delete on public.workout_feedback
  using (((student_id = (SELECT public.current_student_id())) OR (student_id IN ( SELECT student_ids_entrainement_ecriture() AS student_ids_entrainement_ecriture))));
alter policy workout_feedback_student_or_staff_insert on public.workout_feedback
  with check (((student_id = (SELECT public.current_student_id())) OR (student_id IN ( SELECT student_ids_entrainement_ecriture() AS student_ids_entrainement_ecriture))));
alter policy workout_feedback_student_or_staff_select on public.workout_feedback
  using (((student_id = (SELECT public.current_student_id())) OR (student_id IN ( SELECT student_ids_entrainement_lecture() AS student_ids_entrainement_lecture))));
alter policy workout_feedback_student_or_staff_update on public.workout_feedback
  using (((student_id = (SELECT public.current_student_id())) OR (student_id IN ( SELECT student_ids_entrainement_ecriture() AS student_ids_entrainement_ecriture))))
  with check (((student_id = (SELECT public.current_student_id())) OR (student_id IN ( SELECT student_ids_entrainement_ecriture() AS student_ids_entrainement_ecriture))));

-- ── workout_sessions ────────────────────────────────────────────────────────
alter policy workout_sessions_select_assigned_student on public.workout_sessions
  using ((EXISTS ( SELECT 1
   FROM (assignments a
     JOIN programs p ON ((p.id = a.content_id)))
  WHERE ((a.content_type = 'programme'::text) AND (a.content_id = workout_sessions.program_id) AND (a.student_id = (SELECT public.current_student_id())) AND (p.publication_status = 'published'::text)))));

-- ════════════════════════════════════════════════════════════════════════════
-- 5. POSTCONDITIONS
-- ════════════════════════════════════════════════════════════════════════════
create temp table vague1_attendu_apres (t text, p text, h text) on commit drop;
insert into vague1_attendu_apres (t, p, h) values
    ('activity_events', 'activity_events_insert_own_student', 'c8538782349a643be81f32760fb03c1d'),
    ('activity_events', 'activity_events_student_insert_own', '83f35fd44cb2f2742485cf3c09d03949'),
    ('assignments', 'assignments_select_self_or_staff', 'fabf6eeb18ad5fc0ca8b21926764faed'),
    ('billing_customers', 'billing_customers_select_own_student', 'f3004ef99326621d41039b3588eea3aa'),
    ('body_measurements', 'body_measurements_student_or_staff_delete', '2942b39a0b351ab39ab6ca990907a7b5'),
    ('body_measurements', 'body_measurements_student_or_staff_insert', 'fde4da779ac72bf45398a29ab440b157'),
    ('body_measurements', 'body_measurements_student_or_staff_select', '6476cbdba8265b4eb3613b0e812b0bfe'),
    ('body_measurements', 'body_measurements_student_or_staff_update', 'ef52b7248f976f81f149f84e8a3eb7c5'),
    ('consumed_meals', 'consumed_meals_manage_admin', '056b9f6ef4c91a78bc67093ef7ccf038'),
    ('consumed_meals', 'consumed_meals_read_own_student', '0f48d1f796532bd9ef2d12dfd6a9d8f3'),
    ('custom_measurements', 'custom_measurements_student_or_staff_delete', '2942b39a0b351ab39ab6ca990907a7b5'),
    ('custom_measurements', 'custom_measurements_student_or_staff_insert', 'fde4da779ac72bf45398a29ab440b157'),
    ('custom_measurements', 'custom_measurements_student_or_staff_select', '6476cbdba8265b4eb3613b0e812b0bfe'),
    ('custom_measurements', 'custom_measurements_student_or_staff_update', 'ef52b7248f976f81f149f84e8a3eb7c5'),
    ('document_levels', 'document_levels_manage_staff_delete', '29d4aaca20c3a44de2f90e20fa6e3146'),
    ('document_levels', 'document_levels_manage_staff_insert', '5eecc17d2aa8af2e985070d779996d20'),
    ('document_levels', 'document_levels_manage_staff_select', 'f77f189f99a5a4854494a9281d8d05b5'),
    ('document_levels', 'document_levels_manage_staff_update', '38f467fd1f2ad29b6a0d7bc6db37615f'),
    ('documents', 'documents_manage_staff_delete', 'aa725ab01d3ad71d81ad235da8d1f797'),
    ('documents', 'documents_manage_staff_insert', '24ba595c6e9608a15f74e7b58fb02992'),
    ('documents', 'documents_manage_staff_select', '83fe09b9cbd46059e8a12b47523fb6ac'),
    ('documents', 'documents_manage_staff_update', '535cec0f5afeb5441ca6552baa7ba8b1'),
    ('exercise_feedback', 'exercise_feedback_student_or_staff_delete', '2921e9ffb3394cd7c72d48ca380a61ae'),
    ('exercise_feedback', 'exercise_feedback_student_or_staff_insert', 'a1548b9c3225df8dede26ed707129bb9'),
    ('exercise_feedback', 'exercise_feedback_student_or_staff_select', 'fabf6eeb18ad5fc0ca8b21926764faed'),
    ('exercise_feedback', 'exercise_feedback_student_or_staff_update', '08d2df99601c01b6a75017b510b47836'),
    ('exercise_library', 'exercise_library_manage_staff_delete', '0f459b7596500b34fa06bf4569c0070f'),
    ('exercise_library', 'exercise_library_manage_staff_insert', '775d1183f78d41097c552aa87d9f6ca2'),
    ('exercise_library', 'exercise_library_manage_staff_select', '94020bd034b5b4254d7cd2610aa2cca9'),
    ('exercise_library', 'exercise_library_manage_staff_update', '015dc27284e677897bce565012ffff73'),
    ('exercise_set_feedback', 'exercise_set_feedback_student_or_staff_delete', '2921e9ffb3394cd7c72d48ca380a61ae'),
    ('exercise_set_feedback', 'exercise_set_feedback_student_or_staff_insert', 'a1548b9c3225df8dede26ed707129bb9'),
    ('exercise_set_feedback', 'exercise_set_feedback_student_or_staff_select', 'fabf6eeb18ad5fc0ca8b21926764faed'),
    ('exercise_set_feedback', 'exercise_set_feedback_student_or_staff_update', '08d2df99601c01b6a75017b510b47836'),
    ('food_aliases', 'food_aliases_manage_admin', '056b9f6ef4c91a78bc67093ef7ccf038'),
    ('food_aliases', 'food_aliases_manage_own_coach', 'a5ad2b52b5638c37ae24e2a25d6157d3'),
    ('food_catalog', 'food_catalog_manage_admin', '056b9f6ef4c91a78bc67093ef7ccf038'),
    ('food_catalog', 'food_catalog_manage_own_coach', '634a36102a21a2fff0f982805f89b73c'),
    ('food_catalog_retail_review', 'food_catalog_retail_review_select_admin', 'dc3566ce51ca52201468c5ef334bbadc'),
    ('food_favorites', 'food_favorites_crud_own_student', '53f7c7ca6763064087bb3bcf92f25437'),
    ('food_favorites', 'food_favorites_manage_admin', '056b9f6ef4c91a78bc67093ef7ccf038'),
    ('food_list_items', 'food_list_items_manage_admin', '056b9f6ef4c91a78bc67093ef7ccf038'),
    ('food_list_items', 'food_list_items_manage_own_coach', '58369bf31e324356f75a8528a69d11ed'),
    ('food_lists', 'food_lists_manage_admin', '056b9f6ef4c91a78bc67093ef7ccf038'),
    ('food_lists', 'food_lists_manage_own_coach', '36316b2f917734217fda700aaf62de6f'),
    ('food_price_estimates', 'food_price_estimates_manage_admin', '056b9f6ef4c91a78bc67093ef7ccf038'),
    ('legal_consents', 'legal_consents_insert_own_health_or_staff', '602954a1d28228048a15381a1fff5765'),
    ('legal_consents', 'legal_consents_select_self_or_staff', '6476cbdba8265b4eb3613b0e812b0bfe'),
    ('meal_entries', 'meal_entries_crud_own_student', '53f7c7ca6763064087bb3bcf92f25437'),
    ('meal_entries', 'meal_entries_manage_admin', '056b9f6ef4c91a78bc67093ef7ccf038'),
    ('meal_photo_analyses', 'meal_photo_analyses_manage_admin', '056b9f6ef4c91a78bc67093ef7ccf038'),
    ('meal_photo_analyses', 'meal_photo_analyses_read_own_student', '0f48d1f796532bd9ef2d12dfd6a9d8f3'),
    ('newsletter_subscribers', 'newsletter_subscribers_delete_staff', '29d4aaca20c3a44de2f90e20fa6e3146'),
    ('newsletter_subscribers', 'newsletter_subscribers_select_staff', 'f77f189f99a5a4854494a9281d8d05b5'),
    ('newsletter_subscribers', 'newsletter_subscribers_update_staff', '38f467fd1f2ad29b6a0d7bc6db37615f'),
    ('nutrition_days', 'nutrition_days_update_self', '51539919833384de029a24426c17323f'),
    ('nutrition_plans', 'nutrition_plans_delete_own_coach', '8e638ae044b6c786114fdef33436b118'),
    ('nutrition_plans', 'nutrition_plans_insert_own_coach', '7b4f9f11ce0cb5b40712f8526dd18490'),
    ('nutrition_plans', 'nutrition_plans_select_own_coach', 'c58186dd75fa9b4953a098355cbd6277'),
    ('nutrition_plans', 'nutrition_plans_update_own_coach', '884ac684ccf13931ed88e1a0def859a4'),
    ('nutrition_recipe_ingredients', 'nutrition_recipe_ingredients_manage_admin', 'fef71c68603df8a68e0182f0d1357de1'),
    ('nutrition_recipe_ingredients', 'nutrition_recipe_ingredients_manage_own_coach', 'd3277684893f46d8ecacf498de39b5de'),
    ('nutrition_recipe_ingredients', 'nutrition_recipe_ingredients_select_student', '470d0bc859a5e45c75398560e818d32f'),
    ('nutrition_recipe_tags', 'nutrition_recipe_tags_manage_admin', 'fef71c68603df8a68e0182f0d1357de1'),
    ('nutrition_recipe_tags', 'nutrition_recipe_tags_manage_own_coach', 'b490e5242a52d84643ee02b1dc26e33e'),
    ('nutrition_recipe_tags', 'nutrition_recipe_tags_select_student', '2e90b306b726058cbb076174dd7aec2d'),
    ('nutrition_recipes', 'nutrition_recipes_manage_admin', 'fef71c68603df8a68e0182f0d1357de1'),
    ('nutrition_recipes', 'nutrition_recipes_manage_own_coach', '2ddbb847cf97b9a581df927a7bc53ad7'),
    ('nutrition_recipes', 'nutrition_recipes_select_student', 'cd2ab6041e3c8bd5992db9885bd77fb0'),
    ('payment_entries', 'payment_entries_select_self_or_staff', '72b41eac2d95c04a46e1a6a7c121c823'),
    ('payments', 'payments_select_self_or_staff', '72b41eac2d95c04a46e1a6a7c121c823'),
    ('photo_ia_autorisations', 'photo_ia_autorisations_lecture_eleve', '0f48d1f796532bd9ef2d12dfd6a9d8f3'),
    ('planned_meal_items', 'planned_meal_items_manage_admin', '056b9f6ef4c91a78bc67093ef7ccf038'),
    ('planned_meal_items', 'planned_meal_items_select_own_student', '0f48d1f796532bd9ef2d12dfd6a9d8f3'),
    ('planned_meal_skipped_slots', 'planned_meal_skipped_slots_manage_admin', '056b9f6ef4c91a78bc67093ef7ccf038'),
    ('planned_meal_skipped_slots', 'planned_meal_skipped_slots_select_own_student', '0f48d1f796532bd9ef2d12dfd6a9d8f3'),
    ('planned_meals', 'planned_meals_manage_admin', '056b9f6ef4c91a78bc67093ef7ccf038'),
    ('planned_meals', 'planned_meals_select_own_student', '0f48d1f796532bd9ef2d12dfd6a9d8f3'),
    ('profiles', 'profiles_insert_self_or_admin', 'acc3d8482735d347c659e21e7e159289'),
    ('profiles', 'profiles_select_self_or_staff', '138d79e7c295a552f37a8f25ac662a2d'),
    ('profiles', 'profiles_update_self_or_admin', '26c568e137985a508100f02240ed61a1'),
    ('program_exercise_progression', 'program_exercise_progression_select_assigned_student', '366e87bd00d67d9278677f239ac3c14d'),
    ('program_weeks', 'program_weeks_select_assigned_student', '5fd3e91e5b144c1dbefcdb158bcbabf1'),
    ('programs', 'programs_manage_staff_delete', '16af5bbff659a24824d49b6f3da21523'),
    ('programs', 'programs_manage_staff_insert', '03036217e5ad50e1c404138de5c6d8ea'),
    ('programs', 'programs_manage_staff_select', '8f6cd41eec544cd6a2fd389cdf0973b0'),
    ('programs', 'programs_manage_staff_update', '2360f4445d15a0d519956a90fd49b11d'),
    ('programs', 'programs_select_assigned_student', 'dba4c1ca7e0e491115582f6a9925fe33'),
    ('progress_photos', 'progress_photos_student_or_staff_delete', '2942b39a0b351ab39ab6ca990907a7b5'),
    ('progress_photos', 'progress_photos_student_or_staff_insert', 'fde4da779ac72bf45398a29ab440b157'),
    ('progress_photos', 'progress_photos_student_or_staff_select', '6476cbdba8265b4eb3613b0e812b0bfe'),
    ('progress_photos', 'progress_photos_student_or_staff_update', 'ef52b7248f976f81f149f84e8a3eb7c5'),
    ('session_templates', 'session_templates_manage_staff_delete', '0f459b7596500b34fa06bf4569c0070f'),
    ('session_templates', 'session_templates_manage_staff_insert', '775d1183f78d41097c552aa87d9f6ca2'),
    ('session_templates', 'session_templates_manage_staff_select', '94020bd034b5b4254d7cd2610aa2cca9'),
    ('session_templates', 'session_templates_manage_staff_update', '015dc27284e677897bce565012ffff73'),
    ('shopping_list_items', 'shopping_list_items_delete_manual_own_student', 'f6d31c81aab2dda808a64117e9375408'),
    ('shopping_list_items', 'shopping_list_items_insert_manual_own_student', '8cf156717123a1831d41095218d6973e'),
    ('shopping_list_items', 'shopping_list_items_manage_admin', '056b9f6ef4c91a78bc67093ef7ccf038'),
    ('shopping_list_items', 'shopping_list_items_select_own_student', '0f48d1f796532bd9ef2d12dfd6a9d8f3'),
    ('shopping_list_items', 'shopping_list_items_update_own_student', 'ce0c3fe1598f1cef42a815456ae96f2e'),
    ('shopping_lists', 'shopping_lists_manage_admin', '056b9f6ef4c91a78bc67093ef7ccf038'),
    ('shopping_lists', 'shopping_lists_select_own_student', '0f48d1f796532bd9ef2d12dfd6a9d8f3'),
    ('shopping_lists', 'shopping_lists_update_budget_own_student', 'ce0c3fe1598f1cef42a815456ae96f2e'),
    ('stripe_payments', 'stripe_payments_select_own_student', 'f3004ef99326621d41039b3588eea3aa'),
    ('student_profiles', 'Students can read own student profile', 'ad1d2005ab787d733e981c046f952757'),
    ('student_profiles', 'Students can update own student profile', '060aff5b6d43bd4746985d40d545ae63'),
    ('student_profiles', 'student_profiles_manage_self_or_staff_delete', '2942b39a0b351ab39ab6ca990907a7b5'),
    ('student_profiles', 'student_profiles_manage_self_or_staff_insert', 'fde4da779ac72bf45398a29ab440b157'),
    ('student_profiles', 'student_profiles_manage_self_or_staff_select', '6476cbdba8265b4eb3613b0e812b0bfe'),
    ('student_profiles', 'student_profiles_manage_self_or_staff_update', 'ef52b7248f976f81f149f84e8a3eb7c5'),
    ('student_selected_store', 'student_selected_store_delete_own_student', 'a418dac8370d642ec843001db624fcb2'),
    ('student_selected_store', 'student_selected_store_insert_own_student', 'a3b254303e3ee8e29d39ef6788be2d87'),
    ('student_selected_store', 'student_selected_store_manage_admin', '056b9f6ef4c91a78bc67093ef7ccf038'),
    ('student_selected_store', 'student_selected_store_select_own_student', '0f48d1f796532bd9ef2d12dfd6a9d8f3'),
    ('student_selected_store', 'student_selected_store_update_own_student', 'ce0c3fe1598f1cef42a815456ae96f2e'),
    ('students', 'Students can read own student row', '4825dad8ce2d259907dfc2194a34bb4e'),
    ('students', 'students_manage_staff', '42513ffeff28ef87ac2755422d4a7225'),
    ('students', 'students_select_self_or_staff', '0d74c7e3038860aaf1e51f9311cab9a2'),
    ('students', 'students_update_self_or_staff', '1dfd7b964dcce3df95f7daca422c5dec'),
    ('subscriptions', 'subscriptions_select_own_student', 'f3004ef99326621d41039b3588eea3aa'),
    ('training_blocks', 'training_blocks_manage_staff_select', 'eb0fb5bfa0690c1a1cac57423e9abf3c'),
    ('training_blocks', 'training_blocks_select_assigned_student', '3dcb840561ef12ab652583f81497ac4d'),
    ('training_prescriptions', 'training_prescriptions_manage_staff_select', '3547946eae726669e0fdb7f1b5bded51'),
    ('training_prescriptions', 'training_prescriptions_select_assigned_student', 'c035049bed348d5f9eae072a7573bda5'),
    ('weight_entries', 'Students can insert own weight entries', 'fb7a790e6719ec1041c8f9fc2b82aab4'),
    ('weight_entries', 'Students can read own weight entries', 'ae6c2b9032bf0870ceacdacb5f8478c7'),
    ('weight_entries', 'Students can update own weight entries', '57f57684bf16904ed6d0b632a015f52f'),
    ('weight_entries', 'weight_entries_student_or_staff_delete', '2942b39a0b351ab39ab6ca990907a7b5'),
    ('weight_entries', 'weight_entries_student_or_staff_insert', 'fde4da779ac72bf45398a29ab440b157'),
    ('weight_entries', 'weight_entries_student_or_staff_select', '6476cbdba8265b4eb3613b0e812b0bfe'),
    ('weight_entries', 'weight_entries_student_or_staff_update', 'ef52b7248f976f81f149f84e8a3eb7c5'),
    ('workout_exercises', 'workout_exercises_manage_staff_select', 'f7655d85cce9ce7b240a669ed727a18b'),
    ('workout_exercises', 'workout_exercises_select_assigned_student', '371f9651440ea95d6065ff1c0c19eac9'),
    ('workout_feedback', 'workout_feedback_student_or_staff_delete', '2921e9ffb3394cd7c72d48ca380a61ae'),
    ('workout_feedback', 'workout_feedback_student_or_staff_insert', 'a1548b9c3225df8dede26ed707129bb9'),
    ('workout_feedback', 'workout_feedback_student_or_staff_select', 'fabf6eeb18ad5fc0ca8b21926764faed'),
    ('workout_feedback', 'workout_feedback_student_or_staff_update', '08d2df99601c01b6a75017b510b47836'),
    ('workout_sessions', 'workout_sessions_select_assigned_student', 'ef0186341e6df41e015ea5ad25849679');

do $post$
declare v_ecarts text; v_n int;
begin
  -- 1. Les 139 politiques modifiées ont exactement la définition testée.
  select string_agg(a.t||'.'||a.p, ', ' order by a.t, a.p) into v_ecarts
    from vague1_attendu_apres a
    left join (select tablename::text t, policyname::text p,
                      md5(cmd||':'||permissive||':'||roles::text||':'||coalesce(qual,'∅')||'|'||coalesce(with_check,'∅')) h
                 from pg_policies where schemaname = 'public') e using (t, p)
   where e.h is distinct from a.h;
  if v_ecarts is not null then
    raise exception 'VAGUE 1 — définition inattendue après réécriture : %', v_ecarts;
  end if;

  -- 2. Les 5 doublons ont disparu ; les politiques touchées non modifiées (jumelles
  --    sans appel nu) sont restées telles quelles.
  select count(*) into v_n from pg_policies where schemaname = 'public' and (tablename, policyname) in (
    ('activity_events', 'activity_events_staff_delete'),
    ('activity_events', 'activity_events_staff_insert'),
    ('activity_events', 'activity_events_staff_select'),
    ('activity_events', 'activity_events_staff_update'),
    ('student_profiles', 'student_profiles_select_self_or_staff'));
  if v_n <> 0 then raise exception 'VAGUE 1 — G : % doublon(s) encore présent(s)', v_n; end if;
  select string_agg(a.t||'.'||a.p, ', ') into v_ecarts
    from vague1_attendu_avant a
    left join (select tablename::text t, policyname::text p,
                      md5(cmd||':'||permissive||':'||roles::text||':'||coalesce(qual,'∅')||'|'||coalesce(with_check,'∅')) h
                 from pg_policies where schemaname = 'public') e using (t, p)
   where (a.t, a.p) in (
     ('activity_events', 'activity_events_manage_staff_delete'),
     ('activity_events', 'activity_events_manage_staff_insert'),
     ('activity_events', 'activity_events_manage_staff_select'),
     ('activity_events', 'activity_events_manage_staff_update'))
     and e.h is distinct from a.h;
  if v_ecarts is not null then raise exception 'VAGUE 1 — jumelle modifiée : %', v_ecarts; end if;

  -- 3. Aucune autre politique, de quelque schéma que ce soit, n'a bougé —
  --    calendrier et notifications compris.
  select count(*) into v_n
    from vague1_hors_perimetre h
    full join (select schemaname::text s, tablename::text t, policyname::text p,
                      md5(cmd||':'||permissive||':'||roles::text||':'||coalesce(qual,'∅')||'|'||coalesce(with_check,'∅')) h
                 from pg_policies
                where (schemaname, tablename, policyname) not in (select 'public', t, p from vague1_attendu_avant)) e
      using (s, t, p)
   where h.h is distinct from e.h;
  if v_n <> 0 then raise exception 'VAGUE 1 — % politique(s) hors périmètre modifiée(s)', v_n; end if;

  -- 4. Plus aucun appel nu aux six fonctions hors calendrier et notifications.
  select string_agg(tablename||'.'||policyname, ', ') into v_ecarts
    from pg_policies
   where schemaname = 'public'
     and tablename not in ('appointment_email_logs', 'appointments', 'booking_settings', 'coach_availabilities', 'coach_unavailabilities', 'email_logs', 'notification_campaign_targets', 'notification_campaigns', 'notification_deliveries', 'notification_occurrences', 'push_subscriptions')
     and (coalesce(qual, '')||' '||coalesce(with_check, '')) ~
         '(?<!SELECT )(\m(current_student_id|is_admin|est_staff_global|current_coach_id|staff_role)|auth\.uid)\(\)';
  if v_ecarts is not null then raise exception 'VAGUE 1 — appel nu restant : %', v_ecarts; end if;

  -- 5. Les six index existent et sont valides.
  select count(*) into v_n from pg_index x join pg_class i on i.oid = x.indexrelid
   where i.relname in ('students_user_id_idx', 'exercise_set_feedback_exercise_feedback_id_idx',
                       'exercise_set_feedback_student_id_idx', 'exercise_feedback_workout_feedback_id_idx',
                       'exercise_feedback_student_id_idx', 'document_assignments_student_id_idx')
     and x.indisvalid and x.indisready;
  if v_n <> 6 then raise exception 'VAGUE 1 — D : % index valide(s) sur 6', v_n; end if;
end
$post$;
