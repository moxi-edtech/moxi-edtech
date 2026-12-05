-- Candidate only. Apply after student_year_intake_v1 and the published curriculum
-- contract. No backfill. Do not open the gate until grade, frequency, publication
-- and transfer writers/read models use the same eligibility predicate.
BEGIN;
CREATE TABLE internal.matricula_curricular_opcoes (
 matricula_id uuid NOT NULL REFERENCES public.matriculas(id) ON DELETE RESTRICT,
 turma_disciplina_id uuid NOT NULL REFERENCES public.turma_disciplinas(id) ON DELETE RESTRICT,
 escola_id uuid NOT NULL REFERENCES public.escolas(id) ON DELETE RESTRICT,
 turma_id uuid NOT NULL REFERENCES public.turmas(id) ON DELETE RESTRICT,
 session_id uuid NOT NULL REFERENCES public.anos_letivos(id) ON DELETE RESTRICT,
 curso_matriz_id uuid NOT NULL REFERENCES public.curso_matriz(id) ON DELETE RESTRICT,
 revision uuid NOT NULL,
 selected boolean NOT NULL,
 PRIMARY KEY(matricula_id,turma_disciplina_id)
);
CREATE INDEX matricula_curricular_opcoes_offer_idx ON internal.matricula_curricular_opcoes(turma_disciplina_id,matricula_id);
ALTER TABLE internal.matricula_curricular_opcoes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON internal.matricula_curricular_opcoes FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION internal.matricula_curricular_enabled_v1()
RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path='' AS $$ SELECT false $$;
REVOKE ALL ON FUNCTION internal.matricula_curricular_enabled_v1() FROM PUBLIC,anon,authenticated,service_role;

