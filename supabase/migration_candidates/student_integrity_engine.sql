-- Candidate only; install after student_identity_review.sql.
BEGIN;
CREATE TABLE internal.student_integrity_cases (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 escola_id uuid NOT NULL,
 left_id uuid NOT NULL,
 right_id uuid NOT NULL,
 reason text NOT NULL CHECK(reason IN ('identity_evidence','academic_evidence','identity_and_academic_evidence','technical_dependencies','multiple_candidates','restored_by_admin','technical_failure')),
 status text NOT NULL DEFAULT 'open' CHECK(status IN ('open','resolved')),
 detected_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 checked_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(escola_id,left_id,right_id), CHECK(left_id<right_id)
);
CREATE INDEX idx_student_integrity_open ON internal.student_integrity_cases(detected_at,id) WHERE status='open';
CREATE TABLE internal.student_integrity_cursor (
 singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),
 escola_id uuid, aluno_id uuid, checked_at timestamptz
);
INSERT INTO internal.student_integrity_cursor(singleton) VALUES(true);
ALTER TABLE internal.student_integrity_cases ENABLE ROW LEVEL SECURITY;
ALTER TABLE internal.student_integrity_cursor ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON internal.student_integrity_cases,internal.student_integrity_cursor FROM PUBLIC,anon,authenticated,service_role;
CREATE INDEX idx_student_integrity_scan ON public.alunos(escola_id,id) WHERE deleted_at IS NULL;

-- Automatic reconciliation deliberately requires a matching document on BOTH records,
-- complete name/DOB agreement, and no non-empty source data absent from the destination.
-- No fuzzy matching, no preference for highest grade or newest payment.
CREATE FUNCTION internal.student_integrity_can_archive(s public.alunos,t public.alunos)
RETURNS boolean LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT internal.student_identity_safe_pair(s,t)
   AND cardinality(array_remove(ARRAY[internal.student_identity_doc(s.bi_numero),internal.student_identity_doc(s.numero_documento)],NULL))>0
   AND NOT EXISTS (
     SELECT 1 FROM jsonb_each(to_jsonb(s)-ARRAY['id','escola_id','created_at','updated_at','updated_by','numero_processo','status','deleted_at','deleted_by','deletion_reason','bi_numero','numero_documento','nome','nome_completo','tsv','nome_busca','search_text','secretaria_search_tsv']::text[]) kv
     WHERE kv.value NOT IN ('null'::jsonb,'""'::jsonb,'{}'::jsonb,'[]'::jsonb)
       AND kv.value IS DISTINCT FROM to_jsonb(t)->kv.key
   )
   AND (s.status IS NOT DISTINCT FROM t.status OR t.status='ativo')
   AND cardinality(internal.student_identity_dependencies(s.id))=0
   AND NOT EXISTS(SELECT 1 FROM internal.student_identity_archive_links l WHERE l.escola_id=s.escola_id AND l.canonical_id=s.id)
$$;
REVOKE ALL ON FUNCTION internal.student_integrity_can_archive(public.alunos,public.alunos) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION internal.student_integrity_case(p_school uuid,p_left uuid,p_right uuid,p_reason text)
RETURNS void LANGUAGE sql VOLATILE SET search_path='' AS $$
 INSERT INTO internal.student_integrity_cases(escola_id,left_id,right_id,reason)
 VALUES(p_school,least(p_left,p_right),greatest(p_left,p_right),p_reason)
 ON CONFLICT(escola_id,left_id,right_id) DO UPDATE SET reason=excluded.reason,status='open',checked_at=clock_timestamp()
$$;
REVOKE ALL ON FUNCTION internal.student_integrity_case(uuid,uuid,uuid,text) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION internal.student_integrity_process_pair(p_school uuid,p_left uuid,p_right uuid)
RETURNS text LANGUAGE plpgsql VOLATILE SET search_path='' AS $$
DECLARE a public.alunos%ROWTYPE; b public.alunos%ROWTYPE; v_source uuid; v_target uuid;
  v_ids uuid[]; v_other uuid[]; v_identity boolean; v_academic boolean;
  v_reason text; v_a boolean; v_b boolean; v_result jsonb;
