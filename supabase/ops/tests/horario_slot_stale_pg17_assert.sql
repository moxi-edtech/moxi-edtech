-- Asserts for horario_slot_stale_pt409_v1 (run after fixture + candidate).
\set ON_ERROR_STOP on
-- 1a. Sync com sucessor de hora diferente (70 07:00 -> 71 07:30): regra da #836.
-- Atribuir professor nao autoriza mudar horas: PT409 HORARIO_SYNC_SLOT_UNRESOLVED, nada escrito.
DO $$ DECLARE st text; msg text; n int;
BEGIN
  SELECT count(*) INTO n FROM public.horario_versoes WHERE turma_id=public.fixture_id(20);
  BEGIN
    INSERT INTO internal.teacher_timetable_sync_queue(transaction_id,escola_id,turma_id,disciplina_id,old_canonical,old_legacy,old_canonical_count,old_legacy_count)
    VALUES(txid_current(),public.fixture_id(1),public.fixture_id(20),public.fixture_id(60),public.fixture_id(90),public.fixture_id(90),1,1);
    SET CONSTRAINTS internal.trg_teacher_timetable_sync_flush IMMEDIATE;
    RAISE EXCEPTION 'assert1a devia falhar';
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS st=RETURNED_SQLSTATE,msg=MESSAGE_TEXT;
    IF st<>'PT409' OR msg<>'HORARIO_SYNC_SLOT_UNRESOLVED'
    THEN RAISE EXCEPTION 'assert1a esperado PT409/HORARIO_SYNC_SLOT_UNRESOLVED, veio %/%',st,msg; END IF;
  END;
  IF (SELECT count(*) FROM public.horario_versoes WHERE turma_id=public.fixture_id(20))<>n
     OR (SELECT status FROM public.horario_versoes WHERE id=public.fixture_id(80))<>'publicada'
     OR NOT EXISTS(SELECT 1 FROM public.quadro_horarios WHERE versao_id=public.fixture_id(80)
        AND slot_id=public.fixture_id(70) AND professor_id=public.fixture_id(90))
  THEN RAISE EXCEPTION 'assert1a escreveu apesar do PT409'; END IF;
END $$;
-- 1b. Sync com sucessor a mesma hora (75 -> 76): republica com o sucessor.
BEGIN;
INSERT INTO internal.teacher_timetable_sync_queue(transaction_id,escola_id,turma_id,disciplina_id,old_canonical,old_legacy,old_canonical_count,old_legacy_count)
VALUES(txid_current(),public.fixture_id(1),public.fixture_id(22),public.fixture_id(60),public.fixture_id(90),public.fixture_id(90),1,1);
SET CONSTRAINTS internal.trg_teacher_timetable_sync_flush IMMEDIATE;
DO $$ BEGIN
  IF NOT EXISTS(SELECT 1 FROM public.horario_versoes hv JOIN public.quadro_horarios q ON q.versao_id=hv.id
      WHERE hv.turma_id=public.fixture_id(22) AND hv.status='publicada'
        AND q.disciplina_id=public.fixture_id(60) AND q.slot_id=public.fixture_id(76)
        AND q.professor_id=public.fixture_id(91))
     OR EXISTS(SELECT 1 FROM public.horario_versoes hv JOIN public.quadro_horarios q ON q.versao_id=hv.id
      JOIN public.horario_slots s ON s.id=q.slot_id AND s.retired_at IS NOT NULL
      WHERE hv.turma_id=public.fixture_id(22) AND hv.status IN ('publicada','draft'))
     OR (SELECT status FROM public.horario_versoes WHERE id=public.fixture_id(84))<>'arquivada'
     -- arquivada de outra turma intocada
     OR NOT EXISTS(SELECT 1 FROM public.quadro_horarios WHERE versao_id=public.fixture_id(81) AND slot_id=public.fixture_id(70))
  THEN RAISE EXCEPTION 'assert1b sync com sucessor a mesma hora falhou'; END IF;
