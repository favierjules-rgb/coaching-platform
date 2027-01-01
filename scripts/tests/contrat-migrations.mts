/**
 * LE CONTRAT DES MIGRATIONS — une seule vérité, partagée par trois suites.
 *
 * ────────────────────────────────────────────────────────────────────────────
 * POURQUOI CE FICHIER EXISTE
 * ────────────────────────────────────────────────────────────────────────────
 * Avant C2, trois suites (`liste-de-courses-c1`, `courses-c0-validation`,
 * `liste-de-courses-ux`) portaient chacune la même garantie, écrite trois fois :
 *
 *     « ce lot n'introduit AUCUNE migration inattendue ».
 *
 * Elle s'exprimait par un compte — `assert.equal(migrations.length, 80)` — et
 * par le nom de la dernière. C2 introduit une migration : le compte devient
 * faux, et la tentation serait de le remonter à 81.
 *
 * ⚠️ REMONTER LE COMPTE AFFAIBLIRAIT LA GARANTIE, ET C'EST EXACTEMENT CE QU'IL
 * NE FAUT PAS FAIRE. « 81 migrations » est satisfait par n'importe quelle
 * 81ᵉ migration — y compris une migration étrangère glissée en même temps, y
 * compris deux migrations C2 dont l'une écraserait l'autre. Le compte ne dit
 * rien de ce qui a été ajouté.
 *
 * La garantie est donc RENFORCÉE, pas déplacée : au lieu d'un nombre, on fige
 * l'IDENTITÉ EXACTE de ce qui est autorisé, l'ORDRE dans lequel les deux
 * dernières migrations doivent apparaître, et une EMPREINTE de tout l'historique
 * antérieur — qui rougit si une migration est antidatée pour se glisser avant.
 *
 * ⚠️ CE MODULE N'EST PAS UNE SUITE. Il n'exécute aucun test ; il expose une
 * fonction que les suites appellent avec leur propre `assert`.
 */
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";

/** La dernière migration d'avant C2 : le verrou serveur du repas consommé. */
export const MIGRATION_C0_1 = "20260914090000_c0_1_verrou_repas_consomme.sql";

/** La SEULE migration que C2 a le droit d'ajouter. */
export const MIGRATION_C2 = "20260915090000_c2_liste_de_courses_persistante.sql";

/** La SEULE migration que C3 a le droit d'ajouter. */
export const MIGRATION_C3 = "20260916090000_c3_budget_et_prix_estimatifs.sql";

/**
 * La SEULE migration que C4.1 a le droit d'ajouter — le pont aliment → produit.
 *
 * ⚠️ Elle est ADDITIVE et n'ajoute qu'UNE table (`food_catalog_retail_review`).
 * Elle ne touche ni `food_products`, ni `food_catalog`, ni aucune structure de
 * C2/C3. C'est le point 4 ci-dessous qui interdit qu'une seconde migration C4
 * se glisse pour « corriger » celle-ci : une migration déjà appliquée en
 * distant ne se réécrit pas, mais une migration du même lot ne se dédouble pas
 * non plus.
 */
export const MIGRATION_C4_1 = "20260917090000_c4_1_pont_retail.sql";

/**
 * La SEULE migration que C4.2 a le droit d'ajouter — le modèle du magasin.
 *
 * ⚠️ ADDITIVE, et elle ne crée que DEUX tables : `stores` (référentiel canonique
 * minimal, fermé à l'écriture cliente) et `student_selected_store` (un magasin
 * actif par élève, garanti par la clé primaire). Elle ne touche à AUCUNE
 * structure de C2, C3 ou C4.1, n'introduit aucun prix, aucune disponibilité et
 * aucun appel réseau — c'est C4.3a qui fera entrer un magasin dans la table.
 *
 * ⚠️ SON HORODATAGE EST UN COMPTEUR D'ORDRE, PAS UNE DATE. `20260918…` suit
 * `20260917…` parce que `supabase db push` applique les fichiers dans l'ordre
 * lexicographique de leur nom, et pour aucune autre raison.
 */
export const MIGRATION_C4_2 = "20260918090000_c4_2_magasins.sql";

/**
 * La SEULE migration que C4.3c a le droit d'ajouter — OpenStreetMap devient
 * l'annuaire des magasins.
 *
 * ⚠️ ADDITIVE, ET ELLE NE CRÉE AUCUNE TABLE. Elle fait trois choses et pas une
 * de plus : elle rend `stores.op_location_id` NULLABLE — un magasin réel peut
 * exister sans que Open Prices le connaisse, et c'est le fait mesuré à Toulon
 * qui l'impose ; elle ajoute `brand_wikidata` et `operator_wikidata`, tous deux
 * nullables, pour identifier une enseigne autrement que par son nom ; et elle
 * pose la FORME de ces deux identifiants (`^Q[1-9][0-9]*$`).
 *
 * ⚠️ ELLE NE TOUCHE NI À `stores_op_location_id_key` NI À
 * `stores_op_location_id_positif`. Vérifié sur un PostgreSQL 16 réel : un
 * UNIQUE simple traite les NULL comme DISTINCTS, et un CHECK ne rougit que sur
 * FALSE — `NULL > 0` vaut UNKNOWN et passe. Les deux contraintes existantes
 * couvraient donc déjà le cas nullable, et une migration qui les aurait
 * réécrites « pour être sûre » aurait été du bruit dangereux.
 *
 * ⚠️ SON RETOUR EN ARRIÈRE N'EST PLUS ANODIN une fois qu'un magasin sans pont
 * a été sélectionné : réimposer NOT NULL échouerait sur les lignes existantes.
 */
export const MIGRATION_C4_3C = "20260919090000_c4_3c_magasins_osm.sql";

/**
 * Les migrations du chantier COURSES, dans l'ordre d'application.
 *
 * ⚠️ CETTE LISTE EST LE CONTRAT, ET ELLE S'ALLONGE EXPLICITEMENT. Chaque lot
 * qui ajoute une migration doit venir l'inscrire ici — c'est précisément ce que
 * le compte seul ne demandait pas, et c'est pour ça qu'il a été remplacé.
 */
/**
 * N1.7 — LA PREMIÈRE MIGRATION POSTÉRIEURE AU CHANTIER COURSES.
 *
 * ⚠️ ELLE N'APPARTIENT PAS À COURSES, ET C'EST TOUT L'INTÉRÊT DE LA NOMMER À
 * PART. Le contrat disait jusqu'ici « après C0.1, il n'y a QUE des migrations
 * COURSES » — une formulation qui n'était vraie que tant qu'aucun autre
 * chantier n'ajoutait de migration. La règle réelle, celle qui vaut la peine
 * d'être gardée, est plus simple : TOUTE migration ajoutée doit être inscrite
 * ici, nommément. Elle l'est.
 */
export const MIGRATION_N1_7 = "20260920090000_n1_7_listes_ignorables.sql";

/**
 * N1.7.1 — LE CORRECTIF DE CONSOMMATION.
 *
 * ⚠️ UNE SECONDE MIGRATION POUR LE MÊME CHANTIER, ET ELLE EST INSCRITE À PART
 * PLUTÔT QUE FONDUE DANS N1.7. Celle-ci ne pouvait pas modifier la première :
 * N1.7 est DÉJÀ APPLIQUÉE sur la base distante, et réécrire une migration
 * jouée est le seul geste que ce dépôt s'interdit sans exception.
 */
export const MIGRATION_N1_7_1 = "20260921090000_n1_7_1_consommer_avec_rien.sql";

/**
 * C5.1 — LA CONNEXION NOLIO DE L'ÉLÈVE.
 *
 * ⚠️ PREMIÈRE MIGRATION D'UN CHANTIER QUI N'EST NI COURSES NI NUTRITION, et
 * elle est inscrite ici pour la même raison que les précédentes : la règle du
 * contrat n'est pas « les migrations appartiennent à tel chantier », c'est
 * « aucune migration n'existe sans avoir été nommée ». Elle crée
 * `nolio_connections` — une table neuve, aucune table existante n'est touchée.
 */
export const MIGRATION_C5_1 = "20260922090000_c5_1_connexions_nolio.sql";

/**
 * LA DATE DE DÉBUT DES PROGRAMMES.
 *
 * ⚠️ UNE COLONNE, ET AUCUNE DONNÉE. Elle ajoute
 * `assignments.program_start_date` sans remplir une seule des 15 affectations
 * existantes : les régulariser demande une décision de coaching, pas une
 * requête. C'est la migration la plus étroite du dépôt, et c'est voulu.
 */
export const MIGRATION_DEBUT_PROGRAMME = "20260923090000_date_debut_programme.sql";

/**
 * LA SUPPRESSION DE L'INTÉGRATION NOLIO.
 *
 * ⚠️ ELLE DÉFAIT C5.1, ELLE NE LA REMPLACE PAS. `MIGRATION_C5_1` reste
 * déclarée juste au-dessus, et son fichier reste sur le disque : il a été
 * appliqué en Production, et une migration appliquée ne se réécrit pas. Deux
 * entrées coexistent donc ici pour un seul chantier — celle qui a créé les
 * objets, et celle qui les retire.
 *
 * Elle supprime la vue `nolio_connexion_etat` puis la table
 * `nolio_connections`, sans `cascade`, après une garde qui refuse de
 * s'exécuter si la table n'est pas vide.
 */
export const MIGRATION_SUPPRESSION_NOLIO = "20260924090000_suppression_nolio.sql";

/**
 * PROGRESSION AUTOMATIQUE PAR EXERCICE — le réglage ON/OFF, GLOBAL au couple
 * (programme, exercice).
 *
 * Elle crée `program_exercise_progression` avec DEUX identités d'exercice
 * mutuellement exclusives (fiche de banque, ou nom normalisé pour un exercice
 * en texte libre), un CHECK qui impose « exactement une », deux index uniques
 * partiels, et la RLS calquée sur `program_weeks`. Aucune ligne écrite :
 * absence de ligne = OFF, donc aucun programme existant ne change de
 * comportement.
 */
export const MIGRATION_PROGRESSION_AUTOMATIQUE =
  "20260925090000_progression_automatique_par_exercice.sql";

