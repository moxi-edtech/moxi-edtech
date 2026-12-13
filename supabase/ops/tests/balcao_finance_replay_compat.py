#!/usr/bin/env python3
"""Strict, auditable compatibility for an EMPTY disposable migration replay only.

Never invoke against a linked/remote project or on checked-in production SQL.
Each rewrite fails closed when its exact historical defect is not present.
"""
from pathlib import Path
import sys

root = Path(sys.argv[1]).resolve()
assert root.name == "migrations" and root.is_dir(), root
def once(filename: str, old: str, new: str) -> None:
    path = root / filename
    text = path.read_text()
    if text.count(old) != 1:
        raise RuntimeError(f"unexpected source (no patch applied): {filename}: {text.count(old)} matches")
    path.write_text(text.replace(old, new, 1))
    print("STAGED-COMPAT", filename)

# The 20260202011000 backfill expects aluno_id and two enum types too early.
compat = Path(__file__).with_name("balcao_full_ci_compat_aluno_id.sql")
(root / "20260202010999_ci_only_compat_aluno_id.sql").write_text(compat.read_text())

once("20260203000015_refactor_gerar_mensalidades_trigger.sql",
    "AS $$", "AS $function$")
once("20260203000024_rpc_realizar_pagamento_balcao.sql",
    "  v_lancamentos_ids uuid[] := '{}';",
    "  v_lancamento_id uuid;\n  v_lancamentos_ids uuid[] := '{}';")
# A trigger was applied in February to a table first created in November.
# Keep the function unchanged; stage delayed attachment after the table exists.
once("20260227180000_automate_archive_and_live_events.sql",
    """DROP TRIGGER IF EXISTS trg_pautas_archive_outbox ON public.pautas_oficiais;
CREATE TRIGGER trg_pautas_archive_outbox
AFTER INSERT OR UPDATE ON public.pautas_oficiais
FOR EACH ROW
EXECUTE FUNCTION public.trigger_archive_document_outbox();""",
    """-- Disposable replay only. Exact trigger is attached after the later
-- pautas_oficiais CREATE TABLE, never to a synthetic fake table.
DO $ci_archive_deferred$
BEGIN
  IF to_regclass('public.pautas_oficiais') IS NOT NULL THEN
    EXECUTE 'DROP TRIGGER IF EXISTS trg_pautas_archive_outbox ON public.pautas_oficiais';
    EXECUTE 'CREATE TRIGGER trg_pautas_archive_outbox AFTER INSERT OR UPDATE ON public.pautas_oficiais FOR EACH ROW EXECUTE FUNCTION public.trigger_archive_document_outbox()';
  END IF;
END
$ci_archive_deferred$;""")
(root / "20271231000000_ci_only_attach_pautas_archive.sql").write_text("""
-- Only a disposable runner. Fail if the real historical table was not created.
DO $ci_validate$
BEGIN
 IF to_regclass('public.pautas_oficiais') IS NULL THEN
   RAISE EXCEPTION 'CI_REPLAY_MISSING_REAL_PAUTAS_OFICIAIS_TABLE';
 END IF;
END $ci_validate$;
DROP TRIGGER IF EXISTS trg_pautas_archive_outbox ON public.pautas_oficiais;
CREATE TRIGGER trg_pautas_archive_outbox
AFTER INSERT OR UPDATE ON public.pautas_oficiais
FOR EACH ROW
EXECUTE FUNCTION public.trigger_archive_document_outbox();
""")
# March migration 17 drops numero_login while two security-invoker search
# views STILL depend on it. Migration 18 replaces those views. Preserve all
# DDL by shifting DROP to AFTER replacement; migration 19 restores the column
# (same definition used in the later IF NOT EXISTS migration) to allow later
# historical SQL to reference it. This is runner-only, never prod DDL.
once("20260310000017_drop_profiles_numero_login.sql",
    "ALTER TABLE public.profiles\n  DROP COLUMN IF EXISTS numero_login;",
    "-- CI replay: column drop moved after view replacements in next migration.")
once("20260310000018_update_search_views.sql",
    "ALTER VIEW public.vw_search_usuarios OWNER TO postgres;\n\nCOMMIT;",
    "ALTER VIEW public.vw_search_usuarios OWNER TO postgres;\n\nALTER TABLE public.profiles DROP COLUMN IF EXISTS numero_login;\n\nCOMMIT;")
once("20260310000019_fix_login_functions.sql",
    "BEGIN;\n\nDROP FUNCTION IF EXISTS public.confirmar_matricula_core(uuid);",
    "BEGIN;\n\nALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS numero_login text;\n\nDROP FUNCTION IF EXISTS public.confirmar_matricula_core(uuid);")