-- Existing canonical offer identity; do not calculate grades, create curricula
-- or resolve imported text here. No choice rows = unchanged legacy participation.
CREATE FUNCTION internal.matricula_curricular_offers_v1(p_school uuid,p_enrollment uuid)
RETURNS TABLE(offering_id uuid,disciplina_id uuid,matrix_id uuid,obrigatoria boolean,selected boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT td.id,cm.disciplina_id,cm.id,cm.obrigatoria IS DISTINCT FROM false,
   CASE WHEN cm.obrigatoria IS DISTINCT FROM false OR NOT internal.matricula_curricular_enabled_v1() THEN true
        WHEN NOT EXISTS(SELECT 1 FROM internal.matricula_curricular_opcoes x WHERE x.matricula_id=m.id) THEN true
        ELSE coalesce(o.selected,false) END
 FROM public.matriculas m
 JOIN public.turma_disciplinas td ON td.escola_id=m.escola_id AND td.turma_id=m.turma_id
 JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=td.escola_id
 LEFT JOIN internal.matricula_curricular_opcoes o ON o.matricula_id=m.id AND o.turma_disciplina_id=td.id
 AND o.escola_id=m.escola_id AND o.turma_id=m.turma_id AND o.session_id=m.session_id AND o.curso_matriz_id=cm.id
 WHERE m.id=p_enrollment AND m.escola_id=p_school
$$;
REVOKE ALL ON FUNCTION internal.matricula_curricular_offers_v1(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;

-- Single eligibility predicate for canonical academic writers/readers.
-- Legacy enrollments keep exactly their previous scope. Selected enrollments
-- fail closed if their frozen optional offer identities drift.
CREATE FUNCTION internal.matricula_curricular_eligible_v1(p_school uuid,p_enrollment uuid,p_offering uuid)
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF NOT internal.matricula_curricular_enabled_v1() OR NOT EXISTS(
   SELECT 1 FROM internal.matricula_curricular_opcoes o WHERE o.matricula_id=p_enrollment
 ) THEN RETURN true; END IF;
 IF EXISTS(SELECT 1 FROM internal.matricula_curricular_opcoes o WHERE o.matricula_id=p_enrollment
   AND NOT EXISTS(SELECT 1 FROM public.matriculas m JOIN public.turma_disciplinas td
     ON td.escola_id=m.escola_id AND td.turma_id=m.turma_id
     JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=td.escola_id
     WHERE m.id=p_enrollment AND m.escola_id=p_school AND o.escola_id=m.escola_id
       AND o.turma_id=m.turma_id AND o.session_id=m.session_id AND o.turma_disciplina_id=td.id
       AND o.curso_matriz_id=cm.id AND cm.obrigatoria=false))
 OR EXISTS(SELECT 1 FROM internal.matricula_curricular_offers_v1(p_school,p_enrollment) f
   WHERE NOT f.obrigatoria AND NOT EXISTS(SELECT 1 FROM internal.matricula_curricular_opcoes o
     WHERE o.matricula_id=p_enrollment AND o.turma_disciplina_id=f.offering_id))
 THEN RAISE EXCEPTION 'CURRICULAR_SELECTION_CONTEXT_CHANGED' USING ERRCODE='40001'; END IF;
 RETURN EXISTS(SELECT 1 FROM internal.matricula_curricular_offers_v1(p_school,p_enrollment) f
   WHERE f.offering_id=p_offering AND f.selected);
END $$;
REVOKE ALL ON FUNCTION internal.matricula_curricular_eligible_v1(uuid,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;

-- Materialized rows can be stale between refreshes. This read-side check
-- uses the canonical catalog ID in the existing boletim row, not text/alias.
CREATE FUNCTION internal.matricula_curricular_subject_eligible_v1(p_school uuid,p_enrollment uuid,p_subject uuid)
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF NOT internal.matricula_curricular_enabled_v1() OR NOT EXISTS(
   SELECT 1 FROM internal.matricula_curricular_opcoes o WHERE o.matricula_id=p_enrollment
 ) THEN RETURN true; END IF;
 RETURN EXISTS(SELECT 1 FROM internal.matricula_curricular_offers_v1(p_school,p_enrollment) f
   WHERE f.disciplina_id=p_subject AND internal.matricula_curricular_eligible_v1(p_school,p_enrollment,f.offering_id));
END $$;
REVOKE ALL ON FUNCTION internal.matricula_curricular_subject_eligible_v1(uuid,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;

-- No client permission to evaluate arbitrary enrollments. Existing staff and
-- exact owner authorization gate the projection; no grades or private declarations.
CREATE FUNCTION klasse_private.matricula_curricular_get_v1(p_escola_id uuid,p_matricula_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE m public.matriculas%ROWTYPE; items jsonb; rev uuid; n int;
BEGIN
 IF auth.uid() IS NULL OR NOT (internal.student_private_access_v1(p_escola_id)
    OR internal.klasse_grade_portal_owner(p_escola_id,p_matricula_id))
 THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE='42501'; END IF;
 SELECT * INTO m FROM public.matriculas WHERE id=p_matricula_id AND escola_id=p_escola_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE='42501'; END IF;
 SELECT count(DISTINCT o.revision),(array_agg(o.revision))[1] INTO n,rev
 FROM internal.matricula_curricular_opcoes o WHERE o.matricula_id=m.id;
 IF n>1 THEN RAISE EXCEPTION 'CURRICULAR_SELECTION_CONFLICT' USING ERRCODE='40001'; END IF;
 IF n=1 AND internal.matricula_curricular_enabled_v1() AND (EXISTS(
   SELECT 1 FROM internal.matricula_curricular_opcoes o WHERE o.matricula_id=m.id
   AND NOT EXISTS(SELECT 1 FROM internal.matricula_curricular_offers_v1(m.escola_id,m.id) f
    WHERE f.offering_id=o.turma_disciplina_id AND f.matrix_id=o.curso_matriz_id AND NOT f.obrigatoria
      AND o.escola_id=m.escola_id AND o.turma_id=m.turma_id AND o.session_id=m.session_id)
 ) OR EXISTS(SELECT 1 FROM internal.matricula_curricular_offers_v1(m.escola_id,m.id) f WHERE NOT f.obrigatoria AND NOT EXISTS(SELECT 1 FROM internal.matricula_curricular_opcoes o WHERE o.matricula_id=m.id AND o.turma_disciplina_id=f.offering_id))) THEN RAISE EXCEPTION 'CURRICULAR_SELECTION_CONTEXT_CHANGED' USING ERRCODE='40001'; END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('offering_id',f.offering_id,'disciplina_id',f.disciplina_id,
   'nome',d.nome,'obrigatoria',f.obrigatoria,'selected',f.selected) ORDER BY d.nome,f.offering_id),'[]'::jsonb)
 INTO items FROM internal.matricula_curricular_offers_v1(m.escola_id,m.id) f
 JOIN public.disciplinas_catalogo d ON d.id=f.disciplina_id AND d.escola_id=m.escola_id;
 RETURN jsonb_build_object('enabled',internal.matricula_curricular_enabled_v1(),'revision',rev,'items',items);
END $$;
REVOKE ALL ON FUNCTION klasse_private.matricula_curricular_get_v1(uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION klasse_private.matricula_curricular_get_v1(uuid,uuid) TO authenticated;
CREATE FUNCTION public.matricula_curricular_get_v1(p_escola_id uuid,p_matricula_id uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
 SELECT klasse_private.matricula_curricular_get_v1(p_escola_id,p_matricula_id)
$$;
REVOKE ALL ON FUNCTION public.matricula_curricular_get_v1(uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.matricula_curricular_get_v1(uuid,uuid) TO authenticated;

-- Explicit full selection of optional offerings, optimistic revision, no
-- retrospective editing. Old data is never silently reinterpreted.
CREATE FUNCTION klasse_private.matricula_curricular_set_v1(p_escola_id uuid,p_matricula_id uuid,p_revision uuid,p_selected uuid[])
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE m public.matriculas%ROWTYPE; t public.turmas%ROWTYPE; rev uuid; old_rev uuid; n int;
 opt uuid[]; before_ids uuid[];
BEGIN
 IF NOT internal.student_private_access_v1(p_escola_id) THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE='42501'; END IF;
 IF NOT internal.matricula_curricular_enabled_v1() THEN RAISE EXCEPTION 'CURRICULAR_SELECTION_NOT_ENABLED' USING ERRCODE='55000'; END IF;
 IF p_selected IS NULL OR cardinality(p_selected)>100 OR array_position(p_selected,NULL) IS NOT NULL OR
    cardinality(p_selected)<>(SELECT count(DISTINCT x) FROM unnest(p_selected) x)
 THEN RAISE EXCEPTION 'INVALID_SELECTION' USING ERRCODE='22023'; END IF;
 SELECT * INTO m FROM public.matriculas WHERE id=p_matricula_id AND escola_id=p_escola_id FOR UPDATE;
 IF NOT FOUND OR NOT coalesce(m.ativo,false) OR coalesce(m.status,'') NOT IN ('ativo','ativa','matriculado','active') OR m.session_id IS NULL
 THEN RAISE EXCEPTION 'ENROLLMENT_NOT_EDITABLE' USING ERRCODE='23514'; END IF;
 SELECT * INTO t FROM public.turmas WHERE id=m.turma_id AND escola_id=m.escola_id FOR SHARE;
 IF NOT FOUND OR t.session_id IS DISTINCT FROM m.session_id OR t.ano_letivo_id IS DISTINCT FROM m.session_id
 OR t.status_validacao IS DISTINCT FROM 'ativo' OR lower(coalesce(t.status_fecho,'')) NOT IN ('aberto','open')
 OR NOT EXISTS(SELECT 1 FROM public.anos_letivos y WHERE y.id=m.session_id AND y.escola_id=m.escola_id AND y.ativo)
 THEN RAISE EXCEPTION 'CURRICULAR_CONTEXT_NOT_EDITABLE' USING ERRCODE='23514'; END IF;
 SELECT count(DISTINCT o.revision),(array_agg(o.revision))[1],coalesce(array_agg(o.turma_disciplina_id ORDER BY o.turma_disciplina_id) FILTER(WHERE o.selected),'{}')
 INTO n,old_rev,before_ids FROM internal.matricula_curricular_opcoes o WHERE o.matricula_id=m.id;
 IF n>1 OR old_rev IS DISTINCT FROM p_revision THEN RAISE EXCEPTION 'CURRICULAR_SELECTION_CONFLICT' USING ERRCODE='40001'; END IF;
 -- Lock exact existing offerings/matrix/curriculum before validating choices.
 PERFORM 1 FROM public.turma_disciplinas td JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=td.escola_id
 JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=cm.escola_id
 WHERE td.escola_id=m.escola_id AND td.turma_id=m.turma_id ORDER BY td.id FOR SHARE OF td,cm,cc;
 SELECT coalesce(array_agg(td.id ORDER BY td.id),'{}') INTO opt FROM public.turma_disciplinas td
 JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=td.escola_id
 JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=cm.escola_id
 WHERE td.escola_id=m.escola_id AND td.turma_id=m.turma_id AND cm.obrigatoria=false AND cm.ativo
 AND cm.classe_id=t.classe_id AND cm.curso_id=t.curso_id AND cc.ano_letivo_id=m.session_id AND cc.status='published';
 IF cardinality(opt)=0 OR NOT p_selected<@opt OR EXISTS(
   SELECT 1 FROM internal.matricula_curricular_offers_v1(m.escola_id,m.id) f
   WHERE NOT f.obrigatoria AND NOT f.offering_id=ANY(opt)
 ) THEN RAISE EXCEPTION 'INVALID_CURRICULAR_OFFER' USING ERRCODE='23514'; END IF;
 IF old_rev IS NOT NULL AND before_ids @> p_selected AND before_ids <@ p_selected
 AND (SELECT count(*) FROM internal.matricula_curricular_opcoes o WHERE o.matricula_id=m.id)=cardinality(opt)
 THEN RETURN klasse_private.matricula_curricular_get_v1(p_escola_id,p_matricula_id); END IF;
 -- Conservative: evidence anywhere in the enrollment or official publication
 -- in its class/period prevents a changed selection. Publication concurrency
 -- and all writers must be homologated before the gate is enabled.
 IF EXISTS(SELECT 1 FROM public.notas x WHERE x.matricula_id=m.id)
 OR EXISTS(SELECT 1 FROM public.lancamentos x WHERE x.matricula_id=m.id)
 OR EXISTS(SELECT 1 FROM public.notas_avaliacoes x WHERE x.matricula_id=m.id)
 OR EXISTS(SELECT 1 FROM public.frequencias x WHERE x.matricula_id=m.id)
 OR EXISTS(SELECT 1 FROM public.frequencia_status_periodo x WHERE x.matricula_id=m.id)
 OR EXISTS(SELECT 1 FROM public.exame_resultados x WHERE x.matricula_id=m.id)
 OR EXISTS(SELECT 1 FROM public.historico_anos x WHERE x.matricula_id=m.id)
 OR EXISTS(SELECT 1 FROM public.dependencias_academicas_transicao x WHERE x.matricula_destino_id=m.id OR x.matricula_origem_id=m.id)
 OR EXISTS(SELECT 1 FROM public.pauta_conclusoes x JOIN public.turma_disciplinas td ON td.id=x.turma_disciplina_id AND td.escola_id=x.escola_id
 JOIN public.periodos_letivos pl ON pl.id=x.periodo_letivo_id AND pl.escola_id=x.escola_id
 WHERE x.escola_id=m.escola_id AND td.turma_id=m.turma_id AND pl.ano_letivo_id=m.session_id)
 OR EXISTS(SELECT 1 FROM public.pautas_oficiais x JOIN public.periodos_letivos pl ON pl.id=x.periodo_letivo_id AND pl.escola_id=x.escola_id
 WHERE x.escola_id=m.escola_id AND x.turma_id=m.turma_id AND pl.ano_letivo_id=m.session_id AND x.status='SUCCESS')
 THEN RAISE EXCEPTION 'CURRICULAR_EVIDENCE_EXISTS' USING ERRCODE='23514'; END IF;
 rev:=gen_random_uuid();
 DELETE FROM internal.matricula_curricular_opcoes WHERE matricula_id=m.id;
 INSERT INTO internal.matricula_curricular_opcoes(matricula_id,turma_disciplina_id,escola_id,turma_id,session_id,curso_matriz_id,revision,selected)
 SELECT m.id,td.id,m.escola_id,m.turma_id,m.session_id,td.curso_matriz_id,rev,td.id=ANY(p_selected)
 FROM public.turma_disciplinas td WHERE td.id=ANY(opt);
 INSERT INTO public.audit_logs(escola_id,user_id,actor_id,portal,acao,tabela,registro_id,action,entity,entity_id,before,after)
 VALUES(m.escola_id,auth.uid(),auth.uid(),'secretaria','MATRICULA_CURRICULAR_SELECTION','matriculas',m.id::text,
 'MATRICULA_CURRICULAR_SELECTION','matriculas',m.id::text,jsonb_build_object('revision',old_rev,'selected',before_ids),jsonb_build_object('revision',rev,'selected',p_selected));
 RETURN klasse_private.matricula_curricular_get_v1(p_escola_id,p_matricula_id);
END $$;
REVOKE ALL ON FUNCTION klasse_private.matricula_curricular_set_v1(uuid,uuid,uuid,uuid[]) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION klasse_private.matricula_curricular_set_v1(uuid,uuid,uuid,uuid[]) TO authenticated;
CREATE FUNCTION public.matricula_curricular_set_v1(p_escola_id uuid,p_matricula_id uuid,p_revision uuid,p_selected uuid[])
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
 SELECT klasse_private.matricula_curricular_set_v1(p_escola_id,p_matricula_id,p_revision,p_selected)
$$;
REVOKE ALL ON FUNCTION public.matricula_curricular_set_v1(uuid,uuid,uuid,uuid[]) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.matricula_curricular_set_v1(uuid,uuid,uuid,uuid[]) TO authenticated;

-- Exact teacher assignment plus bounded batch: return only eligible IDs from
-- the caller's already-scoped class roster, never a second student list.
CREATE FUNCTION klasse_private.professor_curricular_roster_v1(p_escola_id uuid,p_turma_disciplina_id uuid,p_matriculas uuid[])
RETURNS uuid[] LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF auth.uid() IS NULL OR NOT internal.klasse_grade_teacher(p_escola_id,p_turma_disciplina_id)
 THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE='42501'; END IF;
 IF p_matriculas IS NULL OR cardinality(p_matriculas)>200 THEN RAISE EXCEPTION 'INVALID_ROSTER' USING ERRCODE='22023'; END IF;
 RETURN ARRAY(SELECT m.id FROM public.matriculas m JOIN public.turma_disciplinas td
 ON td.id=p_turma_disciplina_id AND td.escola_id=m.escola_id AND td.turma_id=m.turma_id
 WHERE m.id=ANY(p_matriculas) AND m.escola_id=p_escola_id AND m.ativo AND m.status IN ('ativo','ativa','matriculado','active')
 AND internal.matricula_curricular_eligible_v1(m.escola_id,m.id,td.id)
 ORDER BY m.id);
END $$;
REVOKE ALL ON FUNCTION klasse_private.professor_curricular_roster_v1(uuid,uuid,uuid[]) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION klasse_private.professor_curricular_roster_v1(uuid,uuid,uuid[]) TO authenticated;
CREATE FUNCTION public.professor_curricular_roster_v1(p_escola_id uuid,p_turma_disciplina_id uuid,p_matriculas uuid[])
RETURNS uuid[] LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
 SELECT klasse_private.professor_curricular_roster_v1(p_escola_id,p_turma_disciplina_id,p_matriculas)
$$;
REVOKE ALL ON FUNCTION public.professor_curricular_roster_v1(uuid,uuid,uuid[]) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.professor_curricular_roster_v1(uuid,uuid,uuid[]) TO authenticated;
COMMIT;
