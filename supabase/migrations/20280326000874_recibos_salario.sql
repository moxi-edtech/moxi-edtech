BEGIN;
-- Subsídios por dia de trabalho, Segurança Social e números que vão no recibo.
ALTER TABLE public.escola_funcionarios
 ADD COLUMN nif text CHECK(nif ~ '^[0-9A-Z]{5,20}$'), ADD COLUMN inss text CHECK(inss ~ '^[0-9A-Z]{5,20}$'),
 ADD COLUMN desconta_inss boolean NOT NULL DEFAULT false,
 ADD COLUMN alimentacao numeric(8,2) CHECK(alimentacao>0), ADD COLUMN transporte numeric(8,2) CHECK(transporte>0);

-- valor continua a ser o que a pessoa recebeu. O que já foi pago não tinha subsídios nem descontos.
ALTER TABLE public.escola_salario_pagamentos
 ADD COLUMN salario numeric(12,2), ADD COLUMN dias smallint NOT NULL DEFAULT 0 CHECK(dias BETWEEN 0 AND 31),
 ADD COLUMN alimentacao numeric(12,2) NOT NULL DEFAULT 0, ADD COLUMN transporte numeric(12,2) NOT NULL DEFAULT 0,
 ADD COLUMN seguranca_social numeric(12,2) NOT NULL DEFAULT 0, ADD COLUMN imposto numeric(12,2) NOT NULL DEFAULT 0;
UPDATE public.escola_salario_pagamentos SET salario=valor;
ALTER TABLE public.escola_salario_pagamentos ALTER COLUMN salario SET NOT NULL,
 ADD CONSTRAINT escola_salario_pagamentos_contas CHECK(salario>0 AND alimentacao>=0 AND transporte>=0 AND seguranca_social>=0 AND imposto>=0
  AND valor=salario+alimentacao+transporte-seguranca_social-imposto);

-- A conta do salário, num só sítio: 3% de Segurança Social sobre tudo o que a pessoa ganha.
CREATE FUNCTION public.salario_contas(p_salario numeric,p_dias integer,p_alimentacao numeric,p_transporte numeric,p_desconta_inss boolean,p_imposto numeric,
 OUT alimentacao numeric,OUT transporte numeric,OUT seguranca_social numeric,OUT liquido numeric)
LANGUAGE sql IMMUTABLE SET search_path=''
AS $$
 SELECT a,t,ss,p_salario+a+t-ss-p_imposto
 FROM (SELECT p_dias*coalesce(p_alimentacao,0) AS a,p_dias*coalesce(p_transporte,0) AS t) x
 CROSS JOIN LATERAL (SELECT CASE WHEN p_desconta_inss THEN round((p_salario+a+t)*0.03,2) ELSE 0 END AS ss) y;
$$;
REVOKE ALL ON FUNCTION public.salario_contas(numeric,integer,numeric,numeric,boolean,numeric) FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public.funcionarios_salario_listar(p_escola_id uuid,p_pesquisa text DEFAULT '',p_filtro text DEFAULT 'actuais',p_pagina integer DEFAULT 0)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=''
AS $$
DECLARE v_acesso text:=public.salarios_acesso(p_escola_id); v_hoje date:=(clock_timestamp() AT TIME ZONE 'Africa/Luanda')::date;
 v_termo text:=lower(left(trim(coalesce(p_pesquisa,'')),100)); v_res jsonb;
