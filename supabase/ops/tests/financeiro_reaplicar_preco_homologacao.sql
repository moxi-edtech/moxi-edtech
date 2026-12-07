-- Execute only in isolated homologation, within a transaction ending in ROLLBACK.
-- Install candidate in the same transaction. For concurrency, a second session
-- holds the canonical advisory key for the fixed QA school/student.
DO $qa$
DECLARE
 sc uuid:='57400000-0000-4000-8000-000000000010'; st uuid:='57400000-0000-4000-8000-000000000001'; yr uuid:=gen_random_uuid(); cr uuid:=gen_random_uuid(); cl uuid:=gen_random_uuid(); cv uuid:=gen_random_uuid(); di uuid:=gen_random_uuid(); tu uuid:=gen_random_uuid(); actor uuid:=gen_random_uuid();
 en uuid:=gen_random_uuid(); st2 uuid:=gen_random_uuid(); en2 uuid:=gen_random_uuid(); st3 uuid:=gen_random_uuid(); en3 uuid:=gen_random_uuid(); pr uuid:=gen_random_uuid();
 enterprise uuid:=gen_random_uuid(); series uuid:=gen_random_uuid(); fiscal_doc uuid:=gen_random_uuid(); fiscal_bill uuid; ids uuid[]; protected_ids uuid[]; expected int; v jsonb; v2 jsonb; before_state jsonb; after_state jsonb; eligible uuid;
