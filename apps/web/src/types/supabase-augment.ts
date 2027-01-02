// apps/web/src/types/supabase-augment.ts
import type { Database, Json } from "~types/supabase"

export type DBWithRPC = Omit<Database, "public"> & {
  public: Omit<Database["public"], "Functions" | "Tables"> & {
    Tables: Database["public"]["Tables"] & {
      ai_insights: {
        Row: {
          id: string;
          school_id: string;
          generated_by: string | null;
          tool_id: string;
          fingerprint: string;
          title: string;
          severity: "info" | "low" | "medium" | "high" | "critical";
          module: "financeiro" | "secretaria" | "academico" | "direcao";
          explanation: string;
          evidence: Json;
          recommendation: string;
          suggested_action: Json | null;
          status: "new" | "seen" | "in_progress" | "resolved" | "ignored";
          first_detected_at: string;
          last_detected_at: string;
          seen_at: string | null;
          started_at: string | null;
          resolved_at: string | null;
          ignored_at: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          school_id: string;
          generated_by?: string | null;
          tool_id: string;
          fingerprint: string;
          title: string;
          severity: "info" | "low" | "medium" | "high" | "critical";
          module: "financeiro" | "secretaria" | "academico" | "direcao";
          explanation: string;
          evidence?: Json;
          recommendation: string;
          suggested_action?: Json | null;
          status?: "new" | "seen" | "in_progress" | "resolved" | "ignored";
          first_detected_at?: string;
          last_detected_at?: string;
          seen_at?: string | null;
          started_at?: string | null;
          resolved_at?: string | null;
          ignored_at?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          school_id?: string;
          generated_by?: string | null;
          tool_id?: string;
          fingerprint?: string;
          title?: string;
          severity?: "info" | "low" | "medium" | "high" | "critical";
          module?: "financeiro" | "secretaria" | "academico" | "direcao";
          explanation?: string;
          evidence?: Json;
          recommendation?: string;
          suggested_action?: Json | null;
          status?: "new" | "seen" | "in_progress" | "resolved" | "ignored";
          first_detected_at?: string;
          last_detected_at?: string;
          seen_at?: string | null;
          started_at?: string | null;
          resolved_at?: string | null;
          ignored_at?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "ai_insights_school_id_fkey";
            columns: ["school_id"];
            isOneToOne: false;
            referencedRelation: "escolas";
            referencedColumns: ["id"];
          },
        ];
      };
      ai_actions: {
        Row: {
          id: string;
          school_id: string;
          created_by: string;
          approved_by: string | null;
          rejected_by: string | null;
          action_type:
            | "finance_message"
            | "communication_draft"
            | "school_summary"
            | "student_summary"
            | "help_navigation"
            | "operational_recommendation";
          source_module:
            | "dashboard"
            | "financeiro"
            | "secretaria"
            | "academico"
            | "comunicacao"
            | "classe_ai";
          source_entity_type: string | null;
          source_entity_id: string | null;
          title: string;
          summary: string | null;
          content: string;
          metadata: Json;
          status:
            | "draft"
            | "review_required"
            | "approved"
            | "rejected"
            | "queued"
            | "sending"
            | "sent"
            | "failed"
            | "cancelled";
          risk_level: "low" | "medium" | "high";
          requires_approval: boolean;
          approved_at: string | null;
          rejected_at: string | null;
          queued_at: string | null;
          sent_at: string | null;
          failed_at: string | null;
          last_error: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          school_id: string;
          created_by: string;
          approved_by?: string | null;
          rejected_by?: string | null;
          action_type:
            | "finance_message"
            | "communication_draft"
            | "school_summary"
            | "student_summary"
            | "help_navigation"
            | "operational_recommendation";
          source_module:
            | "dashboard"
            | "financeiro"
            | "secretaria"
            | "academico"
            | "comunicacao"
            | "classe_ai";
          source_entity_type?: string | null;
          source_entity_id?: string | null;
          title: string;
          summary?: string | null;
          content: string;
          metadata?: Json;
          status?:
            | "draft"
            | "review_required"
            | "approved"
            | "rejected"
            | "queued"
            | "sending"
            | "sent"
            | "failed"
            | "cancelled";
          risk_level?: "low" | "medium" | "high";
          requires_approval?: boolean;
          approved_at?: string | null;
          rejected_at?: string | null;
          queued_at?: string | null;
          sent_at?: string | null;
          failed_at?: string | null;
          last_error?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          school_id?: string;
          created_by?: string;
          approved_by?: string | null;
          rejected_by?: string | null;
          action_type?:
            | "finance_message"
            | "communication_draft"
            | "school_summary"
            | "student_summary"
            | "help_navigation"
            | "operational_recommendation";
          source_module?:
            | "dashboard"
            | "financeiro"
            | "secretaria"
            | "academico"
            | "comunicacao"
            | "classe_ai";
          source_entity_type?: string | null;
          source_entity_id?: string | null;
          title?: string;
          summary?: string | null;
          content?: string;
          metadata?: Json;
          status?:
            | "draft"
            | "review_required"
            | "approved"
            | "rejected"
            | "queued"
            | "sending"
            | "sent"
            | "failed"
            | "cancelled";
          risk_level?: "low" | "medium" | "high";
          requires_approval?: boolean;
          approved_at?: string | null;
          rejected_at?: string | null;
          queued_at?: string | null;
          sent_at?: string | null;
          failed_at?: string | null;
          last_error?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "ai_actions_school_id_fkey";
            columns: ["school_id"];
            isOneToOne: false;
            referencedRelation: "escolas";
            referencedColumns: ["id"];
          },
        ];
      };
      communication_templates: {
        Row: {
          id: string;
          key: string;
          title: string;
          category: string;
          body: string;
          required_variables: string[];
          risk_level: "low" | "medium" | "high";
          requires_approval: boolean;
          allowed_roles: string[];
          active: boolean;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          key: string;
          title: string;
          category: string;
          body: string;
          required_variables?: string[];
          risk_level?: "low" | "medium" | "high";
          requires_approval?: boolean;
          allowed_roles?: string[];
          active?: boolean;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          key?: string;
          title?: string;
          category?: string;
          body?: string;
          required_variables?: string[];
          risk_level?: "low" | "medium" | "high";
          requires_approval?: boolean;
          allowed_roles?: string[];
          active?: boolean;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      communication_outbox: {
        Row: {
          id: string;
          school_id: string;
          created_by: string | null;
          approved_by: string | null;
          provider: "waha" | "meta";
          channel: "whatsapp";
          message_type:
            | "auth_provision_student"
            | "school_notice"
            | "finance_charge"
            | "document_ready"
            | "manual_message"
            | "ai_generated_draft";
          source_module: string | null;
          source_entity_type: string | null;
          source_entity_id: string | null;
          recipient_type: string;
          recipient_ref_id: string | null;
          recipient_name: string | null;
          recipient_phone_masked: string | null;
          recipient_phone_hash: string | null;
          title: string | null;
          body: string;
          template_key: string | null;
          metadata: Json;
          status:
            | "draft"
            | "review_required"
            | "approved"
            | "queued"
            | "sending"
            | "sent"
            | "delivered"
            | "read"
            | "failed"
            | "cancelled"
            | "rejected";
          risk_level: "low" | "medium" | "high";
          requires_approval: boolean;
          idempotency_key: string;
          provider_message_id: string | null;
          transport: "whatsapp_waha" | "whatsapp_meta" | null;
          credential_revision: number | null;
          dispatch_outcome: "accepted" | "not_sent" | "uncertain" | null;
          provider_error_code: string | null;
          cost_category: string | null;
          billable: boolean | null;
          retry_count: number;
          next_retry_at: string | null;
          last_error: string | null;
          approved_at: string | null;
          queued_at: string | null;
          sending_at: string | null;
          sent_at: string | null;
          delivered_at: string | null;
          read_at: string | null;
          failed_at: string | null;
          cancelled_at: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          school_id: string;
          created_by?: string | null;
          approved_by?: string | null;
          provider?: "waha" | "meta";
          channel?: "whatsapp";
          message_type:
            | "auth_provision_student"
            | "school_notice"
            | "finance_charge"
            | "document_ready"
            | "manual_message"
            | "ai_generated_draft";
          source_module?: string | null;
          source_entity_type?: string | null;
          source_entity_id?: string | null;
          recipient_type: string;
          recipient_ref_id?: string | null;
          recipient_name?: string | null;
          recipient_phone_masked?: string | null;
          recipient_phone_hash?: string | null;
          title?: string | null;
          body: string;
          template_key?: string | null;
          metadata?: Json;
          status?:
            | "draft"
            | "review_required"
            | "approved"
            | "queued"
            | "sending"
            | "sent"
            | "delivered"
            | "read"
            | "failed"
            | "cancelled"
            | "rejected";
          risk_level?: "low" | "medium" | "high";
          requires_approval?: boolean;
          idempotency_key: string;
          provider_message_id?: string | null;
          transport?: "whatsapp_waha" | "whatsapp_meta" | null;
          credential_revision?: number | null;
          dispatch_outcome?: "accepted" | "not_sent" | "uncertain" | null;
          provider_error_code?: string | null;
          cost_category?: string | null;
          billable?: boolean | null;
          retry_count?: number;
          next_retry_at?: string | null;
          last_error?: string | null;
          approved_at?: string | null;
          queued_at?: string | null;
          sending_at?: string | null;
          sent_at?: string | null;
          delivered_at?: string | null;
          read_at?: string | null;
          failed_at?: string | null;
          cancelled_at?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          school_id?: string;
          created_by?: string | null;
          approved_by?: string | null;
          provider?: "waha" | "meta";
          channel?: "whatsapp";
          message_type?:
            | "auth_provision_student"
            | "school_notice"
            | "finance_charge"
            | "document_ready"
            | "manual_message"
            | "ai_generated_draft";
          source_module?: string | null;
          source_entity_type?: string | null;
          source_entity_id?: string | null;
          recipient_type?: string;
          recipient_ref_id?: string | null;
          recipient_name?: string | null;
          recipient_phone_masked?: string | null;
          recipient_phone_hash?: string | null;
          title?: string | null;
          body?: string;
          template_key?: string | null;
          metadata?: Json;
          status?:
            | "draft"
            | "review_required"
            | "approved"
            | "queued"
            | "sending"
            | "sent"
            | "delivered"
            | "read"
            | "failed"
            | "cancelled"
            | "rejected";
          risk_level?: "low" | "medium" | "high";
          requires_approval?: boolean;
          idempotency_key?: string;
          provider_message_id?: string | null;
          transport?: "whatsapp_waha" | "whatsapp_meta" | null;
          credential_revision?: number | null;
          dispatch_outcome?: "accepted" | "not_sent" | "uncertain" | null;
          provider_error_code?: string | null;
          cost_category?: string | null;
          billable?: boolean | null;
          retry_count?: number;
          next_retry_at?: string | null;
          last_error?: string | null;
          approved_at?: string | null;
          queued_at?: string | null;
          sending_at?: string | null;
          sent_at?: string | null;
          delivered_at?: string | null;
          read_at?: string | null;
          failed_at?: string | null;
          cancelled_at?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      communication_logs: {
        Row: {
          id: string;
          outbox_id: string | null;
          school_id: string;
          event_type: string;
          provider: "waha" | "meta";
          provider_event_id: string | null;
          payload_sanitized: Json;
          created_at: string;
        };
        Insert: {
          id?: string;
          outbox_id?: string | null;
          school_id: string;
          event_type: string;
          provider?: "waha" | "meta";
          provider_event_id?: string | null;
          payload_sanitized?: Json;
          created_at?: string;
        };
        Update: {
          id?: string;
          outbox_id?: string | null;
          school_id?: string;
          event_type?: string;
          provider?: "waha" | "meta";
          provider_event_id?: string | null;
          payload_sanitized?: Json;
          created_at?: string;
        };
        Relationships: [];
      };
      communication_rate_limits: {
        Row: {
          school_id: string;
          max_messages_per_minute: number;
          max_messages_per_hour: number;
          max_messages_per_day: number;
          quiet_hours_start: string;
          quiet_hours_end: string;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          school_id: string;
          max_messages_per_minute?: number;
          max_messages_per_hour?: number;
          max_messages_per_day?: number;
          quiet_hours_start?: string;
          quiet_hours_end?: string;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          school_id?: string;
          max_messages_per_minute?: number;
          max_messages_per_hour?: number;
          max_messages_per_day?: number;
          quiet_hours_start?: string;
          quiet_hours_end?: string;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      ai_school_settings: {
        Row: {
          id: string;
          school_id: string;
          enabled: boolean;
          monthly_limit: number;
          daily_limit: number;
          allowed_features: Json;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          school_id: string;
          enabled?: boolean;
          monthly_limit?: number;
          daily_limit?: number;
          allowed_features?: Json;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          school_id?: string;
          enabled?: boolean;
          monthly_limit?: number;
          daily_limit?: number;
          allowed_features?: Json;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "ai_school_settings_school_id_fkey";
            columns: ["school_id"];
            isOneToOne: true;
            referencedRelation: "escolas";
            referencedColumns: ["id"];
          },
        ];
      };
      ai_usage_logs: {
        Row: {
          id: string;
          school_id: string;
          user_id: string | null;
          feature: string;
          prompt_template_id: string | null;
          input_hash: string | null;
          input_preview: string | null;
          output_preview: string | null;
          status: string;
          error_message: string | null;
          tokens_input: number | null;
          tokens_output: number | null;
          provider: string | null;
          model: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          school_id: string;
          user_id?: string | null;
          feature: string;
          prompt_template_id?: string | null;
          input_hash?: string | null;
          input_preview?: string | null;
          output_preview?: string | null;
          status: string;
          error_message?: string | null;
          tokens_input?: number | null;
          tokens_output?: number | null;
          provider?: string | null;
          model?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          school_id?: string;
          user_id?: string | null;
          feature?: string;
          prompt_template_id?: string | null;
          input_hash?: string | null;
          input_preview?: string | null;
          output_preview?: string | null;
          status?: string;
          error_message?: string | null;
          tokens_input?: number | null;
          tokens_output?: number | null;
          provider?: string | null;
          model?: string | null;
          created_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "ai_usage_logs_school_id_fkey";
            columns: ["school_id"];
            isOneToOne: false;
            referencedRelation: "escolas";
            referencedColumns: ["id"];
          },
        ];
      };
      escola_notas_internas: {
        Row: {
          escola_id: string;
          nota: string;
          created_at: string;
          updated_at: string;
          created_by: string | null;
          updated_by: string | null;
        };
        Insert: {
          escola_id: string;
          nota: string;
          created_at?: string;
          updated_at?: string;
          created_by?: string | null;
          updated_by?: string | null;
        };
        Update: {
          escola_id?: string;
          nota?: string;
          created_at?: string;
          updated_at?: string;
          created_by?: string | null;
          updated_by?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "escola_notas_internas_escola_id_fkey";
            columns: ["escola_id"];
            isOneToOne: true;
            referencedRelation: "escolas";
            referencedColumns: ["id"];
          },
        ];
      };
      school_notification_providers: {
        Row: {
          id: string;
          school_id: string;
          provider_type: "whatsapp_manual" | "whatsapp_waha" | "email" | "sms" | "whatsapp_official" | "whatsapp_meta";
          display_name: string;
          status: "disabled" | "pending_qr" | "connected" | "disconnected" | "error";
          daily_limit: number;
          monthly_limit: number;
          session_name: string | null;
          is_active_transport: boolean;
          config: Json;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          school_id: string;
          provider_type: "whatsapp_manual" | "whatsapp_waha" | "email" | "sms" | "whatsapp_official" | "whatsapp_meta";
          display_name: string;
          status?: "disabled" | "pending_qr" | "connected" | "disconnected" | "error";
          daily_limit?: number;
          monthly_limit?: number;
          session_name?: string | null;
          is_active_transport?: boolean;
          config?: Json;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          school_id?: string;
          provider_type?: "whatsapp_manual" | "whatsapp_waha" | "email" | "sms" | "whatsapp_official" | "whatsapp_meta";
          display_name?: string;
          status?: "disabled" | "pending_qr" | "connected" | "disconnected" | "error";
          daily_limit?: number;
          monthly_limit?: number;
          session_name?: string | null;
          is_active_transport?: boolean;
          config?: Json;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "school_notification_providers_school_id_fkey";
            columns: ["school_id"];
            isOneToOne: false;
            referencedRelation: "escolas";
            referencedColumns: ["id"];
          },
        ];
      };
      communication_threads: {
        Row: {
          id: string;
          school_id: string;
          channel: "whatsapp";
          provider: "waha" | "manual";
          session_name_hash: string | null;
          contact_phone_hash: string;
          contact_phone_masked: string;
          contact_name: string | null;
          contact_role: "student" | "guardian" | "teacher" | "manual_contact" | "unknown" | "ambiguous";
          linked_entity_type: "student" | "guardian" | "teacher" | "manual_contact" | "unknown" | "ambiguous";
          linked_entity_id: string | null;
          status: "open" | "pending" | "resolved" | "archived" | "blocked";
          assigned_to: string | null;
          last_message_preview: string | null;
          last_message_at: string | null;
          unread_count: number;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          school_id: string;
          channel?: "whatsapp";
          provider?: "waha" | "manual";
          session_name_hash?: string | null;
          contact_phone_hash: string;
          contact_phone_masked: string;
          contact_name?: string | null;
          contact_role?: "student" | "guardian" | "teacher" | "manual_contact" | "unknown" | "ambiguous";
          linked_entity_type?: "student" | "guardian" | "teacher" | "manual_contact" | "unknown" | "ambiguous";
          linked_entity_id?: string | null;
          status?: "open" | "pending" | "resolved" | "archived" | "blocked";
          assigned_to?: string | null;
          last_message_preview?: string | null;
          last_message_at?: string | null;
          unread_count?: number;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          school_id?: string;
          channel?: "whatsapp";
          provider?: "waha" | "manual";
          session_name_hash?: string | null;
          contact_phone_hash?: string;
          contact_phone_masked?: string;
          contact_name?: string | null;
          contact_role?: "student" | "guardian" | "teacher" | "manual_contact" | "unknown" | "ambiguous";
          linked_entity_type?: "student" | "guardian" | "teacher" | "manual_contact" | "unknown" | "ambiguous";
          linked_entity_id?: string | null;
          status?: "open" | "pending" | "resolved" | "archived" | "blocked";
          assigned_to?: string | null;
          last_message_preview?: string | null;
          last_message_at?: string | null;
          unread_count?: number;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      communication_messages: {
        Row: {
          id: string;
          thread_id: string;
          school_id: string;
          direction: "inbound" | "outbound";
          channel: string;
          provider: string;
          provider_message_id: string | null;
          provider_event_id: string | null;
          sender_phone_hash: string;
          sender_phone_masked: string;
          recipient_phone_hash: string;
          recipient_phone_masked: string;
          body: string;
          body_preview: string | null;
          body_sanitized: string | null;
          message_type: string;
          status: "received" | "queued" | "sending" | "sent" | "delivered" | "read" | "failed" | "deleted";
          metadata: Json;
          sent_by: string | null;
          received_at: string;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          thread_id: string;
          school_id: string;
          direction: "inbound" | "outbound";
          channel?: string;
          provider?: string;
          provider_message_id?: string | null;
          provider_event_id?: string | null;
          sender_phone_hash: string;
          sender_phone_masked: string;
          recipient_phone_hash: string;
          recipient_phone_masked: string;
          body: string;
          body_preview?: string | null;
          body_sanitized?: string | null;
          message_type: string;
          status?: "received" | "queued" | "sending" | "sent" | "delivered" | "read" | "failed" | "deleted";
          metadata?: Json;
          sent_by?: string | null;
          received_at?: string;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          thread_id?: string;
          school_id?: string;
          direction?: "inbound" | "outbound";
          channel?: string;
          provider?: string;
          provider_message_id?: string | null;
          provider_event_id?: string | null;
          sender_phone_hash?: string;
          sender_phone_masked?: string;
          recipient_phone_hash?: string;
          recipient_phone_masked?: string;
          body?: string;
          body_preview?: string | null;
          body_sanitized?: string | null;
          message_type?: string;
          status?: "received" | "queued" | "sending" | "sent" | "delivered" | "read" | "failed" | "deleted";
          metadata?: Json;
          sent_by?: string | null;
          received_at?: string;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      notification_contacts: {
        Row: {
          id: string;
          school_id: string;
          person_type: "student" | "guardian" | "staff" | "other";
          person_id: string | null;
          name: string | null;
          phone_e164: string;
          whatsapp_opt_in: boolean;
          opt_in_source: string | null;
          opt_in_at: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          school_id: string;
          person_type: "student" | "guardian" | "staff" | "other";
          person_id?: string | null;
          name?: string | null;
          phone_e164: string;
          whatsapp_opt_in?: boolean;
          opt_in_source?: string | null;
          opt_in_at?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          school_id?: string;
          person_type?: "student" | "guardian" | "staff" | "other";
          person_id?: string | null;
          name?: string | null;
          phone_e164?: string;
          whatsapp_opt_in?: boolean;
          opt_in_source?: string | null;
          opt_in_at?: string | null;
          created_at?: string;
        };
        Relationships: [];
      };
    };
    Functions: Database["public"]["Functions"] & {
      // Installed by 20280126000300_school_staff_session_guard.sql.
      klasse_auth_session_live: { Args: Record<string, never>; Returns: boolean };
      klasse_password_rotation_status: { Args: Record<string, never>; Returns: { required: boolean; session_stale: boolean } };
      director_general_staff_directory_v1: { Args: { p_school: string; p_query: string; p_page: number; p_page_size: number }; Returns: Json };
      institutional_staff_provision_available_v1: { Args: { p_school: string }; Returns: boolean };
      klasse_touch_presence: { Args: Record<string, never>; Returns: undefined };
      klasse_command_center_report: { Args: { p_section: string; p_offset: number; p_days?: number }; Returns: Json };
      klasse_admin_active_users: { Args: { p_limit?: number; p_offset?: number; p_search?: string }; Returns: Json };
      command_center_class_roster_summary: {
        Args: {
          p_escola_id: string;
          p_classe_id: string;
          p_ano_letivo_id: string;
          p_ano_letivo: number;
          p_historico?: boolean;
          p_page?: number;
          p_page_size?: number;
        };
        Returns: Json;
      };
      command_center_roster_operational_v1: {
        Args: {
          p_escola_id: string;
          p_ano_letivo: number;
          p_turma_id?: string | null;
          p_classe_id?: string | null;
          p_query?: string | null;
          p_cursor_name?: string | null;
          p_cursor_id?: string | null;
          p_cursor_priority?: number | null;
          p_limit?: number;
          p_polo_id?: string | null;
          p_sort?: "nome_asc" | "nome_desc" | "pendencias_primeiro";
          p_filter?: "todos" | "documentos_sinalizados" | "propinas_vencidas" | "ambos";
        };
        Returns: Array<{
          aluno_id: string | null;
          nome: string | null;
          numero_processo: string | null;
          turma_id: string | null;
          turma_nome: string | null;
          numero_chamada: number | null;
          total_filtrado: number;
          cursor_name: string | null;
          documentos_sinalizados: boolean;
          propinas_vencidas: boolean;
          pendencias_count: number;
          rate_limited: boolean;
        }>;
      };
      command_center_roster_keyset_v2: {
        Args: {
          p_escola_id: string;
          p_ano_letivo: number;
          p_turma_id?: string | null;
          p_classe_id?: string | null;
          p_query?: string | null;
          p_cursor_name?: string | null;
          p_cursor_id?: string | null;
          p_limit?: number;
          p_polo_id?: string | null;
          p_sort?: "nome_asc" | "nome_desc";
        };
        Returns: Array<{
          aluno_id: string;
          nome: string;
          numero_processo: string | null;
          turma_id: string;
          turma_nome: string;
          numero_chamada: number | null;
          total_filtrado: number;
          cursor_name: string;
        }>;
      };
      command_center_roster_keyset: {
        Args: {
          p_escola_id: string;
          p_ano_letivo: number;
          p_turma_id?: string | null;
          p_classe_id?: string | null;
          p_query?: string | null;
          p_cursor_name?: string | null;
          p_cursor_id?: string | null;
          p_limit?: number;
          p_polo_id?: string | null;
        };
        Returns: Array<{
          aluno_id: string;
          nome: string;
          numero_processo: string | null;
          turma_id: string;
          turma_nome: string;
          numero_chamada: number | null;
          total_filtrado: number;
          cursor_name: string;
        }>;
      };
      claim_ai_usage_slot: {
        Args: {
          p_school_id: string;
          p_user_id: string;
          p_feature: string;
          p_prompt_template_key?: string | null;
        };
        Returns: string;
      };
      admissao_public_lookup_by_protocolo: {
        Args: {
          p_escola_id: string;
          p_protocolo: string;
        };
        Returns: Array<{
          id: string;
          protocolo_publico: string;
          status: string | null;
          aluno_id: string | null;
          nome_candidato: string | null;
          responsavel_contato_normalizado: string | null;
          dados_candidato: Json | null;
          curso_nome: string | null;
        }>;
      };
      check_public_rate_limit: {
        Args: {
          p_scope: string;
          p_key: string;
          p_limit: number;
          p_window_seconds: number;
          p_block_seconds: number;
        };
        Returns: Json;
      };
      super_admin_mensalidades_transfer_revisao: {
        Args: { p_escola_id: string; p_aluno_id: string };
        Returns: Json;
      };
      super_admin_reconciliar_mensalidade_transferida: {
        Args: { p_escola_id: string; p_mensalidade_id: string };
        Returns: Json;
      };
      financeiro_estado_cobranca_mensalidade: {
        Args: { p_escola_id: string; p_aluno_id: string; p_mensalidade_id: string };
        Returns: Json;
      };
      super_admin_reclassificar_aluno_turma: {
        Args: {
          p_matricula_id: string;
          p_turma_destino_id: string;
          p_reprecificar_abertas?: boolean;
          p_reprecificar_pagas?: boolean;
          p_motivo?: string | null;
        };
        Returns: Json;
      };
      admissao_reupload_documento_pendente: {
        Args: {
          p_escola_id: string;
          p_candidatura_id: string;
          p_document_id: string;
          p_document_path: string;
        };
        Returns: Json;
      };
      aluno_atualizar_contatos_proprios: {
        Args: {
          p_escola_id: string;
          p_aluno_id: string;
          p_email: string | null;
          p_telefone: string | null;
          p_endereco: string | null;
        };
        Returns: Array<{
          email: string | null;
          telefone: string | null;
          endereco: string | null;
        }>;
      };
      aluno_confirmar_rematricula: {
        Args: {
          p_matricula_id: string;
        };
        Returns: Array<{
          candidatura_id: string;
          next_ano: number;
          reused: boolean;
        }>;
      };
      create_escola_with_admin: {
        Args: {
          p_nome: string
          p_nif: string | null
          p_endereco: string | null
          p_admin_email: string | null
          p_admin_telefone: string | null
          p_admin_nome: string | null
        }
        Returns: {
          ok: boolean
          escolaId: string
          escolaNome: string
          mensagemAdmin: string
        }
      }
      create_and_provision_escola_from_onboarding: {
        Args: {
          p_request_id: string
          p_nome: string
          p_nif: string | null
          p_endereco: string | null
          p_plano: string | null
          p_admin_email: string | null
          p_admin_telefone: string | null
          p_admin_nome: string | null
          p_actor_id: string | null
        }
        Returns: Json
      }
      get_pedagogico_prontidao_lancamentos: {
        Args: {
          p_escola_id: string
          p_turma_id: string
          p_trimestre: number
        }
        Returns: Array<{
          turma_disciplina_id: string
          disciplina_nome: string
          professor_nome: string
          tipo: string
          total_alunos: number
          notas_lancadas: number
          pendentes: number
          percentual_lancado: number
        }>
      }
      get_turma_notas_pendentes_detalhe: {
        Args: {
          p_escola_id: string
          p_turma_id: string
          p_trimestre: number
        }
        Returns: Array<{
          aluno_id: string
          aluno_nome: string
          numero_processo: string
          disciplina_nome: string
          tipo_avaliacao: string
          professor_nome: string
          professor_telefone: string
        }>
      }
      get_conselho_turma_risco: {
        Args: {
          p_escola_id: string
          p_turma_id: string
          p_trimestre: number
        }
        Returns: Array<{
          aluno_id: string
          aluno_nome: string
          numero_processo: string
          disciplina_nome: string
          nota_final: number
        }>
      }
      get_financeiro_mensalidades_reconciliacao_resumo: {
        Args: {
          p_escola_id: string
          p_ano_letivo_id?: string | null
        }
        Returns: Array<{
          problema: string
          total: number
          saldo: number
        }>
      }
    }
  }
}
