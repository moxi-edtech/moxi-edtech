-- Real candidate SQL inserted at marker. Synthetic fixture, no hosted connection.
BEGIN;
SET LOCAL statement_timeout='60s';
CREATE TEMP TABLE qa_scope AS SELECT '10000000-0000-4000-8000-000000000001'::uuid own_school,'10000000-0000-4000-8000-000000000002'::uuid other_school;
CREATE TEMP TABLE qa_actors(label text,uid uuid,sid uuid,expected int);
DO $fixture$
DECLARE p text; u uuid; s uuid; f record; student uuid; other_student uuid; t uuid; mt uuid;
BEGIN
 SELECT * INTO STRICT f FROM qa_scope;
 FOREACH p IN ARRAY ARRAY['admin','staff_admin','financeiro','secretaria','aluno','professor','admin_escola','admin_financeiro','secretaria_financeiro','diretor','formacao_admin','formacao_secretaria','formacao_financeiro','formador','formando','admin_secretaria','admin_secretario','super_admin','global_admin','encarregado','guest','no_membership'] LOOP
   u:=gen_random_uuid(); s:=gen_random_uuid();
   INSERT INTO auth.users VALUES(u,NULL,NULL);
   INSERT INTO auth.sessions(id,user_id) VALUES(s,u);
   INSERT INTO public.profiles(user_id,role,escola_id) VALUES(u,CASE WHEN p IN('super_admin','global_admin','encarregado','guest') THEN p::public.user_role ELSE 'aluno'::public.user_role END,f.own_school);
   IF p NOT IN('super_admin','global_admin','encarregado','guest','no_membership') THEN INSERT INTO public.escola_users(escola_id,user_id,papel) VALUES(f.own_school,u,p); END IF;
   INSERT INTO qa_actors VALUES(p,u,s,CASE WHEN p='aluno' THEN 12 WHEN p IN('admin','staff_admin','financeiro','secretaria','admin_escola','admin_financeiro','secretaria_financeiro','admin_secretaria','admin_secretario','super_admin','global_admin') THEN 6505 ELSE 0 END);
 END LOOP;
 INSERT INTO public.alunos(escola_id,nome,usuario_auth_id) VALUES(f.own_school,'Synthetic owned student',(SELECT uid FROM qa_actors WHERE label='aluno')) RETURNING id INTO student;
 INSERT INTO public.alunos(escola_id,nome) SELECT f.own_school,'Synthetic student '||g FROM generate_series(1,541) g;
 INSERT INTO public.alunos(escola_id,nome) VALUES(f.other_school,'Synthetic other student') RETURNING id INTO other_student;
 INSERT INTO public.mensalidades(escola_id,aluno_id,ano_letivo,status,data_vencimento,valor,valor_previsto,valor_pago_total)
 SELECT f.own_school,a.id,'2026',CASE WHEN g=1 THEN 'pago' WHEN g=2 THEN 'pago_parcial' WHEN g=3 THEN 'cancelado' ELSE 'pendente' END,current_date+g-6,100,100,0 FROM public.alunos a CROSS JOIN generate_series(1,12) g WHERE a.escola_id=f.own_school;
 INSERT INTO public.mensalidades(escola_id,aluno_id,ano_letivo,status,data_vencimento,valor,valor_previsto) VALUES(f.own_school,(SELECT id FROM public.alunos WHERE escola_id=f.own_school AND id<>student LIMIT 1),'2025','pendente',current_date-365,100,100),(f.other_school,other_student,'2026','pendente',current_date+1,100,100);
 INSERT INTO public.turmas(escola_id,ano_letivo,nome) VALUES(f.own_school,2026,'Synthetic class') RETURNING id INTO t;
 INSERT INTO public.matriculas(escola_id,aluno_id,turma_id,status) VALUES(f.own_school,student,t,'ativo') RETURNING id INTO mt;
 INSERT INTO public.notas(escola_id,matricula_id) VALUES(f.own_school,mt);