BEGIN
 IF v_acesso IS NULL THEN RAISE EXCEPTION 'not_allowed' USING ERRCODE='42501'; END IF;
 IF p_filtro IS NULL OR p_filtro NOT IN ('actuais','por_definir','sairam') OR p_pagina IS NULL OR p_pagina NOT BETWEEN 0 AND 1000 THEN RAISE EXCEPTION 'invalid_filter' USING ERRCODE='22023'; END IF;
 WITH pessoas AS (
  SELECT f.id,coalesce(f.user_id,m.user_id) AS user_id,coalesce(nullif(trim(p.nome),''),f.nome,'Sem nome') AS nome,f.funcao,m.papel,f.entrada,f.saida,coalesce(f.versao,0) AS versao,f.nif,f.inss,f.desconta_inss,f.alimentacao,f.transporte
  FROM (SELECT * FROM public.escola_funcionarios WHERE escola_id=p_escola_id) f
  FULL JOIN (SELECT user_id,papel FROM public.escola_users WHERE escola_id=p_escola_id AND tenant_type='k12'
   AND papel IN ('admin','admin_escola','staff_admin','admin_financeiro','admin_secretaria','admin_secretario','secretaria','financeiro','secretaria_financeiro','diretor','diretor_pedagogico','professor')) m ON m.user_id=f.user_id
  LEFT JOIN public.profiles p ON p.user_id=coalesce(f.user_id,m.user_id)
  WHERE f.id IS NOT NULL OR p.deleted_at IS NULL
 ), completas AS (
  SELECT x.*,(x.saida IS NOT NULL AND x.saida<v_hoje) AS saiu,s.tipo,s.valor,s.desde,
   EXISTS(SELECT 1 FROM public.escola_funcionario_salarios q WHERE q.escola_id=p_escola_id AND q.funcionario_id=x.id AND q.substituido_em IS NULL) AS tem_salario
  FROM pessoas x LEFT JOIN LATERAL (SELECT q.tipo,q.valor,q.desde FROM public.escola_funcionario_salarios q
   WHERE q.escola_id=p_escola_id AND q.funcionario_id=x.id AND q.substituido_em IS NULL AND q.desde<=v_hoje ORDER BY q.desde DESC LIMIT 1) s ON true
 ), filtradas AS (
  SELECT * FROM completas WHERE (CASE p_filtro WHEN 'sairam' THEN saiu WHEN 'por_definir' THEN NOT saiu AND NOT tem_salario ELSE NOT saiu END)
   AND (v_termo='' OR strpos(lower(nome||' '||coalesce(funcao,'')),v_termo)>0)
 ), pagina AS (SELECT * FROM filtradas ORDER BY lower(nome),user_id,id LIMIT 50 OFFSET p_pagina*50)
 SELECT jsonb_build_object(
  'gere',v_acesso='gere','encontrados',(SELECT count(*) FROM filtradas),
  'pessoas',(SELECT count(*) FROM completas WHERE NOT saiu),
  'porDefinir',(SELECT count(*) FROM completas WHERE NOT saiu AND NOT tem_salario),
  'porHora',(SELECT count(*) FROM completas WHERE NOT saiu AND tipo='hora'),
  'porMes',(SELECT coalesce(sum(valor),0) FROM completas WHERE NOT saiu AND tipo='mes'),
  'linhas',coalesce((SELECT jsonb_agg(jsonb_build_object('id',g.id,'userId',g.user_id,'nome',g.nome,'funcao',g.funcao,'papel',g.papel,'entrada',g.entrada,'saida',g.saida,'versao',g.versao,
   'nif',g.nif,'inss',g.inss,'descontaInss',g.desconta_inss,'alimentacao',g.alimentacao,'transporte',g.transporte,
   'salario',CASE WHEN g.tipo IS NOT NULL THEN jsonb_build_object('tipo',g.tipo,'valor',g.valor,'desde',g.desde) END,
   'historico',coalesce((SELECT jsonb_agg(jsonb_build_object('tipo',h.tipo,'valor',h.valor,'desde',h.desde) ORDER BY h.desde DESC) FROM (
    SELECT q.tipo,q.valor,q.desde FROM public.escola_funcionario_salarios q WHERE q.escola_id=p_escola_id AND q.funcionario_id=g.id AND q.substituido_em IS NULL ORDER BY q.desde DESC LIMIT 12) h),'[]'::jsonb)
  ) ORDER BY lower(g.nome),g.user_id,g.id) FROM pagina g),'[]'::jsonb)) INTO v_res;
 RETURN v_res;
END; $$;

