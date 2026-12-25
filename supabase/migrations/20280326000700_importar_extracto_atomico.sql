BEGIN;

ALTER TABLE public.financeiro_transacoes_importadas ADD COLUMN IF NOT EXISTS saldo numeric;

-- Linhas que a escola já disse serem repetidas: não se perguntam outra vez.
-- O movimento fica guardado para poder ser recuperado se a resposta foi um engano.
CREATE TABLE public.financeiro_extracto_repetidos (
  escola_id uuid NOT NULL REFERENCES public.escolas(id) ON DELETE CASCADE,
  chave_movimento text NOT NULL,
  ficheiro jsonb NOT NULL,
  movimento jsonb NOT NULL,
  decidido_por uuid NOT NULL DEFAULT auth.uid(),
  decidido_em timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (escola_id, chave_movimento)
);
ALTER TABLE public.financeiro_extracto_repetidos ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.financeiro_extracto_repetidos FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT ON public.financeiro_extracto_repetidos TO authenticated;
CREATE POLICY extracto_repetidos_select ON public.financeiro_extracto_repetidos FOR SELECT TO authenticated USING (
  escola_id = (SELECT public.current_tenant_escola_id())
  AND (SELECT public.user_has_role_in_school(public.current_tenant_escola_id(), ARRAY['secretaria', 'financeiro', 'secretaria_financeiro', 'admin_financeiro', 'admin', 'admin_escola', 'staff_admin']))
);
CREATE POLICY extracto_repetidos_insert ON public.financeiro_extracto_repetidos FOR INSERT TO authenticated WITH CHECK (
  escola_id = (SELECT public.current_tenant_escola_id())
  AND decidido_por = (SELECT auth.uid())
  AND (SELECT public.user_has_role_in_school(public.current_tenant_escola_id(), ARRAY['secretaria', 'financeiro', 'secretaria_financeiro', 'admin_financeiro', 'admin', 'admin_escola', 'staff_admin']))
);
CREATE POLICY klasse_live_session_guard ON public.financeiro_extracto_repetidos AS RESTRICTIVE TO authenticated
USING ((SELECT public.klasse_auth_session_live())) WITH CHECK ((SELECT public.klasse_auth_session_live()));
CREATE POLICY pedagogical_domain_fence ON public.financeiro_extracto_repetidos AS RESTRICTIVE TO authenticated
USING (CASE WHEN (SELECT klasse_private.is_pedagogical_principal()) THEN NOT klasse_private.pedagogical_domain_restricted(escola_id) ELSE true END)
WITH CHECK (CASE WHEN (SELECT klasse_private.is_pedagogical_principal()) THEN NOT klasse_private.pedagogical_domain_restricted(escola_id) ELSE true END);

-- A resposta deixa de valer quando o movimento existe: não há um segundo estado para acertar.
CREATE VIEW public.vw_financeiro_extracto_repetidos WITH (security_invoker = true) AS
SELECT r.escola_id, r.chave_movimento, r.decidido_em,
  r.ficheiro->>'nome' AS ficheiro, r.ficheiro->>'banco' AS banco, r.ficheiro->>'conta' AS conta,
  (r.movimento->>'data')::date AS data, r.movimento->>'descricao' AS descricao, r.movimento->>'referencia' AS referencia,
  (r.movimento->>'valor')::numeric AS valor, (r.movimento->>'saldo')::numeric AS saldo
FROM public.financeiro_extracto_repetidos r
WHERE NOT EXISTS (
  SELECT 1 FROM public.financeiro_transacoes_importadas t
  WHERE t.escola_id = r.escola_id AND t.chave_movimento = r.chave_movimento
);
REVOKE ALL ON public.vw_financeiro_extracto_repetidos FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.vw_financeiro_extracto_repetidos TO authenticated;

