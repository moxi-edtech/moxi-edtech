\set ON_ERROR_STOP on
-- No old rows altered on installation. All test IDs are synthetic.
DO $$ BEGIN
 IF (SELECT count(*) FROM public.pagamentos)<>1 OR (SELECT count(*) FROM public.notas)<>1 OR (SELECT count(*) FROM public.documentos_emitidos)<>1 THEN RAISE EXCEPTION 'installation mutated history'; END IF;
 IF has_function_privilege('authenticated','internal.assert_archived_student_write(uuid,uuid)','EXECUTE') OR has_table_privilege('authenticated','internal.archived_student_identity_fence','UPDATE') THEN RAISE EXCEPTION 'internal fence exposed'; END IF;
 IF has_function_privilege('anon','public.archived_student_integrity_cases(uuid,integer)','EXECUTE') THEN RAISE EXCEPTION 'anonymous cases exposed'; END IF;
END $$;
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000002',false);
DO $$
DECLARE s uuid:='20000000-0000-4000-8000-000000000001'; a uuid:='10000000-0000-4000-8000-000000000002'; h uuid:='10000000-0000-4000-8000-000000000003'; d uuid:='10000000-0000-4000-8000-000000000005'; ma uuid:='30000000-0000-4000-8000-000000000002'; mh uuid:='30000000-0000-4000-8000-000000000003'; pa uuid:='50000000-0000-4000-8000-000000000002'; n uuid:='60000000-0000-4000-8000-000000000002'; ha uuid:='80000000-0000-4000-8000-000000000002'; aa uuid:='70000000-0000-4000-8000-000000000001'; v_stmt text;
BEGIN
 -- Direct payment, intent, charge, grade, historical snapshot and enrollment writers.
 FOREACH v_stmt IN ARRAY ARRAY[
  format('INSERT INTO public.pagamentos(escola_id,aluno_id,valor_pago,status) VALUES(%L,%L,2500,''settled'')',s,a),
  format('INSERT INTO public.pagamentos(escola_id,mensalidade_id,valor_pago,status) VALUES(%L,%L,2500,''settled'')',s,'40000000-0000-4000-8000-000000000002'),
  format('INSERT INTO public.pagamento_intents(escola_id,aluno_id,amount,status) VALUES(%L,%L,2500,''draft'')',s,a),
  format('INSERT INTO public.mensalidades(escola_id,aluno_id,matricula_id,valor,status) VALUES(%L,%L,%L,2500,''pendente'')',s,a,ma),
  format('UPDATE public.mensalidades SET valor_pago_total=100 WHERE aluno_id=%L',a),
  format('UPDATE public.pagamentos SET valor_pago=2600 WHERE id=%L',pa),
  format('INSERT INTO public.notas(escola_id,matricula_id,avaliacao_id,valor) VALUES(%L,%L,%L,18)',s,ma,aa),
  format('UPDATE public.notas SET valor=16 WHERE id=%L',n),
  format('UPDATE public.historico_anos SET media_geral=14 WHERE id=%L',ha),
  format('INSERT INTO public.historico_disciplinas(historico_ano_id,nota_final) VALUES(%L,14)',ha),
  format('INSERT INTO public.matriculas(escola_id,aluno_id,ano_letivo,ativo,status) VALUES(%L,%L,2026,true,''ativo'')',s,a),
  format('UPDATE public.matriculas SET ativo=true,status=''ativo'' WHERE id=%L',ma),
  format('INSERT INTO public.pagamentos(escola_id,aluno_id,valor_pago,status) VALUES(%L,%L,2500,''settled'')',s,d)
 ] LOOP
  BEGIN
   EXECUTE v_stmt;
   RAISE EXCEPTION 'guard missed: %',v_stmt USING ERRCODE='XX000';
  EXCEPTION WHEN SQLSTATE 'P0001' THEN
   IF SQLERRM<>'ARCHIVED_STUDENT_IDENTITY_CONFLICT' THEN RAISE; END IF;
  END;
 END LOOP;
 -- Whole batch rollback: a permitted first item must not survive a rejected second.
 BEGIN
  INSERT INTO public.pagamentos(escola_id,aluno_id,valor_pago,status) VALUES(s,h,100,'settled'),(s,a,100,'settled');
  RAISE EXCEPTION 'batch was not rejected' USING ERRCODE='XX000';
 EXCEPTION WHEN SQLSTATE 'P0001' THEN IF SQLERRM<>'ARCHIVED_STUDENT_IDENTITY_CONFLICT' THEN RAISE; END IF; END;
 IF (SELECT count(*) FROM public.pagamentos)<>1 THEN RAISE EXCEPTION 'partial batch escaped'; END IF;
 -- Existing fiscal receipt recovery and nonmaterial metadata are untouched.
 UPDATE public.pagamentos SET conciliado=true WHERE id=pa;
 UPDATE public.documentos_emitidos SET print_count=2 WHERE aluno_id=a;
 UPDATE public.notas SET metadata='{"source":"preserved"}' WHERE id=n;
 IF (SELECT valor FROM public.notas WHERE id=n)<>12 THEN RAISE EXCEPTION 'existing grade changed'; END IF;
 IF (SELECT valor_pago FROM public.pagamentos WHERE id=pa)<>2500 THEN RAISE EXCEPTION 'existing payment changed'; END IF;
 -- Reversal allowed, not a new payment.
 UPDATE public.pagamentos SET status='estornado' WHERE id=pa;
 -- Unique archived pupil and a matching pupil in another school are not conflicts.
 INSERT INTO public.pagamentos(escola_id,aluno_id,valor_pago,status) VALUES(s,h,100,'settled');
 INSERT INTO public.notas(escola_id,matricula_id,avaliacao_id,valor) VALUES(s,mh,aa,14);
 INSERT INTO public.pagamentos(escola_id,aluno_id,valor_pago,status) VALUES(s,'10000000-0000-4000-8000-000000000001',100,'settled');
 -- Unrelated student contact edit is allowed; new identity fence operates with restricted role.
 UPDATE public.alunos SET telefone='123' WHERE id=a;
 BEGIN
   INSERT INTO public.pagamentos(escola_id,aluno_id,valor_pago,status) VALUES(s,'10000000-0000-4000-8000-000000000004',100,'settled');
   RAISE EXCEPTION 'cross-tenant context accepted' USING ERRCODE='XX000';
 EXCEPTION WHEN check_violation THEN NULL; END;
 BEGIN
  PERFORM public.archived_student_integrity_cases();
  RAISE EXCEPTION 'school accessed global case list' USING ERRCODE='XX000';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