/* ────────────────────────────────────────────────────────────────────────────
 * LES QUATORZE MIGRATIONS INSCRITES LE 11/10/2026 — ET POURQUOI SI TARD
 * ────────────────────────────────────────────────────────────────────────────
 * Le contrat dit « aucune migration n'existe sans avoir été nommée ». Il n'a
 * pourtant plus été alimenté après `20260925090000` : onze migrations ont été
 * ajoutées et COMMITTÉES par le propriétaire du dépôt entre le 24/09 et le
 * 10/10 sans passer ici, puis trois de plus par P13-B. Le contrôle rougissait
 * donc en permanence, ce qui est exactement ce qu'il devait faire — personne
 * ne l'avait relancé.
 *
 * Les quatorze sont inscrites APRÈS vérification, une par une : commit
 * d'origine (`git log` sur le fichier), appartenance à un chantier réel du
 * dépôt, absence de donnée personnelle, de secret et d'identifiant Stripe.
 * Les onze premières sont déjà APPLIQUÉES en production (la branche part de
 * `85a76f8`, état exact de la production) ; les trois dernières (P13-B) ne le
 * sont pas et ne doivent pas l'être sans décision explicite.
 *
 * ⚠️ Aucune assertion n'a été modifiée pour masquer l'écart : le compte, les
 * deux ordres, l'empreinte de l'historique antérieur et le balayage COURSES
 * sont intacts. Seul l'INVENTAIRE NOMMÉ s'allonge, ce que le contrat exige.
 */

/** Les drapeaux de relecture d'un programme (commit fb30d98). */
export const MIGRATION_PROGRAM_REVIEW_FLAGS = "20260926090000_program_review_flags.sql";

/**
 * Les deux rails de rappel automatique (commit fb30d98).
 *
 * ⚠️ SEULE DES QUATORZE À ÉCRIRE DES LIGNES, et ce sont des lignes de
 * CONFIGURATION, pas des données d'élève : deux campagnes système
 * (`rappel_auto = 'entrainement' | 'nutrition'`), `created_by` à NULL, insérées
 * sous `where not exists` donc idempotentes. Aucune donnée personnelle.
 */
export const MIGRATION_RAPPELS_AUTOMATIQUES = "20260927090000_rappels_automatiques.sql";

/** Les privilèges manquants des drapeaux de relecture (commit 287e58f). */
export const MIGRATION_REVIEW_FLAGS_GRANTS = "20260928090000_program_review_flags_grants.sql";

/** Les privilèges manquants des notifications (commit 287e58f). */
export const MIGRATION_NOTIFICATIONS_GRANTS = "20260929090000_notifications_grants.sql";

/** Le profil physiologique de l'élève (commit 9ea1576). */
export const MIGRATION_PROFIL_PHYSIOLOGIQUE = "20260930090000_profil_physiologique.sql";

/**
 * Le builder cardio et le calendrier (commit 9ea1576).
 *
 * Ses `insert` sont tous DANS des corps de fonction (RPC atomiques de
 * rendez-vous et de séance) : la migration elle-même n'écrit aucune ligne.
 */
export const MIGRATION_CARDIO_ET_CALENDRIER = "20260930100000_cardio_builder_et_calendrier.sql";

/** La consultation sécurisée des documents (commit 2096095). */
export const MIGRATION_DOCUMENTS_SECURISES = "20261001090000_documents_consultation_securisee.sql";

/**
 * P13-A, migration 1/4 — l'isolation RLS du cœur nutrition entre coachs
 * (commit ec98601). Couverte par
 * `scripts/tests/rls-nutrition-isolation-multi-coachs.mts` et par
 * `supabase/tests/nutrition_isolation_multi_coachs_checklist.sql`.
 */
export const MIGRATION_P13A_ISOLATION = "20261002090000_rls_nutrition_isolation_multi_coachs.sql";

/** P13-A, migration 2/4 — le coût d'évaluation des policies (commit 85a76f8). */
export const MIGRATION_P13A_PERF = "20261003090000_p13a_perf_rls_nutrition.sql";

/** P13-A, migration 3/4 — la garde admin du chemin d'écriture (commit 85a76f8). */
export const MIGRATION_P13A_GARDE_ADMIN = "20261003190000_p13a_perf_garde_admin_ecriture.sql";

/** P13-A, migration 4/4 — la lecture élève ensembliste (commit 85a76f8). */
export const MIGRATION_P13A_LECTURE_ELEVE = "20261003200000_p13a_perf_lecture_eleve_ensembliste.sql";

/**
 * P13-B, migration 1/3 — le modèle de droits des collaborateurs.
 *
 * ⚠️ PAS ENCORE APPLIQUÉE. Elle ajoute `coaches.role = 'collaborateur'`, les
 * deux tables `collaborateur_eleves` / `collaborateur_permissions` et 27
 * fonctions d'accès sans argument. Elle ne touche ni `profiles.role`, ni une
 * policy existante, ni une donnée.
 */
export const MIGRATION_P13B_MODELE = "20261011090000_p13b_modele_droits_collaborateurs.sql";

/**
 * P13-B, migration 2/3 — la réécriture des 72 policies `is_coach_or_admin()`
 * en policies cloisonnées par portée et par catégorie. PAS ENCORE APPLIQUÉE.
 */
export const MIGRATION_P13B_POLICIES = "20261011100000_p13b_policies_cloisonnees.sql";

/**
 * P13-B, migration 3/3 — le durcissement des fonctions `SECURITY DEFINER` qui
 * contournaient la RLS. PAS ENCORE APPLIQUÉE.
 */
export const MIGRATION_P13B_FONCTIONS = "20261011110000_p13b_durcissement_fonctions_definer.sql";

/**
 * P13-B, migration 4/4 — le cœur nutrition entre dans le modèle de
 * catégories. PAS ENCORE APPLIQUÉE.
 *
 * ⚠️ ELLE EXISTE PARCE QUE LES TROIS PREMIÈRES NE SUFFISAIENT PAS, ET C'EST
 * MESURÉ : un collaborateur `nutrition / ecriture` explicitement affecté
 * obtenait zéro plan, les huit tables du cœur opposant encore les ensembles de
 * PROPRIÉTÉ de P13-A (`nutrition_plan_ids_geres()` → `is_coach_of_student()` →
 * `students.coach_id`), qu'un collaborateur ne vaut jamais.
 *
 * Elle n'étend PAS les anciennes fonctions — un ensemble unique opposé en
 * lecture comme en écriture aurait fait du niveau `lecture` un droit
 * d'écriture. Elle ajoute dix fonctions de portée PAR NIVEAU et scinde les
 * policies `FOR ALL` en quatre. Elle corrige au passage le DÉFAUT de
 * `coaches.role` (`'admin'` → `'assistant'`) et fait suivre les droits
 * globaux à `public.is_admin()` : sans cela, toute fiche créée sans rôle
 * explicite devenait administrateur de cabinet sous P13-B.
 */
export const MIGRATION_P13B_NUTRITION = "20261011120000_p13b_integration_nutrition.sql";

/**
 * P13-B, migration 5/5 — la garde de `provision_program_copy`.
 * PAS ENCORE APPLIQUÉE.
 *
 * ⚠️ ELLE FERME LA DERNIÈRE PORTE, ET CELLE-LÀ ÉTAIT MESURÉE. La revue
 * finale a montré qu'un collaborateur SANS permission ni affectation créait
 * un programme et une affectation pour n'importe quel élève : la fonction est
 * `SECURITY DEFINER` (elle écrit hors RLS) et sa garde acceptait
 * `profiles.role in ('service','admin','coach')` — la bonne règle avant
 * P13-B, quand `coach` désignait un staff forcément global.
 *
 * Elle ne change QUE la garde, par substitution sur la définition en place
 * (même technique que 20261011110000) : le corps de la copie — semaines,
 * séances, blocs, exercices, prescriptions, RPE, verrou advisory, idempotence
 * — est repris octet pour octet, et la substitution échoue si le motif
 * attendu n'apparaît pas exactement une fois.
 */
export const MIGRATION_P13B_PROVISION = "20261011130000_p13b_garde_provision_program_copy.sql";

/**
 * P13-B, migration 6/6 — la surface de réservation.
 * PAS ENCORE APPLIQUÉE. Les cinq précédentes le sont (commit 8fc530f).
 *
 * ⚠️ ELLE CORRIGE UNE ANOMALIE MESURÉE SUR PREVIEW, ET LA CAUSE N'EST PAS
 * CELLE QU'ON CROIT. Un collaborateur dont `agenda_communication` vaut
 * « aucun accès » lisait les créneaux de disponibilité, les réglages de
 * réservation et les bornes occupées. Ce n'était ni une permission mal
 * enregistrée, ni un rôle mal résolu : les policies PERMISSIVES de PostgreSQL
 * se combinent en **OU**, et la migration 20261011100000 avait ajouté ses
 * policies catégorisées À CÔTÉ des policies héritées du parcours de
 * réservation élève (`auth.role() = 'authenticated'`), qui restaient vraies
 * pour tout compte connecté. `get_busy_ranges()`, SECURITY DEFINER, n'avait
 * aucune garde du tout.
 *
 * ⚠️ ELLE NE REFERME PAS LE PARCOURS ÉLÈVE, et c'est la moitié du correctif :
 * sans les créneaux, les réglages et les bornes occupées, un élève ne peut
 * plus réserver — ou réserve un créneau déjà pris. Les contrôles I13 à I15 de
 * la checklist échouent si on referme trop.
 */
export const MIGRATION_P13B_RESERVATION =
  "20261013090000_p13b_cloisonner_surface_reservation.sql";

/**
 * P13-B, migration 7/7 — l'administrateur réel et `est_staff_global()`.
 * PAS ENCORE APPLIQUÉE.
 *
 * ⚠️ ELLE DÉBLOQUE UN ENREGISTREMENT, PAS SEULEMENT UNE LECTURE. Signalé le
 * 13/10/2026 : plus aucune modification de programme ne s'enregistrait, avec
 * le bandeau « Une partie du programme n'a pas pu être enregistrée » — soit
 * `STRUCTURE_INCOMPLETE` (lib/admin-builder-save.ts). Reproduit : un compte
 * `profiles.role = 'admin'` SANS fiche `coaches` active obtenait
 * `staff_role()` NULL, donc `est_staff_global()` NULL, donc des ensembles
 * `program_ids_lecture()` / `program_ids_ecriture()` vides sur les programmes
 * MODÈLES — zéro semaine lue, insertion refusée en 42501.
 *
 * `est_staff_global()` ne consultait que `coaches.role` ; elle consulte
 * désormais AUSSI `is_admin()` (`profiles.role = 'admin'`), la distinction
 * déjà posée par 20261011130000 pour `provision_program_copy`. Un
 * collaborateur porte `profiles.role = 'coach'` : il ne gagne rien
 * (contrôles J5/J6 de la checklist).
 */