END $$;
COMMIT;
-- 2. Sync sem sucessor: PT409 HORARIO_SYNC_SLOT_REMOVED, nada escrito.
DO $$ DECLARE st text; msg text; det text; n int;
BEGIN
  SELECT count(*) INTO n FROM public.horario_versoes WHERE turma_id=public.fixture_id(21);
  BEGIN
    INSERT INTO internal.teacher_timetable_sync_queue(transaction_id,escola_id,turma_id,disciplina_id,old_canonical,old_legacy,old_canonical_count,old_legacy_count)
    VALUES(txid_current(),public.fixture_id(1),public.fixture_id(21),public.fixture_id(60),public.fixture_id(90),public.fixture_id(90),1,1);
    SET CONSTRAINTS internal.trg_teacher_timetable_sync_flush IMMEDIATE;
    RAISE EXCEPTION 'assert2 devia falhar';
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS st=RETURNED_SQLSTATE,msg=MESSAGE_TEXT,det=PG_EXCEPTION_DETAIL;
    IF st<>'PT409' OR msg<>'HORARIO_SYNC_SLOT_REMOVED' OR det NOT LIKE '%'||public.fixture_id(72)::text||'%'
    THEN RAISE EXCEPTION 'assert2 esperado PT409/HORARIO_SYNC_SLOT_REMOVED+detail, veio %/%/%',st,msg,det; END IF;
  END;
  IF (SELECT count(*) FROM public.horario_versoes WHERE turma_id=public.fixture_id(21))<>n
     OR (SELECT status FROM public.horario_versoes WHERE id=public.fixture_id(83))<>'publicada'
  THEN RAISE EXCEPTION 'assert2 escreveu apesar do PT409'; END IF;
END $$;
-- 3. Upsert com slot aposentado / de outra escola: PT409 antes do DELETE.
DO $$ DECLARE st text; msg text; det text;
BEGIN
  BEGIN
    PERFORM public.upsert_quadro_horarios_versao_atomic(public.fixture_id(1),public.fixture_id(20),public.fixture_id(82),
      jsonb_build_array(jsonb_build_object('slot_id',public.fixture_id(70),'disciplina_id',public.fixture_id(60),'professor_id',public.fixture_id(91))),false);
    RAISE EXCEPTION 'assert3 devia falhar';
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS st=RETURNED_SQLSTATE,msg=MESSAGE_TEXT,det=PG_EXCEPTION_DETAIL;
    IF st<>'PT409' OR msg<>'HORARIO_REVISION_STALE' OR det NOT LIKE '%'||public.fixture_id(70)::text||'%'
    THEN RAISE EXCEPTION 'assert3 esperado PT409 stale+detail, veio %/%/%',st,msg,det; END IF;
  END;
  BEGIN -- isolamento: slot activo mas de outra escola
    PERFORM public.upsert_quadro_horarios_versao_atomic(public.fixture_id(1),public.fixture_id(20),public.fixture_id(82),
      jsonb_build_array(jsonb_build_object('slot_id',public.fixture_id(73),'disciplina_id',public.fixture_id(60))),false);
    RAISE EXCEPTION 'assert3b devia falhar';
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS st=RETURNED_SQLSTATE,msg=MESSAGE_TEXT;
    IF st<>'PT409' THEN RAISE EXCEPTION 'assert3b isolamento esperado PT409, veio %/%',st,msg; END IF;
  END;
  IF NOT EXISTS(SELECT 1 FROM public.quadro_horarios WHERE versao_id=public.fixture_id(82) AND slot_id=public.fixture_id(74))
  THEN RAISE EXCEPTION 'assert3 DELETE apagou o rascunho'; END IF;
  IF internal.horario_current_slot_id(public.fixture_id(2),public.fixture_id(70)) IS NOT NULL
  THEN RAISE EXCEPTION 'assert3 current_slot_id cruzou escolas'; END IF;
END $$;
-- 4. Guard: PT409 (nunca 40001); update so-professor em arquivada passa.
DO $$ DECLARE st text; msg text;
BEGIN
  BEGIN
    INSERT INTO public.quadro_horarios(escola_id,turma_id,disciplina_id,slot_id,versao_id)
    VALUES(public.fixture_id(1),public.fixture_id(20),public.fixture_id(62),public.fixture_id(72),public.fixture_id(82));
    RAISE EXCEPTION 'assert4 devia falhar';
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS st=RETURNED_SQLSTATE,msg=MESSAGE_TEXT;
    IF st<>'PT409' OR msg<>'HORARIO_REVISION_STALE'
    THEN RAISE EXCEPTION 'assert4 guard esperado PT409, veio %/%',st,msg; END IF;
  END;
  UPDATE public.quadro_horarios SET professor_id=public.fixture_id(92) WHERE versao_id=public.fixture_id(81);
  IF NOT EXISTS(SELECT 1 FROM public.quadro_horarios WHERE versao_id=public.fixture_id(81)
      AND slot_id=public.fixture_id(70) AND professor_id=public.fixture_id(92))
  THEN RAISE EXCEPTION 'assert4 arquivada devia aceitar update so-professor'; END IF;
