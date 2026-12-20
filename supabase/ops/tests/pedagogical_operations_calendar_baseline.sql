CREATE OR REPLACE FUNCTION public.calendario_avaliacoes_realizacao_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
DECLARE v_changed boolean;
BEGIN
 IF TG_OP='DELETE' THEN
   IF OLD.realizacao_confirmada_em IS NOT NULL THEN RAISE EXCEPTION 'ASSESSMENT_REALIZATION_IMMUTABLE' USING ERRCODE='23514'; END IF;
   RETURN OLD;
 END IF;
 IF TG_OP='INSERT' THEN
   IF NEW.realizacao_confirmada_em IS NOT NULL OR NEW.realizacao_confirmada_por IS NOT NULL OR NEW.realizacao_revisao_motivo IS NOT NULL
   THEN RAISE EXCEPTION 'ASSESSMENT_REALIZATION_REQUIRES_PUBLICATION' USING ERRCODE='23514'; END IF;
   RETURN NEW;
 END IF;
 v_changed:=ROW(NEW.realizacao_confirmada_em,NEW.realizacao_confirmada_por,NEW.realizacao_revisao_motivo)
   IS DISTINCT FROM ROW(OLD.realizacao_confirmada_em,OLD.realizacao_confirmada_por,OLD.realizacao_revisao_motivo);
 IF NOT v_changed AND OLD.realizacao_confirmada_em IS NULL THEN RETURN NEW; END IF;
 -- The trigger is authoritative for direct PostgREST writes as well as the API.
 IF (to_jsonb(NEW)-ARRAY['realizacao_confirmada_em','realizacao_confirmada_por','realizacao_revisao_motivo','updated_at','updated_by'])
    IS DISTINCT FROM (to_jsonb(OLD)-ARRAY['realizacao_confirmada_em','realizacao_confirmada_por','realizacao_revisao_motivo','updated_at','updated_by'])
 THEN RAISE EXCEPTION 'ASSESSMENT_REALIZATION_IMMUTABLE' USING ERRCODE='23514'; END IF;
 IF NOT v_changed THEN RETURN NEW; END IF;
 IF (SELECT auth.uid()) IS NULL OR NOT coalesce(public.klasse_auth_session_live(),false)
 OR NEW.escola_id IS DISTINCT FROM public.current_tenant_escola_id()
 OR NOT coalesce(public.user_has_role_in_school(NEW.escola_id,ARRAY['admin','admin_escola','staff_admin','admin_financeiro','admin_secretaria','admin_secretario','secretaria','secretaria_financeiro','diretor']),false)
 THEN RAISE EXCEPTION 'ASSESSMENT_REALIZATION_FORBIDDEN' USING ERRCODE='42501'; END IF;
 IF OLD.estado IS DISTINCT FROM 'publicado' OR OLD.published_at IS NULL
 OR NOT EXISTS(SELECT 1 FROM public.turmas t JOIN public.anos_letivos y ON y.id=t.session_id AND y.escola_id=t.escola_id
   WHERE t.id=OLD.turma_id AND t.escola_id=OLD.escola_id AND t.session_id=OLD.ano_letivo_id
   AND t.ano_letivo_id=y.id AND t.ano_letivo=y.ano AND t.status_validacao='ativo' AND t.status_fecho='ABERTO'
   AND y.ativo IS TRUE AND y.arquivado_em IS NULL)
 THEN RAISE EXCEPTION 'ASSESSMENT_REALIZATION_SCOPE_INVALID' USING ERRCODE='23514'; END IF;
 IF OLD.realizacao_confirmada_em IS NULL THEN
   IF NEW.realizacao_confirmada_em IS NULL OR NEW.realizacao_revisao_motivo IS NOT NULL
   THEN RAISE EXCEPTION 'ASSESSMENT_REALIZATION_INVALID' USING ERRCODE='23514'; END IF;
   -- Without a scheduled end, wait until the next Luanda civil day.
   IF clock_timestamp() < (CASE WHEN OLD.fim IS NULL THEN (OLD.data+1)::timestamp ELSE OLD.data+OLD.fim END AT TIME ZONE 'Africa/Luanda')
   THEN RAISE EXCEPTION 'ASSESSMENT_REALIZATION_NOT_DUE' USING ERRCODE='23514'; END IF;
   NEW.realizacao_confirmada_em:=clock_timestamp();
   NEW.realizacao_confirmada_por:=auth.uid();
 ELSE
   IF NEW.realizacao_confirmada_em IS NOT NULL OR NEW.realizacao_revisao_motivo IS NULL
   OR NEW.realizacao_revisao_motivo NOT IN ('registo_incorrecto','nao_realizada','reagendamento')
   THEN RAISE EXCEPTION 'ASSESSMENT_REALIZATION_REVISION_REQUIRED' USING ERRCODE='23514'; END IF;
   NEW.realizacao_confirmada_por:=NULL;
 END IF;
 RETURN NEW;
END $function$;
CREATE OR REPLACE FUNCTION public.calendario_avaliacoes_validate()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
DECLARE
  v_turma public.turmas%ROWTYPE;
  v_periodo public.periodos_letivos%ROWTYPE;
  v_ano public.anos_letivos%ROWTYPE;