# Curriculum tables are first defined in November but March migrations
# directly ALTER and INSERT into them. The November DDL is idempotent and
# enables its own RLS/policies. Execute the *same* DDL earlier on an EMPTY
# disposable database, then replay its original November migration normally.
curriculum_source = (root / "20261127000000_curriculum_presets_tables.sql").read_text()
assert "CREATE TABLE IF NOT EXISTS public.curriculum_presets (" in curriculum_source
assert "CREATE TABLE IF NOT EXISTS public.curriculum_preset_subjects (" in curriculum_source
assert "ENABLE ROW LEVEL SECURITY" in curriculum_source
(root / "20260311000099_ci_only_early_curriculum_catalog.sql").write_text(curriculum_source)
print("STAGED-COMPAT 20260311000099_ci_only_early_curriculum_catalog.sql")
# Models table exists in March but its formula/regras columns arrive in
# November, before which March already backfills them. Apply exact later DDL
# (with its RLS intact) prior to the early consumer, then reapply in November.
model_source = (root / "20261121090000_modelos_avaliacao_formula_meta.sql").read_text()
assert "ADD COLUMN IF NOT EXISTS formula jsonb NOT NULL" in model_source
(root / "20260311010099_ci_only_early_modelos_avaliacao_formula.sql").write_text(model_source)
print("STAGED-COMPAT 20260311010099_ci_only_early_modelos_avaliacao_formula.sql")
# A clean schema has no curriculum catalog rows. March health subjects
# require parents first, but their real seed is dated November. Bring forward
# EXACT source seed DML; the source already uses ON CONFLICT upserts, so it
# runs again in November with normal final semantics and no fake parents.
seed_source = (root / "20261127000001_curriculum_presets_seed.sql").read_text()
assert "ON CONFLICT (id) DO UPDATE" in seed_source
assert "ON CONFLICT (preset_id, name, grade_level) DO UPDATE" in seed_source
# One *byte-identical* VALUES row occurs twice in the 1,313 original rows,
# making PostgreSQL reject an otherwise idempotent ON CONFLICT statement.
# Keep all 1,312 DISTINCT original rows. Do NOT generate/fake parents.
duplicate = "  ('esg_puniv_cej','Desenvolvimento Económico e Social','12ª Classe','ESPECIFICA',4,'core'),\n"
assert seed_source.count(duplicate) == 2, "Unexpected historical catalog change"
seed_source = seed_source.replace(duplicate, "", 1)
(root / "20260321065000_ci_only_early_curriculum_seed.sql").write_text(seed_source)
(root / "20261127000001_curriculum_presets_seed.sql").write_text(seed_source)
print("STAGED-COMPAT one byte-identical duplicate removed from the 1,313 source subject rows")
print("STAGED-COMPAT 20260321065000_ci_only_early_curriculum_seed.sql")
# March backfill/triggers refer to public.teachers, which is not created
# until November. Stage ONLY exact CREATE TABLE statements (no fake rows or
# permissive policies). Enable RLS immediately, so the early table fails
# closed. November authentic migration installs indexes/guards/policies.
teachers_source = (root / "20261128030000_create_teachers_tables.sql").read_text()
assert teachers_source.startswith("create table if not exists public.teachers (")
assert "create table if not exists public.teacher_skills (" in teachers_source
teachers_ddl = teachers_source.split("create unique index if not exists teachers_escola_profile_uidx", 1)[0]
skills_ddl = "create table if not exists public.teacher_skills (" + teachers_source.split("create table if not exists public.teacher_skills (", 1)[1].split("create unique index if not exists teacher_skills_teacher_disciplina_uidx", 1)[0]
assert teachers_ddl.rstrip().endswith(");") and skills_ddl.rstrip().endswith(");")
(root / "20260324000000_ci_only_early_teachers_tables.sql").write_text(
    teachers_ddl + "\n" + skills_ddl + "\nALTER TABLE public.teachers ENABLE ROW LEVEL SECURITY;\nALTER TABLE public.teacher_skills ENABLE ROW LEVEL SECURITY;\n"
)
print("STAGED-COMPAT 20260324000000_ci_only_early_teachers_tables.sql")
# The March admin-list function changes its RETURNS TABLE type with CREATE
# OR REPLACE, disallowed by PostgreSQL. Explicitly replace only that function
# (same exact signature, preserving the real permission checks and body).
once("20260325000001_fix_admin_list_profiles_role_cast.sql",
    "CREATE OR REPLACE FUNCTION public.admin_list_profiles(",
    "DROP FUNCTION IF EXISTS public.admin_list_profiles(text[], integer);\n\nCREATE OR REPLACE FUNCTION public.admin_list_profiles(")
# A SQL-language authorization helper in the April formação migration
# refers to a cohort table defined further down IN THE SAME FILE. Reorder
# the helper + its grant after the authentic CREATE TABLE, before RLS policies.
formacao_path = root / "20260407130000_formacao_schema_rls_foundation.sql"
formacao_sql = formacao_path.read_text()
formacao_fn_start = "CREATE OR REPLACE FUNCTION public.can_access_formacao_cohort_as_formador("
formacao_fn_end = "\n$$;\n"
assert formacao_sql.count(formacao_fn_start) == 1
start = formacao_sql.index(formacao_fn_start)
end = formacao_sql.index(formacao_fn_end, start) + len(formacao_fn_end)
helper = formacao_sql[start:end]
formacao_sql = formacao_sql[:start] + formacao_sql[end:]
grant = "GRANT EXECUTE ON FUNCTION public.can_access_formacao_cohort_as_formador(uuid, uuid) TO authenticated;\n"
assert formacao_sql.count(grant) == 1
formacao_sql = formacao_sql.replace(grant, "", 1)
anchor = "-- =========================\n-- Clientes B2B e faturação em lote\n-- ========================="
assert formacao_sql.count(anchor) == 1
formacao_sql = formacao_sql.replace(anchor, helper + "\n" + grant + "\n" + anchor, 1)
formacao_path.write_text(formacao_sql)
print("STAGED-COMPAT SQL auth helper moved after real cohort table in April migration")
# May formação 2026 migrations consume real tables whose files are dated
# April/May 2027. Stage only their exact parent CREATE TABLE statements
# from the future SQL, immediately enabling RLS with zero policies/grants.
# Source's original indexes and tenant policies apply in their normal order.
def table_ddl(filename: str, tablename: str, next_marker: str) -> str:
    source = (root / filename).read_text()
    start = f"CREATE TABLE IF NOT EXISTS public.{tablename} ("
    assert source.count(start) == 1, (filename, start)
    assert source.count(next_marker) == 1, (filename, next_marker)
    beg = source.index(start)
    end = source.index(next_marker, beg)
    ddl = source[beg:end].strip()
    assert ddl.endswith(");"), (filename, ddl[-60:])
    return ddl + f"\nALTER TABLE public.{tablename} ENABLE ROW LEVEL SECURITY;\n"

early_formacao = (
    table_ddl("20270408020000_formacao_backoffice_modules.sql", "formacao_cursos",
              "CREATE INDEX IF NOT EXISTS idx_formacao_cursos_escola_status") + "\n" +
    table_ddl("20270411030000_formacao_catalogo_curso_tabs.sql", "formacao_cohort_modulos",
              "CREATE INDEX IF NOT EXISTS idx_formacao_cohort_modulos_escola_cohort") + "\n" +
    table_ddl("20270502180000_formacao_digital_diary.sql", "formacao_aulas",
              "CREATE INDEX IF NOT EXISTS idx_formacao_aulas_escola_cohort") + "\n" +
    table_ddl("20270411010000_formacao_inscricoes_base.sql", "formacao_inscricoes",
              "CREATE INDEX IF NOT EXISTS idx_formacao_inscricoes_escola_cohort")
)
(root / "20260505000000_ci_only_early_formacao_dependencies.sql").write_text(early_formacao)
print("STAGED-COMPAT 20260505000000_ci_only_early_formacao_dependencies.sql")
# May phases change OUT parameters on same function signature: PostgreSQL
# requires DROP + CREATE (not CREATE OR REPLACE). Use the real function body.
once("20260507130000_fase_4_turma_admissao_stats.sql",
     "CREATE OR REPLACE FUNCTION get_turmas_pedagogico_stats(p_escola_id UUID)",
     "DROP FUNCTION IF EXISTS public.get_turmas_pedagogico_stats(uuid);\nCREATE OR REPLACE FUNCTION get_turmas_pedagogico_stats(p_escola_id UUID)")