SELECT set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000003',false);
DO $$ BEGIN
 BEGIN
  PERFORM public.archived_student_integrity_cases();
  RAISE EXCEPTION 'archived admin read cases' USING ERRCODE='XX000';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
SELECT set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000001',false);
DO $$ DECLARE v jsonb; BEGIN
 v:=public.archived_student_integrity_cases();
 IF jsonb_array_length(v)<>2 OR NOT EXISTS(SELECT 1 FROM jsonb_array_elements(v) e WHERE e->>'id'='10000000-0000-4000-8000-000000000002' AND (e->>'has_grades')::boolean AND (e->>'has_payments')::boolean) THEN RAISE EXCEPTION 'wrong exception list: %',v; END IF;
END $$;
RESET ROLE;
-- Service role is also subject to guards; no RLS bypass for business invariants.
SET ROLE service_role;
DO $$ BEGIN
 BEGIN
  INSERT INTO public.pagamentos(escola_id,aluno_id,valor_pago,status) VALUES('20000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000002',100,'settled');
  RAISE EXCEPTION 'service_role bypassed guard' USING ERRCODE='XX000';
 EXCEPTION WHEN SQLSTATE 'P0001' THEN IF SQLERRM<>'ARCHIVED_STUDENT_IDENTITY_CONFLICT' THEN RAISE; END IF; END;
END $$;
RESET ROLE;

