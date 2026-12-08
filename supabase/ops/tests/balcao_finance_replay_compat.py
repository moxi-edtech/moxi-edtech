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

# September 2026 payment repair was a one-time, production-data-bound psql
# script. Stage the exact RPC definition only on an empty disposable DB.
# Preserve the backup table shape for later DDL; do not create fake payments
# or impersonate the original actor. The historical file stays unchanged.
ledger_repair = root / "20260924000000_fix_registrar_pagamento_ledger_pago.sql"
ledger_bytes = ledger_repair.read_bytes()
assert hashlib.sha256(ledger_bytes).hexdigest() == "a945e4ddf154794ede2113afa89826de1dd5a3fbfd79f22e50cec18f2dd409f6", "Unexpected historical payment repair content"
ledger_text = ledger_bytes.decode("utf-8")
fn_start = "CREATE OR REPLACE FUNCTION public.registrar_pagamento("
fn_end = "\n$function$;"
assert ledger_text.count(fn_start) == 1
start = ledger_text.index(fn_start)
end = ledger_text.index(fn_end, start) + len(fn_end)
exact_rpc = ledger_text[start:end]
ledger_repair.write_text("""-- CI STAGING ONLY: historical file remains byte-for-byte unchanged in git.
DO $empty_finance$
BEGIN
 IF EXISTS(SELECT 1 FROM public.mensalidades)
    OR EXISTS(SELECT 1 FROM public.pagamentos)
    OR EXISTS(SELECT 1 FROM public.financeiro_lancamentos) THEN
   RAISE EXCEPTION 'CI_PAYMENT_REPAIR_REQUIRES_EMPTY_FINANCIAL_TABLES';
 END IF;
END $empty_finance$;
CREATE TABLE IF NOT EXISTS public._bk_20260924_mensalidades_caroline AS
 SELECT * FROM public.mensalidades WITH NO DATA;
""" + exact_rpc + """\n
DO $rpc_contract$
DECLARE def text;
BEGIN
 def:=pg_get_functiondef('public.registrar_pagamento(uuid,text,text,numeric,date)'::regprocedure);
 IF strpos(def,'status IS DISTINCT FROM ''pago''')=0
    OR strpos(def,'ORDER BY (matricula_id IS DISTINCT FROM')=0 THEN
   RAISE EXCEPTION 'CI_PAYMENT_RPC_CONTRACT_MISMATCH';
 END IF;
END $rpc_contract$;
""")
assert exact_rpc.encode("utf-8") in ledger_bytes
print("STAGED-COMPAT exact September payment RPC; empty backup schema; no production-data repair or smoke actor")

# The next September script also contains psql-only commands and production
# probes bound to named classes. Preserve the exact no-zero-price RPC and
# its source-contract assertions, but do not execute those probes on an empty
# replay. No production data is copied; the tracked migration is immutable.
zero_price_repair = root / "20260924010000_fix_gerar_mensalidades_preco_zero.sql"
zero_price_bytes = zero_price_repair.read_bytes()
assert hashlib.sha256(zero_price_bytes).hexdigest() == "73fa338127b46a0682583b6e1178be9e7cf217bb20e69920561a7dcb9d38788a", "Unexpected zero-price repair content"
zero_price_text = zero_price_bytes.decode("utf-8")
zero_fn_start = "CREATE OR REPLACE FUNCTION public.gerar_mensalidades_lote("
zero_fn_end = "\n$function$;"
assert zero_price_text.count(zero_fn_start) == 1
start = zero_price_text.index(zero_fn_start)
end = zero_price_text.index(zero_fn_end, start) + len(zero_fn_end)
zero_exact_rpc = zero_price_text[start:end]
assert zero_exact_rpc.encode("utf-8") in zero_price_bytes
zero_price_repair.write_text("""-- CI STAGING ONLY: exact RPC, no production-specific probes.
DO $empty_finance$
BEGIN
 IF EXISTS(SELECT 1 FROM public.mensalidades)
    OR EXISTS(SELECT 1 FROM public.pagamentos)
    OR EXISTS(SELECT 1 FROM public.financeiro_lancamentos) THEN
   RAISE EXCEPTION 'CI_ZERO_PRICE_REPAIR_REQUIRES_EMPTY_FINANCIAL_TABLES';
 END IF;
END $empty_finance$;
""" + zero_exact_rpc + """\n
DO $rpc_contract$
DECLARE v_src text; v_guard integer;
BEGIN
 SELECT prosrc INTO STRICT v_src FROM pg_proc
 WHERE oid='public.gerar_mensalidades_lote(uuid,integer,integer,integer,uuid)'::regprocedure;
 v_guard:=(length(v_src)-length(replace(v_src,'coalesce(p.valor_mensalidade, 0) > 0','')))
          /length('coalesce(p.valor_mensalidade, 0) > 0');
 IF v_guard<>1 OR strpos(v_src,'sem_preco')=0
    OR strpos(v_src,'FROM precos p'||chr(10)||'    WHERE NOT EXISTS')<>0 THEN
   RAISE EXCEPTION 'CI_ZERO_PRICE_RPC_CONTRACT_MISMATCH';
 END IF;
END $rpc_contract$;
""")
print("STAGED-COMPAT exact September zero-price RPC; source guard retained; no production probes")