DROP FUNCTION public.funcionario_salario_guardar(uuid,uuid,integer,uuid,text,text,date,date,text,numeric,date,date);
-- O id vem de quem chama: repetir o mesmo pedido não cria uma segunda pessoa.
-- p_corrige é o início do salário que este vem corrigir; sem ele, o anterior vale até p_desde.
CREATE FUNCTION public.funcionario_salario_guardar(p_escola_id uuid,p_id uuid,p_versao integer,p_user_id uuid,p_nome text,p_funcao text,p_entrada date,p_saida date,p_tipo text,p_valor numeric,p_desde date,p_corrige date DEFAULT NULL,p_extra jsonb DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $$
DECLARE f public.escola_funcionarios%ROWTYPE; v_nome text:=nullif(trim(p_nome),''); v_funcao text:=nullif(trim(p_funcao),''); v_tipo text; v_valor numeric; v_muda boolean:=false; v_nova boolean:=false; v_salario boolean:=false;
 x record;
BEGIN
 IF public.salarios_acesso(p_escola_id) IS DISTINCT FROM 'gere' THEN RAISE EXCEPTION 'not_allowed' USING ERRCODE='42501'; END IF;
 IF p_id IS NULL OR p_versao IS NULL OR p_versao<0 OR length(v_funcao) NOT BETWEEN 2 AND 80 OR p_saida<p_entrada
  OR (p_user_id IS NULL AND (v_nome IS NULL OR length(v_nome) NOT BETWEEN 3 AND 160))
  OR (p_valor IS NULL)<>(p_tipo IS NULL) OR (p_valor IS NULL)<>(p_desde IS NULL) OR (p_valor IS NULL AND p_corrige IS NOT NULL)
  OR (p_valor IS NOT NULL AND (p_tipo NOT IN ('mes','hora') OR p_valor<=0 OR p_valor>9999999999.99 OR p_valor<>round(p_valor,2) OR extract(day FROM p_desde)<>1))
 THEN RAISE EXCEPTION 'invalid_staff' USING ERRCODE='22023'; END IF;
 IF p_extra IS NOT NULL THEN
  SELECT nullif(trim(r.nif),'') AS nif,nullif(trim(r.inss),'') AS inss,coalesce(r."descontaInss",false) AS desconta,r.alimentacao,r.transporte INTO x
  FROM jsonb_to_record(p_extra) AS r(nif text,inss text,"descontaInss" boolean,alimentacao numeric,transporte numeric);
  IF x.nif !~ '^[0-9A-Z]{5,20}$' OR x.inss !~ '^[0-9A-Z]{5,20}$' OR x.alimentacao<=0 OR x.alimentacao>999999.99 OR x.alimentacao<>round(x.alimentacao,2)
   OR x.transporte<=0 OR x.transporte>999999.99 OR x.transporte<>round(x.transporte,2) THEN RAISE EXCEPTION 'invalid_staff' USING ERRCODE='22023'; END IF;
 END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('funcionario:'||p_escola_id::text||':'||coalesce(p_user_id,p_id)::text,0));
 IF p_user_id IS NOT NULL THEN
  SELECT * INTO f FROM public.escola_funcionarios WHERE escola_id=p_escola_id AND user_id=p_user_id FOR UPDATE;
 ELSE
  SELECT * INTO f FROM public.escola_funcionarios WHERE escola_id=p_escola_id AND id=p_id FOR UPDATE;
  IF FOUND AND f.user_id IS NOT NULL THEN RAISE EXCEPTION 'invalid_staff' USING ERRCODE='22023'; END IF;
 END IF;
 IF f.id IS NULL THEN
  IF p_versao<>0 THEN RAISE EXCEPTION 'staff_not_found' USING ERRCODE='P0002'; END IF;
  IF p_user_id IS NOT NULL THEN
   SELECT coalesce(nullif(trim(left(p.nome,160)),''),'Sem nome') INTO v_nome FROM public.escola_users m JOIN public.profiles p ON p.user_id=m.user_id AND p.deleted_at IS NULL
   WHERE m.escola_id=p_escola_id AND m.user_id=p_user_id AND m.tenant_type='k12'
    AND m.papel IN ('admin','admin_escola','staff_admin','admin_financeiro','admin_secretaria','admin_secretario','secretaria','financeiro','secretaria_financeiro','diretor','diretor_pedagogico','professor');
   IF NOT FOUND THEN RAISE EXCEPTION 'staff_not_found' USING ERRCODE='P0002'; END IF;
  END IF;
  INSERT INTO public.escola_funcionarios(id,escola_id,user_id,nome,funcao,entrada,saida,criado_por,alterado_por)
  VALUES(p_id,p_escola_id,p_user_id,v_nome,v_funcao,p_entrada,p_saida,auth.uid(),auth.uid()) RETURNING * INTO f;
  v_muda:=true; v_nova:=true;
 ELSE
  v_muda:=(f.nome,f.funcao,f.entrada,f.saida) IS DISTINCT FROM (CASE WHEN p_user_id IS NULL THEN v_nome ELSE f.nome END,v_funcao,p_entrada,p_saida);
 END IF;
 IF p_extra IS NOT NULL THEN v_muda:=v_muda OR (f.nif,f.inss,f.desconta_inss,f.alimentacao,f.transporte) IS DISTINCT FROM (x.nif,x.inss,x.desconta,x.alimentacao,x.transporte); END IF;
 IF p_valor IS NOT NULL THEN
  SELECT tipo,valor INTO v_tipo,v_valor FROM public.escola_funcionario_salarios WHERE escola_id=p_escola_id AND funcionario_id=f.id AND substituido_em IS NULL AND desde<=p_desde ORDER BY desde DESC LIMIT 1;
  v_salario:=(v_tipo,v_valor) IS DISTINCT FROM (p_tipo,p_valor) OR (p_corrige<>p_desde AND EXISTS(
   SELECT 1 FROM public.escola_funcionario_salarios WHERE escola_id=p_escola_id AND funcionario_id=f.id AND substituido_em IS NULL AND desde=p_corrige)) IS TRUE;
 END IF;
 -- Pedido repetido: já está tudo guardado.
 IF NOT v_nova AND f.versao<>p_versao THEN
  IF NOT v_muda AND NOT v_salario THEN RETURN f.id; END IF;
  RAISE EXCEPTION 'staff_conflict' USING ERRCODE='23505';
 END IF;
 IF NOT v_nova AND (v_muda OR v_salario) THEN
  UPDATE public.escola_funcionarios SET nome=CASE WHEN user_id IS NULL THEN v_nome ELSE nome END,funcao=v_funcao,entrada=p_entrada,saida=p_saida,versao=versao+1,alterado_por=auth.uid(),alterado_em=clock_timestamp()
  WHERE escola_id=p_escola_id AND id=f.id;
 END IF;
 -- Sem p_extra, o que já estava na ficha fica como está.
 IF v_muda AND p_extra IS NOT NULL THEN
  UPDATE public.escola_funcionarios SET nif=x.nif,inss=x.inss,desconta_inss=x.desconta,alimentacao=x.alimentacao,transporte=x.transporte WHERE escola_id=p_escola_id AND id=f.id;
 END IF;
 IF v_salario THEN
  UPDATE public.escola_funcionario_salarios SET substituido_em=clock_timestamp() WHERE escola_id=p_escola_id AND funcionario_id=f.id AND substituido_em IS NULL AND desde IN (p_desde,p_corrige);
  INSERT INTO public.escola_funcionario_salarios(escola_id,funcionario_id,tipo,valor,desde,criado_por) VALUES(p_escola_id,f.id,p_tipo,p_valor,p_desde,auth.uid());
  v_muda:=true;
 END IF;
 -- A auditoria diz que mudou, nunca o valor: lê-se fora do Financeiro.
 IF v_muda THEN
  INSERT INTO public.audit_logs(escola_id,actor_id,action,entity,entity_id,portal,details) VALUES(p_escola_id,auth.uid(),'FUNCIONARIO_GUARDADO','escola_funcionarios',f.id::text,'financeiro','{}'::jsonb);
 END IF;
 RETURN f.id;