-- Check the automatic resolver without exposing its privileged internal API.
DO $$
DECLARE s uuid:='20000000-0000-4000-8000-000000000001'; a uuid:='10000000-0000-4000-8000-000000000001';
BEGIN
 IF internal.resolve_student_identity(s,'Niclénio Teste','2015-12-18','A-111',NULL,NULL) IS DISTINCT FROM a THEN RAISE EXCEPTION 'verified existing pupil was not reused'; END IF;
 IF internal.resolve_student_identity(s,'Unique candidate','2011-01-01','UNIQUE-1',NULL,NULL) IS NOT NULL THEN RAISE EXCEPTION 'new pupil not admitted'; END IF;
 BEGIN
  PERFORM internal.resolve_student_identity(s,'NICLENIO TESTE','2015-12-18',NULL,NULL,NULL);
  RAISE EXCEPTION 'ambiguous name was accepted' USING ERRCODE='XX000';
 EXCEPTION WHEN SQLSTATE 'P0001' THEN IF SQLERRM<>'STUDENT_IDENTITY_CONFLICT' THEN RAISE; END IF; END;
 BEGIN
  PERFORM internal.resolve_student_identity(s,'NICLENIO TESTE','2015-12-18','B222',NULL,NULL);
  RAISE EXCEPTION 'archived account was reactivated' USING ERRCODE='XX000';
 EXCEPTION WHEN SQLSTATE 'P0001' THEN IF SQLERRM<>'STUDENT_IDENTITY_CONFLICT' THEN RAISE; END IF; END;
 IF has_function_privilege('authenticated','internal.resolve_student_identity(uuid,text,date,text,text,uuid)','EXECUTE') THEN RAISE EXCEPTION 'resolver exposed'; END IF;
END $$;
SET ROLE authenticated;
DO $$ BEGIN
 BEGIN
   INSERT INTO public.alunos(escola_id,nome,data_nascimento,bi_numero)
   VALUES('20000000-0000-4000-8000-000000000001','Niclénio Teste','2015-12-18','NEW-123');
   RAISE EXCEPTION 'name/birth duplicate accepted' USING ERRCODE='XX000';
 EXCEPTION WHEN SQLSTATE 'P0001' THEN IF SQLERRM<>'STUDENT_IDENTITY_CONFLICT' THEN RAISE; END IF; END;
 BEGIN
   UPDATE public.alunos SET deleted_at=NULL WHERE id='10000000-0000-4000-8000-000000000002';
   RAISE EXCEPTION 'conflicting archive restored' USING ERRCODE='XX000';
 EXCEPTION WHEN SQLSTATE 'P0001' THEN IF SQLERRM<>'STUDENT_IDENTITY_CONFLICT' THEN RAISE; END IF; END;
END $$;
RESET ROLE;

-- Legitimate inserts must maintain expression indexes under both writer roles.
SET ROLE authenticated;
INSERT INTO public.alunos(escola_id,nome,data_nascimento,bi_numero,numero_documento)
VALUES('20000000-0000-4000-8000-000000000001','New authenticated pupil','2013-04-05','AUTH-NEW','AUTH-NEW');
RESET ROLE;
SET ROLE service_role;
INSERT INTO public.alunos(escola_id,nome,data_nascimento,bi_numero,numero_documento)
VALUES('20000000-0000-4000-8000-000000000001','New service pupil','2013-04-06','SERVICE-NEW','SERVICE-NEW');
RESET ROLE;
DO $$ BEGIN
 IF has_function_privilege('anon','internal.archived_student_name(text)','EXECUTE') OR has_function_privilege('anon','internal.archived_student_doc(text)','EXECUTE') THEN RAISE EXCEPTION 'anonymous normalization privilege'; END IF;
 IF has_function_privilege('authenticated','internal.archived_identity_fence(uuid)','EXECUTE') OR has_function_privilege('service_role','internal.resolve_student_identity(uuid,text,date,text,text,uuid)','EXECUTE') THEN RAISE EXCEPTION 'privileged identity API exposed'; END IF;
END $$;