# The original repo includes CONCURRENTLY in 7 historical migrations. A
# disposable Supabase CLI replay wraps statements differently from psql
# autocommit. Retain all index definitions, only drop CONCURRENTLY for the
# local throwaway database (same final index, different lock strategy).
index_counts = {
    "20260127020500_fix_p0_issues.sql": 1,
    "20260227160000_performance_critical_indexes.sql": 8,
    "20270312090000_portal_aluno_perf_indexes.sql": 5,
    "20270603113000_secretaria_alunos_search_indexed.sql": 2,
    "20270603114000_secretaria_alunos_search_generated_vector.sql": 2,
    "20270714103000_global_search_fast_path_indexes.sql": 29,
    "20270826126000_academic_carryovers_fk_indexes.sql": 1,
}
for name, count in index_counts.items():
    path = root / name
    sql = path.read_text()
    assert sql.count("CREATE INDEX CONCURRENTLY") == count, name
    path.write_text(sql.replace("CREATE INDEX CONCURRENTLY", "CREATE INDEX"))
    print("STAGED-COMPAT disposable index lock strategy", name, count)
# Temporal cockpit in May reads the actual Angolan MED calendar table;
# November's original schema is dated 20270509. Stage its exact enum+table
# and force RLS on immediately, without relaxing policies or fake rows.
calendar_source = (root / "20270509000000_calendario_eventos_med_686_25.sql").read_text()
assert "CREATE TABLE IF NOT EXISTS public.calendario_eventos (" in calendar_source
assert calendar_source.count("-- RLS") == 1
calendar_ddl = calendar_source.split("-- RLS", 1)[0]
(root / "20260509190000_ci_only_early_med_calendar.sql").write_text(
    calendar_ddl + "\nALTER TABLE public.calendario_eventos ENABLE ROW LEVEL SECURITY;\n"
)
print("STAGED-COMPAT 20260509190000_ci_only_early_med_calendar.sql")
# May materialized grade/boletim query already selects December's model
# exception fields. Stage the two exact ADD COLUMN definitions before the
# actual May view. No FKs or authorization changes are skipped.
model_cascade_source = (root / "20261205000012_add_modelo_avaliacao_cascade.sql").read_text()
for snippet in (
    "ALTER TABLE public.modelos_avaliacao\n  ADD COLUMN IF NOT EXISTS curso_id uuid;",
    "ALTER TABLE public.curso_matriz\n  ADD COLUMN IF NOT EXISTS modelo_excecao_id uuid;",
):
    assert model_cascade_source.count(snippet) == 1
(root / "20260528122900_ci_only_early_modelo_cascade_columns.sql").write_text(
    "ALTER TABLE public.modelos_avaliacao ADD COLUMN IF NOT EXISTS curso_id uuid;\n"
    "ALTER TABLE public.curso_matriz ADD COLUMN IF NOT EXISTS modelo_excecao_id uuid;\n"
    "ALTER TABLE public.notas ADD COLUMN IF NOT EXISTS is_isento boolean DEFAULT false;\n"
)
notas_later = (root / "20261201123000_isencao_notas_e_reabertura_pauta_auditada.sql").read_text()
assert "ADD COLUMN IF NOT EXISTS is_isento boolean DEFAULT false" in notas_later
# The same May boletim MV already calls the immutable December grade formula
# RPC. Copy its exact immutable PL/pgSQL implementation early, then replay the
# original later; no formula logic, fiscal state or permissions are changed.
formula_source = (root / "20261205000010_calcular_media_trimestral.sql").read_text()
assert formula_source.startswith("CREATE OR REPLACE FUNCTION public.calcular_media_trimestral(")
assert "LANGUAGE plpgsql\nIMMUTABLE" in formula_source
with (root / "20260528122900_ci_only_early_modelo_cascade_columns.sql").open("a") as out:
    out.write("\n" + formula_source)
print("STAGED-COMPAT early real calcular_media_trimestral formula")
print("STAGED-COMPAT 20260528122900_ci_only_early_modelo_cascade_columns.sql")
# The connected production schema exposes ai_school_settings but NO
# checked-in migration creates it. Recover exact production metadata, never
# student rows, as a fixture-only prerequisite; the original SELECT RLS policy
# is still applied by the June migration and must be checked in final schema.
ai_settings_metadata = Path(__file__).with_name("balcao_full_ci_restore_ai_school_settings.sql").read_text()
assert "ALTER TABLE public.ai_school_settings ENABLE ROW LEVEL SECURITY" in ai_settings_metadata
assert "CREATE POLICY ai_school_settings_update" in ai_settings_metadata
assert "CREATE OR REPLACE FUNCTION public.can_use_klasse_ai" in ai_settings_metadata
(root / "20260626152000_ci_only_metadata_ai_school_settings.sql").write_text(ai_settings_metadata)
print("STAGED-COMPAT 20260626152000_ci_only_metadata_ai_school_settings.sql (production READ-ONLY metadata)")
# July onboarding functions compile against tables the repo creates only in
# Dec 2026 and June 2027. Stage ONLY the original CREATE TABLE DDL with
# immediate RLS and no policies until the original migration is replayed.
early_onboarding = (
    table_ddl("20261201180000_create_onboarding_requests.sql", "onboarding_requests",
              "-- ── 2. Trigger") + "\n" +
    table_ddl("20270621150000_create_onboarding_crm_architecture.sql", "onboarding_steps",
              "-- 3. Create onboarding_uploads table") + "\n" +
    table_ddl("20270621150000_create_onboarding_crm_architecture.sql", "onboarding_uploads",
              "-- 4. Enable Row Level Security (RLS)")
)
(root / "20260701114500_ci_only_early_onboarding_tables.sql").write_text(early_onboarding)
print("STAGED-COMPAT 20260701114500_ci_only_early_onboarding_tables.sql")
# July partner/CRM RPCs reference four real tables added only in June 2027.
# Stage their original DDL with RLS enabled and no bypass/placeholder policy.
# Stage original foreign keys from 2027 as well, not schema-weakening columns.
crm_stage = (
    table_ddl("20270621183000_create_afiliado_membros.sql", "afiliado_membros",
              "CREATE INDEX IF NOT EXISTS ix_afiliado_membros_afiliado_id\n  ON") + "\n" +
    table_ddl("20270623140000_create_crm_pre_sales_pipeline.sql", "crm_leads",
              "-- Index for fast queries") + "\n" +
    table_ddl("20270630143000_partner_tasks_and_commercial_proposals.sql", "partner_tasks",
              "CREATE INDEX IF NOT EXISTS idx_partner_tasks_afiliado_status_due") + "\n" +
    table_ddl("20270630143000_partner_tasks_and_commercial_proposals.sql", "crm_commercial_proposals",
              "CREATE UNIQUE INDEX IF NOT EXISTS ux_crm_commercial_proposals_crm_lead")
)
crm_real_fk_sources = {
    "20270628120000_crm_lead_to_onboarding_conversion.sql": [
        "ALTER TABLE public.onboarding_requests\n  ADD COLUMN IF NOT EXISTS crm_lead_id uuid REFERENCES public.crm_leads(id) ON DELETE SET NULL;",
        "ALTER TABLE public.crm_leads\n  ADD COLUMN IF NOT EXISTS onboarding_request_id uuid REFERENCES public.onboarding_requests(id) ON DELETE SET NULL,\n  ADD COLUMN IF NOT EXISTS converted_at timestamptz,\n  ADD COLUMN IF NOT EXISTS converted_by_membro_id uuid REFERENCES public.afiliado_membros(id) ON DELETE SET NULL;",
    ],
    "20270629103000_crm_lead_responsavel_membro.sql": [
        "ALTER TABLE public.crm_leads\n  ADD COLUMN IF NOT EXISTS responsavel_membro_id uuid REFERENCES public.afiliado_membros(id) ON DELETE SET NULL;",
    ],
}
for source_name, statements in crm_real_fk_sources.items():
    source_sql = (root / source_name).read_text()
    for statement in statements:
        assert source_sql.count(statement) == 1, (source_name, statement)
        crm_stage += "\n" + statement + "\n"
