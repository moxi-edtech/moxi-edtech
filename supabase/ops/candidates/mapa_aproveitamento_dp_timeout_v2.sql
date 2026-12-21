-- gerar_mapa_aproveitamento_turma v2: mesmo contrato e mesma autorização
-- exacta, sem o timeout que só atingia o Director Pedagógico.
--
-- Diagnóstico (produção, 2026-12-21 12:04-12:05 UTC): filtros 200, gerar
-- mapa da turma e descarregar mapa estatístico 500; RPC
-- gerar_mapa_aproveitamento_turma 500 após ~8,3s (statement timeout) em
-- todas as chamadas, incluindo uma só turma.
--
-- Causa: o RPC lia public.vw_boletim_por_matricula, cujo predicado chama
-- klasse_private.pedagogical_grade_view_allowed por linha. Para o Director
-- Pedagógico (pedagogical_domain_restricted) essa função resolve a
-- autoridade institucional completa por linha — sessão viva, rotação de
-- palavra-passe, membership, rollout, capacidades — sobre as 26.199 linhas
-- da MV do Colégio Zinga, sem índice por turma. Para admin/secretaria a
-- função devolve true à primeira linha e o mapa abre; para o Pedagógico
-- rebenta o timeout de 8s. O mapa estatístico multiplica: um RPC por turma.
--
-- Correcção: a autorização já é exacta e anterior à leitura neste RPC
-- (sessão viva, tenant, DP via assert_pedagogical_writer_turma com
-- reports.academic sobre a turma/ano, ou papel admin_escola/secretaria/
-- diretor). Depois dessa autorização lê-se internal.mv_boletim_por_matricula
-- directamente, com as mesmas igualdades de consistência da view
-- (escola/matrícula/turma/aluno) e o mesmo filtro de ano do DP. Não é
-- relaxar RLS nem service_role: é não repetir por linha uma autorização
-- já decidida uma vez para a turma inteira. A capacidade que manda passa
-- a ser reports.academic (a da rota e do assert), sem o segundo portão
-- grades.read escondido na view, que devolvia mapa vazio a quem tinha
-- reports.academic sem grades.read.
--
-- Equivalência preservada:
-- * cc_security.allowed_aluno continua a correr para o DP, uma vez por
--   aluno distinto da turma (CTE materializada), não por linha da MV.
--   allowed_turma já corre dentro do assert do DP.
-- * conta_para_media_med, trimestre, ranking por disciplina, colunas,
--   linhas, média, negativas e status: idênticos.
-- * Director Geral ('diretor') passa a ser admitido como admin_escola/
--   secretaria: a rota já o autorizava e o RPC rejeitava-o com 500 —
--   mesmo ecrã, mesma leitura académica.
-- * Índice (escola_id, turma_id, matricula_id) na MV para a leitura por
--   turma do mapa estatístico não varrer a escola inteira por turma.
--
-- Predecessor: corpo exacto de produção 2026-12-21,
-- md5(btrim(prosrc)) = b95b264549326b19f9a485f488bb98cf.
-- Aplicar uma vez, só com ordem expressa; não reaplicar.
BEGIN;
SET LOCAL lock_timeout = '5s';
DO $guard$
BEGIN
  IF (SELECT md5(btrim(prosrc)) FROM pg_proc
      WHERE oid = to_regprocedure('public.gerar_mapa_aproveitamento_turma(uuid,uuid,uuid)'))
     IS DISTINCT FROM 'b95b264549326b19f9a485f488bb98cf'
  OR to_regprocedure('klasse_private.assert_pedagogical_writer_turma(uuid,text,uuid,boolean)') IS NULL
  OR to_regprocedure('cc_security.allowed_aluno(uuid,uuid)') IS NULL
  OR to_regclass('internal.mv_boletim_por_matricula') IS NULL
  THEN RAISE EXCEPTION 'MAPA_APROVEITAMENTO_V2_BASELINE_CHANGED'; END IF;
END $guard$;

CREATE INDEX IF NOT EXISTS ix_mv_boletim_escola_turma_matricula
  ON internal.mv_boletim_por_matricula (escola_id, turma_id, matricula_id);

