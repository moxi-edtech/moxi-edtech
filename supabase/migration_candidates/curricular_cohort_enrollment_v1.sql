-- Candidate after curricular_cohort_resolution_v1 and existing individual
-- selection + academic boundary. Preserve signatures, grants and role checks.
-- Cohort participation is inherited; individual optativas are unchanged.
-- Explicit selection intent (UI/API) and all transfer writers are still cutover blockers.
BEGIN;

CREATE OR REPLACE FUNCTION internal.matricula_curricular_offers_v1(p_school uuid,p_enrollment uuid)
RETURNS TABLE(offering_id uuid,disciplina_id uuid,matrix_id uuid,obrigatoria boolean,selected boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT td.id,cm.disciplina_id,cm.id,(cm.obrigatoria IS DISTINCT FROM false OR cm.grupo_opcao_turma IS NOT NULL),
   CASE WHEN (cm.obrigatoria IS DISTINCT FROM false OR cm.grupo_opcao_turma IS NOT NULL) OR NOT internal.matricula_curricular_enabled_v1() THEN true
        WHEN NOT EXISTS(SELECT 1 FROM internal.matricula_curricular_opcoes x WHERE x.matricula_id=m.id) THEN true
        ELSE coalesce(o.selected,false) END
 FROM public.matriculas m
 JOIN public.turma_disciplinas td ON td.escola_id=m.escola_id AND td.turma_id=m.turma_id
 JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=td.escola_id
 LEFT JOIN internal.matricula_curricular_opcoes o ON o.matricula_id=m.id AND o.turma_disciplina_id=td.id
 AND o.escola_id=m.escola_id AND o.turma_id=m.turma_id AND o.session_id=m.session_id AND o.curso_matriz_id=cm.id
 WHERE m.id=p_enrollment AND m.escola_id=p_school
   AND (NOT td.personalizada_turma OR internal.curricular_oferta_personalizada_valida_v1(m.escola_id,m.turma_id,td.id))
$$;

CREATE OR REPLACE FUNCTION internal.matricula_curricular_eligible_v1(p_school uuid,p_enrollment uuid,p_offering uuid)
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
       AND o.curso_matriz_id=cm.id AND cm.obrigatoria=false AND cm.grupo_opcao_turma IS NULL))
 OR EXISTS(SELECT 1 FROM internal.matricula_curricular_offers_v1(p_school,p_enrollment) f
   WHERE NOT f.obrigatoria AND NOT EXISTS(SELECT 1 FROM internal.matricula_curricular_opcoes o
     WHERE o.matricula_id=p_enrollment AND o.turma_disciplina_id=f.offering_id))
 THEN RAISE EXCEPTION 'CURRICULAR_SELECTION_CONTEXT_CHANGED' USING ERRCODE='40001'; END IF;
 RETURN EXISTS(SELECT 1 FROM internal.matricula_curricular_offers_v1(p_school,p_enrollment) f
   WHERE f.offering_id=p_offering AND f.selected);
END $$;

CREATE OR REPLACE FUNCTION klasse_private.matricula_curricular_set_v1(p_escola_id uuid,p_matricula_id uuid,p_revision uuid,p_selected uuid[])
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE m public.matriculas%ROWTYPE; t public.turmas%ROWTYPE; rev uuid; old_rev uuid; n int;
 opt uuid[]; before_ids uuid[];
