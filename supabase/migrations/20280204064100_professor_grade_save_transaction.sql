-- PR #641: atomic grade-save and nullable grade consumer contract.
-- Installed PostgreSQL 17 catalog inspected 2026-12-10. No historical replay.
-- All SQL is transactional; existing materialized projections are rebuilt with identical names, indexes and grants.
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='60s';
SET LOCAL search_path=pg_catalog;
DO $preflight$ BEGIN
 IF current_user <> 'postgres' THEN RAISE EXCEPTION 'GRADE_MIGRATION_OWNER_MISMATCH'; END IF;
 IF NOT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid='public.notas'::regclass AND attname='valor' AND attnotnull AND NOT attisdropped) THEN RAISE EXCEPTION 'GRADE_MIGRATION_COLUMN_DRIFT'; END IF;
 IF md5(pg_get_viewdef('internal.mv_admin_dashboard_counts'::regclass,true)) IS DISTINCT FROM 'cebc78220b4bf5889196daab8c9695fc' THEN RAISE EXCEPTION 'GRADE_MIGRATION_VIEW_DRIFT: internal.mv_admin_dashboard_counts'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_class c WHERE c.oid='internal.mv_admin_dashboard_counts'::regclass AND pg_get_userbyid(c.relowner)='postgres' AND ARRAY(SELECT x::text FROM unnest(c.relacl) x ORDER BY x::text COLLATE "C")=ARRAY['anon=arwdDxtm/postgres','authenticated=arwdDxtm/postgres','postgres=arwdDxtm/postgres','service_role=arwdDxtm/postgres']::text[] AND c.relispopulated AND c.relkind='m' AND c.reloptions IS NOT DISTINCT FROM NULL::text[]) THEN RAISE EXCEPTION 'GRADE_MIGRATION_VIEW_ACL_DRIFT: internal.mv_admin_dashboard_counts'; END IF;
 IF EXISTS(SELECT 1 FROM pg_attribute a WHERE a.attrelid='internal.mv_admin_dashboard_counts'::regclass AND a.attnum>0 AND NOT a.attisdropped AND (a.attacl IS NOT NULL OR col_description(a.attrelid,a.attnum) IS NOT NULL)) OR obj_description('internal.mv_admin_dashboard_counts'::regclass,'pg_class') IS NOT NULL THEN RAISE EXCEPTION 'GRADE_MIGRATION_VIEW_METADATA_DRIFT: internal.mv_admin_dashboard_counts'; END IF;
 IF (SELECT count(*) FROM pg_index WHERE indrelid='internal.mv_admin_dashboard_counts'::regclass)<>1 THEN RAISE EXCEPTION 'GRADE_MIGRATION_INDEX_DRIFT: internal.mv_admin_dashboard_counts'; END IF;
 IF pg_get_indexdef('internal.ux_mv_admin_dashboard_counts'::regclass) IS DISTINCT FROM 'CREATE UNIQUE INDEX ux_mv_admin_dashboard_counts ON internal.mv_admin_dashboard_counts USING btree (escola_id)' THEN RAISE EXCEPTION 'GRADE_MIGRATION_INDEX_DRIFT: ux_mv_admin_dashboard_counts'; END IF;
 IF md5(pg_get_viewdef('internal.mv_professor_pendencias'::regclass,true)) IS DISTINCT FROM '729a685e46b17cd17b7b370d5215334d' THEN RAISE EXCEPTION 'GRADE_MIGRATION_VIEW_DRIFT: internal.mv_professor_pendencias'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_class c WHERE c.oid='internal.mv_professor_pendencias'::regclass AND pg_get_userbyid(c.relowner)='postgres' AND ARRAY(SELECT x::text FROM unnest(c.relacl) x ORDER BY x::text COLLATE "C")=ARRAY['authenticated=r/postgres','postgres=arwdDxtm/postgres','service_role=r/postgres']::text[] AND c.relispopulated AND c.relkind='m' AND c.reloptions IS NOT DISTINCT FROM NULL::text[]) THEN RAISE EXCEPTION 'GRADE_MIGRATION_VIEW_ACL_DRIFT: internal.mv_professor_pendencias'; END IF;
 IF EXISTS(SELECT 1 FROM pg_attribute a WHERE a.attrelid='internal.mv_professor_pendencias'::regclass AND a.attnum>0 AND NOT a.attisdropped AND (a.attacl IS NOT NULL OR col_description(a.attrelid,a.attnum) IS NOT NULL)) OR obj_description('internal.mv_professor_pendencias'::regclass,'pg_class') IS NOT NULL THEN RAISE EXCEPTION 'GRADE_MIGRATION_VIEW_METADATA_DRIFT: internal.mv_professor_pendencias'; END IF;
 IF (SELECT count(*) FROM pg_index WHERE indrelid='internal.mv_professor_pendencias'::regclass)<>2 THEN RAISE EXCEPTION 'GRADE_MIGRATION_INDEX_DRIFT: internal.mv_professor_pendencias'; END IF;
 IF pg_get_indexdef('internal.idx_mv_professor_pendencias_escola_turma'::regclass) IS DISTINCT FROM 'CREATE INDEX idx_mv_professor_pendencias_escola_turma ON internal.mv_professor_pendencias USING btree (escola_id, turma_id)' THEN RAISE EXCEPTION 'GRADE_MIGRATION_INDEX_DRIFT: idx_mv_professor_pendencias_escola_turma'; END IF;
 IF pg_get_indexdef('internal.ux_mv_professor_pendencias'::regclass) IS DISTINCT FROM 'CREATE UNIQUE INDEX ux_mv_professor_pendencias ON internal.mv_professor_pendencias USING btree (escola_id, turma_disciplina_id, tipo, trimestre)' THEN RAISE EXCEPTION 'GRADE_MIGRATION_INDEX_DRIFT: ux_mv_professor_pendencias'; END IF;
 IF md5(pg_get_viewdef('internal.mv_risco_pedagogico_aluno'::regclass,true)) IS DISTINCT FROM 'acf8b73aff10fdbe1018ddd7f9ed6b7f' THEN RAISE EXCEPTION 'GRADE_MIGRATION_VIEW_DRIFT: internal.mv_risco_pedagogico_aluno'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_class c WHERE c.oid='internal.mv_risco_pedagogico_aluno'::regclass AND pg_get_userbyid(c.relowner)='postgres' AND ARRAY(SELECT x::text FROM unnest(c.relacl) x ORDER BY x::text COLLATE "C")=ARRAY['postgres=arwdDxtm/postgres','service_role=r/postgres']::text[] AND c.relispopulated AND c.relkind='m' AND c.reloptions IS NOT DISTINCT FROM NULL::text[]) THEN RAISE EXCEPTION 'GRADE_MIGRATION_VIEW_ACL_DRIFT: internal.mv_risco_pedagogico_aluno'; END IF;
 IF EXISTS(SELECT 1 FROM pg_attribute a WHERE a.attrelid='internal.mv_risco_pedagogico_aluno'::regclass AND a.attnum>0 AND NOT a.attisdropped AND (a.attacl IS NOT NULL OR col_description(a.attrelid,a.attnum) IS NOT NULL)) OR obj_description('internal.mv_risco_pedagogico_aluno'::regclass,'pg_class') IS NOT NULL THEN RAISE EXCEPTION 'GRADE_MIGRATION_VIEW_METADATA_DRIFT: internal.mv_risco_pedagogico_aluno'; END IF;
 IF (SELECT count(*) FROM pg_index WHERE indrelid='internal.mv_risco_pedagogico_aluno'::regclass)<>1 THEN RAISE EXCEPTION 'GRADE_MIGRATION_INDEX_DRIFT: internal.mv_risco_pedagogico_aluno'; END IF;
 IF pg_get_indexdef('internal.ux_mv_risco_pedagogico_aluno'::regclass) IS DISTINCT FROM 'CREATE UNIQUE INDEX ux_mv_risco_pedagogico_aluno ON internal.mv_risco_pedagogico_aluno USING btree (escola_id, matricula_id)' THEN RAISE EXCEPTION 'GRADE_MIGRATION_INDEX_DRIFT: ux_mv_risco_pedagogico_aluno'; END IF;
 IF md5(pg_get_viewdef('public.vw_admin_dashboard_counts'::regclass,true)) IS DISTINCT FROM '84cbbd96d2d4c1fab24532139506b650' THEN RAISE EXCEPTION 'GRADE_MIGRATION_VIEW_DRIFT: public.vw_admin_dashboard_counts'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_class c WHERE c.oid='public.vw_admin_dashboard_counts'::regclass AND pg_get_userbyid(c.relowner)='postgres' AND ARRAY(SELECT x::text FROM unnest(c.relacl) x ORDER BY x::text COLLATE "C")=ARRAY['authenticated=arwdDxtm/postgres','postgres=arwdDxtm/postgres','service_role=arwdDxtm/postgres']::text[] AND c.relispopulated AND c.relkind='v' AND c.reloptions IS NOT DISTINCT FROM ARRAY['security_invoker=true']::text[]) THEN RAISE EXCEPTION 'GRADE_MIGRATION_VIEW_ACL_DRIFT: public.vw_admin_dashboard_counts'; END IF;
 IF EXISTS(SELECT 1 FROM pg_attribute a WHERE a.attrelid='public.vw_admin_dashboard_counts'::regclass AND a.attnum>0 AND NOT a.attisdropped AND (a.attacl IS NOT NULL OR col_description(a.attrelid,a.attnum) IS NOT NULL)) OR obj_description('public.vw_admin_dashboard_counts'::regclass,'pg_class') IS NOT NULL THEN RAISE EXCEPTION 'GRADE_MIGRATION_VIEW_METADATA_DRIFT: public.vw_admin_dashboard_counts'; END IF;
 IF (SELECT count(*) FROM pg_index WHERE indrelid='public.vw_admin_dashboard_counts'::regclass)<>0 THEN RAISE EXCEPTION 'GRADE_MIGRATION_INDEX_DRIFT: public.vw_admin_dashboard_counts'; END IF;
 IF md5(pg_get_viewdef('public.vw_professor_pendencias'::regclass,true)) IS DISTINCT FROM '5dd8bd2baa2c9ddfc239fa949fd66d48' THEN RAISE EXCEPTION 'GRADE_MIGRATION_VIEW_DRIFT: public.vw_professor_pendencias'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_class c WHERE c.oid='public.vw_professor_pendencias'::regclass AND pg_get_userbyid(c.relowner)='postgres' AND ARRAY(SELECT x::text FROM unnest(c.relacl) x ORDER BY x::text COLLATE "C")=ARRAY['authenticated=arwdDxtm/postgres','postgres=arwdDxtm/postgres','service_role=arwdDxtm/postgres']::text[] AND c.relispopulated AND c.relkind='v' AND c.reloptions IS NOT DISTINCT FROM ARRAY['security_invoker=true']::text[]) THEN RAISE EXCEPTION 'GRADE_MIGRATION_VIEW_ACL_DRIFT: public.vw_professor_pendencias'; END IF;
 IF EXISTS(SELECT 1 FROM pg_attribute a WHERE a.attrelid='public.vw_professor_pendencias'::regclass AND a.attnum>0 AND NOT a.attisdropped AND (a.attacl IS NOT NULL OR col_description(a.attrelid,a.attnum) IS NOT NULL)) OR obj_description('public.vw_professor_pendencias'::regclass,'pg_class') IS NOT NULL THEN RAISE EXCEPTION 'GRADE_MIGRATION_VIEW_METADATA_DRIFT: public.vw_professor_pendencias'; END IF;
 IF (SELECT count(*) FROM pg_index WHERE indrelid='public.vw_professor_pendencias'::regclass)<>0 THEN RAISE EXCEPTION 'GRADE_MIGRATION_INDEX_DRIFT: public.vw_professor_pendencias'; END IF;
 IF md5(pg_get_viewdef('public.vw_risco_pedagogico_aluno'::regclass,true)) IS DISTINCT FROM '099358ea56d91fbb0e4397dc2ec438b1' THEN RAISE EXCEPTION 'GRADE_MIGRATION_VIEW_DRIFT: public.vw_risco_pedagogico_aluno'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_class c WHERE c.oid='public.vw_risco_pedagogico_aluno'::regclass AND pg_get_userbyid(c.relowner)='postgres' AND ARRAY(SELECT x::text FROM unnest(c.relacl) x ORDER BY x::text COLLATE "C")=ARRAY['authenticated=r/postgres','postgres=arwdDxtm/postgres','service_role=r/postgres']::text[] AND c.relispopulated AND c.relkind='v' AND c.reloptions IS NOT DISTINCT FROM ARRAY['security_invoker=true']::text[]) THEN RAISE EXCEPTION 'GRADE_MIGRATION_VIEW_ACL_DRIFT: public.vw_risco_pedagogico_aluno'; END IF;
 IF EXISTS(SELECT 1 FROM pg_attribute a WHERE a.attrelid='public.vw_risco_pedagogico_aluno'::regclass AND a.attnum>0 AND NOT a.attisdropped AND (a.attacl IS NOT NULL OR col_description(a.attrelid,a.attnum) IS NOT NULL)) OR obj_description('public.vw_risco_pedagogico_aluno'::regclass,'pg_class') IS NOT NULL THEN RAISE EXCEPTION 'GRADE_MIGRATION_VIEW_METADATA_DRIFT: public.vw_risco_pedagogico_aluno'; END IF;
 IF (SELECT count(*) FROM pg_index WHERE indrelid='public.vw_risco_pedagogico_aluno'::regclass)<>0 THEN RAISE EXCEPTION 'GRADE_MIGRATION_INDEX_DRIFT: public.vw_risco_pedagogico_aluno'; END IF;
 IF md5(pg_get_functiondef('public.get_teacher_compliance_status(uuid[],uuid)'::regprocedure)) IS DISTINCT FROM '09ab348e4a4b7dae87031938062f7f26' OR NOT EXISTS(SELECT 1 FROM pg_proc p WHERE p.oid='public.get_teacher_compliance_status(uuid[],uuid)'::regprocedure AND pg_get_userbyid(p.proowner)='postgres' AND ARRAY(SELECT x::text FROM unnest(p.proacl) x ORDER BY x::text COLLATE "C")=ARRAY['authenticated=X/postgres','postgres=X/postgres','service_role=X/postgres']::text[]) THEN RAISE EXCEPTION 'GRADE_MIGRATION_FUNCTION_DRIFT: public.get_teacher_compliance_status(uuid[],uuid)'; END IF;
 IF md5(pg_get_functiondef('public.klasse_student_academic_status(uuid)'::regprocedure)) IS DISTINCT FROM 'deac2b48f4fa228e09c202f03764c97e' OR NOT EXISTS(SELECT 1 FROM pg_proc p WHERE p.oid='public.klasse_student_academic_status(uuid)'::regprocedure AND pg_get_userbyid(p.proowner)='postgres' AND ARRAY(SELECT x::text FROM unnest(p.proacl) x ORDER BY x::text COLLATE "C")=ARRAY['authenticated=X/postgres','postgres=X/postgres','service_role=X/postgres']::text[]) THEN RAISE EXCEPTION 'GRADE_MIGRATION_FUNCTION_DRIFT: public.klasse_student_academic_status(uuid)'; END IF;
 IF md5(pg_get_functiondef('public.klasse_teachers_with_grades(date,date)'::regprocedure)) IS DISTINCT FROM '9aaef04d1ece4d3fcf014b7b8e5d31ed' OR NOT EXISTS(SELECT 1 FROM pg_proc p WHERE p.oid='public.klasse_teachers_with_grades(date,date)'::regprocedure AND pg_get_userbyid(p.proowner)='postgres' AND ARRAY(SELECT x::text FROM unnest(p.proacl) x ORDER BY x::text COLLATE "C")=ARRAY['authenticated=X/postgres','postgres=X/postgres','service_role=X/postgres']::text[]) THEN RAISE EXCEPTION 'GRADE_MIGRATION_FUNCTION_DRIFT: public.klasse_teachers_with_grades(date,date)'; END IF;
 IF md5(pg_get_functiondef('public.lancar_notas_batch(uuid,uuid,uuid,uuid,integer,text,jsonb,boolean)'::regprocedure)) IS DISTINCT FROM '32b06e2b5f0852d55e0ac7fff3b82e5f' OR NOT EXISTS(SELECT 1 FROM pg_proc p WHERE p.oid='public.lancar_notas_batch(uuid,uuid,uuid,uuid,integer,text,jsonb,boolean)'::regprocedure AND pg_get_userbyid(p.proowner)='postgres' AND ARRAY(SELECT x::text FROM unnest(p.proacl) x ORDER BY x::text COLLATE "C")=ARRAY['authenticated=X/postgres','postgres=X/postgres','service_role=X/postgres']::text[]) THEN RAISE EXCEPTION 'GRADE_MIGRATION_FUNCTION_DRIFT: public.lancar_notas_batch(uuid,uuid,uuid,uuid,integer,text,jsonb,boolean)'; END IF;
 IF md5(pg_get_functiondef('public.trigger_nota_outbox()'::regprocedure)) IS DISTINCT FROM '3c42c6bf74f4501a0db402caa06ab0b0' OR NOT EXISTS(SELECT 1 FROM pg_proc p WHERE p.oid='public.trigger_nota_outbox()'::regprocedure AND pg_get_userbyid(p.proowner)='postgres' AND ARRAY(SELECT x::text FROM unnest(p.proacl) x ORDER BY x::text COLLATE "C")=ARRAY['postgres=X/postgres','service_role=X/postgres']::text[]) THEN RAISE EXCEPTION 'GRADE_MIGRATION_FUNCTION_DRIFT: public.trigger_nota_outbox()'; END IF;
 IF md5(pg_get_functiondef('public.update_pedagogico_from_nota(jsonb)'::regprocedure)) IS DISTINCT FROM 'f5271113c74e3315e57a958e32ca692b' OR NOT EXISTS(SELECT 1 FROM pg_proc p WHERE p.oid='public.update_pedagogico_from_nota(jsonb)'::regprocedure AND pg_get_userbyid(p.proowner)='postgres' AND ARRAY(SELECT x::text FROM unnest(p.proacl) x ORDER BY x::text COLLATE "C")=ARRAY['=X/postgres','anon=X/postgres','authenticated=X/postgres','postgres=X/postgres','service_role=X/postgres']::text[]) THEN RAISE EXCEPTION 'GRADE_MIGRATION_FUNCTION_DRIFT: public.update_pedagogico_from_nota(jsonb)'; END IF;
 IF md5(pg_get_functiondef('internal.get_risco_pedagogico_for_current_user()'::regprocedure)) IS DISTINCT FROM 'c4e8062163f931e1dca97f4a7403b702' OR NOT EXISTS(SELECT 1 FROM pg_proc p WHERE p.oid='internal.get_risco_pedagogico_for_current_user()'::regprocedure AND pg_get_userbyid(p.proowner)='postgres' AND ARRAY(SELECT x::text FROM unnest(p.proacl) x ORDER BY x::text COLLATE "C")=ARRAY['authenticated=X/postgres','postgres=X/postgres','service_role=X/postgres']::text[]) THEN RAISE EXCEPTION 'GRADE_MIGRATION_FUNCTION_DRIFT: internal.get_risco_pedagogico_for_current_user()'; END IF;
 IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid='public.notas'::regclass AND tgname='notas_outbox_insert' AND tgfoid='public.trigger_nota_outbox()'::regprocedure AND NOT tgisinternal AND tgtype=5 AND tgenabled='O') THEN RAISE EXCEPTION 'GRADE_MIGRATION_OUTBOX_DRIFT'; END IF;
