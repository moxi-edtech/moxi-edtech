-- CANDIDATE ONLY: after professional grade writer. No new public RPC.
BEGIN;
CREATE OR REPLACE FUNCTION public.aplicar_virada_importacao(p_importacao_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_importacao public.virada_importacoes%ROWTYPE;
  v_linha public.virada_importacao_linhas%ROWTYPE;
  v_user_id uuid := auth.uid();
  v_avaliacao_id uuid;
  v_nota numeric(6,2);
  v_nota_max numeric(6,2);
  v_model_type text;
  v_snapshot_type text;
  v_resultado text;
  v_status_matricula text;
  v_matricula_orig public.matriculas%ROWTYPE;
  v_hist public.historico_anos%ROWTYPE;
  v_resultado_academico text;
  v_notas integer := 0;
  v_resultados integer := 0;
  v_linhas integer := 0;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'AUTH: utilizador não autenticado';
  END IF;

  SELECT * INTO v_importacao
  FROM public.virada_importacoes
  WHERE id = p_importacao_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'DATA: lote não encontrado';
  END IF;

  IF v_importacao.escola_id IS DISTINCT FROM public.current_tenant_escola_id() THEN
    RAISE EXCEPTION 'AUTH: lote fora do tenant atual';
  END IF;

  IF NOT public.user_has_role_in_school(
    v_importacao.escola_id,
    ARRAY['admin','admin_escola','staff_admin','admin_financeiro','diretor','super_admin']::text[]
  ) THEN
    RAISE EXCEPTION 'AUTH: perfil sem permissão para aplicar resultados';
  END IF;

  IF v_importacao.status = 'APLICADO' THEN
    RETURN jsonb_build_object('id', v_importacao.id, 'status', 'APLICADO', 'reused', true);
  END IF;

  IF v_importacao.status <> 'APROVADO' THEN
    RAISE EXCEPTION 'DATA: apenas lotes APROVADOS podem ser aplicados';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.virada_importacao_linhas vil
    WHERE vil.importacao_id = v_importacao.id
      AND vil.status <> 'VALIDA'
  ) THEN
    RAISE EXCEPTION 'DATA: lote contém linhas não válidas';
  END IF;

  FOR v_linha IN
    SELECT *
    FROM public.virada_importacao_linhas
    WHERE importacao_id = v_importacao.id
    ORDER BY linha, id
    FOR UPDATE
  LOOP
    IF v_linha.matricula_id IS NULL OR NOT EXISTS (
      SELECT 1
      FROM public.matriculas m
      WHERE m.id = v_linha.matricula_id
        AND m.aluno_id = v_linha.aluno_id
        AND m.escola_id = v_importacao.escola_id
        AND m.ano_letivo = v_importacao.ano_letivo_origem
    ) THEN
      RAISE EXCEPTION 'DATA: linha % sem matrícula válida no ano de origem', v_linha.linha;
    END IF;

    IF v_linha.normalized_data ? 'nota'
       AND nullif(v_linha.normalized_data->>'nota', '') IS NOT NULL THEN
      BEGIN
        v_avaliacao_id := nullif(v_linha.normalized_data->>'avaliacao_id', '')::uuid;
        v_nota := (v_linha.normalized_data->>'nota')::numeric;
      EXCEPTION WHEN invalid_text_representation THEN
        RAISE EXCEPTION 'DATA: linha % contém nota ou avaliacao_id inválido', v_linha.linha;
      END;

      IF v_avaliacao_id IS NULL THEN
        RAISE EXCEPTION 'DATA: linha % exige avaliacao_id', v_linha.linha;
      END IF;

      SELECT a.nota_max, internal.raa_offering_assessment_type_v1(td.escola_id,td.curso_matriz_id),
        td.avaliacao_modelo_snapshot->>'tipo' INTO v_nota_max,v_model_type,v_snapshot_type
      FROM public.avaliacoes a
      JOIN public.turma_disciplinas td
        ON td.id = a.turma_disciplina_id
       AND td.escola_id = a.escola_id
      JOIN public.matriculas m
        ON m.id = v_linha.matricula_id
       AND m.turma_id = td.turma_id
       AND m.escola_id = a.escola_id
      WHERE a.id = v_avaliacao_id
        AND a.escola_id = v_importacao.escola_id
        AND a.ano_letivo = v_importacao.ano_letivo_origem
      FOR SHARE OF td,a;

      -- A historical batch is not a professional assessment writer. Keep the
      -- existing transaction and reject before any grade is recorded.
      IF v_model_type='estagio' OR v_snapshot_type='estagio' THEN
        RAISE EXCEPTION 'RAA_STAGE_IMPORT_NOT_SUPPORTED' USING ERRCODE='23514';
      END IF;

      IF v_nota_max IS NULL THEN
        RAISE EXCEPTION 'DATA: avaliação da linha % não pertence à matrícula, turma e ano informados', v_linha.linha;
      END IF;
      IF v_nota < 0 OR v_nota > v_nota_max THEN
        RAISE EXCEPTION 'DATA: nota da linha % deve estar entre 0 e %', v_linha.linha, v_nota_max;
      END IF;

      INSERT INTO public.notas (escola_id, avaliacao_id, matricula_id, valor)
      VALUES (v_importacao.escola_id, v_avaliacao_id, v_linha.matricula_id, v_nota)
      ON CONFLICT (matricula_id, avaliacao_id)
      DO UPDATE SET valor = EXCLUDED.valor, updated_at = now();
      v_notas := v_notas + 1;
    END IF;

    v_resultado := upper(nullif(v_linha.normalized_data->>'resultado_final', ''));
    IF v_resultado IS NOT NULL THEN
      IF v_resultado = 'PENDENTE' THEN
        RAISE EXCEPTION 'DATA: resultado PENDENTE na linha % não pode ser aplicado', v_linha.linha;
      ELSIF v_resultado IN ('TRANSITADO', 'CONCLUIDO') THEN
        v_status_matricula := 'concluido';
      ELSIF v_resultado = 'RETIDO' THEN
        v_status_matricula := 'concluido';
      ELSE
        RAISE EXCEPTION 'DATA: resultado final inválido na linha %', v_linha.linha;
      END IF;

      v_resultado_academico := CASE WHEN v_resultado='RETIDO' THEN 'reprovado'
        WHEN v_resultado='CONCLUIDO' THEN 'concluido' ELSE 'aprovado' END;
      SELECT * INTO v_matricula_orig FROM public.matriculas
      WHERE id=v_linha.matricula_id AND escola_id=v_importacao.escola_id FOR UPDATE;
      SELECT * INTO v_hist FROM public.historico_anos
      WHERE escola_id=v_importacao.escola_id AND aluno_id=v_matricula_orig.aluno_id
        AND ano_letivo=v_matricula_orig.ano_letivo FOR UPDATE;
      IF v_hist.id IS NOT NULL AND (
        v_hist.snapshot_status='fechado'
        OR v_hist.matricula_id IS DISTINCT FROM v_matricula_orig.id
        OR v_hist.resultado_final IS DISTINCT FROM v_resultado_academico
      ) THEN
        RAISE EXCEPTION 'ACADEMIC_IMPORT_RESULT_CONFLICT: historico protegido ou resultado divergente' USING ERRCODE='23514';
      END IF;
      UPDATE public.matriculas
      SET status = v_status_matricula,
          ativo = false,
          motivo_fecho = 'Importação aprovada na virada do ano letivo',
          data_fecho = now(),
          status_fecho_origem = 'override_admin',
          updated_at = now()
      WHERE id = v_linha.matricula_id
        AND escola_id = v_importacao.escola_id
        AND canonicalize_matricula_status_text(status) IN ('ativo', 'pendente');

      IF NOT FOUND AND NOT EXISTS (
        SELECT 1 FROM public.matriculas
        WHERE id = v_linha.matricula_id
          AND escola_id = v_importacao.escola_id
          AND canonicalize_matricula_status_text(status) = v_status_matricula
      ) THEN
        RAISE EXCEPTION 'DATA: matrícula da linha % não pode receber o resultado final', v_linha.linha;
      END IF;
      INSERT INTO public.historico_anos(
        escola_id,aluno_id,ano_letivo,ano_letivo_id,turma_id,matricula_id,
        resultado_final,status_final,snapshot_status,data_fechamento
      ) VALUES (
        v_matricula_orig.escola_id,v_matricula_orig.aluno_id,
        v_matricula_orig.ano_letivo,v_matricula_orig.session_id,
        v_matricula_orig.turma_id,v_matricula_orig.id,
        v_resultado_academico,v_resultado_academico,'aberto',CURRENT_DATE
      )
      ON CONFLICT (escola_id,aluno_id,ano_letivo) DO UPDATE SET
        ano_letivo_id=excluded.ano_letivo_id,
        matricula_id=excluded.matricula_id,
        resultado_final=excluded.resultado_final,
        status_final=excluded.status_final
      RETURNING * INTO v_hist;
      INSERT INTO public.audit_logs(escola_id,actor_id,action,entity,entity_id,portal,details)
      VALUES(v_importacao.escola_id,v_user_id,'MATRICULA_ORIGEM_RESULTADO_ACADEMICO_REGISTADO',
        'matriculas',v_matricula_orig.id::text,'secretaria',
        jsonb_build_object('resultado_final',v_resultado_academico,
          'fonte','declaracao_administrativa_escola',
          'referencia_documental',v_importacao.id::text,
          'motivo','Resultado conferido em lote de virada aprovado pela direcao',
          'historico_ano_id',v_hist.id,'at',now()));
      v_resultados := v_resultados + 1;
    END IF;

    UPDATE public.virada_importacao_linhas
    SET status = 'APLICADA', aplicado_em = now()
    WHERE id = v_linha.id;
    v_linhas := v_linhas + 1;
  END LOOP;

  UPDATE public.virada_importacoes
  SET status = 'APLICADO', aplicado_em = now(), updated_at = now()
  WHERE id = v_importacao.id;

  INSERT INTO public.audit_logs (escola_id, actor_id, action, entity, entity_id, portal, details)
  VALUES (
    v_importacao.escola_id,
    v_user_id,
    'VIRADA_IMPORTACAO_APLICADA',
    'virada_importacoes',
    v_importacao.id::text,
    'secretaria',
    jsonb_build_object('linhas', v_linhas, 'notas', v_notas, 'resultados', v_resultados)
  );

  RETURN jsonb_build_object(
    'id', v_importacao.id,
    'status', 'APLICADO',
    'reused', false,
    'linhas', v_linhas,
    'notas', v_notas,
    'resultados', v_resultados
  );
