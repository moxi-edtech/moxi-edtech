-- Exact public snapshot boundary and reduced dependencies. Teacher scope,
-- role and tenant remain the same synthetic auth fixtures used earlier.
ALTER TABLE public.turmas ADD COLUMN nome text DEFAULT 'Turma QA';
ALTER TABLE public.turma_disciplinas ADD COLUMN professor_id uuid;
ALTER TABLE internal.shared_attendance_occurrences ADD COLUMN subject_id uuid,ADD COLUMN begins_at timestamptz;
CREATE TABLE public.professores(id uuid PRIMARY KEY,escola_id uuid,profile_id uuid);
CREATE TABLE public.cursos(id uuid PRIMARY KEY,escola_id uuid,nome text);
CREATE TABLE public.alunos(id uuid PRIMARY KEY,escola_id uuid,nome text, nome_completo text, deleted_at timestamptz);
CREATE TABLE public.idempotency_keys(escola_id uuid,scope text,key text,result jsonb);
SET check_function_bodies=false;
CREATE OR REPLACE FUNCTION public.shared_attendance_batch_v1(p_occurrence uuid, p_mutation text, p_members jsonb, p_partial boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE o internal.shared_attendance_occurrences%ROWTYPE;
 m internal.shared_attendance_occurrence_members%ROWTYPE;
 v_team_count int;
 v_open_count int:=0;
 v_open uuid[]:='{}';
 v_snapshot jsonb;
 v_mode text;
 v_payload jsonb;
 v_result jsonb:='{}'::jsonb;
BEGIN
 SELECT * INTO o FROM internal.shared_attendance_occurrences
 WHERE id=p_occurrence AND school_id=public.current_tenant_escola_id();
 IF NOT FOUND OR auth.uid() IS NULL OR public.klasse_auth_session_live() IS DISTINCT FROM true
 OR NOT EXISTS(SELECT 1 FROM public.professores p WHERE p.id=o.professor_id AND p.escola_id=o.school_id AND p.profile_id=auth.uid())
 THEN RAISE EXCEPTION 'SHARED_ATTENDANCE_SCOPE_DENIED' USING ERRCODE='42501'; END IF;
 SELECT count(*) INTO v_team_count FROM internal.shared_attendance_occurrence_members WHERE occurrence_id=o.id;
 IF jsonb_typeof(p_members) IS DISTINCT FROM 'object' OR v_team_count<2
 OR p_partial IS NULL
 OR (NOT p_partial AND (SELECT count(*) FROM jsonb_object_keys(p_members))<>v_team_count)
 THEN RAISE EXCEPTION 'SHARED_ATTENDANCE_MEMBERS_CHANGED' USING ERRCODE='22023'; END IF;

 -- Lock the logical batch: receipts in the canonical member writer share this transaction.
 PERFORM pg_advisory_xact_lock(hashtextextended('shared-attendance:'||o.id::text,0));
 IF p_partial THEN
   -- Authorise every original member and take the same shared period fence
   -- as the writer. Closure cannot race this exact open-set validation.
   FOR m IN SELECT * FROM internal.shared_attendance_occurrence_members WHERE occurrence_id=o.id ORDER BY turma_disciplina_id LOOP
    v_snapshot:=internal.shared_attendance_member_v1(o.school_id,m.turma_id,o.subject_id,o.attendance_day,
     jsonb_build_object('mode','snapshot','actor_id',auth.uid(),'professor_id',o.professor_id,'ano_letivo_id',o.year_id,
       'turma_disciplina_id',m.turma_disciplina_id),o.id);
    IF (v_snapshot->>'closed')::boolean IS FALSE THEN
     v_open:=array_append(v_open,m.turma_id);
     v_open_count:=v_open_count+1;
    END IF;
   END LOOP;
   IF v_open_count=0 OR v_open_count=v_team_count
     OR (SELECT count(*) FROM jsonb_object_keys(p_members))<>v_open_count
     OR EXISTS(SELECT 1 FROM unnest(v_open) AS t(id) WHERE NOT (p_members ? t.id::text))
   THEN RAISE EXCEPTION 'SHARED_ATTENDANCE_OPEN_SET_CHANGED' USING ERRCODE='PT409'; END IF;
 END IF;

 FOR m IN SELECT * FROM internal.shared_attendance_occurrence_members WHERE occurrence_id=o.id
   AND (NOT p_partial OR turma_id=ANY(v_open)) ORDER BY turma_disciplina_id LOOP
  v_payload:=p_members->(m.turma_id::text);
  IF jsonb_typeof(v_payload) IS DISTINCT FROM 'object'
  OR coalesce(v_payload->>'mode','write') NOT IN ('snapshot','write','receipt')
  OR (v_mode IS NOT NULL AND coalesce(v_payload->>'mode','write')<>v_mode)
  THEN RAISE EXCEPTION 'SHARED_ATTENDANCE_INVALID_MEMBER_PAYLOAD' USING ERRCODE='22023'; END IF;
  v_mode:=coalesce(v_payload->>'mode','write');
  IF p_partial AND v_mode<>'write' THEN RAISE EXCEPTION 'SHARED_ATTENDANCE_INVALID_MEMBER_PAYLOAD' USING ERRCODE='22023'; END IF;
  v_payload:=v_payload||jsonb_build_object('actor_id',auth.uid(),'professor_id',o.professor_id,'ano_letivo_id',o.year_id,'turma_disciplina_id',m.turma_disciplina_id);
  IF v_mode<>'snapshot' THEN
   IF length(coalesce(p_mutation,'')) NOT BETWEEN 1 AND 100 THEN RAISE EXCEPTION 'SHARED_ATTENDANCE_MUTATION_INVALID' USING ERRCODE='22023'; END IF;
   v_payload:=v_payload||jsonb_build_object('mutation_id','group:'||o.id::text||':'||p_mutation||':'||m.turma_id::text);
  END IF;
  v_result:=v_result||jsonb_build_object(m.turma_id::text,
   internal.shared_attendance_member_v1(o.school_id,m.turma_id,o.subject_id,o.attendance_day,v_payload,o.id));
 END LOOP;
 RETURN jsonb_build_object('ok',true,'members',v_result);
END $function$;
REVOKE ALL ON FUNCTION public.shared_attendance_batch_v1(uuid,text,jsonb,boolean) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.shared_attendance_batch_v1(uuid,text,jsonb,boolean) TO authenticated;

CREATE OR REPLACE FUNCTION public.upsert_frequencias_batch(p_escola_id uuid, p_turma_id uuid, p_disciplina_id uuid, p_data date, p_presencas jsonb)
 RETURNS jsonb
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
 SELECT internal.shared_attendance_member_v1(p_escola_id,p_turma_id,p_disciplina_id,p_data,p_presencas,NULL);
$function$;
REVOKE ALL ON FUNCTION public.upsert_frequencias_batch(uuid,uuid,uuid,date,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.upsert_frequencias_batch(uuid,uuid,uuid,date,jsonb) TO authenticated,service_role;
SET check_function_bodies=true;

DO $seed$
DECLARE s uuid:='00000000-0000-4000-8000-000000000001'; y uuid:='00000000-0000-4000-8000-000000000002'; c uuid:='00000000-0000-4000-8000-000000000110';
 m uuid:='00000000-0000-4000-8000-000000000111'; student uuid:='00000000-0000-4000-8000-000000000112';
 legacy uuid:='00000000-0000-4000-8000-000000000113'; legacy_student uuid:='00000000-0000-4000-8000-000000000114';
 f uuid:='00000000-0000-4000-8000-000000000115'; matrix uuid:='00000000-0000-4000-8000-000000000116';
 pr uuid:='00000000-0000-4000-8000-000000000117'; d uuid:='00000000-0000-4000-8000-000000000096';
 curriculum uuid:='00000000-0000-4000-8000-000000000098'; cl uuid:='00000000-0000-4000-8000-000000000099'; course uuid:='00000000-0000-4000-8000-000000000100';
 u uuid:='00000000-0000-4000-8000-000000000009'; earlier timestamptz:=clock_timestamp()-interval '1 minute'; day date:=(earlier AT TIME ZONE 'Africa/Luanda')::date;
BEGIN
 INSERT INTO public.turmas(id,escola_id,session_id,ano_letivo_id,ano_letivo,status_validacao,status_fecho,classe_id,curso_id)
 VALUES(c,s,y,y,extract(year from day),'ativo','ABERTO',cl,course);
 INSERT INTO public.cursos VALUES(course,s,'Curso QA');
 INSERT INTO public.professores VALUES(pr,s,u);
 INSERT INTO public.curso_matriz VALUES(matrix,s,curriculum,d,true,NULL,true,cl,course);
 INSERT INTO public.turma_disciplinas(id,escola_id,turma_id,curso_matriz_id,professor_id) VALUES(f,s,c,matrix,pr);
 INSERT INTO public.matriculas(id,escola_id,aluno_id,turma_id,session_id,ano_letivo)
 VALUES(m,s,student,c,y,extract(year from day)),(legacy,s,legacy_student,c,y,extract(year from day));
 INSERT INTO public.alunos(id,escola_id,nome) VALUES(student,s,'Aluno seguido'),(legacy_student,s,'Aluno sem histórico');
 -- Only the synthetic class-membership anchor is seeded. Eligibility
 -- evidence remains absent until the authenticated actual snapshot.
 INSERT INTO internal.academic_class_membership_events_v1(school_id,enrollment_id,student_id,academic_year_id,seq,target_class_id,effective_at,effective_local_date,event_kind,actor_id,tx)
 VALUES(s,m,student,y,1,c,earlier,day,'observed',u,105);
END $seed$;
