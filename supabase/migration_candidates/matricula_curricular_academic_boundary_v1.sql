-- Apply after matricula_curricular_selection_v1. Keep feature gate false.
-- Existing row locks serialize enrollment changes and academic evidence.
BEGIN;
CREATE FUNCTION internal.matricula_curricular_evidence_guard_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE m public.matriculas%ROWTYPE; offering uuid; school uuid;
BEGIN
 IF NOT internal.matricula_curricular_enabled_v1() THEN RETURN NEW; END IF;
 SELECT * INTO m FROM public.matriculas WHERE id=NEW.matricula_id FOR SHARE;
 IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM internal.matricula_curricular_opcoes o WHERE o.matricula_id=m.id)
 THEN RETURN NEW; END IF;
 IF TG_TABLE_NAME='frequencias' OR TG_RELID IN (SELECT relid FROM pg_partition_tree('public.frequencias'::regclass)) THEN
   -- Lesson identity, not free-text discipline or legacy course_offering.
   SELECT a.turma_disciplina_id,a.escola_id INTO offering,school FROM public.aulas a WHERE a.id=NEW.aula_id;
 ELSE
   SELECT a.turma_disciplina_id,a.escola_id INTO offering,school FROM public.avaliacoes a WHERE a.id=NEW.avaliacao_id;
 END IF;
 IF offering IS NULL OR school IS DISTINCT FROM m.escola_id OR
   NOT internal.matricula_curricular_eligible_v1(m.escola_id,m.id,offering)
 THEN RAISE EXCEPTION 'CURRICULAR_OFFER_NOT_SELECTED' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION internal.matricula_curricular_evidence_guard_v1() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER a_01_curricular_eligibility BEFORE INSERT OR UPDATE ON public.notas
 FOR EACH ROW EXECUTE FUNCTION internal.matricula_curricular_evidence_guard_v1();
CREATE TRIGGER a_01_curricular_eligibility BEFORE INSERT OR UPDATE ON public.lancamentos
 FOR EACH ROW EXECUTE FUNCTION internal.matricula_curricular_evidence_guard_v1();
CREATE TRIGGER a_01_curricular_eligibility BEFORE INSERT OR UPDATE ON public.notas_avaliacoes
 FOR EACH ROW EXECUTE FUNCTION internal.matricula_curricular_evidence_guard_v1();
CREATE TRIGGER a_01_curricular_eligibility BEFORE INSERT OR UPDATE ON public.frequencias
 FOR EACH ROW EXECUTE FUNCTION internal.matricula_curricular_evidence_guard_v1();

-- Preserve the complete explicit choice only for identical published matrix
-- identities in the same year/curso/classe. Existing transfer evidence guard
-- remains authoritative; any later rejection rolls back this remap too.
CREATE FUNCTION internal.matricula_curricular_move_guard_v1()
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
 WHERE td.escola_id=OLD.escola_id AND td.turma_id=NEW.turma_id AND cm.obrigatoria=false AND cm.ativo
 AND cc.status='published' AND cc.ano_letivo_id=OLD.session_id AND cm.classe_id=new_t.classe_id AND cm.curso_id=new_t.curso_id;
 IF matched<>expected OR expected<>(SELECT count(*) FROM public.turma_disciplinas td JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=td.escola_id WHERE td.escola_id=OLD.escola_id AND td.turma_id=NEW.turma_id AND cm.obrigatoria=false)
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
REVOKE ALL ON FUNCTION internal.matricula_curricular_move_guard_v1() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER a_01_curricular_move BEFORE UPDATE OF turma_id,escola_id,session_id ON public.matriculas
 FOR EACH ROW EXECUTE FUNCTION internal.matricula_curricular_move_guard_v1();

-- Serialize publication with option changes using the same class row locked
-- FOR SHARE by the selection writer. NOWAIT fails closed rather than deadlock
-- if another publisher already holds a conflicting enrollment lock.
CREATE FUNCTION internal.matricula_curricular_publication_lock_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE turma uuid;
BEGIN
 IF NOT internal.matricula_curricular_enabled_v1() THEN RETURN NEW; END IF;
 IF TG_TABLE_NAME='pauta_conclusoes' THEN
   SELECT td.turma_id INTO turma FROM public.turma_disciplinas td WHERE td.id=NEW.turma_disciplina_id AND td.escola_id=NEW.escola_id;
 ELSE turma:=NEW.turma_id; END IF;
 IF turma IS NULL THEN RAISE EXCEPTION 'CURRICULAR_PUBLICATION_CONTEXT_MISSING' USING ERRCODE='23514'; END IF;
 PERFORM 1 FROM public.turmas t WHERE t.id=turma AND t.escola_id=NEW.escola_id FOR UPDATE NOWAIT;
 IF NOT FOUND THEN RAISE EXCEPTION 'CURRICULAR_PUBLICATION_CONTEXT_MISSING' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION internal.matricula_curricular_publication_lock_v1() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER a_01_curricular_publication BEFORE INSERT OR UPDATE ON public.pauta_conclusoes
 FOR EACH ROW EXECUTE FUNCTION internal.matricula_curricular_publication_lock_v1();
CREATE TRIGGER a_01_curricular_publication BEFORE INSERT OR UPDATE ON public.pautas_oficiais
 FOR EACH ROW EXECUTE FUNCTION internal.matricula_curricular_publication_lock_v1();
COMMIT;
