BEGIN;

ALTER TABLE public.financeiro_transacoes_importadas ADD COLUMN IF NOT EXISTS saldo numeric;

-- Compara e grava um extracto numa só transacção, com as permissões de quem importa (RLS).
-- Só a mesma linha do mesmo ficheiro é repetida sem perguntar: o saldo pode voltar ao mesmo
-- valor depois de um débito. Qualquer outra semelhança é devolvida para a escola decidir.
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
      WHERE t.escola_id = p_escola_id AND t.chave_movimento = v_sha || ':' || m.linha
    )
  ), guardados AS (
    SELECT t.id, t.data, t.valor, t.saldo,
      upper(regexp_replace(btrim(coalesce(t.descricao, '')), '\s+', ' ', 'g')) AS d,
      upper(regexp_replace(btrim(coalesce(t.referencia, '')), '\s+', ' ', 'g')) AS r
    FROM public.financeiro_transacoes_importadas t
    CROSS JOIN LATERAL (SELECT upper(regexp_replace(coalesce(t.conta, ''), '[^A-Za-z0-9]', '', 'g')) AS conta) c
    WHERE t.escola_id = p_escola_id
      AND t.banco = v_banco
      AND t.data BETWEEN (SELECT min(data) FROM m) AND (SELECT max(data) FROM m)
      -- As linhas deste ficheiro já foram comparadas pela posição.
      AND (t.chave_movimento IS NULL OR t.chave_movimento NOT LIKE v_sha || ':%')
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
  IF NOT p_gravar OR cardinality(v_novas) = 0 THEN
    RETURN jsonb_build_object('ok', true, 'importados', cardinality(v_novas), 'repetidos', v_total - cardinality(v_novas));
  END IF;

  INSERT INTO public.conciliacao_uploads (id, escola_id, file_name, file_path, file_size_kb, banco, conta, status, uploaded_by, processed_at)
  VALUES (v_import_id, p_escola_id, p_ficheiro->>'nome', p_ficheiro->>'caminho', (p_ficheiro->>'tamanho_kb')::int,
    v_banco, p_ficheiro->>'conta', 'parsed', auth.uid(), now());

  INSERT INTO public.financeiro_transacoes_importadas
    (escola_id, import_id, chave_movimento, data, descricao, referencia, valor, saldo, tipo, banco, conta, status, match_confianca, raw_data)
  SELECT p_escola_id, v_import_id, v_sha || ':' || x.linha, x.data, x.descricao, x.referencia, x.valor, x.saldo,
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

COMMIT;
