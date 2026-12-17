-- One-off operator runbook, NOT an automatic migration.
-- Default is rollback, including RPC calls and audit writes. Change only the
-- explicit dry-run flag after reviewing the dry-run result. No user impersonation.
DO $repair$
DECLARE
  v_dry_run boolean := true;
  r record; v_new uuid; v_payload jsonb; v_result jsonb; v_count integer;
  v_before jsonb; v_after jsonb; v_legacy_mode text;
  v_school uuid; v_new_versions jsonb := '[]'::jsonb;
BEGIN
  IF current_user <> 'postgres' THEN RAISE EXCEPTION 'OPERATOR_ONLY'; END IF;
  PERFORM set_config('lock_timeout','3s',true);
  PERFORM set_config('statement_timeout','30s',true);
  -- Maintenance is deliberately bounded and fails fast if a writer is active.
  FOREACH v_school IN ARRAY ARRAY['3744879f-2e19-4671-8995-78604302d8c5','f406f5a7-a077-431c-b118-297224925726']::uuid[] LOOP
    IF NOT pg_try_advisory_xact_lock(hashtextextended('klasse:teacher-assign:'||v_school::text,0))
       OR NOT pg_try_advisory_xact_lock(hashtextextended('horarios:'||v_school::text,0))
    THEN RAISE EXCEPTION 'REPAIR_BUSY' USING ERRCODE='40001'; END IF;
  END LOOP;
  LOCK TABLE public.turma_disciplinas,public.turma_disciplinas_professores,public.horario_versoes,public.quadro_horarios,public.horario_slots,public.aulas IN SHARE ROW EXCLUSIVE MODE NOWAIT;
  LOCK TABLE public.turmas,public.anos_letivos,public.curso_matriz,public.curso_curriculos,public.professores,public.teachers IN SHARE MODE NOWAIT;

  CREATE TEMP TABLE repair_targets ON COMMIT DROP AS
  SELECT * FROM (VALUES
    ('3744879f-2e19-4671-8995-78604302d8c5'::uuid,'6a85b915-bdc2-4572-86f0-d545a01a19b9'::uuid,'cb71419f-86d3-4e06-ad76-9100e22a6078'::uuid,28,2,0),
    ('3744879f-2e19-4671-8995-78604302d8c5','ea18f219-9860-45db-93e7-51f34e827291','6dd223f0-cdd3-4e07-ba50-a9e0865dace5',28,4,0),
    ('f406f5a7-a077-431c-b118-297224925726','501fc032-ec7b-478e-96c6-0d480b7e80c4','c20b8a0e-23e4-4514-9299-74e42e5ffff6',34,10,3),
    ('f406f5a7-a077-431c-b118-297224925726','1dcd7e43-a39c-4d96-afd1-9baf236b321d','b32e06fc-b2bd-4894-9233-3006807aebe8',34,17,3)
  ) AS x(escola_id,turma_id,versao_id,expected_rows,expected_teachers,expected_slots);

  CREATE TEMP TABLE repair_plan ON COMMIT DROP AS
  SELECT q.id,q.escola_id,q.turma_id,q.versao_id,q.disciplina_id,q.sala_id,q.slot_id old_slot,
    q.professor_id old_teacher,t.ano_letivo_id,
    CASE WHEN s.turno_id=sh.expected AND NOT coalesce(s.is_intervalo,false) THEN s.id
         WHEN eq.n=1 THEN eq.ids[1] END new_slot,
    CASE WHEN q.professor_id IS NULL AND own.n=1 AND leg.n=1 AND own.ids[1]=leg.ids[1] THEN own.ids[1] ELSE q.professor_id END new_teacher,
    own.n offering_count
  FROM pg_temp.repair_targets x
  JOIN public.horario_versoes v ON v.id=x.versao_id AND v.escola_id=x.escola_id AND v.turma_id=x.turma_id AND v.status='publicada'
  JOIN public.turmas t ON t.id=x.turma_id AND t.escola_id=x.escola_id AND t.status_validacao='ativo' AND t.session_id=t.ano_letivo_id
  JOIN public.anos_letivos y ON y.id=t.ano_letivo_id AND y.escola_id=t.escola_id AND y.ativo
  JOIN public.quadro_horarios q ON q.versao_id=v.id AND q.escola_id=v.escola_id AND q.turma_id=v.turma_id
  JOIN public.horario_slots s ON s.id=q.slot_id AND s.escola_id=q.escola_id
  CROSS JOIN LATERAL (SELECT CASE upper(t.turno) WHEN 'M' THEN 'matinal' WHEN 'T' THEN 'tarde' WHEN 'N' THEN 'noite' END expected) sh
  CROSS JOIN LATERAL (SELECT count(*) n,array_agg(z.id) ids FROM public.horario_slots z WHERE z.escola_id=q.escola_id AND z.turno_id=sh.expected AND z.dia_semana=s.dia_semana AND z.inicio=s.inicio AND z.fim=s.fim AND NOT coalesce(z.is_intervalo,false)) eq
  CROSS JOIN LATERAL (SELECT count(*) n,array_agg(td.professor_id) ids FROM public.turma_disciplinas td
    JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=td.escola_id AND cm.ativo AND cm.curso_id=t.curso_id AND cm.classe_id=t.classe_id
    JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=td.escola_id AND cc.status='published' AND cc.ano_letivo_id=t.ano_letivo_id
    WHERE td.escola_id=q.escola_id AND td.turma_id=q.turma_id AND cm.disciplina_id=q.disciplina_id AND coalesce(td.entra_no_horario,cm.entra_no_horario,true)) own
  CROSS JOIN LATERAL (SELECT count(*) n,array_agg(l.professor_id) ids FROM public.turma_disciplinas_professores l WHERE l.escola_id=q.escola_id AND l.turma_id=q.turma_id AND l.disciplina_id=q.disciplina_id) leg;

  IF EXISTS(SELECT 1 FROM pg_temp.repair_targets x LEFT JOIN pg_temp.repair_plan p USING(escola_id,turma_id,versao_id)
    GROUP BY x.escola_id,x.turma_id,x.versao_id,x.expected_rows,x.expected_teachers,x.expected_slots
    HAVING count(p.id)<>x.expected_rows OR count(*) FILTER(WHERE p.old_teacher IS DISTINCT FROM p.new_teacher)<>x.expected_teachers
      OR count(*) FILTER(WHERE p.old_slot IS DISTINCT FROM p.new_slot)<>x.expected_slots)
    OR EXISTS(SELECT 1 FROM pg_temp.repair_plan WHERE new_slot IS NULL OR offering_count<>1)
    OR EXISTS(SELECT 1 FROM pg_temp.repair_plan GROUP BY escola_id,turma_id,new_slot HAVING count(*)>1)
  THEN RAISE EXCEPTION 'REPAIR_STALE_OR_AMBIGUOUS'; END IF;
  IF EXISTS(SELECT 1 FROM pg_temp.repair_plan p JOIN public.turma_disciplinas td ON td.turma_id=p.turma_id AND td.escola_id=p.escola_id
    JOIN public.aulas a ON a.turma_disciplina_id=td.id AND a.escola_id=p.escola_id AND a.slot_id=p.old_slot WHERE p.old_slot<>p.new_slot)
  THEN RAISE EXCEPTION 'REPAIR_EXISTING_LESSON_ON_SLOT'; END IF;

  -- Validate projected official timetable in the same active year, including room
  -- and class conflicts, with all four proposed replacements considered together.
  IF EXISTS(
    WITH projected AS (
      SELECT p.id,p.escola_id,p.turma_id,p.ano_letivo_id,p.new_teacher professor_id,p.sala_id,s.dia_semana,s.inicio,s.fim,true changed
      FROM pg_temp.repair_plan p JOIN public.horario_slots s ON s.id=p.new_slot AND s.escola_id=p.escola_id
      UNION ALL
      SELECT q.id,q.escola_id,q.turma_id,t.ano_letivo_id,q.professor_id,q.sala_id,s.dia_semana,s.inicio,s.fim,false
      FROM public.quadro_horarios q JOIN public.horario_versoes v ON v.id=q.versao_id AND v.escola_id=q.escola_id AND v.turma_id=q.turma_id AND v.status='publicada'
      JOIN public.turmas t ON t.id=q.turma_id AND t.escola_id=q.escola_id
      JOIN public.anos_letivos y ON y.id=t.ano_letivo_id AND y.escola_id=t.escola_id AND y.ativo
      JOIN public.horario_slots s ON s.id=q.slot_id AND s.escola_id=q.escola_id
      WHERE q.escola_id IN (SELECT escola_id FROM pg_temp.repair_targets) AND NOT EXISTS(SELECT 1 FROM pg_temp.repair_targets x WHERE x.escola_id=q.escola_id AND x.turma_id=q.turma_id)
    )
    SELECT 1 FROM projected a JOIN projected b ON a.escola_id=b.escola_id AND a.ano_letivo_id=b.ano_letivo_id AND a.id<>b.id
     AND a.dia_semana=b.dia_semana AND a.inicio<b.fim AND b.inicio<a.fim
     AND (a.turma_id=b.turma_id OR a.professor_id=b.professor_id OR a.sala_id=b.sala_id)
    WHERE a.changed
  ) THEN RAISE EXCEPTION 'REPAIR_TIME_CONFLICT'; END IF;

  FOR r IN SELECT DISTINCT escola_id,ano_letivo_id,turma_id,new_teacher FROM pg_temp.repair_plan WHERE old_teacher IS DISTINCT FROM new_teacher LOOP
    IF NOT EXISTS(SELECT 1 FROM public.professores p JOIN public.teachers te ON te.escola_id=p.escola_id AND te.profile_id=p.profile_id
      CROSS JOIN LATERAL public.teacher_weekly_load_internal(r.escola_id,r.ano_letivo_id,r.new_teacher) w
      WHERE p.escola_id=r.escola_id AND p.id=r.new_teacher AND NOT public.teacher_workload_exceeds(r.escola_id,r.turma_id,w.tempos,w.minutos,0,te.carga_horaria_maxima,te.carga_lectiva_limite_minutos))
    THEN RAISE EXCEPTION 'REPAIR_WORKLOAD'; END IF;
  END LOOP;

  -- Curtume: same teacher, exactly one existing legacy owner, no replacement.
  IF NOT EXISTS(SELECT 1 FROM public.turma_disciplinas td JOIN public.turmas t ON t.id=td.turma_id AND t.escola_id=td.escola_id
    JOIN public.anos_letivos y ON y.id=t.ano_letivo_id AND y.escola_id=t.escola_id AND y.ativo
    JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=td.escola_id AND cm.ativo AND cm.classe_id=t.classe_id AND cm.curso_id=t.curso_id
    JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=td.escola_id AND cc.status='published' AND cc.ano_letivo_id=y.id
    JOIN public.turma_disciplinas_professores l ON l.escola_id=td.escola_id AND l.turma_id=t.id AND l.disciplina_id=cm.disciplina_id
    JOIN public.professores p ON p.id=l.professor_id AND p.escola_id=l.escola_id
    JOIN public.teachers te ON te.escola_id=p.escola_id AND te.profile_id=p.profile_id
    CROSS JOIN LATERAL public.teacher_weekly_load_internal(t.escola_id,y.id,p.id) w
    WHERE td.id='ea29b0c4-0934-4b8e-99df-d1f2fd1d19d2' AND td.escola_id='3744879f-2e19-4671-8995-78604302d8c5' AND t.id='315ce5d5-cfbe-4bbe-beb7-da3b23e6e88f'
      AND cm.id='73806a42-0bb4-4fd8-84d5-fa02db5ce177' AND td.professor_id IS NULL AND l.professor_id='8c81f6d7-b770-4893-8cc2-5431e1d63558'
      AND t.session_id=y.id AND NOT public.teacher_workload_exceeds(t.escola_id,t.id,w.tempos,w.minutos,0,te.carga_horaria_maxima,te.carga_lectiva_limite_minutos))
  THEN RAISE EXCEPTION 'REPAIR_CURTUME_STALE'; END IF;

  -- Existing privileged DB operator, service execution context scoped to transaction.
  PERFORM set_config('request.jwt.claim.role','service_role',true);
  PERFORM set_config('request.jwt.claims','{"role":"service_role"}',true);
  SELECT a.mode INTO STRICT v_legacy_mode FROM public.assign_professor_turma_disciplina_atomic(
    '3744879f-2e19-4671-8995-78604302d8c5','315ce5d5-cfbe-4bbe-beb7-da3b23e6e88f','73806a42-0bb4-4fd8-84d5-fa02db5ce177','8c81f6d7-b770-4893-8cc2-5431e1d63558',NULL,NULL) a;
  IF v_legacy_mode<>'updated' OR NOT EXISTS(SELECT 1 FROM public.turma_disciplinas WHERE id='ea29b0c4-0934-4b8e-99df-d1f2fd1d19d2' AND escola_id='3744879f-2e19-4671-8995-78604302d8c5' AND professor_id='8c81f6d7-b770-4893-8cc2-5431e1d63558')
  THEN RAISE EXCEPTION 'REPAIR_CURTUME_FAILED'; END IF;
  INSERT INTO public.audit_logs(escola_id,portal,acao,tabela,registro_id,details,before,after,actor_role)
  VALUES('3744879f-2e19-4671-8995-78604302d8c5','sistema','PROFESSOR_ATRIBUICAO_RECONCILIACAO','turma_disciplinas','ea29b0c4-0934-4b8e-99df-d1f2fd1d19d2',jsonb_build_object('reason','legacy owner confirmed by active curriculum; PR 516'),jsonb_build_object('professor_id',NULL),jsonb_build_object('professor_id','8c81f6d7-b770-4893-8cc2-5431e1d63558'),'service_role');

  FOR r IN SELECT * FROM pg_temp.repair_targets ORDER BY escola_id,turma_id LOOP
    SELECT jsonb_agg(jsonb_build_object('slot_id',new_slot,'disciplina_id',disciplina_id,'professor_id',new_teacher,'sala_id',sala_id) ORDER BY new_slot) INTO v_payload
    FROM pg_temp.repair_plan WHERE escola_id=r.escola_id AND turma_id=r.turma_id AND versao_id=r.versao_id;
    SELECT jsonb_agg(jsonb_build_object('slot_id',old_slot,'disciplina_id',disciplina_id,'professor_id',old_teacher,'sala_id',sala_id) ORDER BY old_slot) INTO v_before
    FROM pg_temp.repair_plan WHERE escola_id=r.escola_id AND turma_id=r.turma_id AND versao_id=r.versao_id;
    v_new:=public.ensure_horario_versao(r.escola_id,r.turma_id,NULL,'draft');
    v_result:=public.upsert_quadro_horarios_versao_atomic(r.escola_id,r.turma_id,v_new,v_payload,true);
    IF (v_result->>'published_id')::uuid IS DISTINCT FROM v_new OR (v_result->>'inserted')::integer IS DISTINCT FROM r.expected_rows THEN RAISE EXCEPTION 'REPAIR_PUBLISH_FAILED'; END IF;
    SELECT jsonb_agg(jsonb_build_object('slot_id',slot_id,'disciplina_id',disciplina_id,'professor_id',professor_id,'sala_id',sala_id) ORDER BY slot_id) INTO v_after
      FROM public.quadro_horarios WHERE escola_id=r.escola_id AND turma_id=r.turma_id AND versao_id=v_new;
    IF v_after IS DISTINCT FROM v_payload OR NOT EXISTS(SELECT 1 FROM public.horario_versoes WHERE id=v_new AND escola_id=r.escola_id AND turma_id=r.turma_id AND status='publicada')
      OR NOT EXISTS(SELECT 1 FROM public.horario_versoes WHERE id=r.versao_id AND escola_id=r.escola_id AND turma_id=r.turma_id AND status='arquivada')
    THEN RAISE EXCEPTION 'REPAIR_VERIFY_FAILED'; END IF;
    IF v_before IS DISTINCT FROM (SELECT jsonb_agg(jsonb_build_object('slot_id',slot_id,'disciplina_id',disciplina_id,'professor_id',professor_id,'sala_id',sala_id) ORDER BY slot_id) FROM public.quadro_horarios WHERE escola_id=r.escola_id AND turma_id=r.turma_id AND versao_id=r.versao_id)
    THEN RAISE EXCEPTION 'REPAIR_HISTORY_CHANGED'; END IF;
    INSERT INTO public.audit_logs(escola_id,portal,acao,tabela,registro_id,details,before,after,actor_role)
    VALUES(r.escola_id,'sistema','HORARIO_DOCENTE_RECONCILIACAO','quadro_horarios',r.turma_id::text,jsonb_build_object('source_version',r.versao_id,'new_version',v_new,'teachers_filled',r.expected_teachers,'slot_relinks',r.expected_slots,'reason','PR 516'),v_before,v_after,'service_role');
    v_new_versions:=v_new_versions||jsonb_build_array(jsonb_build_object('turma',r.turma_id,'version',v_new,'filled',r.expected_teachers,'relinked',r.expected_slots));
  END LOOP;
  IF v_dry_run THEN RAISE EXCEPTION 'DRY_RUN_OK: 33 teachers, 6 slot relinks, 1 canonical assignment, 4 snapshots; %',v_new_versions; END IF;
END;
$repair$;