END;$function$;
-- Existing approved lots retain their original transaction/ACL. Guard only
-- actionable normalized references; invalid raw input remains diagnostic.
CREATE FUNCTION internal.raa_guard_virada_assessment_reference_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE aid uuid; target text; snap text;
BEGIN
 IF NEW.status NOT IN ('VALIDA','APLICADA') OR NEW.normalized_data->>'avaliacao_id' IS NULL THEN RETURN NEW; END IF;
 IF TG_OP='UPDATE' AND (NEW.escola_id,NEW.normalized_data,NEW.status) IS NOT DISTINCT FROM
 (OLD.escola_id,OLD.normalized_data,OLD.status) THEN RETURN NEW; END IF;
 aid:=(NEW.normalized_data->>'avaliacao_id')::uuid;
 SELECT internal.raa_offering_assessment_type_v1(td.escola_id,td.curso_matriz_id),td.avaliacao_modelo_snapshot->>'tipo'
 INTO target,snap FROM public.avaliacoes a JOIN public.turma_disciplinas td
 ON td.id=a.turma_disciplina_id AND td.escola_id=a.escola_id
 WHERE a.id=aid AND a.escola_id=NEW.escola_id FOR SHARE OF td,a;
 IF NOT FOUND THEN RAISE EXCEPTION 'RAA_IMPORT_ASSESSMENT_REFERENCE_INVALID' USING ERRCODE='23514'; END IF;
 IF target='estagio' OR snap='estagio' THEN RAISE EXCEPTION 'RAA_STAGE_IMPORT_NOT_SUPPORTED' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION internal.raa_guard_virada_assessment_reference_v1() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER raa_guard_virada_assessment_reference_v1 BEFORE INSERT OR UPDATE OF escola_id,normalized_data,status
 ON public.virada_importacao_linhas FOR EACH ROW EXECUTE FUNCTION internal.raa_guard_virada_assessment_reference_v1();
COMMIT;
