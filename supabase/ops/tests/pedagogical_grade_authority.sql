\set ON_ERROR_STOP on
BEGIN;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000009',true),set_config('test.sid','10000000-0000-4000-8000-000000000099',true),set_config('test.school','00000000-0000-4000-8000-000000000001',true);
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM public.notas) OR EXISTS(SELECT 1 FROM public.excecoes_pauta) THEN RAISE EXCEPTION 'closed grade gate'; END IF;
END $$;
RESET ROLE;
UPDATE klasse_presence_private.institutional_staff_rollout SET pedagogical_grades_enabled=true;
SET LOCAL ROLE authenticated;
DO $$ BEGIN
 IF (SELECT count(*) FROM public.notas)<>1 OR NOT EXISTS(SELECT 1 FROM public.notas WHERE valor=0) OR EXISTS(SELECT 1 FROM public.excecoes_pauta) THEN RAISE EXCEPTION 'read-only grade gate'; END IF;
END $$;
RESET ROLE;
UPDATE klasse_presence_private.institutional_staff_rollout SET pedagogical_reopening_enabled=true;
SET LOCAL ROLE authenticated;
DO $$
DECLARE n int; actor uuid:=auth.uid(); a uuid:='00000000-0000-4000-8000-000000000001'; id1 uuid:='e0000000-0000-4000-8000-000000000001';
BEGIN
 IF NOT klasse_private.pedagogical_grade_allowed(a,'grades.reopen') THEN RAISE EXCEPTION 'missing decision authority'; END IF;
 IF EXISTS(SELECT 1 FROM public.excecoes_pauta WHERE id IN ('e0000000-0000-4000-8000-000000000003','e0000000-0000-4000-8000-000000000004')) THEN RAISE EXCEPTION 'cross campus or school visibility'; END IF;
 BEGIN
  UPDATE public.excecoes_pauta SET status='APROVADO',aprovado_por=actor,decidido_em=now(),decisao_motivo='x',expira_em=now()+interval '2 hours' WHERE id=id1;
  RAISE EXCEPTION 'reason bypass';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN
  UPDATE public.excecoes_pauta SET status='APROVADO',aprovado_por=actor,decidido_em=now(),decisao_motivo='Motivo válido',expira_em=now()+interval '2 hours' WHERE id='e0000000-0000-4000-8000-000000000002';
  RAISE EXCEPTION 'self approval';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN
  UPDATE public.excecoes_pauta SET status='APROVADO',aprovado_por=actor,decidido_em=now(),decisao_motivo='Motivo válido',expira_em=now()+interval '2 hours',trimestre=2 WHERE id=id1;
  RAISE EXCEPTION 'immutable scope changed';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 UPDATE public.excecoes_pauta SET status='APROVADO',aprovado_por=actor,decidido_em=now(),decisao_motivo='Motivo válido',expira_em=now()+interval '2 hours' WHERE id=id1 AND status='PENDENTE';
 GET DIAGNOSTICS n=ROW_COUNT; IF n<>1 THEN RAISE EXCEPTION 'decision failed'; END IF;
 UPDATE public.excecoes_pauta SET status='REJEITADO' WHERE id=id1 AND status='PENDENTE';
 GET DIAGNOSTICS n=ROW_COUNT; IF n<>0 THEN RAISE EXCEPTION 'duplicate decision'; END IF;
 UPDATE public.excecoes_pauta SET status='EXPIRADO',aprovado_por=actor,decidido_em=now(),decisao_motivo='Revogação válida',expira_em=now() WHERE id=id1;
 GET DIAGNOSTICS n=ROW_COUNT; IF n<>1 THEN RAISE EXCEPTION 'revocation failed'; END IF;
 BEGIN
  INSERT INTO public.excecoes_pauta(escola_id) VALUES(a); RAISE EXCEPTION 'raw insert bypass';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 DELETE FROM public.excecoes_pauta; GET DIAGNOSTICS n=ROW_COUNT; IF n<>0 THEN RAISE EXCEPTION 'raw delete bypass'; END IF;
 DELETE FROM public.professores; GET DIAGNOSTICS n=ROW_COUNT; IF n<>0 THEN RAISE EXCEPTION 'teacher deletion'; END IF;
 UPDATE public.notas SET valor=20; GET DIAGNOSTICS n=ROW_COUNT; IF n<>0 THEN RAISE EXCEPTION 'grade alteration'; END IF;
 DELETE FROM public.notas; GET DIAGNOSTICS n=ROW_COUNT; IF n<>0 THEN RAISE EXCEPTION 'grade deletion'; END IF;
 UPDATE public.frequencias SET presente=false; GET DIAGNOSTICS n=ROW_COUNT; IF n<>0 THEN RAISE EXCEPTION 'attendance alteration'; END IF;
 BEGIN INSERT INTO public.notas(escola_id,valor) VALUES(a,20); RAISE EXCEPTION 'grade insert'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 UPDATE public.alunos SET nome='forbidden'; GET DIAGNOSTICS n=ROW_COUNT; IF n<>0 THEN RAISE EXCEPTION 'student identity update'; END IF;
END $$;
RESET ROLE;
DO $$ BEGIN
 IF (SELECT count(*) FROM public.audit_logs WHERE entity_id='e0000000-0000-4000-8000-000000000001' AND actor_id='10000000-0000-4000-8000-000000000009' AND after->>'decisao_motivo' IS NOT NULL)<>2 THEN RAISE EXCEPTION 'decision audit missing'; END IF;
END $$;
DELETE FROM auth.sessions WHERE user_id='10000000-0000-4000-8000-000000000009';
SET LOCAL ROLE authenticated;
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM public.notas) OR EXISTS(SELECT 1 FROM public.excecoes_pauta) THEN RAISE EXCEPTION 'revoked session read'; END IF;
END $$;
RESET ROLE;
ROLLBACK;
SELECT 'PASS grade supervision, separate gates, exact scope, approval/revocation audit, identity fences, revoked session';