export const MIGRATION_P13B_ADMIN_REEL =
  "20261013100000_p13b_admin_reel_est_staff_global.sql";

/**
 * P13-B, migration 8/8 — les policies `INSERT` qui testaient leur propre id.
 * PAS ENCORE APPLIQUÉE. **CORRECTIF BLOQUANT.**
 *
 * ⚠️ CE DÉFAUT NE VISAIT PAS QUE LES COLLABORATEURS : il empêchait TOUTE
 * CRÉATION, administrateur compris. Cinq policies de 20261011100000 étaient
 * écrites `with check (id in (select <table>_ids_ecriture()))`, or ces
 * ensembles sont calculés depuis les lignes DÉJÀ EXISTANTES de la même
 * table : l'identifiant d'une ligne qu'on crée ne peut jamais y figurer. Une
 * policy INSERT doit porter sur le PARENT (« ai-je le droit d'écrire DANS ce
 * programme ? »), jamais sur son propre identifiant — ce que faisaient
 * correctement les neuf autres policies INSERT du cœur.
 *
 * Mesuré pour un ADMIN à fiche active : INSERT sur workout_sessions,
 * workout_exercises, programs, students et documents → 42501. UPDATE d'une
 * ligne existante → accepté. D'où « Une partie du programme n'a pas pu être
 * enregistrée » dès qu'une séance neuve partait.
 *
 * ⚠️ UN SIXIÈME CAS, DE MÊME NATURE : `training_prescriptions` ne testait que
 * `block_id`, NULL pour une prescription rattachée à un EXERCICE — les séries
 * d'exercice étaient bloquées elles aussi.
 */
export const MIGRATION_P13B_INSERT =
  "20261013110000_p13b_corriger_policies_insert.sql";

/**
 * P13-B, migration 9/9 — les policies qui dépendaient de la ligne autorisée.
 * PAS ENCORE APPLIQUÉE. **CORRECTIF BLOQUANT, suite de la 8e.**
 *
 * ⚠️ LA 8e NE SUFFISAIT PAS, ET VOICI POURQUOI. Elle a réparé `with check`, et
 * l'insertion NUE fonctionne. Mais avec la RLS, `INSERT … RETURNING` exige EN
 * PLUS que la ligne produite satisfasse la policy **SELECT** — et celle-ci
 * était écrite `id in (select <table>_ids_lecture())`, une fonction `STABLE`
 * qui lit la table elle-même. Évaluée sur le snapshot du DÉBUT de la commande,
 * elle ne peut pas contenir la ligne qu'on vient d'insérer.
 *
 * Or `RETURNING` est la forme employée PARTOUT : `returning … into` dans les
 * RPC, `.insert().select("id").single()` côté client. Mesuré dans la RPC
 * réelle du builder : INSERT accepté, INSERT … RETURNING refusé en 42501, à
 * une ligne d'intervalle et avec les mêmes valeurs.
 *
 * Les policies sont transposées sur les COLONNES de la ligne (program_id,
 * session_id, block_id, student_id, coach_id, owner_student_id, category) —
 * mêmes ensembles, mêmes catégories, mêmes niveaux, une indirection de moins.
 * Deux élargissements assumés et bornés : la PROPRIÉTÉ (`coach_id`) ouvre un
 * document et un plan neufs à leur auteur, sans quoi il ne pourrait pas les
 * relire après création.
 */
export const MIGRATION_P13B_AUTOREF =
  "20261013120000_p13b_policies_non_auto_referentielles.sql";

/**
 * P13-B, migration 10/10 — Paiements, Emails et Notifications fermés au
 * collaborateur. PAS ENCORE APPLIQUÉE.
 *
 * ⚠️ DEUX FUITES MESURÉES, dans la session d'un collaborateur ayant les QUATRE
 * catégories en écriture et un élève affecté — le mieux doté possible :
 *
 *   · `notification_campaign_targets` rendait les DESTINATAIRES des campagnes
 *     de ses élèves, alors que la campagne elle-même lui est fermée par
 *     `est_staff_global()` ;
 *   · `subscription_templates`, lisible dès `is_active = true`, jointe à
 *     `student_profiles` (ouvert par `suivi_eleve` et porteur de
 *     `assigned_subscription_template_id`), donnait le PRIX de l'offre
 *     souscrite par son élève — 199,00 € dans la mesure d'origine.
 *
 * ⚠️ ET UNE RÉGRESSION ÉVITÉE DE JUSTESSE. En vérifiant la non-régression,
 * `coach_unavailabilities` s'est révélée privée de la clause de portée que
 * 20261013090000 avait donnée à `coach_availabilities` : un collaborateur
 * `agenda_communication` voyait les rendez-vous de son élève mais aucune
 * indisponibilité du coach, et pouvait donc proposer un créneau bloqué. La
 * clause est ajoutée ici, en LECTURE seulement.
 */
export const MIGRATION_P13B_RUBRIQUES =
  "20261018090000_p13b_rubriques_globales_collaborateur.sql";

/*
 * 20261019090000 — L'ADMINISTRATEUR RÉEL, PARTOUT OÙ IL MANQUAIT ENCORE.
 *
 * ⚠️ MÊME CAUSE QUE 20261013100000, QUATRE OBJETS DE PLUS. Cette migration-là
 * avait posé la règle — « les droits globaux suivent `profiles.role = 'admin'`
 * par `public.is_admin()` » — et l'avait appliquée à `est_staff_global()`,
 * `student_ids_portee()` et `coach_ids_portee()`. Quatre objets testaient
 * encore `coaches.role` seul :
 *
 *   · `categories_lecture()` et `categories_ecriture()` — vingt-deux
 *     fonctions de portée s'enchaînent sur elles, donc un administrateur sans
 *     fiche `coaches` mesurait 0 catégorie et perdait d'un coup fiches élèves,
 *     agenda, nutrition et documents ;
 *   · `protect_students_ownership_columns()` et
 *     `protect_student_profiles_access_columns()` — deux déclencheurs qui
 *     RECOPIENT l'ancienne valeur au lieu de lever : la réaffectation d'un
 *     élève, son passage en pause et l'attribution d'une offre « réussissaient »
 *     puis revenaient en arrière, sans la moindre erreur à l'écran.
 *
 * Mesuré avant/après dans supabase/tests/matrice_roles_admin_coach_collaborateur.sql
 * (section C) : neuf contrôles rouges avant, zéro après. Rien n'est élargi
 * pour un collaborateur ni pour un coach autonome — `est_staff_global()` est
 * exactement l'ancien test OU `is_admin()`.
 */
export const MIGRATION_P13B_ADMIN_CATEGORIES =
  "20261019090000_p13b_admin_reel_categories.sql";

/*
 * 20261020090000 — PROGRAMMES PRIVÉS PAR COACH, PUBLICATION RÉSERVÉE À L'ADMIN.
 *
 * ⚠️ DEUX DÉFAUTS SUPERPOSÉS, ET LE SECOND RENDAIT LE PREMIER INCORRIGEABLE.
 * Les policies de `programs` savaient parler de propriété
 * (`coach_id in (select coach_ids_portee())`), mais :
 *   · `est_staff_global()`, placé en PREMIER terme du `or`, est vrai pour tout
 *     coach autonome — la clause de propriété était décorative. Mesuré : un
 *     second coach voyait, modifiait et SUPPRIMAIT les programmes du premier ;
 *   · `coach_id` n'était JAMAIS renseigné — 28 programmes en production,
 *     NULL sur les 28, parce que `createProgram` ne l'écrit pas. Corriger la
 *     seule policy aurait rendu chaque coach aveugle à son propre travail.
 *
 * La migration pose donc la propriété à la création (déclencheur, pas
 * applicatif : les insertions PostgREST directes comptent aussi), puis
 * remplace `est_staff_global()` par `is_admin()` dans la branche des modèles,
 * puis réserve `is_public` et `public_subscription_template_id` à
 * l'administrateur et au serveur — en LEVANT 42501, pas en annulant en
 * silence. `status`, `publication_status` et `published_at` restent au coach :
 * c'est la distinction entre son travail interne et la commercialisation.
 *
 * Mesuré : supabase/tests/programmes_cloisonnement_coach.sql, 52 contrôles,
 * dont 26 rougissent quand on rétablit l'état d'avant.
 */
export const MIGRATION_PROGRAMMES_COACH =
  "20261020090000_programmes_prives_par_coach_et_publication_admin.sql";

/*
 * 20261021090000 — LES TROIS DERNIÈRES POLICIES `{public}` DU CATALOGUE.
 *
 * ⚠️ LA DERNIÈRE AMORCE DU MÊME PIÈGE. 20261020090000 avait borné au rôle
 * `authenticated` les policies internes de `programs` et les deux policies de
 * LECTURE de `subscription_templates`. Ses trois policies d'ÉCRITURE portaient
 * encore `{public}`, et `anon` détient les privilèges de table correspondants
 * (GRANT par défaut de Supabase) : elles étaient donc évaluées pour un
 * visiteur, et chacune appelle `is_admin()`, dont P13-B lui a retiré
 * l'EXECUTE. Mesuré, pour les trois commandes : `42501 permission denied for
 * function is_admin`.
 *
 * Le visiteur était refusé et il le reste — ce n'est pas une élévation de
 * privilège. Ce qui change est la NATURE du refus : il vient désormais de la
 * règle d'accès (`new row violates row-level security policy`) et non d'un
 * privilège de fonction manquant. C'est le même mécanisme — une policy
 * permissive évaluée pour `anon` qui LÈVE au lieu de refuser — qui rendait la
 * vitrine publique illisible avant 20261020090000 ; ici aucune page publique
 * n'émet ces commandes, donc rien n'était cassé, mais il ne reste plus de
 * policy capable de le reproduire.
 *
 * `alter policy … to authenticated` seul : les trois conditions `is_admin()`
 * ne sont pas réécrites, donc pas recopiées de travers. Mesuré après : coach,
 * collaborateur et visiteur refusés à l'identique, administrateur accepté sur
 * les trois commandes, vitrine intacte.
 */
export const MIGRATION_CATALOGUE_POLICIES_AUTHENTICATED =
  "20261021090000_subscription_templates_policies_authenticated.sql";

