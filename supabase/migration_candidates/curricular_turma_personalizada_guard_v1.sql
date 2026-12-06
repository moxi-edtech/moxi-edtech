-- Candidate only; depends on curricular_turma_personalizada_v1.
BEGIN;
CREATE FUNCTION internal.guard_turma_personalizada_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
BEGIN
 IF TG_OP='UPDATE' AND OLD.personalizada_turma AND NOT NEW.personalizada_turma THEN
   RAISE EXCEPTION 'A remoção da personalização exige reconciliação académica.' USING ERRCODE='23514';
 END IF;
 IF NOT NEW.personalizada_turma THEN RETURN NEW; END IF;
 IF TG_OP='UPDATE' AND (OLD.personalizada_turma,OLD.escola_id,OLD.turma_id,OLD.curso_matriz_id)
   IS NOT DISTINCT FROM (NEW.personalizada_turma,NEW.escola_id,NEW.turma_id,NEW.curso_matriz_id) THEN RETURN NEW; END IF;
 IF auth.uid() IS NULL OR NEW.escola_id IS DISTINCT FROM public.current_tenant_escola_id()
   OR NOT coalesce(public.user_has_role_in_school(NEW.escola_id,ARRAY['admin_escola','admin','admin_secretaria','diretor']),false)
 THEN RAISE EXCEPTION 'Sem permissão.' USING ERRCODE='42501'; END IF;
 IF NOT internal.curricular_oferta_personalizada_valida_v1(NEW.escola_id,NEW.turma_id,NEW.id)
 THEN RAISE EXCEPTION 'Disciplina incompatível com a turma ou as opções curriculares.' USING ERRCODE='23514'; END IF;
 INSERT INTO public.audit_logs(escola_id,actor_id,action,entity,portal,details)
 VALUES(NEW.escola_id,auth.uid(),'TURMA_OFERTA_PERSONALIZADA','turma_disciplinas','secretaria',
   jsonb_build_object('turma_id',NEW.turma_id,'oferta_id',NEW.id));
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION internal.guard_turma_personalizada_v1() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER turma_disciplina_personalizada_guard
AFTER INSERT OR UPDATE OF personalizada_turma,escola_id,turma_id,curso_matriz_id ON public.turma_disciplinas
FOR EACH ROW EXECUTE FUNCTION internal.guard_turma_personalizada_v1();
COMMIT;
