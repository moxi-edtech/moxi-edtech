-- Candidate only: validate against the effective schema and coordinate web rollout.
BEGIN;
-- Rollout blocker: row-level RLS cannot redact a key of a JSON column.
-- Do not introduce new civil/guardian metadata until the existing column's
-- direct access has been replaced by an authorized projection and tested.
DO $student_record_privacy_gate$
BEGIN
 IF has_column_privilege('authenticated','public.alunos','campos_extras','SELECT')
 OR has_column_privilege('anon','public.alunos','campos_extras','SELECT')
 OR has_column_privilege('authenticated','public.alunos','campos_extras','INSERT')
 OR has_column_privilege('anon','public.alunos','campos_extras','INSERT')
 OR has_column_privilege('authenticated','public.alunos','campos_extras','UPDATE')
 OR has_column_privilege('anon','public.alunos','campos_extras','UPDATE') THEN
  RAISE EXCEPTION 'STUDENT_RECORD_PRIVACY_GATE: direct campos_extras read/write grants must be reviewed and replaced before enabling new metadata' USING ERRCODE='42501';
 END IF;
END
$student_record_privacy_gate$;

-- Pure JSON helper; no elevated privileges or table access.
CREATE OR REPLACE FUNCTION internal.student_record_apply(p_existing jsonb,p_patch jsonb)
RETURNS jsonb LANGUAGE plpgsql IMMUTABLE SET search_path='' AS $$
DECLARE root jsonb; current_record jsonb; merged jsonb; k text; v jsonb; d date;
BEGIN
 IF jsonb_typeof(p_patch) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'INVALID_STUDENT_RECORD' USING ERRCODE='22023'; END IF;
 root:=CASE WHEN jsonb_typeof(p_existing)='object' THEN p_existing ELSE '{}'::jsonb END;
 current_record:=CASE WHEN jsonb_typeof(root->'student_record_v1')='object' THEN root->'student_record_v1' ELSE '{}'::jsonb END;
 IF p_patch='{}'::jsonb THEN RETURN root; END IF;
 FOR k,v IN SELECT key,value FROM jsonb_each(p_patch) LOOP
  IF k NOT IN ('documento_data_emissao','documento_data_validade','documento_local_emissao','encarregado_profissao')
  THEN RAISE EXCEPTION 'INVALID_STUDENT_RECORD_KEY' USING ERRCODE='22023'; END IF;
  IF v='null'::jsonb THEN CONTINUE; END IF;
  IF jsonb_typeof(v) IS DISTINCT FROM 'string' OR btrim(v#>>'{}')='' OR length(v#>>'{}')>120
  THEN RAISE EXCEPTION 'INVALID_STUDENT_RECORD_VALUE' USING ERRCODE='22023'; END IF;
  IF k IN ('documento_data_emissao','documento_data_validade') THEN
   IF (v#>>'{}') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN RAISE EXCEPTION 'INVALID_STUDENT_RECORD_DATE' USING ERRCODE='22023'; END IF;
   d:=(v#>>'{}')::date;
   IF d<date '1900-01-01' OR to_char(d,'YYYY-MM-DD')<>v#>>'{}' THEN RAISE EXCEPTION 'INVALID_STUDENT_RECORD_DATE' USING ERRCODE='22023'; END IF;
  END IF;
 END LOOP;
 merged:=current_record||p_patch;
 IF merged->>'documento_data_emissao' IS NOT NULL AND merged->>'documento_data_validade' IS NOT NULL
 AND (merged->>'documento_data_emissao')::date>(merged->>'documento_data_validade')::date
 THEN RAISE EXCEPTION 'INVALID_STUDENT_RECORD_DATE_ORDER' USING ERRCODE='22023'; END IF;
 RETURN jsonb_set(root,'{student_record_v1}',merged,true);
END $$;
-- Old generic extras writers cannot erase or inject the owned namespace.
CREATE OR REPLACE FUNCTION internal.student_record_legacy_extras(p_old jsonb,p_new jsonb)
RETURNS jsonb LANGUAGE sql IMMUTABLE SET search_path='' AS $$
 SELECT (CASE WHEN jsonb_typeof(p_new)='object' THEN p_new ELSE '{}'::jsonb END - 'student_record_v1')
 || CASE WHEN jsonb_typeof(p_old->'student_record_v1')='object' THEN jsonb_build_object('student_record_v1',p_old->'student_record_v1') ELSE '{}'::jsonb END
$$;
REVOKE ALL ON FUNCTION internal.student_record_apply(jsonb,jsonb),internal.student_record_legacy_extras(jsonb,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION internal.student_record_apply(jsonb,jsonb),internal.student_record_legacy_extras(jsonb,jsonb) TO authenticated;

CREATE OR REPLACE FUNCTION public.student_integrity_edit(p_escola_id uuid, p_aluno_id uuid, p_patch jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE v_student public.alunos%ROWTYPE; v_new public.alunos%ROWTYPE; v_profile public.profiles%ROWTYPE; v_name_only boolean;
BEGIN
 IF auth.uid() IS NULL OR p_escola_id IS NULL OR p_aluno_id IS NULL OR jsonb_typeof(p_patch) IS DISTINCT FROM 'object' THEN
   RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE='42501';
 END IF;
 IF EXISTS(SELECT 1 FROM jsonb_object_keys(p_patch) k WHERE k NOT IN ('nome','nome_anterior','email','telefone','data_nascimento','sexo','bi_numero','tipo_documento','numero_documento','naturalidade','provincia','pai_nome','mae_nome','nif','endereco','encarregado_email','encarregado_relacao','responsavel','telefone_responsavel','responsavel_financeiro_nome','responsavel_financeiro_nif','mesmo_que_encarregado','status','documentos','campos_extras','student_record_patch')) THEN RAISE EXCEPTION 'INVALID_PATCH' USING ERRCODE='22023'; END IF;
 v_name_only:=p_patch?'nome' AND (p_patch-ARRAY['nome','nome_anterior']::text[])='{}'::jsonb;
 IF NOT coalesce(public.user_has_role_in_school(p_escola_id,
   CASE WHEN v_name_only THEN ARRAY['secretaria','secretaria_financeiro','admin_financeiro','admin','admin_escola','staff_admin','financeiro','admin_secretaria','admin_secretario','diretor']::text[] ELSE ARRAY['secretaria','secretaria_financeiro','admin_financeiro','admin','admin_escola','staff_admin','financeiro']::text[] END),false) THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE='42501'; END IF;
 IF p_patch?'student_record_patch' AND NOT internal.student_private_access_v1(p_escola_id) THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE='42501'; END IF;
 PERFORM internal.student_identity_fence(p_escola_id);
 SELECT * INTO v_student FROM public.alunos WHERE id=p_aluno_id AND escola_id=p_escola_id AND deleted_at IS NULL FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'STUDENT_NOT_FOUND' USING ERRCODE='P0002'; END IF;
 IF p_patch?'status' AND coalesce(p_patch->>'status','') NOT IN ('ativo','inativo','suspenso','pendente','trancado','concluido','transferido','desistente') THEN RAISE EXCEPTION 'INVALID_STATUS' USING ERRCODE='22023'; END IF;
 IF v_student.profile_id IS NOT NULL AND (p_patch ?| ARRAY['nome','telefone','data_nascimento','sexo','bi_numero','naturalidade','provincia','nif','encarregado_relacao']) THEN
   SELECT * INTO v_profile FROM public.profiles WHERE user_id=v_student.profile_id FOR UPDATE;
   IF NOT FOUND OR v_profile.deleted_at IS NOT NULL OR v_profile.role::text<>'aluno' OR v_profile.escola_id IS DISTINCT FROM p_escola_id
     OR EXISTS(SELECT 1 FROM public.escola_users eu WHERE eu.user_id=v_student.profile_id AND (eu.escola_id<>p_escola_id OR eu.papel<>'aluno'))
     OR EXISTS(SELECT 1 FROM public.alunos other WHERE other.profile_id=v_student.profile_id AND other.id<>v_student.id)
   THEN RAISE EXCEPTION 'IDENTITY_REVIEW_REQUIRED' USING ERRCODE='P0001'; END IF;
 END IF;
 -- Keep the existing audited name operation, but within this very same transaction.
 IF p_patch?'nome' THEN
   PERFORM public.corrigir_nome_aluno_balcao(p_aluno_id,p_escola_id,p_patch->>'nome',p_patch->>'nome_anterior');
 END IF;
 v_new:=jsonb_populate_record(NULL::public.alunos,p_patch-ARRAY['nome','nome_anterior','student_record_patch']::text[]);
 IF (p_patch-ARRAY['nome','nome_anterior']::text[])<>'{}'::jsonb THEN
   UPDATE public.alunos a SET
    email=CASE WHEN p_patch ? 'email' THEN v_new.email ELSE a.email END,
    telefone=CASE WHEN p_patch ? 'telefone' THEN v_new.telefone ELSE a.telefone END,
    data_nascimento=CASE WHEN p_patch ? 'data_nascimento' THEN v_new.data_nascimento ELSE a.data_nascimento END,
    sexo=CASE WHEN p_patch ? 'sexo' THEN v_new.sexo ELSE a.sexo END,
    bi_numero=CASE WHEN p_patch ? 'bi_numero' THEN v_new.bi_numero ELSE a.bi_numero END,
    tipo_documento=CASE WHEN p_patch ? 'tipo_documento' THEN v_new.tipo_documento ELSE a.tipo_documento END,
    numero_documento=CASE WHEN p_patch ? 'numero_documento' THEN v_new.numero_documento ELSE a.numero_documento END,
    naturalidade=CASE WHEN p_patch ? 'naturalidade' THEN v_new.naturalidade ELSE a.naturalidade END,
    provincia=CASE WHEN p_patch ? 'provincia' THEN v_new.provincia ELSE a.provincia END,
    pai_nome=CASE WHEN p_patch ? 'pai_nome' THEN v_new.pai_nome ELSE a.pai_nome END,
    mae_nome=CASE WHEN p_patch ? 'mae_nome' THEN v_new.mae_nome ELSE a.mae_nome END,
    nif=CASE WHEN p_patch ? 'nif' THEN v_new.nif ELSE a.nif END,
    endereco=CASE WHEN p_patch ? 'endereco' THEN v_new.endereco ELSE a.endereco END,
    encarregado_email=CASE WHEN p_patch ? 'encarregado_email' THEN v_new.encarregado_email ELSE a.encarregado_email END,
    encarregado_relacao=CASE WHEN p_patch ? 'encarregado_relacao' THEN v_new.encarregado_relacao ELSE a.encarregado_relacao END,
    responsavel=CASE WHEN p_patch ? 'responsavel' THEN v_new.responsavel ELSE a.responsavel END,
    telefone_responsavel=CASE WHEN p_patch ? 'telefone_responsavel' THEN v_new.telefone_responsavel ELSE a.telefone_responsavel END,
    responsavel_financeiro_nome=CASE WHEN p_patch ? 'responsavel_financeiro_nome' THEN v_new.responsavel_financeiro_nome ELSE a.responsavel_financeiro_nome END,
    responsavel_financeiro_nif=CASE WHEN p_patch ? 'responsavel_financeiro_nif' THEN v_new.responsavel_financeiro_nif ELSE a.responsavel_financeiro_nif END,
    mesmo_que_encarregado=CASE WHEN p_patch ? 'mesmo_que_encarregado' THEN v_new.mesmo_que_encarregado ELSE a.mesmo_que_encarregado END,
    status=CASE WHEN p_patch ? 'status' THEN v_new.status ELSE a.status END,
    documentos=CASE WHEN p_patch ? 'documentos' THEN v_new.documentos ELSE a.documentos END,
    campos_extras=CASE
      WHEN p_patch ? 'student_record_patch' OR p_patch ? 'campos_extras'
        OR p_patch ?| ARRAY['bi_numero','tipo_documento','numero_documento','responsavel','telefone_responsavel','encarregado_relacao']
      THEN internal.student_record_apply(
        internal.student_record_legacy_extras(a.campos_extras,CASE WHEN p_patch?'campos_extras' THEN v_new.campos_extras ELSE a.campos_extras END),
        (CASE WHEN (p_patch?'bi_numero' AND v_new.bi_numero IS DISTINCT FROM a.bi_numero) OR (p_patch?'tipo_documento' AND v_new.tipo_documento IS DISTINCT FROM a.tipo_documento) OR (p_patch?'numero_documento' AND v_new.numero_documento IS DISTINCT FROM a.numero_documento)
          THEN '{"documento_data_emissao":null,"documento_data_validade":null,"documento_local_emissao":null}'::jsonb ELSE '{}'::jsonb END)
        || (CASE WHEN (p_patch?'responsavel' AND v_new.responsavel IS DISTINCT FROM a.responsavel) OR (p_patch?'telefone_responsavel' AND v_new.telefone_responsavel IS DISTINCT FROM a.telefone_responsavel) OR (p_patch?'encarregado_relacao' AND v_new.encarregado_relacao IS DISTINCT FROM a.encarregado_relacao)
          THEN '{"encarregado_profissao":null}'::jsonb ELSE '{}'::jsonb END)
        || coalesce(p_patch->'student_record_patch','{}'::jsonb))
      ELSE a.campos_extras END,
    responsavel_nome=CASE WHEN p_patch ? 'responsavel' THEN v_new.responsavel ELSE a.responsavel_nome END,
    encarregado_nome=CASE WHEN p_patch ? 'responsavel' THEN v_new.responsavel ELSE a.encarregado_nome END,
    responsavel_contato=CASE WHEN p_patch ? 'telefone_responsavel' THEN v_new.telefone_responsavel ELSE a.responsavel_contato END,
    encarregado_telefone=CASE WHEN p_patch ? 'telefone_responsavel' THEN v_new.telefone_responsavel ELSE a.encarregado_telefone END
   WHERE a.id=p_aluno_id AND a.escola_id=p_escola_id;
 END IF;
 -- Contact email on alunos is distinct from Auth login. Never overwrite profiles.email/email_auth.
 IF v_student.profile_id IS NOT NULL AND (p_patch ?| ARRAY['telefone','data_nascimento','sexo','bi_numero','naturalidade','provincia','nif','encarregado_relacao']) THEN
   UPDATE public.profiles p SET
    telefone=CASE WHEN p_patch?'telefone' THEN v_new.telefone ELSE p.telefone END,
    data_nascimento=CASE WHEN p_patch?'data_nascimento' THEN v_new.data_nascimento ELSE p.data_nascimento END,
    sexo=CASE WHEN p_patch?'sexo' THEN v_new.sexo ELSE p.sexo END,
    bi_numero=CASE WHEN p_patch?'bi_numero' THEN v_new.bi_numero ELSE p.bi_numero END,
    naturalidade=CASE WHEN p_patch?'naturalidade' THEN v_new.naturalidade ELSE p.naturalidade END,
    provincia=CASE WHEN p_patch?'provincia' THEN v_new.provincia ELSE p.provincia END,
    nif=CASE WHEN p_patch?'nif' THEN v_new.nif ELSE p.nif END,
    encarregado_relacao=CASE WHEN p_patch?'encarregado_relacao' THEN v_new.encarregado_relacao ELSE p.encarregado_relacao END
   WHERE p.user_id=v_student.profile_id AND p.escola_id=p_escola_id;
   IF NOT FOUND THEN RAISE EXCEPTION 'IDENTITY_REVIEW_REQUIRED' USING ERRCODE='P0001'; END IF;
 END IF;
 RETURN jsonb_build_object('ok',true,'id',p_aluno_id);
END $function$;
CREATE OR REPLACE FUNCTION public.admissao_upsert_draft(p_escola_id uuid, p_candidatura_id uuid DEFAULT NULL::uuid, p_source text DEFAULT 'walkin'::text, p_dados_candidato jsonb DEFAULT '{}'::jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public', 'auth', 'extensions'
AS $function$
DECLARE
  v_id uuid;
  v_tenant_escola_id uuid := public.current_tenant_escola_id();

  v_nome text := nullif(trim(p_dados_candidato->>'nome_candidato'), '');
  v_turno text := nullif(trim(p_dados_candidato->>'turno'), '');

  v_curso_id uuid := null;
  v_classe_id uuid := null;
  v_turma_pref_id uuid := null;

  v_input_ano_letivo int := null;
  v_turma_ano_letivo int := null;
  v_active_ano_letivo int := null;
  v_resolved_ano_letivo int := null;

  v_desconto numeric := coalesce(nullif(p_dados_candidato->>'percentagem_desconto', '')::numeric, 0);
  v_motivo_desconto text := nullif(trim(p_dados_candidato->>'motivo_desconto'), '');
  v_clean jsonb;
BEGIN
  IF auth.uid() IS NULL OR p_escola_id IS NULL OR p_escola_id IS DISTINCT FROM v_tenant_escola_id THEN
    RAISE EXCEPTION 'Acesso negado: escola inválida';
  END IF;

  IF p_dados_candidato ?| ARRAY['student_record_patch','intake_context_patch'] AND NOT internal.student_private_access_v1(p_escola_id) THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE='42501'; END IF;

  BEGIN
    IF nullif(p_dados_candidato->>'curso_id', '') IS NOT NULL THEN
      v_curso_id := (p_dados_candidato->>'curso_id')::uuid;
    END IF;
    IF nullif(p_dados_candidato->>'classe_id', '') IS NOT NULL THEN
      v_classe_id := (p_dados_candidato->>'classe_id')::uuid;
    END IF;
    IF nullif(p_dados_candidato->>'turma_preferencial_id', '') IS NOT NULL THEN
      v_turma_pref_id := (p_dados_candidato->>'turma_preferencial_id')::uuid;
    END IF;
    IF nullif(p_dados_candidato->>'ano_letivo', '') IS NOT NULL THEN
      v_input_ano_letivo := (p_dados_candidato->>'ano_letivo')::int;
    END IF;
  EXCEPTION WHEN invalid_text_representation THEN
    RAISE EXCEPTION 'Payload inválido: UUID ou ano letivo malformado';
  END;

  IF v_turma_pref_id IS NOT NULL THEN
    SELECT t.ano_letivo
    INTO v_turma_ano_letivo
    FROM public.turmas t
    WHERE t.id = v_turma_pref_id
      AND t.escola_id = p_escola_id;

    IF v_turma_ano_letivo IS NULL THEN
      RAISE EXCEPTION 'Turma preferencial inválida para esta escola';
    END IF;
  END IF;

  SELECT al.ano
  INTO v_active_ano_letivo
  FROM public.anos_letivos al
  WHERE al.escola_id = p_escola_id
    AND al.ativo IS TRUE
  ORDER BY al.ano DESC
  LIMIT 1;

  v_resolved_ano_letivo := coalesce(
    v_turma_ano_letivo,
    v_input_ano_letivo,
    v_active_ano_letivo,
    extract(year from current_date)::int
  );

  v_clean := jsonb_strip_nulls(jsonb_build_object(
    'nome_candidato', v_nome,
    'bi_numero', nullif(trim(p_dados_candidato->>'bi_numero'), ''),
    'tipo_documento', nullif(trim(p_dados_candidato->>'tipo_documento'), ''),
    'numero_documento', nullif(trim(p_dados_candidato->>'numero_documento'), ''),
    'telefone', nullif(trim(p_dados_candidato->>'telefone'), ''),
    'email', nullif(lower(trim(p_dados_candidato->>'email')), ''),
    'curso_id', v_curso_id,
    'classe_id', v_classe_id,
    'turma_preferencial_id', v_turma_pref_id,
    'ano_letivo', v_resolved_ano_letivo,
    'turno', v_turno,
    'data_nascimento', nullif(trim(p_dados_candidato->>'data_nascimento'), ''),
    'sexo', nullif(trim(p_dados_candidato->>'sexo'), ''),
    'nif', nullif(trim(p_dados_candidato->>'nif'), ''),
    'endereco', nullif(trim(p_dados_candidato->>'endereco'), ''),
    'naturalidade', nullif(trim(p_dados_candidato->>'naturalidade'), ''),
    'provincia', nullif(trim(p_dados_candidato->>'provincia'), ''),
    'pai_nome', nullif(trim(p_dados_candidato->>'pai_nome'), ''),
    'mae_nome', nullif(trim(p_dados_candidato->>'mae_nome'), ''),
    'encarregado_relacao', nullif(trim(p_dados_candidato->>'encarregado_relacao'), ''),
    'responsavel_nome', nullif(trim(p_dados_candidato->>'responsavel_nome'), ''),
    'responsavel_contato', nullif(trim(p_dados_candidato->>'responsavel_contato'), ''),
    'encarregado_email', nullif(lower(trim(p_dados_candidato->>'encarregado_email')), ''),
    'responsavel_financeiro_nome', nullif(trim(p_dados_candidato->>'responsavel_financeiro_nome'), ''),
    'responsavel_financeiro_nif', nullif(trim(p_dados_candidato->>'responsavel_financeiro_nif'), ''),
    'percentagem_desconto', v_desconto,
    'motivo_desconto', v_motivo_desconto,
    'mesmo_que_encarregado',
      CASE
        WHEN p_dados_candidato ? 'mesmo_que_encarregado'
          THEN (p_dados_candidato->>'mesmo_que_encarregado')::boolean
        ELSE null
      END,
    'documentos',
      CASE
        WHEN jsonb_typeof(p_dados_candidato->'documentos') = 'object'
          THEN p_dados_candidato->'documentos'
        ELSE null
      END,
    'campos_extras',
      CASE
        WHEN jsonb_typeof(p_dados_candidato->'campos_extras') = 'object'
          THEN p_dados_candidato->'campos_extras'
        ELSE null
      END
  ));

  IF p_dados_candidato?'intake_context_patch' THEN
    PERFORM internal.student_intake_context_merge('{}',p_dados_candidato->'intake_context_patch');
  END IF;
  IF p_candidatura_id IS NULL THEN
    IF p_dados_candidato?'intake_context_patch' THEN
      v_clean:=v_clean||jsonb_build_object('intake_context_v1',internal.student_intake_context_merge('{}',p_dados_candidato->'intake_context_patch'));
    END IF;
    INSERT INTO public.candidaturas (
      escola_id,
      status,
      ano_letivo,
      source,
      nome_candidato,
      curso_id,
      classe_id,
      turma_preferencial_id,
      turno,
      percentagem_desconto,
      motivo_desconto,
      dados_candidato
    ) VALUES (
      p_escola_id,
      'rascunho',
      v_resolved_ano_letivo,
      coalesce(nullif(p_source, ''), 'walkin'),
      v_nome,
      v_curso_id,
      v_classe_id,
      v_turma_pref_id,
      v_turno,
      v_desconto,
      v_motivo_desconto,
      CASE WHEN p_dados_candidato?'student_record_patch'
       THEN jsonb_set(coalesce(v_clean,'{}'::jsonb),'{campos_extras}',internal.student_record_apply(internal.student_record_legacy_extras(NULL,v_clean->'campos_extras'),p_dados_candidato->'student_record_patch'),true)
       ELSE coalesce(v_clean,'{}'::jsonb) END
    )
    RETURNING id INTO v_id;
  ELSE
    UPDATE public.candidaturas c
    SET
      source = coalesce(nullif(p_source, ''), c.source),
      nome_candidato = coalesce(v_nome, c.nome_candidato),
      curso_id = coalesce(v_curso_id, c.curso_id),
      classe_id = coalesce(v_classe_id, c.classe_id),
      turma_preferencial_id = coalesce(v_turma_pref_id, c.turma_preferencial_id),
      ano_letivo = CASE
        WHEN v_turma_pref_id IS NOT NULL OR v_input_ano_letivo IS NOT NULL THEN v_resolved_ano_letivo
        ELSE c.ano_letivo
      END,
      turno = coalesce(v_turno, c.turno),
      percentagem_desconto = v_desconto,
      motivo_desconto = v_motivo_desconto,
      dados_candidato = (coalesce(c.dados_candidato, '{}'::jsonb) || (coalesce(v_clean, '{}'::jsonb)-'campos_extras')) ||
      CASE WHEN p_dados_candidato?'student_record_patch' OR v_clean?'campos_extras' THEN
        jsonb_build_object('campos_extras',internal.student_record_apply(
          internal.student_record_legacy_extras(c.dados_candidato->'campos_extras',CASE WHEN v_clean?'campos_extras' THEN v_clean->'campos_extras' ELSE c.dados_candidato->'campos_extras' END),
          coalesce(p_dados_candidato->'student_record_patch','{}'::jsonb)))
      ELSE '{}'::jsonb END ||
      CASE WHEN p_dados_candidato?'intake_context_patch' THEN
       jsonb_build_object('intake_context_v1',internal.student_intake_context_merge(c.dados_candidato->'intake_context_v1',p_dados_candidato->'intake_context_patch'))
      ELSE '{}'::jsonb END
    WHERE c.id = p_candidatura_id
      AND c.escola_id = v_tenant_escola_id
    RETURNING c.id INTO v_id;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Candidatura não encontrada ou acesso negado';
    END IF;
  END IF;

  RETURN v_id;
END;
$function$;
CREATE OR REPLACE FUNCTION public.admissao_convert_to_matricula(p_escola_id uuid, p_candidatura_id uuid, p_metadata jsonb DEFAULT '{}'::jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_tenant uuid := public.current_tenant_escola_id();
  v_cand record;
  v_from text;
  v_to text := 'matriculado';
  v_matricula_id uuid;
  v_existing_matricula_id uuid;
  v_existing_candidatura_id uuid;
  v_existing_numero_matricula bigint;
  v_existing_matricula_status text;
  v_turma_id uuid;
  v_turma_raw text;
  v_aluno_id uuid;
  v_numero_matricula bigint;
  v_dados jsonb := '{}'::jsonb;
  v_nome text;
  v_email text;
  v_telefone text;
  v_bi text;
  v_tipo_documento text;
  v_numero_documento text;
  v_data_nascimento date;
  v_sexo text;
  v_responsavel_nome text;
  v_responsavel_contato text;
  v_naturalidade text;
  v_provincia text;
  v_pai_nome text;
  v_mae_nome text;
  v_nif text;
  v_endereco text;
  v_encarregado_email text;
  v_encarregado_relacao text;
  v_responsavel_financeiro_nome text;
  v_responsavel_financeiro_nif text;
  v_mesmo_que_encarregado boolean;
  v_documentos jsonb;
  v_campos_extras jsonb;
  v_profile_id uuid;
BEGIN
  IF auth.uid() IS NULL OR p_escola_id IS NULL OR p_escola_id IS DISTINCT FROM v_tenant THEN
    RAISE EXCEPTION 'Acesso negado: escola inválida.';
  END IF;

  IF NOT coalesce(public.user_has_role_in_school(p_escola_id, array['secretaria','admin','admin_escola','staff_admin','financeiro','diretor','secretaria_financeiro','admin_financeiro']),false) THEN
    RAISE EXCEPTION 'Acesso negado: permissões insuficientes.';
  END IF;

  SELECT status, matricula_id, escola_id, aluno_id, ano_letivo, nome_candidato, dados_candidato, turma_preferencial_id
  INTO v_cand
  FROM public.candidaturas
  WHERE id = p_candidatura_id
    AND escola_id = v_tenant
  FOR UPDATE;

  IF v_cand.status IS NULL THEN
    RAISE EXCEPTION 'Candidatura não encontrada.';
  END IF;

  v_from := v_cand.status;

  IF v_from = 'matriculado' THEN
    RETURN v_cand.matricula_id;
  END IF;

  IF v_from NOT IN ('aprovada', 'aguardando_pagamento', 'aguardando_compensacao') THEN
    RAISE EXCEPTION 'Transição inválida: % -> matriculado (requer aprovada)', v_from;
  END IF;

  IF v_from IN ('aguardando_pagamento', 'aguardando_compensacao')
    AND NOT public.user_has_role_in_school(
      p_escola_id,
      array['financeiro','admin','admin_escola','staff_admin']
    ) THEN
    RAISE EXCEPTION 'Aguardando validação financeira.';
  END IF;

  v_turma_raw := nullif(p_metadata->>'turma_id', '');
  IF v_turma_raw IS NULL THEN
    v_turma_raw := nullif(v_cand.turma_preferencial_id::text, '');
  END IF;
  IF v_turma_raw IS NULL THEN
    v_turma_raw := nullif(v_cand.dados_candidato->>'turma_preferencial_id', '');
  END IF;

  BEGIN
    v_turma_id := v_turma_raw::uuid;
  EXCEPTION WHEN others THEN
    v_turma_id := NULL;
  END;

  IF v_turma_id IS NULL THEN
    RAISE EXCEPTION 'Turma inválida.';
  END IF;

  v_dados := coalesce(v_cand.dados_candidato, '{}'::jsonb);
  v_nome := coalesce(nullif(v_cand.nome_candidato, ''), nullif(v_dados->>'nome_completo', ''), nullif(v_dados->>'nome', ''), nullif(v_dados->>'nome_candidato', ''));
  v_email := nullif(v_dados->>'email', '');
  v_telefone := nullif(v_dados->>'telefone', '');
  v_bi := coalesce(nullif(v_dados->>'bi_numero', ''), nullif(v_dados->>'numero_documento', ''));
  v_tipo_documento := nullif(v_dados->>'tipo_documento', '');
  v_numero_documento := coalesce(nullif(v_dados->>'numero_documento', ''), nullif(v_dados->>'bi_numero', ''));
  v_data_nascimento := nullif(v_dados->>'data_nascimento', '')::date;
  v_sexo := nullif(v_dados->>'sexo', '');
  v_responsavel_nome := nullif(v_dados->>'responsavel_nome', '');
  v_responsavel_contato := nullif(v_dados->>'responsavel_contato', '');
  v_naturalidade := nullif(v_dados->>'naturalidade', '');
  v_provincia := nullif(v_dados->>'provincia', '');
  v_pai_nome := nullif(v_dados->>'pai_nome', '');
  v_mae_nome := nullif(v_dados->>'mae_nome', '');
  v_nif := nullif(v_dados->>'nif', '');
  v_endereco := nullif(v_dados->>'endereco', '');
  v_encarregado_email := nullif(v_dados->>'encarregado_email', '');
  v_encarregado_relacao := nullif(v_dados->>'encarregado_relacao', '');
  v_responsavel_financeiro_nome := nullif(v_dados->>'responsavel_financeiro_nome', '');
  v_responsavel_financeiro_nif := nullif(v_dados->>'responsavel_financeiro_nif', '');
  v_mesmo_que_encarregado :=
    CASE
      WHEN v_dados ? 'mesmo_que_encarregado' THEN (v_dados->>'mesmo_que_encarregado')::boolean
      ELSE NULL
    END;
  v_documentos :=
    CASE
      WHEN jsonb_typeof(v_dados->'documentos') = 'object' THEN v_dados->'documentos'
      ELSE NULL
    END;
  v_campos_extras :=
    CASE
      WHEN jsonb_typeof(v_dados->'campos_extras') = 'object' THEN v_dados->'campos_extras'
      ELSE NULL
    END;

  IF v_campos_extras ? 'student_record_v1' THEN
    v_campos_extras := internal.student_record_apply(v_campos_extras-'student_record_v1',v_campos_extras->'student_record_v1');
  END IF;
  v_aluno_id := internal.resolve_student_identity(p_escola_id,v_nome,v_data_nascimento,v_bi,v_numero_documento,v_cand.aluno_id);

  IF v_aluno_id IS NULL THEN
    BEGIN
      INSERT INTO public.alunos (
        escola_id,
        nome,
        bi_numero,
        tipo_documento,
        numero_documento,
        telefone,
        email,
        data_nascimento,
        sexo,
        naturalidade,
        provincia,
        pai_nome,
        mae_nome,
        nif,
        endereco,
        responsavel_nome,
        responsavel_contato,
        telefone_responsavel,
        encarregado_nome,
        encarregado_telefone,
        encarregado_email,
        encarregado_relacao,
        responsavel_financeiro_nome,
        responsavel_financeiro_nif,
        mesmo_que_encarregado,
        documentos,
        campos_extras,
        status,
        created_at
      ) VALUES (
        v_cand.escola_id,
        v_nome,
        v_bi,
        v_tipo_documento,
        v_numero_documento,
        v_telefone,
        v_email,
        v_data_nascimento,
        v_sexo,
        v_naturalidade,
        v_provincia,
        v_pai_nome,
        v_mae_nome,
        v_nif,
        v_endereco,
        v_responsavel_nome,
        v_responsavel_contato,
        v_responsavel_contato,
        v_responsavel_nome,
        v_responsavel_contato,
        v_encarregado_email,
        v_encarregado_relacao,
        v_responsavel_financeiro_nome,
        v_responsavel_financeiro_nif,
        v_mesmo_que_encarregado,
        coalesce(v_documentos, '{}'::jsonb),
        coalesce(v_campos_extras, '{}'::jsonb),
        'ativo',
        now()
      )
      RETURNING id INTO v_aluno_id;
    EXCEPTION WHEN unique_violation THEN
      RAISE EXCEPTION 'STUDENT_IDENTITY_CONFLICT' USING ERRCODE='P0001';
    END;
  END IF;

  SELECT m.id, m.numero_matricula, m.status
  INTO v_existing_matricula_id, v_existing_numero_matricula, v_existing_matricula_status
  FROM public.matriculas m
  WHERE m.aluno_id = v_aluno_id
    AND m.ano_letivo = v_cand.ano_letivo
    AND m.escola_id = p_escola_id
  ORDER BY (m.status IN ('ativo','pendente')) DESC, m.created_at DESC
  LIMIT 1
  FOR UPDATE;

  IF v_existing_matricula_id IS NOT NULL THEN
    SELECT c.id
    INTO v_existing_candidatura_id
    FROM public.candidaturas c
    WHERE c.escola_id = p_escola_id
      AND c.matricula_id = v_existing_matricula_id
      AND c.id <> p_candidatura_id
    ORDER BY c.created_at DESC NULLS LAST
    LIMIT 1;

    IF v_existing_candidatura_id IS NOT NULL
      AND (
        lower(coalesce(v_existing_matricula_status, '')) IN ('ativo', 'ativa', 'active')
        OR v_existing_numero_matricula IS NOT NULL
      ) THEN
      RAISE EXCEPTION 'Aluno/documento já possui matrícula finalizada neste ano letivo.'
        USING
          ERRCODE = 'unique_violation',
          CONSTRAINT = 'candidaturas_matricula_id_unique',
          DETAIL = format(
            'Matrícula %s já está vinculada à candidatura %s (número %s).',
            v_existing_matricula_id,
            v_existing_candidatura_id,
            coalesce(v_existing_numero_matricula::text, 'sem número')
          ),
          HINT = 'Abra a matrícula existente ou cancele/arquive a candidatura duplicada.';
    ELSIF v_existing_candidatura_id IS NOT NULL THEN
      RAISE EXCEPTION 'Aluno/documento já possui rascunho de matrícula neste ano letivo.'
        USING
          ERRCODE = 'unique_violation',
          CONSTRAINT = 'candidaturas_matricula_draft_conflict',
          DETAIL = format(
            'Matrícula %s (%s) já está vinculada à candidatura %s.',
            v_existing_matricula_id,
            coalesce(v_existing_matricula_status, 'sem status'),
            v_existing_candidatura_id
          ),
          HINT = 'Retome a candidatura existente para finalizar a matrícula ou arquive a candidatura duplicada.';
    END IF;
  END IF;

  UPDATE public.candidaturas
  SET aluno_id = v_aluno_id
  WHERE id = p_candidatura_id
    AND escola_id = v_tenant
    AND aluno_id IS DISTINCT FROM v_aluno_id;

  v_numero_matricula := public.confirmar_matricula_core(
    v_aluno_id,
    v_cand.ano_letivo,
    v_turma_id,
    NULL
  );

  IF v_numero_matricula IS NULL THEN
    RAISE EXCEPTION 'Falha ao gerar matrícula.';
  END IF;

  SELECT m.id
  INTO v_matricula_id
  FROM public.matriculas m
  WHERE m.aluno_id = v_aluno_id
    AND m.ano_letivo = v_cand.ano_letivo
    AND m.escola_id = p_escola_id
  ORDER BY (m.status IN ('ativo','pendente')) DESC, m.created_at DESC
  LIMIT 1;

  IF v_matricula_id IS NULL THEN
    RAISE EXCEPTION 'Falha ao localizar matrícula.';
  END IF;

  UPDATE public.alunos
  SET
    nome = coalesce(nome, v_nome),
    email = coalesce(email, v_email),
    telefone = coalesce(telefone, v_telefone),
    tipo_documento = coalesce(tipo_documento, v_tipo_documento),
    data_nascimento = coalesce(data_nascimento, v_data_nascimento),
    sexo = coalesce(sexo, v_sexo),
    naturalidade = coalesce(naturalidade, v_naturalidade),
    provincia = coalesce(provincia, v_provincia),
    pai_nome = coalesce(pai_nome, v_pai_nome),
    mae_nome = coalesce(mae_nome, v_mae_nome),
    nif = coalesce(nif, v_nif),
    endereco = coalesce(endereco, v_endereco),
    responsavel = coalesce(responsavel, v_responsavel_nome),
    responsavel_nome = coalesce(responsavel_nome, v_responsavel_nome),
    responsavel_contato = coalesce(responsavel_contato, v_responsavel_contato),
    telefone_responsavel = coalesce(telefone_responsavel, v_responsavel_contato),
    encarregado_nome = coalesce(encarregado_nome, v_responsavel_nome),
    encarregado_telefone = coalesce(encarregado_telefone, v_responsavel_contato),
    encarregado_email = coalesce(encarregado_email, v_encarregado_email),
    encarregado_relacao = coalesce(encarregado_relacao, v_encarregado_relacao),
    responsavel_financeiro_nome = coalesce(responsavel_financeiro_nome, v_responsavel_financeiro_nome),
    responsavel_financeiro_nif = coalesce(responsavel_financeiro_nif, v_responsavel_financeiro_nif),
    mesmo_que_encarregado = coalesce(mesmo_que_encarregado, v_mesmo_que_encarregado),
    documentos =
      CASE
        WHEN documentos IS NULL OR documentos = '{}'::jsonb THEN coalesce(v_documentos, documentos, '{}'::jsonb)
        ELSE documentos
      END,
    campos_extras =
      CASE
        WHEN campos_extras IS NULL OR campos_extras = '{}'::jsonb THEN coalesce(v_campos_extras-'student_record_v1', campos_extras, '{}'::jsonb)
        ELSE campos_extras
      END
  WHERE id = v_aluno_id
    AND escola_id = v_tenant;

  SELECT profile_id
  INTO v_profile_id
  FROM public.alunos
  WHERE id = v_aluno_id
    AND escola_id = v_tenant;

  -- Profile/login ownership is maintained by the dedicated Auth flow.

  PERFORM set_config('app.rpc_internal', 'on', true);

  UPDATE public.candidaturas
  SET
    status = v_to,
    matricula_id = v_matricula_id,
    matriculado_em = now(),
    updated_at = now()
  WHERE id = p_candidatura_id
    AND escola_id = v_tenant;

  INSERT INTO public.candidaturas_status_log (
    escola_id,
    candidatura_id,
    from_status,
    to_status,
    metadata
  ) VALUES (
    p_escola_id,
    p_candidatura_id,
    v_from,
    v_to,
    jsonb_build_object(
      'matricula_id', v_matricula_id,
      'numero_matricula', v_numero_matricula,
      'aluno_id', v_aluno_id
    ) || coalesce(p_metadata, '{}'::jsonb)
  );

  -- The linked candidatura remains the source of the original declaration.
  -- No parallel history or declaration copy is created.
  PERFORM financeiro.gerar_carnet_anual(v_matricula_id);

  RETURN v_matricula_id;
END;
$function$;
COMMIT;
