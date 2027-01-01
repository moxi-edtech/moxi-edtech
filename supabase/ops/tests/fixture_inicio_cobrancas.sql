\set ON_ERROR_STOP on
-- Base descartável, com as colunas e as regras de bolsa e de preço instaladas que esta migração usa.
DO $$ BEGIN IF current_database()<>'assist_domain_fixture' THEN RAISE EXCEPTION 'Só numa base descartável'; END IF; END $$;
CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
CREATE SCHEMA auth; CREATE SCHEMA internal;
GRANT USAGE ON SCHEMA auth TO authenticated;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('t.user',true),'')::uuid $$;
CREATE FUNCTION public.current_tenant_escola_id() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('t.escola',true),'')::uuid $$;
CREATE FUNCTION public.klasse_auth_session_live() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT auth.uid() IS NOT NULL $$;
CREATE FUNCTION public.user_has_role_in_school(uuid,text[]) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT current_setting('t.papel',true)=ANY($2) AND $1=public.current_tenant_escola_id() $$;
CREATE TABLE public.escolas(id uuid PRIMARY KEY);
CREATE TABLE public.anos_letivos(id uuid PRIMARY KEY,escola_id uuid,ano integer,ativo boolean,data_inicio date,data_fim date);
CREATE TABLE public.cursos(id uuid PRIMARY KEY,escola_id uuid);
CREATE TABLE public.classes(id uuid PRIMARY KEY,escola_id uuid,curso_id uuid,ano_letivo_id uuid);
CREATE TABLE public.turmas(id uuid PRIMARY KEY,escola_id uuid,ano_letivo integer,session_id uuid,curso_id uuid,classe_id uuid);
CREATE TABLE public.alunos(id uuid PRIMARY KEY,escola_id uuid,deleted_at timestamptz);
CREATE TABLE public.matriculas(id uuid PRIMARY KEY,escola_id uuid,aluno_id uuid,turma_id uuid,ano_letivo integer,ativo boolean DEFAULT true,status text DEFAULT 'ativo',created_at timestamptz DEFAULT now(),
 percentagem_desconto numeric,bolsa_integral boolean DEFAULT false,bolsa_integral_inicio date,bolsa_parcial_periodos jsonb DEFAULT '[]');
CREATE TABLE public.financeiro_tabelas(id uuid PRIMARY KEY,escola_id uuid,ano_letivo integer,session_id uuid,curso_id uuid,classe_id uuid,valor_mensalidade numeric,dia_vencimento integer,propina_zero_confirmada boolean DEFAULT false);
CREATE TABLE public.mensalidades(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),created_at timestamptz DEFAULT now(),aluno_id uuid,valor numeric,data_vencimento date,status text CHECK(status IN('pendente','pago_parcial','pago','isento','cancelado')),
 escola_id uuid,turma_id uuid,ano_letivo text,mes_referencia smallint,ano_referencia integer,valor_previsto numeric,valor_pago_total numeric DEFAULT 0,matricula_id uuid,valor_original numeric,desconto_aplicado numeric,tabela_id uuid,
 status_fiscal text DEFAULT 'pending',fiscal_documento_id uuid,bolsa_isencao_integral boolean DEFAULT false,UNIQUE(escola_id,matricula_id,ano_referencia,mes_referencia));