END; $$;

-- Quem tem salário nesse mês, o que já recebeu e o que se sugere pagar.
CREATE OR REPLACE FUNCTION public.salarios_do_mes(p_escola_id uuid,p_mes date,p_pagina integer DEFAULT 0)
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
   v.tipo,v.valor,g.valor AS pago,g.horas AS pago_horas,g.dia,f.desconta_inss,f.alimentacao,f.transporte,
   greatest(f.entrada,p_mes) AS primeiro,least(f.saida,v_fim-1) AS ultimo
  FROM public.escola_funcionarios f LEFT JOIN public.profiles p ON p.user_id=f.user_id LEFT JOIN pagos g ON g.funcionario_id=f.id
  LEFT JOIN LATERAL (SELECT q.tipo,q.valor FROM public.escola_funcionario_salarios q WHERE q.escola_id=p_escola_id AND q.funcionario_id=f.id AND q.substituido_em IS NULL AND q.desde<=p_mes ORDER BY q.desde DESC LIMIT 1) v ON true
  WHERE f.escola_id=p_escola_id AND (g.funcionario_id IS NOT NULL OR (v.tipo IS NOT NULL AND (f.entrada IS NULL OR f.entrada<v_fim) AND (f.saida IS NULL OR f.saida>=p_mes)))
 ), pagina AS (SELECT * FROM pessoas ORDER BY lower(nome),id LIMIT 50 OFFSET p_pagina*50)
 SELECT jsonb_build_object('gere',v_acesso='gere','total',(SELECT count(*) FROM pessoas),
  'linhas',coalesce((SELECT jsonb_agg(jsonb_build_object('id',x.id,'nome',x.nome,'funcao',x.funcao,'papel',x.papel,'tipo',x.tipo,'valor',x.valor,
   'horas',CASE WHEN x.tipo='hora' AND x.pago IS NULL THEN (SELECT round((sum(greatest(extract(epoch FROM a.fim_real-a.inicio_real),0))/3600)::numeric,2)
     FROM public.aulas a JOIN public.professores r ON r.id=a.professor_id AND r.escola_id=p_escola_id
     WHERE a.escola_id=p_escola_id AND r.profile_id=x.user_id AND a.data>=p_mes AND a.data<v_fim) END,
   'descontaInss',x.desconta_inss,'alimentacao',x.alimentacao,'transporte',x.transporte,
   'dias',(SELECT count(*) FROM generate_series(x.primeiro::timestamp,x.ultimo::timestamp,interval '1 day') d WHERE extract(isodow FROM d)<6),
   -- O último imposto serve de sugestão enquanto a pessoa ganhar o mesmo.
   'anterior',(SELECT jsonb_build_object('ganho',g.salario+g.alimentacao+g.transporte,'imposto',g.imposto) FROM public.escola_salario_pagamentos g JOIN public.financeiro_saidas s ON s.id=g.saida_id AND s.anulada_em IS NULL
     WHERE g.escola_id=p_escola_id AND g.funcionario_id=x.id AND g.mes<p_mes ORDER BY g.mes DESC LIMIT 1),
   'pago',CASE WHEN x.pago IS NOT NULL THEN jsonb_build_object('valor',x.pago,'horas',x.pago_horas,'dia',x.dia) END) ORDER BY lower(x.nome),x.id) FROM pagina x),'[]'::jsonb)) INTO v_res;
 RETURN v_res;
