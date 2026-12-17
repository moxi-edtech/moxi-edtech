
-- Synthetic fixture only. Restore audited production function/view definitions
-- and ACLs on the minimal professor schema; no production records.
CREATE SCHEMA IF NOT EXISTS internal;
ALTER TABLE public.escola_users ADD COLUMN tenant_type text DEFAULT 'k12';
ALTER TABLE public.turmas ADD COLUMN nome text DEFAULT 'Turma de teste';
ALTER TABLE public.alunos ADD COLUMN nome_completo text;
ALTER TABLE public.avaliacoes ADD COLUMN created_at timestamptz DEFAULT now();
ALTER TABLE public.notas ADD COLUMN created_at timestamptz DEFAULT now();
ALTER TABLE public.notas ADD COLUMN metadata jsonb;
ALTER TABLE public.notas ALTER COLUMN valor TYPE numeric(6,2);
ALTER TABLE public.turma_disciplinas ADD COLUMN avaliacao_modelo_snapshot jsonb;
CREATE TABLE public.escolas(id uuid PRIMARY KEY);
INSERT INTO public.escolas VALUES('00000000-0000-4000-8000-000000000001');
INSERT INTO public.alunos(id,escola_id,nome) VALUES('00000000-0000-4000-8000-000000000040','00000000-0000-4000-8000-000000000001','Aluno sintético'),('00000000-0000-4000-8000-000000000042','00000000-0000-4000-8000-000000000001','Aluno sintético 2');
CREATE TABLE public.profiles(user_id uuid PRIMARY KEY,nome text,email text);
INSERT INTO public.profiles VALUES('00000000-0000-4000-8000-000000000002','Professor sintético',NULL);
CREATE TABLE public.frequencias(id uuid DEFAULT gen_random_uuid(),escola_id uuid,matricula_id uuid,data date,status text);
CREATE TABLE public.outbox_events(escola_id uuid,event_type text,dedupe_key text,idempotency_key text,payload jsonb,tenant_scope text,PRIMARY KEY(escola_id,dedupe_key));
CREATE TABLE public.aggregates_pedagogico(escola_id uuid,periodo_letivo_id uuid,turma_id uuid,disciplina_id uuid,media_geral numeric,maior_nota numeric,menor_nota numeric,total_lancamentos integer,sync_status text,sync_updated_at timestamptz,updated_at timestamptz,PRIMARY KEY(escola_id,periodo_letivo_id,turma_id,disciplina_id));
\if :{?use_real_auth}
-- Leave the installed auth.role() untouched.
\else
CREATE OR REPLACE FUNCTION auth.role() RETURNS text LANGUAGE sql STABLE AS $$ SELECT current_setting('request.jwt.claims',true)::jsonb->>'role' $$;
\endif
CREATE FUNCTION internal.klasse_grade_trusted() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
CREATE FUNCTION internal.klasse_grade_staff(uuid) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
CREATE FUNCTION public.klasse_integration_escola_id(text[]) RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT public.current_tenant_escola_id() $$;
CREATE FUNCTION public.curtume_2025_mfd_mirror_valid(uuid,uuid,uuid,numeric,jsonb) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT coalesce(($5->>'fixture_mirror')::boolean,false) $$;
CREATE FUNCTION internal.raa_offering_assessment_type_v1(uuid,uuid) RETURNS text LANGUAGE sql STABLE AS $$ SELECT 'disciplina'::text $$;
CREATE FUNCTION internal.raa_stage_instruments_v1(jsonb) RETURNS TABLE(code text,peso numeric) LANGUAGE sql STABLE AS $$ SELECT NULL::text,NULL::numeric WHERE false $$;
SET search_path=pg_catalog;

CREATE MATERIALIZED VIEW internal.mv_admin_dashboard_counts AS
 SELECT e.id AS escola_id,
    COALESCE(alunos_ativos.alunos_ativos, 0::bigint)::integer AS alunos_ativos,
    COALESCE(turmas_total.turmas_total, 0::bigint)::integer AS turmas_total,
    COALESCE(professores_total.professores_total, 0::bigint)::integer AS professores_total,
    COALESCE(avaliacoes_total.avaliacoes_total, 0::bigint)::integer AS avaliacoes_total
   FROM public.escolas e
     LEFT JOIN ( SELECT matriculas.escola_id,
            count(DISTINCT matriculas.aluno_id) AS alunos_ativos
           FROM public.matriculas
          WHERE matriculas.status = ANY (ARRAY['ativa'::text, 'ativo'::text, 'active'::text])
          GROUP BY matriculas.escola_id) alunos_ativos ON alunos_ativos.escola_id = e.id
     LEFT JOIN ( SELECT turmas.escola_id,
            count(*) AS turmas_total
           FROM public.turmas
          GROUP BY turmas.escola_id) turmas_total ON turmas_total.escola_id = e.id
     LEFT JOIN ( SELECT escola_users.escola_id,
            count(*) AS professores_total
           FROM public.escola_users
          WHERE escola_users.papel = 'professor'::text
          GROUP BY escola_users.escola_id) professores_total ON professores_total.escola_id = e.id
     LEFT JOIN ( SELECT m.escola_id,
            count(n.id) AS avaliacoes_total
           FROM public.notas n
             JOIN public.matriculas m ON m.id = n.matricula_id
          GROUP BY m.escola_id) avaliacoes_total ON avaliacoes_total.escola_id = e.id;
CREATE UNIQUE INDEX ux_mv_admin_dashboard_counts ON internal.mv_admin_dashboard_counts USING btree (escola_id);
REVOKE ALL ON TABLE internal.mv_admin_dashboard_counts FROM PUBLIC,anon,authenticated,service_role;
GRANT INSERT,SELECT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER,MAINTAIN ON TABLE internal.mv_admin_dashboard_counts TO anon;
GRANT INSERT,SELECT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER,MAINTAIN ON TABLE internal.mv_admin_dashboard_counts TO authenticated;
GRANT INSERT,SELECT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER,MAINTAIN ON TABLE internal.mv_admin_dashboard_counts TO service_role;