CREATE TABLE public.pagamentos(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),escola_id uuid,mensalidade_id uuid REFERENCES public.mensalidades(id),status text);
CREATE TABLE public.payment_references(school_id uuid,obligation_id uuid,status text);
CREATE TABLE public.finance_payment_intents(escola_id uuid,mensalidade_id uuid,status text);
CREATE TABLE public.documentos_emitidos(escola_id uuid,mensalidade_id uuid);
CREATE TABLE public.financeiro_reconciliacoes_mensalidades(escola_id uuid,mensalidade_id uuid,problema text);
CREATE TABLE public.audit_logs(escola_id uuid,actor_id uuid,action text,entity text,entity_id text,portal text,details jsonb);
CREATE TABLE public.leituras(n int);
CREATE FUNCTION public.refresh_financeiro_read_models_ano() RETURNS void LANGUAGE sql AS $$ INSERT INTO public.leituras VALUES(1) $$;
-- Uma leitura que falha não pode desfazer o que foi definido.
CREATE FUNCTION public.refresh_mv_financeiro_carteira_alunos() RETURNS void LANGUAGE plpgsql AS $$ BEGIN IF current_setting('t.falhar',true)='sim' THEN RAISE EXCEPTION 'indisponível'; END IF; END $$;
CREATE FUNCTION public.klasse_percentagem_bolsa_parcial(p_periodos jsonb,p_mes date) RETURNS numeric LANGUAGE sql STABLE SET search_path TO 'pg_catalog'
AS $$ SELECT coalesce((SELECT (item->>'percentagem')::numeric FROM jsonb_array_elements(p_periodos) WITH ORDINALITY AS p(item,n) WHERE (item->>'inicio')::date<=date_trunc('month',p_mes)::date ORDER BY n DESC LIMIT 1),0) $$;
CREATE FUNCTION public.financeiro_resolver_preco_v1(p_escola_id uuid,p_ano_letivo integer,p_curso_id uuid,p_classe_id uuid) RETURNS SETOF public.financeiro_tabelas LANGUAGE sql STABLE SET search_path TO 'pg_catalog','public'
AS $$ SELECT f.* FROM public.financeiro_tabelas f WHERE f.escola_id=p_escola_id AND f.ano_letivo=p_ano_letivo AND (f.curso_id=p_curso_id OR f.curso_id IS NULL) AND (f.classe_id=p_classe_id OR f.classe_id IS NULL)
 ORDER BY CASE WHEN f.curso_id IS NOT NULL AND f.classe_id IS NOT NULL THEN 1 WHEN f.classe_id IS NOT NULL THEN 2 WHEN f.curso_id IS NOT NULL THEN 3 ELSE 4 END LIMIT 1 $$;
-- As duas regras de bolsa parcial, como estão instaladas.
CREATE FUNCTION public.klasse_guard_bolsa_parcial_mensalidade() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog','public' AS $$
DECLARE v_periodos jsonb; v_percentagem numeric; v_bruto numeric;
BEGIN
 IF NEW.status NOT IN ('pendente','atrasado') OR coalesce(NEW.valor_pago_total,0)<>0 OR NEW.fiscal_documento_id IS NOT NULL OR coalesce(NEW.status_fiscal,'pending')<>'pending' OR coalesce(NEW.valor_previsto,NEW.valor,0)<=0 THEN RETURN NEW; END IF;
 SELECT m.bolsa_parcial_periodos INTO v_periodos FROM public.matriculas m WHERE m.escola_id=NEW.escola_id AND m.aluno_id=NEW.aluno_id AND m.id=NEW.matricula_id FOR SHARE;
 IF v_periodos IS NULL OR v_periodos='[]'::jsonb THEN RETURN NEW; END IF;
 v_percentagem:=public.klasse_percentagem_bolsa_parcial(v_periodos,NEW.data_vencimento);
 IF v_percentagem=0 THEN RETURN NEW; END IF;
 v_bruto:=coalesce(nullif(NEW.valor_original,0),NEW.valor_previsto,NEW.valor);
 NEW.valor_original:=v_bruto; NEW.valor:=greatest(0.01,round(v_bruto*(1-v_percentagem/100),2)); NEW.valor_previsto:=NEW.valor; NEW.desconto_aplicado:=v_bruto-NEW.valor;
 RETURN NEW;
END $$;
CREATE TRIGGER trg_06_bolsa_parcial_mensalidade BEFORE INSERT ON public.mensalidades FOR EACH ROW EXECUTE FUNCTION public.klasse_guard_bolsa_parcial_mensalidade();
CREATE FUNCTION public.klasse_proteger_repreco_bolsa_parcial() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog','public' AS $$
DECLARE v_periodos jsonb; v_taxa numeric; v_valor numeric;
BEGIN
 IF ROW(NEW.valor,NEW.valor_previsto,NEW.valor_original,NEW.desconto_aplicado) IS NOT DISTINCT FROM ROW(OLD.valor,OLD.valor_previsto,OLD.valor_original,OLD.desconto_aplicado) THEN RETURN NEW; END IF;
 SELECT m.bolsa_parcial_periodos INTO v_periodos FROM public.matriculas m WHERE m.id=OLD.matricula_id;
 IF v_periodos IS NULL OR v_periodos='[]'::jsonb THEN RETURN NEW; END IF;
 IF OLD.status NOT IN ('pendente','atrasado') THEN RAISE EXCEPTION 'BOLSA_REPRECO_TITULO_PROTEGIDO' USING ERRCODE='23514'; END IF;
 v_taxa:=public.klasse_percentagem_bolsa_parcial(v_periodos,NEW.data_vencimento);
 IF v_taxa=0 THEN RETURN NEW; END IF;
 v_valor:=greatest(0.01,round(NEW.valor_original*(1-v_taxa/100),2));
 IF NEW.valor IS DISTINCT FROM v_valor THEN RAISE EXCEPTION 'BOLSA_REPRECO_INCOMPATIVEL' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER trg_07_proteger_repreco_bolsa_parcial BEFORE UPDATE OF valor,valor_previsto,valor_original,desconto_aplicado ON public.mensalidades FOR EACH ROW EXECUTE FUNCTION public.klasse_proteger_repreco_bolsa_parcial();