# PostgreSQL standard_conforming_strings makes the original two-backslash
# ESCAPE literal invalid. Use an explicit single-character escape in the
# disposable copy, preserving literal underscores and the three exclusions.
audit_history = root / "20261006205358_standardize_updated_by_and_full_audit_history.sql"
audit_bytes = audit_history.read_bytes()
assert hashlib.sha256(audit_bytes).hexdigest() == "76ef094ef96360d5235c0327a2dff0c275128419f3669c783787e4824ac9753b", "Unexpected historical audit migration content"
audit_text = audit_bytes.decode("utf-8")
audit_escape_replacements = (
    (r"c.relname not like '\\_bk\\_%' escape '\\'", "c.relname not like '!_bk!_%' escape '!'"),
    (r"c.relname not like '%\\_archive' escape '\\'", "c.relname not like '%!_archive' escape '!'"),
    (r"c.relname not like '%\\_audit' escape '\\'", "c.relname not like '%!_audit' escape '!'"),
)
for old, new in audit_escape_replacements:
    assert audit_text.count(old) == 1, "Unexpected audit table filter"
    audit_text = audit_text.replace(old, new, 1)
audit_history.write_text(audit_text)
print("STAGED-COMPAT historical audit filters: single-character ESCAPE; literal underscores and exclusions retained")

# The historical profile RPC changes an OUT column name twice. PostgreSQL
# treats that as a changed result type, not an in-place function replacement.
# Replace only the exact signature in the disposable replay. RESTRICT rejects
# any catalog dependency, and the replacement runs atomically with identical
# effective ACL (including grant options) and owner. Never CASCADE or widen ACL.
def stage_profile_return_contract(filename: str, digest: str, old_column: str, new_column: str) -> None:
    path = root / filename
    original = path.read_bytes()
    assert hashlib.sha256(original).hexdigest() == digest, "Unexpected historical profile RPC source"
    sql = original.decode("utf-8")
    import re
    matches = list(re.finditer(r"create or replace function public\.tenant_profiles_by_ids\(.*?\nend;?\s*\$\$;", sql, flags=re.I | re.S))
    assert len(matches) == 1, (filename, "ambiguous profile RPC")
    match = matches[0]
    exact_ddl = match.group(0)
    assert new_column + " text" in exact_ddl and "$ci_exact_profile_ddl$" not in exact_ddl
    wrapper = """DO $ci_profile_replacement$
DECLARE
  prior pg_proc%ROWTYPE;
  fresh pg_proc%ROWTYPE;
  old_acl aclitem[];
  new_acl aclitem[];
  permission record;
  grantee_sql text;
BEGIN
  SELECT * INTO STRICT prior FROM pg_proc
    WHERE oid='public.tenant_profiles_by_ids(uuid[])'::regprocedure;
  IF prior.proowner<>(SELECT oid FROM pg_roles WHERE rolname=current_user)
     OR prior.proargnames IS DISTINCT FROM ARRAY['p_user_ids','user_id','nome','email','telefone','role','OLD_COLUMN','escola_id','current_escola_id','created_at','last_login']::text[]
     OR NOT prior.prosecdef THEN
    RAISE EXCEPTION 'CI_PROFILE_RPC_BASELINE_DRIFT';
  END IF;
  old_acl:=coalesce(prior.proacl,acldefault('f',prior.proowner));
  IF EXISTS(SELECT 1 FROM aclexplode(old_acl) a WHERE a.grantor<>prior.proowner OR a.privilege_type<>'EXECUTE') THEN
    RAISE EXCEPTION 'CI_PROFILE_RPC_UNEXPECTED_GRANT_CHAIN';
  END IF;
  -- No CASCADE: a dependent view or other registered object aborts the whole DO.
  DROP FUNCTION public.tenant_profiles_by_ids(uuid[]) RESTRICT;
  EXECUTE $ci_exact_profile_ddl$
""" + exact_ddl + """
$ci_exact_profile_ddl$;
  SELECT * INTO STRICT fresh FROM pg_proc
    WHERE oid='public.tenant_profiles_by_ids(uuid[])'::regprocedure;
  IF fresh.proowner<>prior.proowner OR NOT fresh.prosecdef OR fresh.proconfig IS DISTINCT FROM ARRAY['search_path=public']::text[] AND fresh.proconfig IS DISTINCT FROM ARRAY['search_path=""']::text[] THEN
    RAISE EXCEPTION 'CI_PROFILE_RPC_OWNER_OR_SECURITY_DRIFT';
  END IF;
  new_acl:=coalesce(fresh.proacl,acldefault('f',fresh.proowner));
  IF EXISTS((SELECT * FROM aclexplode(old_acl) EXCEPT SELECT * FROM aclexplode(new_acl))
    UNION ALL (SELECT * FROM aclexplode(new_acl) EXCEPT SELECT * FROM aclexplode(old_acl))) THEN
    -- Remove only the replacement's default grants, then reproduce exactly
    -- the previous owner-issued grants. Non-owner chains fail above.
    FOR permission IN SELECT DISTINCT grantee FROM aclexplode(new_acl) ORDER BY grantee LOOP
      grantee_sql:=CASE WHEN permission.grantee=0 THEN 'PUBLIC' ELSE quote_ident(pg_get_userbyid(permission.grantee)) END;
      EXECUTE format('REVOKE ALL ON FUNCTION public.tenant_profiles_by_ids(uuid[]) FROM %s',grantee_sql);
    END LOOP;
    FOR permission IN SELECT * FROM aclexplode(old_acl) LOOP
      grantee_sql:=CASE WHEN permission.grantee=0 THEN 'PUBLIC' ELSE quote_ident(pg_get_userbyid(permission.grantee)) END;
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.tenant_profiles_by_ids(uuid[]) TO %s%s',grantee_sql,
        CASE WHEN permission.is_grantable THEN ' WITH GRANT OPTION' ELSE '' END);
    END LOOP;
  END IF;
  SELECT coalesce(proacl,acldefault('f',proowner)) INTO STRICT new_acl FROM pg_proc
    WHERE oid='public.tenant_profiles_by_ids(uuid[])'::regprocedure;
  IF EXISTS((SELECT * FROM aclexplode(old_acl) EXCEPT SELECT * FROM aclexplode(new_acl))
    UNION ALL (SELECT * FROM aclexplode(new_acl) EXCEPT SELECT * FROM aclexplode(old_acl))) THEN
    RAISE EXCEPTION 'CI_PROFILE_RPC_ACL_DRIFT';
  END IF;
END $ci_profile_replacement$;"""
    wrapper = wrapper.replace("OLD_COLUMN", old_column)
    path.write_text(sql[:match.start()] + wrapper + sql[match.end():])
    assert exact_ddl.encode("utf-8") in path.read_bytes()
    print("STAGED-COMPAT exact profile RPC return contract; RESTRICT dependencies; owner and ACL preserved", filename)