(root / "20260702113000_ci_only_early_crm_tables.sql").write_text(crm_stage)
print("STAGED-COMPAT 20260702113000_ci_only_early_crm_tables.sql")
# The 20260718 security hardening references 19 views and 8 tables that
# do not all exist until multiple migrations in 2027. To preserve the EXACT
# original ALTER VIEW, REVOKE, RLS and CREATE POLICY expressions, defer the
# entire security transaction until the last original migration. This is a
# temporary, isolated replay DB; integrated tests start ONLY after the
# deferred original hardening succeeds. No object/policy is fabricated.
security_source = root / "20260718123000_security_invoker_and_public_rls_hardening.sql"
security_sql = security_source.read_text()
assert security_sql.startswith("BEGIN;\n") and security_sql.rstrip().endswith("COMMIT;")
assert security_sql.count("ALTER VIEW public.") == 19
assert security_sql.count("ENABLE ROW LEVEL SECURITY;") == 8
(root / "20271231000001_ci_only_deferred_original_security_hardening.sql").write_text(security_sql)
security_source.write_text("BEGIN;\n-- REPLAY-ONLY: exact hardening SQL at 20271231000001 after all its dependencies.\nCOMMIT;\n")
print("STAGED-COMPAT deferred unmodified original security hardening after its 2027 dependencies")
# The July RPC linter rewrites two onboarding provisioning functions that
# do not exist until June 2027. Defer the EXACT linter transaction: no SQL
# fragments or application permissions changed. All final RPCs are validated
# in the fully migrated DB before any financial fixture is executed.
lint_path = root / "20260718125000_fix_active_rpc_lint_batch_2.sql"
lint_sql = lint_path.read_text()
assert lint_sql.startswith("BEGIN;\n") and lint_sql.rstrip().endswith("COMMIT;")
assert "public.create_and_provision_escola_from_onboarding" in lint_sql
assert "public.provisionar_escola_from_onboarding" in lint_sql
(root / "20271231000002_ci_only_deferred_original_rpc_lint.sql").write_text(lint_sql)
lint_path.write_text("BEGIN;\n-- REPLAY-ONLY: original RPC linter deferred until provisioning RPCs exist.\nCOMMIT;\n")
# A separate July revert of that very same linter likewise targets the
# not-yet-defined provisioning function. Its original ordering relative to
# the first linter is preserved: run the exact forward then the exact revert.
revert_path = root / "20260718125100_revert_failed_rpc_lint_batch_2.sql"
revert_sql = revert_path.read_text()
assert revert_sql.startswith("BEGIN;\n") and revert_sql.rstrip().endswith("COMMIT;")
assert "public.provisionar_escola_from_onboarding" in revert_sql
(root / "20271231000003_ci_only_deferred_original_rpc_lint_revert.sql").write_text(revert_sql)
revert_path.write_text("BEGIN;\n-- REPLAY-ONLY: original RPC lint rollback runs after its 2027 provisioning RPC.\nCOMMIT;\n")
print("STAGED-COMPAT deferred exact original RPC lint revert after forward")
print("STAGED-COMPAT deferred original provisioning RPC linter until dependencies exist")
# A June partner audit RPC already implemented the intended UUID replacement
# for some functions that July's named-function linter tries again. Require
# EITHER the exact old fragment to migrate, OR the exact new fragment already
# applied. Do not skip unexpected function text or weaken any guard.
partner_lint = root / "20260718135000_fix_partner_audit_user_uuid.sql"
partner_sql = partner_lint.read_text()
old_check = """  IF strpos(v_definition, p_old) = 0 THEN
    RAISE EXCEPTION 'Expected fragment not found in public.%', p_name;
  END IF;"""
new_check = """  IF strpos(v_definition, p_old) = 0 THEN
    IF strpos(v_definition, p_new) > 0 THEN
      RETURN; -- Already replaced by earlier authentic partner migration.
    END IF;
    RAISE EXCEPTION 'Neither original nor corrected fragment found in public.%', p_name;
  END IF;"""
