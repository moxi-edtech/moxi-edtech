BEGIN;
-- Valor e motivo ficam na própria saída; a auditoria diz só o que aconteceu.
CREATE OR REPLACE FUNCTION public.financeiro_saida_registar(p_escola_id uuid,p_request_id uuid,p_dia date,p_valor numeric,p_motivo text,p_metodo text,p_comprovativo_path text DEFAULT NULL)
RETURNS public.financeiro_saidas LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $$
DECLARE s public.financeiro_saidas%ROWTYPE; v_motivo text:=trim(p_motivo);
BEGIN
 IF NOT public.fecho_diario_has_role(p_escola_id,ARRAY['financeiro','secretaria_financeiro','admin_financeiro','admin','admin_escola','staff_admin']) THEN RAISE EXCEPTION 'not_allowed' USING ERRCODE='42501'; END IF;
 IF p_request_id IS NULL OR p_dia IS NULL OR p_dia>(clock_timestamp() AT TIME ZONE 'Africa/Luanda')::date
  OR p_valor IS NULL OR p_valor<=0 OR p_valor>9999999999.99 OR p_valor<>round(p_valor,2)
  OR v_motivo IS NULL OR length(v_motivo) NOT BETWEEN 3 AND 160
  OR p_metodo IS NULL OR p_metodo NOT IN ('cash','tpa','transfer','mcx')
  OR (p_comprovativo_path IS NOT NULL AND p_comprovativo_path !~ ('^'||p_escola_id::text||'/saidas/[0-9a-f-]{36}[.](pdf|jpg|png|webp)$'))
 THEN RAISE EXCEPTION 'invalid_outflow' USING ERRCODE='22023'; END IF;
 -- O fecho desse dia espera por esta saída, ou esta saída pelo fecho.
 PERFORM pg_advisory_xact_lock_shared(hashtextextended('cash-close:'||p_escola_id::text||':'||p_dia::text,0));
 INSERT INTO public.financeiro_saidas(escola_id,request_id,dia,valor,motivo,metodo,comprovativo_path,criada_por)
 VALUES(p_escola_id,p_request_id,p_dia,p_valor,v_motivo,p_metodo,p_comprovativo_path,auth.uid())
 ON CONFLICT(escola_id,request_id) DO NOTHING RETURNING * INTO s;
 IF NOT FOUND THEN
  SELECT * INTO s FROM public.financeiro_saidas WHERE escola_id=p_escola_id AND request_id=p_request_id;
  IF (s.dia,s.valor,s.motivo,s.metodo,s.criada_por) IS DISTINCT FROM (p_dia,p_valor,v_motivo,p_metodo,auth.uid()) THEN RAISE EXCEPTION 'outflow_conflict' USING ERRCODE='23505'; END IF;
  RETURN s;
 END IF;
 INSERT INTO public.audit_logs(escola_id,actor_id,action,entity,entity_id,portal,details) VALUES(p_escola_id,auth.uid(),'SAIDA_REGISTADA','financeiro_saidas',s.id::text,'financeiro',jsonb_build_object('dia',s.dia,'metodo',s.metodo));
 RETURN s;
END; $$;

CREATE OR REPLACE FUNCTION public.financeiro_saida_anular(p_escola_id uuid,p_saida_id uuid,p_motivo text)
RETURNS public.financeiro_saidas LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $$
DECLARE s public.financeiro_saidas%ROWTYPE;
BEGIN
 IF NOT public.fecho_diario_has_role(p_escola_id,ARRAY['financeiro','secretaria_financeiro','admin_financeiro','admin','admin_escola','staff_admin']) THEN RAISE EXCEPTION 'not_allowed' USING ERRCODE='42501'; END IF;
 IF p_motivo IS NULL OR length(trim(p_motivo)) NOT BETWEEN 3 AND 160 THEN RAISE EXCEPTION 'invalid_reason' USING ERRCODE='22023'; END IF;
 SELECT * INTO s FROM public.financeiro_saidas WHERE escola_id=p_escola_id AND id=p_saida_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'outflow_not_found' USING ERRCODE='P0002'; END IF;
 -- O dia nunca muda, por isso a mesma chave do registo serve aqui.
 PERFORM pg_advisory_xact_lock_shared(hashtextextended('cash-close:'||p_escola_id::text||':'||s.dia::text,0));
 UPDATE public.financeiro_saidas SET anulada_por=auth.uid(),anulada_em=clock_timestamp(),anulada_motivo=trim(p_motivo)
 WHERE escola_id=p_escola_id AND id=p_saida_id AND anulada_em IS NULL RETURNING * INTO s;
 IF NOT FOUND THEN
  SELECT * INTO s FROM public.financeiro_saidas WHERE escola_id=p_escola_id AND id=p_saida_id;
  RETURN s;
 END IF;
 INSERT INTO public.audit_logs(escola_id,actor_id,action,entity,entity_id,portal,details) VALUES(p_escola_id,auth.uid(),'SAIDA_ANULADA','financeiro_saidas',s.id::text,'financeiro',jsonb_build_object('dia',s.dia));
 RETURN s;
END; $$;

