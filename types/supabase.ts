/**
 * Types pour le client Supabase. À terme, ce fichier doit être remplacé en
 * intégralité par la sortie du CLI Supabase (`supabase gen types typescript`,
 * voir README.md) une fois le schéma (supabase/schema.sql) appliqué à un
 * vrai projet.
 *
 * En attendant, il est tenu à jour à la main, table par table, au fur et à
 * mesure qu'une table est réellement utilisée par le code (`profiles` pour
 * l'authentification/rôles — voir lib/supabase/auth.ts ; `students` et les
 * tables liées pour la fiche élève — voir lib/supabase/students.ts). Les
 * autres tables du schéma ne sont pas encore décrites ici tant qu'aucune
 * page n'y accède, pour ne pas maintenir des types à la main qui risquent
 * de diverger silencieusement du schéma réel.
 */
export interface Database {
  public: {
    Tables: {
      profiles: {
        Row: {
          id: string;
          user_id: string;
          role: "admin" | "coach" | "student";
          first_name: string;
          last_name: string;
          email: string;
          phone: string;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          role: "admin" | "coach" | "student";
          first_name?: string;
          last_name?: string;
          email?: string;
          phone?: string;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          user_id?: string;
          role?: "admin" | "coach" | "student";
          first_name?: string;
          last_name?: string;
          email?: string;
          phone?: string;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      coaches: {
        Row: {
          id: string;
          user_id: string | null;
          name: string;
          email: string;
          role: "admin" | "assistant" | "collaborateur";
          status: "actif" | "inactif";
          specialty: string;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          user_id?: string | null;
          name: string;
          email?: string;
          role?: "admin" | "assistant" | "collaborateur";
          status?: "actif" | "inactif";
          specialty?: string;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          user_id?: string | null;
          name?: string;
          email?: string;
          role?: "admin" | "assistant" | "collaborateur";
          status?: "actif" | "inactif";
          specialty?: string;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      /**
       * Affectation EXPLICITE d'un élève à un collaborateur (modèle P13-B,
       * migration 20261011090000). `students.coach_id` n'est jamais touché :
       * le coach principal reste le coach principal, un collaborateur ne
       * s'approprie jamais un élève. Écriture réservée à l'administrateur
       * (policy `collaborateur_eleves_manage_admin`) ; un collaborateur lit
       * uniquement ses propres lignes (`collaborateur_eleves_select_self`).
       */
      collaborateur_eleves: {
        Row: {
          id: string;
          collaborateur_id: string;
          student_id: string;
          affecte_par: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          collaborateur_id: string;
          student_id: string;
          affecte_par?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          collaborateur_id?: string;
          student_id?: string;
          affecte_par?: string | null;
          created_at?: string;
        };
        Relationships: [];
      };
      /**
       * Niveau accordé à un collaborateur, CATÉGORIE PAR CATÉGORIE (modèle
       * P13-B). Une seule ligne par couple (collaborateur, catégorie) —
       * contrainte `collaborateur_permissions_unique`. L'absence de ligne
       * vaut « aucun accès » : il n'existe pas de niveau « aucun ».
       */
      collaborateur_permissions: {
        Row: {
          id: string;
          collaborateur_id: string;
          categorie: "entrainement" | "suivi_eleve" | "agenda_communication" | "nutrition";
          niveau: "lecture" | "ecriture";
          accorde_par: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          collaborateur_id: string;
          categorie: "entrainement" | "suivi_eleve" | "agenda_communication" | "nutrition";
          niveau: "lecture" | "ecriture";
          accorde_par?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          collaborateur_id?: string;
          categorie?: "entrainement" | "suivi_eleve" | "agenda_communication" | "nutrition";
          niveau?: "lecture" | "ecriture";
          accorde_par?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      students: {
        Row: {
          id: string;
          user_id: string | null;
          coach_id: string | null;
          first_name: string;
          last_name: string;
          email: string;
          phone: string;
          status: "active" | "paused" | "completed";
          start_date: string;
          last_login_at: string | null;
          access_type: "coaching" | "programme_seul";
          deletion_warning_sent_at: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          user_id?: string | null;
          coach_id?: string | null;
          first_name: string;
          last_name: string;
          email?: string;
          phone?: string;
          status?: "active" | "paused" | "completed";
          start_date?: string;
          last_login_at?: string | null;
          access_type?: "coaching" | "programme_seul";
          deletion_warning_sent_at?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          user_id?: string | null;
          coach_id?: string | null;
          first_name?: string;
          last_name?: string;
          email?: string;
          phone?: string;
          status?: "active" | "paused" | "completed";
          start_date?: string;
          last_login_at?: string | null;
          access_type?: "coaching" | "programme_seul";
          deletion_warning_sent_at?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      /**
       * Détails coaching (une ligne par élève) : mensurations de référence,
       * niveau, objectifs, contraintes et préférences — voir
       * docs/supabase-student-model.md pour la répartition students /
       * student_profiles.
       */
      /**
       * P13-B/10 — `student_profiles` SANS les trois colonnes d'attribution
       * d'offre (`assigned_subscription_template_id`, `assigned_stripe_plan`,
       * `assigned_stripe_price_id`), devenues illisibles pour
       * `authenticated`/`anon` par un privilège de COLONNE : un collaborateur,
       * à qui `suivi_eleve` ouvre la fiche de son élève, en déduisait le prix
       * payé par cet élève.
       *
       * ⚠️ C'EST PAR ICI QUE PASSENT LES LECTURES `select *`. Sur la table
       * elle-même, `select *` exige le privilège sur TOUTES les colonnes et
       * tombe en 42501 — pour l'administrateur comme pour l'élève. La vue est
       * en `security_invoker` : droits ET RLS de l'appelant, pas du
       * propriétaire. L'attribution elle-même se lit par
       * `lireAttributionOffre` (lib/supabase/attribution-offre.ts).
       *
       * ⚠️ DÉCRITE ICI ET PAS DANS `Views` À DESSEIN. `Views:
       * Record<string, never>` porte l'index permissif qui laisse passer les
       * tables pas encore décrites à la main (voir l'en-tête du fichier) :
       * remplacer cet index par un objet nommé casse une quarantaine de
       * lectures ailleurs dans le dépôt. Lecture seule : `Insert`/`Update`
       * sont volontairement vides.
       */
      student_profiles_lisible: {
        Row: Omit<
          Database["public"]["Tables"]["student_profiles"]["Row"],
          "assigned_subscription_template_id" | "assigned_stripe_plan" | "assigned_stripe_price_id"
        >;
        Insert: Record<string, never>;
        Update: Record<string, never>;
        Relationships: [];
      };
      student_profiles: {
        Row: {
          id: string;
          student_id: string;
          age: number | null;
          height_cm: number | null;
          current_weight_kg: number | null;
          start_weight_kg: number | null;
          target_weight_kg: number | null;
          goal: string;
          level: string;
          sport_level: string | null;
          training_frequency_per_week: number | null;
          training_location: string;
          food_preferences: unknown;
          sport_preferences: unknown;
          injury_note: unknown;
          main_goal: string;
          secondary_goals: unknown;
          target_date: string | null;
          priority: "haute" | "moyenne" | "basse" | null;
          tracked_indicators: unknown;
          onboarding_completed: boolean;
          onboarding_completed_at: string | null;
          target_timeframe: string | null;
          activity_level: string | null;
          neat_level: string | null;
          sports_practiced: unknown;
          other_activities: unknown;
          available_equipment: unknown;
          favorite_exercises: unknown;
          favorite_gym_exercises: unknown;
          avoided_exercises: unknown;
          injuries: string | null;
          training_notes: string | null;
          medical_treatments: string | null;
          medications: string | null;
          health_notes: string | null;
          hydration_level: string | null;
          daily_water_intake: string | null;
          sleep_duration: string | null;
          sleep_quality: string | null;
          recovery_notes: string | null;
          lifestyle_notes: string | null;
          motivation_source: string | null;
          recent_life_events: string | null;
          mental_wellbeing_goal: string | null;
          emotional_wellbeing_notes: string | null;
          disliked_foods: unknown;
          allergies: unknown;
          intolerances: unknown;
          diet_type: string | null;
          preferred_meal_count: number | null;
          meal_timing_notes: string | null;
          hunger_notes: string | null;
          snacking_notes: string | null;
          work_schedule_notes: string | null;
          nutrition_notes: string | null;
          billing_access_mode: "subscription_required" | "manual_allowed" | "manual_blocked";
          assigned_stripe_plan: string | null;
          assigned_stripe_price_id: string | null;
          access_note: string;
          access_updated_at: string | null;
          access_updated_by: string | null;
          assigned_subscription_template_id: string | null;
          vma_kmh: number | null;
          hr_max: number | null;
          hr_resting: number | null;
          ftp_watts: number | null;
          reference_paces: unknown;
          last_fitness_test_date: string | null;
          fitness_test_protocol: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          student_id: string;
          age?: number | null;
          height_cm?: number | null;
          current_weight_kg?: number | null;
          start_weight_kg?: number | null;
          target_weight_kg?: number | null;
          goal?: string;
          level?: string;
          sport_level?: string | null;
          training_frequency_per_week?: number | null;
          training_location?: string;
          food_preferences?: unknown;
          sport_preferences?: unknown;
          injury_note?: unknown;
          main_goal?: string;
          secondary_goals?: unknown;
          target_date?: string | null;
          priority?: "haute" | "moyenne" | "basse" | null;
          tracked_indicators?: unknown;
          onboarding_completed?: boolean;
          onboarding_completed_at?: string | null;
          target_timeframe?: string | null;
          activity_level?: string | null;
          neat_level?: string | null;
          sports_practiced?: unknown;
          other_activities?: unknown;
          available_equipment?: unknown;
          favorite_exercises?: unknown;
          favorite_gym_exercises?: unknown;
          avoided_exercises?: unknown;
          injuries?: string | null;
          training_notes?: string | null;
          medical_treatments?: string | null;
          medications?: string | null;
          health_notes?: string | null;
          hydration_level?: string | null;
          daily_water_intake?: string | null;
          sleep_duration?: string | null;
          sleep_quality?: string | null;
          recovery_notes?: string | null;
          lifestyle_notes?: string | null;
          motivation_source?: string | null;
          recent_life_events?: string | null;
          mental_wellbeing_goal?: string | null;
          emotional_wellbeing_notes?: string | null;
          disliked_foods?: unknown;
          allergies?: unknown;
          intolerances?: unknown;
          diet_type?: string | null;
          preferred_meal_count?: number | null;
          meal_timing_notes?: string | null;
          hunger_notes?: string | null;
          snacking_notes?: string | null;
          work_schedule_notes?: string | null;
          nutrition_notes?: string | null;
          billing_access_mode?: "subscription_required" | "manual_allowed" | "manual_blocked";
          assigned_stripe_plan?: string | null;
          assigned_stripe_price_id?: string | null;
          access_note?: string;
          access_updated_at?: string | null;
          access_updated_by?: string | null;
          assigned_subscription_template_id?: string | null;
          vma_kmh?: number | null;
          hr_max?: number | null;
          hr_resting?: number | null;
          ftp_watts?: number | null;
          reference_paces?: unknown;
          last_fitness_test_date?: string | null;
          fitness_test_protocol?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          student_id?: string;
          age?: number | null;
          height_cm?: number | null;
          current_weight_kg?: number | null;
          start_weight_kg?: number | null;
          target_weight_kg?: number | null;
          goal?: string;
          level?: string;
          sport_level?: string | null;
          training_frequency_per_week?: number | null;
          training_location?: string;
          food_preferences?: unknown;
          sport_preferences?: unknown;
          injury_note?: unknown;
          main_goal?: string;
          secondary_goals?: unknown;
          target_date?: string | null;
          priority?: "haute" | "moyenne" | "basse" | null;
          tracked_indicators?: unknown;
          onboarding_completed?: boolean;
          onboarding_completed_at?: string | null;
          target_timeframe?: string | null;
          activity_level?: string | null;
          neat_level?: string | null;
          sports_practiced?: unknown;
          other_activities?: unknown;
          available_equipment?: unknown;
          favorite_exercises?: unknown;
          favorite_gym_exercises?: unknown;
          avoided_exercises?: unknown;
          injuries?: string | null;
          training_notes?: string | null;
          medical_treatments?: string | null;
          medications?: string | null;
          health_notes?: string | null;
          hydration_level?: string | null;
          daily_water_intake?: string | null;
          sleep_duration?: string | null;
          sleep_quality?: string | null;
          recovery_notes?: string | null;
          lifestyle_notes?: string | null;
          motivation_source?: string | null;
          recent_life_events?: string | null;
          mental_wellbeing_goal?: string | null;
          emotional_wellbeing_notes?: string | null;
          disliked_foods?: unknown;
          allergies?: unknown;
          intolerances?: unknown;
          diet_type?: string | null;
          preferred_meal_count?: number | null;
          meal_timing_notes?: string | null;
          hunger_notes?: string | null;
          snacking_notes?: string | null;
          work_schedule_notes?: string | null;
          nutrition_notes?: string | null;
          billing_access_mode?: "subscription_required" | "manual_allowed" | "manual_blocked";
          assigned_stripe_plan?: string | null;
          assigned_stripe_price_id?: string | null;
          access_note?: string;
          access_updated_at?: string | null;
          access_updated_by?: string | null;
          assigned_subscription_template_id?: string | null;
          vma_kmh?: number | null;
          hr_max?: number | null;
          hr_resting?: number | null;
          ftp_watts?: number | null;
          reference_paces?: unknown;
          last_fitness_test_date?: string | null;
          fitness_test_protocol?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      progress_photos: {
        Row: {
          id: string;
          student_id: string;
          type: "avant" | "actuelle" | "objectif" | "mensuelle";
          date: string;
          weight_kg: number | null;
          note: string;
          image_url: string | null;
          storage_path: string | null;
          pending: boolean;
          photo_type: "face" | "profil" | "dos" | "autre";
          uploaded_by: string | null;
          file_name: string | null;
          file_size_bytes: number | null;
          file_mime_type: string | null;
          is_before_candidate: boolean;
          is_after_candidate: boolean;
          status: "active" | "archived";
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          student_id: string;
          type: "avant" | "actuelle" | "objectif" | "mensuelle";
          date?: string;
          weight_kg?: number | null;
          note?: string;
          image_url?: string | null;
          storage_path?: string | null;
          pending?: boolean;
          photo_type?: "face" | "profil" | "dos" | "autre";
          uploaded_by?: string | null;
          file_name?: string | null;
          file_size_bytes?: number | null;
          file_mime_type?: string | null;
          is_before_candidate?: boolean;
          is_after_candidate?: boolean;
          status?: "active" | "archived";
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          student_id?: string;
          type?: "avant" | "actuelle" | "objectif" | "mensuelle";
          date?: string;
          weight_kg?: number | null;
          note?: string;
          image_url?: string | null;
          storage_path?: string | null;
          pending?: boolean;
          photo_type?: "face" | "profil" | "dos" | "autre";
          uploaded_by?: string | null;
          file_name?: string | null;
          file_size_bytes?: number | null;
          file_mime_type?: string | null;
          is_before_candidate?: boolean;
          is_after_candidate?: boolean;
          status?: "active" | "archived";
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      body_measurements: {
        Row: {
          id: string;
          student_id: string;
          type: string;
          unit: string;
          start_value: number;
          current_value: number;
          note: string;
          last_updated_at: string;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          student_id: string;
          type: string;
          unit?: string;
          start_value: number;
          current_value: number;
          note?: string;
          last_updated_at?: string;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          student_id?: string;
          type?: string;
          unit?: string;
          start_value?: number;
          current_value?: number;
          note?: string;
          last_updated_at?: string;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      custom_measurements: {
        Row: {
          id: string;
          student_id: string;
          name: string;
          unit: string;
          start_value: number;
          current_value: number;
          note: string;
          last_updated_at: string;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          student_id: string;
          name: string;
          unit?: string;
          start_value: number;
          current_value: number;
          note?: string;
          last_updated_at?: string;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          student_id?: string;
          name?: string;
          unit?: string;
          start_value?: number;
          current_value?: number;
          note?: string;
          last_updated_at?: string;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      payments: {
        Row: {
          id: string;
          student_id: string;
          offer_name: string;
          monthly_price_euros: number;
          duration_months: number;
          total_price_euros: number;
          paid_amount_euros: number;
          status: "à jour" | "en attente" | "en retard" | "terminé";
          method: "virement" | "carte" | "espèces" | "chèque" | "autre";
          next_payment_date: string | null;
          installments_total: number;
          installments_paid: number;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          student_id: string;
          offer_name?: string;
          monthly_price_euros?: number;
          duration_months?: number;
          total_price_euros?: number;
          paid_amount_euros?: number;
          status?: "à jour" | "en attente" | "en retard" | "terminé";
          method?: "virement" | "carte" | "espèces" | "chèque" | "autre";
          next_payment_date?: string | null;
          installments_total?: number;
          installments_paid?: number;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          student_id?: string;
          offer_name?: string;
          monthly_price_euros?: number;
          duration_months?: number;
          total_price_euros?: number;
          paid_amount_euros?: number;
          status?: "à jour" | "en attente" | "en retard" | "terminé";
          method?: "virement" | "carte" | "espèces" | "chèque" | "autre";
          next_payment_date?: string | null;
          installments_total?: number;
          installments_paid?: number;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      payment_entries: {
        Row: {
          id: string;
          payment_id: string;
          student_id: string;
          amount: number;
          date: string;
          method: "virement" | "carte" | "espèces" | "chèque" | "autre";
          note: string;
          status: "à jour" | "en attente" | "en retard" | "terminé";
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          payment_id: string;
          student_id: string;
          amount: number;
          date?: string;
          method?: "virement" | "carte" | "espèces" | "chèque" | "autre";
          note?: string;
          status?: "à jour" | "en attente" | "en retard" | "terminé";
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          payment_id?: string;
          student_id?: string;
          amount?: number;
          date?: string;
          method?: "virement" | "carte" | "espèces" | "chèque" | "autre";
          note?: string;
          status?: "à jour" | "en attente" | "en retard" | "terminé";
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      coach_notes: {
        Row: {
          id: string;
          student_id: string;
          coach_id: string | null;
          text: string;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          student_id: string;
          coach_id?: string | null;
          text: string;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          student_id?: string;
          coach_id?: string | null;
          text?: string;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      weight_entries: {
        Row: {
          id: string;
          student_id: string;
          weight_kg: number;
          recorded_at: string;
          source: "initial" | "student_update" | "coach_update";
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          student_id: string;
          weight_kg: number;
          recorded_at?: string;
          source?: "initial" | "student_update" | "coach_update";
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          student_id?: string;
          weight_kg?: number;
          recorded_at?: string;
          source?: "initial" | "student_update" | "coach_update";
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      workout_feedback: {
        Row: {
          id: string;
          student_id: string;
          session_id: string | null;
          program_id: string | null;
          session_key: string | null;
          session_ref_label: string;
          prescribed_snapshot: Record<string, unknown> | null;
          performed_at: string | null;
          duration_minutes: number | null;
          session_status: string | null;
          completed: boolean;
          global_rpe: number | null;
          global_comment: string;
          pain: string;
          status: "a-traiter" | "traité" | "important";
          coach_reply: string;
          // Réponse VIDÉO du coach (migration 20260827090000).
          // `coach_reply_video_uploaded_at` est DÉRIVÉ par
          // enforce_workout_feedback_write() : il n'est jamais à écrire depuis
          // l'application, seulement à lire — c'est lui qui datera la purge
          // des 3 jours. Il n'apparaît donc ni dans Insert ni dans Update : le
          // type PORTE la règle, il ne se contente pas de la commenter.
          coach_reply_video_path: string | null;
          coach_reply_video_uploaded_at: string | null;
          coach_reply_video_annotations: unknown[] | null;
          // TRAÇABILITÉ DE LA SAISIE (migration 20261102090000).
          // ⚠️ ABSENTES DE `Insert` ET DE `Update`, DÉLIBÉRÉMENT. Ces trois
          // colonnes sont DÉRIVÉES par enforce_workout_feedback_write() :
          // l'application ne les écrit jamais, elle les lit. Le type porte la
          // règle au lieu de la commenter — exactement comme
          // `coach_reply_video_uploaded_at` juste au-dessus.
          //
          // `null` sur `saisie_mode` n'est pas un trou : c'est « on ne sait
          // pas ». Les retours antérieurs à cette migration, et les écritures
          // système, le valent.
          saisie_mode: "autonome" | "presentiel" | null;
          saisie_par: string | null;
          saisie_le: string | null;
          submitted_at: string;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          student_id: string;
          session_id?: string | null;
          program_id?: string | null;
          session_key?: string | null;
          session_ref_label?: string;
          prescribed_snapshot?: Record<string, unknown> | null;
          performed_at?: string | null;
          duration_minutes?: number | null;
          session_status?: string | null;
          completed?: boolean;
          global_rpe?: number | null;
          global_comment?: string;
          pain?: string;
          status?: "a-traiter" | "traité" | "important";
          coach_reply?: string;
          submitted_at?: string;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          student_id?: string;
          session_id?: string | null;
          program_id?: string | null;
          session_key?: string | null;
          session_ref_label?: string;
          prescribed_snapshot?: Record<string, unknown> | null;
          performed_at?: string | null;
          duration_minutes?: number | null;
          session_status?: string | null;
          completed?: boolean;
          global_rpe?: number | null;
          global_comment?: string;
          pain?: string;
          status?: "a-traiter" | "traité" | "important";
          coach_reply?: string;
          // Une réponse vidéo ne NAÎT jamais avec le retour — c'est l'élève
          // qui crée la ligne, et le gardien lui remet ces colonnes à null.
          // Elle est ATTACHÉE après coup, par le coach : donc ici, et pas
          // dans Insert.
          coach_reply_video_path?: string | null;
          coach_reply_video_annotations?: unknown[] | null;
          submitted_at?: string;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      exercise_feedback: {
        Row: {
          id: string;
          workout_feedback_id: string;
          student_id: string;
          exercise_id: string | null;
          exercise_name: string;
          exercise_order: number | null;
          rpe: number | null;
          comment: string;
          // Remplacement déclaré par l'élève (migration 20260820090000).
          // `substitute_exercise_name` est DÉRIVÉ de l'identifiant par le
          // trigger enforce_exercise_feedback_substitution : il n'est jamais
          // à écrire depuis l'application, seulement à lire.
          substitute_exercise_library_id: string | null;
          substitute_exercise_name: string | null;
          // Vidéo de technique de l'élève (migration 20260826090000).
          // `video_uploaded_at` est DÉRIVÉ par enforce_exercise_feedback_write() :
          // il n'est jamais à écrire depuis l'application, seulement à lire —
          // c'est lui qui datera la purge des 30 jours.
          video_path: string | null;
          video_uploaded_at: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          workout_feedback_id: string;
          student_id: string;
          exercise_id?: string | null;
          exercise_name: string;
          exercise_order?: number | null;
          rpe?: number | null;
          comment?: string;
          substitute_exercise_library_id?: string | null;
          video_path?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          workout_feedback_id?: string;
          student_id?: string;
          exercise_id?: string | null;
          exercise_name?: string;
          exercise_order?: number | null;
          rpe?: number | null;
          comment?: string;
          substitute_exercise_library_id?: string | null;
          video_path?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      exercise_set_feedback: {
        Row: {
          id: string;
          exercise_feedback_id: string;
          student_id: string;
          set_number: number;
          load_used: string;
          reps_done: string;
          rpe: number | null;
          /** RIR réalisé (0 à 10, pas de 0,5) — migration 20261231120000 (lot R2). */
          rir: number | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          exercise_feedback_id: string;
          student_id: string;
          set_number: number;
          load_used?: string;
          reps_done?: string;
          rpe?: number | null;
          rir?: number | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          exercise_feedback_id?: string;
          student_id?: string;
          set_number?: number;
          load_used?: string;
          reps_done?: string;
          rpe?: number | null;
          rir?: number | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      /**
       * Records de force 1RM / 5RM — migration 20261231120000 (lot R2).
       * Historique en ajout seulement : aucune mise à jour ni suppression
       * côté client (pas de politique, privilèges retirés, déclencheur).
       */
      student_strength_records: {
        Row: {
          id: string;
          student_id: string;
          exercise_library_id: string;
          type_record: "1rm" | "5rm";
          charge_kg: number;
          unite_charge: "totale" | "par_haltere";
          statut: "reel" | "estime";
          source: "coach" | "eleve" | "detection_seance";
          realise_le: string;
          workout_feedback_id: string | null;
          set_number: number | null;
          remplace_id: string | null;
          annule: boolean;
          motif: string;
          cree_par: string | null;
          cree_le: string;
          /**
           * Rétablissement (migration complémentaire 20270101100000) : entrée
           * dont les valeurs sont rétablies. ABSENTE tant que cette migration
           * n'est pas appliquée — d'où le champ facultatif.
           */
          retablit_id?: string | null;
        };
        Insert: {
          id?: string;
          student_id: string;
          exercise_library_id: string;
          type_record: "1rm" | "5rm";
          charge_kg: number;
          unite_charge: "totale" | "par_haltere";
          statut: "reel" | "estime";
          source: "coach" | "eleve" | "detection_seance";
          realise_le: string;
          workout_feedback_id?: string | null;
          set_number?: number | null;
          remplace_id?: string | null;
          annule?: boolean;
          motif?: string;
          /** Imposé par la base (`auth.uid()`) : toute valeur envoyée est ignorée. */
          cree_par?: string | null;
          /** Imposé par la base (`now()`) : toute valeur envoyée est ignorée. */
          cree_le?: string;
        };
        /** Aucune mise à jour n'est admise : historique en ajout seulement. */
        Update: Record<string, never>;
        Relationships: [];
      };
      programs: {
        Row: {
          id: string;
          coach_id: string | null;
          name: string;
          goal: string;
          level: string;
          duration_weeks: number;
          description: string;
          status: "brouillon" | "actif" | "archivé";
          owner_student_id: string | null;
          source_template_id: string | null;
          source_checkout_session_id: string | null;
          banner_url: string | null;
          program_mode: "individuel" | "groupe";
          group_start_date: string | null;
          is_public: boolean;
          public_subscription_template_id: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          coach_id?: string | null;
          name: string;
          goal?: string;
          level?: string;
          duration_weeks?: number;
          description?: string;
          status?: "brouillon" | "actif" | "archivé";
          owner_student_id?: string | null;
          source_template_id?: string | null;
          source_checkout_session_id?: string | null;
          banner_url?: string | null;
          program_mode?: "individuel" | "groupe";
          group_start_date?: string | null;
          is_public?: boolean;
          public_subscription_template_id?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          coach_id?: string | null;
          name?: string;
          goal?: string;
          level?: string;
          duration_weeks?: number;
          description?: string;
          status?: "brouillon" | "actif" | "archivé";
          owner_student_id?: string | null;
          source_template_id?: string | null;
          source_checkout_session_id?: string | null;
          banner_url?: string | null;
          program_mode?: "individuel" | "groupe";
          group_start_date?: string | null;
          is_public?: boolean;
          public_subscription_template_id?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      program_weeks: {
        Row: {
          id: string;
          program_id: string;
          week_number: number;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          program_id: string;
          week_number: number;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          program_id?: string;
          week_number?: number;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      workout_sessions: {
        Row: {
          id: string;
          program_id: string;
          program_week_id: string;
          day: string;
          is_rest_day: boolean;
          name: string;
          muscle_group: string;
          duration_minutes: number | null;
          warmup: string;
          coach_notes: string;
          session_type: "strength" | "cardio" | "mixed";
          banner_url: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          program_id: string;
          program_week_id: string;
          day: string;
          is_rest_day?: boolean;
          name?: string;
          muscle_group?: string;
          duration_minutes?: number | null;
          warmup?: string;
          coach_notes?: string;
          session_type?: "strength" | "cardio" | "mixed";
          banner_url?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          program_id?: string;
          program_week_id?: string;
          day?: string;
          is_rest_day?: boolean;
          name?: string;
          muscle_group?: string;
          duration_minutes?: number | null;
          warmup?: string;
          coach_notes?: string;
          session_type?: "strength" | "cardio" | "mixed";
          banner_url?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      training_blocks: {
        Row: {
          id: string;
          session_id: string;
          block_type:
            | "standard"
            | "warmup"
            | "strength"
            | "superset"
            | "tri_set"
            | "giant_set"
            | "circuit"
            | "emom"
            | "amrap"
            | "interval"
            | "cooldown"
            | "benchmark"
            | "custom"
            | "cardio";
          title: string | null;
          description: string | null;
          scoring_type: string | null;
          color_key: "gray" | "red" | "orange" | "yellow" | "green" | "blue" | "purple";
          rounds: number | null;
          time_cap_seconds: number | null;
          duration_seconds: number | null;
          work_seconds: number | null;
          rest_seconds: number | null;
          rest_between_rounds_seconds: number | null;
          emom_minutes: number | null;
          position: number;
          media_path: string | null;
          cardio_type: string | null;
          machine_type: string | null;
          version_number: number;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          session_id: string;
          block_type?: string;
          title?: string | null;
          description?: string | null;
          scoring_type?: string | null;
          color_key?: string;
          rounds?: number | null;
          time_cap_seconds?: number | null;
          duration_seconds?: number | null;
          work_seconds?: number | null;
          rest_seconds?: number | null;
          rest_between_rounds_seconds?: number | null;
          emom_minutes?: number | null;
          position?: number;
          media_path?: string | null;
          cardio_type?: string | null;
          machine_type?: string | null;
          version_number?: number;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          session_id?: string;
          block_type?: string;
          title?: string | null;
          description?: string | null;
          scoring_type?: string | null;
          color_key?: string;
          rounds?: number | null;
          time_cap_seconds?: number | null;
          duration_seconds?: number | null;
          work_seconds?: number | null;
          rest_seconds?: number | null;
          rest_between_rounds_seconds?: number | null;
          emom_minutes?: number | null;
          position?: number;
          media_path?: string | null;
          cardio_type?: string | null;
          machine_type?: string | null;
          version_number?: number;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      training_prescriptions: {
        Row: {
          id: string;
          exercise_id: string | null;
          block_id: string | null;
          parent_prescription_id: string | null;
          set_number: number;
          set_type: "normal" | "warmup" | "top_set" | "back_off" | "failure" | "optional";
          segment_type: "single" | "repeat_group" | "work" | "recovery" | "ramp_up" | "ramp_down" | null;
          title: string | null;
          target_reps: number | null;
          reps_min: number | null;
          reps_max: number | null;
          duration_seconds: number | null;
          distance_meters: number | null;
          elevation_gain_meters: number | null;
          repetitions: number | null;
          work_duration_seconds: number | null;
          recovery_duration_seconds: number | null;
          recovery_distance_meters: number | null;
          set_recovery_seconds: number | null;
          target_load: number | null;
          load_unit: "kg" | "lb";
          load_input_mode: "total" | "per_side" | "per_implement";
          target_percentage: number | null;
          target_rpe: number | null;
          target_rir: number | null;
          bodyweight_percentage: number | null;
          intensity_target_type:
            | "vma_percentage"
            | "speed_kmh"
            | "pace"
            | "heart_rate_zone"
            | "heart_rate_percentage"
            | "rpe"
            | "power"
            | "race_pace"
            | "free"
            | "custom"
            | null;
          target_vma_percentage: number | null;
          target_speed_kmh: number | null;
          target_pace_seconds_per_km: number | null;
          target_hr_percentage: number | null;
          target_hr_zone: string | null;
          target_power_watts: number | null;
          target_cadence: number | null;
          incline_percentage: number | null;
          intensity_min: number | null;
          intensity_max: number | null;
          surface: string | null;
          terrain: string | null;
          equipment_type: string | null;
          tempo_eccentric: number | null;
          tempo_bottom_pause: number | null;
          tempo_concentric: number | null;
          tempo_top_pause: number | null;
          rest_seconds: number | null;
          coach_notes: string | null;
          position: number;
          data_source: "manual" | "garmin" | "apple_health" | "strava" | "coros" | "polar" | "other";
          external_activity_id: string | null;
          imported_at: string | null;
          raw_summary: unknown;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          exercise_id?: string | null;
          block_id?: string | null;
          parent_prescription_id?: string | null;
          set_number: number;
          set_type?: string;
          segment_type?: string | null;
          title?: string | null;
          target_reps?: number | null;
          reps_min?: number | null;
          reps_max?: number | null;
          duration_seconds?: number | null;
          distance_meters?: number | null;
          elevation_gain_meters?: number | null;
          repetitions?: number | null;
          work_duration_seconds?: number | null;
          recovery_duration_seconds?: number | null;
          recovery_distance_meters?: number | null;
          set_recovery_seconds?: number | null;
          target_load?: number | null;
          load_unit?: string;
          load_input_mode?: string;
          target_percentage?: number | null;
          target_rpe?: number | null;
          target_rir?: number | null;
          bodyweight_percentage?: number | null;
          intensity_target_type?: string | null;
          target_vma_percentage?: number | null;
          target_speed_kmh?: number | null;
          target_pace_seconds_per_km?: number | null;
          target_hr_percentage?: number | null;
          target_hr_zone?: string | null;
          target_power_watts?: number | null;
          target_cadence?: number | null;
          incline_percentage?: number | null;
          intensity_min?: number | null;
          intensity_max?: number | null;
          surface?: string | null;
          terrain?: string | null;
          equipment_type?: string | null;
          tempo_eccentric?: number | null;
          tempo_bottom_pause?: number | null;
          tempo_concentric?: number | null;
          tempo_top_pause?: number | null;
          rest_seconds?: number | null;
          coach_notes?: string | null;
          position?: number;
          data_source?: string;
          external_activity_id?: string | null;
          imported_at?: string | null;
          raw_summary?: unknown;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          exercise_id?: string | null;
          block_id?: string | null;
          parent_prescription_id?: string | null;
          set_number?: number;
          set_type?: string;
          segment_type?: string | null;
          title?: string | null;
          target_reps?: number | null;
          reps_min?: number | null;
          reps_max?: number | null;
          duration_seconds?: number | null;
          distance_meters?: number | null;
          elevation_gain_meters?: number | null;
          repetitions?: number | null;
          work_duration_seconds?: number | null;
          recovery_duration_seconds?: number | null;
          recovery_distance_meters?: number | null;
          set_recovery_seconds?: number | null;
          target_load?: number | null;
          load_unit?: string;
          load_input_mode?: string;
          target_percentage?: number | null;
          target_rpe?: number | null;
          target_rir?: number | null;
          bodyweight_percentage?: number | null;
          intensity_target_type?: string | null;
          target_vma_percentage?: number | null;
          target_speed_kmh?: number | null;
          target_pace_seconds_per_km?: number | null;
          target_hr_percentage?: number | null;
          target_hr_zone?: string | null;
          target_power_watts?: number | null;
          target_cadence?: number | null;
          incline_percentage?: number | null;
          intensity_min?: number | null;
          intensity_max?: number | null;
          surface?: string | null;
          terrain?: string | null;
          equipment_type?: string | null;
          tempo_eccentric?: number | null;
          tempo_bottom_pause?: number | null;
          tempo_concentric?: number | null;
          tempo_top_pause?: number | null;
          rest_seconds?: number | null;
          coach_notes?: string | null;
          position?: number;
          data_source?: string;
          external_activity_id?: string | null;
          imported_at?: string | null;
          raw_summary?: unknown;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      session_templates: {
        Row: {
          id: string;
          coach_id: string | null;
          name: string;
          description: string;
          session_type: "strength" | "cardio" | "mixed";
          muscle_group: string;
          duration_minutes: number | null;
          content: unknown;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          coach_id?: string | null;
          name: string;
          description?: string;
          session_type?: string;
          muscle_group?: string;
          duration_minutes?: number | null;
          content?: unknown;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          coach_id?: string | null;
          name?: string;
          description?: string;
          session_type?: string;
          muscle_group?: string;
          duration_minutes?: number | null;
          content?: unknown;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      workout_exercises: {
        Row: {
          id: string;
          session_id: string;
          order_index: number;
          name: string;
          sets: number;
          reps: string;
          rest_seconds: number;
          tempo: string;
          recommended_load: string;
          // RPE cible prescrit ("8" ou séquence "8-8-9") — nullable, migration
          // 20260803190000 (feat/student-previous-set-performance).
          recommended_rpe: string | null;
          video_url: string;
          notes: string;
          muscle_group: string | null;
          exercise_library_id: string | null;
          // Rattachement optionnel à un bloc `training_blocks` (chantier
          // multi-blocs) — présent dans la vraie table, absent des types
          // générés jusqu'au Lot 2. `null` = exercice hérité non encore
          // rattaché à un bloc.
          block_id: string | null;
          superset_label: string | null;
          // Prescription d'intensité (lot R4, migration 20261231140000 —
          // NON appliquée en Production au 31/12/2026). Aucun code ne doit
          // supposer leur présence avant la migration : `select("*")` ne les
          // rend pas, d'où les clés optionnelles côté lecture
          // (`ColonnesPrescriptionForce`).
          intensite_mode: "pourcentage" | "rpe" | "rir" | null;
          intensite_reference: "1rm_reel" | "1rm_estime" | "5rm" | null;
          intensite_valeurs: number[] | null;
          charges_directes_kg: number[] | null;
          charge_unite: "totale" | "par_haltere" | null;
          type_charge: "poids_du_corps" | "lest" | "assistance" | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          session_id: string;
          order_index?: number;
          name: string;
          sets?: number;
          reps?: string;
          rest_seconds?: number;
          tempo?: string;
          recommended_load?: string;
          recommended_rpe?: string | null;
          video_url?: string;
          notes?: string;
          muscle_group?: string | null;
          exercise_library_id?: string | null;
          block_id?: string | null;
          superset_label?: string | null;
          intensite_mode?: "pourcentage" | "rpe" | "rir" | null;
          intensite_reference?: "1rm_reel" | "1rm_estime" | "5rm" | null;
          intensite_valeurs?: number[] | null;
          charges_directes_kg?: number[] | null;
          charge_unite?: "totale" | "par_haltere" | null;
          type_charge?: "poids_du_corps" | "lest" | "assistance" | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          session_id?: string;
          order_index?: number;
          name?: string;
          sets?: number;
          reps?: string;
          rest_seconds?: number;
          tempo?: string;
          recommended_load?: string;
          recommended_rpe?: string | null;
          video_url?: string;
          notes?: string;
          muscle_group?: string | null;
          exercise_library_id?: string | null;
          block_id?: string | null;
          superset_label?: string | null;
          intensite_mode?: "pourcentage" | "rpe" | "rir" | null;
          intensite_reference?: "1rm_reel" | "1rm_estime" | "5rm" | null;
          intensite_valeurs?: number[] | null;
          charges_directes_kg?: number[] | null;
          charge_unite?: "totale" | "par_haltere" | null;
          type_charge?: "poids_du_corps" | "lest" | "assistance" | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      /**
       * Réglage « progression automatique » d'un exercice DANS un programme
       * (migration 20260925090000).
       *
       * ⚠️ UNE SEULE LIGNE PAR (programme, exercice), et AUCUNE colonne de
       * semaine : le réglage est global à toutes les semaines du programme
       * par construction. Les deux colonnes d'identité sont mutuellement
       * exclusives (CHECK `program_exercise_progression_identite_exclusive`)
       * — la fiche de banque quand elle existe, sinon le nom NORMALISÉ pour
       * un exercice saisi en texte libre.
       *
       * Absence de ligne = progression désactivée.
       */
      program_exercise_progression: {
        Row: {
          id: string;
          program_id: string;
          exercise_library_id: string | null;
          exercise_name_normalized: string | null;
          progression_active: boolean;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          program_id: string;
          exercise_library_id?: string | null;
          exercise_name_normalized?: string | null;
          progression_active: boolean;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          program_id?: string;
          exercise_library_id?: string | null;
          exercise_name_normalized?: string | null;
          progression_active?: boolean;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      exercise_library: {
        Row: {
          id: string;
          coach_id: string | null;
          name: string;
          description: string;
          category: string;
          exercise_type: string;
          equipment: string;
          level: string;
          muscle_group: string;
          secondary_muscles: string[];
          // Pattern de mouvement (migration 20260820090000) — nullable,
          // vocabulaire figé par exercise_library_movement_pattern_check.
          movement_pattern: string | null;
          /** Mouvement SBD de référence (au plus un exercice global par mouvement) — migration 20261231130000 (lot R3). */
          mouvement_sbd: "squat" | "bench" | "deadlift" | null;
          video_url: string;
          alternative_video_url: string;
          technical_cues: string;
          common_mistakes: string;
          default_tempo: string;
          default_rest_seconds: number | null;
          tags: string[];
          status: "active" | "archived";
          notes: string;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          coach_id?: string | null;
          name: string;
          description?: string;
          category?: string;
          exercise_type?: string;
          equipment?: string;
          level?: string;
          muscle_group?: string;
          secondary_muscles?: string[];
          movement_pattern?: string | null;
          mouvement_sbd?: "squat" | "bench" | "deadlift" | null;
          video_url?: string;
          alternative_video_url?: string;
          technical_cues?: string;
          common_mistakes?: string;
          default_tempo?: string;
          default_rest_seconds?: number | null;
          tags?: string[];
          status?: "active" | "archived";
          notes?: string;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          coach_id?: string | null;
          name?: string;
          description?: string;
          category?: string;
          exercise_type?: string;
          equipment?: string;
          level?: string;
          muscle_group?: string;
          secondary_muscles?: string[];
          movement_pattern?: string | null;
          mouvement_sbd?: "squat" | "bench" | "deadlift" | null;
          video_url?: string;
          alternative_video_url?: string;
          technical_cues?: string;
          common_mistakes?: string;
          default_tempo?: string;
          default_rest_seconds?: number | null;
          tags?: string[];
          status?: "active" | "archived";
          notes?: string;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      assignments: {
        Row: {
          id: string;
          student_id: string;
          content_type: "programme" | "nutrition";
          content_id: string;
          assigned_at: string;
          program_start_date: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          student_id: string;
          content_type: "programme" | "nutrition";
          content_id: string;
          assigned_at?: string;
          program_start_date?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          student_id?: string;
          content_type?: "programme" | "nutrition";
          content_id?: string;
          assigned_at?: string;
          program_start_date?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      nutrition_plans: {
        Row: {
          id: string;
          student_id: string | null;
          coach_id: string | null;
          name: string;
          description: string;
          coach_notes: string;
          hydration_tip: string;
          supplements: string[] | null;
          goal_type: "perte-de-poids" | "maintien" | "prise-de-masse" | "performance";
          /** 1 = format historique, 2 = répartition structurée (migration 20260804090000). */
          nutrition_model_version: number;
          /** Projection de compatibilité. Pour un plan v2, REGÉNÉRÉE par save_nutrition_plan_v2 — jamais éditée directement. */
          daily_target: { calories?: number; protein?: number; carbs?: number; fat?: number } | null;
          weekly_target_calories: number | null;
          status: "actif" | "ancien" | "prochain";
          /**
           * Date d'entrée en archive (migration 20260815090000). `null` pour
           * un brouillon ou un plan actif. Maintenue par le trigger
           * `nutrition_plans_archived_at` : ne jamais l'écrire à la main.
           */
          archived_at: string | null;
          shopping_list: string[] | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          student_id?: string | null;
          coach_id?: string | null;
          name: string;
          description?: string;
          coach_notes?: string;
          hydration_tip?: string;
          supplements?: string[] | null;
          goal_type?: "perte-de-poids" | "maintien" | "prise-de-masse" | "performance";
          nutrition_model_version?: number;
          daily_target?: { calories?: number; protein?: number; carbs?: number; fat?: number } | null;
          weekly_target_calories?: number | null;
          status?: "actif" | "ancien" | "prochain";
          archived_at?: string | null;
          shopping_list?: string[] | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          student_id?: string | null;
          coach_id?: string | null;
          name?: string;
          description?: string;
          coach_notes?: string;
          hydration_tip?: string;
          supplements?: string[] | null;
          goal_type?: "perte-de-poids" | "maintien" | "prise-de-masse" | "performance";
          nutrition_model_version?: number;
          daily_target?: { calories?: number; protein?: number; carbs?: number; fat?: number } | null;
          weekly_target_calories?: number | null;
          status?: "actif" | "ancien" | "prochain";
          archived_at?: string | null;
          shopping_list?: string[] | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      /**
       * Profil de répartition d'un plan v2 (migration 20260804090000).
       * Aujourd'hui un seul profil par plan (`default`) ; la clé permettra
       * d'ajouter `training`/`rest` sans restructurer.
       * Les pourcentages sont des ENTIERS en points de base (10 000 = 100 %).
       */
      nutrition_plan_profiles: {
        Row: {
          id: string;
          plan_id: string;
          profile_key: string;
          daily_calories: number;
          protein_bp: number;
          carb_bp: number;
          fat_bp: number;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          plan_id: string;
          profile_key?: string;
          daily_calories?: number;
          protein_bp?: number;
          carb_bp?: number;
          fat_bp?: number;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          plan_id?: string;
          profile_key?: string;
          daily_calories?: number;
          protein_bp?: number;
          carb_bp?: number;
          fat_bp?: number;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      /**
       * Part de chaque créneau de repas dans un profil v2, macro par macro,
       * en points de base entiers (migration 20260804090000).
       */
      nutrition_meal_slot_targets: {
        Row: {
          id: string;
          profile_id: string;
          slot:
            | "breakfast"
            | "morning_snack"
            | "lunch"
            | "afternoon_snack"
            | "dinner"
            | "dessert";
          enabled: boolean;
          protein_bp: number;
          carb_bp: number;
          fat_bp: number;
          display_order: number;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          profile_id: string;
          slot:
            | "breakfast"
            | "morning_snack"
            | "lunch"
            | "afternoon_snack"
            | "dinner"
            | "dessert";
          enabled?: boolean;
          protein_bp?: number;
          carb_bp?: number;
          fat_bp?: number;
          display_order?: number;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          profile_id?: string;
          slot?:
            | "breakfast"
            | "morning_snack"
            | "lunch"
            | "afternoon_snack"
            | "dinner"
            | "dessert";
          enabled?: boolean;
          protein_bp?: number;
          carb_bp?: number;
          fat_bp?: number;
          display_order?: number;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      nutrition_days: {
        Row: {
          id: string;
          plan_id: string;
          week_start_date: string | null;
          day: string;
          status: "non-commence" | "en-cours" | "valide";
          target: { calories?: number; protein?: number; carbs?: number; fat?: number } | null;
          actual: Record<string, unknown> | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          plan_id: string;
          week_start_date?: string | null;
          day: string;
          status?: "non-commence" | "en-cours" | "valide";
          target?: { calories?: number; protein?: number; carbs?: number; fat?: number } | null;
          actual?: Record<string, unknown> | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          plan_id?: string;
          week_start_date?: string | null;
          day?: string;
          status?: "non-commence" | "en-cours" | "valide";
          target?: { calories?: number; protein?: number; carbs?: number; fat?: number } | null;
          actual?: Record<string, unknown> | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      meals: {
        Row: {
          id: string;
          nutrition_day_id: string;
          slot: string;
          name: string;
          items: { name: string; quantity: string }[] | null;
          macros: { calories?: number; protein?: number; carbs?: number; fat?: number } | null;
          coach_notes: string;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          nutrition_day_id: string;
          slot: string;
          name?: string;
          items?: { name: string; quantity: string }[] | null;
          macros?: { calories?: number; protein?: number; carbs?: number; fat?: number } | null;
          coach_notes?: string;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          nutrition_day_id?: string;
          slot?: string;
          name?: string;
          items?: { name: string; quantity: string }[] | null;
          macros?: { calories?: number; protein?: number; carbs?: number; fat?: number } | null;
          coach_notes?: string;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      nutrition_daily_logs: {
        Row: {
          id: string;
          student_id: string;
          nutrition_plan_id: string;
          log_date: string;
          calories: number | null;
          protein_g: number | null;
          carbs_g: number | null;
          fat_g: number | null;
          note: string;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          student_id: string;
          nutrition_plan_id: string;
          log_date: string;
          calories?: number | null;
          protein_g?: number | null;
          carbs_g?: number | null;
          fat_g?: number | null;
          note?: string;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          student_id?: string;
          nutrition_plan_id?: string;
          log_date?: string;
          calories?: number | null;
          protein_g?: number | null;
          carbs_g?: number | null;
          fat_g?: number | null;
          note?: string;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      documents: {
        Row: {
          id: string;
          coach_id: string | null;
          title: string;
          description: string;
          full_description: string;
          type: "pdf" | "vidéo" | "lien" | "guide" | "image" | "texte";
          category: "nutrition" | "entrainement" | "administratif";
          level: number;
          difficulty: "facile" | "intermédiaire" | "avancé";
          distribution_mode: string;
          unlock_after_weeks: number | null;
          unlock_at: string | null;
          file_url: string | null;
          video_url: string | null;
          external_url: string | null;
          storage_path: string | null;
          file_name: string | null;
          file_size_bytes: number | null;
          file_mime_type: string | null;
          /** Chemin de la miniature de couverture dans le seau prive `document-covers`, ou NULL. JAMAIS une URL signee (migration 20261024090000). */
          cover_storage_path: string | null;
          content_text: string;
          visibility: "global" | "assigned";
          tags: string[];
          status: "brouillon" | "publié" | "archivé";
          important: boolean;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          coach_id?: string | null;
          title: string;
          description?: string;
          full_description?: string;
          type: "pdf" | "vidéo" | "lien" | "guide" | "image" | "texte";
          category: "nutrition" | "entrainement" | "administratif";
          level?: number;
          difficulty?: "facile" | "intermédiaire" | "avancé";
          distribution_mode?: string;
          unlock_after_weeks?: number | null;
          unlock_at?: string | null;
          file_url?: string | null;
          video_url?: string | null;
          external_url?: string | null;
          storage_path?: string | null;
          file_name?: string | null;
          file_size_bytes?: number | null;
          file_mime_type?: string | null;
          cover_storage_path?: string | null;
          content_text?: string;
          visibility?: "global" | "assigned";
          tags?: string[];
          status?: "brouillon" | "publié" | "archivé";
          important?: boolean;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          coach_id?: string | null;
          title?: string;
          description?: string;
          full_description?: string;
          type?: "pdf" | "vidéo" | "lien" | "guide" | "image" | "texte";
          category?: "nutrition" | "entrainement" | "administratif";
          level?: number;
          difficulty?: "facile" | "intermédiaire" | "avancé";
          distribution_mode?: string;
          unlock_after_weeks?: number | null;
          unlock_at?: string | null;
          file_url?: string | null;
          video_url?: string | null;
          external_url?: string | null;
          storage_path?: string | null;
          file_name?: string | null;
          file_size_bytes?: number | null;
          file_mime_type?: string | null;
          cover_storage_path?: string | null;
          content_text?: string;
          visibility?: "global" | "assigned";
          tags?: string[];
          status?: "brouillon" | "publié" | "archivé";
          important?: boolean;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      document_levels: {
        Row: {
          id: string;
          level_number: number;
          label: string;
          weeks_required: number;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          level_number: number;
          label: string;
          weeks_required?: number;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          level_number?: number;
          label?: string;
          weeks_required?: number;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      document_assignments: {
        Row: {
          id: string;
          document_id: string;
          student_id: string;
          viewed_at: string | null;
          manually_unlocked: boolean;
          unlock_at: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          document_id: string;
          student_id: string;
          viewed_at?: string | null;
          manually_unlocked?: boolean;
          unlock_at?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          document_id?: string;
          student_id?: string;
          viewed_at?: string | null;
          manually_unlocked?: boolean;
          unlock_at?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        /*
         * ⚠️ LES DEUX SEULES RELATIONS DÉCRITES DE CE FICHIER, et elles le
         * sont parce qu'un `select` les emprunte réellement
         * (`lib/supabase/documents.ts::getStudentDocumentsWithAvailability`
         * lit `documents(...)` en jointure incorporée). Tant que `Functions`
         * valait `Record<string, never>`, l'inférence de supabase-js
         * s'arrêtait avant d'évaluer cette jointure et le `as` passait ;
         * complétée, elle signale que la relation n'était pas déclarée.
         * Contraintes relevées sur la base le 15/11/2026 :
         * `document_assignments_document_id_fkey` et
         * `document_assignments_student_id_fkey`.
         */
        Relationships: [
          {
            foreignKeyName: "document_assignments_document_id_fkey";
            columns: ["document_id"];
            isOneToOne: false;
            referencedRelation: "documents";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "document_assignments_student_id_fkey";
            columns: ["student_id"];
            isOneToOne: false;
            referencedRelation: "students";
            referencedColumns: ["id"];
          },
        ];
      };
      coach_availabilities: {
        Row: {
          id: string;
          coach_id: string | null;
          weekday: number;
          start_time: string;
          end_time: string;
          slot_duration_minutes: number;
          appointment_type: string;
          location: string;
          is_active: boolean;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          coach_id?: string | null;
          weekday: number;
          start_time: string;
          end_time: string;
          slot_duration_minutes?: number;
          appointment_type?: string;
          location?: string;
          is_active?: boolean;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          coach_id?: string | null;
          weekday?: number;
          start_time?: string;
          end_time?: string;
          slot_duration_minutes?: number;
          appointment_type?: string;
          location?: string;
          is_active?: boolean;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      coach_unavailabilities: {
        Row: {
          id: string;
          coach_id: string | null;
          start_at: string;
          end_at: string;
          reason: string;
          category: string;
          title: string;
          notes: string;
          location: string;
          all_day: boolean;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          coach_id?: string | null;
          start_at: string;
          end_at: string;
          reason?: string;
          category?: string;
          title?: string;
          notes?: string;
          location?: string;
          all_day?: boolean;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          coach_id?: string | null;
          start_at?: string;
          end_at?: string;
          reason?: string;
          category?: string;
          title?: string;
          notes?: string;
          location?: string;
          all_day?: boolean;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      appointments: {
        Row: {
          id: string;
          student_id: string | null;
          coach_id: string | null;
          title: string;
          description: string;
          appointment_type: string;
          start_at: string;
          end_at: string;
          timezone: string;
          location: string;
          meeting_url: string;
          status: "pending" | "confirmed" | "cancelled" | "completed" | "no_show";
          cancellation_reason: string;
          rescheduled_from_id: string | null;
          calendar_event_id: string | null;
          ics_uid: string;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          student_id?: string | null;
          coach_id?: string | null;
          title?: string;
          description?: string;
          appointment_type?: string;
          start_at: string;
          end_at: string;
          timezone?: string;
          location?: string;
          meeting_url?: string;
          status?: "pending" | "confirmed" | "cancelled" | "completed" | "no_show";
          cancellation_reason?: string;
          rescheduled_from_id?: string | null;
          calendar_event_id?: string | null;
          ics_uid?: string;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          student_id?: string | null;
          coach_id?: string | null;
          title?: string;
          description?: string;
          appointment_type?: string;
          start_at?: string;
          end_at?: string;
          timezone?: string;
          location?: string;
          meeting_url?: string;
          status?: "pending" | "confirmed" | "cancelled" | "completed" | "no_show";
          cancellation_reason?: string;
          rescheduled_from_id?: string | null;
          calendar_event_id?: string | null;
          ics_uid?: string;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      appointment_email_logs: {
        Row: {
          id: string;
          appointment_id: string | null;
          recipient_email: string;
          type: string;
          status: string;
          sent_at: string | null;
          error: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          appointment_id?: string | null;
          recipient_email?: string;
          type?: string;
          status?: string;
          sent_at?: string | null;
          error?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          appointment_id?: string | null;
          recipient_email?: string;
          type?: string;
          status?: string;
          sent_at?: string | null;
          error?: string | null;
          created_at?: string;
        };
        Relationships: [];
      };
      booking_settings: {
        Row: {
          id: string;
          /**
           * Coach propriétaire de ces réglages (migration 20261022090000).
           * NULL = réglage par défaut du cabinet, géré par l'administrateur.
           * Jamais envoyé par le client : posé par le déclencheur
           * `poser_proprietaire_staff`.
           */
          coach_id: string | null;
          min_lead_minutes: number;
          max_days_ahead: number;
          default_duration_minutes: number;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          coach_id?: string | null;
          min_lead_minutes?: number;
          max_days_ahead?: number;
          default_duration_minutes?: number;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          coach_id?: string | null;
          min_lead_minutes?: number;
          max_days_ahead?: number;
          default_duration_minutes?: number;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      activity_events: {
        Row: {
          id: string;
          student_id: string | null;
          actor_type: "student" | "coach" | "system";
          event_type: string;
          title: string;
          description: string;
          metadata: Record<string, unknown>;
          is_read: boolean;
          created_at: string;
        };
        Insert: {
          id?: string;
          student_id?: string | null;
          actor_type?: "student" | "coach" | "system";
          event_type: string;
          title: string;
          description?: string;
          metadata?: Record<string, unknown>;
          is_read?: boolean;
          created_at?: string;
        };
        Update: {
          id?: string;
          student_id?: string | null;
          actor_type?: "student" | "coach" | "system";
          event_type?: string;
          title?: string;
          description?: string;
          metadata?: Record<string, unknown>;
          is_read?: boolean;
          created_at?: string;
        };
        Relationships: [];
      };
      billing_customers: {
        Row: {
          id: string;
          student_id: string;
          stripe_customer_id: string;
          email: string;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          student_id: string;
          stripe_customer_id: string;
          email?: string;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          student_id?: string;
          stripe_customer_id?: string;
          email?: string;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      subscriptions: {
        Row: {
          id: string;
          student_id: string;
          stripe_customer_id: string | null;
          stripe_subscription_id: string;
          stripe_price_id: string | null;
          stripe_product_id: string | null;
          plan_name: string;
          status: string;
          current_period_start: string | null;
          current_period_end: string | null;
          cancel_at_period_end: boolean;
          cancelled_at: string | null;
          amount_cents: number | null;
          currency: string;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          student_id: string;
          stripe_customer_id?: string | null;
          stripe_subscription_id: string;
          stripe_price_id?: string | null;
          stripe_product_id?: string | null;
          plan_name?: string;
          status?: string;
          current_period_start?: string | null;
          current_period_end?: string | null;
          cancel_at_period_end?: boolean;
          cancelled_at?: string | null;
          amount_cents?: number | null;
          currency?: string;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          student_id?: string;
          stripe_customer_id?: string | null;
          stripe_subscription_id?: string;
          stripe_price_id?: string | null;
          stripe_product_id?: string | null;
          plan_name?: string;
          status?: string;
          current_period_start?: string | null;
          current_period_end?: string | null;
          cancel_at_period_end?: boolean;
          cancelled_at?: string | null;
          amount_cents?: number | null;
          currency?: string;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      stripe_payments: {
        Row: {
          id: string;
          student_id: string;
          stripe_customer_id: string | null;
          stripe_payment_intent_id: string | null;
          stripe_invoice_id: string | null;
          stripe_subscription_id: string | null;
          amount_cents: number | null;
          currency: string;
          status: string;
          paid_at: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          student_id: string;
          stripe_customer_id?: string | null;
          stripe_payment_intent_id?: string | null;
          stripe_invoice_id?: string | null;
          stripe_subscription_id?: string | null;
          amount_cents?: number | null;
          currency?: string;
          status?: string;
          paid_at?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          student_id?: string;
          stripe_customer_id?: string | null;
          stripe_payment_intent_id?: string | null;
          stripe_invoice_id?: string | null;
          stripe_subscription_id?: string | null;
          amount_cents?: number | null;
          currency?: string;
          status?: string;
          paid_at?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      // Lot W1 (juillet 2026) : colonnes de suivi du traitement ajoutées par
      // supabase/migrations/20260721180920_billing_events_processing_status.sql.
      // `processed_at` est désormais NULLABLE et sans défaut : il n'est
      // renseigné qu'après la réussite complète du handler.
      billing_events: {
        Row: {
          id: string;
          stripe_event_id: string;
          event_type: string;
          payload: Record<string, unknown>;
          status: string;
          processing_started_at: string | null;
          processed_at: string | null;
          failed_at: string | null;
          error_message: string | null;
          attempts_count: number;
          last_attempt_at: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          stripe_event_id: string;
          event_type: string;
          payload?: Record<string, unknown>;
          status?: string;
          processing_started_at?: string | null;
          processed_at?: string | null;
          failed_at?: string | null;
          error_message?: string | null;
          attempts_count?: number;
          last_attempt_at?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          stripe_event_id?: string;
          event_type?: string;
          payload?: Record<string, unknown>;
          status?: string;
          processing_started_at?: string | null;
          processed_at?: string | null;
          failed_at?: string | null;
          error_message?: string | null;
          attempts_count?: number;
          last_attempt_at?: string | null;
          created_at?: string;
        };
        Relationships: [];
      };
      subscription_templates: {
        Row: {
          id: string;
          name: string;
          description: string;
          amount_cents: number;
          currency: string;
          billing_interval: "monthly" | "quarterly" | "yearly" | "one_time";
          duration_months: number | null;
          stripe_product_id: string | null;
          stripe_price_id: string | null;
          is_active: boolean;
          created_at: string;
          updated_at: string;
          created_by: string | null;
        };
        Insert: {
          id?: string;
          name: string;
          description?: string;
          amount_cents: number;
          currency?: string;
          billing_interval?: "monthly" | "quarterly" | "yearly" | "one_time";
          duration_months?: number | null;
          stripe_product_id?: string | null;
          stripe_price_id?: string | null;
          is_active?: boolean;
          created_at?: string;
          updated_at?: string;
          created_by?: string | null;
        };
        Update: {
          id?: string;
          name?: string;
          description?: string;
          amount_cents?: number;
          currency?: string;
          billing_interval?: "monthly" | "quarterly" | "yearly" | "one_time";
          duration_months?: number | null;
          stripe_product_id?: string | null;
          stripe_price_id?: string | null;
          is_active?: boolean;
          created_at?: string;
          updated_at?: string;
          created_by?: string | null;
        };
        Relationships: [];
      };
      email_logs: {
        Row: {
          id: string;
          recipient_email: string;
          recipient_user_id: string | null;
          email_type: string;
          subject: string;
          resend_email_id: string | null;
          status: string;
          related_entity_type: string | null;
          related_entity_id: string | null;
          error_message: string | null;
          metadata: Record<string, unknown>;
          /**
           * Fiche staff à l'origine de l'envoi (migration 20261022090000).
           * NULL = envoi système ou administrateur. Résolue CÔTÉ SERVEUR
           * depuis la session de l'appelant, jamais reçue du navigateur.
           */
          sent_by_coach_id: string | null;
          sent_at: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          recipient_email: string;
          recipient_user_id?: string | null;
          email_type: string;
          subject: string;
          resend_email_id?: string | null;
          status?: string;
          related_entity_type?: string | null;
          related_entity_id?: string | null;
          error_message?: string | null;
          metadata?: Record<string, unknown>;
          sent_by_coach_id?: string | null;
          sent_at?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          recipient_email?: string;
          recipient_user_id?: string | null;
          email_type?: string;
          subject?: string;
          resend_email_id?: string | null;
          status?: string;
          related_entity_type?: string | null;
          related_entity_id?: string | null;
          error_message?: string | null;
          metadata?: Record<string, unknown>;
          sent_by_coach_id?: string | null;
          sent_at?: string | null;
          created_at?: string;
        };
        Relationships: [];
      };
    };
    Views: Record<string, never>;
    /**
     * ⚠️ TENU À LA MAIN, FONCTION PAR FONCTION — même principe que les tables
     * ci-dessus (voir l'en-tête de ce fichier). Les signatures ci-dessous ont
     * été relevées sur le projet Supabase réel le 15/11/2026
     * (`pg_get_function_identity_arguments` / `pg_get_function_result`), et
     * `reserver_creneau_eleve` et `creer_rendez_vous_staff` sont celles que
     * pose la migration 20261115090000. Aucune n'est inventée.
     *
     * ⚠️ POURQUOI LES VINGT, ET PAS SEULEMENT CELLE DU LOT. `Functions` valait
     * `Record<string, never>` : `keyof` d'un tel type est `string`, donc
     * `supabase.rpc()` acceptait N'IMPORTE QUEL nom, et `Args`/`Returns`
     * valaient `never` — d'où les `@ts-expect-error` sur chaque appel, qui
     * masquaient l'intégralité de l'appel, arguments compris. Décrire une
     * seule fonction restreint `keyof` à ce seul nom et casse les dix-neuf
     * autres appels : c'est mesuré, pas supposé. Les décrire toutes est donc
     * la seule façon de rendre le contrôle réel sans désactiver le reste.
     *
     * Les `| null` reflètent la signature SQL, qui accepte réellement NULL :
     * `p_availability_id` pour une création manuelle par le staff,
     * `p_student_id` pour une séance sans élève. Les paramètres optionnels
     * sont exactement ceux qui portent un DEFAULT côté SQL.
     */
    Functions: {
      attribution_offre_eleve: {
        Args: { p_student_id?: string | null };
        Returns: { eleve_id: string; offre_id: string | null; offre_nom: string | null; offre_prix_id: string | null }[];
      };
      cancel_appointment_atomic: {
        Args: { p_appointment_id: string; p_reason: string };
        Returns: boolean;
      };
      categories_ecriture: { Args: Record<string, never>; Returns: string[] };
      categories_lecture: { Args: Record<string, never>; Returns: string[] };
      compte_attributions_offre: {
        Args: { p_template_id: string; p_stripe_price_id?: string | null };
        Returns: { par_modele: number; par_prix: number }[];
      };
      /*
       * ⚠️ `create_appointment_atomic` A DISPARU, remplacée par deux fonctions
       * (migration 20261115090000). La décrire encore ici laisserait
       * `supabase.rpc("create_appointment_atomic", …)` compiler alors que la
       * fonction n'existe plus en base : l'erreur ne se verrait qu'à
       * l'exécution. Les deux entrées ci-dessous relèvent de
       * `pg_get_function_arguments` sur le projet réel.
       */
      creer_rendez_vous_staff: {
        Args: {
          p_student_id: string | null;
          p_title: string;
          p_description: string;
          p_appointment_type: string;
          p_start_at: string;
          p_end_at: string;
          p_location: string;
          p_meeting_url: string;
          p_ics_uid: string;
          p_status?: string;
        };
        Returns: string;
      };
      create_coach_event_atomic: {
        Args: {
          p_category: string;
          p_title: string;
          p_notes: string;
          p_location: string;
          p_all_day: boolean;
          p_start_at: string;
          p_end_at: string;
          p_reason?: string;
          p_allow_overlap?: boolean;
        };
        Returns: string | null;
      };
      current_staff_id: { Args: Record<string, never>; Returns: string | null };
      definir_prix_article_manuel: {
        Args: { p_item_id: string; p_price_cents: number };
        Returns: undefined;
      };
      delete_unused_subscription_template: {
        Args: { p_template_id: string };
        Returns: unknown;
      };
      get_busy_ranges: {
        Args: { p_from: string; p_to: string };
        Returns: { start_at: string; end_at: string }[];
      };
      get_my_coach_public_profile: {
        Args: Record<string, never>;
        Returns: { coach_id: string | null; first_name: string | null; last_name: string | null; specialty: string | null }[];
      };
      is_admin: { Args: Record<string, never>; Returns: boolean };
      mark_document_viewed: { Args: { p_document_id: string }; Returns: boolean };
      provision_program_copy: {
        Args: { p_program_id: string; p_student_id: string; p_checkout_session_id?: string | null };
        Returns: string | null;
      };
      reschedule_appointment_atomic: {
        Args: { p_appointment_id: string; p_new_start_at: string; p_new_end_at: string; p_ics_uid: string };
        Returns: string | null;
      };
      /*
       * PHOTO REPAS IA — LOT P1. Les deux fonctions de
       * supabase/migrations/20261207090000_analyses_photo_repas.sql. Elles
       * sont décrites ici parce que ce fichier est tenu à la main, fonction
       * par fonction (voir l'en-tête) : sans elles, `supabase.rpc()` refuse
       * leur nom, ce qui est précisément le contrôle recherché.
       *
       * ⚠️ `ouvrir_analyse_photo` rend une LIGNE COMPOSITE, pas un scalaire.
       * Les trois champs portent les noms SQL, pas des noms TypeScript : la
       * traduction se fait dans lib/supabase/analyses-photo.ts.
       */
      ouvrir_analyse_photo: {
        Args: {
          p_consumed_meal_id: string;
          p_idempotency_key: string;
        };
        Returns: {
          code: string;
          analyse_id: string | null;
          analyses_du_jour: number;
        };
      };
      /*
       * ⚠️ 11/12/2026 — les trois transitions internes sont remplacées par des
       * variantes `_serveur`, exécutables par `service_role` seul (migration
       * 20261211090000). Les anciens noms sont RETIRÉS de ce fichier : le
       * compilateur refuse désormais de les appeler, et c'est le contrôle.
       */
      cloturer_analyse_photo_serveur: {
        Args: {
          p_student_id: string;
          p_analyse_id: string;
          p_status: string;
          p_model: string | null;
          p_usage: unknown;
          p_result: unknown;
          p_error_code: string | null;
          /* Ajouté le 12/12/2026 (migration 20261213090000, réserve R-1). */
          p_details_refus: unknown;
        };
        Returns: boolean;
      };
      /*
       * PHOTO REPAS IA — LOT P3, corrections de l'audit indépendant. Les
       * quatre fonctions de
       * supabase/migrations/20261209090000_analyse_photo_etat_incertain.sql.
       *
       * ⚠️ DÉCLARÉES ICI PARCE QUE `supabase.rpc()` REFUSE UN NOM INCONNU :
       * c'est ce refus, au compilateur, qui empêche d'appeler une fonction
       * dont la migration n'aurait pas été écrite.
       */
      marquer_appel_emis_serveur: {
        Args: { p_student_id: string; p_analyse_id: string };
        Returns: boolean;
      };
      reprendre_analyses_orphelines_serveur: {
        Args: { p_student_id: string };
        Returns: number;
      };
      /*
       * ⚠️ 12/12/2026 — `abandonner_analyse_incertaine` est SUPPRIMÉE et retirée
       * d'ici : le compilateur refuse de l'appeler. La résolution d'une
       * tentative incertaine est réservée au serveur (migration 20261212090000).
       */
      resoudre_analyse_incertaine_serveur: {
        Args: { p_student_id: string; p_analyse_id: string };
        Returns: string;
      };
      enregistrer_analyse_photo: {
        Args: {
          p_analyse_id: string;
          p_entrees: unknown;
        };
        Returns: number;
      };
      /*
       * PHOTO IA — LOT 2 (13/12/2026), migration
       * 20261214100000_photo_ia_autorisations.sql.
       * `definir_acces_photo_ia` : administrateur ou coach principal ; rend
       * enregistre | non_autorise | programme_seul | parametre_invalide.
       * `photo_ia_autorisee` : réservée à `service_role`.
       */
      definir_acces_photo_ia: {
        Args: { p_student_id: string; p_autorise: boolean };
        Returns: string;
      };
      photo_ia_autorisee: {
        Args: { p_student_id: string };
        Returns: boolean;
      };
      /** Désigne (p_exercice) ou retire (null) le mouvement SBD de référence — migration 20261231130000 (lot R3). */
      definir_mouvement_sbd: {
        Args: { p_mouvement: "squat" | "bench" | "deadlift"; p_exercice: string | null };
        Returns: undefined;
      };
      reserver_creneau_eleve: {
        Args: {
          p_availability_id: string;
          p_start_at: string;
          p_end_at: string;
          p_ics_uid: string;
        };
        Returns: string;
      };
      /** Détection des records d'un retour terminé — migration 20261231150000 (lot R5). Serveur ou staff en écriture. */
      detecter_records_retour: { Args: { p_workout_feedback_id: string }; Returns: unknown };
      save_training_program_sessions: { Args: { p_payload: unknown }; Returns: unknown };
      save_training_session_blocks: { Args: { p_payload: unknown }; Returns: unknown };
      staff_role: { Args: Record<string, never>; Returns: string | null };
      update_coach_event_atomic: {
        Args: {
          p_id: string;
          p_title: string;
          p_notes: string;
          p_location: string;
          p_all_day: boolean;
          p_start_at: string;
          p_end_at: string;
        };
        Returns: boolean;
      };
    };
  };
}
