-- Candidate only. Closed enrolments, no competing academic year, no financial or other direct dependencies.
BEGIN;
CREATE TABLE internal.student_integrity_moves (
 operation_id uuid PRIMARY KEY DEFAULT gen_random_uuid(), escola_id uuid NOT NULL,
 source_id uuid NOT NULL REFERENCES public.alunos(id) ON DELETE RESTRICT,
 canonical_id uuid NOT NULL REFERENCES public.alunos(id) ON DELETE RESTRICT,
 matricula_ids uuid[] NOT NULL, created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(escola_id,source_id,canonical_id)
);
ALTER TABLE internal.student_integrity_moves ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON internal.student_integrity_moves FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION internal.student_integrity_has_other_enrollment_refs(p_ids uuid[])
RETURNS boolean LANGUAGE plpgsql STABLE SET search_path='' AS $$
DECLARE r record; v_found boolean;
BEGIN
 FOR r IN SELECT DISTINCT n.nspname sch,c.relname tbl,a.attname col
 FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
 JOIN pg_catalog.pg_attribute a ON a.attrelid=c.oid
 WHERE c.relkind IN ('r','p') AND NOT c.relispartition AND a.attnum>0 AND NOT a.attisdropped
 AND n.nspname IN ('public','financeiro','internal') AND a.atttypid='uuid'::regtype
 AND (a.attname='matricula_id' OR EXISTS(SELECT 1 FROM pg_catalog.pg_constraint k WHERE k.conrelid=c.oid AND k.contype='f' AND k.confrelid='public.matriculas'::regclass AND a.attnum=ANY(k.conkey)))
 AND NOT(n.nspname='public' AND c.relname='notas' AND a.attname='matricula_id')
 LOOP
  EXECUTE pg_catalog.format('SELECT EXISTS(SELECT 1 FROM %I.%I WHERE %I=ANY($1))',r.sch,r.tbl,r.col) INTO v_found USING p_ids;
  IF v_found THEN RETURN true; END IF;
 END LOOP;
 RETURN false;