END; $$;

-- Um pagamento é uma só saída, pelo total que as pessoas recebem. Cada pessoa recebe uma vez por mês.
CREATE OR REPLACE FUNCTION public.salarios_pagar(p_escola_id uuid,p_request_id uuid,p_mes date,p_dia date,p_metodo text,p_linhas jsonb)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $$
DECLARE s public.financeiro_saidas%ROWTYPE; v_fim date; v_total numeric; v_n integer;
BEGIN
 IF public.salarios_acesso(p_escola_id) IS DISTINCT FROM 'gere' THEN RAISE EXCEPTION 'not_allowed' USING ERRCODE='42501'; END IF;
 IF p_request_id IS NULL OR p_mes IS NULL OR extract(day FROM p_mes)<>1 OR p_mes>(clock_timestamp() AT TIME ZONE 'Africa/Luanda')::date
  OR jsonb_typeof(p_linhas) IS DISTINCT FROM 'array' OR jsonb_array_length(p_linhas) NOT BETWEEN 1 AND 500 THEN RAISE EXCEPTION 'invalid_payroll' USING ERRCODE='22023'; END IF;
 v_fim:=(p_mes+interval '1 month')::date;
 SELECT count(DISTINCT l.id),sum(l.valor) INTO v_n,v_total FROM jsonb_to_recordset(p_linhas) AS l(id uuid,valor numeric,horas numeric,salario numeric,dias integer,imposto numeric);
 IF v_n<>jsonb_array_length(p_linhas) OR EXISTS(SELECT 1 FROM jsonb_to_recordset(p_linhas) AS l(id uuid,valor numeric,horas numeric,salario numeric,dias integer,imposto numeric)
  WHERE l.valor IS NULL OR l.valor<=0 OR l.valor>9999999999.99 OR l.valor<>round(l.valor,2) OR l.horas<=0 OR l.horas>744 OR l.horas<>round(l.horas,2)
   OR l.salario<=0 OR l.salario>9999999999.99 OR l.salario<>round(l.salario,2) OR l.dias NOT BETWEEN 0 AND 31 OR l.imposto<0 OR l.imposto<>round(l.imposto,2))
 THEN RAISE EXCEPTION 'invalid_payroll' USING ERRCODE='22023'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('salarios:'||p_escola_id::text||':'||p_mes::text,0));
 -- Pedido repetido: devolve o mesmo pagamento, nunca paga outra vez.
 SELECT * INTO s FROM public.financeiro_saidas WHERE escola_id=p_escola_id AND request_id=p_request_id;
 IF FOUND THEN
  IF s.anulada_em IS NOT NULL OR s.dia<>p_dia OR s.metodo<>p_metodo OR s.criada_por<>auth.uid()
   OR (SELECT jsonb_agg(jsonb_build_array(g.funcionario_id,g.valor,g.horas,g.salario,g.dias,g.imposto) ORDER BY g.funcionario_id) FROM public.escola_salario_pagamentos g WHERE g.saida_id=s.id AND g.mes=p_mes)
    IS DISTINCT FROM (SELECT jsonb_agg(jsonb_build_array(l.id,l.valor::numeric(12,2),l.horas::numeric(6,2),coalesce(l.salario,l.valor)::numeric(12,2),coalesce(l.dias,0),coalesce(l.imposto,0)::numeric(12,2)) ORDER BY l.id) FROM jsonb_to_recordset(p_linhas) AS l(id uuid,valor numeric,horas numeric,salario numeric,dias integer,imposto numeric))
  THEN RAISE EXCEPTION 'payroll_conflict' USING ERRCODE='23505'; END IF;
  RETURN s.id;
 END IF;
 IF EXISTS(SELECT 1 FROM public.escola_salario_pagamentos g JOIN public.financeiro_saidas x ON x.id=g.saida_id AND x.anulada_em IS NULL
  JOIN jsonb_to_recordset(p_linhas) AS l(id uuid) ON l.id=g.funcionario_id WHERE g.escola_id=p_escola_id AND g.mes=p_mes) THEN RAISE EXCEPTION 'already_paid' USING ERRCODE='23505'; END IF;
 -- Só quem trabalhava na escola nesse mês e com salário definido; as horas acompanham quem recebe à hora.
 SELECT count(*) INTO v_n FROM jsonb_to_recordset(p_linhas) AS l(id uuid,valor numeric,horas numeric,salario numeric,dias integer,imposto numeric)
  JOIN public.escola_funcionarios f ON f.escola_id=p_escola_id AND f.id=l.id AND (f.entrada IS NULL OR f.entrada<v_fim) AND (f.saida IS NULL OR f.saida>=p_mes)
  JOIN LATERAL (SELECT q.tipo FROM public.escola_funcionario_salarios q WHERE q.escola_id=p_escola_id AND q.funcionario_id=f.id AND q.substituido_em IS NULL AND q.desde<=p_mes ORDER BY q.desde DESC LIMIT 1) v ON (v.tipo='hora')=(l.horas IS NOT NULL);
 IF v_n<>jsonb_array_length(p_linhas) THEN RAISE EXCEPTION 'staff_not_found' USING ERRCODE='P0002'; END IF;
 PERFORM 1 FROM public.escola_funcionarios f WHERE f.escola_id=p_escola_id AND f.id IN (SELECT l.id FROM jsonb_to_recordset(p_linhas) AS l(id uuid)) ORDER BY f.id FOR SHARE;
 -- Os subsídios e a Segurança Social calculam-se aqui. Se o valor enviado não bate certo, a ficha mudou entretanto.
 IF EXISTS(SELECT 1 FROM jsonb_to_recordset(p_linhas) AS l(id uuid,valor numeric,horas numeric,salario numeric,dias integer,imposto numeric) JOIN public.escola_funcionarios f ON f.escola_id=p_escola_id AND f.id=l.id
  CROSS JOIN LATERAL public.salario_contas(coalesce(l.salario,l.valor),coalesce(l.dias,0),f.alimentacao,f.transporte,f.desconta_inss,coalesce(l.imposto,0)) c WHERE c.liquido<>l.valor)
 THEN RAISE EXCEPTION 'payroll_changed' USING ERRCODE='55000'; END IF;
 s:=public.financeiro_saida_registar(p_escola_id,p_request_id,p_dia,v_total,
  'Salários de '||(ARRAY['Janeiro','Fevereiro','Março','Abril','Maio','Junho','Julho','Agosto','Setembro','Outubro','Novembro','Dezembro'])[extract(month FROM p_mes)::integer]||' de '||extract(year FROM p_mes)::text,p_metodo);
 INSERT INTO public.escola_salario_pagamentos(saida_id,escola_id,funcionario_id,mes,valor,horas,salario,dias,alimentacao,transporte,seguranca_social,imposto)
 SELECT s.id,p_escola_id,l.id,p_mes,c.liquido,l.horas,coalesce(l.salario,l.valor),coalesce(l.dias,0),c.alimentacao,c.transporte,c.seguranca_social,coalesce(l.imposto,0)
 FROM jsonb_to_recordset(p_linhas) AS l(id uuid,valor numeric,horas numeric,salario numeric,dias integer,imposto numeric) JOIN public.escola_funcionarios f ON f.escola_id=p_escola_id AND f.id=l.id
  CROSS JOIN LATERAL public.salario_contas(coalesce(l.salario,l.valor),coalesce(l.dias,0),f.alimentacao,f.transporte,f.desconta_inss,coalesce(l.imposto,0)) c;
 RETURN s.id;
END; $$;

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
  SELECT f.id,coalesce(nullif(trim(p.nome),''),f.nome) AS nome,f.funcao,f.nif,f.inss,
   (SELECT m.papel FROM public.escola_users m WHERE m.escola_id=p_escola_id AND m.user_id=f.user_id AND m.tenant_type='k12' LIMIT 1) AS papel,
   g.valor AS pago,g.horas,g.salario,g.dias,g.alimentacao,g.transporte,g.seguranca_social,g.imposto,s.dia,s.metodo,v.tipo,v.valor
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
REVOKE ALL ON FUNCTION public.funcionario_salario_guardar(uuid,uuid,integer,uuid,text,text,date,date,text,numeric,date,date,jsonb),public.salarios_recibos(uuid,date,uuid,integer) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.funcionario_salario_guardar(uuid,uuid,integer,uuid,text,text,date,date,text,numeric,date,date,jsonb),public.salarios_recibos(uuid,date,uuid,integer) TO authenticated;
COMMIT;