CREATE MATERIALIZED VIEW internal.mv_professor_pendencias AS
 WITH base AS (
         SELECT td.escola_id,
            td.id AS turma_disciplina_id,
            td.turma_id,
            td.professor_id,
            pr.profile_id,
            t_1.nome AS turma_nome,
            cm.disciplina_id,
            dc.nome AS disciplina_nome
           FROM public.turma_disciplinas td
             LEFT JOIN public.professores pr ON pr.id = td.professor_id
             LEFT JOIN public.turmas t_1 ON t_1.id = td.turma_id
             LEFT JOIN public.curso_matriz cm ON cm.id = td.curso_matriz_id
             LEFT JOIN public.disciplinas_catalogo dc ON dc.id = cm.disciplina_id
          WHERE td.escola_id IS NOT NULL
        ), active_matriculas AS (
         SELECT m.escola_id,
            m.turma_id,
            count(*)::integer AS total_alunos
           FROM public.matriculas m
          WHERE m.status = ANY (ARRAY['ativa'::text, 'ativo'::text, 'active'::text])
          GROUP BY m.escola_id, m.turma_id
        ), tipos AS (
         SELECT unnest(ARRAY['MAC'::text, 'NPP'::text, 'NPT'::text]) AS tipo
        ), trimestres AS (
         SELECT unnest(ARRAY[1, 2, 3]) AS trimestre
        ), avaliacoes_grouped AS (
         SELECT a.escola_id,
            a.turma_disciplina_id,
            upper(a.tipo) AS tipo,
            a.trimestre,
            (array_agg(a.id ORDER BY a.created_at DESC, a.id DESC))[1] AS avaliacao_id,
            array_agg(a.id) AS avaliacao_ids
           FROM public.avaliacoes a
          WHERE a.escola_id IS NOT NULL AND a.turma_disciplina_id IS NOT NULL AND a.tipo IS NOT NULL AND a.trimestre IS NOT NULL
          GROUP BY a.escola_id, a.turma_disciplina_id, (upper(a.tipo)), a.trimestre
        )
 SELECT b.escola_id,
    b.professor_id,
    b.profile_id,
    b.turma_disciplina_id,
    b.turma_id,
    b.turma_nome,
    b.disciplina_id,
    b.disciplina_nome,
    t.tipo,
    tr.trimestre,
    ag.avaliacao_id,
    COALESCE(am.total_alunos, 0) AS total_alunos,
    count(DISTINCT n.matricula_id) FILTER (WHERE n.id IS NOT NULL)::integer AS notas_lancadas,
        CASE
            WHEN COALESCE(am.total_alunos, 0) = 0 THEN 0::bigint
            WHEN ag.avaliacao_id IS NULL THEN COALESCE(am.total_alunos, 0)::bigint
            ELSE GREATEST(COALESCE(am.total_alunos, 0) - count(DISTINCT n.matricula_id), 0::bigint)
        END AS pendentes
   FROM base b
     CROSS JOIN tipos t
     CROSS JOIN trimestres tr
     LEFT JOIN avaliacoes_grouped ag ON ag.escola_id = b.escola_id AND ag.turma_disciplina_id = b.turma_disciplina_id AND ag.tipo = t.tipo AND ag.trimestre = tr.trimestre
     LEFT JOIN public.notas n ON ag.avaliacao_ids IS NOT NULL AND n.escola_id = b.escola_id AND (n.avaliacao_id = ANY (ag.avaliacao_ids))
     LEFT JOIN active_matriculas am ON am.escola_id = b.escola_id AND am.turma_id = b.turma_id
  GROUP BY b.escola_id, b.professor_id, b.profile_id, b.turma_disciplina_id, b.turma_id, b.turma_nome, b.disciplina_id, b.disciplina_nome, t.tipo, tr.trimestre, ag.avaliacao_id, am.total_alunos;
CREATE INDEX idx_mv_professor_pendencias_escola_turma ON internal.mv_professor_pendencias USING btree (escola_id, turma_id);
CREATE UNIQUE INDEX ux_mv_professor_pendencias ON internal.mv_professor_pendencias USING btree (escola_id, turma_disciplina_id, tipo, trimestre);
REVOKE ALL ON TABLE internal.mv_professor_pendencias FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON TABLE internal.mv_professor_pendencias TO authenticated;
GRANT SELECT ON TABLE internal.mv_professor_pendencias TO service_role;

CREATE MATERIALIZED VIEW internal.mv_risco_pedagogico_aluno AS
 WITH active_enrollments AS (
         SELECT m.escola_id,
            m.id AS matricula_id,
            m.aluno_id,
            m.turma_id
           FROM public.matriculas m
          WHERE m.ativo = true AND (m.status = ANY (ARRAY['ativo'::text, 'ativa'::text, 'active'::text]))
        ), attendance_ranked AS (
         SELECT f.escola_id,
            f.matricula_id,
            f.data,
            f.status,
            row_number() OVER (PARTITION BY f.escola_id, f.matricula_id ORDER BY f.data DESC, f.id DESC) AS recent_order
           FROM public.frequencias f
             JOIN active_enrollments ae ON ae.escola_id = f.escola_id AND ae.matricula_id = f.matricula_id
          WHERE f.data >= (CURRENT_DATE - 30)
        ), attendance AS (
         SELECT ar.escola_id,
            ar.matricula_id,
            count(*) AS attendance_records_30d,
            count(*) FILTER (WHERE ar.status = 'presente'::text) AS present_records_30d,
            count(*) FILTER (WHERE ar.status = 'falta'::text) AS absence_records_30d,
            COALESCE(min(ar.recent_order) FILTER (WHERE ar.status <> 'falta'::text) - 1, count(*))::integer AS consecutive_absences,
            round(100.0 * count(*) FILTER (WHERE ar.status = 'presente'::text)::numeric / NULLIF(count(*), 0)::numeric, 2) AS attendance_rate_30d
           FROM attendance_ranked ar
          GROUP BY ar.escola_id, ar.matricula_id
        ), grades_by_term AS (
         SELECT n.escola_id,
            n.matricula_id,
            a.trimestre,
            round(avg(100.0 * n.valor / NULLIF(a.nota_max, 0::numeric)), 2) AS grade_rate
           FROM public.notas n
             JOIN public.avaliacoes a ON a.escola_id = n.escola_id AND a.id = n.avaliacao_id
             JOIN active_enrollments ae ON ae.escola_id = n.escola_id AND ae.matricula_id = n.matricula_id
          WHERE COALESCE(n.is_isento, false) = false AND a.trimestre IS NOT NULL AND a.nota_max > 0::numeric
          GROUP BY n.escola_id, n.matricula_id, a.trimestre
        ), grades_ranked AS (
         SELECT g.escola_id,
            g.matricula_id,
            g.trimestre,
            g.grade_rate,
            row_number() OVER (PARTITION BY g.escola_id, g.matricula_id ORDER BY g.trimestre DESC) AS term_order,
            count(*) OVER (PARTITION BY g.escola_id, g.matricula_id) AS terms_with_grades
           FROM grades_by_term g
        ), grades AS (
         SELECT gr.escola_id,
            gr.matricula_id,
            max(gr.terms_with_grades) AS terms_with_grades,
            max(gr.grade_rate) FILTER (WHERE gr.term_order = 1) AS current_grade_rate,
            max(gr.grade_rate) FILTER (WHERE gr.term_order = 2) AS previous_grade_rate
           FROM grades_ranked gr
          GROUP BY gr.escola_id, gr.matricula_id
        ), signals AS (
         SELECT ae.escola_id,
            ae.matricula_id,
            ae.aluno_id,
            ae.turma_id,
            COALESCE(att.attendance_records_30d, 0::bigint)::integer AS attendance_records_30d,
            COALESCE(att.absence_records_30d, 0::bigint)::integer AS absence_records_30d,
            COALESCE(att.consecutive_absences, 0) AS consecutive_absences,
            att.attendance_rate_30d,
            COALESCE(g.terms_with_grades, 0::bigint)::integer AS terms_with_grades,
            g.current_grade_rate,
            g.previous_grade_rate,
                CASE
                    WHEN g.current_grade_rate IS NOT NULL AND g.previous_grade_rate IS NOT NULL THEN round(g.previous_grade_rate - g.current_grade_rate, 2)
                    ELSE NULL::numeric
                END AS grade_drop_points,
                CASE
                    WHEN COALESCE(att.consecutive_absences, 0) >= 3 THEN 25
                    ELSE 0
                END +
                CASE
                    WHEN COALESCE(att.attendance_records_30d, 0::bigint) >= 5 AND att.attendance_rate_30d < 75::numeric THEN 40
                    ELSE 0
                END +
                CASE
                    WHEN g.current_grade_rate IS NOT NULL AND g.previous_grade_rate IS NOT NULL AND (g.previous_grade_rate - g.current_grade_rate) >= 15::numeric THEN 35
                    ELSE 0
                END +
                CASE
                    WHEN g.current_grade_rate IS NOT NULL AND g.current_grade_rate < 50::numeric THEN 20
                    ELSE 0
                END AS risk_score
           FROM active_enrollments ae
             LEFT JOIN attendance att ON att.escola_id = ae.escola_id AND att.matricula_id = ae.matricula_id
             LEFT JOIN grades g ON g.escola_id = ae.escola_id AND g.matricula_id = ae.matricula_id
        )
 SELECT escola_id,
    matricula_id,
    aluno_id,
    turma_id,
    attendance_records_30d,
    absence_records_30d,
    consecutive_absences,
    attendance_rate_30d,
    terms_with_grades,
    current_grade_rate,
    previous_grade_rate,
    grade_drop_points,
    risk_score,
        CASE
            WHEN attendance_records_30d >= 5 AND terms_with_grades >= 2 THEN 'complete'::text
            WHEN attendance_records_30d >= 5 OR terms_with_grades >= 1 THEN 'partial'::text
            ELSE 'insufficient'::text
        END AS data_coverage,
        CASE
            WHEN risk_score >= 60 THEN 'high'::text
            WHEN risk_score >= 30 THEN 'medium'::text
            ELSE 'low'::text
        END AS risk_level,
    array_remove(ARRAY[
        CASE
            WHEN consecutive_absences >= 3 THEN 'three_consecutive_absences'::text
            ELSE NULL::text
        END,
        CASE
            WHEN attendance_records_30d >= 5 AND attendance_rate_30d < 75::numeric THEN 'attendance_below_75'::text
            ELSE NULL::text
        END,
        CASE
            WHEN grade_drop_points >= 15::numeric THEN 'grade_drop_15_points'::text
            ELSE NULL::text
        END,
        CASE
            WHEN current_grade_rate < 50::numeric THEN 'current_grade_below_50'::text
            ELSE NULL::text
        END], NULL::text) AS risk_reasons,
    now() AS calculated_at
   FROM signals s;