CREATE OR REPLACE FUNCTION public.gerar_mapa_aproveitamento_turma(p_escola_id uuid, p_turma_id uuid, p_periodo_letivo_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_user_escola_id uuid := public.current_tenant_escola_id();
  v_periodo_numero smallint;
  v_year uuid;
  v_dp boolean;
  v_colunas jsonb;
  v_linhas jsonb;
BEGIN
  IF auth.uid() IS NULL OR NOT coalesce(public.klasse_auth_session_live(),false) THEN RAISE EXCEPTION 'REPORT_FORBIDDEN' USING ERRCODE='42501'; END IF;
  v_dp:=(SELECT klasse_private.is_pedagogical_principal()) AND klasse_private.pedagogical_domain_restricted(p_escola_id);
  IF v_user_escola_id IS NULL OR v_user_escola_id <> p_escola_id THEN
    RAISE EXCEPTION 'AUTH: Acesso negado. Violação de isolamento de Tenant.';
  END IF;

  IF v_dp THEN
    v_year:=klasse_private.assert_pedagogical_writer_turma(p_escola_id,'reports.academic',p_turma_id,false);
  ELSIF NOT public.user_has_role_in_school(p_escola_id, ARRAY['admin_escola', 'secretaria', 'diretor']) THEN
    RAISE EXCEPTION 'AUTH: Permissão insuficiente para gerar mapas estatísticos.';
  END IF;

  IF p_periodo_letivo_id IS NOT NULL THEN
    SELECT pl.numero
    INTO v_periodo_numero
    FROM public.periodos_letivos pl
    WHERE pl.id = p_periodo_letivo_id
      AND pl.escola_id = p_escola_id
      AND (NOT v_dp OR pl.ano_letivo_id=v_year);

    IF v_periodo_numero IS NULL THEN
      RAISE EXCEPTION 'VALIDATION: Período letivo não encontrado para a escola.';
    END IF;
  END IF;

  CREATE TEMP TABLE tmp_base_notas ON COMMIT DROP AS
  WITH turma_matriculas AS MATERIALIZED (
    SELECT m.id AS matricula_id, m.aluno_id, al.numero_processo,
           al.nome_completo AS nome_aluno
    FROM public.matriculas m
    JOIN public.alunos al ON al.id = m.aluno_id AND al.escola_id = m.escola_id
    WHERE m.escola_id = p_escola_id
      AND m.turma_id = p_turma_id
      AND (NOT v_dp OR m.session_id = v_year)
      AND m.status = 'ativo'
      AND (NOT v_dp OR cc_security.allowed_aluno(p_escola_id, m.aluno_id))
  ),
  base_raw AS (
    SELECT
      tm.matricula_id,
      tm.numero_processo,
      tm.nome_aluno,
      vbm.disciplina_id,
      ('d_' || vbm.disciplina_id::text) AS disciplina_key,
      vbm.disciplina_sigla,
      vbm.disciplina_nome,
      vbm.trimestre,
      vbm.nota_final
    FROM turma_matriculas tm
    JOIN internal.mv_boletim_por_matricula vbm
      ON vbm.matricula_id = tm.matricula_id
     AND vbm.escola_id = p_escola_id
     AND vbm.turma_id = p_turma_id
     AND vbm.aluno_id = tm.aluno_id
    WHERE vbm.conta_para_media_med IS TRUE
      AND (v_periodo_numero IS NULL OR vbm.trimestre = v_periodo_numero)
  ),
  base_ranked AS (
    SELECT
      base_raw.*,
      row_number() OVER (
        PARTITION BY base_raw.matricula_id, base_raw.disciplina_id
        ORDER BY base_raw.trimestre DESC NULLS LAST, base_raw.nota_final DESC NULLS LAST
      ) AS rn
    FROM base_raw
  )
  SELECT
    matricula_id,
    numero_processo,
    nome_aluno,
    disciplina_id,
    disciplina_key,
    disciplina_sigla,
    disciplina_nome,
    nota_final
  FROM base_ranked
  WHERE rn = 1;

  SELECT jsonb_agg(
    jsonb_build_object(
      'id', disciplina_id,
      'key', disciplina_key,
      'sigla', COALESCE(NULLIF(TRIM(disciplina_sigla), ''), 'N/A'),
      'nome', disciplina_nome
    )
    ORDER BY disciplina_nome
  )
  INTO v_colunas
  FROM (
    SELECT DISTINCT disciplina_id, disciplina_key, disciplina_sigla, disciplina_nome
    FROM tmp_base_notas
  ) colunas_src;

  SELECT jsonb_agg(
    jsonb_build_object(
      'matricula_id', matricula_id,
      'numero_processo', numero_processo,
      'nome_aluno', nome_aluno,
      'notas', notas_disciplinas,
      'estatisticas', jsonb_build_object(
        'media_geral', media_geral,
        'qtd_negativas', qtd_negativas,
        'status', public.calcular_status_pedagogico(qtd_negativas::int, media_geral, p_escola_id)
      )
    )
    ORDER BY nome_aluno
  )
  INTO v_linhas
  FROM (
    SELECT
      matricula_id,
      numero_processo,
      nome_aluno,
      jsonb_object_agg(disciplina_key, nota_final) AS notas_disciplinas,
      ROUND(AVG(nota_final)::numeric, 1) AS media_geral,
      COUNT(nota_final) FILTER (WHERE nota_final < 10) AS qtd_negativas
    FROM tmp_base_notas
    GROUP BY matricula_id, numero_processo, nome_aluno
  ) linhas_src;

  RETURN jsonb_build_object(
    'colunas', COALESCE(v_colunas, '[]'::jsonb),
    'linhas', COALESCE(v_linhas, '[]'::jsonb)
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.gerar_mapa_aproveitamento_turma(uuid,uuid,uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.gerar_mapa_aproveitamento_turma(uuid,uuid,uuid) TO authenticated, service_role;
COMMIT;