BEGIN
 IF NOT internal.student_private_access_v1(p_escola_id) THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE='42501'; END IF;
 IF NOT internal.matricula_curricular_enabled_v1() THEN RAISE EXCEPTION 'CURRICULAR_SELECTION_NOT_ENABLED' USING ERRCODE='55000'; END IF;
 IF p_selected IS NULL OR cardinality(p_selected)>100 OR array_position(p_selected,NULL) IS NOT NULL OR
    cardinality(p_selected)<>(SELECT count(DISTINCT x) FROM unnest(p_selected) x)
 THEN RAISE EXCEPTION 'INVALID_SELECTION' USING ERRCODE='22023'; END IF;
 SELECT * INTO m FROM public.matriculas WHERE id=p_matricula_id AND escola_id=p_escola_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'ENROLLMENT_NOT_EDITABLE' USING ERRCODE='23514'; END IF;
 SELECT * INTO t FROM public.turmas WHERE id=m.turma_id AND escola_id=m.escola_id FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'CURRICULAR_CONTEXT_NOT_EDITABLE' USING ERRCODE='23514'; END IF;
 SELECT * INTO m FROM public.matriculas WHERE id=p_matricula_id AND escola_id=p_escola_id AND turma_id=t.id FOR UPDATE;
 IF NOT FOUND OR NOT coalesce(m.ativo,false) OR coalesce(m.status,'') NOT IN ('ativo','ativa','matriculado','active') OR m.session_id IS NULL
 THEN RAISE EXCEPTION 'ENROLLMENT_NOT_EDITABLE' USING ERRCODE='23514'; END IF;
 IF t.session_id IS DISTINCT FROM m.session_id OR t.ano_letivo_id IS DISTINCT FROM m.session_id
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
 WHERE td.escola_id=m.escola_id AND td.turma_id=m.turma_id AND cm.obrigatoria=false AND cm.grupo_opcao_turma IS NULL AND cm.ativo
 AND cm.classe_id=t.classe_id AND cm.curso_id=t.curso_id AND cc.ano_letivo_id=m.session_id
 AND ((cc.status='published' AND NOT td.personalizada_turma) OR internal.curricular_oferta_personalizada_valida_v1(m.escola_id,m.turma_id,td.id));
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
 WHERE x.escola_id=m.escola_id AND x.turma_id=m.turma_id AND pl.ano_letivo_id=m.session_id AND x.status IN ('PROCESSING','SUCCESS'))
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

