BEGIN;
-- Quem trabalha na escola e quanto recebe. Inclui quem não tem conta no KLASSE.
-- Nenhuma tabela é legível directamente: os valores só saem pelas funções abaixo.
CREATE TABLE public.escola_funcionarios (
 id uuid PRIMARY KEY,
 escola_id uuid NOT NULL REFERENCES public.escolas(id) ON DELETE CASCADE,
 user_id uuid,
 nome text NOT NULL CHECK(length(nome) BETWEEN 1 AND 160),
 funcao text CHECK(length(funcao) BETWEEN 2 AND 80),
 entrada date, saida date,
 versao integer NOT NULL DEFAULT 1,
 criado_por uuid NOT NULL, criado_em timestamptz NOT NULL DEFAULT clock_timestamp(),
 alterado_por uuid NOT NULL, alterado_em timestamptz NOT NULL DEFAULT clock_timestamp(),
 CHECK(saida IS NULL OR entrada IS NULL OR saida>=entrada),
 UNIQUE(escola_id,user_id), UNIQUE(escola_id,id)
);
-- Cada alteração é uma linha nova. Uma correcção substitui a linha errada sem a apagar.
CREATE TABLE public.escola_funcionario_salarios (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 escola_id uuid NOT NULL, funcionario_id uuid NOT NULL,
 tipo text NOT NULL CHECK(tipo IN ('mes','hora')),
 valor numeric(12,2) NOT NULL CHECK(valor>0),
 desde date NOT NULL CHECK(extract(day FROM desde)=1),
 criado_por uuid NOT NULL, criado_em timestamptz NOT NULL DEFAULT clock_timestamp(),
 substituido_em timestamptz,
 FOREIGN KEY(escola_id,funcionario_id) REFERENCES public.escola_funcionarios(escola_id,id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX escola_funcionario_salarios_vigente_idx ON public.escola_funcionario_salarios(escola_id,funcionario_id,desde DESC) WHERE substituido_em IS NULL;
ALTER TABLE public.escola_funcionarios ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.escola_funcionario_salarios ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.escola_funcionarios,public.escola_funcionario_salarios FROM PUBLIC,anon,authenticated,service_role;

-- 'gere' = Financeiro e direcção; 'ver' = Director da escola; null = não vê.
-- O perfil antigo «admin» só gere onde a escola não tem outra direcção.
CREATE FUNCTION public.salarios_acesso(p_escola_id uuid)
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path=''
AS $$
 SELECT CASE
  WHEN m.papel IN ('financeiro','secretaria_financeiro','admin_financeiro','admin_escola','staff_admin') THEN 'gere'
  WHEN m.papel='admin' AND NOT EXISTS(SELECT 1 FROM public.escola_users d WHERE d.escola_id=p_escola_id AND d.tenant_type='k12' AND d.papel IN ('admin_financeiro','admin_escola','staff_admin','diretor')) THEN 'gere'
  WHEN m.papel='diretor' THEN 'ver'
 END
 FROM public.escola_users m JOIN public.profiles p ON p.user_id=m.user_id AND p.deleted_at IS NULL
 WHERE m.escola_id=p_escola_id AND m.user_id=auth.uid() AND m.tenant_type='k12' AND coalesce(public.klasse_auth_session_live(),false)
 LIMIT 1;
$$;

CREATE FUNCTION public.funcionarios_salario_listar(p_escola_id uuid,p_pesquisa text DEFAULT '',p_filtro text DEFAULT 'actuais',p_pagina integer DEFAULT 0)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=''
AS $$
DECLARE v_acesso text:=public.salarios_acesso(p_escola_id); v_hoje date:=(clock_timestamp() AT TIME ZONE 'Africa/Luanda')::date;
 v_termo text:=lower(left(trim(coalesce(p_pesquisa,'')),100)); v_res jsonb;
BEGIN
 IF v_acesso IS NULL THEN RAISE EXCEPTION 'not_allowed' USING ERRCODE='42501'; END IF;
 IF p_filtro IS NULL OR p_filtro NOT IN ('actuais','por_definir','sairam') OR p_pagina IS NULL OR p_pagina NOT BETWEEN 0 AND 1000 THEN RAISE EXCEPTION 'invalid_filter' USING ERRCODE='22023'; END IF;
 WITH pessoas AS (
  SELECT f.id,coalesce(f.user_id,m.user_id) AS user_id,coalesce(nullif(trim(p.nome),''),f.nome,'Sem nome') AS nome,f.funcao,m.papel,f.entrada,f.saida,coalesce(f.versao,0) AS versao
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
   'salario',CASE WHEN g.tipo IS NOT NULL THEN jsonb_build_object('tipo',g.tipo,'valor',g.valor,'desde',g.desde) END,
   'historico',coalesce((SELECT jsonb_agg(jsonb_build_object('tipo',h.tipo,'valor',h.valor,'desde',h.desde) ORDER BY h.desde DESC) FROM (
    SELECT q.tipo,q.valor,q.desde FROM public.escola_funcionario_salarios q WHERE q.escola_id=p_escola_id AND q.funcionario_id=g.id AND q.substituido_em IS NULL ORDER BY q.desde DESC LIMIT 12) h),'[]'::jsonb)
  ) ORDER BY lower(g.nome),g.user_id,g.id) FROM pagina g),'[]'::jsonb)) INTO v_res;
 RETURN v_res;