END $$;
-- 5. Joint regressao: item conjunto sem correspondente continua PT409.
DO $$ DECLARE st text; msg text;
BEGIN
  BEGIN
    PERFORM public.upsert_quadro_horarios_versao_atomic(public.fixture_id(1),public.fixture_id(20),public.fixture_id(82),
      jsonb_build_array(jsonb_build_object('slot_id',public.fixture_id(74),'disciplina_id',public.fixture_id(60),
        'professor_id',public.fixture_id(91),'aula_conjunta_turma_id',public.fixture_id(99))),false);
    RAISE EXCEPTION 'assert5 devia falhar';
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS st=RETURNED_SQLSTATE,msg=MESSAGE_TEXT;
    IF st<>'PT409' OR msg NOT LIKE 'HORARIO_CONFLICT%'
    THEN RAISE EXCEPTION 'assert5 joint esperado PT409 conflict, veio %/%',st,msg; END IF;
  END;
  IF NOT EXISTS(SELECT 1 FROM public.quadro_horarios WHERE versao_id=public.fixture_id(82))
  THEN RAISE EXCEPTION 'assert5 apagou o rascunho'; END IF;
END $$;
-- 6. Cascata regressao: revisao de tempos stale e PT409, nao 40001.
BEGIN;
SELECT set_config('role','authenticated',true),
       set_config('request.jwt.claim.sub',public.fixture_id(100)::text,true),
       set_config('fixture.escola',public.fixture_id(1)::text,true);
DO $$ DECLARE st text; msg text;
BEGIN
  BEGIN
    PERFORM public.horario_slots_save_revision_v1(public.fixture_id(1),
      jsonb_build_array(jsonb_build_object('id',public.fixture_id(74),'turno_id','matinal','dia_semana',2,'ordem',1,'inicio','07:00','fim','08:00')),
      jsonb_build_array(jsonb_build_object('id',public.fixture_id(74),'turno_id','matinal','dia_semana',2,'ordem',1,'inicio','07:00','fim','07:30','is_intervalo',false)),
      false,false);
    RAISE EXCEPTION 'assert6 devia falhar';
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS st=RETURNED_SQLSTATE,msg=MESSAGE_TEXT;
    IF st<>'PT409' OR msg<>'HORARIO_REVISION_STALE'
    THEN RAISE EXCEPTION 'assert6 cascata esperado PT409 stale, veio %/%',st,msg; END IF;
  END;
END $$;
COMMIT;
-- 7. only_unpublished stale PT409; 40001 so transitorio (lock/isolamento).
BEGIN;
SELECT set_config('request.jwt.claim.sub',public.fixture_id(100)::text,true),
       set_config('fixture.escola',public.fixture_id(1)::text,true);
DO $$ DECLARE st text; msg text;
BEGIN
  BEGIN
    PERFORM public.upsert_quadro_horarios_versao_atomic(public.fixture_id(1),public.fixture_id(20),public.fixture_id(82),
      '[]'::jsonb,false,true);
    RAISE EXCEPTION 'assert7 devia falhar';
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS st=RETURNED_SQLSTATE,msg=MESSAGE_TEXT;
    IF st<>'PT409' OR msg NOT LIKE 'HORARIO_STALE%'
    THEN RAISE EXCEPTION 'assert7 esperado PT409 stale, veio %/%',st,msg; END IF;
  END;
END $$;
COMMIT;
DO $$ DECLARE bad text;
BEGIN
  SELECT string_agg(p.proname||':'||m[1],', ') INTO bad
  FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace,
       regexp_matches(p.prosrc,'RAISE EXCEPTION ''([^'']+)''[^;]*ERRCODE=''40001''','g') m
  WHERE (n.nspname,p.proname) IN (('internal','flush_teacher_timetable_sync'),
    ('internal','horario_active_slot_reference_guard'),('internal','horario_publish_selected_revision_v1'),
    ('internal','horario_slot_revision_plan_v1'),('public','upsert_quadro_horarios_versao_atomic'),
    ('public','horario_slots_save_revision_v1'),('public','class_timetable_proposals'))
    AND m[1] NOT IN ('HORARIO_RETRY','TEACHER_DURATION_RETRY');
  IF bad IS NOT NULL THEN RAISE EXCEPTION 'assert7 negocio ainda 40001: %',bad; END IF;
  -- transitorio real mantido
  IF NOT EXISTS(SELECT 1 FROM pg_proc WHERE proname='horario_slots_save_revision_v1'
      AND prosrc LIKE '%TEACHER_DURATION_RETRY'' USING ERRCODE=''40001''%')
  THEN RAISE EXCEPTION 'assert7 lock devia manter 40001'; END IF;
END $$;
SELECT 'horario_slot_stale_pg17_assert OK' AS result;