END $preflight$;
-- RESTRICT makes an unreviewed dependency a transaction failure rather than deleting it.
DROP VIEW public.vw_professor_pendencias RESTRICT;
DROP VIEW public.vw_risco_pedagogico_aluno RESTRICT;
DROP FUNCTION internal.get_risco_pedagogico_for_current_user() RESTRICT;
DROP MATERIALIZED VIEW internal.mv_admin_dashboard_counts RESTRICT;
DROP MATERIALIZED VIEW internal.mv_professor_pendencias RESTRICT;
DROP MATERIALIZED VIEW internal.mv_risco_pedagogico_aluno RESTRICT;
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
            count(n.id) FILTER (WHERE n.valor IS NOT NULL OR n.is_isento IS TRUE) AS avaliacoes_total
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
     LEFT JOIN public.notas n ON ag.avaliacao_ids IS NOT NULL AND n.escola_id = b.escola_id AND (n.avaliacao_id = ANY (ag.avaliacao_ids)) AND (n.valor IS NOT NULL OR n.is_isento IS TRUE)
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
          WHERE COALESCE(n.is_isento, false) = false AND n.valor IS NOT NULL AND a.trimestre IS NOT NULL AND a.nota_max > 0::numeric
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

CREATE OR REPLACE VIEW public.vw_admin_dashboard_counts WITH (security_invoker=true) AS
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
    ( SELECT count(n.id) FILTER (WHERE n.valor IS NOT NULL OR n.is_isento IS TRUE)::integer AS count
           FROM public.notas n
             JOIN public.matriculas m ON m.id = n.matricula_id
             JOIN public.turmas t ON t.id = m.turma_id
          WHERE m.escola_id = e.id AND t.ano_letivo = al.ano) AS avaliacoes_total
   FROM public.escolas e
     LEFT JOIN public.anos_letivos al ON al.escola_id = e.id AND al.ativo = true;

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
    WHERE n.escola_id = v_escola_id AND (n.valor IS NOT NULL OR n.is_isento IS TRUE)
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
    SELECT n.matricula_id, ROUND(AVG(n.valor), 2) AS media, COUNT(n.valor) AS total
    FROM public.notas n JOIN enrollment e ON e.id = n.matricula_id AND e.escola_id = n.escola_id
    GROUP BY n.matricula_id
  ), attendance AS (
    SELECT f.matricula_id,
      CASE WHEN COUNT(*) = 0 THEN 0 ELSE ROUND(100 * COUNT(*) FILTER (WHERE f.status = 'presente')::numeric / COUNT(*), 2) END AS pct
    FROM public.frequencias f JOIN enrollment e ON e.id = f.matricula_id AND e.escola_id = f.escola_id
    GROUP BY f.matricula_id
  )
  SELECT a.id, COALESCE(NULLIF(a.nome_completo, ''), a.nome), e.status,
         e.turma_id, t.nome, e.ano_letivo, g.media, COALESCE(att.pct, 0), COALESCE(g.total, 0)
  FROM enrollment e
  JOIN public.alunos a ON a.id = e.aluno_id AND a.escola_id = e.escola_id
  LEFT JOIN public.turmas t ON t.id = e.turma_id AND t.escola_id = e.escola_id
  LEFT JOIN grade_stats g ON g.matricula_id = e.id
  LEFT JOIN attendance att ON att.matricula_id = e.id