/**
 * 20261022090000 — L'ESPACE COACH DEVIENT RÉELLEMENT INDÉPENDANT.
 *
 * ⚠️ LA CAUSE ÉTAIT `est_staff_global()`, qui rend VRAI pour un coach
 * autonome (`coaches.role = 'assistant'`). Toutes les policies
 * `…_manage_staff_*` de l'agenda, des réglages de réservation et du journal
 * d'emails commençaient par cette branche : un coach lisait, modifiait et
 * SUPPRIMAIT les lignes de l'administrateur. Mesuré avant : suppression d'une
 * disponibilité de l'administrateur depuis le compte coach = 1 ligne, et elle
 * avait disparu.
 *
 * S'y ajoutaient quatre défauts de modèle, tous mesurés :
 *   · `coach_availabilities.coach_id` et `coach_unavailabilities.coach_id`
 *     nullables, sans défaut ni déclencheur, et jamais envoyés par
 *     l'application : toutes les lignes sans propriétaire ;
 *   · `booking_settings` sans colonne de propriétaire : UNE ligne pour tout
 *     le cabinet ;
 *   · `documents_select_global_or_assigned` sans aucune condition sur
 *     l'appelant dans sa branche « visibilité globale » — c'est par là qu'un
 *     nouveau coach voyait les 17 documents de l'administrateur ;
 *   · `email_logs` sans colonne d'auteur : rien à filtrer ;
 *   · les policies Storage du seau `documents` sur `is_coach_or_admin()` :
 *     le fichier restait téléchargeable même la ligne masquée ;
 *   · et surtout les RPC `SECURITY DEFINER` du calendrier, hors RLS, qui
 *     autorisaient sur l'étiquette `assistant` (`update_coach_event_atomic`)
 *     ou balayaient le cabinet entier (`get_busy_ranges`,
 *     `calendar_has_conflict`).
 *
 * Additive : aucune donnée réattribuée. `coach_id` NULL reste NULL, donc
 * réservé à l'administrateur, jusqu'à décision métier.
 */
export const MIGRATION_ESPACE_COACH_ISOLE =
  "20261022090000_espace_coach_isole_agenda_documents_emails.sql";

/**
 * 20261023090000 — LE PROPRIÉTAIRE PASSE DANS LE CHEMIN DE STOCKAGE.
 *
 * ⚠️ IL RESTAIT UNE PORTE DÉROBÉE, ÉCRITE NOIR SUR BLANC DANS LE LOT
 * PRÉCÉDENT : les policies d'écriture du seau `documents` laissaient passer
 * l'opération quand AUCUNE ligne `documents` ne correspondait au chemin. Sans
 * cette branche, le premier téléversement — qui précède la création de la
 * ligne — aurait été impossible ; avec elle, un fichier ORPHELIN (ligne
 * supprimée) redevenait lisible, remplaçable et supprimable par n'importe quel
 * membre du staff.
 *
 * La convention devient `<fiche_coach>/<document_id>/<horodatage>-<nom>` et la
 * policy compare le PREMIER SEGMENT à `current_staff_id()` résolu en base. Ce
 * n'est pas faire confiance au chemin : le navigateur propose un emplacement,
 * la base refuse tout préfixe qui n'est pas celui de l'appelant. Le premier
 * téléversement passe donc sans ligne, et un orphelin reste à son
 * propriétaire.
 *
 * L'ancienne convention `<document_id>/<nom>` continue d'être lue —
 * l'identifiant est cherché dans n'importe quel segment —, aucun fichier n'est
 * déplacé, et un orphelin de l'ancienne forme reste réservé à
 * l'administrateur : son préfixe n'est la fiche de personne.
 */
export const MIGRATION_STORAGE_DOCUMENTS_CHEMIN =
  "20261023090000_storage_documents_proprietaire_dans_le_chemin.sql";

/**
 * MINIATURES DE DOCUMENTS — une image de couverture facultative.
 *
 * Additive, et rien d'autre : une colonne nullable `cover_storage_path` sur
 * `documents`, un seau PRIVÉ dédié `document-covers` (5 Mo, jpeg/png/webp,
 * sans SVG) et ses quatre policies, décalquées de celles du seau `documents`.
 * Aucune reprise de données, aucun document existant réécrit, et le seau
 * `documents` n'est ni modifié ni rendu public.
 */
export const MIGRATION_DOCUMENTS_MINIATURES =
  "20261024090000_documents_miniatures_couverture.sql";

/**
 * AFFECTATIONS DE DOCUMENTS — SORTIR DE L'AUTO-RÉFÉRENCE.
 *
 * Les quatre policies de `document_assignments` ne testaient que
 * `document_id in (select document_ids_*())`, et ces fonctions sont définies
 * par une JOINTURE INTERNE sur `document_assignments` : la PREMIÈRE
 * affectation d'un document était donc impossible, pour tous les rôles. Les
 * policies ne regardaient par ailleurs JAMAIS `student_id` — un coach pouvait
 * affecter l'élève d'un autre, et lire ses affectations. Deux prédicats
 * prenant le couple (document, élève) remplacent cette forme ; `document_ids_*()`
 * n'est pas touchée (les policies Storage s'appuient dessus).
 */
export const MIGRATION_DOCUMENTS_AFFECTATIONS =
  "20261025090000_document_assignments_portee_eleve.sql";

/**
 * ENTRAÎNEMENT — LES TROIS INDEX DE CLÉ ÉTRANGÈRE QUI MANQUAIENT.
 *
 * Strictement additive : trois index, aucune colonne, aucune policy, aucune
 * fonction, aucune donnée. `workout_exercises(session_id)`,
 * `workout_sessions(program_week_id)` et `workout_sessions(program_id)` —
 * ce dernier NON PARTIEL, parce que le seul index existant dont `program_id`
 * était la tête l'était (`WHERE scheduled_date IS NOT NULL`) et ne pouvait donc
 * pas servir un filtre d'égalité général. Aucun index existant n'est modifié
 * ni supprimé.
 *
 * Mesure, base locale reconstruite, volumétrie de production, les index pour
 * seule variable : un enregistrement de programmation 12 semaines passe de
 * 318,5 s à 7,2 s de temps serveur (84 séances, moyenne 3 791 → 86 ms).
 */
export const MIGRATION_ENTRAINEMENT_INDEX =
  "20261026090000_entrainement_index_cles_etrangeres.sql";

/**
 * ENREGISTREMENT GROUPÉ ET ATOMIQUE D'UNE PROGRAMMATION.
 *
 * `save_training_program_sessions(jsonb)` applique tête, semaines, séances
 * créées/supprimées et séances modifiées en UNE transaction et UN aller-retour,
 * là où le chemin précédent émettait 87 à 100 requêtes séquentielles. Elle
 * DÉLÈGUE le contenu de chaque séance à `save_training_session_blocks`,
 * inchangée : aucune règle métier n'est réimplémentée, donc aucune ne peut
 * diverger. `security invoker` — la RLS et le périmètre collaborateur
 * s'appliquent intégralement. Les suppressions sont EXPLICITES : une séance
 * absente de la charge est inchangée, jamais supprimée.
 */
export const MIGRATION_ENREGISTREMENT_GROUPE =
  "20261027090000_save_training_program_sessions_rpc.sql";

/**
 * ENTRAÎNEMENT — DES PRÉDICATS SCALAIRES À LA PLACE DES ENSEMBLES D'IDENTIFIANTS.
 *
 * Expérience de contrôle, la RLS pour seule variable sur un appel groupé de
 * 84 séances : 6 411 ms avec, 89 ms sans. Autrement dit 98,7 % du coût restant
 * était l'évaluation des policies, qui matérialisaient à CHAQUE instruction la
 * liste entière des identifiants autorisés (jusqu'à 5 074 exercices).
 *
 * Les policies `*_manage_staff_*` des six tables d'entraînement appellent
 * désormais neuf prédicats booléens (`programme_ecrivable`, `seance_lisible`,
 * `exercice_ecrivable`…) qui répondent par une recherche d'index. La règle
 * métier est TRANSCRITE À L'IDENTIQUE, et la migration le PROUVE avant de
 * toucher la moindre policy : elle compare, pour chaque identité de la base et
 * chaque ligne des quatre tables, le verdict de l'ancien ensemble et celui du
 * nouveau prédicat, et lève au premier désaccord.
 *
 * Les fonctions d'ensemble sont CONSERVÉES (policies Storage, autres chantiers,
 * et référence de la preuve). Les policies `*_select_assigned_student` de
 * l'élève ne sont pas touchées. `statement_timeout` n'est pas modifié.
 */
export const MIGRATION_ENTRAINEMENT_PREDICATS_RLS =
  "20261028090000_entrainement_predicats_rls_scalaires.sql";

/**
 * LOT D — les prescriptions cardio cessent d'être détruites et recréées.
 *
 * `save_training_session_blocks` traitait les blocs et les exercices par diff
 * mais les prescriptions par REMPLACEMENT (`delete … where block_id = …` puis
 * réinsertion). Leurs identifiants changeaient donc à chaque enregistrement de
 * la séance, même sans modification, et `created_at` était perdu — le mécanisme
 * qui a produit les 228 retours d'exercice orphelins relevés en production.
 *
 * Signature INCHANGÉE, `security invoker` conservé. Trois différences avec la
 * v2 : validation de la forme des identifiants de prescription, diff à la place
 * du remplacement, et `id_mapping.prescriptions` dans le retour. Chacune des 25
 * colonnes issues de la charge porte une garde de présence (le contrat de
 * `session_patch`) : une clé absente conserve la valeur en base, une clé
 * présente à null l'efface.
 *
 * Une charge SANS identifiant de prescription reste acceptée — c'est ce qui
 * permet de déployer la base avant le client.
 */
export const MIGRATION_PRESCRIPTIONS_DIFF =
  "20261029090000_training_prescriptions_synchronisation_differentielle.sql";

/**
 * La SEULE migration que le MODE PRÉSENTIEL a le droit d'ajouter — la
 * traçabilité de l'auteur d'une saisie de séance.
 *
 * ⚠️ ADDITIVE SUR LES DONNÉES, RÉÉCRITURE SUR UNE FONCTION. Elle ajoute trois
 * colonnes nullables sans défaut à `workout_feedback` (`saisie_mode`,
 * `saisie_par`, `saisie_le`) et une contrainte de vocabulaire ; elle ne
 * touche AUCUNE policy, n'accorde AUCUN privilège, et ne réécrit AUCUNE
 * donnée — les lignes antérieures restent à NULL, délibérément.
 *
 * Le point délicat est ailleurs : elle remplace
 * `enforce_workout_feedback_write()`, qui garde déjà quatre règles majeures
 * (immutabilité du snapshot du prescrit, colonnes figées, appartenance de la
 * séance, protection des colonnes de coach). Le corps est repris MOT POUR MOT
 * de `20260827090000_coach_reply_video.sql`, et les blocs A et Z de la
 * migration échouent si l'une de ces gardes manque à l'arrivée.
 * `scripts/tests/mode-presentiel.mts` le revérifie sur le texte, et
 * `supabase/tests/mode_presentiel_tracabilite_checklist.sql` sur une base.
 */
