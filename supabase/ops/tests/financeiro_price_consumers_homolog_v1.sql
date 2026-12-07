-- Run only inside the rollback transaction that installs the three candidates,
-- in klasse-homologacao. No bypass of academic guards.
DO $test$
DECLARE a uuid; b uuid; y integer; sid uuid; c uuid:=gen_random_uuid(); l uuid:=gen_random_uuid(); l2 uuid:=gen_random_uuid(); cc uuid:=gen_random_uuid(); dd uuid:=gen_random_uuid(); t uuid:=gen_random_uuid(); u uuid:=gen_random_uuid(); m uuid:=gen_random_uuid(); actor uuid; sess uuid:=gen_random_uuid(); p uuid; v numeric; n int; d date; endd date; res jsonb; before_bills jsonb; cand uuid:=gen_random_uuid(); admission jsonb; retry jsonb;
BEGIN
 SELECT id INTO STRICT a FROM public.escolas WHERE nome='KLASSE Homologação Alfa';
 SELECT id INTO STRICT b FROM public.escolas WHERE nome='KLASSE Homologação Beta';
 SELECT id,ano,data_inicio,data_fim INTO STRICT sid,y,d,endd FROM public.anos_letivos WHERE escola_id=a AND ativo;
 SELECT user_id INTO STRICT actor FROM public.escola_users WHERE escola_id=a AND papel='admin_escola';
 INSERT INTO auth.sessions(id,user_id,created_at,updated_at,not_after) VALUES(sess,actor,now(),now(),now()+interval '10 minutes');
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated','session_id',sess,'app_metadata',jsonb_build_object('escola_id',a))::text,true);
 INSERT INTO public.cursos(id,escola_id,nome,codigo) VALUES(c,a,'PR586 Curso sintético','SSOT586');
 INSERT INTO public.classes(id,escola_id,curso_id,nome,numero,ano_letivo_id) VALUES(l,a,c,'7ª Classe',7,sid),(l2,a,c,'8ª Classe',8,sid);
 INSERT INTO public.financeiro_tabelas(escola_id,ano_letivo,curso_id,classe_id,valor_mensalidade,valor_matricula,valor_confirmacao,dia_vencimento)
 VALUES(a,y,NULL,NULL,15000,2500,500,5),(a,y,c,NULL,20000,3000,600,7),(a,y,NULL,l,30000,4000,700,9);
 SELECT id,valor_mensalidade INTO p,v FROM public.financeiro_resolver_preco_v1(a,y,c,l);
 IF v IS DISTINCT FROM 30000 THEN RAISE EXCEPTION 'CLASS_PRECEDENCE'; END IF;
 IF (SELECT valor_mensalidade FROM public.financeiro_resolver_preco_v1(a,y,c,l2)) IS DISTINCT FROM 20000::numeric THEN RAISE EXCEPTION 'COURSE_PRECEDENCE'; END IF;
 IF EXISTS(SELECT 1 FROM public.financeiro_resolver_preco_v1(a,y-1,c,l)) THEN RAISE EXCEPTION 'HISTORICAL_FALLBACK'; END IF;
 IF EXISTS(SELECT 1 FROM public.financeiro_resolver_preco_v1(b,y,c,l)) THEN RAISE EXCEPTION 'CROSS_TENANT_SCOPE'; END IF;
 INSERT INTO public.curso_curriculos(id,escola_id,curso_id,classe_id,ano_letivo_id,version,status) VALUES(cc,a,c,l,sid,1,'draft');
 INSERT INTO public.disciplinas_catalogo(id,escola_id,nome) VALUES(dd,a,'PR586 Matemática');
 INSERT INTO public.curso_matriz(escola_id,curso_id,classe_id,disciplina_id,curso_curriculo_id,ativo,obrigatoria,classificacao,carga_horaria_semanal,entra_no_horario,avaliacao_mode)
 VALUES(a,c,l,dd,cc,true,true,'core',4,true,'inherit_school');
 -- Synthetic fixture: publish the parent with its materialized matrix. All installed constraints remain active.
 UPDATE public.curso_curriculos SET status='published' WHERE id=cc;
 INSERT INTO public.turmas(id,escola_id,curso_id,classe_id,ano_letivo,session_id,ano_letivo_id,nome,turma_codigo,turno,letra,status_validacao,capacidade_maxima)
 VALUES(t,a,c,l,y,sid,sid,'7 A PR586','SSOT586-7-M-A','M','A','ativo',40);
 INSERT INTO public.alunos(id,escola_id,nome,numero_processo,data_nascimento) VALUES(u,a,'PR586 Aluno sintético','SSOT586-001','2012-05-01');
 INSERT INTO public.matriculas(id,escola_id,aluno_id,turma_id,session_id,ano_letivo,status,ativo,data_inicio_financeiro,numero_matricula)
 VALUES(m,a,u,t,sid,y,'ativo',true,d,'586001');
 SELECT count(*) INTO n FROM public.mensalidades WHERE matricula_id=m;
 IF n=0 OR EXISTS(SELECT 1 FROM public.mensalidades WHERE matricula_id=m AND (valor_original IS DISTINCT FROM 30000::numeric OR extract(day from data_vencimento)<>9)) THEN RAISE EXCEPTION 'AUTO_BILL_WRONG_PRICE:%',n; END IF;
 SELECT jsonb_agg(to_jsonb(f) ORDER BY id) INTO before_bills FROM public.mensalidades f WHERE matricula_id=m;
 res:=public.gerar_mensalidades_lote(a,y,extract(month from d)::int,10,t);
 IF res->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'BATCH_FAILED:%',res; END IF;
 IF (SELECT jsonb_agg(to_jsonb(f) ORDER BY id) FROM public.mensalidades f WHERE matricula_id=m) IS DISTINCT FROM before_bills THEN RAISE EXCEPTION 'BATCH_CHANGED_ISSUED_BILLS'; END IF;
 INSERT INTO public.candidaturas(id,escola_id,protocolo_publico,nome_candidato,ano_letivo,curso_id,classe_id,turma_preferencial_id,status,source,dados_candidato)
 VALUES(cand,a,'PR586-ADMISSION','PR586 Candidato sintético',y,c,l,t,'rascunho','walkin',jsonb_build_object('nome_completo','PR586 Candidato sintético','data_nascimento','2012-05-01','genero','M','bi_numero','000000000PR586','telefone','900000586'));
 admission:=public.admissao_finalizar_matricula(a,cand,t,'{"metodo_pagamento":"CASH","parcial":true,"amount":1000}'::jsonb,'pricing-pr586-admission',NULL,false,NULL);
 IF admission->>'ok' IS DISTINCT FROM 'true' OR (admission->>'valor_matricula')::numeric IS DISTINCT FROM 4000::numeric OR admission->>'origem_preco' IS DISTINCT FROM 'classe' THEN RAISE EXCEPTION 'ADMISSION_PRICE_WRONG:%',admission; END IF;
 retry:=public.admissao_finalizar_matricula(a,cand,t,'{"metodo_pagamento":"CASH","parcial":true,"amount":1000}'::jsonb,'pricing-pr586-admission',NULL,false,NULL);
 IF retry IS DISTINCT FROM admission THEN RAISE EXCEPTION 'ADMISSION_RETRY_CHANGED'; END IF;

END $test$;
SET CONSTRAINTS ALL IMMEDIATE;
SELECT 'PASS: class over course, annual isolation, automatic enrollment billing, batch idempotency, admission class fee and retry' result;
