
-- Fixtures run inside the enclosing rollback transaction; no real students or bills.
DO $price$
DECLARE a uuid; sid uuid; y integer; actor uuid; sess uuid:=gen_random_uuid(); c uuid:=gen_random_uuid(); l uuid:=gen_random_uuid(); cc uuid:=gen_random_uuid(); dd uuid:=gen_random_uuid(); t uuid:=gen_random_uuid(); p uuid; j jsonb; 
BEGIN
 SELECT id INTO STRICT a FROM public.escolas WHERE nome='KLASSE Homologação Alfa';
 SELECT id,ano INTO STRICT sid,y FROM public.anos_letivos WHERE escola_id=a AND ativo;
 SELECT user_id INTO STRICT actor FROM public.escola_users WHERE escola_id=a AND papel='admin_financeiro';
 INSERT INTO auth.sessions(id,user_id,created_at,updated_at,not_after) VALUES(sess,actor,now(),now(),now()+interval '10 minutes');
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated','session_id',sess,'escola_id',a)::text,true);
 PERFORM set_config('request.jwt.claim.sub',actor::text,true);
 INSERT INTO public.cursos(id,escola_id,nome,codigo) VALUES(c,a,'Readiness Curso sintético','READY596');
 INSERT INTO public.classes(id,escola_id,curso_id,nome,numero,ano_letivo_id) VALUES(l,a,c,'7ª Classe',7,sid);
 INSERT INTO public.curso_curriculos(id,escola_id,curso_id,classe_id,ano_letivo_id,version,status) VALUES(cc,a,c,l,sid,1,'draft');
 INSERT INTO public.disciplinas_catalogo(id,escola_id,nome) VALUES(dd,a,'Readiness Matemática');
 INSERT INTO public.curso_matriz(escola_id,curso_id,classe_id,disciplina_id,curso_curriculo_id,ativo,obrigatoria,classificacao,carga_horaria_semanal,entra_no_horario,avaliacao_mode) VALUES(a,c,l,dd,cc,true,true,'core',4,true,'inherit_school');
 UPDATE public.curso_curriculos SET status='published' WHERE id=cc;
 INSERT INTO public.turmas(id,escola_id,curso_id,classe_id,ano_letivo,session_id,ano_letivo_id,nome,turma_codigo,turno,letra,status_validacao,capacidade_maxima) VALUES(t,a,c,l,y,sid,sid,'7 A READINESS','READY596-7-M-A','M','A','ativo',40);
 INSERT INTO public.financeiro_tabelas(escola_id,ano_letivo,curso_id,classe_id,valor_mensalidade,valor_matricula,valor_confirmacao,dia_vencimento) VALUES(a,y,c,l,0,0,0,5) RETURNING id INTO p;
 j:=klasse_private.school_operational_readiness_core(a,y);
 IF (j->'metrics'->>'ofertas_preco_zero_revisao')::int<>1 THEN RAISE EXCEPTION 'zero not pending: %',j; END IF;
 UPDATE public.financeiro_tabelas SET propina_zero_confirmada=true WHERE id=p;
 j:=klasse_private.school_operational_readiness_core(a,y);
 IF (j->'metrics'->>'ofertas_preco_zero_revisao')::int<>0 THEN RAISE EXCEPTION 'confirmed zero still pending'; END IF;
 UPDATE public.financeiro_tabelas SET valor_mensalidade=1000 WHERE id=p;
 IF (SELECT propina_zero_confirmada FROM public.financeiro_tabelas WHERE id=p) THEN RAISE EXCEPTION 'stale zero confirmation'; END IF;
 UPDATE public.financeiro_tabelas SET valor_mensalidade=0 WHERE id=p;
 IF (SELECT propina_zero_confirmada FROM public.financeiro_tabelas WHERE id=p) THEN RAISE EXCEPTION 'new zero silently confirmed'; END IF;
 IF EXISTS(SELECT 1 FROM public.mensalidades WHERE escola_id=a) THEN RAISE EXCEPTION 'unexpected billing'; END IF;
 PERFORM set_config('request.jwt.claim.sub','',true); PERFORM set_config('request.jwt.claims','{}',true);
END;$price$;
