-- Run only on an empty synthetic hosted schema after candidate installation, with rollback.
BEGIN;
SET LOCAL statement_timeout='20s';

DO $t$ DECLARE s uuid:='4089c237-b2f8-4317-b2d5-8a9db07284af'; a uuid:='9de986e9-b0e1-4ac6-b9f0-a10d84086dfc'; j uuid:=gen_random_uuid(); y uuid; c uuid:=gen_random_uuid(); f uuid:=gen_random_uuid(); g uuid:=gen_random_uuid(); BEGIN
IF EXISTS(SELECT 1 FROM auth.users WHERE email IS NULL OR email NOT LIKE '%.invalid') OR EXISTS(SELECT 1 FROM public.financeiro_tabelas) THEN RAISE EXCEPTION 'NOT_SYNTHETIC'; END IF;
SELECT id INTO STRICT y FROM public.anos_letivos WHERE escola_id=s AND ano=2026 AND ativo;
INSERT INTO auth.sessions(id,user_id,created_at,updated_at) VALUES(j,a,now(),now());
PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',a,'role','authenticated','session_id',j,'app_metadata',jsonb_build_object('escola_id',s))::text,true);
PERFORM set_config('request.jwt.claim.sub',a::text,true);
INSERT INTO public.cursos(id,escola_id,codigo,course_code,nome,status_aprovacao) VALUES(c,s,'DUE-TEST','DUE-TEST','Curso sintético','aprovado');
INSERT INTO public.financeiro_tabelas(id,escola_id,ano_letivo,session_id,curso_id,valor_mensalidade,valor_matricula,dia_vencimento) VALUES(f,s,2026,y,NULL,15000,2000,10),(g,s,2026,y,c,20000,3000,15);
PERFORM set_config('due.fixture',jsonb_build_object('s',s,'y',y,'c',c,'f',f,'g',g)::text,true);
END $t$;
SET LOCAL ROLE authenticated;
DO $t$ DECLARE f jsonb:=current_setting('due.fixture')::jsonb; s uuid:=(f->>'s')::uuid; y uuid:=(f->>'y')::uuid; r jsonb; expected jsonb; BEGIN
SELECT jsonb_agg(jsonb_build_object('id',id,'updated_at',updated_at)) INTO expected FROM public.financeiro_tabelas WHERE escola_id=s AND ano_letivo=2026;
IF public.get_school_tuition_due_policy(s,y,2026)->>'common_day' IS NOT NULL THEN RAISE EXCEPTION 'UNEXPECTED_POLICY'; END IF;
r:=public.set_school_tuition_due_policy(s,y,2026,12,NULL,expected);
IF r->>'changed_rules'<>'2' OR EXISTS(SELECT 1 FROM public.financeiro_tabelas WHERE escola_id=s AND dia_vencimento<>12) THEN RAISE EXCEPTION 'COMMON_DUE_FAILED %',r; END IF;
IF (SELECT sum(valor_mensalidade) FROM public.financeiro_tabelas WHERE escola_id=s)<>35000 OR (SELECT sum(valor_matricula) FROM public.financeiro_tabelas WHERE escola_id=s)<>5000 THEN RAISE EXCEPTION 'PRICE_CHANGED'; END IF;
BEGIN UPDATE public.financeiro_tabelas SET dia_vencimento=20 WHERE id=(f->>'f')::uuid; RAISE EXCEPTION 'CONFLICT_NOT_DENIED'; EXCEPTION WHEN serialization_failure THEN NULL; END;
BEGIN PERFORM public.set_school_tuition_due_policy(s,y,2026,30,12,expected); RAISE EXCEPTION 'UNSUPPORTED_DAY_ACCEPTED'; EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
BEGIN PERFORM public.set_school_tuition_due_policy(s,y,2026,20,NULL,expected); RAISE EXCEPTION 'STALE_NOT_DENIED'; EXCEPTION WHEN serialization_failure THEN NULL; END;
BEGIN PERFORM public.get_school_tuition_due_policy('bc4c3a28-d60d-43e7-b8f7-24604fe3dfce',y,2026); RAISE EXCEPTION 'TENANT_BREACH'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
-- A newly created class rule inherits the common date without changing amounts.
INSERT INTO public.classes(id,escola_id,nome,numero,curso_id,ano_letivo_id)
 VALUES('f0000000-0000-4000-8000-000000000012',s,'12.ª classe',12,(f->>'c')::uuid,y);
INSERT INTO public.financeiro_tabelas(escola_id,ano_letivo,session_id,curso_id,classe_id,valor_mensalidade,valor_matricula,dia_vencimento)
 VALUES(s,2026,y,(f->>'c')::uuid,'f0000000-0000-4000-8000-000000000012',25000,0,NULL);
IF NOT EXISTS(SELECT 1 FROM public.financeiro_tabelas WHERE escola_id=s AND classe_id='f0000000-0000-4000-8000-000000000012' AND dia_vencimento=12 AND valor_mensalidade=25000) THEN RAISE EXCEPTION 'NEW_RULE_NOT_INHERITED'; END IF;
SELECT jsonb_agg(jsonb_build_object('id',id,'updated_at',updated_at)) INTO expected FROM public.financeiro_tabelas WHERE escola_id=s AND ano_letivo=2026;
PERFORM public.set_school_tuition_due_policy(s,y,2026,NULL,12,expected);
UPDATE public.financeiro_tabelas SET dia_vencimento=20 WHERE id=(f->>'f')::uuid;
IF NOT EXISTS(SELECT 1 FROM public.financeiro_tabelas WHERE id=(f->>'f')::uuid AND dia_vencimento=20) THEN RAISE EXCEPTION 'SPECIFIC_DUE_FAILED'; END IF;
END $t$;
RESET ROLE;
SELECT 'common_due_atomic_rollback_pass' AS result;

ROLLBACK;