assert partner_sql.count(old_check) == 1
partner_lint.write_text(partner_sql.replace(old_check,new_check,1))
# Several referenced partner functions do not exist until June/July 2027.
# Apply the source's exact intended audit fix only after all five functions
# were actually created; retain the fail-closed old/new fragment guard.
(root / "20271231000004_ci_only_deferred_partner_audit_uuid.sql").write_text(partner_lint.read_text())
partner_lint.write_text("BEGIN;\n-- CI replay: partner audit linter delayed until all real RPCs exist.\nCOMMIT;\n")
print("STAGED-COMPAT deferred strict original UUID audit helper until all partner RPCs exist")
print("STAGED-COMPAT July partner linter rejects unexpected fragments but accepts already-correct target")
# August 2026 school calendar offering scoping references 2027's original
# MED template header/details tables. Copy exact CREATE TABLE only, fail
# closed under RLS pending the original later creation/grants/seeds.
calendar_template_src = (root / "20270509000004_create_calendario_templates.sql").read_text()
assert calendar_template_src.count("-- 1. Table for Template Headers") == 1
assert calendar_template_src.count("-- 2. Table for Template Details (Periods and Events)") == 1
assert calendar_template_src.count("-- 3. Grant access") == 1
first_template_table = calendar_template_src.split("-- 1. Table for Template Headers",1)[1].split("-- 2. Table for Template Details (Periods and Events)",1)[0].strip()
second_template_table = calendar_template_src.split("-- 2. Table for Template Details (Periods and Events)",1)[1].split("-- 3. Grant access",1)[0].strip()
assert first_template_table.startswith("CREATE TABLE IF NOT EXISTS public.calendario_templates (") and first_template_table.endswith(");")
assert second_template_table.startswith("CREATE TABLE IF NOT EXISTS public.calendario_template_items (") and second_template_table.endswith(");")
(root / "20260804115500_ci_only_early_calendar_templates.sql").write_text(
    first_template_table + "\n" + second_template_table + "\n"
    "ALTER TABLE public.calendario_templates ENABLE ROW LEVEL SECURITY;\n"
    "ALTER TABLE public.calendario_template_items ENABLE ROW LEVEL SECURITY;\n"
)
print("STAGED-COMPAT original MED template tables, strict RLS, no fake rows")
# The very next August 2026 offering-to-calendar mapping already reads
# 2027's exact MED editorial columns, enums, checks and updated_at trigger.
# Stage the ORIGINAL additive, idempotent migration, then replay it in 2027.
calendar_evolution = (root / "20270803100000_evolve_calendario_template_model.sql").read_text()
assert calendar_evolution.startswith("-- Evolve the academic-calendar model")
assert "ADD COLUMN IF NOT EXISTS estado text NOT NULL DEFAULT 'PUBLICADO'" in calendar_evolution
assert "CREATE TRIGGER trg_set_updated_at_calendario_templates" in calendar_evolution
(root / "20260805005000_ci_only_early_calendar_template_evolution.sql").write_text(calendar_evolution)
print("STAGED-COMPAT 20260805005000_ci_only_early_calendar_template_evolution.sql")
# The August 2026 retroactive re-enrollment link backfill reads December's
# origem_transicao_matricula_id field. Replay the complete original additive
# columns/FK migration early; it is idempotent when replayed in December.
transition_ddl = (root / "20261201090001_matriculas_gradeengine_transicao_hardening.sql").read_text()
assert "ADD COLUMN IF NOT EXISTS origem_transicao_matricula_id uuid NULL;" in transition_ddl
assert "FOREIGN KEY (origem_transicao_matricula_id)" in transition_ddl
(root / "20260807193000_ci_only_early_matricula_transition_ddl.sql").write_text(transition_ddl)
print("STAGED-COMPAT original matrícula transition fields and FK before August backfill")
# August legacy imported transcript migration requires the real 2027
# historico_transitado_anos and child notes tables. Stage exact DDL with RLS
# enabled (no permissive policies); later original migration applies policies.
transcript_source = (root / "20270618100000_historico_transitado_foundation.sql").read_text()
assert transcript_source.count("CREATE TABLE IF NOT EXISTS public.historico_transitado_anos (") == 1
assert transcript_source.count("CREATE TABLE IF NOT EXISTS public.historico_transitado_notas (") == 1
assert transcript_source.count("CREATE INDEX IF NOT EXISTS idx_historico_transitado_anos_escola_aluno") == 1
t_start = transcript_source.index("CREATE TABLE IF NOT EXISTS public.historico_transitado_anos (")
t_end = transcript_source.index("CREATE INDEX IF NOT EXISTS idx_historico_transitado_anos_escola_aluno",t_start)
tables = transcript_source[t_start:t_end]
assert tables.rstrip().endswith(");")
(root / "20260810115500_ci_only_early_imported_transcript_tables.sql").write_text(
    tables + "\nALTER TABLE public.historico_transitado_anos ENABLE ROW LEVEL SECURITY;\n"
    "ALTER TABLE public.historico_transitado_notas ENABLE ROW LEVEL SECURITY;\n")
print("STAGED-COMPAT original 2027 imported transcript tables before August backfill")
# August 2026 guardian-access policies target 2027 achievement/catalogue and
# family journal tables. Preserve the original three table definitions,
# enable RLS immediately. The August guardian policies and 2027 student
# policies then apply unchanged; no policy/permission bypass.
learning_source = (root / "20270812170000_learning_platform_contracts.sql").read_text()
learning_starts = [
    "CREATE TABLE IF NOT EXISTS public.conquistas_catalogo (",
    "CREATE TABLE IF NOT EXISTS public.aluno_conquistas (",
    "CREATE TABLE IF NOT EXISTS public.diario_familiar_entries (",
]
learning_ends = [
    "CREATE TABLE IF NOT EXISTS public.aluno_conquistas (",
    "CREATE INDEX IF NOT EXISTS idx_aluno_conquistas_student",
    "CREATE INDEX IF NOT EXISTS idx_diario_familiar_student_date",
]
learning_tables = []
for begin, end in zip(learning_starts, learning_ends):
    assert learning_source.count(begin) == 1 and learning_source.count(end) == 1
    part = learning_source[learning_source.index(begin):learning_source.index(end,learning_source.index(begin))].strip()
    assert part.endswith(");"),begin
    learning_tables.append(part)
(root / "20260812125000_ci_only_early_learning_visibility_tables.sql").write_text(
    "\n".join(learning_tables) + "\n" +
    "\n".join("ALTER TABLE public." + table + " ENABLE ROW LEVEL SECURITY;" for table in
              ["conquistas_catalogo", "aluno_conquistas", "diario_familiar_entries"]) + "\n")
print("STAGED-COMPAT 20260812125000_ci_only_early_learning_visibility_tables.sql")

# The August service-payment SELECT policy calls June 2027's actual student
# access helper. Copy only the authentic function and its exact restrictive
# ACL, not the later replacement policies. Guardian tables already exist
# from 20260315000003; the original June migration still runs unchanged.
guardian_source = (root / "20270616140000_fix_servico_pedidos_portal_rls_recursion.sql").read_text()
guardian_start = "CREATE OR REPLACE FUNCTION public.portal_user_can_access_aluno(p_aluno_id uuid)"
guardian_end = "DROP POLICY IF EXISTS "
assert guardian_source.count(guardian_start) == 1
guardian_helper = guardian_source[guardian_source.index(guardian_start):guardian_source.index(guardian_end)].strip()
assert "SECURITY DEFINER" in guardian_helper
assert "REVOKE ALL ON FUNCTION public.portal_user_can_access_aluno(uuid) FROM PUBLIC;" in guardian_helper
assert "GRANT EXECUTE ON FUNCTION public.portal_user_can_access_aluno(uuid) TO authenticated;" in guardian_helper
assert guardian_helper.endswith("GRANT EXECUTE ON FUNCTION public.portal_user_can_access_aluno(uuid) TO service_role;")
guardian_target = root / "20260812140000_ci_only_early_guardian_access_helper.sql"
assert not any(root.glob("20260812140000_*.sql")), "Unexpected migration version collision"
guardian_target.write_text(guardian_helper + "\n")
print("STAGED-COMPAT original guardian access helper and ACL before August payment policy")