export const MIGRATION_MODE_PRESENTIEL =
  "20261102090000_mode_presentiel_tracabilite.sql";

/**
 * LOT 1 / M1 — AFFECTATION MULTI-COACH, PARTIE ADDITIVE (15/11/2026).
 *
 * ⚠️ DÉCLARATION CONSCIENTE, AVEC SA RAISON. Cette migration fait deux choses
 * qu'un simple compte n'aurait pas distinguées : elle REPREND des données
 * (tout l'opérationnel du compte de test est rattaché au coach réel) et elle
 * ouvre DEUX nouveaux points d'entrée — `reserver_creneau_eleve` et
 * `creer_rendez_vous_staff` — là où `create_appointment_atomic` servait deux
 * intentions derrière un discriminant.
 *
 * ⚠️ ELLE NE SUPPRIME RIEN, ET C'EST VOLONTAIRE. L'application en service
 * appelle encore `create_appointment_atomic` sur sa signature à 10 arguments :
 * M1 la conserve, réduite à un garde-fou qui refuse tout porteur de fiche élève
 * et délègue le chemin staff. Le retrait est une SECONDE migration (M2),
 * volontairement absente du dossier — son SQL est préparé dans
 * `docs/lot1-m2-retrait-ancienne-rpc.md`, et le fichier ne sera créé qu'après
 * le déploiement de M1 et une décision explicite de fermer le retour arrière.
 * Tant qu'il n'existe pas, aucun `supabase db push` ne peut appliquer les deux
 * ensemble.
 *
 * ⚠️ LE NOM A CHANGÉ (ancien : `..._lot1_affectation_multi_coach.sql`). Le
 * fichier a été renommé pour nommer sa moitié : toute base de test où l'ancien
 * nom avait été appliqué doit être remise à plat avant de rejouer M1.
 *
 * Mesures qui l'ont motivée (base réelle, 15/11/2026) : 7 rendez-vous sur 9
 * sans `coach_id`, 5 disponibilités sur 7 sans propriétaire, aucun rendez-vous
 * attribuable depuis sa disponibilité d'origine, et 0 compte à double identité.
 *
 * Revérifiée sur base par `supabase/tests/lot1_affectation_multi_coach_checklist.sql`
 * et sur le texte par `scripts/tests/affectation-multi-coach.mts`.
 */
export const MIGRATION_LOT1_M1_AJOUT =
  "20261115090000_lot1_multi_coach_ajout.sql";

/**
 * B2 — révocation de `anon` sur les trois fonctions ajoutées par M1.
 *
 * ⚠️ ELLE NE TOUCHE QUE DES PRIVILÈGES. Aucun corps de fonction, aucune
 * donnée : `scripts/tests/stabilisation-b1-b2.mts` (ACL-05, ACL-06) le fige.
 */
export const MIGRATION_B2_REVOCATION_ANON =
  "20261119090000_b2_revoquer_anon_fonctions_m1.sql";

/**
 * B1 — découpage du nom du coach dans `get_my_coach_public_profile`.
 *
 * ⚠️ ELLE REMPLACE UNE EXPRESSION, PAS UNE DONNÉE. `coaches.name` n'est pas
 * modifié : la correction du libellé réel de ce champ est une opération de
 * donnée, présentée séparément et hors de toute migration.
 */
export const MIGRATION_B1_DECOUPAGE_NOM_COACH =
  "20261119091000_b1_decoupage_nom_coach.sql";

/**
 * PHOTO REPAS IA — migration du LOT P1, « droit d'analyse par photo ».
 *
 * ⚠️ RAISON DE LA MISE À JOUR DE CE SCELLÉ, ÉCRITE COMME L'EXIGE
 * L'INSTRUCTION PROJET N° 7. Cette migration crée `meal_photo_analyses`, ses
 * deux index partiels, ses policies et ses deux fonctions, et ajoute la
 * colonne NULLABLE `meal_entries.analysis_id`. Elle ne modifie aucune table
 * existante au-delà de cet ajout, et ne touche NI `source_type` NI ses
 * contraintes. Décisions : P0 du 07/12/2026, plafond de 10 validé par Jules.
 *
 * ⚠️ `EMPREINTE_HISTORIQUE` NE BOUGE PAS, et c'est vérifiable : la migration
 * est POSTÉRIEURE à C0.1, donc hors de l'empreinte de l'historique. Le compte
 * ET la liste bougent ENSEMBLE, sans quoi `historique.length` — qui vaut
 * `NOMBRE_DE_MIGRATIONS - 1 - MIGRATIONS_APRES_C0_1.length` — changerait et
 * ferait rougir les points 2, 5 et 6 du contrat.
 *
 * ⚠️ LE NOM ÉVITE DEUX PIÈGES DÉJÀ DOCUMENTÉS : il ne contient pas « lot1 »,
 * qui ferait rougir TEXTE-01 de `affectation-multi-coach.mts`, ni aucun des
 * motifs COURSES (`prix`, `panier`, `_c1_`…), qui le rangerait de force dans
 * `MIGRATIONS_COURSES`.
 */
export const MIGRATION_ANALYSES_PHOTO_REPAS =
  "20261207090000_analyses_photo_repas.sql";

/**
 * P3 — correction de l'anomalie A-01 : une clé d'idempotence vide est refusée
 * par un VERDICT (`cle_invalide`) au lieu de lever une exception PostgreSQL.
 *
 * ⚠️ ELLE NE TOUCHE AUCUNE TABLE ET AUCUN PRIVILÈGE : elle remplace une seule
 * fonction et réécrit deux commentaires. C'est la raison pour laquelle elle
 * n'apparaît dans AUCUNE des garanties de contenu du manifeste.
 */
export const MIGRATION_ANALYSE_PHOTO_CLE_IDEMPOTENCE =
  "20261208090000_analyse_photo_cle_idempotence.sql";

/**
 * P3 — corrections de l'audit indépendant : l'état `uncertain`, le compteur
 * technique d'appels émis, la reprise des orphelines et l'écriture atomique du
 * journal.
 *
 * ⚠️ ELLE TOUCHE DES CONTRAINTES ET DES INDEX, contrairement aux deux
 * précédentes : la contrainte de statut gagne une valeur, et les deux index
 * partiels deviennent restreints aux états actifs. C'est pourquoi elle est une
 * migration à part et non une réécriture.
 */
export const MIGRATION_ANALYSE_PHOTO_ETAT_INCERTAIN =
  "20261209090000_analyse_photo_etat_incertain.sql";

/**
 * P3 — corrections B-01 et B-02 du second audit indépendant : verrou de ligne
 * dans `enregistrer_analyse_photo`, verrou consultatif et recomptage dans
 * `marquer_appel_emis`.
 *
 * ⚠️ ELLE NE TOUCHE AUCUNE TABLE, AUCUN INDEX, AUCUNE POLICY, AUCUN PRIVILÈGE :
 * elle remplace deux fonctions à signature identique, si bien que les droits
 * posés par la migration précédente sont conservés. Vérifié par exécution sur
 * PostgreSQL 17.12 (contrôles W-05 à W-09 du banc complet).
 */
export const MIGRATION_ANALYSE_PHOTO_VERROUS_CONCURRENCE =
  "20261210090000_analyse_photo_verrous_concurrence.sql";

/**
 * P3 — levée des réserves du 11/12/2026 : jour de référence à la bascule de
 * minuit, et transitions internes réservées au serveur.
 *
 * ⚠️ ELLE SUPPRIME TROIS FONCTIONS (`cloturer_analyse_photo`,
 * `marquer_appel_emis`, `reprendre_analyses_orphelines`) et en crée trois
 * variantes `_serveur`, exécutables par `service_role` seul. Aucune table,
 * aucun index, aucune policy. Vérifié par exécution sur PostgreSQL 17.12.
 */
export const MIGRATION_ANALYSE_PHOTO_TRANSITIONS_SERVEUR =
  "20261211090000_analyse_photo_transitions_serveur.sql";

/**
 * P3 — décision définitive du 12/12/2026 : l'élève ne peut plus abandonner une
 * tentative `uncertain`. Supprime `abandonner_analyse_incertaine`, crée
 * `resoudre_analyse_incertaine_serveur` (service_role seul, résolution sur
 * preuve `appel_emis = false`) et le journal append-only
 * `meal_photo_analysis_resolutions`.
 *
 * ⚠️ ELLE CRÉE UNE TABLE — la première depuis P1 dans ce chantier — sans
 * aucun droit client. Aucune table existante n'est modifiée.
 */
export const MIGRATION_ANALYSE_PHOTO_RESOLUTION_INCERTAINE =
  "20261212090000_analyse_photo_resolution_incertaine.sql";

/**
 * P3 — réserves de l'audit indépendant final, 12/12/2026. Ajoute la colonne
 * `details_refus` (stop_details d'un refus du modèle), recrée
 * `cloturer_analyse_photo_serveur` avec un huitième paramètre, et ne laisse
 * à service_role que `select` sur le journal des résolutions.
 */
export const MIGRATION_ANALYSE_PHOTO_RESERVES_AUDIT_FINAL =
  "20261213090000_analyse_photo_reserves_audit_final.sql";

/**
 * P3 — registre des quotas, 13/12/2026 (R-COMPTEUR). Crée
 * `meal_photo_quota_consumptions`, sans clé étrangère vers les repas ni les
 * tentatives ; les deux plafonds y sont comptés, et la suppression d'un repas
 * ne restitue plus aucun droit. Rend le marquage strictement idempotent et
 * retire `details_refus` de la lecture client.
 */
export const MIGRATION_ANALYSE_PHOTO_REGISTRE_QUOTAS =
  "20261214090000_analyse_photo_registre_quotas.sql";

/**
 * Photo IA, lot 2 — autorisations individuelles, 13/12/2026. Crée
 * `photo_ia_autorisations` (absence de ligne = accès interdit), les fonctions
 * `photo_ia_autorisee` (serveur) et `definir_acces_photo_ia` (administrateur ou
 * coach principal), et redéfinit `ouvrir_analyse_photo` avec le verdict
 * `non_autorise`, avant le verrou et toute insertion.
 */