CREATE UNIQUE INDEX ux_mv_risco_pedagogico_aluno ON internal.mv_risco_pedagogico_aluno USING btree (escola_id, matricula_id);
REVOKE ALL ON TABLE internal.mv_risco_pedagogico_aluno FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON TABLE internal.mv_risco_pedagogico_aluno TO service_role;

CREATE VIEW public.vw_admin_dashboard_counts WITH (security_invoker=true) AS
 SELECT e.id AS escola_id,
    ( SELECT count(DISTINCT m.aluno_id)::integer AS count
           FROM public.matriculas m
             JOIN public.turmas t ON t.id = m.turma_id
          WHERE m.escola_id = e.id AND t.ano_letivo = al.ano AND (m.status = ANY (ARRAY['ativa'::text, 'ativo'::text, 'active'::text]))) AS alunos_ativos,
    ( SELECT count(*)::integer AS count
           FROM public.turmas t
          WHERE t.escola_id = e.id AND t.ano_letivo = al.ano) AS turmas_total,
    ( SELECT count(*)::integer AS count
           FROM public.escola_users eu
          WHERE eu.escola_id = e.id AND eu.papel = 'professor'::text) AS professores_total,
    ( SELECT count(n.id)::integer AS count
           FROM public.notas n
             JOIN public.matriculas m ON m.id = n.matricula_id
             JOIN public.turmas t ON t.id = m.turma_id
          WHERE m.escola_id = e.id AND t.ano_letivo = al.ano) AS avaliacoes_total
   FROM public.escolas e
     LEFT JOIN public.anos_letivos al ON al.escola_id = e.id AND al.ativo = true;
REVOKE ALL ON TABLE public.vw_admin_dashboard_counts FROM PUBLIC,anon,authenticated,service_role;
GRANT INSERT,SELECT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER,MAINTAIN ON TABLE public.vw_admin_dashboard_counts TO authenticated;
GRANT INSERT,SELECT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER,MAINTAIN ON TABLE public.vw_admin_dashboard_counts TO service_role;

CREATE VIEW public.vw_professor_pendencias WITH (security_invoker=true) AS
 SELECT escola_id,
    professor_id,
    profile_id,
    turma_disciplina_id,
    turma_id,
    turma_nome,
    disciplina_id,
    disciplina_nome,
    tipo,
    trimestre,
    avaliacao_id,
    total_alunos,
    notas_lancadas,
    pendentes
   FROM internal.mv_professor_pendencias
  WHERE (escola_id IN ( SELECT eu.escola_id
           FROM public.escola_users eu
          WHERE eu.user_id = auth.uid()));
REVOKE ALL ON TABLE public.vw_professor_pendencias FROM PUBLIC,anon,authenticated,service_role;
GRANT INSERT,SELECT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER,MAINTAIN ON TABLE public.vw_professor_pendencias TO authenticated;
GRANT INSERT,SELECT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER,MAINTAIN ON TABLE public.vw_professor_pendencias TO service_role;

CREATE OR REPLACE FUNCTION internal.get_risco_pedagogico_for_current_user()
 RETURNS SETOF internal.mv_risco_pedagogico_aluno
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT risk
  FROM internal.mv_risco_pedagogico_aluno AS risk
  WHERE auth.role() = 'service_role'
     OR EXISTS (
       SELECT 1
       FROM public.escola_users AS eu
       WHERE eu.escola_id = risk.escola_id
         AND eu.user_id = auth.uid()
         AND eu.tenant_type = 'k12'
         AND lower(trim(coalesce(eu.papel, ''))) = ANY (
           ARRAY[
             'admin',
             'admin_escola',
             'staff_admin',
             'secretaria'
           ]::text[]
         )
     );
$function$;

REVOKE ALL ON FUNCTION internal.get_risco_pedagogico_for_current_user() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION internal.get_risco_pedagogico_for_current_user() TO authenticated;
GRANT EXECUTE ON FUNCTION internal.get_risco_pedagogico_for_current_user() TO service_role;

CREATE VIEW public.vw_risco_pedagogico_aluno WITH (security_invoker=true) AS
 SELECT escola_id,
    matricula_id,
    aluno_id,
    turma_id,
    attendance_records_30d,
    absence_records_30d,
    consecutive_absences,
    attendance_rate_30d,
    terms_with_grades,
    current_grade_rate,
    previous_grade_rate,
    grade_drop_points,
    risk_score,
    data_coverage,
    risk_level,
    risk_reasons,
    calculated_at
   FROM internal.get_risco_pedagogico_for_current_user() get_risco_pedagogico_for_current_user(escola_id, matricula_id, aluno_id, turma_id, attendance_records_30d, absence_records_30d, consecutive_absences, attendance_rate_30d, terms_with_grades, current_grade_rate, previous_grade_rate, grade_drop_points, risk_score, data_coverage, risk_level, risk_reasons, calculated_at);
REVOKE ALL ON TABLE public.vw_risco_pedagogico_aluno FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON TABLE public.vw_risco_pedagogico_aluno TO authenticated;
GRANT SELECT ON TABLE public.vw_risco_pedagogico_aluno TO service_role;