stage_profile_return_contract("20261128020002_fix_tenant_profiles_by_ids_role_cast.sql",
    "26bcd404734d8308f13a12cd5464e1568938b05e9d2bf186676a8f46f184251f",
    "numero_processo_login", "numero_login")
# The later hardened contract restores numero_processo_login. Preserve its
# authentic body and the intervening revoke of PUBLIC/anon at the same time.
stage_profile_return_contract("20280126000200_school_staff_effective_read_scope.sql",
    "14051f08f6cc805fb9901182833932a8191ff87a966c54cb21f4ec9a39d3dd35",
    "numero_login", "numero_processo_login")

# The timetable synchronization migration was versioned before its declared
# dependencies. Move the WHOLE, unmodified migration in the disposable
# directory, after publication guards and workload accounting and before
# the January advisory-workload successor. Do not manufacture tables, skip
# the prerequisite DO, or install partial/disabled triggers or policies.
sync_source = root / "20261130181901_teacher_timetable_sync.sql"
sync_target = root / "20271204034100_ci_only_teacher_timetable_sync.sql"
sync_digest = "50e1d1f3eb0c9ee211fab2096763f37d8267f845646a3a497dfee87e13003742"
sync_dependencies = {
    "20271204031100_horarios_publication_guard.sql": "40c42b1eca6b16fa831e440583a769fc335ecf56d2b27f73b907b3913dda3fb7",
    "20271204034000_teacher_workload_docencia.sql": "89966583903bd6858ade95c69190422079c610d973325754d12b4c218e18192c",
}
assert hashlib.sha256(sync_source.read_bytes()).hexdigest() == sync_digest
for dependency, digest in sync_dependencies.items():
    assert hashlib.sha256((root / dependency).read_bytes()).hexdigest() == digest, dependency
assert not list(root.glob("20271204034100_*")), "Disposable timetable version collision"
assert "20271204034000" < "20271204034100" < "20280108000000"
sync_source.rename(sync_target)
assert hashlib.sha256(sync_target.read_bytes()).hexdigest() == sync_digest
print("STAGED-COMPAT timetable synchronization deferred byte-for-byte until publication and workload prerequisites")