-- Compara e grava um extracto numa só transacção, com as permissões de quem importa (RLS).
-- Só a mesma linha do mesmo ficheiro, no mesmo banco e conta, é repetida sem perguntar: o saldo
-- pode voltar ao mesmo valor depois de um débito. Qualquer outra semelhança é devolvida para a escola decidir.
CREATE OR REPLACE FUNCTION public.importar_extracto_bancario(
  p_escola_id uuid,
  p_ficheiro jsonb,
  p_movimentos jsonb,
  p_decisao jsonb DEFAULT NULL,
  p_gravar boolean DEFAULT false
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path TO ''
AS $function$
DECLARE
  v_sha text := p_ficheiro->>'sha256';
  v_banco text := btrim(p_ficheiro->>'banco');
  v_conta text := upper(regexp_replace(coalesce(p_ficheiro->>'conta', ''), '[^A-Za-z0-9]', '', 'g'));
  v_chave text;
  v_total int;
  v_novas int[];
  v_duvidas jsonb;
  v_linhas_duvida int[];
  v_estado text;
  v_confirmadas int[] := '{}';
  v_import_id uuid := gen_random_uuid();
BEGIN
  IF auth.uid() IS NULL
     OR p_escola_id IS DISTINCT FROM public.current_tenant_escola_id()
     OR NOT public.user_has_role_in_school(p_escola_id,
       ARRAY['secretaria', 'financeiro', 'secretaria_financeiro', 'admin_financeiro', 'admin', 'admin_escola', 'staff_admin'])
  THEN
    RAISE EXCEPTION 'AUTH: forbidden' USING ERRCODE = '42501';
  END IF;
  IF coalesce(v_sha, '') !~ '^[0-9a-f]{64}$' OR coalesce(v_banco, '') = ''
     OR jsonb_typeof(p_movimentos) IS DISTINCT FROM 'array' OR jsonb_array_length(p_movimentos) = 0
  THEN
    RAISE EXCEPTION 'DATA: extracto inválido' USING ERRCODE = '22023';
  END IF;

  v_chave := concat_ws(':', v_sha, upper(v_banco), v_conta) || ':';

  -- Uma importação de cada vez por escola: abrange a mesma conta escrita de formas diferentes.
  IF p_gravar THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('extracto-bancario:' || p_escola_id::text, 0));
  END IF;

  WITH m AS (
    SELECT x.linha, x.data, x.valor, x.saldo, x.descricao, x.referencia,
      upper(regexp_replace(btrim(coalesce(x.descricao, '')), '\s+', ' ', 'g')) AS d,
      upper(regexp_replace(btrim(coalesce(x.referencia, '')), '\s+', ' ', 'g')) AS r
    FROM jsonb_to_recordset(p_movimentos) AS x(linha int, data date, valor numeric, saldo numeric, descricao text, referencia text)
  ), restantes AS (
    SELECT m.* FROM m
    WHERE NOT EXISTS (
      SELECT 1 FROM public.financeiro_transacoes_importadas t
      WHERE t.escola_id = p_escola_id AND t.chave_movimento = v_chave || m.linha
    ) AND NOT EXISTS (
      SELECT 1 FROM public.financeiro_extracto_repetidos e
      WHERE e.escola_id = p_escola_id AND e.chave_movimento = v_chave || m.linha
    )
  ), guardados AS (
    SELECT t.id, t.data, t.valor, t.saldo,
      upper(regexp_replace(btrim(coalesce(t.descricao, '')), '\s+', ' ', 'g')) AS d,
      upper(regexp_replace(btrim(coalesce(t.referencia, '')), '\s+', ' ', 'g')) AS r
    FROM public.financeiro_transacoes_importadas t
    CROSS JOIN LATERAL (SELECT upper(regexp_replace(coalesce(t.conta, ''), '[^A-Za-z0-9]', '', 'g')) AS conta) c
    WHERE t.escola_id = p_escola_id
      AND upper(btrim(t.banco)) = upper(v_banco)
      AND t.data BETWEEN (SELECT min(data) FROM m) AND (SELECT max(data) FROM m)
      -- As linhas deste ficheiro, nesta conta, já foram comparadas pela posição.
      AND (t.chave_movimento IS NULL OR NOT starts_with(t.chave_movimento, v_chave))
      AND (v_conta = '' OR c.conta = '' OR strpos(c.conta, v_conta) > 0 OR strpos(v_conta, c.conta) > 0)
  ), grupos AS (
    SELECT data, valor, d, r, count(*) AS n, array_agg(id ORDER BY id) AS ids,
      array_agg(DISTINCT saldo) FILTER (WHERE saldo IS NOT NULL) AS saldos
    FROM guardados GROUP BY data, valor, d, r
  ), comparadas AS (
    SELECT q.*, coalesce(q.saldo = ANY (g.saldos), false) AS saldo_igual, g.n, g.ids,
      row_number() OVER (PARTITION BY q.data, q.valor, q.d, q.r
        ORDER BY coalesce(q.saldo = ANY (g.saldos), false) DESC, q.linha) AS ordem
    FROM restantes q LEFT JOIN grupos g USING (data, valor, d, r)
  )
  SELECT
    (SELECT count(*) FROM m),
    coalesce(array_agg(linha) FILTER (WHERE n IS NULL OR ordem > n), '{}'),
    coalesce(array_agg(linha) FILTER (WHERE ordem <= n), '{}'),
    coalesce(jsonb_agg(jsonb_build_object('linha', linha, 'data', data, 'descricao', descricao, 'referencia', referencia,
      'valor', valor, 'saldo', saldo, 'saldo_igual', saldo_igual) ORDER BY saldo_igual, linha) FILTER (WHERE ordem <= n), '[]'::jsonb),
    md5(coalesce(string_agg(linha || '=' || ids::text, ';' ORDER BY linha) FILTER (WHERE ordem <= n), ''))
  INTO v_total, v_novas, v_linhas_duvida, v_duvidas, v_estado
  FROM comparadas;

  IF cardinality(v_linhas_duvida) > 0 THEN
    -- A resposta só vale para o que a escola viu; se algo mudou, pergunta de novo.
    IF p_decisao->>'estado' IS DISTINCT FROM v_estado OR jsonb_typeof(p_decisao->'novos') IS DISTINCT FROM 'array' THEN
      RETURN jsonb_build_object('ok', false, 'estado', v_estado, 'duvidas', v_duvidas);
    END IF;
    SELECT coalesce(array_agg(DISTINCT n::int), '{}') INTO v_confirmadas FROM jsonb_array_elements_text(p_decisao->'novos') n;
    IF NOT v_confirmadas <@ v_linhas_duvida THEN
      RAISE EXCEPTION 'DATA: escolha inválida' USING ERRCODE = '22023';
    END IF;
  END IF;

  v_novas := v_novas || v_confirmadas;
  IF p_gravar AND cardinality(v_linhas_duvida) > cardinality(v_confirmadas) THEN
    INSERT INTO public.financeiro_extracto_repetidos (escola_id, chave_movimento, ficheiro, movimento)
    SELECT p_escola_id, v_chave || (x->>'linha'), p_ficheiro || jsonb_build_object('banco', v_banco), x
    FROM jsonb_array_elements(p_movimentos) x
    WHERE (x->>'linha')::int = ANY (v_linhas_duvida) AND (x->>'linha')::int <> ALL (v_confirmadas);
    IF cardinality(v_novas) = 0 THEN
      INSERT INTO public.audit_logs (escola_id, actor_id, action, entity, entity_id, portal, details)
      VALUES (p_escola_id, auth.uid(), 'CONCILIACAO_EXTRATO_REPETIDO', 'financeiro_extracto_repetidos', v_sha, 'financeiro',
        jsonb_build_object('filename', p_ficheiro->>'nome', 'banco', v_banco, 'conta', p_ficheiro->>'conta', 'caminho', p_ficheiro->>'caminho',
          'confirmados_como_repetidos', cardinality(v_linhas_duvida)));
    END IF;
  END IF;
  IF NOT p_gravar OR cardinality(v_novas) = 0 THEN
    RETURN jsonb_build_object('ok', true, 'importados', cardinality(v_novas), 'repetidos', v_total - cardinality(v_novas));
  END IF;

  INSERT INTO public.conciliacao_uploads (id, escola_id, file_name, file_path, file_size_kb, banco, conta, status, uploaded_by, processed_at)
  VALUES (v_import_id, p_escola_id, p_ficheiro->>'nome', p_ficheiro->>'caminho', (p_ficheiro->>'tamanho_kb')::int,
    v_banco, p_ficheiro->>'conta', 'parsed', auth.uid(), now());

  INSERT INTO public.financeiro_transacoes_importadas
    (escola_id, import_id, chave_movimento, data, descricao, referencia, valor, saldo, tipo, banco, conta, status, match_confianca, raw_data)
  SELECT p_escola_id, v_import_id, v_chave || x.linha, x.data, x.descricao, x.referencia, x.valor, x.saldo,
    CASE WHEN x.valor > 0 THEN 'credito' ELSE 'debito' END, v_banco, p_ficheiro->>'conta', 'pendente', 0, x.original
  FROM jsonb_to_recordset(p_movimentos) AS x(linha int, data date, valor numeric, saldo numeric, descricao text, referencia text, original jsonb)
  WHERE x.linha = ANY (v_novas);

  INSERT INTO public.audit_logs (escola_id, actor_id, action, entity, entity_id, portal, details)
  VALUES (p_escola_id, auth.uid(), 'CONCILIACAO_EXTRATO_UPLOAD', 'conciliacao_uploads', v_import_id::text, 'financeiro',
    jsonb_build_object('filename', p_ficheiro->>'nome', 'banco', v_banco, 'conta', p_ficheiro->>'conta', 'sha256', v_sha,
      'importados', cardinality(v_novas), 'confirmados_como_novos', to_jsonb(v_confirmadas),
      'confirmados_como_repetidos', cardinality(v_linhas_duvida) - cardinality(v_confirmadas)));

  RETURN jsonb_build_object('ok', true, 'import_id', v_import_id, 'importados', cardinality(v_novas), 'repetidos', v_total - cardinality(v_novas));
