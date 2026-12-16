-- Incremental class-director authority. No replay or inferred legacy assignments.
BEGIN;
-- Fail closed on an unexpected legacy reference. Never rewrite a historical assignment.
DO $$
BEGIN
 IF EXISTS (
   SELECT 1 FROM public.turmas t WHERE t.diretor_turma_id IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM public.professores p WHERE p.escola_id=t.escola_id AND p.id=t.diretor_turma_id)
 ) THEN RAISE EXCEPTION 'CLASS_DIRECTION_LEGACY_REFERENCE_REQUIRES_RECONCILIATION'; END IF;
END $$;
ALTER TABLE public.turmas ADD CONSTRAINT turmas_diretor_professor_school_fk
 FOREIGN KEY (escola_id,diretor_turma_id) REFERENCES public.professores(escola_id,id);
CREATE INDEX IF NOT EXISTS idx_turmas_direction_school_year_professor
 ON public.turmas(escola_id,ano_letivo_id,diretor_turma_id) WHERE diretor_turma_id IS NOT NULL;

-- Only the authenticated RPC is the write boundary. Existing column grants
-- remain restricted; never grant direct INSERT/UPDATE of diretor_turma_id.
CREATE OR REPLACE FUNCTION public.set_class_director_atomic(
 p_escola_id uuid, p_ano_letivo_id uuid, p_turma_id uuid,
 p_professor_id uuid, p_expected_professor_id uuid
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
 v_actor uuid := auth.uid();
 v_previous uuid;
 v_state text;
 v_role text;
BEGIN
 IF p_escola_id IS NULL OR p_ano_letivo_id IS NULL OR p_turma_id IS NULL THEN
   RAISE EXCEPTION 'CLASS_DIRECTION_INVALID_INPUT' USING ERRCODE='22023';
 END IF;
 IF v_actor IS NULL OR NOT public.klasse_auth_session_live()
    OR public.current_tenant_escola_id() IS DISTINCT FROM p_escola_id THEN
   RAISE EXCEPTION 'CLASS_DIRECTION_FORBIDDEN' USING ERRCODE='42501';
 END IF;
 -- Lock the actual membership; never trust a cached API permission or a JWT role.
 SELECT eu.papel INTO v_role FROM public.escola_users eu
 JOIN public.profiles pr ON pr.user_id=eu.user_id AND pr.deleted_at IS NULL
 WHERE eu.escola_id=p_escola_id AND eu.user_id=v_actor
 AND eu.papel IN ('admin','admin_escola','admin_financeiro','admin_secretaria','admin_secretario','diretor','staff_admin')
 FOR SHARE OF eu,pr;
 IF NOT FOUND THEN RAISE EXCEPTION 'CLASS_DIRECTION_FORBIDDEN' USING ERRCODE='42501'; END IF;

 -- Protect against concurrent year closure and competing assignment/removal.
 PERFORM 1 FROM public.anos_letivos y
 WHERE y.id=p_ano_letivo_id AND y.escola_id=p_escola_id AND y.ativo AND y.arquivado_em IS NULL
 FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'CLASS_DIRECTION_YEAR_NOT_ACTIVE' USING ERRCODE='23514'; END IF;
 SELECT t.diretor_turma_id,t.status_fecho INTO v_previous,v_state
 FROM public.turmas t WHERE t.id=p_turma_id AND t.escola_id=p_escola_id AND t.ano_letivo_id=p_ano_letivo_id AND t.session_id=p_ano_letivo_id
 FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'CLASS_DIRECTION_NOT_FOUND' USING ERRCODE='P0002'; END IF;
 IF v_state IS DISTINCT FROM 'ABERTO' THEN RAISE EXCEPTION 'CLASS_DIRECTION_CLASS_CLOSED' USING ERRCODE='23514'; END IF;

 IF p_professor_id IS NOT NULL THEN
   PERFORM 1 FROM public.professores p
   JOIN public.teachers t ON t.escola_id=p.escola_id AND t.profile_id=p.profile_id
   JOIN public.escola_users eu ON eu.escola_id=p.escola_id AND eu.user_id=p.profile_id AND eu.papel='professor'
   JOIN public.profiles pr ON pr.user_id=p.profile_id AND pr.deleted_at IS NULL
   JOIN auth.users au ON au.id=p.profile_id AND au.deleted_at IS NULL AND (au.banned_until IS NULL OR au.banned_until<=pg_catalog.now())
   WHERE p.escola_id=p_escola_id AND p.id=p_professor_id
   FOR SHARE OF p,t,eu,pr,au;
   IF NOT FOUND THEN RAISE EXCEPTION 'CLASS_DIRECTION_TEACHER_INVALID' USING ERRCODE='23514'; END IF;
 END IF;

 -- Retry of the same desired state does not generate another audit event.
 IF v_previous IS NOT DISTINCT FROM p_professor_id THEN
   RETURN pg_catalog.jsonb_build_object('diretor_turma_id',v_previous,'changed',false);
 END IF;
 IF v_previous IS DISTINCT FROM p_expected_professor_id THEN
   RAISE EXCEPTION 'CLASS_DIRECTION_CONFLICT' USING ERRCODE='40001';
 END IF;
 UPDATE public.turmas SET diretor_turma_id=p_professor_id,updated_at=pg_catalog.now(),updated_by=v_actor
 WHERE id=p_turma_id AND escola_id=p_escola_id AND ano_letivo_id=p_ano_letivo_id;
 INSERT INTO public.audit_logs(escola_id,user_id,actor_id,acao,tabela,registro_id,portal,actor_role,details,before,after)
 VALUES(p_escola_id,v_actor,v_actor,'DIRECCAO_TURMA_ALTERADA','turmas',p_turma_id::text,'admin',v_role,
   pg_catalog.jsonb_build_object('ano_letivo_id',p_ano_letivo_id,'turma_id',p_turma_id),
   pg_catalog.jsonb_build_object('diretor_turma_id',v_previous),
   pg_catalog.jsonb_build_object('diretor_turma_id',p_professor_id));
 RETURN pg_catalog.jsonb_build_object('diretor_turma_id',p_professor_id,'changed',true);
END $$;
REVOKE ALL ON FUNCTION public.set_class_director_atomic(uuid,uuid,uuid,uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.set_class_director_atomic(uuid,uuid,uuid,uuid,uuid) TO authenticated;

-- Read using the live membership, not the historical teacher flag.
-- No student details or grades are exposed by this function.
CREATE OR REPLACE FUNCTION public.read_my_directed_classes(p_escola_id uuid,p_ano_letivo_id uuid)
RETURNS TABLE(id uuid,nome text,turno text,sala text)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
 SELECT t.id,t.nome,t.turno,t.sala FROM public.turmas t
 JOIN public.professores p ON p.escola_id=t.escola_id AND p.id=t.diretor_turma_id
 JOIN public.escola_users eu ON eu.escola_id=p.escola_id AND eu.user_id=p.profile_id AND eu.papel='professor'
 JOIN public.anos_letivos y ON y.escola_id=t.escola_id AND y.id=t.ano_letivo_id AND y.ativo AND y.arquivado_em IS NULL
 WHERE t.escola_id=p_escola_id AND p_escola_id=public.current_tenant_escola_id()
 AND t.ano_letivo_id=p_ano_letivo_id AND t.session_id=p_ano_letivo_id AND p.profile_id=auth.uid()
 AND public.klasse_auth_session_live()
 ORDER BY t.nome,t.id LIMIT 201
$$;
REVOKE ALL ON FUNCTION public.read_my_directed_classes(uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.read_my_directed_classes(uuid,uuid) TO authenticated;
-- Minimal candidate list for the administrative form. No contact/financial data.
CREATE OR REPLACE FUNCTION public.list_class_director_candidates(
 p_escola_id uuid,p_query text,p_offset integer
) RETURNS TABLE(professor_id uuid,nome text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $candidate$
BEGIN
 IF auth.uid() IS NULL OR NOT public.klasse_auth_session_live()
    OR public.current_tenant_escola_id() IS DISTINCT FROM p_escola_id
    OR NOT EXISTS (
      SELECT 1 FROM public.escola_users eu JOIN public.profiles pr ON pr.user_id=eu.user_id AND pr.deleted_at IS NULL
      WHERE eu.escola_id=p_escola_id AND eu.user_id=auth.uid()
      AND eu.papel IN ('admin','admin_escola','admin_financeiro','admin_secretaria','admin_secretario','diretor','staff_admin')
    ) THEN RAISE EXCEPTION 'CLASS_DIRECTION_FORBIDDEN' USING ERRCODE='42501'; END IF;
 IF p_offset IS NULL OR p_offset<0 OR p_offset>100000 OR pg_catalog.length(coalesce(p_query,''))>100 THEN
   RAISE EXCEPTION 'CLASS_DIRECTION_INVALID_INPUT' USING ERRCODE='22023';
 END IF;
 RETURN QUERY
 SELECT p.id,t.nome_completo FROM public.professores p
 JOIN public.teachers t ON t.escola_id=p.escola_id AND t.profile_id=p.profile_id
 JOIN public.escola_users eu ON eu.escola_id=p.escola_id AND eu.user_id=p.profile_id AND eu.papel='professor'
 JOIN public.profiles pr ON pr.user_id=p.profile_id AND pr.deleted_at IS NULL
 JOIN auth.users au ON au.id=p.profile_id AND au.deleted_at IS NULL AND (au.banned_until IS NULL OR au.banned_until<=pg_catalog.now())
 WHERE p.escola_id=p_escola_id AND (coalesce(pg_catalog.btrim(p_query),'')='' OR
   pg_catalog.strpos(pg_catalog.lower(t.nome_completo),pg_catalog.lower(pg_catalog.btrim(p_query)))>0)
 ORDER BY t.nome_completo,p.id LIMIT 31 OFFSET p_offset;
END $candidate$;
REVOKE ALL ON FUNCTION public.list_class_director_candidates(uuid,text,integer) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.list_class_director_candidates(uuid,text,integer) TO authenticated;

-- Manager lookup from the existing teacher profile; no new assignment writer.
CREATE OR REPLACE FUNCTION public.list_teacher_class_direction(
 p_escola_id uuid,p_profile_id uuid,p_query text,p_offset integer
) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $teacher_direction$
DECLARE v_professor uuid; v_items jsonb; v_more boolean;
BEGIN
 IF auth.uid() IS NULL OR NOT public.klasse_auth_session_live()
 OR public.current_tenant_escola_id() IS DISTINCT FROM p_escola_id
 OR NOT EXISTS(SELECT 1 FROM public.escola_users eu JOIN public.profiles pr ON pr.user_id=eu.user_id AND pr.deleted_at IS NULL
 WHERE eu.escola_id=p_escola_id AND eu.user_id=auth.uid()
 AND eu.papel IN ('admin','admin_escola','admin_financeiro','admin_secretaria','admin_secretario','diretor','staff_admin'))
 THEN RAISE EXCEPTION 'CLASS_DIRECTION_FORBIDDEN' USING ERRCODE='42501'; END IF;
 IF p_offset IS NULL OR p_offset<0 OR p_offset>100000 OR pg_catalog.length(coalesce(p_query,''))>100
 THEN RAISE EXCEPTION 'CLASS_DIRECTION_INVALID_INPUT' USING ERRCODE='22023'; END IF;
 SELECT p.id INTO v_professor FROM public.professores p
 JOIN public.teachers te ON te.escola_id=p.escola_id AND te.profile_id=p.profile_id
 JOIN public.escola_users eu ON eu.escola_id=p.escola_id AND eu.user_id=p.profile_id AND eu.papel='professor'
 JOIN public.profiles pr ON pr.user_id=p.profile_id AND pr.deleted_at IS NULL
 JOIN auth.users au ON au.id=p.profile_id AND au.deleted_at IS NULL AND (au.banned_until IS NULL OR au.banned_until<=pg_catalog.now())
 WHERE p.escola_id=p_escola_id AND p.profile_id=p_profile_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'CLASS_DIRECTION_TEACHER_INVALID' USING ERRCODE='P0002'; END IF;
 WITH page AS MATERIALIZED (
 SELECT t.id,t.nome,t.turno,t.diretor_turma_id,
 (t.diretor_turma_id IS NOT DISTINCT FROM v_professor) AS assigned,
 te.nome_completo AS diretor_nome
 FROM public.turmas t JOIN public.anos_letivos y
 ON y.id=t.ano_letivo_id AND y.escola_id=t.escola_id AND y.ativo AND y.arquivado_em IS NULL
 LEFT JOIN public.professores p ON p.id=t.diretor_turma_id AND p.escola_id=t.escola_id
 LEFT JOIN public.teachers te ON te.escola_id=p.escola_id AND te.profile_id=p.profile_id
 WHERE t.escola_id=p_escola_id AND t.session_id=y.id AND t.status_fecho='ABERTO'
 AND (coalesce(pg_catalog.btrim(p_query),'')='' OR pg_catalog.strpos(pg_catalog.lower(t.nome),pg_catalog.lower(pg_catalog.btrim(p_query)))>0)
 ORDER BY assigned DESC,t.nome,t.id LIMIT 31 OFFSET p_offset
 )
 SELECT coalesce((SELECT pg_catalog.jsonb_agg(pg_catalog.to_jsonb(a) ORDER BY a.assigned DESC,a.nome,a.id) FROM
 (SELECT * FROM page ORDER BY assigned DESC,nome,id LIMIT 30) a),'[]'::jsonb),
 (SELECT count(*)>30 FROM page) INTO v_items,v_more;
 RETURN pg_catalog.jsonb_build_object('professor_id',v_professor,'items',v_items,'has_more',v_more);
END $teacher_direction$;
REVOKE ALL ON FUNCTION public.list_teacher_class_direction(uuid,uuid,text,integer) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.list_teacher_class_direction(uuid,uuid,text,integer) TO authenticated;

-- Dedicated read-only boundary for the existing private grade projection.
-- Do not grant access to the underlying MV or expand subject-write policies.
CREATE OR REPLACE FUNCTION public.read_directed_student_grades(
 p_escola_id uuid,p_ano_letivo_id uuid,p_turma_id uuid,p_matricula_id uuid,p_periodo_letivo_id uuid
) RETURNS TABLE(disciplina_id uuid,disciplina_nome text,nota_final numeric,status text,needs_config boolean,has_missing boolean)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $direction_grades$
DECLARE v_term smallint;
BEGIN
 IF auth.uid() IS NULL OR NOT public.klasse_auth_session_live()
    OR public.current_tenant_escola_id() IS DISTINCT FROM p_escola_id
    OR NOT EXISTS (SELECT 1 FROM public.read_my_directed_classes(p_escola_id,p_ano_letivo_id) d WHERE d.id=p_turma_id)
 THEN RAISE EXCEPTION 'CLASS_DIRECTION_FORBIDDEN' USING ERRCODE='42501'; END IF;
 IF NOT EXISTS (
   SELECT 1 FROM public.matriculas m JOIN public.turmas t
     ON t.id=m.turma_id AND t.escola_id=m.escola_id
   WHERE m.id=p_matricula_id AND m.escola_id=p_escola_id AND m.turma_id=p_turma_id
     AND m.session_id=p_ano_letivo_id AND t.session_id=p_ano_letivo_id AND m.ativo
     AND m.status IN ('ativo','ativa','active')
 ) THEN RAISE EXCEPTION 'CLASS_DIRECTION_ENROLLMENT_NOT_FOUND' USING ERRCODE='P0002'; END IF;
 SELECT pl.numero INTO v_term FROM public.periodos_letivos pl
 WHERE pl.id=p_periodo_letivo_id AND pl.escola_id=p_escola_id
 AND pl.ano_letivo_id=p_ano_letivo_id AND pl.tipo='TRIMESTRE' AND pl.numero BETWEEN 1 AND 3;
 IF NOT FOUND THEN RAISE EXCEPTION 'CLASS_DIRECTION_INVALID_PERIOD' USING ERRCODE='22023'; END IF;
 RETURN QUERY
 SELECT b.disciplina_id,b.disciplina_nome,b.nota_final,b.status,b.needs_config,b.has_missing
 FROM internal.mv_boletim_por_matricula b
 JOIN public.matriculas m ON m.id=b.matricula_id AND m.escola_id=b.escola_id
   AND m.turma_id=b.turma_id AND m.aluno_id=b.aluno_id AND m.ano_letivo=b.ano_letivo
 WHERE b.escola_id=p_escola_id AND b.matricula_id=p_matricula_id AND b.turma_id=p_turma_id
   AND b.trimestre=v_term AND m.session_id=p_ano_letivo_id AND m.ativo
   AND m.status IN ('ativo','ativa','active')
   AND EXISTS (
     SELECT 1 FROM public.turma_disciplinas td JOIN public.curso_matriz cm
       ON cm.id=td.curso_matriz_id AND cm.escola_id=td.escola_id
     WHERE td.escola_id=p_escola_id AND td.turma_id=p_turma_id AND cm.disciplina_id=b.disciplina_id
       AND internal.matricula_curricular_eligible_v1(p_escola_id,p_matricula_id,td.id)
   )
 ORDER BY b.disciplina_nome,b.disciplina_id LIMIT 201;
END $direction_grades$;
REVOKE ALL ON FUNCTION public.read_directed_student_grades(uuid,uuid,uuid,uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.read_directed_student_grades(uuid,uuid,uuid,uuid,uuid) TO authenticated;


-- One class/term read. Use the same canonical grade calculation and current
-- curriculum eligibility as individual readings. Never infer missing notes
-- from the legacy MAC/NPP/NPT cross product or from absent snapshot rows.
CREATE OR REPLACE FUNCTION public.read_directed_class_overview(
 p_escola_id uuid,p_ano_letivo_id uuid,p_turma_id uuid,p_periodo_letivo_id uuid
) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $overview$
DECLARE v_term smallint; v_result jsonb;
BEGIN
 IF auth.uid() IS NULL OR NOT public.klasse_auth_session_live()
    OR public.current_tenant_escola_id() IS DISTINCT FROM p_escola_id
    OR NOT EXISTS (SELECT 1 FROM public.read_my_directed_classes(p_escola_id,p_ano_letivo_id) d WHERE d.id=p_turma_id)
 THEN RAISE EXCEPTION 'CLASS_DIRECTION_FORBIDDEN' USING ERRCODE='42501'; END IF;
 IF NOT EXISTS (SELECT 1 FROM public.turmas t WHERE t.id=p_turma_id
    AND t.escola_id=p_escola_id AND t.ano_letivo_id=p_ano_letivo_id AND t.session_id=p_ano_letivo_id)
 THEN RAISE EXCEPTION 'CLASS_DIRECTION_YEAR_MISMATCH' USING ERRCODE='22023'; END IF;
 SELECT pl.numero INTO v_term FROM public.periodos_letivos pl WHERE pl.id=p_periodo_letivo_id
 AND pl.escola_id=p_escola_id AND pl.ano_letivo_id=p_ano_letivo_id AND pl.tipo='TRIMESTRE' AND pl.numero BETWEEN 1 AND 3;
 IF NOT FOUND THEN RAISE EXCEPTION 'CLASS_DIRECTION_INVALID_PERIOD' USING ERRCODE='22023'; END IF;
 WITH enrolled AS MATERIALIZED (
   SELECT m.id,m.aluno_id,m.ano_letivo FROM public.matriculas m
   WHERE m.escola_id=p_escola_id AND m.turma_id=p_turma_id AND m.session_id=p_ano_letivo_id
   AND m.ativo AND m.status IN ('ativo','ativa','active')
 ), offered AS MATERIALIZED (
   SELECT td.id,cm.disciplina_id,dc.nome,coalesce(td.conta_para_media_med,true) AS counts
   FROM public.turma_disciplinas td JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=td.escola_id
   JOIN public.disciplinas_catalogo dc ON dc.id=cm.disciplina_id
   WHERE td.escola_id=p_escola_id AND td.turma_id=p_turma_id
 ), verified_enrolled AS MATERIALIZED (
   -- The canonical predicate validates the entire selection context before
   -- returning eligibility for its requested offering. Probe once per
   -- enrollment; either true or false is valid, a stale selection raises.
   SELECT e.* FROM enrolled e
   CROSS JOIN (SELECT id FROM offered ORDER BY id LIMIT 1) probe
   WHERE internal.matricula_curricular_eligible_v1(p_escola_id,e.id,probe.id) IS NOT NULL
 ), eligible AS MATERIALIZED (
   SELECT e.id AS matricula_id,e.aluno_id,e.ano_letivo,o.disciplina_id,
     bool_or(o.counts) AS counts
   FROM verified_enrolled e
   CROSS JOIN LATERAL internal.matricula_curricular_offers_v1(p_escola_id,e.id) f
   JOIN offered o ON o.id=f.offering_id
   WHERE f.selected
   GROUP BY e.id,e.aluno_id,e.ano_letivo,o.disciplina_id
 ), rows AS MATERIALIZED (
   SELECT e.matricula_id,e.disciplina_id,e.counts,b.nota_final,
    CASE WHEN NOT e.counts THEN 'NAO_CONTA'
         WHEN b.matricula_id IS NULL OR b.conta_para_media_med IS DISTINCT FROM e.counts THEN 'SEM_RESUMO'
         WHEN b.status='ISENTO' THEN 'ISENTO'
         WHEN b.needs_config OR b.status='PENDENTE_CONFIG' THEN 'CONFIG'
         WHEN coalesce(b.total_avaliacoes,0)=0 THEN 'SEM_AVALIACAO'
         WHEN b.has_missing AND b.missing_count>0 THEN 'NOTAS_PENDENTES'
         WHEN b.nota_final IS NOT NULL AND b.has_missing IS FALSE THEN 'CLASSIFICADO'
         ELSE 'EM_APURAMENTO' END AS estado,
    CASE WHEN b.has_missing AND b.total_avaliacoes>0 AND b.missing_count>0
      THEN b.missing_count ELSE 0 END AS faltam
   FROM eligible e LEFT JOIN internal.mv_boletim_por_matricula b
    ON b.escola_id=p_escola_id AND b.turma_id=p_turma_id AND b.matricula_id=e.matricula_id
    AND b.aluno_id=e.aluno_id AND b.ano_letivo=e.ano_letivo AND b.disciplina_id=e.disciplina_id AND b.trimestre=v_term
 ), disciplines AS (
   SELECT o.disciplina_id,min(o.nome) AS nome FROM offered o GROUP BY o.disciplina_id
 ), grouped AS (
   SELECT d.disciplina_id,d.nome,count(r.matricula_id) AS elegiveis,
    count(r.matricula_id) FILTER(WHERE r.estado='CLASSIFICADO') AS classificados,
    round(avg(r.nota_final) FILTER(WHERE r.estado='CLASSIFICADO'),2) AS media,
    count(r.matricula_id) FILTER(WHERE r.estado='NOTAS_PENDENTES') AS alunos_notas_pendentes,
    coalesce(sum(r.faltam) FILTER(WHERE r.estado='NOTAS_PENDENTES'),0) AS notas_pendentes,
    count(r.matricula_id) FILTER(WHERE r.estado='SEM_RESUMO') AS sem_resumo,
    count(r.matricula_id) FILTER(WHERE r.estado='SEM_AVALIACAO') AS sem_avaliacao,
    count(r.matricula_id) FILTER(WHERE r.estado='CONFIG') AS por_configurar,
    count(r.matricula_id) FILTER(WHERE r.estado='EM_APURAMENTO') AS em_apuramento,
    count(r.matricula_id) FILTER(WHERE r.estado IN ('ISENTO','NAO_CONTA')) AS sem_classificacao_aplicavel
   FROM disciplines d LEFT JOIN rows r ON r.disciplina_id=d.disciplina_id
   GROUP BY d.disciplina_id,d.nome
 )
 SELECT jsonb_build_object(
   'alunos',(SELECT count(*) FROM enrolled),
   'alunos_com_notas_pendentes',(SELECT count(DISTINCT matricula_id) FROM rows WHERE estado='NOTAS_PENDENTES'),
   'disciplinas_com_notas_pendentes',(SELECT count(*) FROM grouped WHERE notas_pendentes>0),
   'disciplinas',coalesce((SELECT jsonb_agg(to_jsonb(g) ORDER BY g.nome,g.disciplina_id) FROM grouped g),'[]'::jsonb)
 ) INTO v_result;
 RETURN v_result;
END $overview$;
REVOKE ALL ON FUNCTION public.read_directed_class_overview(uuid,uuid,uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.read_directed_class_overview(uuid,uuid,uuid,uuid) TO authenticated;


-- Proposals and their decisions are append-only timetable events, never
-- schedule edits. Preserve the existing event types and writer privileges.
ALTER TABLE public.horario_eventos DROP CONSTRAINT horario_eventos_tipo_check;
ALTER TABLE public.horario_eventos ADD CONSTRAINT horario_eventos_tipo_check CHECK
 (tipo IN ('DRAFT_SAVE','PUBLISH','UNPUBLISH','DELETE_VERSION','DIRECTOR_PROPOSAL','DIRECTOR_PROPOSAL_DECISION'));
CREATE UNIQUE INDEX ux_horario_director_proposal_decision
 ON public.horario_eventos(escola_id,turma_id,(payload->>'proposal_id'))
 WHERE tipo='DIRECTOR_PROPOSAL_DECISION';

CREATE OR REPLACE FUNCTION public.class_timetable_proposals(
 p_escola_id uuid,p_ano_letivo_id uuid,p_turma_id uuid,p_action text,
 p_request_id uuid DEFAULT NULL,p_version_id uuid DEFAULT NULL,p_message text DEFAULT NULL,
 p_decision text DEFAULT NULL,p_before timestamptz DEFAULT NULL,p_published_at timestamptz DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $proposals$
DECLARE
 v_actor uuid:=auth.uid(); v_role text; v_director boolean; v_manager boolean;
 v_version uuid; v_published_at timestamptz; v_proposal public.horario_eventos%ROWTYPE;
 v_decided public.horario_eventos%ROWTYPE; v_items jsonb; v_has_more boolean;
 v_message text:=pg_catalog.regexp_replace(coalesce(p_message,''),'^[[:space:]]+|[[:space:]]+
BEGIN
 IF v_actor IS NULL OR NOT public.klasse_auth_session_live()
 OR public.current_tenant_escola_id() IS DISTINCT FROM p_escola_id
 THEN RAISE EXCEPTION 'TIMETABLE_PROPOSAL_FORBIDDEN' USING ERRCODE='42501'; END IF;
 IF p_action IS NULL OR p_action NOT IN ('list','submit','decide')
 THEN RAISE EXCEPTION 'TIMETABLE_PROPOSAL_INPUT' USING ERRCODE='22023'; END IF;
 SELECT eu.papel INTO v_role FROM public.escola_users eu
 JOIN public.profiles pr ON pr.user_id=eu.user_id AND pr.deleted_at IS NULL
 WHERE eu.escola_id=p_escola_id AND eu.user_id=v_actor
 AND eu.papel IN ('professor','admin','admin_escola','admin_financeiro','admin_secretaria','diretor')
 FOR SHARE OF eu,pr;
 IF NOT FOUND THEN RAISE EXCEPTION 'TIMETABLE_PROPOSAL_FORBIDDEN' USING ERRCODE='42501'; END IF;
 v_manager:=v_role IN ('admin','admin_escola','admin_financeiro','admin_secretaria','diretor');
 PERFORM 1 FROM public.anos_letivos y WHERE y.id=p_ano_letivo_id AND y.escola_id=p_escola_id
 AND y.ativo AND y.arquivado_em IS NULL FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'TIMETABLE_PROPOSAL_YEAR' USING ERRCODE='23514'; END IF;
 SELECT EXISTS(SELECT 1 FROM public.professores p WHERE p.id=t.diretor_turma_id
 AND p.escola_id=t.escola_id AND p.profile_id=v_actor) AND v_role='professor'
 INTO v_director FROM public.turmas t WHERE t.id=p_turma_id AND t.escola_id=p_escola_id
 AND t.ano_letivo_id=p_ano_letivo_id AND t.session_id=p_ano_letivo_id
 AND t.status_fecho='ABERTO' FOR SHARE OF t;
 IF NOT FOUND OR NOT (v_director OR v_manager)
 OR (p_action='submit' AND NOT v_director) OR (p_action='decide' AND NOT v_manager)
 THEN RAISE EXCEPTION 'TIMETABLE_PROPOSAL_FORBIDDEN' USING ERRCODE='42501'; END IF;
 SELECT h.id,h.publicado_em INTO v_version,v_published_at FROM public.horario_versoes h
 WHERE h.escola_id=p_escola_id AND h.turma_id=p_turma_id AND h.status='publicada' FOR SHARE;
 IF p_action='submit' THEN
   IF p_request_id IS NULL OR p_version_id IS NULL OR p_published_at IS NULL OR p_decision IS NOT NULL
     OR pg_catalog.char_length(v_message) NOT BETWEEN 10 AND 1500
   THEN RAISE EXCEPTION 'TIMETABLE_PROPOSAL_INPUT' USING ERRCODE='22023'; END IF;
   -- Retrying an already committed proposal is safe even if publication changed.
   SELECT * INTO v_proposal FROM public.horario_eventos e WHERE e.id=p_request_id;
   IF FOUND THEN
     IF v_proposal.escola_id=p_escola_id AND v_proposal.turma_id=p_turma_id
     AND v_proposal.tipo='DIRECTOR_PROPOSAL' AND v_proposal.created_by=v_actor
     AND v_proposal.payload->>'base_version_id'=p_version_id::text AND (v_proposal.payload->>'base_published_at')::timestamptz=p_published_at
     AND v_proposal.payload->>'message'=v_message
     THEN RETURN pg_catalog.jsonb_build_object('id',p_request_id,'created',false); END IF;
     RAISE EXCEPTION 'TIMETABLE_PROPOSAL_CONFLICT' USING ERRCODE='40001';
   END IF;
   IF v_version IS NULL OR v_version IS DISTINCT FROM p_version_id OR v_published_at IS DISTINCT FROM p_published_at
   THEN RAISE EXCEPTION 'TIMETABLE_PROPOSAL_STALE' USING ERRCODE='40001'; END IF;
   INSERT INTO public.horario_eventos(id,escola_id,turma_id,versao_id,tipo,payload,created_by)
   VALUES(p_request_id,p_escola_id,p_turma_id,v_version,'DIRECTOR_PROPOSAL',
    pg_catalog.jsonb_build_object('message',v_message,'base_version_id',v_version,'base_published_at',v_published_at),v_actor)
   ON CONFLICT(id) DO NOTHING;
   IF NOT FOUND THEN
    SELECT * INTO v_proposal FROM public.horario_eventos e WHERE e.id=p_request_id;
    IF v_proposal.escola_id=p_escola_id AND v_proposal.turma_id=p_turma_id
    AND v_proposal.tipo='DIRECTOR_PROPOSAL' AND v_proposal.created_by=v_actor
    AND v_proposal.payload->>'base_version_id'=p_version_id::text AND (v_proposal.payload->>'base_published_at')::timestamptz=p_published_at AND v_proposal.payload->>'message'=v_message
    THEN RETURN pg_catalog.jsonb_build_object('id',p_request_id,'created',false); END IF;
    RAISE EXCEPTION 'TIMETABLE_PROPOSAL_CONFLICT' USING ERRCODE='40001';
   END IF;
   RETURN pg_catalog.jsonb_build_object('id',p_request_id,'created',true);
 ELSIF p_action='decide' THEN
   IF p_request_id IS NULL OR p_decision IS NULL OR p_decision NOT IN ('accepted','rejected')
    OR pg_catalog.char_length(v_message) NOT BETWEEN 3 AND 1500
   THEN RAISE EXCEPTION 'TIMETABLE_PROPOSAL_INPUT' USING ERRCODE='22023'; END IF;
   SELECT * INTO v_proposal FROM public.horario_eventos e
   WHERE e.id=p_request_id AND e.escola_id=p_escola_id AND e.turma_id=p_turma_id
    AND e.tipo='DIRECTOR_PROPOSAL' FOR UPDATE;
   IF NOT FOUND THEN RAISE EXCEPTION 'TIMETABLE_PROPOSAL_NOT_FOUND' USING ERRCODE='P0002'; END IF;
   SELECT * INTO v_decided FROM public.horario_eventos e
   WHERE e.escola_id=p_escola_id AND e.turma_id=p_turma_id AND e.tipo='DIRECTOR_PROPOSAL_DECISION'
    AND e.payload->>'proposal_id'=p_request_id::text;
   IF FOUND THEN
    IF v_decided.payload->>'decision'=p_decision AND v_decided.payload->>'message'=v_message
    THEN RETURN pg_catalog.jsonb_build_object('id',p_request_id,'changed',false); END IF;
    RAISE EXCEPTION 'TIMETABLE_PROPOSAL_CONFLICT' USING ERRCODE='40001';
   END IF;
   IF p_decision='accepted' AND (v_version IS NULL OR v_proposal.payload->>'base_version_id' IS DISTINCT FROM v_version::text
    OR (v_proposal.payload->>'base_published_at')::timestamptz IS DISTINCT FROM v_published_at)
   THEN RAISE EXCEPTION 'TIMETABLE_PROPOSAL_STALE' USING ERRCODE='40001'; END IF;
   INSERT INTO public.horario_eventos(escola_id,turma_id,versao_id,tipo,payload,created_by)
   VALUES(p_escola_id,p_turma_id,v_proposal.versao_id,'DIRECTOR_PROPOSAL_DECISION',
    pg_catalog.jsonb_build_object('proposal_id',p_request_id,'decision',p_decision,'message',v_message),v_actor);
   RETURN pg_catalog.jsonb_build_object('id',p_request_id,'changed',true);
 END IF;

 IF (p_before IS NULL) IS DISTINCT FROM (p_request_id IS NULL) THEN RAISE EXCEPTION 'TIMETABLE_PROPOSAL_INPUT' USING ERRCODE='22023'; END IF;
 WITH page AS MATERIALIZED (
 SELECT e.id,e.created_at,e.payload,e.created_by FROM public.horario_eventos e
 WHERE e.escola_id=p_escola_id AND e.turma_id=p_turma_id AND e.tipo='DIRECTOR_PROPOSAL'
 AND (p_before IS NULL OR (e.created_at,e.id)<(p_before,p_request_id))
 ORDER BY e.created_at DESC,e.id DESC LIMIT 31
 ), items AS (
 SELECT e.id,e.created_at,e.payload->>'message' AS message,e.payload->>'base_version_id' AS base_version_id,
  coalesce(d.payload->>'decision','pending') AS status,d.payload->>'message' AS response,
  d.created_at AS decided_at,
  (v_version IS NULL OR e.payload->>'base_version_id' IS DISTINCT FROM v_version::text
   OR (e.payload->>'base_published_at')::timestamptz IS DISTINCT FROM v_published_at) AS stale
 FROM (SELECT * FROM page ORDER BY created_at DESC,id DESC LIMIT 30) e
 LEFT JOIN public.horario_eventos d ON d.escola_id=p_escola_id AND d.turma_id=p_turma_id
 AND d.tipo='DIRECTOR_PROPOSAL_DECISION' AND d.payload->>'proposal_id'=e.id::text
 )
 SELECT coalesce(pg_catalog.jsonb_agg(pg_catalog.to_jsonb(i) ORDER BY i.created_at DESC,i.id DESC),'[]'::jsonb),
 (SELECT count(*)>30 FROM page) INTO v_items,v_has_more FROM items i;
 RETURN pg_catalog.jsonb_build_object('items',v_items,'has_more',v_has_more,'published_version_id',v_version,
  'published_at',v_published_at,'can_submit',v_director,'can_decide',v_manager);
END $proposals$;
REVOKE ALL ON FUNCTION public.class_timetable_proposals(uuid,uuid,uuid,text,uuid,uuid,text,text,timestamptz,timestamptz) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.class_timetable_proposals(uuid,uuid,uuid,text,uuid,uuid,text,text,timestamptz,timestamptz) TO authenticated;

NOTIFY pgrst,'reload schema';
COMMIT;
,'','g');
BEGIN
 IF v_actor IS NULL OR NOT public.klasse_auth_session_live()
 OR public.current_tenant_escola_id() IS DISTINCT FROM p_escola_id
 THEN RAISE EXCEPTION 'TIMETABLE_PROPOSAL_FORBIDDEN' USING ERRCODE='42501'; END IF;
 IF p_action IS NULL OR p_action NOT IN ('list','submit','decide')
 THEN RAISE EXCEPTION 'TIMETABLE_PROPOSAL_INPUT' USING ERRCODE='22023'; END IF;
 SELECT eu.papel INTO v_role FROM public.escola_users eu
 JOIN public.profiles pr ON pr.user_id=eu.user_id AND pr.deleted_at IS NULL
 WHERE eu.escola_id=p_escola_id AND eu.user_id=v_actor
 AND eu.papel IN ('professor','admin','admin_escola','admin_financeiro','admin_secretaria','diretor')
 FOR SHARE OF eu,pr;
 IF NOT FOUND THEN RAISE EXCEPTION 'TIMETABLE_PROPOSAL_FORBIDDEN' USING ERRCODE='42501'; END IF;
 v_manager:=v_role IN ('admin','admin_escola','admin_financeiro','admin_secretaria','diretor');
 PERFORM 1 FROM public.anos_letivos y WHERE y.id=p_ano_letivo_id AND y.escola_id=p_escola_id
 AND y.ativo AND y.arquivado_em IS NULL FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'TIMETABLE_PROPOSAL_YEAR' USING ERRCODE='23514'; END IF;
 SELECT EXISTS(SELECT 1 FROM public.professores p WHERE p.id=t.diretor_turma_id
 AND p.escola_id=t.escola_id AND p.profile_id=v_actor) AND v_role='professor'
 INTO v_director FROM public.turmas t WHERE t.id=p_turma_id AND t.escola_id=p_escola_id
 AND t.ano_letivo_id=p_ano_letivo_id AND t.session_id=p_ano_letivo_id
 AND t.status_fecho='ABERTO' FOR SHARE OF t;
 IF NOT FOUND OR NOT (v_director OR v_manager)
 OR (p_action='submit' AND NOT v_director) OR (p_action='decide' AND NOT v_manager)
 THEN RAISE EXCEPTION 'TIMETABLE_PROPOSAL_FORBIDDEN' USING ERRCODE='42501'; END IF;
 SELECT h.id,h.publicado_em INTO v_version,v_published_at FROM public.horario_versoes h
 WHERE h.escola_id=p_escola_id AND h.turma_id=p_turma_id AND h.status='publicada' FOR SHARE;
 IF p_action='submit' THEN
   IF p_request_id IS NULL OR p_version_id IS NULL OR p_published_at IS NULL OR p_decision IS NOT NULL
     OR pg_catalog.char_length(v_message) NOT BETWEEN 10 AND 1500
   THEN RAISE EXCEPTION 'TIMETABLE_PROPOSAL_INPUT' USING ERRCODE='22023'; END IF;
   -- Retrying an already committed proposal is safe even if publication changed.
   SELECT * INTO v_proposal FROM public.horario_eventos e WHERE e.id=p_request_id;
   IF FOUND THEN
     IF v_proposal.escola_id=p_escola_id AND v_proposal.turma_id=p_turma_id
     AND v_proposal.tipo='DIRECTOR_PROPOSAL' AND v_proposal.created_by=v_actor
     AND v_proposal.payload->>'base_version_id'=p_version_id::text AND (v_proposal.payload->>'base_published_at')::timestamptz=p_published_at
     AND v_proposal.payload->>'message'=v_message
     THEN RETURN pg_catalog.jsonb_build_object('id',p_request_id,'created',false); END IF;
     RAISE EXCEPTION 'TIMETABLE_PROPOSAL_CONFLICT' USING ERRCODE='40001';
   END IF;
   IF v_version IS NULL OR v_version IS DISTINCT FROM p_version_id OR v_published_at IS DISTINCT FROM p_published_at
   THEN RAISE EXCEPTION 'TIMETABLE_PROPOSAL_STALE' USING ERRCODE='40001'; END IF;
   INSERT INTO public.horario_eventos(id,escola_id,turma_id,versao_id,tipo,payload,created_by)
   VALUES(p_request_id,p_escola_id,p_turma_id,v_version,'DIRECTOR_PROPOSAL',
    pg_catalog.jsonb_build_object('message',v_message,'base_version_id',v_version,'base_published_at',v_published_at),v_actor)
   ON CONFLICT(id) DO NOTHING;
   IF NOT FOUND THEN
    SELECT * INTO v_proposal FROM public.horario_eventos e WHERE e.id=p_request_id;
    IF v_proposal.escola_id=p_escola_id AND v_proposal.turma_id=p_turma_id
    AND v_proposal.tipo='DIRECTOR_PROPOSAL' AND v_proposal.created_by=v_actor
    AND v_proposal.payload->>'base_version_id'=p_version_id::text AND (v_proposal.payload->>'base_published_at')::timestamptz=p_published_at AND v_proposal.payload->>'message'=v_message
    THEN RETURN pg_catalog.jsonb_build_object('id',p_request_id,'created',false); END IF;
    RAISE EXCEPTION 'TIMETABLE_PROPOSAL_CONFLICT' USING ERRCODE='40001';
   END IF;
   RETURN pg_catalog.jsonb_build_object('id',p_request_id,'created',true);
 ELSIF p_action='decide' THEN
   IF p_request_id IS NULL OR p_decision IS NULL OR p_decision NOT IN ('accepted','rejected')
    OR pg_catalog.char_length(v_message)>1500 OR (p_decision='rejected' AND pg_catalog.char_length(v_message)<3)
   THEN RAISE EXCEPTION 'TIMETABLE_PROPOSAL_INPUT' USING ERRCODE='22023'; END IF;
   SELECT * INTO v_proposal FROM public.horario_eventos e
   WHERE e.id=p_request_id AND e.escola_id=p_escola_id AND e.turma_id=p_turma_id
    AND e.tipo='DIRECTOR_PROPOSAL' FOR UPDATE;
   IF NOT FOUND THEN RAISE EXCEPTION 'TIMETABLE_PROPOSAL_NOT_FOUND' USING ERRCODE='P0002'; END IF;
   SELECT * INTO v_decided FROM public.horario_eventos e
   WHERE e.escola_id=p_escola_id AND e.turma_id=p_turma_id AND e.tipo='DIRECTOR_PROPOSAL_DECISION'
    AND e.payload->>'proposal_id'=p_request_id::text;
   IF FOUND THEN
    IF v_decided.payload->>'decision'=p_decision AND v_decided.payload->>'message'=v_message
    THEN RETURN pg_catalog.jsonb_build_object('id',p_request_id,'changed',false); END IF;
    RAISE EXCEPTION 'TIMETABLE_PROPOSAL_CONFLICT' USING ERRCODE='40001';
   END IF;
   IF p_decision='accepted' AND (v_version IS NULL OR v_proposal.payload->>'base_version_id' IS DISTINCT FROM v_version::text
    OR (v_proposal.payload->>'base_published_at')::timestamptz IS DISTINCT FROM v_published_at)
   THEN RAISE EXCEPTION 'TIMETABLE_PROPOSAL_STALE' USING ERRCODE='40001'; END IF;
   INSERT INTO public.horario_eventos(escola_id,turma_id,versao_id,tipo,payload,created_by)
   VALUES(p_escola_id,p_turma_id,v_proposal.versao_id,'DIRECTOR_PROPOSAL_DECISION',
    pg_catalog.jsonb_build_object('proposal_id',p_request_id,'decision',p_decision,'message',v_message),v_actor);
   RETURN pg_catalog.jsonb_build_object('id',p_request_id,'changed',true);
 END IF;

 IF (p_before IS NULL) IS DISTINCT FROM (p_request_id IS NULL) THEN RAISE EXCEPTION 'TIMETABLE_PROPOSAL_INPUT' USING ERRCODE='22023'; END IF;
 WITH page AS MATERIALIZED (
 SELECT e.id,e.created_at,e.payload,e.created_by FROM public.horario_eventos e
 WHERE e.escola_id=p_escola_id AND e.turma_id=p_turma_id AND e.tipo='DIRECTOR_PROPOSAL'
 AND (p_before IS NULL OR (e.created_at,e.id)<(p_before,p_request_id))
 ORDER BY e.created_at DESC,e.id DESC LIMIT 31
 ), items AS (
 SELECT e.id,e.created_at,e.payload->>'message' AS message,e.payload->>'base_version_id' AS base_version_id,
  coalesce(d.payload->>'decision','pending') AS status,d.payload->>'message' AS response,
  d.created_at AS decided_at,
  (v_version IS NULL OR e.payload->>'base_version_id' IS DISTINCT FROM v_version::text
   OR (e.payload->>'base_published_at')::timestamptz IS DISTINCT FROM v_published_at) AS stale
 FROM (SELECT * FROM page ORDER BY created_at DESC,id DESC LIMIT 30) e
 LEFT JOIN public.horario_eventos d ON d.escola_id=p_escola_id AND d.turma_id=p_turma_id
 AND d.tipo='DIRECTOR_PROPOSAL_DECISION' AND d.payload->>'proposal_id'=e.id::text
 )
 SELECT coalesce(pg_catalog.jsonb_agg(pg_catalog.to_jsonb(i) ORDER BY i.created_at DESC,i.id DESC),'[]'::jsonb),
 (SELECT count(*)>30 FROM page) INTO v_items,v_has_more FROM items i;
 RETURN pg_catalog.jsonb_build_object('items',v_items,'has_more',v_has_more,'published_version_id',v_version,
  'published_at',v_published_at,'can_submit',v_director,'can_decide',v_manager);
END $proposals$;
REVOKE ALL ON FUNCTION public.class_timetable_proposals(uuid,uuid,uuid,text,uuid,uuid,text,text,timestamptz,timestamptz) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.class_timetable_proposals(uuid,uuid,uuid,text,uuid,uuid,text,text,timestamptz,timestamptz) TO authenticated;

NOTIFY pgrst,'reload schema';
COMMIT;
