-- Baseline read-only do runtime de setup escolar (Sprint 0).
--
-- Uso, apenas em homologação com dados sintéticos/tipo Zinga:
--   psql "$DATABASE_URL" \
--     -v escola_id=<uuid> \
--     -v ano_letivo=2026 \
--     -f supabase/ops/perf/school_setup_runtime_baseline.sql
--
-- O script não escreve dados. `get_setup_state` exige sessão/tenant; o plano
-- dessa função deve ser obtido via app autenticado + pg_stat_statements.

\set ON_ERROR_STOP on

\if :{?escola_id}
\else
  \echo 'Falta -v escola_id=<uuid>'
  \quit
\endif

\if :{?ano_letivo}
\else
  \echo 'Falta -v ano_letivo=<ano>'
  \quit
\endif

\timing on
BEGIN READ ONLY;

\echo '== Dimensão das tabelas lidas pelo setup =='
SELECT 'anos_letivos'::text AS tabela, count(*) AS linhas FROM public.anos_letivos WHERE escola_id = :'escola_id'::uuid
UNION ALL SELECT 'periodos_letivos', count(*) FROM public.periodos_letivos WHERE escola_id = :'escola_id'::uuid
UNION ALL SELECT 'curso_curriculos', count(*) FROM public.curso_curriculos WHERE escola_id = :'escola_id'::uuid
UNION ALL SELECT 'turmas', count(*) FROM public.turmas WHERE escola_id = :'escola_id'::uuid
UNION ALL SELECT 'turma_disciplinas', count(*) FROM public.turma_disciplinas WHERE escola_id = :'escola_id'::uuid
UNION ALL SELECT 'matriculas', count(*) FROM public.matriculas WHERE escola_id = :'escola_id'::uuid
UNION ALL SELECT 'professores', count(*) FROM public.professores WHERE escola_id = :'escola_id'::uuid
UNION ALL SELECT 'escola_users', count(*) FROM public.escola_users WHERE escola_id = :'escola_id'::uuid
UNION ALL SELECT 'financeiro_tabelas', count(*) FROM public.financeiro_tabelas WHERE escola_id = :'escola_id'::uuid
UNION ALL SELECT 'horario_versoes', count(*) FROM public.horario_versoes WHERE escola_id = :'escola_id'::uuid
UNION ALL SELECT 'quadro_horarios', count(*) FROM public.quadro_horarios WHERE escola_id = :'escola_id'::uuid
ORDER BY tabela;

\echo '== Plano: klasse_private.school_operational_readiness_core =='
EXPLAIN (ANALYZE, BUFFERS, VERBOSE, FORMAT TEXT)
SELECT klasse_private.school_operational_readiness_core(
  :'escola_id'::uuid,
  :'ano_letivo'::int
);

\echo '== Plano: wrapper público get_school_operational_readiness (service_role) =='
SET LOCAL ROLE service_role;
EXPLAIN (ANALYZE, BUFFERS, VERBOSE, FORMAT TEXT)
SELECT public.get_school_operational_readiness(
  :'escola_id'::uuid,
  :'ano_letivo'::int
);
RESET ROLE;

\echo '== Plano: get_setup_state (requer sessão sintética de admin da escola) =='
\echo 'Descomente as linhas abaixo apenas se o utilizador sintético existir em homologação.'
-- SET LOCAL request.jwt.claims = '{"sub":"<uuid-do-admin-sintetico>","role":"authenticated"}';
-- SET LOCAL request.jwt.claim.sub = '<uuid-do-admin-sintetico>';
-- SET LOCAL ROLE authenticated;
-- EXPLAIN (ANALYZE, BUFFERS, VERBOSE, FORMAT TEXT)
-- SELECT public.get_setup_state(:'escola_id'::uuid, :'ano_letivo'::int);
-- RESET ROLE;

\echo '== pg_stat_statements: funções e queries do setup =='
SELECT to_regclass('extensions.pg_stat_statements') IS NOT NULL AS has_pgss \gset
\if :has_pgss
SELECT
  calls,
  round(total_exec_time::numeric, 2) AS total_ms,
  round(mean_exec_time::numeric, 2) AS mean_ms,
  round((100.0 * shared_blks_hit / nullif(shared_blks_hit + shared_blks_read, 0))::numeric, 1) AS cache_hit_pct,
  rows,
  left(query, 180) AS query
FROM extensions.pg_stat_statements
WHERE query ILIKE '%school_operational_readiness%'
   OR query ILIKE '%get_setup_state%'
   OR query ILIKE '%horario_versoes%'
   OR query ILIKE '%quadro_horarios%'
   OR query ILIKE '%school_setup_metrics_core%'
   OR query ILIKE '%get_school_setup_overview%'
   OR query ILIKE '%prepare_base_horarios%'
   OR query ILIKE '%apply_base_horarios_bulk%'
ORDER BY total_exec_time DESC
LIMIT 20;
\else
\echo 'pg_stat_statements ausente ou fora de extensions; saltar este bloco.'
\endif

\echo '== pg_stat_user_functions: custo das funções =='
SELECT
  schemaname,
  funcname,
  calls,
  round(total_time::numeric, 2) AS total_ms,
  round(self_time::numeric, 2) AS self_ms
FROM pg_stat_user_functions
WHERE funcname IN (
  'school_operational_readiness_core',
  'get_school_operational_readiness',
  'get_setup_state',
  'school_setup_metrics_core',
  'get_school_setup_overview',
  'prepare_base_horarios',
  'apply_base_horarios_bulk',
  'check_professor_operational_consistency'
)
ORDER BY total_time DESC;

\echo '== Contagem de chamadas por request (app) =='
\echo 'Com SETUP_PERF_TELEMETRY=1, cada resposta inclui Server-Timing e X-Setup-Telemetry.'
\echo 'Os logs JSON "school_setup_request" trazem phases, counters rpc/table/auth e meta.'

\echo '== Duplicados aptos a bloquear o Sprint 1 =='
SELECT escola_id, turma_id, count(*) AS versoes_publicadas
FROM public.horario_versoes
WHERE escola_id = :'escola_id'::uuid
  AND status = 'publicada'
GROUP BY escola_id, turma_id
HAVING count(*) > 1;

SELECT versao_id, slot_id, count(*) AS itens_duplicados
FROM public.quadro_horarios
WHERE escola_id = :'escola_id'::uuid
GROUP BY versao_id, slot_id
HAVING count(*) > 1;

ROLLBACK;