# The August 2026 lesson-plan linkage precedes the real August 2027
# activities table. Stage exactly that parent table, closed under RLS.
# The original learning migration creates its policies and other tables later.
activities_source = (root / "20270812160000_learning_activities_backend.sql").read_text()
activities_start = "CREATE TABLE IF NOT EXISTS public.atividades_pedagogicas ("
activities_end = "CREATE INDEX IF NOT EXISTS idx_atividades_pedagogicas_turma_status"
assert activities_source.count(activities_start) == 1 and activities_source.count(activities_end) == 1
activities_ddl = activities_source[activities_source.index(activities_start):activities_source.index(activities_end)].strip()
assert activities_ddl.endswith(");")
assert "ALTER TABLE public.atividades_pedagogicas ENABLE ROW LEVEL SECURITY;" in activities_source
assert not any(root.glob("20260813135900_*.sql")), "Unexpected migration version collision"
(root / "20260813135900_ci_only_early_learning_activities_table.sql").write_text(
    activities_ddl + "\nALTER TABLE public.atividades_pedagogicas ENABLE ROW LEVEL SECURITY;\n"
)
print("STAGED-COMPAT original activities table before lesson-plan linkage, RLS enabled")

# The academic regime migration updates a legacy column which is present in
# production but absent at this point in the checked-in history.
# Verified against production information_schema (metadata only):
# public.turmas.is_classe_exame boolean NOT NULL DEFAULT false.
# Restore only that prerequisite on the empty disposable database. The
# original resolver still computes the column and executes its contract tests.
assert not any(root.glob("20260815135900_*.sql")), "Unexpected migration version collision"
(root / "20260815135900_ci_only_legacy_exam_class_column.sql").write_text(
    "ALTER TABLE public.turmas ADD COLUMN IF NOT EXISTS is_classe_exame boolean NOT NULL DEFAULT false;\n"
)
print("STAGED-COMPAT restore verified legacy exam-class column before academic regime resolver")



print("STAGED-COMPAT 20271231000000_ci_only_attach_pautas_archive.sql")

# Supabase migration tracking uses version as PRIMARY KEY. Six pairs in the
# original repository share the same 14-digit version. Preserve both distinct
# forward SQL bodies by shifting the SECOND filename by one second, without
# touching content. The .rollback.sql artifact is NOT a forward migration:
# applying it would knowingly undo the adjacent forward script.
version_collisions = {
    "20260520004000_create_marketing_assets.sql": "20260520004001_create_marketing_assets.sql",
    "20260821120000_portal_rematricula_transacao_consolidada.sql": "20260821120001_portal_rematricula_transacao_consolidada.sql",
    "20260827170000_fix_assignment_disciplina_ambiguity.sql": "20260827170001_fix_assignment_disciplina_ambiguity.sql",
    "20261215012000_fix_matriculas_numero_constraint_status_aliases.sql": "20261215012001_fix_matriculas_numero_constraint_status_aliases.sql",
    "20261218100000_seed_default_raa_policy.sql": "20261218100001_seed_default_raa_policy.sql",
}
import hashlib
import json
manifest = []
for original, renamed in version_collisions.items():
    src = root / original
    target = root / renamed
    if not src.exists() and target.is_file():
        digest = hashlib.sha256(target.read_bytes()).hexdigest()
        manifest.append({"original": original, "staged": renamed, "reason": "already-canonical", "sha256": digest})
        print("STAGED-COMPAT already canonical", renamed)
        continue
    legacy = root.parent / "ops" / "legacy" / original
    if original == "20261215012000_fix_matriculas_numero_constraint_status_aliases.sql" and not src.exists() and not target.exists() and legacy.is_file():
        manifest.append({"original": original, "staged": None, "reason": "already-archived-by-repository", "sha256": hashlib.sha256(legacy.read_bytes()).hexdigest()})
        print("STAGED-COMPAT already archived", original)
        continue
    if not src.is_file() or target.exists():
        raise RuntimeError(f"unexpected migration version collision: {original} -> {renamed}")
    digest = hashlib.sha256(src.read_bytes()).hexdigest()
    src.rename(target)
    assert hashlib.sha256(target.read_bytes()).hexdigest() == digest
    manifest.append({"original": original, "staged": renamed, "sha256": digest})
    print("STAGED-COMPAT version-only rename", original, "=>", renamed)
rollback = root / "20260924010000_fix_gerar_mensalidades_preco_zero.rollback.sql"
forward = root / "20260924010000_fix_gerar_mensalidades_preco_zero.sql"
archived_rollback = root.parent / "ops" / "rollback" / rollback.name
assert forward.is_file() and (rollback.is_file() != archived_rollback.is_file()), "unexpected rollback/forward pair"
rollback_digest = hashlib.sha256((rollback if rollback.is_file() else archived_rollback).read_bytes()).hexdigest()
if rollback.is_file():
    rollback.unlink()