$function$;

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
    AND (n.valor IS NOT NULL OR n.is_isento IS TRUE)
    AND n.created_at::date BETWEEN LEAST(p_start_date, p_end_date) AND GREATEST(p_start_date, p_end_date)
  GROUP BY pr.id, COALESCE(NULLIF(p.nome, ''), p.email, 'Professor')
  ORDER BY 6 DESC, 2
$function$;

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
    COUNT(valor),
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

CREATE OR REPLACE FUNCTION public.trigger_nota_outbox()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
DECLARE
  v_key text;
BEGIN
  -- A blank inserted revision is not a numeric launch. Recompute the existing
  -- projection on a transition across NULL; no new event family or notification.
  IF TG_OP='INSERT' THEN
    IF NEW.valor IS NULL THEN RETURN NEW; END IF;
    v_key := 'nota:' || NEW.avaliacao_id::text || ':' || NEW.matricula_id::text;
  ELSE
    IF (OLD.valor IS NULL) = (NEW.valor IS NULL) THEN RETURN NEW; END IF;
    -- One recompute per evaluation/transaction, not one per cleared mark.
    v_key := 'nota:revision:' || NEW.avaliacao_id::text || ':' || txid_current()::text;
  END IF;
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
    v_key,
    v_key,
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

DROP TRIGGER notas_outbox_insert ON public.notas;
CREATE TRIGGER notas_outbox_insert AFTER INSERT OR UPDATE OF valor,is_isento ON public.notas FOR EACH ROW EXECUTE FUNCTION public.trigger_nota_outbox();
-- Retain the old prohibition on manufacturing an empty grade record. A
-- cleared existing revision or explicit exemption is distinct from a new blank.
CREATE FUNCTION internal.guard_empty_grade_insert_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $guard$
BEGIN
 IF NEW.valor IS NULL AND NEW.is_isento IS DISTINCT FROM TRUE THEN
  RAISE EXCEPTION 'GRADE_EMPTY_INSERT: uma nota nova necessita de valor ou isenção explícita.' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
