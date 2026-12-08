DO $$
DECLARE a uuid:=gen_random_uuid(); b uuid:=gen_random_uuid(); sid uuid:=gen_random_uuid(); c uuid:=gen_random_uuid(); other_course uuid:=gen_random_uuid();
  l1 uuid:=gen_random_uuid(); l2 uuid:=gen_random_uuid(); l3 uuid:=gen_random_uuid(); l4 uuid:=gen_random_uuid(); l5 uuid:=gen_random_uuid();
  shared_rule uuid:=gen_random_uuid(); missing_due uuid:=gen_random_uuid(); zero_rule uuid:=gen_random_uuid(); free_rule uuid:=gen_random_uuid(); j jsonb; r jsonb;
BEGIN
 INSERT INTO public.escolas VALUES(a,'activa',true,false,true,'{"iban":"test"}'),(b,'activa',true,false,true,'{"iban":"test"}');
 INSERT INTO public.anos_letivos(id,escola_id,ano,ativo) VALUES(sid,a,2026,true),(gen_random_uuid(),b,2026,true);
 INSERT INTO public.cursos VALUES(c,a,'Informática'),(other_course,a,'Contabilidade');
 INSERT INTO public.classes VALUES(l1,a,c,'10',sid),(l2,a,c,'11',sid),(l3,a,c,'12',sid),(l4,a,c,'13',sid),(l5,a,other_course,'10',sid);
 -- No offers: price does not produce a spurious blocker.
 j:=klasse_private.school_operational_readiness_core(a,2026,true);
 IF jsonb_array_length(j->'resolution'->'prices')<>0 OR EXISTS(SELECT 1 FROM jsonb_array_elements(j->'blockers') x WHERE x->>'code'='FINANCE_PRICING_MISSING') THEN RAISE EXCEPTION 'no-offer false positive: %',j; END IF;
 INSERT INTO public.turmas(id,escola_id,ano_letivo,session_id,curso_id,classe_id,sala) VALUES
 (gen_random_uuid(),a,2026,sid,c,l1,'A'),(gen_random_uuid(),a,2026,sid,c,l1,'B'),
 (gen_random_uuid(),a,2026,sid,c,l2,'A'),(gen_random_uuid(),a,2026,sid,c,l3,'A'),
 (gen_random_uuid(),a,2026,sid,c,l4,'A'),(gen_random_uuid(),a,2026,sid,other_course,l5,'A');
 INSERT INTO public.financeiro_tabelas(id,escola_id,ano_letivo,session_id,curso_id,classe_id,valor_mensalidade,valor_matricula,dia_vencimento,propina_zero_confirmada)
 VALUES(shared_rule,a,2026,sid,c,NULL,10000,4000,10,false),
       (missing_due,a,2026,sid,c,l2,12000,5000,NULL,false),
       (zero_rule,a,2026,sid,c,l3,0,0,10,false),
       (free_rule,a,2026,sid,c,l4,0,0,10,true);
 j:=klasse_private.school_operational_readiness_core(a,2026,true);
 IF (j->'metrics'->>'ofertas_sem_preco')::int<>2 OR (j->'metrics'->>'ofertas_preco_zero_revisao')::int<>1 OR jsonb_array_length(j->'resolution'->'prices')<>3 THEN RAISE EXCEPTION 'classification: %',j; END IF;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(j->'resolution'->'prices') x WHERE x->>'classe_id' IN (l1::text,l4::text)) THEN RAISE EXCEPTION 'valid inherited/confirmed free should not appear'; END IF;
 SELECT x INTO r FROM jsonb_array_elements(j->'resolution'->'prices') x WHERE x->>'classe_id'=l2::text;
 IF r->>'missing_due'<>'true' OR r->>'missing_amount'<>'false' OR r->'rule'->>'id'<>missing_due::text OR (r->'rule'->>'valor_mensalidade')::numeric<>12000 THEN RAISE EXCEPTION 'due-only snapshot: %',r; END IF;
 SELECT x INTO r FROM jsonb_array_elements(j->'resolution'->'prices') x WHERE x->>'classe_id'=l5::text;
 IF r->'rule' IS DISTINCT FROM 'null'::jsonb OR r->>'missing_amount'<>'true' OR r->>'missing_due'<>'true' THEN RAISE EXCEPTION 'missing rule: %',r; END IF;
 IF klasse_private.school_operational_readiness_core(a,2026) ? 'resolution' THEN RAISE EXCEPTION 'summary wrapper leaked details'; END IF;
 IF has_function_privilege('authenticated','klasse_private.school_operational_readiness_core(uuid,integer,boolean)','EXECUTE') OR has_function_privilege('anon','public.get_school_setup_overview(uuid,integer)','EXECUTE') THEN RAISE EXCEPTION 'ACL regression'; END IF;
 -- Pending import cutovers grouped by offer; shared prices and confirmed
 -- gratuities are not price blockers. Off-session rows remain visible for review.
 INSERT INTO public.matriculas(escola_id,ano_letivo,ativo,import_id,data_inicio_financeiro,turma_id,session_id)
 SELECT a,2026,true,gen_random_uuid(),NULL,t.id,sid FROM public.turmas t WHERE t.escola_id=a AND t.classe_id IN(l1,l4);
 INSERT INTO public.matriculas(escola_id,ano_letivo,ativo,import_id,data_inicio_financeiro,session_id)
 VALUES(a,2026,true,gen_random_uuid(),NULL,gen_random_uuid());
 j:=klasse_private.school_operational_readiness_core(a,2026,true);
 IF (j->'metrics'->>'matriculas_inicio_financeiro_pendente')::int<>4
 OR jsonb_array_length(j->'resolution'->'financial_start')<>3
 OR NOT EXISTS(SELECT 1 FROM jsonb_array_elements(j->'resolution'->'financial_start') x WHERE x->>'classe_id'=l1::text AND x->>'tabela_id'=shared_rule::text AND (x->>'pending_count')::int=2 AND x->'reason'='null'::jsonb)
 OR NOT EXISTS(SELECT 1 FROM jsonb_array_elements(j->'resolution'->'financial_start') x WHERE x->>'classe_id'=l4::text AND x->>'tabela_id'=free_rule::text AND (x->>'valor_mensalidade')::numeric=0)
 OR NOT EXISTS(SELECT 1 FROM jsonb_array_elements(j->'resolution'->'financial_start') x WHERE x->>'reason'='scope_missing')
 THEN RAISE EXCEPTION 'financial start snapshot mismatch: %',j->'resolution'->'financial_start'; END IF;
 -- Current published offerings: respect owners in both representations, ignore
 -- archived/closed/foreign scope, and count conflicts separately from gaps.
 DECLARE cv uuid:=gen_random_uuid(); tu uuid:=gen_random_uuid(); off uuid:=gen_random_uuid(); closed uuid:=gen_random_uuid();
   subject uuid; mx uuid; n int; teacher uuid:=gen_random_uuid(); another uuid:=gen_random_uuid();
 BEGIN
   INSERT INTO public.curso_curriculos(escola_id,ano_letivo_id,curso_id,classe_id,status,version,id)
   VALUES(a,sid,c,l1,'published',1,cv);
   INSERT INTO public.turmas(id,escola_id,ano_letivo,session_id,ano_letivo_id,curso_id,classe_id,nome,status_fecho)
   VALUES(tu,a,2026,sid,sid,c,l1,'Turma Teste','ABERTO'),
     (off,a,2026,gen_random_uuid(),sid,c,l1,'Outra sessão','ABERTO'),
     (closed,a,2026,sid,sid,c,l1,'Encerrada','FECHADO');
   FOR n IN 1..4 LOOP
     mx:=gen_random_uuid();subject:=gen_random_uuid();
     INSERT INTO public.curso_matriz(id,entra_no_horario,carga_horaria_semanal,escola_id,curso_curriculo_id,curso_id,classe_id,ativo,disciplina_id)
     VALUES(mx,true,3,a,cv,c,l1,true,subject);
     INSERT INTO public.turma_disciplinas(escola_id,turma_id,curso_matriz_id,entra_no_horario,carga_horaria_semanal,professor_id)
     VALUES(a,tu,mx,true,3,CASE WHEN n IN(2,3) THEN teacher ELSE NULL END),
       (a,off,mx,true,3,NULL),(a,closed,mx,true,3,NULL);
     IF n IN(3,4) THEN INSERT INTO public.turma_disciplinas_professores VALUES(a,tu,subject,CASE WHEN n=3 THEN another ELSE teacher END); END IF;
     IF n=1 THEN INSERT INTO public.turma_disciplinas_professores VALUES(b,tu,subject,another); END IF;
   END LOOP;
   j:=klasse_private.school_operational_readiness_core(a,2026,true);
   IF (j->'metrics'->>'teacher_unassigned')::int<>1 OR (j->'metrics'->>'teacher_conflicting')::int<>1
   OR jsonb_array_length(j->'resolution'->'teachers'->'classes')<>1
   OR NOT EXISTS(SELECT 1 FROM jsonb_array_elements(j->'resolution'->'teachers'->'classes') x
     WHERE x->>'id'=tu::text AND (x->>'missing')::int=1 AND (x->>'conflicts')::int=1)
   THEN RAISE EXCEPTION 'teacher ownership projection mismatch: %',j->'resolution'->'teachers'; END IF;
   DELETE FROM public.turma_disciplinas_professores WHERE turma_id=tu;
   DELETE FROM public.turma_disciplinas WHERE turma_id IN(tu,off,closed);
   DELETE FROM public.curso_matriz WHERE curso_curriculo_id=cv;
   DELETE FROM public.curso_curriculos WHERE id=cv;
   DELETE FROM public.turmas WHERE id IN(tu,off,closed);
 END;
 -- Official years must flag scoped rows for reconciliation, not pretend they are valid.
 INSERT INTO public.periodos_letivos(id,escola_id,ano_letivo_id,data_inicio,data_fim,peso,offering_id,tipo,numero)
 VALUES(gen_random_uuid(),a,sid,'2026-09-01','2026-12-20',100,NULL,'TRIMESTRE',1),
       (gen_random_uuid(),a,sid,'2026-09-01','2026-12-20',100,gen_random_uuid(),'TRIMESTRE',2);
 UPDATE public.anos_letivos SET data_inicio='2026-09-01',data_fim='2027-08-31' WHERE id=sid;
 INSERT INTO public.curso_curriculos(escola_id,ano_letivo_id,curso_id,classe_id,status,version) VALUES(a,sid,c,l1,'published',1),(a,sid,c,l2,'draft',2);
 j:=klasse_private.school_operational_readiness_core(a,2026,true);
 IF (j->'badges'->>'periodos_ok')::boolean IS DISTINCT FROM false OR NOT EXISTS(SELECT 1 FROM jsonb_array_elements(j->'resolution'->'calendar'->'periods') x WHERE x->>'scope_invalid'='true' AND x->>'overlap'='false') THEN RAISE EXCEPTION 'official scope not diagnosed: %',j; END IF;
 IF jsonb_array_length(j->'resolution'->'curricula')<>4 OR NOT EXISTS(
   SELECT 1 FROM jsonb_array_elements(j->'resolution'->'curricula') x WHERE x->>'classe_id'=l2::text AND (x->>'draft_version')::int=2 AND (x->>'turmas_count')::int=1
 ) THEN RAISE EXCEPTION 'curriculum targets mismatch: %',j; END IF;
 UPDATE public.periodos_letivos SET trava_notas_em='2026-12-18 10:00:00+01' WHERE escola_id=a AND offering_id IS NULL;
 j:=klasse_private.school_operational_readiness_core(a,2026,true);
 IF NOT EXISTS(SELECT 1 FROM jsonb_array_elements(j->'resolution'->'calendar'->'periods') x WHERE x->>'invalid_lock'='true' AND x->'offering_id'='null'::jsonb) THEN RAISE EXCEPTION 'missing deadline detail: %',j; END IF;
 PERFORM set_config('fixture.tenant',a::text,false);
 PERFORM set_config('fixture.other',b::text,false);
 PERFORM set_config('fixture.actor',gen_random_uuid()::text,false);
 PERFORM set_config('fixture.live','true',false);
 PERFORM set_config('fixture.role','admin_financeiro',false);
END;
$$;
SET ROLE authenticated;
DO $$
DECLARE a uuid:=current_setting('fixture.tenant')::uuid; b uuid:=current_setting('fixture.other')::uuid; j jsonb;
BEGIN
 j:=public.get_school_setup_overview(a,2026);
 IF jsonb_array_length(j->'operational_readiness'->'resolution'->'prices') IS DISTINCT FROM 3 THEN RAISE EXCEPTION 'authorized overview missing exact targets'; END IF;
 BEGIN PERFORM public.get_school_setup_overview(b,2026); RAISE EXCEPTION 'other tenant not denied'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 PERFORM set_config('fixture.role','secretaria',false);
 j:=public.get_school_setup_overview(a,2026);
 IF j->'operational_readiness' ? 'resolution' THEN RAISE EXCEPTION 'read-only role received edit details'; END IF;
 PERFORM set_config('fixture.live','false',false);
 BEGIN PERFORM public.get_school_setup_overview(a,2026); RAISE EXCEPTION 'revoked session not denied'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END;
$$;
RESET ROLE;
SELECT 'school_setup_resolution_pg17_passed' AS result;