-- Quem recebeu em cada pagamento. O dinheiro é uma saída normal: se for anulada, o salário volta a estar por pagar.
CREATE TABLE public.escola_salario_pagamentos (
 saida_id uuid NOT NULL REFERENCES public.financeiro_saidas(id) ON DELETE CASCADE,
 escola_id uuid NOT NULL, funcionario_id uuid NOT NULL,
 mes date NOT NULL CHECK(extract(day FROM mes)=1),
 valor numeric(12,2) NOT NULL CHECK(valor>0),
 horas numeric(6,2) CHECK(horas>0),
 PRIMARY KEY(saida_id,funcionario_id),
 FOREIGN KEY(escola_id,funcionario_id) REFERENCES public.escola_funcionarios(escola_id,id) ON DELETE CASCADE
);
CREATE INDEX escola_salario_pagamentos_mes_idx ON public.escola_salario_pagamentos(escola_id,mes,funcionario_id);
ALTER TABLE public.escola_salario_pagamentos ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.escola_salario_pagamentos FROM PUBLIC,anon,authenticated,service_role;

-- Quem tem salário nesse mês, o que já recebeu e as horas que o ponto dos professores regista.
CREATE FUNCTION public.salarios_do_mes(p_escola_id uuid,p_mes date,p_pagina integer DEFAULT 0)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=''
AS $$
DECLARE v_acesso text:=public.salarios_acesso(p_escola_id); v_fim date; v_res jsonb;
BEGIN
 IF v_acesso IS NULL THEN RAISE EXCEPTION 'not_allowed' USING ERRCODE='42501'; END IF;
 IF p_mes IS NULL OR extract(day FROM p_mes)<>1 OR p_pagina IS NULL OR p_pagina NOT BETWEEN 0 AND 100 THEN RAISE EXCEPTION 'invalid_month' USING ERRCODE='22023'; END IF;
 v_fim:=(p_mes+interval '1 month')::date;
 WITH pagos AS (
  SELECT g.funcionario_id,g.valor,g.horas,s.dia FROM public.escola_salario_pagamentos g JOIN public.financeiro_saidas s ON s.id=g.saida_id AND s.anulada_em IS NULL
  WHERE g.escola_id=p_escola_id AND g.mes=p_mes
 ), pessoas AS (
  SELECT f.id,f.user_id,coalesce(nullif(trim(p.nome),''),f.nome) AS nome,f.funcao,
   (SELECT m.papel FROM public.escola_users m WHERE m.escola_id=p_escola_id AND m.user_id=f.user_id AND m.tenant_type='k12' LIMIT 1) AS papel,
   v.tipo,v.valor,g.valor AS pago,g.horas AS pago_horas,g.dia
  FROM public.escola_funcionarios f LEFT JOIN public.profiles p ON p.user_id=f.user_id LEFT JOIN pagos g ON g.funcionario_id=f.id
  LEFT JOIN LATERAL (SELECT q.tipo,q.valor FROM public.escola_funcionario_salarios q WHERE q.escola_id=p_escola_id AND q.funcionario_id=f.id AND q.substituido_em IS NULL AND q.desde<=p_mes ORDER BY q.desde DESC LIMIT 1) v ON true
  WHERE f.escola_id=p_escola_id AND (g.funcionario_id IS NOT NULL OR (v.tipo IS NOT NULL AND (f.entrada IS NULL OR f.entrada<v_fim) AND (f.saida IS NULL OR f.saida>=p_mes)))
 ), pagina AS (SELECT * FROM pessoas ORDER BY lower(nome),id LIMIT 50 OFFSET p_pagina*50)
 SELECT jsonb_build_object('gere',v_acesso='gere','total',(SELECT count(*) FROM pessoas),
  'linhas',coalesce((SELECT jsonb_agg(jsonb_build_object('id',x.id,'nome',x.nome,'funcao',x.funcao,'papel',x.papel,'tipo',x.tipo,'valor',x.valor,
   'horas',CASE WHEN x.tipo='hora' AND x.pago IS NULL THEN (SELECT round((sum(greatest(extract(epoch FROM a.fim_real-a.inicio_real),0))/3600)::numeric,2)
     FROM public.aulas a JOIN public.professores r ON r.id=a.professor_id AND r.escola_id=p_escola_id
     WHERE a.escola_id=p_escola_id AND r.profile_id=x.user_id AND a.data>=p_mes AND a.data<v_fim) END,
   'pago',CASE WHEN x.pago IS NOT NULL THEN jsonb_build_object('valor',x.pago,'horas',x.pago_horas,'dia',x.dia) END) ORDER BY lower(x.nome),x.id) FROM pagina x),'[]'::jsonb)) INTO v_res;
 RETURN v_res;
END; $$;