END;
$function$;

REVOKE ALL ON FUNCTION public.importar_extracto_bancario(uuid, jsonb, jsonb, jsonb, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.importar_extracto_bancario(uuid, jsonb, jsonb, jsonb, boolean) TO authenticated;

-- Desfaz uma resposta «já existe»: o movimento entra na lista por conciliar. Repetir não duplica.
CREATE OR REPLACE FUNCTION public.recuperar_movimento_repetido(p_escola_id uuid, p_chave text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path TO ''
AS $function$
DECLARE
  r public.financeiro_extracto_repetidos;
  v_import_id uuid := gen_random_uuid();
  v_id uuid;
BEGIN
  IF auth.uid() IS NULL
     OR p_escola_id IS DISTINCT FROM public.current_tenant_escola_id()
     OR NOT public.user_has_role_in_school(p_escola_id, ARRAY['secretaria', 'financeiro', 'secretaria_financeiro', 'admin_financeiro', 'admin', 'admin_escola', 'staff_admin'])
  THEN
    RAISE EXCEPTION 'AUTH: forbidden' USING ERRCODE = '42501';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('extracto-bancario:' || p_escola_id::text, 0));

  SELECT * INTO r FROM public.financeiro_extracto_repetidos WHERE escola_id = p_escola_id AND chave_movimento = p_chave;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'DATA: movimento não encontrado' USING ERRCODE = 'P0002';
  END IF;
  SELECT id INTO v_id FROM public.financeiro_transacoes_importadas WHERE escola_id = p_escola_id AND chave_movimento = p_chave;
  IF FOUND THEN
    RETURN jsonb_build_object('ok', true, 'id', v_id);
  END IF;

  INSERT INTO public.conciliacao_uploads (id, escola_id, file_name, file_path, file_size_kb, banco, conta, status, uploaded_by, processed_at)
  VALUES (v_import_id, p_escola_id, r.ficheiro->>'nome', r.ficheiro->>'caminho', (r.ficheiro->>'tamanho_kb')::int,
    r.ficheiro->>'banco', r.ficheiro->>'conta', 'parsed', auth.uid(), now());
  INSERT INTO public.financeiro_transacoes_importadas
    (escola_id, import_id, chave_movimento, data, descricao, referencia, valor, saldo, tipo, banco, conta, status, match_confianca, raw_data)
  VALUES (p_escola_id, v_import_id, p_chave, (r.movimento->>'data')::date, r.movimento->>'descricao', r.movimento->>'referencia',
    (r.movimento->>'valor')::numeric, (r.movimento->>'saldo')::numeric,
    CASE WHEN (r.movimento->>'valor')::numeric > 0 THEN 'credito' ELSE 'debito' END,
    r.ficheiro->>'banco', r.ficheiro->>'conta', 'pendente', 0, r.movimento->'original')
  RETURNING id INTO v_id;
  INSERT INTO public.audit_logs (escola_id, actor_id, action, entity, entity_id, portal, details)
  VALUES (p_escola_id, auth.uid(), 'CONCILIACAO_EXTRATO_REPETIDO_DESFEITO', 'financeiro_transacoes_importadas', v_id::text, 'financeiro',
    jsonb_build_object('chave', p_chave, 'filename', r.ficheiro->>'nome', 'valor', r.movimento->'valor',
      'decidido_por', r.decidido_por, 'decidido_em', r.decidido_em));
  RETURN jsonb_build_object('ok', true, 'id', v_id);
END;
$function$;

REVOKE ALL ON FUNCTION public.recuperar_movimento_repetido(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.recuperar_movimento_repetido(uuid, text) TO authenticated;

COMMIT;