BEGIN
 IF EXISTS(SELECT 1 FROM public.escolas WHERE id=sc) THEN RAISE EXCEPTION 'QA school already exists'; END IF;
 INSERT INTO public.escolas(id,nome,slug,login_sigla) VALUES(sc,'QA Repreco Sintetica','qa-repreco-sintetica','QARP');
 INSERT INTO auth.users(id,aud,role,email,raw_app_meta_data,raw_user_meta_data,created_at,updated_at) VALUES(actor,'authenticated','authenticated','qa-repreco-'||actor||'@example.invalid','{}','{}',now(),now());
 INSERT INTO public.escola_users(escola_id,user_id,papel) VALUES(sc,actor,'admin_financeiro');
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated','escola_id',sc)::text,true);
 PERFORM set_config('request.jwt.claim.sub',actor::text,true);
 INSERT INTO public.anos_letivos(id,escola_id,ano,data_inicio,data_fim,ativo) VALUES(yr,sc,2025,'2025-09-01','2026-08-31',true);
 INSERT INTO public.cursos(id,escola_id,codigo,nome) VALUES(cr,sc,'QA8','QA Ensino');
 INSERT INTO public.classes(id,escola_id,nome,numero,curso_id,ano_letivo_id) VALUES(cl,sc,'8.ª Classe',8,cr,yr);
 INSERT INTO public.disciplinas_catalogo(id,escola_id,nome,sigla) VALUES(di,sc,'Matemática QA','MQA');
 INSERT INTO public.curso_curriculos(id,escola_id,curso_id,ano_letivo_id,version,status,classe_id) VALUES(cv,sc,cr,yr,1,'draft',cl);
 INSERT INTO public.curso_matriz(escola_id,curso_id,classe_id,disciplina_id,curso_curriculo_id,carga_horaria,carga_horaria_semanal) VALUES(sc,cr,cl,di,cv,4,4);
 UPDATE public.curso_curriculos SET status='published' WHERE id=cv AND escola_id=sc;
 INSERT INTO public.turmas(id,escola_id,nome,ano_letivo,session_id,ano_letivo_id,curso_id,classe_id,turno,classe_num,letra) VALUES(tu,sc,'QA8-8-M-A',2025,yr,yr,cr,cl,'M',8,'A');
 INSERT INTO public.financeiro_tabelas(id,escola_id,ano_letivo,curso_id,classe_id,session_id,valor_mensalidade) VALUES(pr,sc,2025,cr,cl,yr,4000);
 INSERT INTO public.alunos(id,escola_id,nome) VALUES(st,sc,'Aluno Sintetico QA'),(st2,sc,'Bolsa Parcial QA'),(st3,sc,'Bolsa Integral QA');
 INSERT INTO public.matriculas(id,escola_id,aluno_id,turma_id,session_id,ano_letivo,ativo,status,numero_matricula) VALUES(en,sc,st,tu,yr,2025,true,'ativo','QA-REPRECO-001');
 INSERT INTO public.matriculas(id,escola_id,aluno_id,turma_id,session_id,ano_letivo,ativo,status,numero_matricula,bolsa_parcial_percentagem,bolsa_parcial_periodos) VALUES(en2,sc,st2,tu,yr,2025,true,'ativo','QA-REPRECO-002',25,'[{"inicio":"2025-09-01","percentagem":25}]');
 INSERT INTO public.matriculas(id,escola_id,aluno_id,turma_id,session_id,ano_letivo,ativo,status,numero_matricula,bolsa_integral,bolsa_integral_inicio,bolsa_integral_motivo) VALUES(en3,sc,st3,tu,yr,2025,true,'ativo','QA-REPRECO-003',true,'2026-01-01','Bolsa sintética');
 UPDATE public.mensalidades SET tabela_id=pr,turma_id=tu WHERE escola_id=sc AND matricula_id IN(en,en2,en3);
 SELECT array_agg(id ORDER BY ano_referencia,mes_referencia) INTO ids FROM public.mensalidades WHERE escola_id=sc AND matricula_id=en;
 IF cardinality(ids)<9 OR ids IS NULL THEN RAISE EXCEPTION 'QA missing months'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.mensalidades WHERE matricula_id=en2 AND valor=3000 AND valor_original=4000 AND desconto_aplicado=1000) OR NOT EXISTS(SELECT 1 FROM public.mensalidades WHERE matricula_id=en3) THEN RAISE EXCEPTION 'QA scholarship fixture missing'; END IF;
 INSERT INTO public.pagamentos(escola_id,aluno_id,mensalidade_id,valor_pago,status,metodo,created_by,settled_at,settled_by) VALUES(sc,st,ids[1],4000,'settled','cash',actor,now(),actor),(sc,st,ids[7],4000,'pending','cash',actor,NULL,NULL);
 UPDATE public.mensalidades SET status='pago',valor_pago_total=4000 WHERE id=ids[1] AND escola_id=sc;
 UPDATE public.mensalidades SET status='pago_parcial',valor_pago_total=1000 WHERE id=ids[2] AND escola_id=sc;
 UPDATE public.mensalidades SET valor=3500,valor_previsto=3500,desconto_aplicado=500 WHERE id=ids[3] AND escola_id=sc;
 UPDATE public.mensalidades SET tabela_id=NULL WHERE id=ids[5] AND escola_id=sc;
 INSERT INTO public.documentos_emitidos(escola_id,aluno_id,mensalidade_id,tipo,dados_snapshot,hash_validacao) VALUES(sc,st,ids[4],'recibo','{"synthetic":true}',md5(ids[4]::text));
 INSERT INTO public.finance_payment_intents(escola_id,aluno_id,mensalidade_id,amount,method,dedupe_key) VALUES(sc,st,ids[6],4000,'cash','qa-'||ids[6]::text);
 -- Local proforma awaiting signature: a real fiscal_documentos FK, no AGT or signing.
 fiscal_bill:=ids[cardinality(ids)];
 INSERT INTO public.fiscal_empresas(id,nome,nif) VALUES(enterprise,'QA empresa exclusivamente sintética','999999991');
 INSERT INTO public.fiscal_chaves(empresa_id,key_version,public_key_pem,key_fingerprint,status) VALUES(enterprise,1,'QA synthetic placeholder, not a signing key','qa-fingerprint','pending');
 INSERT INTO public.fiscal_series(id,empresa_id,tipo_documento,prefixo,origem_documento,series_contingency_indicator) VALUES(series,enterprise,'PP','QA-PP','interno','N');
 INSERT INTO public.fiscal_documentos(id,empresa_id,serie_id,tipo_documento,numero,numero_formatado,cliente_nome,invoice_date,total_bruto_aoa,total_impostos_aoa,total_liquido_aoa,hash_control,key_version,status) VALUES(fiscal_doc,enterprise,series,'PP',1,'PP QA-PP/1','Aluno QA',CURRENT_DATE,4000,0,4000,'0',1,'pendente_assinatura');
 UPDATE public.mensalidades SET fiscal_documento_id=fiscal_doc,status_fiscal='pending' WHERE id=fiscal_bill AND escola_id=sc;
 SELECT array_agg(id ORDER BY id) INTO protected_ids FROM public.mensalidades WHERE escola_id=sc AND (id=ANY(ids[1:7]) OR id=fiscal_bill OR matricula_id IN(en2,en3));
 SELECT count(*) INTO expected FROM public.mensalidades WHERE escola_id=sc AND NOT(id=ANY(protected_ids)) AND status='pendente';
 eligible:=ids[8];
 SELECT jsonb_build_object('bills',(SELECT jsonb_agg(to_jsonb(b) ORDER BY b.id) FROM public.mensalidades b WHERE escola_id=sc AND id=ANY(protected_ids)), 'payments',(SELECT jsonb_agg(to_jsonb(p) ORDER BY p.id) FROM public.pagamentos p WHERE escola_id=sc),'docs',(SELECT jsonb_agg(to_jsonb(d) ORDER BY d.id) FROM public.documentos_emitidos d WHERE escola_id=sc),'intents',(SELECT jsonb_agg(to_jsonb(i) ORDER BY i.id) FROM public.finance_payment_intents i WHERE escola_id=sc),'fiscal',(SELECT to_jsonb(d) FROM public.fiscal_documentos d WHERE d.id=fiscal_doc),'enrollments',(SELECT jsonb_agg(to_jsonb(m) ORDER BY m.id) FROM public.matriculas m WHERE escola_id=sc)) INTO before_state;
 v:=public.financeiro_reaplicar_preco_v1(sc,yr,pr,5000,'all');
 IF (v->>'matched')::int<>expected OR expected<1 OR (SELECT valor_mensalidade FROM public.financeiro_tabelas WHERE id=pr)<>4000 THEN RAISE EXCEPTION 'QA preview mismatch expected %: %',expected,v; END IF;
 IF current_setting('klasse.qa.concurrent',true)='on' THEN
   BEGIN
     PERFORM public.financeiro_reaplicar_preco_v1(sc,yr,pr,5000,'all',v->>'token','Motivo sintético de teste');
     RAISE EXCEPTION 'QA concurrent lock ignored';
   EXCEPTION WHEN serialization_failure THEN NULL; END;
   IF (SELECT valor_mensalidade FROM public.financeiro_tabelas WHERE id=pr)<>4000 OR (SELECT valor FROM public.mensalidades WHERE id=eligible)<>4000 THEN RAISE EXCEPTION 'QA concurrent failure mutated price/title'; END IF;
 ELSE
   BEGIN PERFORM public.financeiro_reaplicar_preco_v1(sc,yr,pr,5000,'all','stale','Motivo sintético de teste'); RAISE EXCEPTION 'QA stale token accepted'; EXCEPTION WHEN serialization_failure THEN NULL; END;
   v2:=public.financeiro_reaplicar_preco_v1(sc,yr,pr,5000,'all',v->>'token','Motivo sintético de teste');
   IF (v2->>'updated')::int<>expected OR (SELECT valor FROM public.mensalidades WHERE id=eligible)<>5000 THEN RAISE EXCEPTION 'QA apply inconsistent: % %',v,v2; END IF;
   IF NOT EXISTS(SELECT 1 FROM public.audit_logs WHERE escola_id=sc AND actor_id=actor AND action='PROPINA_REAPLICADA' AND entity_id=pr::text) THEN RAISE EXCEPTION 'QA audit missing'; END IF;
 END IF;
 SELECT jsonb_build_object('bills',(SELECT jsonb_agg(to_jsonb(b) ORDER BY b.id) FROM public.mensalidades b WHERE escola_id=sc AND id=ANY(protected_ids)), 'payments',(SELECT jsonb_agg(to_jsonb(p) ORDER BY p.id) FROM public.pagamentos p WHERE escola_id=sc),'docs',(SELECT jsonb_agg(to_jsonb(d) ORDER BY d.id) FROM public.documentos_emitidos d WHERE escola_id=sc),'intents',(SELECT jsonb_agg(to_jsonb(i) ORDER BY i.id) FROM public.finance_payment_intents i WHERE escola_id=sc),'fiscal',(SELECT to_jsonb(d) FROM public.fiscal_documentos d WHERE d.id=fiscal_doc),'enrollments',(SELECT jsonb_agg(to_jsonb(m) ORDER BY m.id) FROM public.matriculas m WHERE escola_id=sc)) INTO after_state;
 IF before_state IS DISTINCT FROM after_state THEN RAISE EXCEPTION 'QA protected evidence changed'; END IF;
 SET CONSTRAINTS ALL IMMEDIATE;
END $qa$;