BEGIN
 PERFORM internal.student_identity_fence(p_school);
 PERFORM 1 FROM public.alunos WHERE escola_id=p_school AND id IN(p_left,p_right) ORDER BY id FOR UPDATE;
 SELECT * INTO a FROM public.alunos WHERE escola_id=p_school AND id=p_left AND deleted_at IS NULL;
 SELECT * INTO b FROM public.alunos WHERE escola_id=p_school AND id=p_right AND deleted_at IS NULL;
 IF a.id IS NULL OR b.id IS NULL THEN
   UPDATE internal.student_integrity_cases SET status='resolved',checked_at=clock_timestamp() WHERE escola_id=p_school AND left_id=least(p_left,p_right) AND right_id=greatest(p_left,p_right);
   RETURN 'resolved';
 END IF;
 IF NOT EXISTS(SELECT 1 FROM internal.student_identity_candidates(p_school,coalesce(a.nome,a.nome_completo),a.data_nascimento,a.bi_numero,a.numero_documento) x WHERE x.aluno_id=b.id) THEN
   UPDATE internal.student_integrity_cases SET status='resolved',checked_at=clock_timestamp() WHERE escola_id=p_school AND left_id=least(p_left,p_right) AND right_id=greatest(p_left,p_right);
   RETURN 'resolved';
 END IF;
 SELECT array_agg(x.aluno_id) INTO v_ids FROM (SELECT aluno_id FROM internal.student_identity_candidates(p_school,coalesce(a.nome,a.nome_completo),a.data_nascimento,a.bi_numero,a.numero_documento) LIMIT 3) x;
 SELECT array_agg(x.aluno_id) INTO v_other FROM (SELECT aluno_id FROM internal.student_identity_candidates(p_school,coalesce(b.nome,b.nome_completo),b.data_nascimento,b.bi_numero,b.numero_documento) LIMIT 3) x;
 IF EXISTS(SELECT 1 FROM internal.student_identity_archive_events e WHERE e.escola_id=p_school AND e.action='restore' AND least(e.source_id,e.canonical_id)=least(a.id,b.id) AND greatest(e.source_id,e.canonical_id)=greatest(a.id,b.id)) THEN
   PERFORM internal.student_integrity_case(p_school,a.id,b.id,'restored_by_admin'); RETURN 'exception';
 END IF;
 IF cardinality(v_ids)>2 OR cardinality(v_other)>2 THEN
   PERFORM internal.student_integrity_case(p_school,a.id,b.id,'multiple_candidates'); RETURN 'exception';
 END IF;
 v_a:=internal.student_integrity_can_archive(a,b);
 v_b:=internal.student_integrity_can_archive(b,a);
 IF v_a OR v_b THEN
   -- If both are demonstrably interchangeable, keep the stable lowest UUID.
   -- If only one is empty/compatible, keep the one with richer data/dependencies.
   IF v_a AND (NOT v_b OR a.id>b.id) THEN v_source:=a.id;v_target:=b.id;
   ELSE v_source:=b.id;v_target:=a.id; END IF;
   v_result:=internal.student_identity_archive(p_school,v_source,v_target,gen_random_uuid(),'Reconciliação automática: identidade documental equivalente e origem sem dependências');
   IF NOT coalesce((v_result->>'ok')::boolean,false) THEN RAISE EXCEPTION 'IDENTITY_ARCHIVE_FAILED'; END IF;
   UPDATE internal.student_integrity_cases SET status='resolved',checked_at=clock_timestamp() WHERE escola_id=p_school AND left_id=least(a.id,b.id) AND right_id=greatest(a.id,b.id);
   RETURN 'archived';
 END IF;
 v_identity:=NOT (coalesce(a.data_nascimento=b.data_nascimento,false)
   AND coalesce(internal.student_identity_name(coalesce(a.nome,a.nome_completo))=internal.student_identity_name(coalesce(b.nome,b.nome_completo)),false)
   AND array_remove(ARRAY[internal.student_identity_doc(a.bi_numero),internal.student_identity_doc(a.numero_documento)],NULL)
       && array_remove(ARRAY[internal.student_identity_doc(b.bi_numero),internal.student_identity_doc(b.numero_documento)],NULL)
   AND array_remove(ARRAY[internal.student_identity_doc(a.bi_numero),internal.student_identity_doc(a.numero_documento)],NULL)
       <@ array_remove(ARRAY[internal.student_identity_doc(b.bi_numero),internal.student_identity_doc(b.numero_documento)],NULL)
   AND array_remove(ARRAY[internal.student_identity_doc(b.bi_numero),internal.student_identity_doc(b.numero_documento)],NULL)
       <@ array_remove(ARRAY[internal.student_identity_doc(a.bi_numero),internal.student_identity_doc(a.numero_documento)],NULL));
 SELECT EXISTS(
   SELECT 1 FROM public.matriculas ma JOIN public.matriculas mb ON mb.escola_id=ma.escola_id
   JOIN public.notas na ON na.matricula_id=ma.id AND na.escola_id=ma.escola_id
   JOIN public.notas nb ON nb.matricula_id=mb.id AND nb.escola_id=mb.escola_id AND nb.avaliacao_id=na.avaliacao_id
   WHERE ma.escola_id=p_school AND ma.aluno_id=a.id AND mb.aluno_id=b.id
   AND (na.valor,na.is_isento) IS DISTINCT FROM (nb.valor,nb.is_isento)
 ) INTO v_academic;
 v_reason:=CASE WHEN v_identity AND v_academic THEN 'identity_and_academic_evidence' WHEN v_identity THEN 'identity_evidence' WHEN v_academic THEN 'academic_evidence' ELSE 'technical_dependencies' END;
 PERFORM internal.student_integrity_case(p_school,a.id,b.id,v_reason);
 RETURN 'exception';
