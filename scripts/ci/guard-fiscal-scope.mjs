/**
 * Guard only the scope of receipt/enrollment PRs.
 *
 * Audited lifecycle, RAA and MED migrations are allowed, but fiscal/AGT/SAF-T activation
 * remains prohibited. Do not turn this into a blanket migration exception.
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

// PR #633: explicit byte-pinned incremental scope; no activation or fiscal scanner exemption.
const reviewedOperationalSettings = Object.freeze({
  // PR #728: deployed SMS-only role patch, 24 hosted authorization assertions; fiscal scanner remains mandatory.
  "20280209000200_secretaria_financial_sms_access.sql": "9b071172a23c1f29a8f4e563fd92ab0a5e69a7583ca7af6160e2c02a875db286",
  "20280205000000_aluno_boletim_acompanhamento.sql": "b710b898b5bc4e202b61fe6d2591d8d6f8702813e8be7266c326fb0a485014eb",
  "20280129000000_operational_school_settings.sql": "e5433ca93dd208b3e7f194c15c8deb27fa875d36a136a10af112c7047d616383",
  "20280130000000_academic_support_authority.sql": "d86731fcf784228886bc6b36ef57ffe4c1ff08e1a52b18bdac44b1215f37b574",
  "20280131000000_family_lookup_auth_schema_compatibility.sql": "782273187aed0518b978182eabe72db178e8502ffeb6d5174da8ebf1c4fb1dfc",
  "20280201000000_academic_support_http_conflict.sql": "354f34ff9996e6860c25bd622320a82a9ca019361a44f658f4a91b1c1c4b4f4d",
  "20280202000000_school_operational_governance.sql": "3738a244a79f27182326b5c14ebee199b55f1dee5b2253d58794f3adc993b630",
  "20280203000000_operational_governance_authority.sql": "49a6047e5d17d614eeb70332f2f056bbb669899f5d5b9c123b939f378736989d",
  "20280204064500_student_access_invitation_without_bi.sql": "656d0f01935c7be629e8a5943fc28e954366e55eb6a72dcd01050cc9f029450e",
  // PR #641: exact catalog-guarded grade transaction and read projections; no direct grade/finance data rewrite.
  "20280204064100_professor_grade_save_transaction.sql": "0356f3293e35b6dcd6b2581cd00740fa7ae8550272aac7da0c89d51ca6d15a35",
});
export const LIFECYCLE_MIGRATION_ALLOWLIST = new Set([
  ...Object.keys(reviewedOperationalSettings),
  // PR #637: exact PG17-tested document job fencing only.
  "20280129063700_pautas_lote_cancel_fence.sql",
  // PR #635: exact incremental student access delivery authority, no fiscal changes.
  "20280129063500_student_access_delivery_contract.sql",
  // PR #627: exact incremental PG17-tested admission checkout/history, fiscal freeze preserved.
  "20280128000500_admission_receiving_history.sql",
  // PR #623: exact receipt print metadata and audit writer, no fiscal activation.
  "20280128000400_receipt_print_attempt_authority.sql",
  // PR #612: exact incremental academic/setup snapshot; fiscal scan stays active.
  "20280128000300_school_setup_resolution_snapshot.sql",
  // PR #604: exact PG17-reviewed central academic-year release; no finance DML.
  "20280127010000_central_academic_year_authority.sql",
  // PR #576: exact installed and independently tested auth-only candidates.
  "20280126000000_school_staff_authority_guard.sql",
  "20280126000100_school_staff_lifecycle.sql",
  "20280126000200_school_staff_effective_read_scope.sql",
  "20280126000300_school_staff_session_guard.sql",
  "20280126000400_student_access_identity_reconciliation.sql",
  "20280126000500_student_registration_pending_conflict.sql",
  // CRM-only reviewed migrations, exact content checked below.
  "20280122000000_school_tracking_public_portal.sql",
  "20280123000000_crm_admin_lifecycle_and_proposal_history.sql",

  "20280108000000_teacher_workload_advisory_only.sql",
  // PR #523: exact candidate bytes; no change to fiscal modules or scanner.
  "20280103000000_atomic_enrollment_tuition_sync.sql",
  // PR #517: exact candidate SMS schema; digest and existing fiscal scanner both enforced.
  "20280101000000_klasse_connect_gateway.sql",
  "20280101000100_klasse_connect_admin_financeiro_access.sql",
  "20280102000000_klasse_connect_school_provisioning.sql",
  "20280104000000_klasse_connect_central_automation_policy.sql",
  // PR #477: only the tested operational receipt contract; fiscal scanner still applies.
  "20271204020000_operational_receipt_batch_ssot.sql",
  "20261028211345_lifecycle_p0_revoke_legacy_writers_20261028.sql",
  "20261028211433_lifecycle_sync_status_ativo_20261028.sql",
  "20261028211533_lifecycle_history_ssot_view_20261028.sql",
  "20261028211752_lifecycle_fix_historico_session_and_final_gate_20261028.sql",
  "20261028211809_lifecycle_finalizar_blindada_result_authority_20261028.sql",
  "20261028212124_lifecycle_reconcile_unique_historical_link_20261028.sql",
  "20261028212242_lifecycle_matriculas_staff_write_rls_20261028.sql",
  "20261028212343_lifecycle_ssot_view_private_scope_20261028.sql",
  "20261028212414_lifecycle_ssot_view_dba_scope_20261028.sql",
  "20261028212425_lifecycle_aluno_activation_canonical_trigger_20261028.sql",
  "20261028214241_lifecycle_restrict_matricula_write_roles_20261028.sql",
  "20271027120000_lifecycle_ssot_post_replay_guard.sql",
  "20261029090749_lifecycle_gradeengine_missing_evidence_fail_closed_20261029.sql",
  "20261029091406_lifecycle_academic_decisions_and_legal_lock_guard_20261029.sql",
  "20261029091637_lifecycle_historical_outcomes_ratification_20261029.sql",
  "20271029100000_lifecycle_reconciliation_evidence_guards.sql",
  // Three migrations applied live plus the three full late replay migrations.
  // Allow each exact audited academic file, never arbitrary database changes.
  "20261029102650_curtume_class_metadata_and_transition_lineage_20261029.sql",
  "20261029103216_curtume_legal_history_destination_guard_20261029.sql",
  "20261029103555_curtume_turma_classe_number_consistency_20261029.sql",
  "20271029110000_curtume_class_metadata_and_transition_lineage.sql",
  "20271029120000_curtume_legal_history_destination_guard.sql",
  "20271029130000_curtume_turma_classe_number_consistency.sql",
  "20271029140000_global_academic_class_metadata_contract.sql",
  "20261029110413_global_academic_class_metadata_contract_20261029.sql",
  "20261029112728_enrollment_context_atomic_authorized_create_20261029.sql",
  "20271029150000_enrollment_context_atomic_authorized_create.sql",
  "20261029113302_enrollment_view_academic_year_ssot_20261029.sql",
  "20271029151000_enrollment_view_academic_year_ssot.sql",
  // Read-only contextual lifecycle projection; no student, grade, or finance writes.
  "20271029235900_lifecycle_contextual_status_ssot_v2.sql",
  // Live-applied, no-op migration ledger shims; full late replay remains gated.
  "20261029132302_lifecycle_contextual_status_ssot_v2.sql",
  "20261029132512_lifecycle_contextual_status_v2_select_only.sql",
  "20271029235910_lifecycle_persisted_status_contract_v3.sql",
  // PR #298: individually audited RAA permissions, grade-period protection
  // and canonical MED school/calendar schemas. The fiscal/AGT/SAF-T scanner
  // below still examines executable SQL in every allowlisted migration.
  "20271029235920_raa_balcao_authoritative_permissions.sql",
  "20271029235921_guard_grade_period_source_and_window.sql",
  "20271029235922_canonical_med_calendar_offering_profiles.sql",
  "20271029235923_apply_canonical_med_calendar_atomic.sql",
  // PR #303: role-scoped RLS for academic closure jobs only.
  "20271029235924_guard_fechamento_academico_jobs_rls.sql",
  // Global preset classification and authorized MED course installation.
  "20271029235926_global_curriculum_med_calendar_contract.sql",
  // Annual MED lineage and fail-closed academic year activation only.
  "20271029235927_med_annual_offering_profiles.sql",
  "20271029235928_med_year_activation_readiness.sql",
  "20271029235929_guard_med_initial_year.sql",
  "20271029235930_bootstrap_med_terms_on_new_school.sql",
  "20271029235931_cutover_activate_year_order.sql",
  // #299: decree provenance RPCs already applied independently; no fiscal/AGT changes.
  "20261029181138_official_decree_period_provenance_guard.sql",
  "20261029181554_preserve_legacy_2025_calendar_provenance_compatibility.sql",
  // PR #320: exact audited school-class transfer migrations. The legacy
  // transfer RPC is revoked; the additional academic evidence guard is
  // additive and contains no pupil-grade or fiscal data migration.
  // Retain explicit filenames: never allow *transfer*.sql wildcards.
  // Every listed file is still scanned for executable fiscal/AGT/SAF-T SQL.
  "20271031003000_bulk_turma_transfer_atomic.sql",
  "20271031004000_disable_legacy_transferir_matricula.sql",
  "20271031005000_guard_secondary_academic_transfer_evidence.sql",
  // PR #323: strictly scoped documentary RAA bridge (no fiscal writes).
  // Both are reviewed by the dedicated lifecycle guard and disposable PG tests.
  "20271109000000_raa_pendentes_via_academica.sql",
  "20271109010000_raa_historico_documental_ratificado.sql",
  "20271109015000_balcao_rematricula_fora_prazo_individual.sql",
  "20271109030000_balcao_notas_historicas_individuais.sql",
  "20271109020000_rematricula_preserva_origem_legal_fechada.sql",
  // PR #324: exact audited student-scoped recovery request; fiscal scope stays frozen.
  "20271109040000_balcao_historic_recovery_requests.sql",
  // Ação direta e auditada no Balcão; os bloqueios do RAA são preservados.
  "20271109050000_balcao_rematricula_fora_epoca_direta.sql",
  // Audited tenant-scoped permissions for the four authorised Balcão roles.
  // No fiscal schema or AGT module is changed; the SQL is still scanned below.
  "20271112010000_balcao_historic_full_staff_permissions.sql",
  // Scoped, reviewed EP 6th -> ESG 7th progression; no fiscal change.
  "20271112020000_balcao_primary_secondary_6_to_7.sql",
  // Pupil-specific prior-year turma selection for physical pauta grade transcription.
  "20271112030000_balcao_pauta_corrigir_turma_origem.sql",
  // Correção de erro de classe no mesmo ano, auditada, sem promoção nem alterações financeiras.
  "20271112040000_balcao_retificacao_classe_sem_progressao.sql",
  // Audited historical journey; no new financial tables or fabricated payments.
  "20271112050000_balcao_percurso_academico.sql",
  // School-scoped secretaria role aliases; no financial writer or data changes.
  "20271112060000_balcao_secretaria_role_aliases.sql",
  // PR #333: exact payment-evidence guard for the existing academic finalizer.
  // The no-AGT/SAF-T scanner still examines executable SQL in this file.
  "20271112100000_rematricula_finalization_payment_guard.sql",
  // PR #335: student name correction only; tenant, role and audit checks enforced by RPC.
  // This exact filename remains subject to the same fiscal/AGT/SAF-T SQL scanner.
  "20271113090000_corrigir_nome_aluno_balcao.sql",
  // Reviewed atomic reprice on class correction: only unpaid untouched monthly
  // entries may change. Fiscal/AGT/SAF-T scanner remains enforced.
  "20271116090000_balcao_retificacao_classe_repreco_pendentes.sql",
  // PR: exclusively reviewed RAA historical final-cycle/annulled-target repair.
  "20271117173000_raa_historical_finalists_and_voided_destinations.sql",
  // One exact reviewed 2025/CURTUME batch; fiscal/AGT writers remain denied.
  "20271117190000_curtume_fechar_pautas_2025_lote.sql",
  // Exact CURTUME 2025 documentary/operational-grade reconciliation; fiscal scanner unchanged.
  "20271117230000_curtume_2025_signed_operational_grades_reconciliation.sql",
  // Curtume 2025: only exact signed batch/conference role expansions.
  // Tenant, provenance, signed actor, RAA, and fiscal prohibitions stay intact.
  "20271118090000_curtume_2025_lote_admin_financeiro.sql",
  // PR #370: integridade da identidade de avaliação curricular no INSERT,
  // sem notas, sem dados históricos e sem mudanças fiscais/AGT/SAF-T.
  // O mesmo scanner de SQL executável continua activo.
  "20271118120000_guard_turma_assessment_identity_install.sql",
  // Reviewed CURTUME 2025 legal-close diagnostics only; fiscal freeze remains active.
  "20271118130000_curtume_2025_persist_fecho_diagnostics.sql",
  // PR #374: matrícula desistente, sinalização docente e RLS por escola.
  // Apenas esta migração auditada; fiscal/AGT/SAF-T continua bloqueado.
  "20271119090000_matricula_desistencia_operacional_v1.sql",
  // Reativação auditada; status ativo somente pela RPC autorizada, sem fiscal.
  "20271119093000_matricula_desistencia_reativacao_v2.sql",
  // PR #434: exact CURTUME academic document review (signed provenance and PG17).
  // The existing executable SQL fiscal/AGT/SAF-T scanner is unchanged.
  "20271201090000_curtume_2025_documental_self_service.sql",
  // Curated Curtume 2025 automatic-closure guard only, no grade/finance write.
  // Existing fiscal and SQL content scanner continues to apply to this exact file.
  "20271201100000_curtume_2025_autofecho_proteger_ano_documental.sql",
  // Reconciled #344: enforce canonical RAA before activating successor enrollment.
  "20271201110000_raa_activation_guard_reconciled.sql",
  // SEC-ACADEMIC-360: one reviewed read-only RPC authorization hardening only.
  // No fiscal, academic-grade, enrollment, or historical data writes allowed.
  "20271202000000_guard_timeline_360_school_role.sql",
  // PR #455: bolsa integral SSOT por matrícula e proteção de mensalidades.
  // Ficheiro exato, sujeito aos mesmos bloqueios AGT/SAF-T/fiscal.
  "20271202030000_bolsa_integral_matricula_ssot.sql",
  // PR #379: migração de rematrícula entre ciclos sem mudanças fiscais.
  "20271119121000_balcao_rematricula_transicoes_idempotentes.sql",
  // PR #378: calendário escolar operacional; RLS e auditoria append-only, sem notas ou fiscal.
  "20261119145630_calendario_avaliacoes_auditado_20261119.sql",
  "20261119150953_calendario_avaliacoes_evitar_sobreposicao.sql",
  // Calendário: validação exclusiva de turma ativa e ano corrente; sem alterações de matrícula ou notas.
  "20261119155654_calendario_avaliacoes_turma_ativa_20261119.sql",
]);

const FISCAL_PATH = /^(?:apps\/web\/src\/(?:app\/api\/(?:fiscal|agt)(?:\/|\.|-|$)|lib\/(?:server\/)?(?:fiscal|agt)(?:\/|\.|-|$))|supabase\/(?:functions\/[^/]*(?:fiscal|agt|saft)|migrations\/[^/]*(?:fiscal|agt|saft)))/i;
// Prevent fiscal activation hidden inside an allowlisted academic migration.
// Ordinary references to finance/payment are not fiscal engine activation.
const FISCAL_SQL = /\b(?:AGT|SAF[-_]?T|SAFT|fiscal(?:iza(?:c|ç)[aã]o)?|fatur(?:a(?:ç|c)[aã]o|as?)|factur(?:a(?:ç|c)[aã]o|as?))(?=[^a-z0-9]|$)/i;

export function checkFiscalAndSchemaScope(paths, readMigration = (path) => readFileSync(path, "utf8")) {
  const violations = [];
  for (const path of paths) {
    if (!path) continue;
    if (FISCAL_PATH.test(path)) {
      violations.push(`Fiscal/AGT module change prohibited: ${path}`);
      continue;
    }
    if (!path.startsWith("supabase/migrations/")) continue;

    const name = path.slice("supabase/migrations/".length);
    if (!LIFECYCLE_MIGRATION_ALLOWLIST.has(name)) {
      violations.push(`Unapproved database migration in this workflow: ${path}`);
      continue;
    }

    const content = readMigration(path);
    // Comments are documentation, not executable SQL.
    // Scan executable SQL to prevent hidden fiscal activation.
    const executableSql = content.replace(/--[^\n]*/g, "").replace(/\/\*[\s\S]*?\*\//g, "");
    // Aprovar exclusivamente este esquema revisto: sem permissões amplas,
    // sem desativar RLS e sem escrever em notas, matrículas ou financeiro.
    if (name === "20261119145630_calendario_avaliacoes_auditado_20261119.sql") {
      const expected = [
        "CREATE TABLE IF NOT EXISTS public.calendario_avaliacoes (",
        "CREATE TABLE IF NOT EXISTS public.calendario_avaliacoes_auditoria (",
        "ENABLE ROW LEVEL SECURITY",
        "CREATE POLICY calendario_avaliacoes_gestao",
        "CREATE POLICY calendario_avaliacoes_alunos",
        "CREATE POLICY calendario_avaliacoes_professor",
        "CREATE POLICY calendario_avaliacoes_auditoria_gestao",
        "current_tenant_escola_id()",
        "user_has_role_in_school",
        "m.ativo IS TRUE",
        "to_jsonb(OLD)",
        "to_jsonb(NEW)",
        "CREATE TRIGGER trg_calendario_avaliacoes_audit",
        "CREATE OR REPLACE FUNCTION public.publicar_calendario_avaliacoes",
        "FOR UPDATE",
        "REVOKE ALL ON public.calendario_avaliacoes_auditoria",
        "GRANT SELECT ON public.calendario_avaliacoes_auditoria TO authenticated",
      ];
      for (const token of expected) {
        if (!content.includes(token)) {
          violations.push("Reviewed evaluation calendar migration missing guard: " + token);
        }
      }
      if (/(?:INSERT\s+INTO|UPDATE|DELETE\s+FROM)\s+public\.(?:notas|avaliacoes|matriculas|pagamentos|mensalidades|financeiro_\w+)\b/i.test(executableSql)) {
        violations.push("Evaluation calendar migration cannot mutate grade, enrollment or finance tables: " + path);
      }
    }

    if (name === "20261119150953_calendario_avaliacoes_evitar_sobreposicao.sql") {
      for (const token of ["ALTER TABLE public.calendario_avaliacoes", "EXCLUDE USING gist", "turma_id WITH =", "tsrange(", "WHERE (estado <> 'cancelado')"]) {
        if (!content.includes(token)) violations.push("Assessment conflict guard missing: " + token);
      }
      if (/(?:DROP\s|TRUNCATE\s|DISABLE\s|INSERT\s|UPDATE\s|DELETE\s)/i.test(executableSql)) {
        violations.push("Assessment conflict migration may only install the exclusion constraint: " + path);
      }
    }
    if (name === "20261119155654_calendario_avaliacoes_turma_ativa_20261119.sql") {
      for (const token of [
        "CREATE OR REPLACE FUNCTION public.calendario_avaliacoes_turma_ativa_guard()",
        "SECURITY INVOKER",
        "t.ano_letivo_id = NEW.ano_letivo_id",
        "t.session_id = NEW.ano_letivo_id",
        "t.status_validacao = 'ativo'",
        "a.ativo IS TRUE",
        "CALENDARIO_TURMA_INATIVA_OU_ANO_INCORRETO",
        "REVOKE ALL ON FUNCTION public.calendario_avaliacoes_turma_ativa_guard()",
        "CREATE TRIGGER trg_calendario_avaliacoes_turma_ativa",
      ]) {
        if (!content.includes(token)) violations.push("Calendar active-class guard missing: " + token);
      }
      if (/(?:DROP\s+TABLE|TRUNCATE\s|ALTER\s+TABLE|INSERT\s+INTO|UPDATE\s+public\.|DELETE\s+FROM)/i.test(executableSql)) {
        violations.push("Calendar active-class migration cannot change table data or schema: " + path);
      }
    }
    if (name === "20271201090000_curtume_2025_documental_self_service.sql") {
      // Don't silently turn a school-document review into any grade mutation or
      // a privileged bypass. Preserve the fiscal/AGT/SAF-T scanner below.
      for (const token of [
        "CREATE TABLE IF NOT EXISTS internal.curtume_2025_documento_revisoes",
        "ENABLE ROW LEVEL SECURITY",
        "REVOKE ALL ON TABLE internal.curtume_2025_documento_revisoes",
        "CREATE OR REPLACE FUNCTION public.curtume_2025_documentos_pendentes",
        "CREATE OR REPLACE FUNCTION public.curtume_2025_confirmar_pauta_documental",
        "pg_catalog.md5(v_body)",
        "CURTUME_2025_FUNCTION_BASELINE_DRIFT",
        "CURTUME_2025_FUNCTION_PATCH_PATTERN_DRIFT",
        "CONFIRMO_PAUTA_2025_2026",
        "ON CONFLICT (historico_disciplina_id,fonte_sha256) DO NOTHING",
      ]) {
        if (!content.includes(token)) {
          violations.push("Reviewed Curtume document migration missing guard: " + token);
        }
      }
      if (/(?:TRUNCATE|DISABLE\s+TRIGGER|(?:UPDATE|DELETE\s+FROM|INSERT\s+INTO)\s+public\.(?:notas|matriculas|historico_anos|historico_disciplinas|pagamentos|mensalidades)\b)/i.test(executableSql)) {
        violations.push("Document review migration cannot rewrite historical, grade or financial data: " + path);
      }
    }

    if (name === "20271201100000_curtume_2025_autofecho_proteger_ano_documental.sql") {
      for (const token of [
        "CURTUME_2025_BATCH_SOURCE_DRIFT",
        "CURTUME_2025_BATCH_PATCH_ANCHOR_DRIFT",
        "pg_catalog.md5(v_original)",
        "PAUTA_ANO_DIVERGENTE_EXIGE_CONFERENCIA",
        "pg_catalog.replace(v_definition,v_old,v_new)",
      ]) {
        if (!content.includes(token)) {
          violations.push("Reviewed Curtume auto-close guard missing: " + token);
        }
      }
      if (/(?:TRUNCATE|DISABLE\s+TRIGGER|(?:INSERT\s+INTO|UPDATE|DELETE\s+FROM)\s+public\.(?:notas|matriculas|historico_anos|historico_disciplinas|pagamentos|mensalidades)\b)/i.test(executableSql)) {
        violations.push("Auto-close guard cannot rewrite school, grade or financial data: " + path);
      }
    }

    if (name === "20271202000000_guard_timeline_360_school_role.sql") {
      // Only allow the existing dossier timeline RPC to gain internal
      // identity + role + student-school checks. The function's SELECT
      // body and its exact grants remain subject to this narrow gate.
      for (const token of [
        "CREATE OR REPLACE FUNCTION public.get_aluno_timeline_360(",
        "RETURNS jsonb",
        "LANGUAGE plpgsql",
        "SECURITY DEFINER",
        "auth.uid() IS NULL",
        "public.user_has_role_in_school(",
        "a.id = p_aluno_id",
        "a.escola_id = p_escola_id",
        "USING ERRCODE = '42501'",
        "REVOKE EXECUTE ON FUNCTION public.get_aluno_timeline_360(uuid, uuid) FROM PUBLIC, anon",
        "GRANT EXECUTE ON FUNCTION public.get_aluno_timeline_360(uuid, uuid) TO authenticated, service_role",
      ]) {
        if (!content.includes(token)) violations.push("Reviewed timeline RPC migration missing guard: " + token);
      }
      if (content.indexOf("user_has_role_in_school(") > content.indexOf("RETURN (")
        || content.indexOf("a.escola_id = p_escola_id") > content.indexOf("RETURN (")) {
        violations.push("Timeline RPC authorization must execute before selecting student data: " + path);
      }
      if (/(?:\b(?:INSERT\s+INTO|UPDATE\s+(?:public\.)?[a-z_]+\s+SET|DELETE\s+FROM|TRUNCATE|ALTER\s+TABLE|CREATE\s+TABLE|DROP\s+(?:TABLE|FUNCTION|POLICY|TRIGGER)|DISABLE\s+TRIGGER|GRANT\s+(?:ALL|SELECT|INSERT|UPDATE|DELETE)|REVOKE\s+(?:ALL|SELECT|INSERT|UPDATE|DELETE))\b)/i.test(executableSql)
        || /CREATE\s+(?:OR\s+REPLACE\s+)?FUNCTION\s+(?!public\.get_aluno_timeline_360\s*\()/i.test(executableSql)) {
        violations.push("Timeline RPC migration cannot modify other functions, schema, enrollment, grades or finance: " + path);
      }
    }

    if (name === "20271201110000_raa_activation_guard_reconciled.sql") {
      for (const token of [
        "RAA_ACTIVATION_DEPENDENCY_DRIFT",
        "RAA_ACTIVATION_TRIGGER_ALREADY_EXISTS",
        "resolve_raa_progression_for_matricula(",
        "NEW.origem_transicao_matricula_id",
        "trg_klasse_guard_enrollment_raa_progression",
        "REVOKE ALL ON FUNCTION public.guard_enrollment_raa_progression_v1()",
      ]) {
        if (!content.includes(token)) {
          violations.push("Reviewed RAA activation migration missing guard: " + token);
        }
      }
      if (/(?:INSERT\s+INTO|UPDATE|DELETE\s+FROM|TRUNCATE)\s+public\.(?:notas|historico_anos|historico_disciplinas|pagamentos|mensalidades)/i.test(executableSql)) {
        violations.push("RAA activation gate cannot write grades, historical data or payments: " + path);
      }
    }

    if (name === "20271204020000_operational_receipt_batch_ssot.sql") {
      for (const token of [
        "CREATE OR REPLACE FUNCTION internal.operational_receipt_batch_contract",
        "CREATE OR REPLACE FUNCTION internal.issue_operational_batch_receipt",
        "pg_advisory_xact_lock", "FOR SHARE",
        "RECEIPT_BATCH_ITEM_PAYMENT_MISMATCH", "RECEIPT_BATCH_UNSETTLED_OR_AMBIGUOUS",
        "CREATE TABLE IF NOT EXISTS internal.operational_receipt_reconciliation",
        "ALTER TABLE internal.operational_receipt_reconciliation ENABLE ROW LEVEL SECURITY",
        "REVOKE ALL ON TABLE internal.operational_receipt_reconciliation FROM PUBLIC, anon, authenticated, service_role",
        "REVOKE ALL ON FUNCTION internal.issue_operational_batch_receipt(uuid,uuid) FROM PUBLIC, anon, authenticated, service_role",
      ]) {
        if (!content.includes(token)) violations.push("Reviewed receipt SSOT missing guard: " + token);
      }
      if (/(?:INSERT\s+INTO|UPDATE|DELETE\s+FROM|TRUNCATE(?:\s+TABLE)?|ALTER\s+TABLE)\s+public\.(?:pagamentos|mensalidades|financeiro_\w+|notas|matriculas)\b/i.test(executableSql)
        || /DISABLE\s+(?:ROW\s+LEVEL\s+SECURITY|TRIGGER)|GRANT\s+(?:ALL|EXECUTE|SELECT|INSERT|UPDATE|DELETE)\b/i.test(executableSql)) {
        violations.push("Receipt SSOT cannot mutate the ledger, enrollment or grades, disable security or widen grants: " + path);
      }
    }

    // PR #455: a consulta da coluna histórica fiscal_documento_id IS NULL
    // impede que a isenção altere um título já fiscalizado. Essa leitura
    // defensiva NÃO é ativação do módulo fiscal; qualquer outra referência
    // a fiscal/AGT/SAF-T continua proibida.
    if (name === "20280101000100_klasse_connect_admin_financeiro_access.sql") {
      if (createHash("sha256").update(content, "utf8").digest("hex") !== "884a71f15f94e40e10f2388ce842bd525e4edf74780c5856c64c796cf5cb64a4") violations.push("Connect role migration differs from reviewed SQL: " + path);
    }
    if (name === "20280101000000_klasse_connect_gateway.sql") {
      if (createHash("sha256").update(content, "utf8").digest("hex") !== "12651991ba2932aa8bce3fcc0591093fb42329dfdabb2637ef45ea81d6671aba") {
        violations.push("Connect migration content differs from the reviewed candidate: " + path);
      }
      if (/(?:INSERT\s+INTO|UPDATE|DELETE\s+FROM|TRUNCATE(?:\s+TABLE)?)\s+public\.(?:pagamentos|mensalidades|notas|matriculas)\b|DISABLE\s+ROW\s+LEVEL\s+SECURITY/i.test(executableSql)) {
        violations.push("Connect migration cannot rewrite academic/financial records or disable RLS: " + path);
      }
    }
    if (name === "20280102000000_klasse_connect_school_provisioning.sql") {
      if (createHash("sha256").update(content, "utf8").digest("hex") !== "a9659f53d99d496f9936a6070904a8663cc90cfec5a7afb9c6d98815480025d6") {
        violations.push("Connect provisioning migration differs from reviewed SQL: " + path);
      }
      if (/(?:INSERT\s+INTO|UPDATE|DELETE\s+FROM|TRUNCATE(?:\s+TABLE)?)\s+public\.(?:pagamentos|mensalidades|notas|matriculas)\b|DISABLE\s+ROW\s+LEVEL\s+SECURITY/i.test(executableSql)) {
        violations.push("Connect provisioning cannot rewrite academic/financial records or disable RLS: " + path);
      }
    }
    if (name === "20280104000000_klasse_connect_central_automation_policy.sql") {
      if (createHash("sha256").update(content, "utf8").digest("hex") !== "2d2a9a69cb7c4ef7c3dc71b81c510769788103aee75019457c8637458f43373c") {
        violations.push("Connect central policy migration differs from reviewed SQL: " + path);
      }
      if (/(?:INSERT\s+INTO|UPDATE|DELETE\s+FROM|TRUNCATE(?:\s+TABLE)?)\s+public\.(?:pagamentos|mensalidades|notas|matriculas)\b|DISABLE\s+ROW\s+LEVEL\s+SECURITY/i.test(executableSql)) {
        violations.push("Connect central policy cannot rewrite academic/financial records or disable RLS: " + path);
      }
    }
    if (name === "20280108000000_teacher_workload_advisory_only.sql") {
      if (createHash("sha256").update(content, "utf8").digest("hex") !== "809a6a786522c1445666fb3a2d9eb258beb68d66e02afc7f6c77ba09c23426b9") violations.push("Teacher workload migration differs from reviewed SQL: " + path);
    }
    const reviewedCrm = {
      "20280122000000_school_tracking_public_portal.sql": "24a80b0b3073061db519de2cada877b3ca74263c24dfd99de7a7de9e246ab52f",
      "20280123000000_crm_admin_lifecycle_and_proposal_history.sql": "3684bf43af9732af82f9e474f35b5eb7663c23400094faa2b05d05df223026ef",
    };
    if (Object.hasOwn(reviewedCrm,name)) {
      if (createHash("sha256").update(content,"utf8").digest("hex") !== reviewedCrm[name]) violations.push("CRM migration differs from reviewed SQL: " + path);
      if (/(?:INSERT\s+INTO|UPDATE|DELETE\s+FROM|TRUNCATE(?:\s+TABLE)?)\s+public\.(?:pagamentos|mensalidades|notas|matriculas)\b|DISABLE\s+ROW\s+LEVEL\s+SECURITY/i.test(executableSql)) violations.push("CRM migration cannot modify academic/financial records or disable RLS: " + path);
    }
    if (name === "20280127010000_central_academic_year_authority.sql") {
      if (createHash("sha256").update(content,"utf8").digest("hex") !== "a6718db478d511feff9454f8f187c881503d081ef49d4fa255a9279d0757d96a") {
        violations.push("Central academic-year migration differs from reviewed SQL: " + path);
      }
      for (const token of [
        "ACADEMIC_YEAR_BASE_AUTHORITY_REQUIRED",
        "ACADEMIC_YEAR_LEGACY_WRITER_STILL_EXPOSED",
        "ALTER TABLE internal.academic_year_releases ENABLE ROW LEVEL SECURITY",
        "REVOKE ALL ON internal.academic_year_releases FROM PUBLIC, anon, authenticated, service_role",
        "public.klasse_auth_session_live()",
        "public.check_super_admin_role()",
        "public.current_tenant_escola_id()",
        "public.user_has_role_in_school",
        "CREATE TRIGGER aa_guard_central_academic_year_release",
        "ACADEMIC_YEAR_RELEASE_REQUIRED",
        "FOR UPDATE", "FOR SHARE",
      ]) if (!content.includes(token)) violations.push("Central academic-year guard missing: " + token);
      if (/(?:INSERT\s+INTO|UPDATE|DELETE\s+FROM|TRUNCATE(?:\s+TABLE)?)\s+public\.(?:pagamentos|mensalidades|financeiro_\w+|notas|matriculas|periodos_letivos|anos_letivos)\b|DISABLE\s+ROW\s+LEVEL\s+SECURITY/i.test(executableSql)) {
        violations.push("Central academic-year migration cannot rewrite academic/financial records or disable RLS: " + path);
      }
    }
    if (name === "20280128000300_school_setup_resolution_snapshot.sql") {
      if (createHash("sha256").update(content, "utf8").digest("hex") !== "85fd0e963d7e707381428ea2900cd9a6f1e6b6366eff36e5f3d71ae9754c82d2") {
        violations.push("School setup migration differs from reviewed SQL: " + path);
      }
      for (const token of ["ACADEMIC_DEADLINE_CONFLICT", "ACADEMIC_MED_PROFILE_NOT_RECONCILED", "annual_med_portal_reader", "REVOKE ALL ON FUNCTION internal.med_class_profile_id", "public.klasse_auth_session_live()"]) {
        if (!content.includes(token)) violations.push("School setup migration missing guard: " + token);
      }
      if (/(?:INSERT\s+INTO|UPDATE|DELETE\s+FROM|TRUNCATE(?:\s+TABLE)?)\s+public\.(?:pagamentos|mensalidades|notas|matriculas|financeiro_\w+)\b|DISABLE\s+(?:ROW\s+LEVEL\s+SECURITY|TRIGGER)/i.test(executableSql)) {
        violations.push("School setup migration cannot rewrite academic/financial records or disable RLS: " + path);
      }
    }
    if (name === "20280129063700_pautas_lote_cancel_fence.sql") {
      if (createHash("sha256").update(content,"utf8").digest("hex") !== "40e4fa537488c7f0aef1b78e6ebc2ddca47f08e90f0e29165539bd77082e638d") violations.push("Document batch migration differs from tested SQL: "+path);
      for (const token of ["public.klasse_auth_session_live()", "public.current_tenant_escola_id()", "FOR UPDATE", "worker_claim_id", "SECURITY INVOKER", "REVOKE ALL ON FUNCTION public.pautas_lote_claim_item_v1"]) {
        if (!executableSql.includes(token)) violations.push("Document batch guard missing: "+token);
      }
      if (/(?:INSERT\s+INTO|UPDATE|DELETE\s+FROM|TRUNCATE(?:\s+TABLE)?)\s+public\.(?:pagamentos|mensalidades|notas|matriculas|pautas_oficiais|financeiro_\w+)\b|DISABLE\s+(?:ROW\s+LEVEL\s+SECURITY|TRIGGER)/i.test(executableSql)) violations.push("Document batch migration cannot rewrite official/financial records or bypass security: "+path);
    }
    if (name === "20280129063500_student_access_delivery_contract.sql") {
      if (createHash("sha256").update(content,"utf8").digest("hex") !== "8e7ee17e9ab871f7ac12ec98f432297f17bd4b2bd168cc961327c766158bdf19") violations.push("Student access migration differs from tested SQL: "+path);
      for (const token of ["STUDENT_ACCESS_BASELINE_DRIFT","public.klasse_auth_session_live()","internal.student_identity_fence","internal.assert_student_access_capacity","STUDENT_ACCESS_WRITER_REQUIRED","REVOKE EXECUTE ON FUNCTION public.liberar_acesso_alunos_v2"]) {
        if (!executableSql.includes(token)) violations.push("Student access guard missing: "+token);
      }
      if (/(?:INSERT\s+INTO|UPDATE|DELETE\s+FROM|TRUNCATE(?:\s+TABLE)?)\s+public\.(?:pagamentos|mensalidades|notas|matriculas|financeiro_\w+)\b|DISABLE\s+(?:ROW\s+LEVEL\s+SECURITY|TRIGGER)/i.test(executableSql)) violations.push("Student access migration cannot rewrite academic/financial records or bypass security: "+path);
    }
    if (name === "20280128000500_admission_receiving_history.sql") {
      if (createHash("sha256").update(content,"utf8").digest("hex") !== "b198a425facc5064003fc3723c854a92aeb96a5d7c4bb2af7cbe1dde2f199e6f") violations.push("Admission checkout migration differs from tested SQL: "+path);
      // Validate the named RPC's actual CREATE header, not an arbitrary token
      // in a comment, another function or its body. The byte hash still applies.
      const checkoutDeclarations = [...executableSql.matchAll(/\bCREATE\s+(?:OR\s+REPLACE\s+)?FUNCTION\s+public\.admissao_checkout_financeiro_v1\s*\([^)]*\)\s*([\s\S]*?)\bAS\s+\$[a-z_0-9]*\$/gi)];
      if (checkoutDeclarations.length !== 1 || !/^RETURNS\s+jsonb\s+LANGUAGE\s+plpgsql\s+SECURITY\s+INVOKER\s+SET\s+search_path\s*=\s*''\s*$/i.test(checkoutDeclarations[0]?.[1] ?? "")) {
        violations.push("Admission checkout guard missing: effective SECURITY INVOKER RPC declaration with empty search_path: " + path);
      }
      for (const token of ["security_invoker=true","ADMISSION_CHECKOUT_BASELINE_DRIFT","ADMISSION_CHECKOUT_STALE_REVIEW","ADMISSION_CHECKOUT_LEDGER_TOTAL_MISMATCH","public.klasse_auth_session_live()","public.financeiro_settle_pagamento(","REVOKE ALL ON FUNCTION public.admissao_checkout_financeiro_v1"]) if (!executableSql.includes(token)) violations.push("Admission checkout guard missing: "+token);
      if (/(?:INSERT\s+INTO|UPDATE|DELETE\s+FROM|TRUNCATE(?:\s+TABLE)?)\s+public\.(?:pagamentos|mensalidades|notas|matriculas|financeiro_\w+)\b|DISABLE\s+(?:ROW\s+LEVEL\s+SECURITY|TRIGGER)/i.test(executableSql)) violations.push("Admission checkout migration cannot directly rewrite records or bypass security: "+path);
    }
    if (name === "20280128000400_receipt_print_attempt_authority.sql") {
      if (createHash("sha256").update(content, "utf8").digest("hex") !== "a28db811cac259c07e205a337abd4fbc6940b8ccc9269a09048e49bc5d40d648") {
        violations.push("Receipt print migration differs from reviewed SQL: " + path);
      }
      for (const token of [
        "REVOKE EXECUTE ON FUNCTION public.increment_documento_print(uuid, uuid, text) FROM PUBLIC, anon, authenticated, service_role",
        "ALTER TABLE public.receipt_print_attempts ENABLE ROW LEVEL SECURITY",
        "REVOKE ALL ON public.receipt_print_attempts FROM PUBLIC, anon, authenticated",
        "PRIMARY KEY (doc_id, actor_id, attempt_id)",
        "SECURITY INVOKER SET search_path = ''",
        "d.tipo::text = 'recibo' AND d.revoked_at IS NULL FOR UPDATE",
        "ON CONFLICT DO NOTHING",
        "REVOKE ALL ON FUNCTION public.record_receipt_print_attempt_v1(uuid,uuid,uuid,uuid) FROM PUBLIC, anon, authenticated",
        "GRANT EXECUTE ON FUNCTION public.record_receipt_print_attempt_v1(uuid,uuid,uuid,uuid) TO service_role",
      ]) if (!content.includes(token)) violations.push("Receipt print migration missing guard: " + token);
      if (/(?:INSERT\s+INTO|UPDATE|DELETE\s+FROM|TRUNCATE(?:\s+TABLE)?)\s+public\.(?:pagamentos|mensalidades|notas|matriculas|financeiro_\w+)\b|DISABLE\s+(?:ROW\s+LEVEL\s+SECURITY|TRIGGER)/i.test(executableSql)) {
        violations.push("Receipt print migration cannot rewrite academic/financial records or disable security: " + path);
      }
    }
    if (Object.hasOwn(reviewedOperationalSettings, name)) {
      if (createHash("sha256").update(content, "utf8").digest("hex") !== reviewedOperationalSettings[name]) {
        violations.push("Operational settings migration differs from reviewed SQL: " + path);
      }
      // Canonical membership RPC retains financial safeguards; this migration
      // installs no direct fiscal or payment writer. Support repairs are restricted
      // to current-year class/enrollment links.
      if (/(?:INSERT\s+INTO|UPDATE|DELETE\s+FROM|TRUNCATE(?:\s+TABLE)?)\s+public\.(?:pagamentos|mensalidades|notas|historico_anos|historico_disciplinas|financeiro_\w+)\b|DISABLE\s+(?:ROW\s+LEVEL\s+SECURITY|TRIGGER)/i.test(executableSql)) {
        violations.push("Operational settings migration cannot rewrite financial/history records or disable security: " + path);
      }
    }
    let sqlForFiscalScan = executableSql;
    const reviewedStaff = {
      "20280126000000_school_staff_authority_guard.sql": "36ef70c4456fcd59afd24cbdf81fe6d84933e9fd17fdfe04ef579d8a9b4b2e91",
      "20280126000100_school_staff_lifecycle.sql": "b6fabd2ad58f6cec0382f0b4e29b4a720fbdbed3ad6951b5d34664508bf03eb0",
      "20280126000200_school_staff_effective_read_scope.sql": "14051f08f6cc805fb9901182833932a8191ff87a966c54cb21f4ec9a39d3dd35",
      "20280126000300_school_staff_session_guard.sql": "687e80e1b0525a27c6c282b7aa27d94a185db369dd239af9a53d5dd2adee9980",
      "20280126000400_student_access_identity_reconciliation.sql": "a82aba7e8d9ded41427dfb6c4d0c29d397ac3575d06f61c626e47db51ae6953b",
      "20280126000500_student_registration_pending_conflict.sql": "860aa05d55368a046e50b403390bee9e82458df63bdeea78616016819799a797"
    };
    if (Object.hasOwn(reviewedStaff,name)) {
      const pinned = createHash("sha256").update(content,"utf8").digest("hex") === reviewedStaff[name];
      if (!pinned) violations.push("School staff migration differs from reviewed SQL: " + path);
      if (/(?:INSERT\s+INTO|UPDATE|DELETE\s+FROM|TRUNCATE(?:\s+TABLE)?)\s+public\.(?:pagamentos|mensalidades|notas|matriculas)\b|DISABLE\s+ROW\s+LEVEL\s+SECURITY/i.test(executableSql)) {
        violations.push("School staff migration cannot rewrite academic/financial records or disable RLS: " + path);
      }
      // Sole exception: a read-only dependency check prevents school staff from
      // globally suspending an identity that has an independent fiscal membership.
      // It applies only to the exact hash-pinned SQL and never to altered content.
      if (pinned && name === "20280126000100_school_staff_lifecycle.sql") {
        sqlForFiscalScan = sqlForFiscalScan.replace("public.fiscal_empresa_users e WHERE e.user_id=uid", "public.reviewed_read_only_dependency e WHERE e.user_id=uid");
      }
    }
    if (name === "20280103000000_atomic_enrollment_tuition_sync.sql") {
      if (createHash("sha256").update(content, "utf8").digest("hex") !== "2a59ff89fe4fc217c9088aa21069e1f013490e2f2d92c8db46ba45517393d037") {
        violations.push("Tuition integrity migration differs from reviewed candidate: " + path);
      }
      for (const token of [
        "ALTER TABLE internal.mensalidade_transfer_holds ENABLE ROW LEVEL SECURITY",
        "REVOKE ALL ON TABLE internal.mensalidade_transfer_holds FROM PUBLIC,anon,authenticated,service_role",
        "CREATE TRIGGER trg_sync_matricula_financeiro_turma_v1",
        "FOR UPDATE",
        "public.klasse_percentagem_bolsa_parcial",
        "P1061", "P1063", "P1064",
      ]) if (!content.includes(token)) violations.push("Tuition integrity guard missing: " + token);
      if (/(?:INSERT\s+INTO|UPDATE|DELETE\s+FROM|TRUNCATE(?:\s+TABLE)?)\s+public\.(?:pagamentos|notas|historico_anos|historico_disciplinas)\b|DISABLE\s+(?:ROW\s+LEVEL\s+SECURITY|TRIGGER)/i.test(executableSql)) {
        violations.push("Tuition migration cannot rewrite historical payments or disable security: " + path);
      }
      // Only the existing protective, read-only checks are exempted.
      sqlForFiscalScan = executableSql.replace(/\bv_bill\.fiscal_documento_id IS NOT NULL OR coalesce\(v_bill\.status_fiscal,'pending'\)<>'pending'/g, "");
    }
    if (name === "20271202030000_bolsa_integral_matricula_ssot.sql") {
      for (const token of [
        "ADD COLUMN IF NOT EXISTS bolsa_integral boolean NOT NULL DEFAULT false",
        "CREATE OR REPLACE FUNCTION public.klasse_guard_bolsa_mensalidade()",
        "CREATE OR REPLACE FUNCTION public.klasse_reconciliar_bolsa_matricula()",
        "CREATE OR REPLACE FUNCTION public.klasse_autorizar_escrita_bolsa_matricula()",
        "CREATE OR REPLACE FUNCTION public.klasse_definir_bolsa_integral(",
        "CREATE OR REPLACE FUNCTION public.gerar_mensalidades_lote(",
        "REVOKE ALL ON FUNCTION public.klasse_definir_bolsa_integral",
        "WHERE eu.escola_id = p_escola_id",
        "WHERE id=p_matricula_id AND escola_id=p_escola_id",
        "coalesce(me.valor_pago_total,0)=0",
        "me.fiscal_documento_id IS NULL",
      ]) {
        if (!content.includes(token)) {
          violations.push("Bolsa SSOT reviewed migration missing guard: " + token);
        }
      }
      sqlForFiscalScan = executableSql.replace(
        /\b(?:NEW|me|pg)\.fiscal_documento_id\s+IS\s+(?:NOT\s+)?NULL\b/gi, "");
    }
    if (FISCAL_SQL.test(sqlForFiscalScan)) {
      violations.push(`Fiscal/AGT activation marker in lifecycle migration: ${path}`);
    }
  }
  return violations;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const base = process.argv[2];
  if (!base || !/^origin\/[\w./-]+$/.test(base)) {
    console.error("Usage: node scripts/ci/guard-fiscal-scope.mjs origin/main");
    process.exit(2);
  }
  const changed = execFileSync("git", ["diff", "--name-only", "-z", `${base}...HEAD`], {
    encoding: "utf8",
  }).split("\0").filter(Boolean);
  const errors = checkFiscalAndSchemaScope(changed);
  if (errors.length) {
    console.error(errors.join("\n"));
    process.exit(1);
  }
  console.log("Fiscal/AGT/SAF-T unchanged; only explicitly audited academic migrations allowed.");
}