BEGIN
  IF (SELECT auth.uid()) IS NULL
    OR NOT public.user_has_role_in_school(NEW.escola_id,
      ARRAY['admin','admin_escola','staff_admin','admin_financeiro','admin_secretaria','admin_secretario',
            'secretaria','secretaria_financeiro','diretor']::text[])
    OR NEW.escola_id IS DISTINCT FROM public.current_tenant_escola_id() THEN
    RAISE EXCEPTION 'CALENDARIO_SEM_PERMISSAO' USING ERRCODE = '42501';
  END IF;

  IF TG_OP = 'UPDATE' AND (
      NEW.id IS DISTINCT FROM OLD.id OR
      NEW.escola_id IS DISTINCT FROM OLD.escola_id OR
      NEW.ano_letivo_id IS DISTINCT FROM OLD.ano_letivo_id OR
      NEW.turma_id IS DISTINCT FROM OLD.turma_id OR
      NEW.turma_disciplina_id IS DISTINCT FROM OLD.turma_disciplina_id OR
      NEW.created_at IS DISTINCT FROM OLD.created_at OR
      NEW.created_by IS DISTINCT FROM OLD.created_by) THEN
    RAISE EXCEPTION 'CALENDARIO_IDENTIDADE_IMUTAVEL' USING ERRCODE = '23514';
  END IF;

  SELECT * INTO v_ano FROM public.anos_letivos
    WHERE id = NEW.ano_letivo_id AND escola_id = NEW.escola_id AND ativo = true;
  SELECT * INTO v_turma FROM public.turmas
    WHERE id = NEW.turma_id AND escola_id = NEW.escola_id AND ano_letivo_id = NEW.ano_letivo_id;
  SELECT * INTO v_periodo FROM public.periodos_letivos
    WHERE id = NEW.periodo_letivo_id AND escola_id = NEW.escola_id AND ano_letivo_id = NEW.ano_letivo_id;
  IF v_ano.id IS NULL OR v_turma.id IS NULL OR v_periodo.id IS NULL OR
     NEW.data < v_periodo.data_inicio OR NEW.data > v_periodo.data_fim OR
     NEW.data < v_ano.data_inicio OR NEW.data > v_ano.data_fim OR
     NOT EXISTS (SELECT 1 FROM public.turma_disciplinas td
       WHERE td.id = NEW.turma_disciplina_id AND td.escola_id = NEW.escola_id
         AND td.turma_id = NEW.turma_id) OR
     (v_periodo.offering_id IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM public.school_education_offerings seo
       WHERE seo.id = v_periodo.offering_id AND seo.escola_id = NEW.escola_id
         AND seo.course_id = v_turma.curso_id)) THEN
    RAISE EXCEPTION 'CALENDARIO_CONTEXTO_INVALIDO' USING ERRCODE = '23514';
  END IF;

  NEW.created_by := CASE WHEN TG_OP = 'INSERT' THEN auth.uid() ELSE OLD.created_by END;
  NEW.updated_by := auth.uid();
  NEW.updated_at := now();
  IF NEW.estado = 'publicado' AND (TG_OP = 'INSERT' OR OLD.estado IS DISTINCT FROM 'publicado') THEN
    NEW.published_at := now();
    NEW.published_by := auth.uid();
  ELSIF NEW.estado <> 'publicado' THEN
    NEW.published_at := NULL;
    NEW.published_by := NULL;
  ELSE
    NEW.published_at := OLD.published_at;
    NEW.published_by := OLD.published_by;
  END IF;
  RETURN NEW;
END;
$function$;
CREATE OR REPLACE FUNCTION public.publicar_calendario_avaliacoes(p_ids uuid[])
 RETURNS integer
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
DECLARE
  v_escola uuid := public.current_tenant_escola_id();
  v_total integer;
  v_updated integer;
BEGIN
  IF (SELECT auth.uid()) IS NULL OR v_escola IS NULL OR
     NOT public.user_has_role_in_school(v_escola,
       ARRAY['admin','admin_escola','staff_admin','admin_financeiro','admin_secretaria','admin_secretario',
             'secretaria','secretaria_financeiro','diretor']::text[]) THEN
    RAISE EXCEPTION 'CALENDARIO_SEM_PERMISSAO' USING ERRCODE = '42501';
  END IF;
  v_total := coalesce(array_length(p_ids, 1), 0);
  IF v_total < 1 OR v_total > 1000 OR
     v_total IS DISTINCT FROM (SELECT count(DISTINCT i) FROM unnest(p_ids) i) THEN
    RAISE EXCEPTION 'CALENDARIO_LOTE_INVALIDO' USING ERRCODE = '22023';
  END IF;
  -- Lock first to prevent competing publish/edit requests from racing.
  PERFORM 1 FROM public.calendario_avaliacoes c
    WHERE c.id = ANY(p_ids) AND c.escola_id = v_escola
    ORDER BY c.id FOR UPDATE;
  IF (SELECT count(*) FROM public.calendario_avaliacoes c
      WHERE c.id = ANY(p_ids) AND c.escola_id = v_escola AND c.estado = 'rascunho') <> v_total THEN
    RAISE EXCEPTION 'CALENDARIO_ITENS_INVALIDOS_OU_JA_PUBLICADOS' USING ERRCODE = '23514';
  END IF;
  UPDATE public.calendario_avaliacoes c SET estado = 'publicado'
    WHERE c.id = ANY(p_ids) AND c.escola_id = v_escola AND c.estado = 'rascunho';
  GET DIAGNOSTICS v_updated = ROW_COUNT;
  IF v_updated <> v_total THEN
    RAISE EXCEPTION 'CALENDARIO_LOTE_INCOMPLETO' USING ERRCODE = '23514';
  END IF;
  RETURN v_updated;
END;
$function$;