END $$;
REVOKE ALL ON FUNCTION internal.student_integrity_process_pair(uuid,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;

-- One bounded page per invocation; global cursor is durable and prevents starvation
-- across schools. A second runner skips the locked cursor.
CREATE FUNCTION internal.process_student_integrity(p_limit integer DEFAULT 50)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SET search_path='' AS $$
DECLARE v_cursor internal.student_integrity_cursor%ROWTYPE; v_school uuid; v_after uuid; r record; p record;
 v_outcome text; v_checked integer:=0; v_archived integer:=0; v_exceptions integer:=0; v_failures integer:=0; v_last uuid;
BEGIN
 SELECT * INTO v_cursor FROM internal.student_integrity_cursor WHERE singleton FOR UPDATE SKIP LOCKED;
 IF NOT FOUND THEN RETURN jsonb_build_object('busy',true); END IF;
 v_school:=v_cursor.escola_id; v_after:=v_cursor.aluno_id;
 IF v_school IS NULL THEN SELECT escola_id INTO v_school FROM public.alunos WHERE deleted_at IS NULL AND escola_id IS NOT NULL ORDER BY escola_id LIMIT 1; END IF;
 IF v_school IS NULL THEN RETURN jsonb_build_object('checked',0,'archived',0,'exceptions',0,'failures',0); END IF;
 FOR r IN SELECT id,nome,nome_completo,data_nascimento,bi_numero,numero_documento FROM public.alunos
   WHERE escola_id=v_school AND (deleted_at IS NULL OR EXISTS(SELECT 1 FROM internal.student_integrity_cases c WHERE c.escola_id=v_school AND c.left_id=public.alunos.id AND c.status='open')) AND (v_after IS NULL OR id>v_after)
   ORDER BY id LIMIT greatest(1,least(coalesce(p_limit,50),100))
 LOOP
   v_last:=r.id; v_checked:=v_checked+1;
   -- Recheck existing open cases, even when a pair no longer shares a key.
   FOR p IN SELECT right_id AS id FROM internal.student_integrity_cases WHERE escola_id=v_school AND left_id=r.id AND status='open'
     UNION SELECT c.aluno_id FROM internal.student_identity_candidates(v_school,coalesce(r.nome,r.nome_completo),r.data_nascimento,r.bi_numero,r.numero_documento) c
       JOIN public.alunos b ON b.id=c.aluno_id AND b.escola_id=v_school AND b.deleted_at IS NULL WHERE c.aluno_id>r.id
     ORDER BY 1 LIMIT 10
   LOOP
     BEGIN
       v_outcome:=internal.student_integrity_process_pair(v_school,r.id,p.id);
       IF v_outcome='archived' THEN v_archived:=v_archived+1; ELSIF v_outcome='exception' THEN v_exceptions:=v_exceptions+1; END IF;
     EXCEPTION WHEN OTHERS THEN
       -- Do not record personal data or arbitrary SQL error messages.
       PERFORM internal.student_integrity_case(v_school,r.id,p.id,'technical_failure');
       v_failures:=v_failures+1;
     END;
   END LOOP;
 END LOOP;
 IF v_checked=0 THEN
   SELECT escola_id INTO v_school FROM public.alunos WHERE deleted_at IS NULL AND escola_id>v_school ORDER BY escola_id LIMIT 1;
   v_last:=NULL;
 END IF;
 UPDATE internal.student_integrity_cursor SET escola_id=v_school,aluno_id=v_last,checked_at=clock_timestamp() WHERE singleton;
 RETURN jsonb_build_object('checked',v_checked,'archived',v_archived,'exceptions',v_exceptions,'failures',v_failures);
END $$;
REVOKE ALL ON FUNCTION internal.process_student_integrity(integer) FROM PUBLIC,anon,authenticated,service_role;

-- Operation reports are unverified symptoms, never authority to archive or merge.
-- They persist in a separate transaction after a rejected operation rolls back.
CREATE TABLE internal.student_integrity_operation_reports(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), escola_id uuid NOT NULL,
 source text NOT NULL CHECK(source IN ('registration','admission','import','restore','edit','archive')),
 context_id uuid NOT NULL, actor_id uuid NOT NULL, occurrences bigint NOT NULL DEFAULT 1,
 last_seen_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(escola_id,source,context_id,actor_id)
);
ALTER TABLE internal.student_integrity_operation_reports ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON internal.student_integrity_operation_reports FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION public.student_integrity_report_block(p_escola_id uuid,p_source text,p_context_id uuid DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path='' AS $$
DECLARE v_id uuid; v_context uuid:=coalesce(p_context_id,'00000000-0000-0000-0000-000000000000'::uuid);
BEGIN
 IF auth.uid() IS NULL OR p_escola_id IS NULL OR NOT coalesce(public.user_has_role_in_school(p_escola_id,ARRAY['secretaria','secretaria_financeiro','admin_financeiro','admin','admin_escola','staff_admin','financeiro','admin_secretaria','admin_secretario','diretor']::text[]),false) THEN
   RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE='42501';
 END IF;
 IF p_source NOT IN ('registration','admission','import','restore','edit','archive') OR p_source IS NULL THEN RAISE EXCEPTION 'INVALID_SOURCE' USING ERRCODE='22023'; END IF;
 -- Bound untrusted context identifiers to real tenant resources.
 IF p_source='registration' THEN v_context:='00000000-0000-0000-0000-000000000000'::uuid;
 ELSIF p_source='admission' AND NOT EXISTS(SELECT 1 FROM public.candidaturas WHERE id=p_context_id AND escola_id=p_escola_id) THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE='42501';
 ELSIF p_source='import' AND NOT EXISTS(SELECT 1 FROM public.import_migrations WHERE id=p_context_id AND escola_id=p_escola_id) THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE='42501';
 ELSIF p_source IN ('restore','edit','archive') AND NOT EXISTS(SELECT 1 FROM public.alunos WHERE id=p_context_id AND escola_id=p_escola_id) THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE='42501';
 END IF;
 INSERT INTO internal.student_integrity_operation_reports AS r(escola_id,source,context_id,actor_id)
 VALUES(p_escola_id,p_source,v_context,auth.uid())
 ON CONFLICT(escola_id,source,context_id,actor_id) DO UPDATE SET occurrences=r.occurrences+1,last_seen_at=clock_timestamp()
 RETURNING id INTO v_id;
 RETURN v_id;
END $$;
REVOKE ALL ON FUNCTION public.student_integrity_report_block(uuid,text,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.student_integrity_report_block(uuid,text,uuid) TO authenticated;

-- The evidence adapter replaces this private hook after its table exists.
CREATE FUNCTION internal.student_integrity_evidence_summary(p_school uuid,p_case uuid)
RETURNS jsonb LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT '[]'::jsonb
$$;
REVOKE ALL ON FUNCTION internal.student_integrity_evidence_summary(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.student_integrity_super_admin_list(p_after uuid DEFAULT NULL,p_limit integer DEFAULT 25)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER STABLE SET search_path='' AS $$
DECLARE v jsonb;
BEGIN
 IF auth.uid() IS NULL OR NOT EXISTS(SELECT 1 FROM public.profiles p WHERE p.user_id=auth.uid() AND p.deleted_at IS NULL AND p.role='super_admin') THEN
   RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE='42501';
 END IF;
 SELECT coalesce(jsonb_agg(to_jsonb(q)||jsonb_build_object('evidence',
   CASE WHEN q.origin='detected' THEN internal.student_integrity_evidence_summary(q.escola_id,q.id) ELSE '[]'::jsonb END) ORDER BY q.id),'[]'::jsonb) INTO v FROM (
   SELECT c.id,c.escola_id,c.left_id,c.right_id,c.reason,c.detected_at,c.checked_at,'detected'::text AS origin,NULL::text AS source,NULL::uuid AS context_id,NULL::bigint AS occurrences,
     a.numero_processo AS left_processo,b.numero_processo AS right_processo
   FROM internal.student_integrity_cases c
   LEFT JOIN public.alunos a ON a.id=c.left_id AND a.escola_id=c.escola_id
   LEFT JOIN public.alunos b ON b.id=c.right_id AND b.escola_id=c.escola_id
   WHERE c.status='open' AND (p_after IS NULL OR c.id>p_after)
   UNION ALL
   SELECT r.id,r.escola_id,NULL::uuid,NULL::uuid,'operation_report',r.last_seen_at,r.last_seen_at,'reported',r.source,nullif(r.context_id,'00000000-0000-0000-0000-000000000000'::uuid),r.occurrences,NULL::text,NULL::text
   FROM internal.student_integrity_operation_reports r WHERE (p_after IS NULL OR r.id>p_after)
   ORDER BY id LIMIT greatest(1,least(coalesce(p_limit,25),50))
 ) q;
 RETURN v;
END $$;
REVOKE ALL ON FUNCTION public.student_integrity_super_admin_list(uuid,integer) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.student_integrity_super_admin_list(uuid,integer) TO authenticated;
COMMIT;