END $$;
REVOKE ALL ON FUNCTION internal.student_integrity_has_other_enrollment_refs(uuid[]) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION internal.student_integrity_move_academic(p_school uuid,p_source uuid,p_target uuid)
RETURNS boolean LANGUAGE plpgsql VOLATILE SET search_path='' AS $$
DECLARE s public.alunos%ROWTYPE; t public.alunos%ROWTYPE; v_ids uuid[]; v_before jsonb; v_after jsonb; v_deps text[];
BEGIN
 PERFORM internal.student_identity_fence(p_school);
 PERFORM 1 FROM public.alunos WHERE escola_id=p_school AND id IN(p_source,p_target) ORDER BY id FOR UPDATE;
 SELECT * INTO s FROM public.alunos WHERE escola_id=p_school AND id=p_source AND deleted_at IS NULL;
 SELECT * INTO t FROM public.alunos WHERE escola_id=p_school AND id=p_target AND deleted_at IS NULL;
 IF s.id IS NULL OR t.id IS NULL OR NOT internal.student_identity_safe_pair(s,t)
   OR cardinality(array_remove(ARRAY[internal.student_identity_doc(s.bi_numero),internal.student_identity_doc(s.numero_documento)],NULL))=0
   OR EXISTS(SELECT 1 FROM internal.student_identity_candidates(p_school,coalesce(s.nome,s.nome_completo),s.data_nascimento,s.bi_numero,s.numero_documento) c WHERE c.aluno_id NOT IN(s.id,t.id))
   OR EXISTS(SELECT 1 FROM internal.student_identity_archive_events e WHERE e.escola_id=p_school AND e.action='restore' AND e.source_id IN(s.id,t.id) AND e.canonical_id IN(s.id,t.id))
 THEN RETURN false; END IF;
 v_deps:=internal.student_identity_dependencies(s.id);
 IF v_deps IS DISTINCT FROM ARRAY['public.matriculas']::text[] THEN RETURN false; END IF;
 IF EXISTS(SELECT 1 FROM public.matriculas m WHERE m.escola_id=p_school AND m.aluno_id=s.id
    AND (m.ativo IS DISTINCT FROM false OR m.status IS NULL OR m.status NOT IN ('concluido','reprovado','transferido')
      OR m.ano_letivo IS NULL OR m.origem_transicao_matricula_id IS NOT NULL
      OR EXISTS(SELECT 1 FROM public.matriculas x WHERE x.origem_transicao_matricula_id=m.id)
      OR EXISTS(SELECT 1 FROM public.matriculas x WHERE x.escola_id=p_school AND x.aluno_id=t.id AND (x.ano_letivo=m.ano_letivo OR x.session_id=m.session_id))
      OR EXISTS(SELECT 1 FROM public.mensalidades x WHERE x.matricula_id=m.id)
      OR EXISTS(SELECT 1 FROM public.historico_anos x WHERE x.matricula_id=m.id)
      OR EXISTS(SELECT 1 FROM public.matriculas x JOIN public.financeiro_agregados_membros am ON am.aluno_id=x.aluno_id
         WHERE x.escola_id=p_school AND x.session_id=m.session_id AND x.status IN ('ativa','ativo','active','matriculado'))
    )) THEN RETURN false; END IF;
 SELECT array_agg(m.id ORDER BY m.id) INTO v_ids FROM public.matriculas m WHERE m.escola_id=p_school AND m.aluno_id=s.id;
 IF coalesce(cardinality(v_ids),0)=0 OR cardinality(v_ids)>20 THEN RETURN false; END IF;
 PERFORM 1 FROM public.matriculas WHERE id=ANY(v_ids) ORDER BY id FOR UPDATE;
 IF internal.student_integrity_has_other_enrollment_refs(v_ids) THEN RETURN false; END IF;
 SELECT coalesce(jsonb_agg(to_jsonb(m)-ARRAY['aluno_id','updated_at','updated_by']::text[] ORDER BY m.id),'[]'::jsonb) INTO v_before FROM public.matriculas m WHERE m.id=ANY(v_ids);
 UPDATE public.matriculas SET aluno_id=t.id WHERE escola_id=p_school AND aluno_id=s.id AND id=ANY(v_ids);
 SELECT coalesce(jsonb_agg(to_jsonb(m)-ARRAY['aluno_id','updated_at','updated_by']::text[] ORDER BY m.id),'[]'::jsonb) INTO v_after FROM public.matriculas m WHERE m.id=ANY(v_ids);
 IF v_before IS DISTINCT FROM v_after OR EXISTS(SELECT 1 FROM public.matriculas WHERE id=ANY(v_ids) AND aluno_id IS DISTINCT FROM t.id)
    OR NOT internal.student_integrity_can_archive(s,t) THEN RAISE EXCEPTION 'IDENTITY_MOVE_POSTCONDITION' USING ERRCODE='P0001'; END IF;
 -- Archive and move must be in one transaction. Keep IDs (including grades).
 PERFORM internal.student_identity_archive(p_school,s.id,t.id,gen_random_uuid(),'Reconciliação automática de matrículas históricas sem colisões nem movimentos financeiros');
 INSERT INTO internal.student_integrity_moves(escola_id,source_id,canonical_id,matricula_ids) VALUES(p_school,s.id,t.id,v_ids);
 RETURN true;
END $$;
REVOKE ALL ON FUNCTION internal.student_integrity_move_academic(uuid,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;

-- Until coordinated reverse ownership is implemented, never perform a partial restore.
CREATE FUNCTION internal.student_integrity_guard_moved_restore() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF OLD.deleted_at IS NOT NULL AND NEW.deleted_at IS NULL
    AND EXISTS(SELECT 1 FROM internal.student_integrity_moves m WHERE m.escola_id=OLD.escola_id AND m.source_id=OLD.id)
 THEN RAISE EXCEPTION 'IDENTITY_MOVE_RESTORE_REQUIRED' USING ERRCODE='P0001'; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION internal.student_integrity_guard_moved_restore() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER trg_identity_move_restore BEFORE UPDATE OF deleted_at ON public.alunos FOR EACH ROW EXECUTE FUNCTION internal.student_integrity_guard_moved_restore();
-- Not called by automatic worker until full-schema trigger and rollback tests pass.
COMMIT;