END $fixture$;
GRANT SELECT ON qa_actors,qa_scope TO authenticated;
CREATE TEMP TABLE qa_results(stage text,label text,own_n bigint,other_n bigint,fee_summary jsonb,academic jsonb);
GRANT SELECT,INSERT ON qa_results TO authenticated;
CREATE FUNCTION pg_temp.capture_results(p_stage text) RETURNS void LANGUAGE plpgsql SECURITY INVOKER AS $capture$
DECLARE a record; f record;
BEGIN
 SELECT * INTO STRICT f FROM qa_scope;
 FOR a IN SELECT * FROM qa_actors LOOP
  PERFORM set_config('request.jwt.claims',jsonb_build_object('role','authenticated','sub',a.uid,'session_id',a.sid,'escola_id',f.own_school)::text,true);
  IF NOT public.klasse_auth_session_live() THEN RAISE EXCEPTION 'Session fixture invalid'; END IF;
  INSERT INTO qa_results SELECT p_stage,a.label,
   (SELECT count(*) FROM public.mensalidades WHERE escola_id=f.own_school),
   (SELECT count(*) FROM public.mensalidades WHERE escola_id=f.other_school),
   (SELECT jsonb_agg(to_jsonb(v) ORDER BY status_operacional) FROM public.vw_mensalidades_operacional_status_ano_ativo v WHERE escola_id=f.own_school),
   (SELECT to_jsonb(v) FROM public.vw_admin_dashboard_counts v WHERE escola_id=f.own_school);
 END LOOP;
END $capture$;
SET LOCAL ROLE authenticated;
SELECT pg_temp.capture_results('before');
RESET ROLE;
-- @INCREMENTAL_MIGRATION@
SET LOCAL ROLE authenticated;
SELECT pg_temp.capture_results('after');
RESET ROLE;
DO $$ BEGIN
 IF (SELECT count(*) FROM qa_results)<>44 THEN RAISE EXCEPTION 'Incomplete role matrix'; END IF;
 IF EXISTS (SELECT 1 FROM qa_results a JOIN qa_results b USING(label) WHERE a.stage='after' AND b.stage='before' AND (a.own_n,a.other_n,a.fee_summary,a.academic) IS DISTINCT FROM (b.own_n,b.other_n,b.fee_summary,b.academic)) THEN RAISE EXCEPTION 'RLS or view parity drift'; END IF;
 IF EXISTS(SELECT 1 FROM qa_results r JOIN qa_actors a USING(label) WHERE r.stage='after' AND (r.own_n<>a.expected OR r.other_n<>CASE WHEN r.label='super_admin' THEN 1 ELSE 0 END)) THEN RAISE EXCEPTION 'Unexpected role scope'; END IF;
 IF NOT EXISTS(SELECT 1 FROM qa_results WHERE stage='after' AND label='secretaria' AND academic->>'alunos_ativos'='1' AND academic->>'turmas_total'='1' AND academic->>'professores_total'='1' AND academic->>'avaliacoes_total'='1' AND (SELECT sum((e->>'total')::int) FROM jsonb_array_elements(fee_summary) e)=6504) THEN RAISE EXCEPTION 'Nonempty indicators or active year incorrect'; END IF;
END $$;
DELETE FROM auth.sessions WHERE id=(SELECT sid FROM qa_actors WHERE label='secretaria');
SELECT set_config('request.jwt.claims',jsonb_build_object('role','authenticated','sub',uid,'session_id',sid,'escola_id',(SELECT own_school FROM qa_scope))::text,true) FROM qa_actors WHERE label='secretaria';
SET LOCAL ROLE authenticated;
DO $$ BEGIN IF EXISTS(SELECT 1 FROM public.mensalidades) THEN RAISE EXCEPTION 'Revoked session reads fees'; END IF; END $$;
RESET ROLE;
ROLLBACK;
SELECT 'PASS: 22-role matrix; 6504 active fees; nonempty academic parity; revoked session; rollback';
