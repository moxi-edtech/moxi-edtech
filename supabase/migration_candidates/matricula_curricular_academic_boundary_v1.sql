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

-- Never let a class/session change silently detach the selection. A dedicated
-- school transfer reconciliation must eventually map choices explicitly.
CREATE FUNCTION internal.matricula_curricular_move_guard_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF internal.matricula_curricular_enabled_v1() AND
 (NEW.turma_id,NEW.escola_id,NEW.session_id) IS DISTINCT FROM (OLD.turma_id,OLD.escola_id,OLD.session_id)
 AND EXISTS(SELECT 1 FROM internal.matricula_curricular_opcoes o WHERE o.matricula_id=OLD.id)
 THEN RAISE EXCEPTION 'CURRICULAR_TRANSFER_REQUIRES_RECONCILIATION' USING ERRCODE='23514'; END IF;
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