CREATE OR REPLACE FUNCTION internal.matricula_curricular_move_guard_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE old_t public.turmas%ROWTYPE; new_t public.turmas%ROWTYPE; rev uuid; expected int; matched int; old_choices jsonb; new_choices jsonb;
BEGIN
 IF NOT internal.matricula_curricular_enabled_v1() OR
 (NEW.turma_id,NEW.escola_id,NEW.session_id) IS NOT DISTINCT FROM (OLD.turma_id,OLD.escola_id,OLD.session_id)
 OR NOT EXISTS(SELECT 1 FROM internal.matricula_curricular_opcoes o WHERE o.matricula_id=OLD.id)
 THEN RETURN NEW; END IF;
 IF NOT internal.student_private_access_v1(OLD.escola_id) OR NEW.escola_id IS DISTINCT FROM OLD.escola_id
 OR NEW.session_id IS DISTINCT FROM OLD.session_id THEN
 RAISE EXCEPTION 'CURRICULAR_TRANSFER_REQUIRES_RECONCILIATION' USING ERRCODE='23514'; END IF;
 -- Canonical transfer locks both classes before enrollment. Direct DML cannot
 -- wait in reverse order; NOWAIT rejects the competing transaction.
 PERFORM 1 FROM public.turmas WHERE escola_id=OLD.escola_id AND id IN(OLD.turma_id,NEW.turma_id) ORDER BY id FOR UPDATE NOWAIT;
 SELECT * INTO old_t FROM public.turmas WHERE id=OLD.turma_id AND escola_id=OLD.escola_id;
 SELECT * INTO new_t FROM public.turmas WHERE id=NEW.turma_id AND escola_id=OLD.escola_id;
 IF old_t.id IS NULL OR new_t.id IS NULL OR old_t.classe_id IS DISTINCT FROM new_t.classe_id OR old_t.curso_id IS DISTINCT FROM new_t.curso_id
 OR new_t.session_id IS DISTINCT FROM OLD.session_id OR new_t.ano_letivo_id IS DISTINCT FROM OLD.session_id
 OR new_t.status_validacao IS DISTINCT FROM 'ativo' OR new_t.status_fecho IS DISTINCT FROM 'ABERTO'
 THEN RAISE EXCEPTION 'CURRICULAR_TRANSFER_REQUIRES_RECONCILIATION' USING ERRCODE='23514'; END IF;
 IF EXISTS(SELECT 1 FROM public.pauta_conclusoes p JOIN public.turma_disciplinas td ON td.id=p.turma_disciplina_id AND td.escola_id=p.escola_id
 JOIN public.periodos_letivos pl ON pl.id=p.periodo_letivo_id AND pl.escola_id=p.escola_id
 WHERE p.escola_id=OLD.escola_id AND td.turma_id IN(OLD.turma_id,NEW.turma_id) AND pl.ano_letivo_id=OLD.session_id)
 OR EXISTS(SELECT 1 FROM public.pautas_oficiais p JOIN public.periodos_letivos pl ON pl.id=p.periodo_letivo_id AND pl.escola_id=p.escola_id
 WHERE p.escola_id=OLD.escola_id AND p.turma_id IN(OLD.turma_id,NEW.turma_id) AND pl.ano_letivo_id=OLD.session_id AND p.status IN ('PROCESSING','SUCCESS'))
 THEN RAISE EXCEPTION 'CURRICULAR_PUBLICATION_EXISTS' USING ERRCODE='23514'; END IF;
 -- Fail closed on any old selection drift.
 PERFORM internal.matricula_curricular_eligible_v1(OLD.escola_id,OLD.id,o.turma_disciplina_id)
 FROM internal.matricula_curricular_opcoes o WHERE o.matricula_id=OLD.id;
 SELECT count(*),jsonb_agg(jsonb_build_object('offering_id',o.turma_disciplina_id,'selected',o.selected,'revision',o.revision))
 INTO expected,old_choices FROM internal.matricula_curricular_opcoes o WHERE o.matricula_id=OLD.id;
 PERFORM 1 FROM public.turma_disciplinas td JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=td.escola_id
 JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=cm.escola_id
 WHERE td.escola_id=OLD.escola_id AND td.turma_id=NEW.turma_id ORDER BY td.id FOR SHARE OF td,cm,cc;
 SELECT count(*) INTO matched FROM public.turma_disciplinas td
 JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=td.escola_id
 JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=cm.escola_id
 JOIN internal.matricula_curricular_opcoes o ON o.matricula_id=OLD.id AND o.curso_matriz_id=cm.id
 WHERE td.escola_id=OLD.escola_id AND td.turma_id=NEW.turma_id AND cm.obrigatoria=false AND cm.grupo_opcao_turma IS NULL AND cm.ativo
 AND ((cc.status='published' AND NOT td.personalizada_turma) OR internal.curricular_oferta_personalizada_valida_v1(OLD.escola_id,NEW.turma_id,td.id))
 AND cc.ano_letivo_id=OLD.session_id AND cm.classe_id=new_t.classe_id AND cm.curso_id=new_t.curso_id;
 IF matched<>expected OR expected<>(SELECT count(*) FROM public.turma_disciplinas td JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=td.escola_id WHERE td.escola_id=OLD.escola_id AND td.turma_id=NEW.turma_id AND cm.obrigatoria=false AND cm.grupo_opcao_turma IS NULL)
 OR EXISTS(SELECT 1 FROM internal.matricula_curricular_opcoes o WHERE o.matricula_id=OLD.id AND 1<>(SELECT count(*) FROM public.turma_disciplinas td WHERE td.escola_id=OLD.escola_id AND td.turma_id=NEW.turma_id AND td.curso_matriz_id=o.curso_matriz_id))
 THEN RAISE EXCEPTION 'CURRICULAR_TRANSFER_REQUIRES_RECONCILIATION' USING ERRCODE='23514'; END IF;
 rev:=gen_random_uuid();
 UPDATE internal.matricula_curricular_opcoes o SET turma_disciplina_id=td.id,turma_id=NEW.turma_id,revision=rev
 FROM public.turma_disciplinas td WHERE o.matricula_id=OLD.id AND td.escola_id=OLD.escola_id AND td.turma_id=NEW.turma_id AND td.curso_matriz_id=o.curso_matriz_id;
 SELECT jsonb_agg(jsonb_build_object('offering_id',o.turma_disciplina_id,'selected',o.selected,'revision',o.revision)) INTO new_choices
 FROM internal.matricula_curricular_opcoes o WHERE o.matricula_id=OLD.id;
 INSERT INTO public.audit_logs(escola_id,user_id,actor_id,portal,acao,tabela,registro_id,action,entity,entity_id,before,after)
 VALUES(OLD.escola_id,auth.uid(),auth.uid(),'secretaria','MATRICULA_CURRICULAR_TRANSFER','matriculas',OLD.id::text,'MATRICULA_CURRICULAR_TRANSFER','matriculas',OLD.id::text,old_choices,new_choices);
 RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION public.klasse_guard_matricula_turma_context_v1()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'pg_catalog','public'