CREATE OR REPLACE FUNCTION public.get_teacher_compliance_status(p_teacher_ids uuid[], p_trimestre_id uuid)
 RETURNS TABLE(teacher_id uuid, status text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_escola_id uuid;
  v_ano_letivo_id uuid;
BEGIN
  IF p_teacher_ids IS NULL OR array_length(p_teacher_ids, 1) IS NULL THEN
    RETURN;
  END IF;

  SELECT escola_id, ano_letivo_id INTO v_escola_id, v_ano_letivo_id
  FROM public.periodos_letivos
  WHERE id = p_trimestre_id;

  IF v_escola_id IS NULL OR (NOT internal.klasse_grade_trusted() AND (v_escola_id IS DISTINCT FROM public.current_tenant_escola_id() OR (NOT internal.klasse_grade_staff(v_escola_id) AND NOT EXISTS (SELECT 1 FROM public.professores pr JOIN public.escola_users eu ON eu.escola_id=pr.escola_id AND eu.user_id=pr.profile_id AND eu.papel::text='professor' WHERE pr.escola_id=v_escola_id AND pr.profile_id=auth.uid() AND NOT EXISTS (SELECT 1 FROM unnest(p_teacher_ids) x(id) WHERE x.id IS DISTINCT FROM pr.id))))) OR EXISTS (SELECT 1 FROM unnest(p_teacher_ids) x(id) WHERE NOT EXISTS (SELECT 1 FROM public.professores pr WHERE pr.id=x.id AND pr.escola_id=v_escola_id)) THEN
    RAISE EXCEPTION 'ACADEMIC_FORBIDDEN' USING ERRCODE='42501';
  END IF;
  -- Se não encontrar o trimestre, retorna tudo como OK para não alarmar
  IF v_escola_id IS NULL THEN
    RETURN QUERY
    SELECT unnest(p_teacher_ids) AS teacher_id, 'OK'::text AS status;
    RETURN;
  END IF;

  RETURN QUERY
  WITH teachers AS (
    SELECT unnest(p_teacher_ids) AS teacher_id
  ),
  assignments AS (
    -- IMPORTANTE: Filtrar apenas disciplinas que pertencem ao mesmo ano letivo do trimestre consultado
    SELECT td.professor_id AS teacher_id,
           td.id AS turma_disciplina_id,
           td.turma_id
    FROM public.turma_disciplinas td
    JOIN teachers t ON t.teacher_id = td.professor_id
    JOIN public.turmas tu ON tu.id = td.turma_id
    WHERE td.escola_id = v_escola_id
      AND tu.ano_letivo_id = v_ano_letivo_id -- Vínculo forte com o ano do trimestre
  ),
  matriculas AS (
    -- Apenas alunos ativos no ano em questão
    SELECT m.turma_id,
           COUNT(*)::int AS active_count
    FROM public.matriculas m
    WHERE m.escola_id = v_escola_id
      AND m.status IN ('ativo', 'ativa', 'active')
    GROUP BY m.turma_id
  ),
  avaliacoes AS (
    SELECT a.id,
           a.turma_disciplina_id
    FROM public.avaliacoes a
    WHERE a.escola_id = v_escola_id
      AND a.periodo_letivo_id = p_trimestre_id
      AND upper(a.tipo) = 'MAC'
  ),
  notas AS (
    SELECT n.avaliacao_id,
           COUNT(DISTINCT n.matricula_id)::int AS notas_count
    FROM public.notas n
    WHERE n.escola_id = v_escola_id
    GROUP BY n.avaliacao_id
  ),
  per_assignment AS (
    SELECT a.teacher_id,
           a.turma_disciplina_id,
           COALESCE(m.active_count, 0) AS active_count,
           av.id AS avaliacao_id,
           COALESCE(n.notas_count, 0) AS notas_count
    FROM assignments a
    LEFT JOIN matriculas m ON m.turma_id = a.turma_id
    LEFT JOIN avaliacoes av ON av.turma_disciplina_id = a.turma_disciplina_id
    LEFT JOIN notas n ON n.avaliacao_id = av.id
  ),
  status_by_teacher AS (
    SELECT pa.teacher_id,
           MAX(
             CASE
               -- Se não houver alunos na turma, não há pendência
               WHEN pa.active_count = 0 THEN 0
               -- Se não houver avaliação criada, é crítico (2)
               WHEN pa.avaliacao_id IS NULL THEN 2
               -- Se faltarem notas de alunos, é crítico (2)
               WHEN pa.notas_count < pa.active_count THEN 2
               ELSE 0
             END
           ) AS status_code
    FROM per_assignment pa
    GROUP BY pa.teacher_id
  )
  SELECT t.teacher_id,
         CASE
           WHEN s.status_code IS NULL OR s.status_code = 0 THEN 'OK'
           ELSE 'CRITICAL'
         END AS status
  FROM teachers t
  LEFT JOIN status_by_teacher s ON s.teacher_id = t.teacher_id;
END;
$function$;

REVOKE ALL ON FUNCTION public.get_teacher_compliance_status(uuid[],uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.get_teacher_compliance_status(uuid[],uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_teacher_compliance_status(uuid[],uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.klasse_student_academic_status(p_student_id uuid)
 RETURNS TABLE(aluno_id uuid, aluno_nome text, matricula_status text, turma_id uuid, turma_nome text, ano_letivo integer, media_notas numeric, percentual_presenca numeric, total_avaliacoes bigint)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  WITH tenant AS (
    SELECT public.klasse_integration_escola_id(ARRAY[
      'admin','staff_admin','admin_escola','admin_secretaria','secretaria',
      'secretaria_financeiro','admin_financeiro','professor'
    ]) AS escola_id
  ), enrollment AS (
    SELECT m.*
    FROM tenant x
    JOIN public.matriculas m ON m.aluno_id = p_student_id AND m.escola_id = x.escola_id
    WHERE x.escola_id IS NOT NULL
    ORDER BY (m.status IN ('ativo','ativa')) DESC, m.ano_letivo DESC NULLS LAST, m.created_at DESC
    LIMIT 1
  ), grade_stats AS (
    SELECT n.matricula_id, ROUND(AVG(n.valor), 2) AS media, COUNT(*) AS total
    FROM public.notas n JOIN enrollment e ON e.id = n.matricula_id AND e.escola_id = n.escola_id
    GROUP BY n.matricula_id
  ), attendance AS (
    SELECT f.matricula_id,
      CASE WHEN COUNT(*) = 0 THEN 0 ELSE ROUND(100 * COUNT(*) FILTER (WHERE f.status = 'presente')::numeric / COUNT(*), 2) END AS pct
    FROM public.frequencias f JOIN enrollment e ON e.id = f.matricula_id AND e.escola_id = f.escola_id
    GROUP BY f.matricula_id
  )
  SELECT a.id, COALESCE(NULLIF(a.nome_completo, ''), a.nome), e.status,
         e.turma_id, t.nome, e.ano_letivo, COALESCE(g.media, 0), COALESCE(att.pct, 0), COALESCE(g.total, 0)
  FROM enrollment e
  JOIN public.alunos a ON a.id = e.aluno_id AND a.escola_id = e.escola_id
  LEFT JOIN public.turmas t ON t.id = e.turma_id AND t.escola_id = e.escola_id
  LEFT JOIN grade_stats g ON g.matricula_id = e.id
  LEFT JOIN attendance att ON att.matricula_id = e.id
$function$;

REVOKE ALL ON FUNCTION public.klasse_student_academic_status(uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.klasse_student_academic_status(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.klasse_student_academic_status(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.klasse_teachers_with_grades(p_start_date date DEFAULT (CURRENT_DATE - 30), p_end_date date DEFAULT CURRENT_DATE)
 RETURNS TABLE(professor_id uuid, professor_nome text, turmas_com_notas bigint, avaliacoes_com_notas bigint, notas_lancadas bigint, ultimo_lancamento timestamp with time zone)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  WITH tenant AS (
    SELECT public.klasse_integration_escola_id(ARRAY[
      'admin','staff_admin','admin_escola','admin_secretaria','secretaria',
      'secretaria_financeiro','admin_financeiro'
    ]) AS escola_id
  )
  SELECT pr.id, COALESCE(NULLIF(p.nome, ''), p.email, 'Professor'),
         COUNT(DISTINCT td.turma_id), COUNT(DISTINCT av.id), COUNT(DISTINCT n.id), MAX(n.created_at)
  FROM tenant x
  JOIN public.turma_disciplinas td ON td.escola_id = x.escola_id AND td.professor_id IS NOT NULL
  JOIN public.professores pr ON pr.id = td.professor_id AND pr.escola_id = x.escola_id
  JOIN public.profiles p ON p.user_id = pr.profile_id
  JOIN public.avaliacoes av ON av.turma_disciplina_id = td.id AND av.escola_id = x.escola_id
  JOIN public.notas n ON n.avaliacao_id = av.id AND n.escola_id = x.escola_id
  WHERE x.escola_id IS NOT NULL
    AND n.created_at::date BETWEEN LEAST(p_start_date, p_end_date) AND GREATEST(p_start_date, p_end_date)
  GROUP BY pr.id, COALESCE(NULLIF(p.nome, ''), p.email, 'Professor')
  ORDER BY 6 DESC, 2
$function$;

REVOKE ALL ON FUNCTION public.klasse_teachers_with_grades(date,date) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.klasse_teachers_with_grades(date,date) TO service_role;
GRANT EXECUTE ON FUNCTION public.klasse_teachers_with_grades(date,date) TO authenticated;

CREATE OR REPLACE FUNCTION public.lancar_notas_batch(p_escola_id uuid, p_turma_id uuid, p_disciplina_id uuid, p_turma_disciplina_id uuid, p_trimestre integer, p_tipo_avaliacao text, p_notas jsonb, p_is_isento boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'auth'
AS $function$
DECLARE
  v_actor_id uuid := public.safe_auth_uid();
  v_claims jsonb := '{}'::jsonb;
  v_is_service_role boolean := false;
  v_is_staff boolean := false;
  v_can_write_pending boolean := false;
  v_professor_id uuid;
  v_turma record;
  v_turma_disciplina record;
  v_assessment_type text;
  v_stage_snapshot jsonb;
  v_disciplina_matriz_id uuid;
  v_ano_ativo boolean := false;
  v_hist_mat uuid;
  v_periodo_letivo_id uuid;
  v_regime jsonb;
  v_escala text;
  v_nota_max numeric(6,2);
  v_avaliacao_id uuid;
  v_matricula_id uuid;
  v_aluno_id uuid;
  v_valor numeric;
  v_rows_to_upsert jsonb[] := '{}';
  nota_record jsonb;
  v_inserted_count bigint := 0;
  v_updated_count bigint := 0;
  v_portal text := 'professor';
  v_guarded boolean := false;
  v_versions jsonb := '{}'::jsonb;
BEGIN
  BEGIN
    v_claims := COALESCE(NULLIF(current_setting('request.jwt.claims', true), '')::jsonb, '{}'::jsonb);
  EXCEPTION WHEN OTHERS THEN
    v_claims := '{}'::jsonb;
  END;

  v_is_service_role :=
    COALESCE(NULLIF(current_setting('request.jwt.claim.role', true), ''), '') = 'service_role'
    OR COALESCE(v_claims->>'role', '') = 'service_role';

  IF p_notas IS NULL OR jsonb_typeof(p_notas) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'DATA: O lote de notas deve ser um array.';
  END IF;

  IF jsonb_array_length(p_notas) < 1 OR jsonb_array_length(p_notas) > 50 THEN
    RAISE EXCEPTION 'DATA: O lote de notas deve conter entre 1 e 50 alunos.';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM (
      SELECT item->>'aluno_id' AS aluno_id
      FROM jsonb_array_elements(p_notas) AS item
      GROUP BY item->>'aluno_id'
      HAVING count(*) > 1
    ) duplicated
  ) THEN
    RAISE EXCEPTION 'DATA: O lote contém aluno_id duplicado.';
  END IF;

  SELECT COALESCE(bool_or(value ? 'expected'), false) INTO v_guarded FROM jsonb_array_elements(p_notas);

  IF p_trimestre NOT BETWEEN 1 AND 3 THEN
    RAISE EXCEPTION 'DATA: Trimestre inválido.';
  END IF;

  IF NULLIF(btrim(COALESCE(p_tipo_avaliacao, '')), '') IS NULL
     OR length(btrim(p_tipo_avaliacao)) > 40 THEN
    RAISE EXCEPTION 'DATA: Tipo de avaliação inválido.';
  END IF;

  IF NOT v_is_service_role THEN
    IF v_actor_id IS NULL THEN
      RAISE EXCEPTION 'AUTH: Utilizador não autenticado.';
    END IF;

    IF public.current_tenant_escola_id() IS DISTINCT FROM p_escola_id THEN
      RAISE EXCEPTION 'AUTH: Escola fora do tenant ativo.';
    END IF;

    v_is_staff := public.user_has_role_in_school(
      p_escola_id,
      ARRAY[
        'secretaria',
        'secretaria_financeiro',
        'admin_financeiro',
        'admin_secretaria',
        'admin_secretario',
        'admin',
        'admin_escola',
        'staff_admin',
        'diretor'
      ]
    );

    -- The existing staff set includes financial roles. Those roles must
    -- NOT gain new powers over a pending academic record.
    -- user_has_role_in_school expands 'secretaria' to financial roles.
    -- For an exceptional pending-grade write we intentionally use exact roles.
    v_can_write_pending := EXISTS (
      SELECT 1 FROM public.escola_users eu
      WHERE eu.escola_id = p_escola_id AND eu.user_id = v_actor_id
        AND eu.papel IN ('secretaria','admin_secretaria','admin_secretario','admin_financeiro','admin','admin_escola','staff_admin','diretor')
    );

    IF NOT v_is_staff THEN
      SELECT p.id
      INTO v_professor_id
      FROM public.professores p
      WHERE p.profile_id = v_actor_id
        AND p.escola_id = p_escola_id
      LIMIT 1;

      IF v_professor_id IS NULL THEN
        RAISE EXCEPTION 'AUTH: Professor não encontrado para este utilizador.';
      END IF;
    ELSE
      v_portal := 'secretaria';
    END IF;
  ELSE
    v_portal := 'service_role';
  END IF;

  SELECT
    t.id,
    t.escola_id,
    t.session_id,
    t.ano_letivo,
    t.status_fecho
  INTO v_turma
  FROM public.turmas t
  WHERE t.id = p_turma_id
    AND t.escola_id = p_escola_id;

  IF v_turma.id IS NULL THEN
    RAISE EXCEPTION 'DATA: Turma não encontrada.';
  END IF;

  IF v_turma.session_id IS NULL THEN
    RAISE EXCEPTION 'DATA: Turma sem vínculo ao ano letivo canónico.';
  END IF;

  SELECT COALESCE(al.ativo, false)
  INTO v_ano_ativo
  FROM public.anos_letivos al
  WHERE al.id = v_turma.session_id
    AND al.escola_id = p_escola_id
    AND al.ano = v_turma.ano_letivo;

  IF NOT COALESCE(v_ano_ativo, false) THEN
    IF jsonb_array_length(p_notas) <> 1 OR v_is_service_role THEN
      RAISE EXCEPTION 'ACADEMIC_YEAR_READ_ONLY: só correção histórica individual autorizada'
        USING ERRCODE='42501';
    END IF;
    SELECT m.id INTO v_hist_mat
    FROM public.matriculas m
    WHERE m.escola_id=p_escola_id AND m.turma_id=p_turma_id
      AND m.session_id=v_turma.session_id
      AND m.aluno_id=(p_notas->0->>'aluno_id')::uuid
      AND public.can_write_historical_grade(p_escola_id,m.id,v_actor_id)
    LIMIT 1;
    IF v_hist_mat IS NULL THEN
      RAISE EXCEPTION 'ACADEMIC_YEAR_READ_ONLY: autorização histórica individual inexistente'
        USING ERRCODE='42501';
    END IF;
  END IF;

  SELECT
    td.id,
    td.professor_id,
    td.curso_matriz_id,
    td.periodos_ativos
  INTO v_turma_disciplina
  FROM public.turma_disciplinas td
  WHERE td.id = p_turma_disciplina_id
    AND td.escola_id = p_escola_id
    AND td.turma_id = p_turma_id;

  IF v_turma_disciplina.id IS NULL THEN
    RAISE EXCEPTION 'DATA: Disciplina não atribuída a esta turma.';
  END IF;
  IF COALESCE(cardinality(v_turma_disciplina.periodos_ativos),0) > 0
     AND NOT p_trimestre = ANY(v_turma_disciplina.periodos_ativos) THEN
    RAISE EXCEPTION 'DATA: Disciplina não lecionada neste trimestre.';
  END IF;

  SELECT cm.disciplina_id
  INTO v_disciplina_matriz_id
  FROM public.curso_matriz cm
  WHERE cm.id = v_turma_disciplina.curso_matriz_id
    AND cm.escola_id = p_escola_id;

  IF v_disciplina_matriz_id IS DISTINCT FROM p_disciplina_id THEN
    RAISE EXCEPTION 'DATA: A disciplina não corresponde à matriz atribuída à turma.';
  END IF;

  IF NOT v_is_service_role AND NOT v_is_staff THEN
    IF v_turma_disciplina.professor_id IS DISTINCT FROM v_professor_id THEN
      IF NOT EXISTS (
        SELECT 1
        FROM public.turma_disciplinas_professores tdp
        WHERE tdp.escola_id = p_escola_id
          AND tdp.turma_id = p_turma_id
          AND tdp.disciplina_id = p_disciplina_id
          AND tdp.professor_id = v_professor_id
      ) THEN
        RAISE EXCEPTION 'AUTH: Professor não atribuído a esta disciplina/turma.';
      END IF;
    END IF;
  END IF;

  IF NOT v_is_service_role AND NOT v_is_staff AND NOT v_guarded THEN
    RAISE EXCEPTION 'GRADE_REVISION_REQUIRED: recarregue a pauta antes de guardar.' USING ERRCODE = '40001';
  END IF;

  -- Stage is a typed curricular offering, never a caller-selected grade type.
  v_assessment_type := internal.raa_offering_assessment_type_v1(p_escola_id,v_turma_disciplina.curso_matriz_id);
  IF v_assessment_type = 'estagio' THEN
    IF EXISTS(SELECT 1 FROM pg_catalog.pg_constraint
      WHERE conrelid='public.modelos_avaliacao'::regclass
        AND conname='raa_typed_model_default_activation_gate_v1') THEN
      RAISE EXCEPTION 'RAA_STAGE_ACTIVATION_PENDING' USING ERRCODE='23514';
    END IF;
    -- Match preparation lock order: turma then offering. Recheck the context
    -- and assignment after waiting; no stale snapshot may authorize a grade.
    PERFORM 1 FROM public.turmas t JOIN public.anos_letivos y
      ON y.id=t.session_id AND y.escola_id=t.escola_id
      WHERE t.id=p_turma_id AND t.escola_id=p_escola_id
        AND t.session_id=v_turma.session_id AND t.ano_letivo=v_turma.ano_letivo
        AND t.status_fecho='ABERTO' AND y.ativo IS TRUE
      FOR SHARE OF t,y;
    IF NOT FOUND THEN RAISE EXCEPTION 'RAA_STAGE_YEAR_LOCKED' USING ERRCODE='23514'; END IF;
    SELECT td.avaliacao_modelo_snapshot INTO v_stage_snapshot
      FROM public.turma_disciplinas td
      WHERE td.id=p_turma_disciplina_id AND td.escola_id=p_escola_id AND td.turma_id=p_turma_id
        AND td.curso_matriz_id=v_turma_disciplina.curso_matriz_id
        AND td.professor_id IS NOT DISTINCT FROM v_turma_disciplina.professor_id
        AND td.periodos_ativos IS NOT DISTINCT FROM v_turma_disciplina.periodos_ativos
      FOR SHARE;
    IF NOT FOUND OR v_stage_snapshot->>'tipo' IS DISTINCT FROM 'estagio'
      OR v_stage_snapshot->>'estado' IS DISTINCT FROM 'resolvido'
      OR internal.raa_offering_assessment_type_v1(p_escola_id,v_turma_disciplina.curso_matriz_id) IS DISTINCT FROM 'estagio'
    THEN RAISE EXCEPTION 'RAA_STAGE_MODEL_REQUIRED' USING ERRCODE='23514'; END IF;
    -- Professional records are not an extension of financial permissions.
    IF v_is_service_role OR (v_is_staff AND NOT EXISTS(
      SELECT 1 FROM public.escola_users eu WHERE eu.escola_id=p_escola_id AND eu.user_id=v_actor_id
      AND eu.papel IN ('secretaria','admin_secretaria','admin_secretario','admin','admin_escola','staff_admin','diretor')
    )) THEN RAISE EXCEPTION 'RAA_STAGE_FORBIDDEN' USING ERRCODE='42501'; END IF;
    -- Stage preparation requires active enrolment; do not inherit the generic
    -- pending/historical staff exception for this new professional path.
    v_can_write_pending := false;
  ELSIF EXISTS(SELECT 1 FROM public.turma_disciplinas td WHERE td.id=p_turma_disciplina_id
    AND td.escola_id=p_escola_id AND td.avaliacao_modelo_snapshot->>'tipo'='estagio') THEN
    RAISE EXCEPTION 'RAA_STAGE_CONTEXT_INVALID' USING ERRCODE='23514';
  END IF;

  SELECT pl.id
  INTO v_periodo_letivo_id
  FROM public.periodos_letivos pl
  WHERE pl.escola_id = p_escola_id
    AND pl.ano_letivo_id = v_turma.session_id
    AND pl.tipo = 'TRIMESTRE'
    AND pl.numero = p_trimestre
    AND pl.offering_id IS NULL
  LIMIT 1;

  IF v_periodo_letivo_id IS NULL THEN
    RAISE EXCEPTION 'DATA: Período letivo não encontrado para o ano selecionado.';
  END IF;

  v_regime := public.resolve_regime_academico(p_turma_id);
  v_escala := COALESCE(v_regime->>'escala', '');

  IF v_escala = 'quantitativa_primario' THEN
    v_nota_max := 10;
  ELSIF v_escala = 'quantitativa_secundario' THEN
    v_nota_max := 20;
  ELSE
    RAISE EXCEPTION 'DATA: A escala académica % não aceita lançamento numérico neste fluxo.', NULLIF(v_escala, '');
  END IF;

  IF v_assessment_type = 'estagio' THEN
    IF v_nota_max IS DISTINCT FROM 20::numeric THEN
      RAISE EXCEPTION 'RAA_STAGE_SCALE_INVALID' USING ERRCODE='23514';
    END IF;
    -- Reject incomplete or mixed instrument sets, not just the requested code.
    IF EXISTS(SELECT 1 FROM public.avaliacoes a
      LEFT JOIN internal.raa_stage_instruments_v1(v_stage_snapshot) k ON k.code=a.tipo
      WHERE a.escola_id=p_escola_id AND a.turma_disciplina_id=p_turma_disciplina_id
        AND a.ano_letivo=v_turma.ano_letivo
        AND (a.periodo_letivo_id IS DISTINCT FROM v_periodo_letivo_id OR a.trimestre IS DISTINCT FROM p_trimestre
          OR k.code IS NULL OR a.peso IS DISTINCT FROM k.peso OR a.nota_max IS DISTINCT FROM 20::numeric))
      OR EXISTS(SELECT 1 FROM internal.raa_stage_instruments_v1(v_stage_snapshot) k
        WHERE NOT EXISTS(SELECT 1 FROM public.avaliacoes a WHERE a.escola_id=p_escola_id
          AND a.turma_disciplina_id=p_turma_disciplina_id AND a.ano_letivo=v_turma.ano_letivo
          AND a.periodo_letivo_id=v_periodo_letivo_id AND a.trimestre=p_trimestre
          AND a.tipo=k.code AND a.peso=k.peso AND a.nota_max=20))
    THEN RAISE EXCEPTION 'RAA_STAGE_INSTRUMENT_CONFLICT' USING ERRCODE='23514'; END IF;
    -- Do not upsert an instrument for a professional offering. Reuse the
    -- prepared row and its frozen weights; a caller cannot create a code.
    SELECT a.id INTO v_avaliacao_id
      FROM public.avaliacoes a
      JOIN internal.raa_stage_instruments_v1(v_stage_snapshot) k ON k.code=a.tipo AND k.peso=a.peso
      WHERE a.escola_id=p_escola_id AND a.turma_disciplina_id=p_turma_disciplina_id
        AND a.ano_letivo=v_turma.ano_letivo AND a.periodo_letivo_id=v_periodo_letivo_id
        AND a.trimestre=p_trimestre AND a.tipo=btrim(p_tipo_avaliacao) AND a.nota_max=20
      FOR SHARE OF a;
    IF NOT FOUND THEN RAISE EXCEPTION 'RAA_STAGE_INSTRUMENT_REQUIRED' USING ERRCODE='23514'; END IF;
  ELSE
  INSERT INTO public.avaliacoes (
    escola_id,
    turma_disciplina_id,
    periodo_letivo_id,
    ano_letivo,
    trimestre,
    nome,
    tipo,
    peso,
    nota_max
  )
  VALUES (
    p_escola_id,
    p_turma_disciplina_id,
    v_periodo_letivo_id,
    v_turma.ano_letivo,
    p_trimestre,
    btrim(p_tipo_avaliacao),
    btrim(p_tipo_avaliacao),
    1,
    v_nota_max
  )
  ON CONFLICT (escola_id, turma_disciplina_id, ano_letivo, trimestre, tipo)
  DO UPDATE SET
    nome = EXCLUDED.nome,
    periodo_letivo_id = EXCLUDED.periodo_letivo_id,
    nota_max = EXCLUDED.nota_max
  RETURNING id INTO v_avaliacao_id;
  END IF;

  FOR nota_record IN SELECT value FROM jsonb_array_elements(p_notas)
  LOOP
    IF jsonb_typeof(nota_record) IS DISTINCT FROM 'object'
       OR NULLIF(nota_record->>'aluno_id', '') IS NULL THEN
      RAISE EXCEPTION 'DATA: aluno_id é obrigatório em todas as notas.';
    END IF;

    BEGIN
      v_aluno_id := (nota_record->>'aluno_id')::uuid;
    EXCEPTION WHEN OTHERS THEN
      RAISE EXCEPTION 'DATA: aluno_id inválido: %.', nota_record->>'aluno_id';
    END;

    IF p_is_isento THEN
      v_valor := NULL;
    ELSIF nota_record->'valor' IS NULL OR jsonb_typeof(nota_record->'valor') = 'null' THEN
      v_valor := NULL;
    ELSE
      BEGIN
        v_valor := (nota_record->>'valor')::numeric;
      EXCEPTION WHEN OTHERS THEN
        RAISE EXCEPTION 'DATA: Nota inválida para o aluno %.', nota_record->>'aluno_id';
      END;

      IF v_valor < 0 OR v_valor > v_nota_max THEN
        RAISE EXCEPTION 'DATA: Nota deve estar entre 0 e % para esta turma.', v_nota_max;
      END IF;
    END IF;

    SELECT m.id
    INTO v_matricula_id
    FROM public.matriculas m
    WHERE m.escola_id = p_escola_id
      AND m.turma_id = p_turma_id
      AND m.aluno_id = v_aluno_id
      AND m.session_id = v_turma.session_id
      AND (
        m.ativo IS TRUE
        OR (
          v_hist_mat=m.id
          AND public.can_write_historical_grade(p_escola_id,m.id,v_actor_id)
        )
        OR (
          v_can_write_pending
          AND m.status = 'pendente'
          AND m.ativo IS FALSE
          AND m.status_fecho_origem IS NULL
          AND NOT EXISTS (
            SELECT 1 FROM public.historico_anos h
            WHERE h.escola_id = m.escola_id AND h.matricula_id = m.id
              AND h.resultado_final IS NOT NULL
          )
        )
      )
    ORDER BY m.ativo DESC, m.created_at DESC
    LIMIT 1;

    IF v_matricula_id IS NULL THEN
      RAISE EXCEPTION 'DATA: Aluno % não possui matrícula ativa nesta turma e ano letivo.', nota_record->>'aluno_id';
    END IF;

    IF v_guarded AND (
      NOT (nota_record ? 'expected') OR
      (nota_record->>'matricula_id') IS DISTINCT FROM v_matricula_id::text OR
      (nota_record->'expected' <> 'null'::jsonb AND (
        jsonb_typeof(nota_record->'expected') IS DISTINCT FROM 'object' OR
        NOT ((nota_record->'expected') ?& ARRAY['id','updated_at','valor','is_isento']) OR
        NULLIF(nota_record->'expected'->>'id','') IS NULL
      ))
    ) THEN
      RAISE EXCEPTION 'GRADE_CONFLICT: a matrícula ou revisão da nota mudou; recarregue a pauta.' USING ERRCODE = '40001';
    END IF;

    v_rows_to_upsert := array_append(
      v_rows_to_upsert,
      jsonb_build_object(
        'escola_id', p_escola_id,
        'avaliacao_id', v_avaliacao_id,
        'matricula_id', v_matricula_id,
        'valor', v_valor,
        'is_isento', COALESCE(p_is_isento, false),
        'expected', nota_record->'expected'
      )
    );
  END LOOP;

  IF v_guarded THEN
    -- UPDATE checks the revision after acquiring the actual row lock. INSERT
    -- accepts only a previously absent row; a concurrent insert is a conflict.
    -- A mismatch rolls back every write in this component batch and its audit.
    WITH incoming AS MATERIALIZED (
      SELECT (value->>'escola_id')::uuid AS escola_id,
             (value->>'avaliacao_id')::uuid AS avaliacao_id,
             (value->>'matricula_id')::uuid AS matricula_id,
             (value->>'valor')::numeric AS valor,
             (value->>'is_isento')::boolean AS is_isento,
             value->'expected' AS expected
      FROM unnest(v_rows_to_upsert) AS value
    ), updated AS (
      UPDATE public.notas n SET valor = i.valor, is_isento = i.is_isento, updated_at = clock_timestamp()
      FROM incoming i
      WHERE i.expected <> 'null'::jsonb
        AND n.escola_id=i.escola_id AND n.avaliacao_id=i.avaliacao_id AND n.matricula_id=i.matricula_id
        AND n.id=(i.expected->>'id')::uuid
        AND n.updated_at IS NOT DISTINCT FROM (i.expected->>'updated_at')::timestamptz
        AND n.valor IS NOT DISTINCT FROM (i.expected->>'valor')::numeric
        AND n.is_isento IS NOT DISTINCT FROM (i.expected->>'is_isento')::boolean
      RETURNING n.id,n.matricula_id,n.valor,n.is_isento,n.updated_at,false AS inserted
    ), inserted AS (
      INSERT INTO public.notas(escola_id,avaliacao_id,matricula_id,valor,is_isento)
      SELECT escola_id,avaliacao_id,matricula_id,valor,is_isento FROM incoming WHERE expected = 'null'::jsonb
      ON CONFLICT (escola_id,matricula_id,avaliacao_id) DO NOTHING
      RETURNING id,matricula_id,valor,is_isento,updated_at,true AS inserted
    ), written AS (
      SELECT * FROM updated UNION ALL SELECT * FROM inserted
    )
    SELECT count(*) FILTER (WHERE inserted), count(*) FILTER (WHERE NOT inserted),
      COALESCE(jsonb_object_agg(matricula_id::text,jsonb_build_object('id',id,'updated_at',updated_at,'valor',valor,'is_isento',is_isento)), '{}'::jsonb)
    INTO v_inserted_count,v_updated_count,v_versions FROM written;
    IF v_inserted_count + v_updated_count <> cardinality(v_rows_to_upsert) THEN
      RAISE EXCEPTION 'GRADE_CONFLICT: outra sessão alterou a pauta; recarregue e reveja a nota.' USING ERRCODE = '40001';
    END IF;
  ELSE
  WITH upserted AS (
    INSERT INTO public.notas (
      escola_id,
      avaliacao_id,
      matricula_id,
      valor,
      is_isento
    )
    SELECT
      (value->>'escola_id')::uuid,
      (value->>'avaliacao_id')::uuid,
      (value->>'matricula_id')::uuid,
      (value->>'valor')::numeric,
      (value->>'is_isento')::boolean
    FROM unnest(v_rows_to_upsert) AS value
    ON CONFLICT (escola_id, matricula_id, avaliacao_id)
    DO UPDATE SET
      valor = EXCLUDED.valor,
      is_isento = EXCLUDED.is_isento,
      updated_at = now()
    RETURNING (xmax = 0) AS inserted
  )
  SELECT
    count(*) FILTER (WHERE inserted),
    count(*) FILTER (WHERE NOT inserted)
  INTO v_inserted_count, v_updated_count
  FROM upserted;
  END IF;

  INSERT INTO public.audit_logs (
    escola_id,
    actor_id,
    action,
    entity,
    entity_id,
    portal,
    details
  )
  VALUES (
    p_escola_id,
    v_actor_id,
    'NOTA_LANCADA_BATCH',
    'notas',
    v_avaliacao_id::text,
    v_portal,
    jsonb_build_object(
      'is_isento', COALESCE(p_is_isento, false),
      'trimestre', p_trimestre,
      'tipo', btrim(p_tipo_avaliacao),
      'turma_id', p_turma_id,
      'disciplina_id', p_disciplina_id,
      'session_id', v_turma.session_id,
      'escala', v_escala,
      'nota_max', v_nota_max,
      'inserted', v_inserted_count,
      'updated', v_updated_count
    )
  );

  RETURN jsonb_build_object(
    'ok', true,
    'inserted', v_inserted_count,
    'updated', v_updated_count,
    'escala', v_escala,
    'nota_max', v_nota_max,
    'versions', v_versions
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.lancar_notas_batch(uuid,uuid,uuid,uuid,integer,text,jsonb,boolean) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.lancar_notas_batch(uuid,uuid,uuid,uuid,integer,text,jsonb,boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.lancar_notas_batch(uuid,uuid,uuid,uuid,integer,text,jsonb,boolean) TO service_role;

CREATE OR REPLACE FUNCTION public.trigger_nota_outbox()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
BEGIN
  IF public.curtume_2025_mfd_mirror_valid(NEW.escola_id,NEW.matricula_id,NEW.avaliacao_id,NEW.valor,NEW.metadata) THEN
    RETURN NEW;
  END IF;
  INSERT INTO public.outbox_events (
    escola_id,
    event_type,
    dedupe_key,
    idempotency_key,
    payload,
    tenant_scope
  )
  VALUES (
    NEW.escola_id,
    'nota_lancada',
    'nota:' || NEW.avaliacao_id::text || ':' || NEW.matricula_id::text,
    'nota:' || NEW.avaliacao_id::text || ':' || NEW.matricula_id::text,
    jsonb_build_object(
      'nota_id', NEW.id,
      'avaliacao_id', NEW.avaliacao_id,
      'matricula_id', NEW.matricula_id,
      'valor', NEW.valor
    ),
    'escola:' || NEW.escola_id::text
  )
  ON CONFLICT (escola_id, dedupe_key) DO NOTHING;

  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public.trigger_nota_outbox() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.trigger_nota_outbox() TO service_role;

CREATE OR REPLACE FUNCTION public.update_pedagogico_from_nota(p_event jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
DECLARE
  v_escola_id uuid := (p_event->>'escola_id')::uuid;
  v_avaliacao_id uuid := (p_event->'payload'->>'avaliacao_id')::uuid;

  v_periodo_letivo_id uuid;
  v_turma_id uuid;
  v_disciplina_id uuid;

BEGIN
  SELECT
    a.periodo_letivo_id,
    td.turma_id,
    cm.disciplina_id
  INTO v_periodo_letivo_id, v_turma_id, v_disciplina_id
  FROM public.avaliacoes a
  JOIN public.turma_disciplinas td ON td.id = a.turma_disciplina_id
  JOIN public.curso_matriz cm ON cm.id = td.curso_matriz_id
  WHERE a.id = v_avaliacao_id
    AND a.escola_id = v_escola_id
  LIMIT 1;

  IF v_periodo_letivo_id IS NULL OR v_turma_id IS NULL OR v_disciplina_id IS NULL THEN
    RETURN;
  END IF;

  -- Recalcula métricas a partir das notas da mesma turma/disciplina/periodo
  WITH base AS (
    SELECT n.valor
    FROM public.notas n
    JOIN public.avaliacoes a2 ON a2.id = n.avaliacao_id
    JOIN public.turma_disciplinas td2 ON td2.id = a2.turma_disciplina_id
    JOIN public.curso_matriz cm2 ON cm2.id = td2.curso_matriz_id
    WHERE n.escola_id = v_escola_id
      AND a2.periodo_letivo_id = v_periodo_letivo_id
      AND td2.turma_id = v_turma_id
      AND cm2.disciplina_id = v_disciplina_id
  )
  INSERT INTO public.aggregates_pedagogico (
    escola_id, periodo_letivo_id, turma_id, disciplina_id,
    media_geral, maior_nota, menor_nota, total_lancamentos,
    sync_status, sync_updated_at, updated_at
  )
  SELECT
    v_escola_id, v_periodo_letivo_id, v_turma_id, v_disciplina_id,
    ROUND(AVG(valor)::numeric, 2),
    MAX(valor),
    MIN(valor),
    COUNT(*),
    'synced', now(), now()
  FROM base
  ON CONFLICT (escola_id, periodo_letivo_id, turma_id, disciplina_id)
  DO UPDATE SET
    media_geral = EXCLUDED.media_geral,
    maior_nota = EXCLUDED.maior_nota,
    menor_nota = EXCLUDED.menor_nota,
    total_lancamentos = EXCLUDED.total_lancamentos,
    sync_status = 'synced',
    sync_updated_at = now(),
    updated_at = now();
END;
$function$;

REVOKE ALL ON FUNCTION public.update_pedagogico_from_nota(jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.update_pedagogico_from_nota(jsonb) TO PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER notas_outbox_insert AFTER INSERT ON public.notas FOR EACH ROW EXECUTE FUNCTION public.trigger_nota_outbox();
RESET search_path;