-- Duas escolas; a primeira com cinco alunos e propinas de Setembro a Julho.
INSERT INTO public.escolas VALUES('20000000-0000-4000-8000-000000000001'),('20000000-0000-4000-8000-000000000002');
INSERT INTO public.anos_letivos VALUES
 ('30000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001',2026,true,'2026-09-01','2027-08-31'),
 ('30000000-0000-4000-8000-000000000000','20000000-0000-4000-8000-000000000001',2025,false,'2025-09-01','2026-07-31'),
 ('30000000-0000-4000-8000-000000000002','20000000-0000-4000-8000-000000000002',2026,true,'2026-09-01','2027-08-31');
INSERT INTO public.cursos VALUES('40000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001');
INSERT INTO public.classes VALUES('50000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','40000000-0000-4000-8000-000000000001',NULL);
INSERT INTO public.turmas VALUES
 ('60000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001',2026,'30000000-0000-4000-8000-000000000001','40000000-0000-4000-8000-000000000001','50000000-0000-4000-8000-000000000001'),
 ('60000000-0000-4000-8000-000000000002','20000000-0000-4000-8000-000000000001',2026,'30000000-0000-4000-8000-000000000001','40000000-0000-4000-8000-000000000001','50000000-0000-4000-8000-000000000001'),
 ('60000000-0000-4000-8000-000000000009','20000000-0000-4000-8000-000000000002',2026,'30000000-0000-4000-8000-000000000002',NULL,NULL);
INSERT INTO public.financeiro_tabelas VALUES('90000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001',2026,'30000000-0000-4000-8000-000000000001','40000000-0000-4000-8000-000000000001','50000000-0000-4000-8000-000000000001',10000,5);
INSERT INTO public.alunos SELECT ('70000000-0000-4000-8000-00000000000'||n)::uuid,(CASE WHEN n=9 THEN '20000000-0000-4000-8000-000000000002' ELSE '20000000-0000-4000-8000-000000000001' END)::uuid FROM unnest(ARRAY[1,2,3,4,5,9]) n;
INSERT INTO public.matriculas(id,escola_id,aluno_id,turma_id,ano_letivo) SELECT ('80000000-0000-4000-8000-00000000000'||right(id::text,1))::uuid,escola_id,id,
 (CASE WHEN right(id::text,1)='9' THEN '60000000-0000-4000-8000-000000000009' ELSE '60000000-0000-4000-8000-000000000001' END)::uuid,2026 FROM public.alunos;
-- Aluno 2: desconto de 20%. Aluno 3: bolsa parcial de 50%.
UPDATE public.matriculas SET percentagem_desconto=20 WHERE id='80000000-0000-4000-8000-000000000002';
UPDATE public.matriculas SET bolsa_parcial_periodos='[{"inicio":"2026-09-01","percentagem":50}]' WHERE id='80000000-0000-4000-8000-000000000003';
CREATE FUNCTION public.gerar(p_matricula uuid,p_mes date) RETURNS void LANGUAGE sql AS $$
 INSERT INTO public.mensalidades(escola_id,aluno_id,matricula_id,turma_id,ano_letivo,ano_referencia,mes_referencia,valor,valor_previsto,valor_original,desconto_aplicado,data_vencimento,status,tabela_id)
 SELECT escola_id,aluno_id,id,turma_id,'2026',extract(year FROM p_mes)::int,extract(month FROM p_mes)::int,v,v,10000,10000-v,p_mes+4,'pendente','90000000-0000-4000-8000-000000000001'
 FROM public.matriculas,LATERAL(SELECT round(10000*(1-coalesce(percentagem_desconto,0)/100),2) v) x WHERE id=p_matricula ON CONFLICT DO NOTHING $$;
SELECT public.gerar(m.id,d::date) FROM public.matriculas m,generate_series('2026-09-01'::date,'2027-07-01','1 month') d;