export const MIGRATION_PHOTO_IA_AUTORISATIONS =
  "20261214100000_photo_ia_autorisations.sql";

/**
 * Performances, lot 2, vague 1 — 15/12/2026. Six index (D), suppression de cinq
 * politiques strictement identiques (G), garde staff calculée une fois (F), et
 * `(select f())` autour des fonctions sans argument dans 136 politiques hors
 * calendrier et notifications (C). Aucune fonction créée ni remplacée. A2 de
 * l'audit n'y figure pas (écart mesuré sur la sauvegarde groupée).
 */
export const MIGRATION_PERF_LOT2_VAGUE1 =
  "20261215120000_perf_lot2_vague1_index_et_rls.sql";

/**
 * Performances, lot 2, vague 2 — 19/12/2026. Optimisation H de l'audit :
 * `coalesce(is_admin(), false) or` en tête de `programme_lisible` et
 * `programme_ecrivable`, le reste du corps recopié à l'identique. Aucune
 * politique modifiée ; preuve d'équivalence exécutée dans la migration.
 */
export const MIGRATION_PERF_LOT2_H =
  "20261219090000_perf_lot2_h_court_circuit_admin.sql";

/**
 * Performances, lot 2 — 19/12/2026. Optimisation E de l'audit : les cinq
 * politiques « élève affecté » s'appuient sur des ensembles calculés une fois
 * (`rls_interne.programme_ids_eleve()`, `seance_ids_eleve()`, `bloc_ids_eleve()`,
 * `exercice_ids_eleve()`), dans un schéma non exposé par PostgREST.
 */
export const MIGRATION_PERF_LOT2_E =
  "20261219100000_perf_lot2_e_ensembles_eleve.sql";

/**
 * Performances, lot 2 — 19/12/2026. Optimisation B de l'audit : lecture des
 * affectations de documents par `rls_interne.documents_atteignables(catégorie)`,
 * qui contrôle elle-même la permission de catégorie.
 */
export const MIGRATION_PERF_LOT2_B =
  "20261219110000_perf_lot2_b_affectations_documents.sql";

/**
 * Performances, lot 2 — 20/12/2026. P67 (investigation A2 bis) : les neuf
 * prédicats d'entraînement sont aplatis (plus d'appel imbriqué) et les vingt
 * politiques staff ont un chemin administrateur séparé, appuyé sur
 * `rls_interne.{programme,seance,bloc,exercice}_existe(id)`.
 */
export const MIGRATION_PERF_LOT2_P67 =
  "20261220090000_perf_lot2_p67_predicats_aplatis_chemin_admin.sql";

/**
 * Force, lot R2 — 31/12/2026. Records de force 1RM / 5RM par élève
 * (`student_strength_records`, ajout seulement) et RIR réalisé
 * (`exercise_set_feedback.rir`). Retour arrière : docs/force-r2-retour-arriere.sql.
 */
export const MIGRATION_FORCE_R2 =
  "20261231120000_force_records_eleve_et_rir_realise.sql";

/**
 * Force, lot R3 — 31/12/2026. Désignation explicite des mouvements SBD dans
 * la bibliothèque (`exercise_library.mouvement_sbd`, `definir_mouvement_sbd`).
 * Retour arrière : docs/force-r3-retour-arriere.sql.
 */
export const MIGRATION_FORCE_R3 =
  "20261231130000_force_mouvements_sbd.sql";

/**
 * Force, lot R4 — 31/12/2026. Prescription d'intensité structurée sur
 * `workout_exercises` (mode, référence, intensités, charges directes, unité)
 * et trois fonctions remplacées pour la connaître (`save_training_session_blocks`,
 * `provision_program_copy`, `build_prescribed_snapshot`).
 * Retour arrière : docs/force-r4-retour-arriere.sql.
 */
export const MIGRATION_FORCE_R4 =
  "20261231140000_force_prescription_intensite.sql";

/**
 * Force, lot R5 — 31/12/2026. Détection automatique des records en séance :
 * fonction `detecter_records_retour` (SECURITY DEFINER, exécutable par
 * service_role seul) et registre `student_strength_detections` (anti-doublons, aucun
 * accès client). Retour arrière : docs/force-r5-retour-arriere.sql.
 */
export const MIGRATION_FORCE_R5 =
  "20261231150000_force_detection_records.sql";

/**
 * Force, lot R2 — durcissement du 01/01/2027 (migration COMPLÉMENTAIRE, la
 * migration R2 n'est pas réécrite) : suppression et vidage des records
 * refusés hors cascade d'un élève, auteur immuable, date de réalisation
 * future refusée, annulation d'une correction = rétablissement
 * (`retablit_id`). Retour arrière : docs/force-r2-durcissement-retour-arriere.sql.
 */
export const MIGRATION_FORCE_R2_DURCISSEMENT =
  "20270101100000_force_records_r2_durcissement.sql";

export const MIGRATIONS_COURSES: readonly string[] = [
  MIGRATION_C2,
  MIGRATION_C3,
  MIGRATION_C4_1,
  MIGRATION_C4_2,
  MIGRATION_C4_3C,
];

/**
 * TOUT CE QUI SUIT C0.1, DANS L'ORDRE D'APPLICATION — chantier COURSES compris.
 *
 * ⚠️ C'EST CETTE LISTE QUE LES POINTS 2 ET 5 COMPARENT, et plus
 * `MIGRATIONS_COURSES` seule. Une migration ajoutée sans être inscrite ici
 * rougit toujours : la garantie est intacte, elle a seulement cessé de
 * supposer que le dernier chantier du dépôt serait éternellement COURSES.
 */
export const MIGRATIONS_APRES_C0_1: readonly string[] = [
  ...MIGRATIONS_COURSES,
  MIGRATION_N1_7,
  MIGRATION_N1_7_1,
  MIGRATION_C5_1,
  MIGRATION_DEBUT_PROGRAMME,
  MIGRATION_SUPPRESSION_NOLIO,
  MIGRATION_PROGRESSION_AUTOMATIQUE,
  // Inscrites le 11/10/2026 — voir le bloc de justification ci-dessus.
  MIGRATION_PROGRAM_REVIEW_FLAGS,
  MIGRATION_RAPPELS_AUTOMATIQUES,
  MIGRATION_REVIEW_FLAGS_GRANTS,
  MIGRATION_NOTIFICATIONS_GRANTS,
  MIGRATION_PROFIL_PHYSIOLOGIQUE,
  MIGRATION_CARDIO_ET_CALENDRIER,
  MIGRATION_DOCUMENTS_SECURISES,
  MIGRATION_P13A_ISOLATION,
  MIGRATION_P13A_PERF,
  MIGRATION_P13A_GARDE_ADMIN,
  MIGRATION_P13A_LECTURE_ELEVE,
  MIGRATION_P13B_MODELE,
  MIGRATION_P13B_POLICIES,
  MIGRATION_P13B_FONCTIONS,
  MIGRATION_P13B_NUTRITION,
  MIGRATION_P13B_PROVISION,
  MIGRATION_P13B_RESERVATION,
  MIGRATION_P13B_ADMIN_REEL,
  MIGRATION_P13B_INSERT,
  MIGRATION_P13B_AUTOREF,
  MIGRATION_P13B_RUBRIQUES,
  MIGRATION_P13B_ADMIN_CATEGORIES,
  MIGRATION_PROGRAMMES_COACH,
  MIGRATION_CATALOGUE_POLICIES_AUTHENTICATED,
  MIGRATION_ESPACE_COACH_ISOLE,
  MIGRATION_STORAGE_DOCUMENTS_CHEMIN,
  MIGRATION_DOCUMENTS_MINIATURES,
  MIGRATION_DOCUMENTS_AFFECTATIONS,
  MIGRATION_ENTRAINEMENT_INDEX,
  MIGRATION_ENREGISTREMENT_GROUPE,
  MIGRATION_ENTRAINEMENT_PREDICATS_RLS,
  MIGRATION_PRESCRIPTIONS_DIFF,
  MIGRATION_MODE_PRESENTIEL,
  MIGRATION_LOT1_M1_AJOUT,
  MIGRATION_B2_REVOCATION_ANON,
  MIGRATION_B1_DECOUPAGE_NOM_COACH,
  MIGRATION_ANALYSES_PHOTO_REPAS,
  MIGRATION_ANALYSE_PHOTO_CLE_IDEMPOTENCE,
  MIGRATION_ANALYSE_PHOTO_ETAT_INCERTAIN,
  MIGRATION_ANALYSE_PHOTO_VERROUS_CONCURRENCE,
  MIGRATION_ANALYSE_PHOTO_TRANSITIONS_SERVEUR,
  MIGRATION_ANALYSE_PHOTO_RESOLUTION_INCERTAINE,
  MIGRATION_ANALYSE_PHOTO_RESERVES_AUDIT_FINAL,
  MIGRATION_ANALYSE_PHOTO_REGISTRE_QUOTAS,
  MIGRATION_PHOTO_IA_AUTORISATIONS,
  MIGRATION_PERF_LOT2_VAGUE1,
  MIGRATION_PERF_LOT2_H,
  MIGRATION_PERF_LOT2_E,
  MIGRATION_PERF_LOT2_B,
  MIGRATION_PERF_LOT2_P67,
  MIGRATION_FORCE_R2,
  MIGRATION_FORCE_R3,
  MIGRATION_FORCE_R4,
  MIGRATION_FORCE_R5,
  MIGRATION_FORCE_R2_DURCISSEMENT,
];