END; $$;

-- O id vem de quem chama: repetir o mesmo pedido não cria uma segunda pessoa.
-- p_corrige é o início do salário que este vem corrigir; sem ele, o anterior vale até p_desde.
CREATE FUNCTION public.funcionario_salario_guardar(p_escola_id uuid,p_id uuid,p_versao integer,p_user_id uuid,p_nome text,p_funcao text,p_entrada date,p_saida date,p_tipo text,p_valor numeric,p_desde date,p_corrige date DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $$
DECLARE f public.escola_funcionarios%ROWTYPE; v_nome text:=nullif(trim(p_nome),''); v_funcao text:=nullif(trim(p_funcao),''); v_tipo text; v_valor numeric; v_muda boolean:=false; v_nova boolean:=false; v_salario boolean:=false;
BEGIN
 IF public.salarios_acesso(p_escola_id) IS DISTINCT FROM 'gere' THEN RAISE EXCEPTION 'not_allowed' USING ERRCODE='42501'; END IF;
 IF p_id IS NULL OR p_versao IS NULL OR p_versao<0 OR length(v_funcao) NOT BETWEEN 2 AND 80 OR p_saida<p_entrada
  OR (p_user_id IS NULL AND (v_nome IS NULL OR length(v_nome) NOT BETWEEN 3 AND 160))
  OR (p_valor IS NULL)<>(p_tipo IS NULL) OR (p_valor IS NULL)<>(p_desde IS NULL) OR (p_valor IS NULL AND p_corrige IS NOT NULL)
  OR (p_valor IS NOT NULL AND (p_tipo NOT IN ('mes','hora') OR p_valor<=0 OR p_valor>9999999999.99 OR p_valor<>round(p_valor,2) OR extract(day FROM p_desde)<>1))
 THEN RAISE EXCEPTION 'invalid_staff' USING ERRCODE='22023'; END IF;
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

REVOKE ALL ON FUNCTION public.salarios_acesso(uuid),public.funcionarios_salario_listar(uuid,text,text,integer),public.funcionario_salario_guardar(uuid,uuid,integer,uuid,text,text,date,date,text,numeric,date,date) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.salarios_acesso(uuid),public.funcionarios_salario_listar(uuid,text,text,integer),public.funcionario_salario_guardar(uuid,uuid,integer,uuid,text,text,date,date,text,numeric,date,date) TO authenticated;
COMMIT;