-- Um pagamento é uma só saída, pelo total. Cada pessoa recebe uma vez por mês.
CREATE FUNCTION public.salarios_pagar(p_escola_id uuid,p_request_id uuid,p_mes date,p_dia date,p_metodo text,p_linhas jsonb)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $$
DECLARE s public.financeiro_saidas%ROWTYPE; v_fim date; v_total numeric; v_n integer;
BEGIN
 IF public.salarios_acesso(p_escola_id) IS DISTINCT FROM 'gere' THEN RAISE EXCEPTION 'not_allowed' USING ERRCODE='42501'; END IF;
 IF p_request_id IS NULL OR p_mes IS NULL OR extract(day FROM p_mes)<>1 OR p_mes>(clock_timestamp() AT TIME ZONE 'Africa/Luanda')::date
  OR jsonb_typeof(p_linhas) IS DISTINCT FROM 'array' OR jsonb_array_length(p_linhas) NOT BETWEEN 1 AND 500 THEN RAISE EXCEPTION 'invalid_payroll' USING ERRCODE='22023'; END IF;
 v_fim:=(p_mes+interval '1 month')::date;
 SELECT count(DISTINCT l.id),sum(l.valor) INTO v_n,v_total FROM jsonb_to_recordset(p_linhas) AS l(id uuid,valor numeric,horas numeric);
 IF v_n<>jsonb_array_length(p_linhas) OR EXISTS(SELECT 1 FROM jsonb_to_recordset(p_linhas) AS l(id uuid,valor numeric,horas numeric)
  WHERE l.valor IS NULL OR l.valor<=0 OR l.valor>9999999999.99 OR l.valor<>round(l.valor,2) OR l.horas<=0 OR l.horas>744 OR l.horas<>round(l.horas,2))
 THEN RAISE EXCEPTION 'invalid_payroll' USING ERRCODE='22023'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('salarios:'||p_escola_id::text||':'||p_mes::text,0));
 -- Pedido repetido: devolve o mesmo pagamento, nunca paga outra vez.
 SELECT * INTO s FROM public.financeiro_saidas WHERE escola_id=p_escola_id AND request_id=p_request_id;
 IF FOUND THEN
  IF s.anulada_em IS NOT NULL OR s.dia<>p_dia OR s.metodo<>p_metodo OR s.criada_por<>auth.uid()
   OR (SELECT jsonb_agg(jsonb_build_array(g.funcionario_id,g.valor,g.horas) ORDER BY g.funcionario_id) FROM public.escola_salario_pagamentos g WHERE g.saida_id=s.id AND g.mes=p_mes)
    IS DISTINCT FROM (SELECT jsonb_agg(jsonb_build_array(l.id,l.valor::numeric(12,2),l.horas::numeric(6,2)) ORDER BY l.id) FROM jsonb_to_recordset(p_linhas) AS l(id uuid,valor numeric,horas numeric))
  THEN RAISE EXCEPTION 'payroll_conflict' USING ERRCODE='23505'; END IF;
  RETURN s.id;
 END IF;
 IF EXISTS(SELECT 1 FROM public.escola_salario_pagamentos g JOIN public.financeiro_saidas x ON x.id=g.saida_id AND x.anulada_em IS NULL
  JOIN jsonb_to_recordset(p_linhas) AS l(id uuid) ON l.id=g.funcionario_id WHERE g.escola_id=p_escola_id AND g.mes=p_mes) THEN RAISE EXCEPTION 'already_paid' USING ERRCODE='23505'; END IF;
 -- Só quem trabalhava na escola nesse mês e com salário definido; as horas acompanham quem recebe à hora.
 SELECT count(*) INTO v_n FROM jsonb_to_recordset(p_linhas) AS l(id uuid,valor numeric,horas numeric)
  JOIN public.escola_funcionarios f ON f.escola_id=p_escola_id AND f.id=l.id AND (f.entrada IS NULL OR f.entrada<v_fim) AND (f.saida IS NULL OR f.saida>=p_mes)
  JOIN LATERAL (SELECT q.tipo FROM public.escola_funcionario_salarios q WHERE q.escola_id=p_escola_id AND q.funcionario_id=f.id AND q.substituido_em IS NULL AND q.desde<=p_mes ORDER BY q.desde DESC LIMIT 1) v ON (v.tipo='hora')=(l.horas IS NOT NULL);
 IF v_n<>jsonb_array_length(p_linhas) THEN RAISE EXCEPTION 'staff_not_found' USING ERRCODE='P0002'; END IF;
 s:=public.financeiro_saida_registar(p_escola_id,p_request_id,p_dia,v_total,
  'Salários de '||(ARRAY['Janeiro','Fevereiro','Março','Abril','Maio','Junho','Julho','Agosto','Setembro','Outubro','Novembro','Dezembro'])[extract(month FROM p_mes)::integer]||' de '||extract(year FROM p_mes)::text,p_metodo);
 INSERT INTO public.escola_salario_pagamentos(saida_id,escola_id,funcionario_id,mes,valor,horas)
 SELECT s.id,p_escola_id,l.id,p_mes,l.valor,l.horas FROM jsonb_to_recordset(p_linhas) AS l(id uuid,valor numeric,horas numeric);
 RETURN s.id;
END; $$;
REVOKE ALL ON FUNCTION public.salarios_do_mes(uuid,date,integer),public.salarios_pagar(uuid,uuid,date,date,text,jsonb) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.salarios_do_mes(uuid,date,integer),public.salarios_pagar(uuid,uuid,date,date,text,jsonb) TO authenticated;
COMMIT;
