\set ON_ERROR_STOP on
CREATE FUNCTION pg_temp.recusa(q text,estado text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
 BEGIN SET LOCAL ROLE authenticated; EXECUTE q; EXCEPTION WHEN OTHERS THEN
  IF SQLSTATE<>estado THEN RAISE EXCEPTION 'Esperava %, veio % (%): %',estado,SQLSTATE,SQLERRM,q; END IF; RETURN; END;
 RAISE EXCEPTION 'Devia recusar com %: %',estado,q;
END$$;
CREATE FUNCTION pg_temp.previa(sc uuid,y uuid,st uuid,t uuid) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE r jsonb; BEGIN SET LOCAL ROLE authenticated; r:=public.klasse_class_correction_preview_v1(sc,y,st,t); RESET ROLE; RETURN r; END$$;
CREATE FUNCTION pg_temp.aplica(sc uuid,y uuid,st uuid,s uuid,t uuid,rev text) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE r jsonb; BEGIN SET LOCAL ROLE authenticated; r:=public.klasse_class_correction_apply_v1(sc,y,st,s,t,rev,'QA classe errada na matrícula',true); RESET ROLE; RETURN r; END$$;
CREATE FUNCTION pg_temp.bloqueia(sc uuid,y uuid,st uuid,t uuid,q text,desfaz text,codigo text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE r jsonb; BEGIN
 EXECUTE q; r:=pg_temp.previa(sc,y,st,t);
 IF r->'blockers' IS DISTINCT FROM jsonb_build_array(codigo) OR r->>'allow'<>'false' THEN RAISE EXCEPTION 'Bloqueio % não reconhecido: %',codigo,r; END IF;
 EXECUTE desfaz;
 r:=pg_temp.previa(sc,y,st,t); IF r->>'allow'<>'true' THEN RAISE EXCEPTION 'Bloqueio % ficou preso: %',codigo,r; END IF;
END$$;
DO $test$
DECLARE sc uuid:=gen_random_uuid(); y uuid:=gen_random_uuid(); ca uuid:=gen_random_uuid(); cb uuid:=gen_random_uuid(); k10 uuid:=gen_random_uuid(); k11 uuid:=gen_random_uuid(); k11b uuid:=gen_random_uuid();
 src uuid:=gen_random_uuid(); par uuid:=gen_random_uuid(); dst uuid:=gen_random_uuid(); cur uuid:=gen_random_uuid(); irm uuid:=gen_random_uuid(); curr uuid:=gen_random_uuid(); per uuid:=gen_random_uuid(); actor uuid:=gen_random_uuid();
 t uuid; mx uuid; td uuid; td_src uuid; td_dst uuid; disc uuid; a1 uuid; a2 uuid; e uuid; st uuid; al uuid[]:='{}'; en uuid[]:='{}'; al_dst uuid; i int; r jsonb; p jsonb; papel text; antes jsonb; pagas jsonb;
BEGIN
 INSERT INTO public.anos_letivos VALUES(y,sc,2026,true,NULL);
 INSERT INTO public.cursos VALUES(ca,sc,'Económicas'),(cb,sc,'Humanas');
 INSERT INTO public.classes(id,escola_id,numero,nome) VALUES(k10,sc,10,'10.ª'),(k11,sc,11,'11.ª'),(k11b,sc,11,'11.ª');
 INSERT INTO public.turmas(id,escola_id,session_id,ano_letivo_id,ano_letivo,curso_id,classe_id,classe_num,status_validacao,status_fecho,nome) VALUES
  (src,sc,y,y,2026,ca,k11,11,'ativo','ABERTO','11 A'),(par,sc,y,y,2026,ca,k11,11,'ativo','ABERTO','11 B'),(dst,sc,y,y,2026,cb,k10,10,'ativo','ABERTO','10 H'),(irm,sc,y,y,2026,cb,k11b,11,'ativo','ABERTO','11 H');
 INSERT INTO public.curso_curriculos VALUES(curr,sc,y,'published');
 INSERT INTO public.periodos_letivos VALUES(per,sc,y,'TRIMESTRE',1,NULL,current_date-30,current_date+30,now()+interval '1 day');
 INSERT INTO klasse_presence_private.institutional_staff_rollout(school_id,enabled,pedagogical_students_enabled,pedagogical_class_organization_enabled) VALUES(sc,true,true,true);
 INSERT INTO public.financeiro_tabelas(escola_id,ano_letivo,curso_id,classe_id,valor_mensalidade) VALUES(sc,2026,ca,k11,25000),(sc,2026,cb,k10,18000),(sc,2026,cb,k11b,26000);
 INSERT INTO public.escola_users VALUES(sc,actor,'secretaria');
 PERFORM set_config('qa.actor',actor::text,true),set_config('qa.school',sc::text,true),set_config('qa.live','true',true);
 FOREACH t IN ARRAY ARRAY[src,dst,irm] LOOP
  disc:=gen_random_uuid(); mx:=gen_random_uuid(); td:=gen_random_uuid();
  INSERT INTO public.disciplinas_catalogo VALUES(disc,sc,'Matemática');
  INSERT INTO public.curso_matriz(id,escola_id,curso_curriculo_id,curso_id,classe_id,disciplina_id,ativo) SELECT mx,sc,curr,x.curso_id,x.classe_id,disc,true FROM public.turmas x WHERE x.id=t;
  INSERT INTO public.turma_disciplinas(id,escola_id,turma_id,curso_matriz_id,avaliacao_modelo_snapshot,periodos_ativos) VALUES(td,sc,t,mx,'{}',ARRAY[1,2,3]);
  IF t=src THEN td_src:=td; ELSIF t=dst THEN td_dst:=td; END IF;
  IF t<>irm THEN
   INSERT INTO public.avaliacoes(escola_id,turma_disciplina_id,periodo_letivo_id,ano_letivo,trimestre,tipo,peso,nota_max,nome) VALUES(sc,td,per,2026,1,'MAC',1,20,'MAC') RETURNING id INTO a1;
   INSERT INTO public.avaliacoes(escola_id,turma_disciplina_id,periodo_letivo_id,ano_letivo,trimestre,tipo,peso,nota_max,nome) VALUES(sc,td,per,2026,1,'NPT',1,20,'NPT') RETURNING id INTO a2;
   FOR i IN 1..CASE WHEN t=src THEN 7 ELSE 1 END LOOP
    e:=gen_random_uuid(); st:=gen_random_uuid();
    INSERT INTO public.matriculas(id,escola_id,turma_id,session_id,ano_letivo,ativo,status,aluno_id,data_inicio_financeiro) VALUES(e,sc,t,y,2026,true,'ativo',st,'2026-09-01');
    INSERT INTO public.notas(id,escola_id,matricula_id,avaliacao_id,valor) VALUES(gen_random_uuid(),sc,e,a1,8+i),(gen_random_uuid(),sc,e,a2,9+i);
    INSERT INTO public.mensalidades(id,escola_id,matricula_id,aluno_id,status,valor_pago_total,turma_id,valor) VALUES(gen_random_uuid(),sc,e,st,'pago',25000,t,25000),(gen_random_uuid(),sc,e,st,'pendente',0,t,25000);
    IF t=src THEN al:=al||st; en:=en||e; ELSE al_dst:=st; END IF;
   END LOOP;
  END IF;
 END LOOP;
 PERFORM public.concluir_pauta_trimestral(sc,td_src,per); PERFORM public.concluir_pauta_trimestral(sc,td_dst,per);

 -- Uma lista única, com a operação certa para cada turma.
 r:=pg_temp.previa(sc,y,al[1],NULL);
 IF (SELECT jsonb_object_agg(x->>'nome',x->>'kind') FROM jsonb_array_elements(r->'items') x) IS DISTINCT FROM '{"11 A":"current","11 B":"individual","10 H":"correction","11 H":"course_denied"}'::jsonb THEN RAISE EXCEPTION 'Opções secretaria: %',r; END IF;
 UPDATE public.escola_users SET papel='diretor_pedagogico' WHERE user_id=actor;
 r:=pg_temp.previa(sc,NULL,al[1],NULL);
 IF NOT EXISTS(SELECT 1 FROM jsonb_array_elements(r->'items') x WHERE x->>'nome'='11 H' AND x->>'kind'='course') THEN RAISE EXCEPTION 'Opções pedagógico: %',r; END IF;

 -- Prévia: o que muda, sem escrever nada. Uma excepção de prazo da turma não impede.
 INSERT INTO public.excecoes_pauta VALUES(sc,src);
 p:=pg_temp.previa(sc,y,al[1],dst);
 IF p->'summary' IS DISTINCT FROM '{"notes_count":2,"disciplines":["Matemática"],"reports_source":1,"reports_target":1}'::jsonb THEN RAISE EXCEPTION 'Prévia do pedagógico: %',p; END IF;
 UPDATE public.escola_users SET papel='secretaria' WHERE user_id=actor;
 p:=pg_temp.previa(sc,y,al[1],dst);
 IF p->>'allow'<>'true' OR p->'summary' IS DISTINCT FROM '{"notes_count":2,"disciplines":["Matemática"],"reports_source":1,"reports_target":1,"fees_paid":1,"fees_open":1,"fees_review":0,"fee_old":25000,"fee_new":18000}'::jsonb OR p ? 'notes' THEN RAISE EXCEPTION 'Prévia: %',p; END IF;

 -- Bloqueios, cada um reconhecido pelo nome.
 PERFORM pg_temp.bloqueia(sc,y,al[1],dst,format('INSERT INTO public.frequencias VALUES(%L,%L)',sc,en[1]),'DELETE FROM public.frequencias','frequencia');
 PERFORM pg_temp.bloqueia(sc,y,al[1],dst,format('INSERT INTO public.exame_resultados VALUES(%L,%L)',sc,en[1]),'DELETE FROM public.exame_resultados','exames');
 PERFORM pg_temp.bloqueia(sc,y,al[1],dst,format('INSERT INTO public.pautas_oficiais(escola_id,turma_id,status,pdf_path) VALUES(%L,%L,''SUCCESS'',''x'')',sc,dst),'DELETE FROM public.pautas_oficiais','pauta_oficial');
 PERFORM pg_temp.bloqueia(sc,y,al[1],dst,format('INSERT INTO public.documentos_emitidos VALUES(%L,%L,''boletim_trimestral'',jsonb_build_object(''turma_id'',%L::text))',sc,al[1],src),'DELETE FROM public.documentos_emitidos','documento_emitido');
 PERFORM pg_temp.bloqueia(sc,y,al[1],dst,format('INSERT INTO public.pagamentos SELECT %L,%L,id,''pending'' FROM public.mensalidades WHERE matricula_id=%L LIMIT 1',sc,al[1],en[1]),'DELETE FROM public.pagamentos','pagamento_em_curso');
 PERFORM pg_temp.bloqueia(sc,y,al[1],dst,format('UPDATE public.turmas SET capacidade_maxima=1 WHERE id=%L',dst),format('UPDATE public.turmas SET capacidade_maxima=80 WHERE id=%L',dst),'destino_sem_vagas');
 PERFORM pg_temp.bloqueia(sc,y,al[1],dst,'UPDATE public.periodos_letivos SET trava_notas_em=now()-interval ''1 hour''','UPDATE public.periodos_letivos SET trava_notas_em=now()+interval ''1 day''','periodo_fechado');
 PERFORM pg_temp.bloqueia(sc,y,al[1],dst,'UPDATE public.financeiro_tabelas SET escola_id=NULL WHERE valor_mensalidade=18000',format('UPDATE public.financeiro_tabelas SET escola_id=%L WHERE valor_mensalidade=18000',sc),'preco_destino_em_falta');
 PERFORM pg_temp.bloqueia(sc,y,al[1],dst,format('INSERT INTO public.reapreciacao_pedidos VALUES(%L,%L)',sc,en[1]),'DELETE FROM public.reapreciacao_pedidos','processo_academico');
 PERFORM pg_temp.bloqueia(sc,y,al[1],dst,format('UPDATE public.turmas SET status_fecho=''FECHADO'' WHERE id=%L',src),format('UPDATE public.turmas SET status_fecho=''ABERTO'' WHERE id=%L',src),'turma_origem_fechada');

 -- Recusas sem efeitos.
 p:=pg_temp.previa(sc,y,al[1],dst);
 SELECT jsonb_agg(to_jsonb(n) ORDER BY n.id) INTO antes FROM public.notas n WHERE n.escola_id=sc;
 PERFORM pg_temp.recusa(format('SELECT public.klasse_class_correction_apply_v1(%L,%L,%L,%L,%L,%L,''QA sem confirmação'',false)',sc,y,al[1],src,dst,p->>'revision'),'22023');
 PERFORM pg_temp.recusa(format('SELECT public.klasse_class_correction_apply_v1(%L,%L,%L,%L,%L,%L,''curto'',true)',sc,y,al[1],src,dst,p->>'revision'),'22023');
 PERFORM pg_temp.recusa(format('SELECT public.klasse_class_correction_apply_v1(%L,%L,%L,%L,%L,%L,''QA revisão antiga'',true)',sc,y,al[1],src,dst,repeat('0',32)),'PT409');
 UPDATE public.notas SET valor=19 WHERE matricula_id=en[1] AND avaliacao_id=(SELECT id FROM public.avaliacoes WHERE turma_disciplina_id=td_src AND tipo='MAC');
 PERFORM pg_temp.recusa(format('SELECT public.klasse_class_correction_apply_v1(%L,%L,%L,%L,%L,%L,''QA nota mudou entretanto'',true)',sc,y,al[1],src,dst,p->>'revision'),'PT409');
 PERFORM pg_temp.recusa(format('SELECT public.klasse_class_correction_preview_v1(%L,%L,%L,%L)',gen_random_uuid(),y,al[1],dst),'42501');
 PERFORM pg_temp.recusa(format('SELECT public.klasse_class_correction_preview_v1(%L,%L,%L,%L)',sc,y,gen_random_uuid(),dst),'42501');
 PERFORM set_config('qa.denied_turma',dst::text,true);
 PERFORM pg_temp.recusa(format('SELECT public.klasse_class_correction_preview_v1(%L,%L,%L,%L)',sc,y,al[1],dst),'42501');
 PERFORM set_config('qa.denied_turma','',true);
 PERFORM set_config('qa.live','false',true);
 PERFORM pg_temp.recusa(format('SELECT public.klasse_class_correction_preview_v1(%L,%L,%L,%L)',sc,y,al[1],dst),'42501');
 PERFORM set_config('qa.live','true',true);
 FOREACH papel IN ARRAY ARRAY['professor','aluno','financeiro'] LOOP
  UPDATE public.escola_users SET papel=papel_novo FROM (SELECT papel AS papel_novo) z WHERE user_id=actor;
  PERFORM pg_temp.recusa(format('SELECT public.klasse_class_correction_preview_v1(%L,%L,%L,%L)',sc,y,al[1],dst),'42501');
  PERFORM pg_temp.recusa(format('SELECT public.klasse_class_correction_apply_v1(%L,%L,%L,%L,%L,%L,''QA papel sem acesso'',true)',sc,y,al[1],src,dst,p->>'revision'),'42501');
 END LOOP;
 UPDATE public.escola_users SET papel='secretaria' WHERE user_id=actor;
 -- O escritor canónico continua fechado a chamadas directas de quem tem notas.
 INSERT INTO public.reapreciacao_pedidos VALUES(sc,en[1]);
 PERFORM pg_temp.recusa(format('SELECT public.retificar_classe_matricula(%L,%L,''QA chamada directa'',true)',en[1],dst),'P1050');
 DELETE FROM public.reapreciacao_pedidos;
 -- Falha a meio: nada fica para trás.
 p:=pg_temp.previa(sc,y,al[1],dst);
 PERFORM set_config('qa.fail_enrollment',en[1]::text,true);
 PERFORM pg_temp.recusa(format('SELECT public.klasse_class_correction_apply_v1(%L,%L,%L,%L,%L,%L,''QA falha a meio'',true)',sc,y,al[1],src,dst,p->>'revision'),'P0001');
 PERFORM set_config('qa.fail_enrollment','',true);
 IF (SELECT count(*) FROM public.notas WHERE matricula_id=en[1])<>2 OR EXISTS(SELECT 1 FROM internal.course_transfer_reviews_v1 WHERE escola_id=sc) OR EXISTS(SELECT 1 FROM klasse_private.class_organization_nonce_v1)
 THEN RAISE EXCEPTION 'Ficou lixo depois da falha'; END IF;

 -- Correcção.
 SELECT jsonb_agg(to_jsonb(f) ORDER BY f.id) INTO pagas FROM public.mensalidades f WHERE f.escola_id=sc AND f.status='pago';
 r:=pg_temp.aplica(sc,y,al[1],src,dst,p->>'revision');
 IF r-ARRAY['id','matricula_id','target_turma_id'] IS DISTINCT FROM '{"ok":true,"kind":"correction","transferred":1,"notes_archived":2,"reports_checked":1,"reports_reopened":1,"fees_updated":1,"fees_review":0,"replayed":false}'::jsonb THEN RAISE EXCEPTION 'Resultado: %',r; END IF;
 IF (SELECT turma_id FROM public.matriculas WHERE id=en[1])<>dst OR EXISTS(SELECT 1 FROM public.notas WHERE matricula_id=en[1])
  OR (SELECT count(*) FROM public.notas WHERE escola_id=sc)<>14
  OR (SELECT jsonb_agg(to_jsonb(f) ORDER BY f.id) FROM public.mensalidades f WHERE f.escola_id=sc AND f.status='pago') IS DISTINCT FROM pagas
  OR (SELECT valor FROM public.mensalidades WHERE matricula_id=en[1] AND status='pendente')<>18000
  OR (SELECT total_alunos FROM public.pauta_conclusoes WHERE turma_disciplina_id=td_src)<>6 OR EXISTS(SELECT 1 FROM public.pauta_conclusoes WHERE turma_disciplina_id=td_dst)
  OR EXISTS(SELECT 1 FROM klasse_private.class_organization_nonce_v1) OR EXISTS(SELECT 1 FROM public.balcao_pauta_turma_correction_nonce)
  OR (SELECT count(*) FROM public.audit_logs WHERE escola_id=sc AND action='MATRICULA_CORRIGIDA' AND details->>'motivo'='QA classe errada na matrícula')<>1
 THEN RAISE EXCEPTION 'Efeitos incorrectos'; END IF;
 -- Repetir o mesmo pedido devolve o mesmo resultado, sem segunda escrita.
 r:=pg_temp.aplica(sc,y,al[1],src,dst,p->>'revision');
 IF r->>'replayed'<>'true' OR (SELECT count(*) FROM internal.course_transfer_reviews_v1 WHERE escola_id=sc)<>1 THEN RAISE EXCEPTION 'Repetição: %',r; END IF;
 -- As notas arquivadas vêem-se na ficha.
 SET LOCAL ROLE authenticated; r:=public.klasse_class_organization_history_v1(sc,al[1],y); RESET ROLE;
 IF jsonb_array_length(r->'items')<>1 OR (r->'items'->0->>'note_count')::int<>2 OR r->'items'->0->'notes'->0->>'discipline'<>'Matemática' OR NOT (r->'items'->0->'notes')::text LIKE '%"value": 19%' THEN RAISE EXCEPTION 'Histórico: %',r; END IF;

 -- Os quatro perfis dos balcões conseguem corrigir.
 i:=2;
 FOREACH papel IN ARRAY ARRAY['admin_financeiro','diretor','diretor_pedagogico','admin_escola'] LOOP
  DELETE FROM public.escola_users WHERE user_id=actor; INSERT INTO public.escola_users VALUES(sc,actor,papel);
  PERFORM set_config('qa.portal','',true);
  IF papel<>'admin_escola' THEN
   p:=pg_temp.previa(sc,y,al[i],dst); r:=pg_temp.aplica(sc,y,al[i],src,dst,p->>'revision');
   IF r->>'notes_archived'<>'2' THEN RAISE EXCEPTION 'Perfil %: %',papel,r; END IF;
  END IF;
  i:=i+1;
 END LOOP;
 -- Sem notas, mudar de curso na mesma classe também passa pela correcção.
 DELETE FROM public.escola_users WHERE user_id=actor; INSERT INTO public.escola_users VALUES(sc,actor,'secretaria');
 DELETE FROM public.notas WHERE matricula_id=en[6];
 DELETE FROM public.pauta_conclusoes WHERE turma_disciplina_id=td_src;
 r:=pg_temp.previa(sc,y,al[6],NULL);
 IF NOT EXISTS(SELECT 1 FROM jsonb_array_elements(r->'items') x WHERE x->>'nome'='11 H' AND x->>'kind'='correction') THEN RAISE EXCEPTION 'Sem notas: %',r; END IF;
 p:=pg_temp.previa(sc,y,al[6],irm); r:=pg_temp.aplica(sc,y,al[6],src,irm,p->>'revision');
 IF r->>'notes_archived'<>'0' OR (SELECT turma_id FROM public.matriculas WHERE id=en[6])<>irm THEN RAISE EXCEPTION 'Correcção sem notas: %',r; END IF;
 IF has_function_privilege('anon','public.klasse_class_correction_apply_v1(uuid,uuid,uuid,uuid,uuid,text,text,boolean)','EXECUTE') OR has_function_privilege('anon','public.klasse_class_correction_preview_v1(uuid,uuid,uuid,uuid)','EXECUTE')
  OR has_function_privilege('authenticated','internal.class_correction_plan_v1(uuid,uuid,uuid)','EXECUTE') THEN RAISE EXCEPTION 'Permissões'; END IF;
END $test$;
SELECT 'CLASS_CORRECTION_OK' AS result;