manifest.append({"original": rollback.name, "staged": None, "reason": "rollback-not-forward", "sha256": rollback_digest})
print("STAGED-COMPAT excluded explicit rollback artifact", rollback.name)
# September 2026 hotfixes were written for psql against a particular live
# school, not the SQL-only CLI on an empty database. Preserve the exact
# function bodies and schema assertions. Do not fabricate historical payments
# or weaken a production assertion: exclude the live-data-only probes solely
# from the disposable staged copies, after checking the original byte hashes.
def stage_september_hotfix(filename, expected_sha, kind):
    path = root / filename
    original = path.read_bytes()
    if hashlib.sha256(original).hexdigest() != expected_sha:
        raise RuntimeError(f"historical hotfix changed; review CI compatibility: {filename}")
    sql = original.decode("utf-8")
    lines = sql.splitlines(keepends=True)
    directives = [line for line in lines if line.startswith("\\")]
    expected_count = 3 if kind == "ledger" else 1
    assert len(directives) == expected_count
    assert all(line.startswith(("\\set ON_ERROR_STOP on", "\\echo ")) for line in directives)
    sql = "".join(line for line in lines if not line.startswith("\\"))
    # Never execute production-specific assertions or writes against a populated
    # copy of the original school's database. No test data or identities are imported.
    guard = """DO $ci_empty_hotfix$
BEGIN
  IF EXISTS (SELECT 1 FROM public.escolas WHERE id='f406f5a7-a077-431c-b118-297224925726')
     OR EXISTS (SELECT 1 FROM public.mensalidades WHERE id IN (
       '701f821d-555e-459f-9d78-70ac050ba726',
       'e5326df5-ad49-407e-9bc2-2453afab7458',
       '99e4827a-747f-4ed2-b9a8-00df21a8dc4b')) THEN
    RAISE EXCEPTION 'CI_REPLAY_REQUIRES_EMPTY_HISTORICAL_SCHOOL';
  END IF;
END $ci_empty_hotfix$;
"""
    if kind == "ledger":
        # Keep backup-table DDL (empty in CI), exact function, and all
        # conservation checks. No historical row may be changed.
        anchor = "CREATE TABLE IF NOT EXISTS public._bk_20260924_mensalidades_caroline AS"
        assert sql.count(anchor) == 1
        sql = sql.replace(anchor, guard + "\n" + anchor, 1)
        for old, new in (
            ("IF n <> 2 THEN RAISE EXCEPTION", "IF n <> 0 THEN RAISE EXCEPTION"),
            ("(SELECT n_pago FROM _verif_20260924) + 2", "(SELECT n_pago FROM _verif_20260924)"),
            ("(SELECT n_pendente FROM _verif_20260924) - 2", "(SELECT n_pendente FROM _verif_20260924)"),
            ("o número de mensalidades pagas não subiu exatamente 2", "CI: unexpected paid-row mutation"),
            ("o número de mensalidades pendentes não desceu exatamente 2", "CI: unexpected pending-row mutation"),
            ("só % de 2 mensalidades viraram", "CI: unexpected historical rows (%)"),
        ):
            assert sql.count(old) == 1, (filename, old)
            sql = sql.replace(old, new, 1)
        start_marker = "-- ------------------------------------------------------ TESTE DE COMPORTAMENTO"
        assert sql.count(start_marker) == 1
        start = sql.index(start_marker)
        end = sql.index("\nCOMMIT;", start)
        sql = sql[:start] + "-- CI only: historical payment probe requires real records; not executed.\n" + sql[end:]
    else:
        anchor = "BEGIN;\n\nCREATE OR REPLACE FUNCTION"
        assert sql.count(anchor) == 1
        sql = sql.replace(anchor, "BEGIN;\n\n" + guard + "\nCREATE OR REPLACE FUNCTION", 1)
        start_marker = "  -- --------------------------------- PROVA A: turma sem preco nao gera nada --"
        end_marker = "  SELECT count(*), COALESCE(sum(valor_pago_total), 0) INTO n_depois, v_depois"
        assert sql.count(start_marker) == 1 and sql.count(end_marker) == 1
        start = sql.index(start_marker)
        end = sql.index(end_marker, start)
        sql = sql[:start] + "  -- CI only: live-school probes A/B require historical enrolments; not executed.\n" + sql[end:]
        sql = sql.replace("guarda de preco activa, provas A e B conformes, mensalidades intactas", "CI: guarda de preco activa, mensalidades intactas")
    # The deployed business logic must remain byte-for-byte equivalent.
    def function_definition(text):
        start = text.index("CREATE OR REPLACE FUNCTION public.")
        end = text.index("\n$function$;", start) + len("\n$function$;")
        return text[start:end]
    assert function_definition(sql) == function_definition(original.decode("utf-8"))
    path.write_text(sql)
    manifest.append({"original": filename, "staged": filename,
                     "reason": "psql directives and live-data probes on empty CI only",
                     "sha256": expected_sha, "staged_sha256": hashlib.sha256(path.read_bytes()).hexdigest()})
    print("STAGED-COMPAT historical hotfix, exact function preserved", filename)

stage_september_hotfix("20260924000000_fix_registrar_pagamento_ledger_pago.sql",
                      "a945e4ddf154794ede2113afa89826de1dd5a3fbfd79f22e50cec18f2dd409f6", "ledger")
stage_september_hotfix("20260924010000_fix_gerar_mensalidades_preco_zero.sql",
                      "73fa338127b46a0682583b6e1178be9e7cf217bb20e69920561a7dcb9d38788a", "zero-price")

# October's original SQL uses a two-character ESCAPE string with standard
# conforming strings. Match the intended literal prefix/suffix directly in
# disposable replay; no historical migration, audit predicate or trigger is skipped.
audit_name = "20261006205358_standardize_updated_by_and_full_audit_history.sql"
audit_path = root / audit_name
audit_original = audit_path.read_bytes()
audit_sha = "76ef094ef96360d5235c0327a2dff0c275128419f3669c783787e4824ac9753b"
assert hashlib.sha256(audit_original).hexdigest() == audit_sha, audit_name
audit_sql = audit_original.decode("utf-8")
for old, new in (
    (r"c.relname not like '\\_bk\\_%' escape '\\'", "left(c.relname, 4) <> '_bk_'"),
    (r"c.relname not like '%\\_archive' escape '\\'", "right(c.relname, 8) <> '_archive'"),
    (r"c.relname not like '%\\_audit' escape '\\'", "right(c.relname, 6) <> '_audit'"),
):
    assert audit_sql.count(old) == 1, (audit_name, old)
    audit_sql = audit_sql.replace(old, new, 1)
audit_path.write_text(audit_sql)
manifest.append({"original": audit_name, "staged": audit_name,
                 "reason": "literal audit table prefix/suffix matching; disposable PG replay only",
                 "sha256": audit_sha, "staged_sha256": hashlib.sha256(audit_path.read_bytes()).hexdigest()})
print("STAGED-COMPAT exact audit exclusion predicate", audit_name)

# November hotfix used the old login column/OUT name; March had already
# established numero_processo_login. Keep the role cast and every predicate.
# The installed successor also uses this exact OUT name; no DROP/CASCADE,
# ACL change or edit to the published migration.
profile_name = "20261128020002_fix_tenant_profiles_by_ids_role_cast.sql"
profile_path = root / profile_name
profile_original = profile_path.read_bytes()
profile_sha = "26bcd404734d8308f13a12cd5464e1568938b05e9d2bf186676a8f46f184251f"
assert hashlib.sha256(profile_original).hexdigest() == profile_sha
profile_sql = profile_original.decode("utf-8")
assert profile_sql.count("numero_login") == 2
profile_sql = profile_sql.replace("numero_login", "numero_processo_login")
profile_path.write_text(profile_sql)
manifest.append({"original": profile_name, "staged": profile_name,
                 "reason": "preserve March OUT name and canonical login column on disposable replay only",
                 "sha256": profile_sha, "staged_sha256": hashlib.sha256(profile_path.read_bytes()).hexdigest()})
print("STAGED-COMPAT canonical profile RPC OUT name", profile_name)

