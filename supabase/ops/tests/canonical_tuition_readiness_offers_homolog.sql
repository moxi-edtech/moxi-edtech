-- Run only in hosted synthetic homologation, after candidate in same BEGIN transaction.
DO $fixture$
DECLARE a uuid; sid uuid; y integer; actor uuid; sess uuid:=gen_random_uuid(); c uuid:=gen_random_uuid(); l uuid; cc uuid; dd uuid:=gen_random_uuid(); i int; j jsonb; ids uuid[]:=ARRAY[]::uuid[];
BEGIN
 SELECT id INTO STRICT a FROM public.escolas WHERE nome='KLASSE Homologação Alfa';
 SELECT id,ano INTO STRICT sid,y FROM public.anos_letivos WHERE escola_id=a AND ativo;
 SELECT user_id INTO STRICT actor FROM public.escola_users WHERE escola_id=a AND papel='admin_financeiro';
 INSERT INTO auth.sessions(id,user_id,created_at,updated_at,not_after) VALUES(sess,actor,now(),now(),now()+interval '10 minutes');
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated','session_id',sess,'escola_id',a)::text,true);
 PERFORM set_config('request.jwt.claim.sub',actor::text,true);
 INSERT INTO public.cursos(id,escola_id,nome,codigo) VALUES(c,a,'Assist Curso sintético','ASSIST694');
 INSERT INTO public.disciplinas_catalogo(id,escola_id,nome) VALUES(dd,a,'Assist Matemática');
 FOR i IN 7..10 LOOP
 l:=gen_random_uuid(); cc:=gen_random_uuid(); ids:=array_append(ids,l);
 INSERT INTO public.classes(id,escola_id,curso_id,nome,numero,ano_letivo_id) VALUES(l,a,c,i||'ª Classe',i,sid);
 INSERT INTO public.curso_curriculos(id,escola_id,curso_id,classe_id,ano_letivo_id,version,status) VALUES(cc,a,c,l,sid,1,'draft');
 INSERT INTO public.curso_matriz(escola_id,curso_id,classe_id,disciplina_id,curso_curriculo_id,ativo,obrigatoria,classificacao,carga_horaria_semanal,entra_no_horario,avaliacao_mode) VALUES(a,c,l,dd,cc,true,true,'core',4,true,'inherit_school');
 UPDATE public.curso_curriculos SET status='published' WHERE id=cc;
 INSERT INTO public.turmas(escola_id,curso_id,classe_id,ano_letivo,session_id,ano_letivo_id,nome,turma_codigo,turno,letra,status_validacao,capacidade_maxima) VALUES(a,c,l,y,sid,sid,i||' A ASSIST','ASSIST694-'||i||'-M-A','M','A','ativo',40);
 END LOOP;
 INSERT INTO public.financeiro_tabelas(escola_id,ano_letivo,curso_id,classe_id,valor_mensalidade,valor_matricula,valor_confirmacao,dia_vencimento) VALUES(a,y,c,NULL,15000,0,NULL,10),(a,y,c,ids[2],0,0,NULL,10),(a,y,c,ids[3],0,0,NULL,10),(a,y,c,ids[4],10000,0,NULL,NULL);
 UPDATE public.financeiro_tabelas SET propina_zero_confirmada=true WHERE escola_id=a AND ano_letivo=y AND curso_id=c AND classe_id=ids[3];
 IF (SELECT count(*) FROM klasse_private.school_tuition_readiness_rows(a,y) WHERE reason IS NULL)<>2 THEN RAISE EXCEPTION 'valid inherited or free offer failed'; END IF;
 IF (SELECT count(*) FROM klasse_private.school_tuition_readiness_rows(a,y) WHERE reason='preco')<>1 OR (SELECT count(*) FROM klasse_private.school_tuition_readiness_rows(a,y) WHERE reason='gratuidade')<>1 THEN RAISE EXCEPTION 'classification mismatch'; END IF;
 IF (SELECT valor_mensalidade FROM klasse_private.school_tuition_readiness_rows(a,y) WHERE offer_class=ids[1]) IS DISTINCT FROM 15000::numeric THEN RAISE EXCEPTION 'inheritance failed'; END IF;
 j:=klasse_private.school_operational_readiness_core(a,y,true);
 IF j->'metrics'->>'ofertas_sem_preco' IS DISTINCT FROM '1' OR j->'metrics'->>'ofertas_preco_zero_revisao' IS DISTINCT FROM '1' OR jsonb_array_length(j->'resolution'->'prices')<>2 THEN RAISE EXCEPTION 'core mismatch'; END IF;
 IF EXISTS(SELECT 1 FROM public.mensalidades WHERE escola_id=a) THEN RAISE EXCEPTION 'unexpected billing'; END IF;
 PERFORM set_config('test.assist_school',a::text,true); PERFORM set_config('test.assist_sid',sess::text,true);
END $fixture$;
SET CONSTRAINTS ALL IMMEDIATE;
SET LOCAL ROLE authenticated;
DO $auth$
DECLARE a uuid:=current_setting('test.assist_school')::uuid; j jsonb;
BEGIN
 j:=public.get_school_tuition_readiness(a,2026);
 IF j->'metrics'->>'ofertas_sem_preco' IS DISTINCT FROM '1' OR j->'metrics'->>'ofertas_preco_zero_revisao' IS DISTINCT FROM '1' OR jsonb_array_length(j->'items')<>2 THEN RAISE EXCEPTION 'public mismatch'; END IF;
 IF j->'fee_configuration'->>'offers' IS DISTINCT FROM '4' OR
 j->'fee_configuration'->>'matricula_zero' IS DISTINCT FROM '4' OR
 j->'fee_configuration'->>'confirmacao_sem_valor_proprio' IS DISTINCT FROM '4' OR
 j->'fee_configuration'->>'confirmacao_zero' IS DISTINCT FROM '0' THEN RAISE EXCEPTION 'fee facts diverged'; END IF;
 IF (SELECT count(*) FROM public.get_classes_sem_preco(a,2026))<>2 THEN RAISE EXCEPTION 'legacy mismatch'; END IF;
 BEGIN PERFORM public.get_school_tuition_readiness('bc4c3a28-d60d-43e7-b8f7-24604fe3dfce',2026); RAISE EXCEPTION 'cross tenant accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $auth$;
RESET ROLE;
DELETE FROM auth.sessions WHERE id=current_setting('test.assist_sid')::uuid;
SET LOCAL ROLE authenticated;
DO $revoked$ BEGIN BEGIN PERFORM public.get_school_tuition_readiness(current_setting('test.assist_school')::uuid,2026); RAISE EXCEPTION 'revoked session accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END; END $revoked$;
RESET ROLE;
ROLLBACK; SELECT 'canonical_tuition_fixture_acl_rollback_passed' result;