REVOKE ALL ON FUNCTION internal.guard_empty_grade_insert_v1() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER a_02_guard_empty_grade_insert_v1 BEFORE INSERT ON public.notas
FOR EACH ROW EXECUTE FUNCTION internal.guard_empty_grade_insert_v1();
ALTER TABLE public.notas ALTER COLUMN valor DROP NOT NULL;
-- Dedicated actor-bound scope in the existing ledger; never grant DELETE or
-- allow browser clients to manufacture, inspect or modify RPC results.
CREATE POLICY professor_grade_save_reserved_scope_v1 ON public.idempotency_keys
 AS RESTRICTIVE FOR ALL TO anon,authenticated
 USING (scope <> 'professor_grade_save_v1')
 WITH CHECK (scope <> 'professor_grade_save_v1');

CREATE FUNCTION public.klasse_professor_grade_save_v1(
 p_escola_id uuid,p_ano_letivo_id uuid,p_turma_id uuid,p_disciplina_id uuid,
 p_turma_disciplina_id uuid,p_trimestre integer,p_tipo_avaliacao text,
 p_notas jsonb,p_request_key text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
 actor uuid := public.safe_auth_uid();
 request_key text;
 request_hash text;
 saved jsonb;
 outcome jsonb;
BEGIN
 IF actor IS NULL OR p_escola_id IS NULL OR NOT coalesce(public.klasse_auth_session_live(),false)
    OR public.current_tenant_escola_id() IS DISTINCT FROM p_escola_id THEN
  RAISE EXCEPTION 'AUTH: Sessão ou escola inválida.' USING ERRCODE='42501';
 END IF;
 IF p_request_key IS NULL OR length(p_request_key) NOT BETWEEN 1 AND 256
   OR jsonb_typeof(p_notas) IS DISTINCT FROM 'array'
   OR p_ano_letivo_id IS NULL OR p_turma_id IS NULL OR p_disciplina_id IS NULL OR p_turma_disciplina_id IS NULL
   OR p_tipo_avaliacao IS NULL OR length(btrim(p_tipo_avaliacao)) NOT BETWEEN 2 AND 40 THEN
  RAISE EXCEPTION 'DATA: Pedido inválido.' USING ERRCODE='22023';
 END IF;
 IF octet_length(p_notas::text) > 65536 OR jsonb_array_length(p_notas) NOT BETWEEN 1 AND 50
   OR p_trimestre IS NULL OR p_trimestre NOT BETWEEN 1 AND 3 THEN
  RAISE EXCEPTION 'DATA: Lote inválido.' USING ERRCODE='22023';
 END IF;
 IF EXISTS (SELECT 1 FROM jsonb_array_elements(p_notas) n
   WHERE jsonb_typeof(n) IS DISTINCT FROM 'object'
      OR NOT (n ?& ARRAY['aluno_id','matricula_id','valor','expected'])
      OR nullif(n->>'matricula_id','') IS NULL
      OR nullif(n->>'aluno_id','') IS NULL
      OR jsonb_typeof(n->'valor') NOT IN ('number','null')
      OR jsonb_typeof(n->'expected') NOT IN ('object','null')
      OR (n->'expected' = 'null'::jsonb AND n->'valor' = 'null'::jsonb)) THEN
  RAISE EXCEPTION 'DATA: Revisão obrigatória; não crie uma nota vazia sem registo anterior.' USING ERRCODE='22023';
 END IF;
 request_key := encode(sha256(convert_to(jsonb_build_array(actor,p_request_key)::text,'UTF8')),'hex');
 request_hash := encode(sha256(convert_to(jsonb_build_array(p_escola_id,p_ano_letivo_id,p_turma_id,
   p_disciplina_id,p_turma_disciplina_id,p_trimestre,p_tipo_avaliacao,p_notas)::text,'UTF8')),'hex');
 IF NOT pg_try_advisory_xact_lock(hashtextextended('professor_grade_save_v1:'||p_escola_id::text||':'||request_key,0)) THEN
  RAISE EXCEPTION 'GRADE_REQUEST_IN_PROGRESS: confirme o resultado ao recarregar a pauta.' USING ERRCODE='PT409';
 END IF;
 -- Recheck assignment even when replaying a completed request. Only the
 -- current, direct teacher assignment in the published curriculum is valid.
 PERFORM 1 FROM public.turmas t
  JOIN public.anos_letivos y ON y.id=t.session_id AND y.escola_id=t.escola_id AND y.ano=t.ano_letivo AND y.ativo IS TRUE
  JOIN public.turma_disciplinas td ON td.turma_id=t.id AND td.escola_id=t.escola_id
  JOIN public.professores pr ON pr.id=td.professor_id AND pr.escola_id=t.escola_id AND pr.profile_id=actor
  JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=t.escola_id
    AND cm.curso_id=t.curso_id AND cm.classe_id=t.classe_id AND cm.ativo IS TRUE
  JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=t.escola_id
    AND cc.ano_letivo_id=y.id AND cc.status='published'
  WHERE t.escola_id=p_escola_id AND t.id=p_turma_id AND t.session_id=p_ano_letivo_id
    AND t.ano_letivo_id=p_ano_letivo_id AND td.id=p_turma_disciplina_id AND cm.disciplina_id=p_disciplina_id
    AND NOT EXISTS (
      SELECT 1 FROM public.turma_disciplinas other
      JOIN public.curso_matriz om ON om.id=other.curso_matriz_id AND om.escola_id=t.escola_id
        AND om.curso_id=t.curso_id AND om.classe_id=t.classe_id AND om.ativo IS TRUE
      JOIN public.curso_curriculos oc ON oc.id=om.curso_curriculo_id AND oc.escola_id=t.escola_id
        AND oc.ano_letivo_id=y.id AND oc.status='published'
      WHERE other.escola_id=t.escola_id AND other.turma_id=t.id AND other.id<>td.id AND om.disciplina_id=p_disciplina_id
    )
 FOR SHARE OF t,y,td,pr,cm,cc NOWAIT;
 IF NOT FOUND OR NOT coalesce(public.klasse_auth_session_live(),false) THEN
  RAISE EXCEPTION 'AUTH: Atribuição docente indisponível.' USING ERRCODE='42501'; END IF;
 SELECT k.result INTO saved FROM public.idempotency_keys k
 WHERE k.escola_id=p_escola_id AND k.scope='professor_grade_save_v1' AND k.key=request_key;
 IF FOUND THEN
  IF saved->>'hash' IS DISTINCT FROM request_hash OR saved->'result' IS NULL THEN
   RAISE EXCEPTION 'GRADE_REQUEST_CONFLICT: pedido já utilizado com outros dados.' USING ERRCODE='PT409';
  END IF;
  RETURN saved->'result';
 END IF;
 -- All grade validation, revision CAS, period/window guards, audit and writes
 -- remain in the existing RPC. No new grade writer and no service-role client.
 outcome := public.lancar_notas_batch(p_escola_id,p_turma_id,p_disciplina_id,p_turma_disciplina_id,
    p_trimestre,p_tipo_avaliacao,p_notas,false);
 IF outcome->>'ok' IS DISTINCT FROM 'true' THEN
  RAISE EXCEPTION 'GRADE_SAVE_NOT_CONFIRMED' USING ERRCODE='P0001';
 END IF;
 INSERT INTO public.idempotency_keys(escola_id,scope,key,result)
 VALUES(p_escola_id,'professor_grade_save_v1',request_key,jsonb_build_object('hash',request_hash,'result',outcome));
 RETURN outcome;
EXCEPTION WHEN lock_not_available THEN
 RAISE EXCEPTION 'GRADE_REQUEST_IN_PROGRESS: a atribuição ou nota está a ser alterada.' USING ERRCODE='PT409';
 WHEN serialization_failure THEN
  -- Translate only deterministic revision conflicts from the canonical writer.
  -- Genuine database serialization failures retain their original SQLSTATE.
  IF SQLERRM LIKE 'GRADE_CONFLICT:%' OR SQLERRM LIKE 'GRADE_REVISION_REQUIRED:%' THEN
   RAISE EXCEPTION USING ERRCODE='PT409', MESSAGE=SQLERRM;
  END IF;
  RAISE;
END $$;
REVOKE ALL ON FUNCTION public.klasse_professor_grade_save_v1(uuid,uuid,uuid,uuid,uuid,integer,text,jsonb,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.klasse_professor_grade_save_v1(uuid,uuid,uuid,uuid,uuid,integer,text,jsonb,text) TO authenticated;
NOTIFY pgrst,'reload schema';