/**
 * Le compte attendu — nécessaire, jamais suffisant.
 *
 * 127 = 79 avant C0.1 (figées par `EMPREINTE_HISTORIQUE`) + C0.1 + les 47
 * entrées de `MIGRATIONS_APRES_C0_1`. Le point 6 recalcule l'historique à
 * partir de ce nombre : il ne peut pas être remonté seul sans qu'une migration
 * soit nommée en face.
 *
 * ⚠️ 47 ENTRÉES, PAS 42 LIGNES. La liste commence par `...MIGRATIONS_COURSES`,
 * qui en apporte 5 : la compter à l'œil en donne 42 et fait croire à une
 * incohérence. Valeurs VÉRIFIÉES le 19/11/2026 en exécutant le module —
 * `MIGRATIONS_APRES_C0_1.length` rend 47, l'historique antérieur à C0.1 compte
 * 79 fichiers, et `127 − 1 − 47 = 79` : le point 6 est cohérent.
 *
 * ⚠️ LE TEXTE PRÉCÉDENT ÉTAIT FAUX, et il l'était avant ce chantier : il
 * annonçait « 84 + C0.1 + 39 » pour 125, soit 124. L'erreur a été reconduite
 * une fois (« 84 + C0.1 + 41 » pour 127, soit 126) avant d'être mesurée. Les
 * assertions, elles, n'ont jamais utilisé ces nombres : elles lisent `.length`.
 *
 * ⚠️ AJOUTÉ DE 124 À 125 LE 15/11/2026, en face de
 * `MIGRATION_LOT1_M1_AJOUT`. M1 est la nouvelle migration de ce lot.
 * M2 reste documentée hors du répertoire des migrations et ne sera
 * comptabilisée qu'au moment de sa création effective.
 *
 * ⚠️ AJOUTÉ DE 125 À 127 LE 19/11/2026, en face de
 * `MIGRATION_B2_REVOCATION_ANON` et `MIGRATION_B1_DECOUPAGE_NOM_COACH` — les
 * deux correctifs de stabilisation B2 et B1. RAISON ÉCRITE, puisque ce nombre
 * ne doit jamais être remonté sans elle : B2 ferme le privilège `EXECUTE` que
 * `revoke all … from public` avait laissé à `anon` sur les trois fonctions de
 * M1 ; B1 remplace l'expression qui rendait deux fois un nom sans espace.
 * `EMPREINTE_HISTORIQUE` reste INCHANGÉE : les deux migrations sont
 * postérieures à C0.1, elles n'entrent pas dans l'empreinte de l'historique.
 */
/*
 * ⚠️ 129 DEPUIS LE 08/12/2026, ET LE COMPTE EST LA RAISON D'ÊTRE DE CE
 * FICHIER. La migration ajoutée est
 * `20261208090000_analyse_photo_cle_idempotence.sql` (P3, correction A-01).
 * Modifier ce nombre sans ajouter le fichier, ou l'inverse, fait échouer le
 * contrôle — c'est exactement ce qu'on lui demande.
 */
/*
 * ⚠️ 130 DEPUIS LE 09/12/2026 : la migration corrective de l'audit
 * (`20261209090000_analyse_photo_etat_incertain.sql`) s'ajoute aux 129.
 */
/*
 * ⚠️ 131 DEPUIS LE 10/12/2026 — RAISON ÉCRITE (instruction projet n° 7).
 * La migration `20261210090000_analyse_photo_verrous_concurrence.sql` corrige
 * B-01 (doublons au journal : 73/100 mesurés sur PostgreSQL 17.12, 0/100
 * après) et B-02 (dépassement du plafond technique : 19/100 mesurés, 0/100
 * après). Elle est inscrite en face dans `MIGRATIONS_APRES_C0_1`, si bien que
 * `EMPREINTE_HISTORIQUE` reste inchangée : la migration est postérieure à C0.1.
 */
/*
 * ⚠️ 132 DEPUIS LE 11/12/2026 — RAISON ÉCRITE (instruction projet n° 7).
 * La migration `20261211090000_analyse_photo_transitions_serveur.sql` lève
 * deux réserves du lot final : le plafond technique devient strict à la
 * bascule de minuit (le jour de référence est celui de la tentative), et les
 * trois transitions internes ne sont plus exécutables par l'élève. Inscrite
 * en face dans `MIGRATIONS_APRES_C0_1` ; `EMPREINTE_HISTORIQUE` inchangée.
 */
/*
 * ⚠️ 133 DEPUIS LE 12/12/2026 — RAISON ÉCRITE (instruction projet n° 7).
 * La migration `20261212090000_analyse_photo_resolution_incertaine.sql`
 * applique la décision définitive : l'élève ne transforme plus jamais une
 * tentative `uncertain` en `failed`. Inscrite en face dans
 * `MIGRATIONS_APRES_C0_1` ; `EMPREINTE_HISTORIQUE` inchangée.
 */
/*
 * ⚠️ 134 DEPUIS LE 12/12/2026 (SOIR) — RAISON ÉCRITE (instruction projet n° 7).
 * La migration `20261213090000_analyse_photo_reserves_audit_final.sql` lève
 * les réserves R-1 (conservation des `stop_details` d'un refus du modèle) et
 * R-3 (droits du journal des résolutions : `select` seul pour service_role)
 * de l'audit indépendant final. Inscrite en face dans
 * `MIGRATIONS_APRES_C0_1` ; `EMPREINTE_HISTORIQUE` inchangée.
 */
/*
 * ⚠️ 135 DEPUIS LE 13/12/2026 — RAISON ÉCRITE (instruction projet n° 7).
 * La migration `20261214090000_analyse_photo_registre_quotas.sql` corrige
 * R-COMPTEUR (plafonds contournables par la suppression d'un repas libre :
 * 25 appels autorisés pour un plafond de 20, mesuré sur PostgreSQL 17.12).
 * Inscrite en face dans `MIGRATIONS_APRES_C0_1` ; `EMPREINTE_HISTORIQUE`
 * inchangée.
 */
/*
 * ⚠️ 136 DEPUIS LE 13/12/2026 (LOT 2) — RAISON ÉCRITE (instruction projet n° 7).
 * La migration `20261214100000_photo_ia_autorisations.sql` ajoute
 * l'autorisation individuelle Photo IA par élève (décisions D-1 à D-4 du lot 2)
 * et le verdict `non_autorise` d'`ouvrir_analyse_photo`. Inscrite en face dans
 * `MIGRATIONS_APRES_C0_1` ; `EMPREINTE_HISTORIQUE` inchangée.
 */
/*
 * ⚠️ 137 DEPUIS LE 15/12/2026 (PERF LOT 2, VAGUE 1) — RAISON ÉCRITE
 * (instruction projet n° 7). La migration
 * `20261215120000_perf_lot2_vague1_index_et_rls.sql` applique les
 * optimisations D, G, F et C de l'audit SQL/RLS du lot 2, sans changer
 * aucun droit. Inscrite en face dans `MIGRATIONS_APRES_C0_1` ;
 * `EMPREINTE_HISTORIQUE` inchangée.
 */
/*
 * ⚠️ 138 DEPUIS LE 19/12/2026 (PERF LOT 2, VAGUE 2 — H) — RAISON ÉCRITE
 * (instruction projet n° 7). La migration
 * `20261219090000_perf_lot2_h_court_circuit_admin.sql` place le contrôle
 * administrateur en tête de `programme_lisible` et `programme_ecrivable`,
 * sans changer aucun droit. Inscrite en face dans `MIGRATIONS_APRES_C0_1` ;
 * `EMPREINTE_HISTORIQUE` inchangée.
 */
/*
 * ⚠️ 140 DEPUIS LE 19/12/2026 (PERF LOT 2, E ET B) — RAISON ÉCRITE
 * (instruction projet n° 7). Les migrations
 * `20261219100000_perf_lot2_e_ensembles_eleve.sql` et
 * `20261219110000_perf_lot2_b_affectations_documents.sql` appliquent les
 * optimisations E et B de l'audit SQL/RLS, sans changer aucun droit. Inscrites
 * en face dans `MIGRATIONS_APRES_C0_1` ; `EMPREINTE_HISTORIQUE` inchangée.
 */
/*
 * ⚠️ 141 DEPUIS LE 20/12/2026 (PERF LOT 2, P67) — RAISON ÉCRITE
 * (instruction projet n° 7). La migration
 * `20261220090000_perf_lot2_p67_predicats_aplatis_chemin_admin.sql` aplatit les neuf
 * prédicats d'entraînement et sépare le chemin administrateur des vingt
 * politiques staff (P6 + P7 de l'investigation A2 bis), sans changer aucun
 * droit : la migration prouve elle-même l'équivalence avant de modifier les
 * politiques. Inscrite en face dans `MIGRATIONS_APRES_C0_1` ;
 * `EMPREINTE_HISTORIQUE` inchangée.
 */
/*
 * ⚠️ 142 DEPUIS LE 31/12/2026 (FORCE, LOT R2) — RAISON ÉCRITE
 * (instruction projet n° 7). La migration
 * `20261231120000_force_records_eleve_et_rir_realise.sql` crée la table des
 * records de force (`student_strength_records`, historique en ajout seulement,
 * RLS élève / staff « entraînement ») et ajoute la colonne nullable
 * `exercise_set_feedback.rir` (RIR réalisé). Aucune donnée existante n'est
 * modifiée. NON APPLIQUÉE en Production à cette date. Inscrite en face dans
 * `MIGRATIONS_APRES_C0_1` ; `EMPREINTE_HISTORIQUE` inchangée.
 */
/*
 * ⚠️ 143 DEPUIS LE 31/12/2026 (FORCE, LOT R3) — RAISON ÉCRITE
 * (instruction projet n° 7). La migration
 * `20261231130000_force_mouvements_sbd.sql` ajoute la colonne nullable
 * `exercise_library.mouvement_sbd` (désignation explicite, au plus un exercice
 * global par mouvement) et la fonction `definir_mouvement_sbd` (SECURITY
 * INVOKER). Aucune donnée existante n'est modifiée, aucune politique n'est
 * touchée. NON APPLIQUÉE en Production à cette date. Inscrite en face dans
 * `MIGRATIONS_APRES_C0_1` ; `EMPREINTE_HISTORIQUE` inchangée.
 */
/*
 * ⚠️ 144 DEPUIS LE 31/12/2026 (FORCE, LOT R4) — RAISON ÉCRITE
 * (instruction projet n° 7). La migration
 * `20261231140000_force_prescription_intensite.sql` ajoute six colonnes
 * nullables à `workout_exercises` (prescription d'intensité, charges
 * directes, type de charge — contraintes CHECK), trois fonctions pures de contrôle, et remplace
 * `save_training_session_blocks`, `provision_program_copy` et
 * `build_prescribed_snapshot` par leur définition de Production augmentée des
 * seules lignes R4. Aucune donnée existante n'est modifiée, aucune politique
 * n'est touchée. NON APPLIQUÉE en Production à cette date. Inscrite en face
 * dans `MIGRATIONS_APRES_C0_1` ; `EMPREINTE_HISTORIQUE` inchangée.
 */