# Install the academic guards only after the original assessment generator,
# the explicit overload repair, and teacher/timetable dependencies. Otherwise
# the November candidate removes defaults too early, and the December legacy
# generator overwrites the hardened assessment context. Reuse the canonical
# May overload repair instead of adding another DROP or changing signatures.
academic_dependencies = {
    "20261201090000_curriculo_publish_auto_avaliacoes.sql": "6b7799d9c2332a05996919e42b0f7bde06361a749b56f8c3389d332a6da9548e",
    "20270513114000_fix_curriculo_publish_overload_ambiguity.sql": "d0ca11d0ca3f2559d90e53ecf585c0cba8d87a846bf65ba76a5596712225b21f",
}
for dependency, digest in academic_dependencies.items():
    assert hashlib.sha256((root / dependency).read_bytes()).hexdigest() == digest, dependency
academic_reorder = (
    ("20261130172250_academic_assessment_context_guard.sql",
     "20271204034150_ci_only_academic_assessment_context_guard.sql",
     "a43f3dea40c3fd966f33e17c47a3625fbd9860ca42037b510b3e940ebc595fe3"),
    ("20261130181918_curriculum_publication_integrity.sql",
     "20271204034200_ci_only_curriculum_publication_integrity.sql",
     "8c1491d712d3202113eeebb351924c86ccb17f599b715276157ed0eb04d13c4b"),
)
manifest.append({"original": sync_source.name, "staged": sync_target.name,
                 "reason": "after-timetable-and-workload-prerequisites", "sha256": sync_digest})
for original, staged, digest in academic_reorder:
    source, target = root / original, root / staged
    assert hashlib.sha256(source.read_bytes()).hexdigest() == digest, original
    assert not list(root.glob(staged[:14] + "_*")), "Disposable academic version collision"
    assert max(academic_dependencies)[:14] < staged[:14]
    assert sync_target.name[:14] < staged[:14] < "20280106000000"
    source.rename(target)
    assert hashlib.sha256(target.read_bytes()).hexdigest() == digest
    manifest.append({"original": original, "staged": staged,
                     "reason": "after-original-assessment-generator-and-overload-repair", "sha256": digest})
    print("STAGED-COMPAT exact academic migration deferred after canonical prerequisites", staged)
manifest_path.write_text(json.dumps({"renames_and_exclusions": manifest}, indent=2) + "\n")

# The baseline restores the enrollment-status MV WITH NO DATA. The December
# KPI rebuild reads it while creating the dashboard MV. Initialize the exact
# prerequisite from its existing definition, then let the original CREATE
# statements populate the finance MV and dashboard in dependency order.
# No formula, grants, policies or source migration bytes are changed.
kpi_path = root / "20261201210000_update_financeiro_kpis_realistic.sql"
kpi_source = kpi_path.read_bytes()
assert hashlib.sha256(kpi_source).hexdigest() == "a770d1706d672167a00e694776d930bb50ede9fbd4d8b88f74b75143e6a86c97"
kpi_marker = b"BEGIN;\n"
assert kpi_source.startswith(kpi_marker)
kpi_prelude = b"""
-- CI STAGING ONLY: populate the original upstream materialized view.
DO $ci_mv_init$
DECLARE status_oid oid := 'internal.mv_secretaria_matriculas_status'::regclass;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_class WHERE oid=status_oid AND relkind='m')
     OR NOT EXISTS (
       SELECT 1 FROM pg_rewrite r JOIN pg_depend d ON d.objid=r.oid
       WHERE r.ev_class=status_oid AND d.classid='pg_rewrite'::regclass
         AND d.refclassid='pg_class'::regclass
         AND d.refobjid='public.matriculas'::regclass
     )
     OR EXISTS (
       SELECT 1 FROM pg_rewrite r JOIN pg_depend d ON d.objid=r.oid
       JOIN pg_class c ON c.oid=d.refobjid
       WHERE r.ev_class=status_oid AND d.classid='pg_rewrite'::regclass
         AND d.refclassid='pg_class'::regclass
         AND c.relkind IN ('m','v') AND c.oid<>status_oid
     )
  THEN RAISE EXCEPTION 'CI_MV_DEPENDENCY_DRIFT'; END IF;
  REFRESH MATERIALIZED VIEW internal.mv_secretaria_matriculas_status;
  IF NOT EXISTS (SELECT 1 FROM pg_class WHERE oid=status_oid AND relispopulated)
  THEN RAISE EXCEPTION 'CI_MV_NOT_POPULATED'; END IF;
END $ci_mv_init$;
"""
kpi_path.write_bytes(kpi_marker + kpi_prelude + kpi_source[len(kpi_marker):])
assert kpi_path.read_bytes().replace(kpi_prelude, b"", 1) == kpi_source
print("STAGED-COMPAT initial enrollment-status MV refresh before exact finance and dashboard KPI rebuild")