# The November sync file explicitly requires the later publication and
# workload guards. In a fresh CI reconstruction only, stage its exact bytes
# immediately after both prerequisites and before the January pair-integrity
# migration. Do not rewrite the SQL, disable the prerequisite assertion, or
# modify the published migration ledger.
sync_name = "20261130181901_teacher_timetable_sync.sql"
sync_path = root / sync_name
sync_target = root / "20271204034100_ci_only_teacher_timetable_sync.sql"
sync_hash = "50e1d1f3eb0c9ee211fab2096763f37d8267f845646a3a497dfee87e13003742"
assert hashlib.sha256(sync_path.read_bytes()).hexdigest() == sync_hash
assert not sync_target.exists()
for dependency in ("20261216010000_horario_versoes_publish_atomic.sql",
                   "20271204031100_horarios_publication_guard.sql",
                   "20271204034000_teacher_workload_docencia.sql"):
    assert (root / dependency).is_file() and dependency < sync_target.name
assert sync_target.name < "20280106000000_teacher_assignment_pair_integrity.sql"
sync_path.rename(sync_target)
assert hashlib.sha256(sync_target.read_bytes()).hexdigest() == sync_hash
manifest.append({"original": sync_name, "staged": sync_target.name,
                 "reason": "exact sync contract after declared prerequisites; disposable CI only",
                 "sha256": sync_hash, "staged_sha256": sync_hash})
print("STAGED-COMPAT exact timetable synchronization after prerequisite guards", sync_target.name)

# The November publication integrity contract has no defaults on the six-arg
# wrapper. Its installed predecessor is May's exact overload-ambiguity fix,
# which drops/recreates that wrapper without defaults. Replay the original
# integrity SQL after that prerequisite (and after December auto-assessments),
# so older wrappers cannot overwrite the guarded entry point afterwards.
# No SQL bytes, guards, grants or checked-in migration names are changed.
publish_name = "20261130181918_curriculum_publication_integrity.sql"
publish_path = root / publish_name
publish_target = root / "20270513115600_ci_only_curriculum_publication_integrity.sql"
publish_hash = "8c1491d712d3202113eeebb351924c86ccb17f599b715276157ed0eb04d13c4b"
overload_path = root / "20270513114000_fix_curriculo_publish_overload_ambiguity.sql"
assert hashlib.sha256(publish_path.read_bytes()).hexdigest() == publish_hash
assert hashlib.sha256(overload_path.read_bytes()).hexdigest() == "d0ca11d0ca3f2559d90e53ecf585c0cba8d87a846bf65ba76a5596712225b21f"
assert not publish_target.exists()
for prerequisite in ("20261201090000_curriculo_publish_auto_avaliacoes.sql",
                     "20261202000000_curriculo_publish_legacy_roles.sql",
                     overload_path.name,
                     "20270513115500_curriculo_install_orchestrated_publish_v6.sql"):
    assert (root / prerequisite).is_file() and prerequisite < publish_target.name
publish_path.rename(publish_target)
assert hashlib.sha256(publish_target.read_bytes()).hexdigest() == publish_hash
manifest.append({"original": publish_name, "staged": publish_target.name,
                 "reason": "exact curriculum publication guard after overload fix; disposable CI only",
                 "sha256": publish_hash, "staged_sha256": publish_hash})
print("STAGED-COMPAT exact curriculum publication contract after overload fix", publish_target.name)

# The initial schema intentionally creates matricula status WITH NO DATA.
# Live databases have already run refresh jobs. A fresh, seedless runner
# must populate the real relation BEFORE the December KPI rebuild reads it.
# Keep the exact source and consumer SQL, and use only a non-concurrent
# first refresh (PostgreSQL disallows CONCURRENTLY on an unpopulated MV).
status_source = root / "20260127020139_remote_schema.sql"
status_consumer = root / "20261201210000_update_financeiro_kpis_realistic.sql"
status_init = root / "20261201205959_ci_only_init_secretaria_matriculas_status.sql"
consumer_hash = "a770d1706d672167a00e694776d930bb50ede9fbd4d8b88f74b75143e6a86c97"
# Earlier staging steps can modify the baseline snapshot, so validate the
# exact MV definition as well as the unchanged consumer.
status_definition = """CREATE MATERIALIZED VIEW "internal"."mv_secretaria_matriculas_status" AS
 SELECT "escola_id",
    "lower"(COALESCE("status", 'indefinido'::"text")) AS "status",
    ("count"(*))::integer AS "total"
   FROM "public"."matriculas"
  GROUP BY "escola_id", ("lower"(COALESCE("status", 'indefinido'::"text")))
  WITH NO DATA;"""
assert status_source.read_text().count(status_definition) == 1
assert hashlib.sha256(status_consumer.read_bytes()).hexdigest() == consumer_hash
assert not status_init.exists() and status_source.name < status_init.name < status_consumer.name
status_init.write_text("""DO $ci_status$
BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_matviews WHERE schemaname='internal' AND matviewname='mv_secretaria_matriculas_status') THEN
  RAISE EXCEPTION 'CI_SECRETARIA_STATUS_MISSING';
 END IF;
END $ci_status$;
REFRESH MATERIALIZED VIEW internal.mv_secretaria_matriculas_status;
""")
manifest.append({"original": status_source.name, "staged": status_init.name,
                 "reason": "populate real status MV before KPI consumer; disposable CI only",
                 "source_definition_sha256": hashlib.sha256(status_definition.encode()).hexdigest(),
                 "consumer_sha256": consumer_hash,
                 "staged_sha256": hashlib.sha256(status_init.read_bytes()).hexdigest()})
print("STAGED-COMPAT populate secretaria status before KPI rebuild", status_init.name)

manifest_path = root.parent / "balcao_replay_manifest.json"
manifest_path.write_text(json.dumps({"renames_and_exclusions": manifest}, indent=2) + "\n")

# RAA progression alters a pedagogical configuration table before its original
# CREATE TABLE migration. Extract the exact later table/RLS/policy prelude only;
# its original migration remains in the ledger and is idempotent for this DDL.
pedagogical = root / "20261218090000_harden_mapa_aproveitamento_rpc.sql"
pedagogical_text = pedagogical.read_text()
pedagogical_start = "CREATE TABLE IF NOT EXISTS public.configuracoes_pedagogicas ("
pedagogical_end = "CREATE OR REPLACE FUNCTION public.calcular_status_pedagogico("
assert pedagogical_text.count(pedagogical_start) == 1 and pedagogical_text.count(pedagogical_end) == 1
pedagogical_ddl = pedagogical_text.split(pedagogical_start, 1)[1].split(pedagogical_end, 1)[0]
assert "ENABLE ROW LEVEL SECURITY" in pedagogical_ddl and "CREATE POLICY configuracoes_pedagogicas_select" in pedagogical_ddl
pedagogical_version = root / "20260815215900_ci_only_early_pedagogical_config.sql"
assert not pedagogical_version.exists()
pedagogical_version.write_text(pedagogical_start + pedagogical_ddl)
print("STAGED-COMPAT exact historical pedagogical configuration prelude before RAA policy")