AS $guard$
DECLARE v_turma record; v_ano record; v_ids uuid[]; v_validate boolean;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.alunos a
                 WHERE a.id=NEW.aluno_id AND a.escola_id=NEW.escola_id) THEN
    RAISE EXCEPTION 'ENROLLMENT_STUDENT_TENANT_MISMATCH'
      USING ERRCODE='23514';
  END IF;

  IF NEW.turma_id IS NULL THEN
    IF NEW.status IN ('ativo','ativa','active','concluido','transferido') THEN
      RAISE EXCEPTION 'ENROLLMENT_CLASS_REQUIRED: active/closed enrollment requires a class'
        USING ERRCODE='23514';
    END IF;
    IF NEW.session_id IS NOT NULL THEN
      SELECT id,ano,escola_id INTO v_ano FROM public.anos_letivos WHERE id=NEW.session_id;
      IF NOT FOUND OR v_ano.escola_id IS DISTINCT FROM NEW.escola_id
         OR (NEW.ano_letivo IS NOT NULL AND NEW.ano_letivo<>v_ano.ano) THEN
        RAISE EXCEPTION 'ENROLLMENT_YEAR_TENANT_MISMATCH'
          USING ERRCODE='23514';
      END IF;
      NEW.ano_letivo:=v_ano.ano;
    END IF;
    RETURN NEW;
  END IF;

  SELECT t.id,t.escola_id,t.curso_id,t.classe_id,t.ano_letivo,t.session_id,
         c.escola_id AS classe_escola_id,c.curso_id AS classe_curso_id,
         al.id AS ano_id,al.escola_id AS ano_escola_id,al.ano AS ano_numero
  INTO v_turma
  FROM public.turmas t
  LEFT JOIN public.classes c ON c.id=t.classe_id
  LEFT JOIN public.anos_letivos al ON al.id=t.session_id
  WHERE t.id=NEW.turma_id;

  IF NOT FOUND OR v_turma.escola_id IS DISTINCT FROM NEW.escola_id
     OR v_turma.classe_id IS NULL OR v_turma.curso_id IS NULL
     OR v_turma.classe_escola_id IS DISTINCT FROM NEW.escola_id
     OR v_turma.classe_curso_id IS DISTINCT FROM v_turma.curso_id THEN
    RAISE EXCEPTION 'ENROLLMENT_TURMA_CLASS_COURSE_MISMATCH'
      USING ERRCODE='23514';
  END IF;

  IF v_turma.ano_id IS NULL OR v_turma.ano_escola_id IS DISTINCT FROM NEW.escola_id
     OR v_turma.ano_letivo IS DISTINCT FROM v_turma.ano_numero THEN
    RAISE EXCEPTION 'ENROLLMENT_TURMA_YEAR_MISMATCH'
      USING ERRCODE='23514';
  END IF;

  IF NEW.session_id IS NOT NULL AND NEW.session_id IS DISTINCT FROM v_turma.session_id THEN
    RAISE EXCEPTION 'ENROLLMENT_SESSION_MISMATCH'
      USING ERRCODE='23514';
  END IF;
  IF NEW.ano_letivo IS NOT NULL AND NEW.ano_letivo IS DISTINCT FROM v_turma.ano_letivo THEN
    RAISE EXCEPTION 'ENROLLMENT_ACADEMIC_YEAR_MISMATCH'
      USING ERRCODE='23514';
  END IF;

  -- Reuse the canonical enrollment guard. A new enrollment or destination
  -- must have the cohort's complete effective offerings, under the same class
  -- row lock as publication. Do not re-evaluate historical status-only writes.
  IF TG_OP='INSERT' THEN
    v_validate:=true;
  ELSE
    v_validate:=(NEW.turma_id,NEW.session_id,NEW.escola_id,NEW.aluno_id)
      IS DISTINCT FROM (OLD.turma_id,OLD.session_id,OLD.escola_id,OLD.aluno_id)
      OR (NEW.status IN ('ativo','ativa','active','matriculado')
        AND coalesce(OLD.status,'') NOT IN ('ativo','ativa','active','matriculado'));
  END IF;
  IF v_validate THEN
    PERFORM 1 FROM public.turmas t WHERE t.id=NEW.turma_id AND t.escola_id=NEW.escola_id FOR SHARE NOWAIT;
    IF NOT FOUND THEN RAISE EXCEPTION 'ENROLLMENT_TURMA_CONTEXT_MISMATCH' USING ERRCODE='23514'; END IF;
    IF EXISTS(SELECT 1 FROM public.turmas t WHERE t.id=NEW.turma_id AND t.escola_id=NEW.escola_id
      AND t.opcoes_curriculares_turma<>'{}'::jsonb)
      OR EXISTS(SELECT 1 FROM public.curso_matriz cm JOIN public.curso_curriculos cc
        ON cc.id=cm.curso_curriculo_id AND cc.escola_id=cm.escola_id
        AND cc.curso_id=v_turma.curso_id AND cc.ano_letivo_id=v_turma.session_id AND cc.status='published'
        AND (cc.classe_id IS NULL OR cc.classe_id=v_turma.classe_id)
        WHERE cm.escola_id=NEW.escola_id AND cm.curso_id=v_turma.curso_id AND cm.classe_id=v_turma.classe_id
          AND cm.ativo AND cm.grupo_opcao_turma IS NOT NULL) THEN
      v_ids:=internal.curricular_cohort_matrix_ids_v1(NEW.escola_id,NEW.turma_id,NULL);
      IF EXISTS(SELECT 1 FROM public.curso_matriz cm WHERE cm.id=ANY(v_ids) AND cm.escola_id=NEW.escola_id
        AND cm.grupo_opcao_turma IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.turma_disciplinas td
          WHERE td.escola_id=NEW.escola_id AND td.turma_id=NEW.turma_id AND td.curso_matriz_id=cm.id))
      OR EXISTS(SELECT 1 FROM public.turma_disciplinas td JOIN public.curso_matriz cm
          ON cm.id=td.curso_matriz_id AND cm.escola_id=td.escola_id
          WHERE td.escola_id=NEW.escola_id AND td.turma_id=NEW.turma_id
            AND cm.grupo_opcao_turma IS NOT NULL AND NOT cm.id=ANY(v_ids))
      THEN RAISE EXCEPTION 'ENROLLMENT_CURRICULAR_COHORT_OFFER_INCOMPLETE' USING ERRCODE='23514'; END IF;
    END IF;
  END IF;

  -- A turma is the SSOT; never accept a client-supplied year over it.
  NEW.session_id:=v_turma.session_id;
  NEW.ano_letivo:=v_turma.ano_letivo;
  RETURN NEW;
END;
$guard$;
COMMIT;
