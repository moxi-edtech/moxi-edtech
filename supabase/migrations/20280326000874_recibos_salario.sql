BEGIN;
-- O que vai no recibo de cada salário pago. Um pagamento anulado deixa de ter recibo.
-- O salário é o que estava definido quando se pagou: corrigi-lo depois não muda o recibo.
CREATE FUNCTION public.salarios_recibos(p_escola_id uuid,p_mes date,p_funcionario_id uuid DEFAULT NULL,p_pagina integer DEFAULT 0)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=''
AS $$
DECLARE v_res jsonb;
BEGIN
 IF public.salarios_acesso(p_escola_id) IS NULL THEN RAISE EXCEPTION 'not_allowed' USING ERRCODE='42501'; END IF;
 IF p_mes IS NULL OR extract(day FROM p_mes)<>1 OR p_pagina IS NULL OR p_pagina NOT BETWEEN 0 AND 100 THEN RAISE EXCEPTION 'invalid_month' USING ERRCODE='22023'; END IF;
 WITH pagos AS (
  SELECT f.id,coalesce(nullif(trim(p.nome),''),f.nome) AS nome,f.funcao,
   (SELECT m.papel FROM public.escola_users m WHERE m.escola_id=p_escola_id AND m.user_id=f.user_id AND m.tenant_type='k12' LIMIT 1) AS papel,
   g.valor AS pago,g.horas,s.dia,s.metodo,v.tipo,v.valor
  FROM public.escola_salario_pagamentos g
  JOIN public.financeiro_saidas s ON s.id=g.saida_id AND s.escola_id=p_escola_id AND s.anulada_em IS NULL
  JOIN public.escola_funcionarios f ON f.escola_id=p_escola_id AND f.id=g.funcionario_id
  LEFT JOIN public.profiles p ON p.user_id=f.user_id
  LEFT JOIN LATERAL (SELECT q.tipo,q.valor FROM public.escola_funcionario_salarios q WHERE q.escola_id=p_escola_id AND q.funcionario_id=f.id
   AND q.criado_em<=s.criada_em AND (q.substituido_em IS NULL OR q.substituido_em>s.criada_em) AND q.desde<=p_mes ORDER BY q.desde DESC LIMIT 1) v ON true
  WHERE g.escola_id=p_escola_id AND g.mes=p_mes AND (p_funcionario_id IS NULL OR g.funcionario_id=p_funcionario_id)
 ), pagina AS (SELECT * FROM pagos ORDER BY lower(nome),id LIMIT 50 OFFSET p_pagina*50)
 SELECT jsonb_build_object('total',(SELECT count(*) FROM pagos),
  'recibos',coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY lower(x.nome),x.id) FROM pagina x),'[]'::jsonb)) INTO v_res;
 RETURN v_res;
END; $$;
REVOKE ALL ON FUNCTION public.salarios_recibos(uuid,date,uuid,integer) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.salarios_recibos(uuid,date,uuid,integer) TO authenticated;
COMMIT;