/*
 * ⚠️ 145 DEPUIS LE 31/12/2026 (FORCE, LOT R5) — RAISON ÉCRITE
 * (instruction projet n° 7). La migration
 * `20261231150000_force_detection_records.sql` crée le registre
 * `student_strength_detections` (RLS active sans politique, aucun droit pour
 * anon ni authenticated) et la fonction `detecter_records_retour` (SECURITY
 * DEFINER, exécutable par service_role seul). La table des records du lot R2 n'est pas modifiée,
 * aucune donnée existante n'est modifiée, aucune politique existante n'est
 * touchée. NON APPLIQUÉE en Production à cette date. Inscrite en face dans
 * `MIGRATIONS_APRES_C0_1` ; `EMPREINTE_HISTORIQUE` inchangée.
 */
/*
 * ⚠️ 146 DEPUIS LE 01/01/2027 (FORCE, DURCISSEMENT R2) — RAISON ÉCRITE
 * (instruction projet n° 7). La migration complémentaire
 * `20270101100000_force_records_r2_durcissement.sql` corrige les écarts de
 * l'audit R2 (suppression privilégiée, auteur, date future, rétablissement)
 * sans réécrire la migration R2. Elle ne touche que la table des records et
 * ses fonctions de déclencheur ; aucune donnée existante n'est modifiée.
 * NON APPLIQUÉE en Production à cette date. Inscrite en face dans
 * `MIGRATIONS_APRES_C0_1` ; `EMPREINTE_HISTORIQUE` inchangée.
 */
export const NOMBRE_DE_MIGRATIONS = 146;

/**
 * L'empreinte des 79 migrations ANTÉRIEURES à C0.1, dans l'ordre.
 *
 * ⚠️ C'EST ELLE QUI ATTRAPE L'ANTIDATAGE. Une migration étrangère horodatée
 * `20260101…` se rangerait avant C0.1 sans changer ni le nom de la dernière ni
 * l'ordre du couple final ; seule une empreinte de l'historique complet la voit.
 * Elle attrape aussi le renommage silencieux d'une migration passée.
 */
export const EMPREINTE_HISTORIQUE = "9e3a7691dceff667";

export function listerMigrations(): readonly string[] {
  return readdirSync(new URL("../../supabase/migrations/", import.meta.url))
    .filter((f) => f.endsWith(".sql"))
    .sort();
}

/** `20260915090000` → 20260915090000. `null` si le nom n'est pas horodaté. */
export function estampille(nom: string): number | null {
  const m = /^(\d{14})_/.exec(nom);
  return m ? Number(m[1]) : null;
}

export function empreinte(noms: readonly string[]): string {
  return createHash("sha256").update(noms.join("\n")).digest("hex").slice(0, 16);
}

/**
 * Le contrat, en sept points. Chacun peut rougir seul, et chacun nomme ce qui
 * l'a fait rougir.
 *
 * `assert` est passé par la suite appelante : ce module ne dépend d'aucune.
 */
export function verifierContratDesMigrations(assert: typeof import("node:assert/strict")): void {
  const migrations = listerMigrations();

  // 1. LE COMPTE — nécessaire, et volontairement insuffisant à lui seul.
  assert.equal(
    migrations.length,
    NOMBRE_DE_MIGRATIONS,
    `${migrations.length} migrations au lieu de ${NOMBRE_DE_MIGRATIONS} : une migration a été ajoutée ou retirée`,
  );

  // 2. L'ORDRE ET L'IDENTITÉ DES DERNIÈRES. C0.1, puis C2, puis C3 — et rien
  //    après. Antidater l'une d'elles casse l'ordre, et rougit ici.
  assert.deepEqual(
    migrations.slice(-(1 + MIGRATIONS_APRES_C0_1.length)),
    [MIGRATION_C0_1, ...MIGRATIONS_APRES_C0_1],
    "les dernières migrations doivent être C0.1 puis celles déclarées, dans l'ordre",
  );

  // 3. L'HORODATAGE, pas seulement l'ordre alphabétique. Un nom qui trie bien
  //    mais dont l'estampille est antérieure serait accepté par le point 2 sur
  //    un dépôt renommé ; il ne l'est pas ici.
  const tC01 = estampille(MIGRATION_C0_1);
  assert.ok(tC01 !== null, "la migration C0.1 doit être horodatée");
  let precedente = tC01;
  for (const nom of MIGRATIONS_APRES_C0_1) {
    const t = estampille(nom);
    assert.ok(t !== null, `${nom} doit être horodatée`);
    assert.ok(t > precedente, `${nom} (${t}) doit être POSTÉRIEURE à ${precedente}`);
    precedente = t;
  }

  // 4. EXACTEMENT UNE MIGRATION DE LISTE DE COURSES, et c'est celle de C2.
  //    Une seconde migration C2 — un correctif « vite fait » qui redéfinirait
  //    la RPC — rougit ici, là où un simple compte l'aurait absorbée.
  const deCourses = migrations.filter((f) =>
    /shopping|grocer|liste_de_courses|courses|panier|checklist|budget|prix|pont_retail|_c0_|_c1_|_c2_|_c3_|_c4_/i.test(f),
  );
  // ⚠️ C0.1 EST DANS LA COMPARAISON — élargi en C4.1 avec le motif `_c0_|_c1_`.
  // Le verrou du repas consommé appartient au chantier COURSES ; il est
  // simplement nommé à part parce qu'il précède la première liste. L'inclure
  // ici ferme le dernier trou du balayage : une migration nommée `_c1_` ou
  // `_c0_` — un lot qui aurait « juste ajouté une petite table » — n'a plus
  // aucun moyen de passer inaperçue.
  assert.deepEqual(
    deCourses,
    [MIGRATION_C0_1, ...MIGRATIONS_COURSES],
    `migrations COURSES inattendues : ${deCourses.join(", ") || "aucune"}`,
  );

  // 5. RIEN APRÈS LA DERNIÈRE MIGRATION COURSES. Une migration étrangère postérieure serait invisible au
  //    point 2 seulement si elle triait avant — le point 2 la voit ; ici on
  //    nomme précisément les intruses, pour que l'échec soit lisible.
  const apresC01 = migrations.filter((f) => {
    const t = estampille(f);
    return t !== null && t >= tC01;
  });
  const autorisees = new Set([MIGRATION_C0_1, ...MIGRATIONS_APRES_C0_1]);
  assert.deepEqual(
    apresC01,
    [MIGRATION_C0_1, ...MIGRATIONS_APRES_C0_1],
    `migrations inattendues depuis C0.1 : ${apresC01.filter((f) => !autorisees.has(f)).join(", ")}`,
  );

  // 6. L'HISTORIQUE ANTÉRIEUR EST FIGÉ. C1 et C0 n'ont pas gagné de migration
  //    rétroactive, et aucune migration passée n'a été renommée.
  const historique = migrations.filter((f) => {
    const t = estampille(f);
    return t !== null && t < tC01;
  });
  assert.equal(
    historique.length,
    NOMBRE_DE_MIGRATIONS - 1 - MIGRATIONS_APRES_C0_1.length,
    "l'historique antérieur a changé de taille",
  );
  assert.equal(
    empreinte(historique),
    EMPREINTE_HISTORIQUE,
    "une migration a été ajoutée, retirée ou renommée AVANT C0.1 (antidatage)",
  );

  // 7. AUCUN NOM NON HORODATÉ. Une migration sans estampille échapperait aux
  //    points 3, 5 et 6 d'un seul coup.
  const sansEstampille = migrations.filter((f) => estampille(f) === null);
  assert.deepEqual(sansEstampille, [], `migrations sans horodatage : ${sansEstampille.join(", ")}`);
}

/**
 * LE MANIFESTE — la propriété RÉELLE que dix compteurs figés essayaient
 * d'exprimer.
 *
 * ────────────────────────────────────────────────────────────────────────────
 * POURQUOI CE SECOND CONTRÔLE
 * ────────────────────────────────────────────────────────────────────────────
 * Six suites du dépôt portaient un `assert.equal(migrations.length, N)`. Leur
 * intention, écrite noir sur blanc dans `aliments-a1`, était bonne :
 *
 *     « ajouter un fichier au dossier est un acte délibéré, et ce rouge en est
 *       l'accusé de réception »
 *
 * Mais le MOYEN était faux, et il s'est cassé exactement comme prévu : un
 * compte ne dit pas CE QUI a été ajouté, il doit être recopié dans dix
 * fichiers, et le jour où l'un n'est pas mis à jour on remonte le nombre sans
 * regarder. Mesuré le 17/08/2026 : les compteurs disaient 76 et 80 pendant que
 * le dossier en portait 82 — et surtout, **C2 et C3 n'avaient jamais été
 * déclarées au manifeste**, ce que personne n'avait vu.
 *
 * L'accusé de réception existe pourtant déjà, et il est meilleur : le
 * MANIFESTE (`supabase/baseline/manifest.json`) énumère NOMMÉMENT les
 * migrations à rejouer par-dessus le baseline. Ajouter une migration sans l'y
 * déclarer casse le bootstrap d'une base neuve — c'est une conséquence réelle,
 * pas une convention de test.
 *
 * Ce contrôle vérifie donc l'égalité EXACTE des deux ensembles, dans les deux
 * sens. Aucun nombre n'y est écrit en dur.
 */
export const BORNE_POST_BASELINE = "20260724214500";

export function migrationsPostBaseline(): readonly string[] {
  return listerMigrations()
    .filter((f) => f >= BORNE_POST_BASELINE)
    .sort();
}

export function verifierManifesteDesMigrations(assert: typeof import("node:assert/strict")): void {
  const manifeste = JSON.parse(
    readFileSync(new URL("../../supabase/baseline/manifest.json", import.meta.url), "utf8"),
  ) as { migrations_post_baseline_attendues?: unknown };

  const declarees = manifeste.migrations_post_baseline_attendues;
  assert.ok(Array.isArray(declarees), "le manifeste doit énumérer les migrations post-baseline");

  const surDisque = migrationsPostBaseline();
  const declareesTriees = [...(declarees as string[])].sort();

  // Les deux sens, nommés séparément : « oubliée au manifeste » et « déclarée
  // mais absente » sont deux fautes différentes, et le message doit le dire.
  const oubliees = surDisque.filter((f) => !declareesTriees.includes(f));
  assert.deepEqual(
    oubliees,
    [],
    `migration(s) présentes sur le disque mais NON déclarées au manifeste : ${oubliees.join(", ")}`,
  );

  const fantomes = declareesTriees.filter((f) => !surDisque.includes(f));
  assert.deepEqual(
    fantomes,
    [],
    `migration(s) déclarées au manifeste mais absentes du disque : ${fantomes.join(", ")}`,
  );

  assert.deepEqual(declareesTriees, surDisque, "le manifeste et le dossier doivent coïncider");
}
