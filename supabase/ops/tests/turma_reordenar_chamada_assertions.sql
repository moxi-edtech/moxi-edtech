BEGIN;
SELECT set_config('fixture.live','true',true),set_config('fixture.scope','true',true),set_config('fixture.role','diretor_pedagogico',true);
SET LOCAL ROLE authenticated;
DO $test$
DECLARE
 s uuid:='10000000-0000-4000-8000-000000000002';
 t uuid:='10000000-0000-4000-8000-000000000004';
 preview jsonb;
 result jsonb;
BEGIN
 IF NOT ((public.turma_reordenar_chamada_v1(s,t,'check',null)->>'allowed')::boolean) THEN RAISE EXCEPTION 'CHECK_DENIED'; END IF;
 preview:=public.turma_reordenar_chamada_v1(s,t,'preview',null);
 IF jsonb_array_length(preview->'items')<>56 OR preview#>>'{items,0,anterior}'<>'56'
     OR preview#>>'{items,0,novo}'<>'1' THEN RAISE EXCEPTION 'PREVIEW_NOT_ALPHABETIC'; END IF;
 BEGIN
  PERFORM public.turma_reordenar_chamada_v1(s,t,'apply','old');
  RAISE EXCEPTION 'STALE_PREVIEW_ACCEPTED';
 EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
 PERFORM set_config('fixture.scope','false',true);
 BEGIN
  PERFORM public.turma_reordenar_chamada_v1(s,t,'apply',preview->>'revision');
  RAISE EXCEPTION 'WRONG_SCOPE_ACCEPTED';
 EXCEPTION WHEN SQLSTATE '42501' THEN NULL; END;
 PERFORM set_config('fixture.scope','true',true);
 PERFORM set_config('fixture.role','professor',true);
 BEGIN
  PERFORM public.turma_reordenar_chamada_v1(s,t,'preview',null);
  RAISE EXCEPTION 'TEACHER_ACCEPTED';
 EXCEPTION WHEN SQLSTATE '42501' THEN NULL; END;
 PERFORM set_config('fixture.role','diretor_pedagogico',true);
 result:=public.turma_reordenar_chamada_v1(s,t,'apply',preview->>'revision');
 IF result->>'changed'<>'56' OR (public.turma_reordenar_chamada_v1(s,t,'preview',null)->>'changed')<>'0'
 THEN RAISE EXCEPTION 'REORDER_READBACK_WRONG'; END IF;
END $test$;
RESET ROLE;
DO $test$
BEGIN
 IF has_function_privilege('authenticated','public.renumerar_matriculas_turma(uuid)','EXECUTE') THEN
   RAISE EXCEPTION 'OLD_DIRECT_ENTRY_STILL_GRANTED';
 END IF;
 IF NOT EXISTS(SELECT 1 FROM public.notas WHERE matricula_id='30000000-0000-4000-8000-000000000001' AND valor=17)
    OR NOT EXISTS(SELECT 1 FROM public.matriculas WHERE ativo IS FALSE AND numero_chamada=99)
    OR NOT EXISTS(SELECT 1 FROM public.audit_logs WHERE action='CLASS_ROLL_REORDERED' AND jsonb_array_length(details->'changes')=56)
 THEN RAISE EXCEPTION 'NOTAS_OR_HISTORY_CHANGED_OR_AUDIT_MISSING'; END IF;
END $test$;
ROLLBACK;
SELECT 'PASS roll reorder: 56, existing grade unchanged, audited, scope and stale revision denied';
