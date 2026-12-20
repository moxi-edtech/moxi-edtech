-- Incremental replacements of the installed contracts; no replay of student metadata or staging DDL.
BEGIN;
CREATE OR REPLACE FUNCTION klasse_private.execute_student_staging(p_import_id uuid, p_escola_id uuid, p_expected_revision uuid, p_modo text, p_data_inicio_financeiro date)
 RETURNS TABLE(ok boolean, imported integer, turmas_created integer, matriculas_pendentes integer, errors integer)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE m public.import_migrations%ROWTYPE; r record; v_plan text; v_max integer;
BEGIN
 IF auth.uid() IS NULL OR NOT coalesce(public.user_has_role_in_school(p_escola_id,ARRAY['secretaria','secretaria_financeiro','admin_financeiro','admin','admin_escola','staff_admin']::text[]),false)
 THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE='42501'; END IF;
 SELECT * INTO m FROM public.import_migrations WHERE id=p_import_id AND escola_id=p_escola_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE='42501'; END IF;
 IF m.crm_source_upload_id IS NOT NULL OR m.status IS DISTINCT FROM 'validado' OR m.processed_at IS NOT NULL OR m.staging_revision IS NULL OR m.staging_revision IS DISTINCT FROM p_expected_revision
 OR p_modo IS NULL OR p_modo NOT IN ('migracao','onboarding')
 THEN RAISE EXCEPTION 'STAGING_CONFLICT' USING ERRCODE='40001'; END IF;
 IF m.total_rows IS NULL OR m.total_rows<1 OR m.total_rows<>(SELECT count(*) FROM public.staging_alunos WHERE import_id=p_import_id AND escola_id=p_escola_id)
 THEN RAISE EXCEPTION 'STAGING_CONFLICT' USING ERRCODE='40001'; END IF;
 -- The HTTP preflight is not a security boundary; serialize plan verification
 -- with the existing canonical identity writers (same lock order as v4).
 PERFORM internal.archived_identity_fence(p_escola_id);
 SELECT plano_atual::text INTO v_plan FROM public.escolas WHERE id=p_escola_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE='42501'; END IF;
 SELECT max_alunos INTO v_max FROM public.app_plan_limits WHERE plan::text=v_plan;
 IF NOT FOUND THEN RAISE EXCEPTION 'PLAN_NOT_CONFIRMED' USING ERRCODE='23514'; END IF;
 IF v_max IS NOT NULL AND (SELECT count(*) FROM public.alunos WHERE escola_id=p_escola_id AND deleted_at IS NULL)+m.total_rows>v_max
 THEN RAISE EXCEPTION 'PLAN_LIMIT' USING ERRCODE='23514'; END IF;
 IF p_modo='migracao' AND EXISTS(
 SELECT 1 FROM public.staging_alunos sa WHERE sa.import_id=p_import_id AND sa.escola_id=p_escola_id AND NOT EXISTS(
 SELECT 1 FROM public.turmas t JOIN public.cursos c ON c.id=t.curso_id AND c.escola_id=t.escola_id
 JOIN public.classes cl ON cl.id=t.classe_id AND cl.escola_id=t.escola_id AND cl.curso_id=c.id
 JOIN public.anos_letivos y ON y.id=t.session_id AND y.escola_id=t.escola_id AND y.ano=t.ano_letivo
 WHERE t.escola_id=p_escola_id AND t.ano_letivo=sa.ano_letivo AND t.turma_codigo=sa.turma_codigo AND t.ano_letivo_id=y.id
 AND t.status_validacao='ativo' AND t.status_fecho='ABERTO' AND y.ativo
 AND c.status_aprovacao='aprovado' AND c.course_code=sa.curso_codigo AND cl.numero=sa.classe_numero AND t.turno=sa.turno_codigo AND t.letra=sa.turma_letra
 AND EXISTS(SELECT 1 FROM public.curso_curriculos cc JOIN public.curso_matriz cm ON cm.curso_curriculo_id=cc.id AND cm.escola_id=cc.escola_id AND cm.classe_id=cl.id
 WHERE cc.escola_id=p_escola_id AND cc.curso_id=c.id AND cc.ano_letivo_id=y.id AND cc.status='published' AND (cc.classe_id IS NULL OR cc.classe_id=cl.id))
 )) THEN RAISE EXCEPTION 'ACADEMIC_STRUCTURE_REVIEW_REQUIRED' USING ERRCODE='23514'; END IF;
 SELECT * INTO STRICT r FROM public.importar_alunos_v4(p_import_id,p_escola_id,p_modo,p_data_inicio_financeiro);
 UPDATE public.import_migrations SET status=CASE WHEN r.ok AND r.errors=0 THEN 'imported' ELSE 'error' END,
 imported_rows=r.imported,error_rows=r.errors,processed_at=now() WHERE id=p_import_id AND escola_id=p_escola_id;
 RETURN QUERY SELECT r.ok,r.imported,r.turmas_created,r.matriculas_pendentes,r.errors;
END; $function$;

CREATE OR REPLACE FUNCTION klasse_private.backfill_student_structure(p_import_id uuid, p_escola_id uuid, p_revision uuid, p_apply boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE m public.import_migrations%ROWTYPE; r record; c_id uuid; y_id uuid; cl_id uuid; curriculum_id uuid;
 n int; t_count int; created_turmas int:=0; invalid_count int; courses jsonb:='[]'; turmas jsonb:='[]'; blocked jsonb:='[]'; missing_courses text[]:='{}'; reason text;
BEGIN
 m:=klasse_private.lock_student_import(p_import_id,p_escola_id,p_revision,true);
 IF p_apply IS NULL THEN RAISE EXCEPTION 'INVALID_INPUT' USING ERRCODE='22023'; END IF;
 -- Only structural identifiers are returned; no student PII or 1000-row cap.
 SELECT count(*) INTO invalid_count FROM public.staging_alunos s
 WHERE s.import_id=p_import_id AND s.escola_id=p_escola_id AND
 (s.turma_codigo IS NULL OR s.turma_codigo !~ '^[A-Z0-9]{2,8}-(1[0-3]|[1-9])-(M|T|N)-[A-Z0-9]{1,3}$' OR s.ano_letivo IS NULL);
 FOR r IN SELECT DISTINCT s.ano_letivo AS ano,s.turma_codigo AS code,split_part(s.turma_codigo,'-',1) AS course
 FROM public.staging_alunos s WHERE s.import_id=p_import_id AND s.escola_id=p_escola_id
 AND s.turma_codigo ~ '^[A-Z0-9]{2,8}-(1[0-3]|[1-9])-(M|T|N)-[A-Z0-9]{1,3}$' AND s.ano_letivo IS NOT NULL ORDER BY 1,2
 LOOP
  reason:=NULL; c_id:=NULL; cl_id:=NULL; curriculum_id:=NULL;
  SELECT count(*),(array_agg(a.id))[1] INTO n,y_id FROM public.anos_letivos a WHERE a.escola_id=p_escola_id AND a.ano=r.ano AND a.ativo;
  IF n<>1 THEN RAISE EXCEPTION 'ACADEMIC_YEAR_AMBIGUOUS' USING ERRCODE='23514'; END IF;
  SELECT count(*),(array_agg(c.id))[1] INTO n,c_id FROM public.cursos c WHERE c.escola_id=p_escola_id AND (c.course_code=r.course OR c.codigo=r.course);
  IF n>1 THEN RAISE EXCEPTION 'COURSE_AMBIGUOUS' USING ERRCODE='23514'; END IF;
  IF n=0 THEN
   IF NOT r.course=ANY(missing_courses) THEN
    courses:=courses||jsonb_build_array(jsonb_build_object('codigo',r.course,'nome','Curso por configurar: '||r.course));
    missing_courses:=array_append(missing_courses,r.course);
   END IF;
   reason:='COURSE_NOT_CONFIGURED';
  ELSIF NOT EXISTS(SELECT 1 FROM public.cursos c WHERE c.id=c_id AND c.status_aprovacao='aprovado') THEN
   reason:='COURSE_NOT_APPROVED';
  ELSE
   SELECT count(*),(array_agg(c.id))[1] INTO n,cl_id FROM public.classes c WHERE c.escola_id=p_escola_id AND c.curso_id=c_id AND c.numero=split_part(r.code,'-',2)::int;
   IF n<>1 THEN reason:='CLASS_NOT_CONFIGURED';
   ELSE
    SELECT cc.id INTO curriculum_id FROM public.curso_curriculos cc WHERE cc.escola_id=p_escola_id AND cc.curso_id=c_id AND cc.ano_letivo_id=y_id AND cc.status='published'
    AND cc.classe_id=cl_id ORDER BY cc.created_at DESC LIMIT 1;
    IF curriculum_id IS NULL OR NOT EXISTS(SELECT 1 FROM public.curso_matriz cm WHERE cm.escola_id=p_escola_id AND cm.curso_curriculo_id=curriculum_id AND cm.classe_id=cl_id AND cm.ativo IS TRUE)
    THEN reason:='CURRICULUM_NOT_PUBLISHED'; END IF;
   END IF;
  END IF;
  SELECT count(*) INTO t_count FROM public.turmas t WHERE t.escola_id=p_escola_id AND t.ano_letivo=r.ano AND (t.turma_codigo=r.code OR t.turma_code=r.code);
  IF t_count>1 THEN RAISE EXCEPTION 'TURMA_CONFLICT' USING ERRCODE='23514'; END IF;
  IF t_count=1 AND NOT EXISTS(SELECT 1 FROM public.turmas t WHERE t.escola_id=p_escola_id AND t.ano_letivo=r.ano AND t.turma_codigo=r.code
   AND t.curso_id=c_id AND t.classe_id=cl_id AND t.ano_letivo_id=y_id AND t.session_id=y_id AND t.classe_num=split_part(r.code,'-',2)::int AND t.turno=split_part(r.code,'-',3) AND t.letra=split_part(r.code,'-',4))
  THEN reason:='TURMA_CONTEXT_REVIEW_REQUIRED'; END IF;
  IF t_count=0 AND reason IS NULL AND EXISTS(SELECT 1 FROM public.curso_matriz cm
    WHERE cm.escola_id=p_escola_id AND cm.curso_curriculo_id=curriculum_id
      AND cm.classe_id=cl_id AND cm.ativo IS TRUE AND cm.grupo_opcao_turma IS NOT NULL)
  THEN reason:='CURRICULAR_COHORT_CHOICE_REQUIRED'; END IF;
  IF t_count=1 AND NOT EXISTS(SELECT 1 FROM public.turmas t WHERE t.escola_id=p_escola_id AND t.ano_letivo=r.ano
    AND t.turma_codigo=r.code AND t.status_validacao='ativo' AND t.status_fecho='ABERTO')
  THEN reason:='TURMA_CONTEXT_REVIEW_REQUIRED'; END IF;
  IF reason IS NOT NULL THEN
   blocked:=blocked||jsonb_build_array(jsonb_build_object('turma_codigo',r.code,'ano_letivo',r.ano,'reason',reason));
   CONTINUE;
  END IF;
  IF t_count=0 THEN
   turmas:=turmas||jsonb_build_array(jsonb_build_object('nome',r.code,'turma_codigo',r.code,'ano_letivo',r.ano));
   IF p_apply THEN
    INSERT INTO public.turmas(escola_id,nome,ano_letivo,ano_letivo_id,session_id,turno,curso_id,classe_id,turma_codigo,turma_code,classe_num,letra,status_validacao,import_id,capacidade_maxima)
    VALUES(p_escola_id,r.code,r.ano,y_id,y_id,split_part(r.code,'-',3),c_id,cl_id,r.code,r.code,split_part(r.code,'-',2)::int,split_part(r.code,'-',4),'ativo',p_import_id,70)
    ON CONFLICT DO NOTHING;
    IF FOUND THEN created_turmas:=created_turmas+1;
    ELSE
     IF NOT EXISTS(SELECT 1 FROM public.turmas t WHERE t.escola_id=p_escola_id AND t.ano_letivo=r.ano AND t.turma_codigo=r.code AND t.curso_id=c_id AND t.classe_id=cl_id AND t.ano_letivo_id=y_id AND t.session_id=y_id AND t.status_validacao='ativo' AND t.status_fecho='ABERTO')
     THEN RAISE EXCEPTION 'TURMA_CONFLICT' USING ERRCODE='40001'; END IF;
    END IF;
   END IF;
  END IF;
 END LOOP;
 RETURN jsonb_build_object('ok',true,'preview',jsonb_build_object('cursos',courses,'turmas',turmas,'blocked',blocked,'ignored_count',invalid_count),
 'created',jsonb_build_object('cursos',0,'turmas',created_turmas,'ignored_rows',invalid_count));
END; $function$;

CREATE OR REPLACE FUNCTION public.importar_alunos_v4(p_import_id uuid, p_escola_id uuid, p_modo text DEFAULT 'migracao'::text, p_data_inicio_financeiro date DEFAULT NULL::date)
 RETURNS TABLE(ok boolean, imported integer, turmas_created integer, matriculas_pendentes integer, errors integer)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  r record;
  v_aluno_id uuid;
  v_turma_id uuid;
  v_turma_status text;
  v_turma_curso_id uuid;
  v_turma_classe_id uuid;
  v_curso_id uuid;
  v_classe_id uuid;
  v_imported int := 0;
  v_matriculas_pendentes int := 0;
  v_erros int := 0;
  v_turmas_created int := 0;
  v_code text;
  v_course_code text;
  v_class_num int;
  v_shift text;
  v_section text;
  v_ano_letivo int;
  v_rowcount int;
  v_curriculo_publicado boolean := false;
  v_matricula_status text := 'pendente';
  v_matricula_ativo boolean := false;
  v_existing_turmas_count int := 0;
  v_existing_classes_count int := 0;
begin
  IF auth.uid() IS NULL OR p_escola_id IS NULL OR NOT coalesce(public.user_has_role_in_school(p_escola_id,ARRAY['secretaria','secretaria_financeiro','admin_financeiro','admin','admin_escola','staff_admin']::text[]),false) THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE='42501'; END IF;
  PERFORM 1 FROM public.import_migrations i WHERE i.id=p_import_id AND i.escola_id=p_escola_id FOR UPDATE;
  IF NOT FOUND OR EXISTS(SELECT 1 FROM public.staging_alunos sa WHERE sa.import_id=p_import_id AND sa.escola_id IS DISTINCT FROM p_escola_id) THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE='42501'; END IF;
  PERFORM internal.archived_identity_fence(p_escola_id);
  for r in
    select
      sa.*,
      sa.encarregado_nome as nome_encarregado,
      sa.encarregado_telefone as telefone_encarregado,
      sa.encarregado_email as email_encarregado
    from public.staging_alunos sa
    where sa.import_id = p_import_id AND sa.escola_id = p_escola_id
    order by sa.id
  loop
    begin
      v_aluno_id := internal.resolve_student_identity(p_escola_id,
        coalesce(nullif(btrim(r.nome),''),nullif(btrim(r.raw_data->>'NOME_COMPLETO'),'')),
        coalesce(r.data_nascimento::date,(r.raw_data->>'DATA_NASCIMENTO')::date),
        coalesce(nullif(btrim(r.bi_numero),''),nullif(btrim(r.raw_data->>'BI_NUMERO'),'')),NULL,NULL);
      IF EXISTS(SELECT 1 FROM public.alunos a WHERE a.escola_id=p_escola_id
        AND a.numero_processo_legado=coalesce(nullif(btrim(r.numero_processo),''),nullif(btrim(r.raw_data->>'NUMERO_PROCESSO'),''))
        AND a.id IS DISTINCT FROM v_aluno_id) THEN RAISE EXCEPTION 'STUDENT_IDENTITY_CONFLICT' USING ERRCODE='P0001'; END IF;

      if v_aluno_id is null then
        insert into public.alunos (
          escola_id, nome, nome_completo, data_nascimento,
          bi_numero, nif, sexo, telefone,
          encarregado_nome, encarregado_telefone, encarregado_email,
          numero_processo_legado,
          naturalidade, provincia, pai_nome, mae_nome, encarregado_relacao, email, campos_extras,
          status, import_id
        ) values (
          p_escola_id,
          coalesce(nullif(btrim(r.nome), ''), nullif(btrim(r.raw_data->>'NOME_COMPLETO'), '')),
          coalesce(nullif(btrim(r.nome), ''), nullif(btrim(r.raw_data->>'NOME_COMPLETO'), '')),
          coalesce(r.data_nascimento::date, (r.raw_data->>'DATA_NASCIMENTO')::date),
          coalesce(nullif(btrim(r.bi_numero), ''), nullif(btrim(r.raw_data->>'BI_NUMERO'), '')),
          coalesce(nullif(btrim(r.nif), ''), nullif(btrim(r.raw_data->>'NIF'), '')),
          coalesce(nullif(upper(btrim(r.sexo)), ''), nullif(upper(btrim(r.raw_data->>'GENERO')), '')),
          coalesce(nullif(btrim(r.telefone), ''), nullif(btrim(r.raw_data->>'TELEFONE'), '')),
          coalesce(nullif(btrim(r.nome_encarregado), ''), nullif(btrim(r.raw_data->>'NOME_ENCARREGADO'), '')),
          coalesce(nullif(btrim(r.telefone_encarregado), ''), nullif(btrim(r.raw_data->>'TELEFONE_ENCARREGADO'), '')),
          lower(coalesce(nullif(btrim(r.email_encarregado), ''), nullif(btrim(r.raw_data->>'EMAIL_ENCARREGADO'), ''))),
          coalesce(nullif(btrim(r.numero_processo), ''), nullif(btrim(r.raw_data->>'NUMERO_PROCESSO'), '')),
          nullif(btrim(r.raw_data->>'naturalidade'),''),
          nullif(btrim(r.raw_data->>'provincia'),''),
          nullif(btrim(r.raw_data->>'pai_nome'),''),
          nullif(btrim(r.raw_data->>'mae_nome'),''),
          nullif(btrim(r.raw_data->>'encarregado_relacao'),''),
          lower(nullif(btrim(r.email),'')),
          internal.student_record_apply('{}'::jsonb,coalesce(r.raw_data->'student_record_v1','{}'::jsonb)),
          'ativo',
          p_import_id
        )
        returning id into v_aluno_id;
      else
        update public.alunos a
        set
          nome = a.nome,
          nome_completo = a.nome_completo,
          data_nascimento = a.data_nascimento,
          bi_numero = a.bi_numero,
          nif = coalesce(nullif(btrim(r.nif), ''), nullif(btrim(r.raw_data->>'NIF'), ''), a.nif),
          sexo = coalesce(nullif(upper(btrim(r.sexo)), ''), nullif(upper(btrim(r.raw_data->>'GENERO')), ''), a.sexo),
          telefone = coalesce(nullif(btrim(r.telefone), ''), nullif(btrim(r.raw_data->>'TELEFONE'), ''), a.telefone),
          encarregado_nome = coalesce(nullif(btrim(a.encarregado_nome),''), nullif(btrim(r.nome_encarregado), ''), nullif(btrim(r.raw_data->>'NOME_ENCARREGADO'), '')),
          encarregado_telefone = coalesce(nullif(btrim(a.encarregado_telefone),''), nullif(btrim(r.telefone_encarregado), ''), nullif(btrim(r.raw_data->>'TELEFONE_ENCARREGADO'), '')),
          encarregado_email = coalesce(nullif(btrim(a.encarregado_email),''), lower(nullif(btrim(r.email_encarregado), '')), lower(nullif(btrim(r.raw_data->>'EMAIL_ENCARREGADO'), ''))),
          numero_processo_legado = coalesce(a.numero_processo_legado, nullif(btrim(r.numero_processo), ''), nullif(btrim(r.raw_data->>'NUMERO_PROCESSO'), '')),
          updated_at = now(),
          import_id = p_import_id
        where a.id = v_aluno_id AND a.escola_id=p_escola_id;
      end if;

      -- Validate source declarations within the same row transaction.
      PERFORM internal.student_intake_context_merge('{}',coalesce(r.raw_data->'intake_context_v1','{}'::jsonb));

      if p_modo = 'migracao' and (
        nullif(btrim(r.turma_codigo), '') is not null
        or r.classe_numero is not null
        or nullif(btrim(r.turno_codigo), '') is not null
        or nullif(btrim(r.turma_letra), '') is not null
      ) then
        v_turma_id := null;
        v_turma_status := null;
        v_turma_curso_id := null;
        v_turma_classe_id := null;
        v_curso_id := null;
        v_classe_id := null;
        v_existing_turmas_count := 0;
        v_existing_classes_count := 0;
        v_ano_letivo := coalesce(r.ano_letivo, extract(year from now())::int);

        v_code := nullif(upper(regexp_replace(trim(coalesce(r.turma_codigo, '')), '\s+', '', 'g')), '');
        v_course_code := nullif(upper(regexp_replace(coalesce(r.curso_codigo, ''), '[^A-Za-z0-9]', '', 'g')), '');
        v_class_num := r.classe_numero;
        v_shift := case
          when upper(coalesce(r.turno_codigo, '')) in ('M', 'MANHA', 'MANHÃ', 'MATUTINO') then 'M'
          when upper(coalesce(r.turno_codigo, '')) in ('T', 'TARDE', 'VESPERTINO') then 'T'
          when upper(coalesce(r.turno_codigo, '')) in ('N', 'NOITE', 'NOTURNO') then 'N'
          when left(upper(coalesce(r.turno_codigo, '')), 1) in ('M', 'T', 'N') then left(upper(coalesce(r.turno_codigo, '')), 1)
          else null
        end;
        v_section := nullif(upper(regexp_replace(coalesce(r.turma_letra, ''), '[^A-Za-z0-9]', '', 'g')), '');

        if v_code is not null and v_code ~ '^[A-Z0-9]{2,8}-\d{1,2}-(M|T|N)-[A-Z0-9]{1,3}$' then
          v_course_code := coalesce(v_course_code, split_part(v_code, '-', 1));
          v_class_num := coalesce(v_class_num, split_part(v_code, '-', 2)::int);
          v_shift := coalesce(v_shift, split_part(v_code, '-', 3));
          v_section := coalesce(v_section, split_part(v_code, '-', 4));
        elsif v_course_code is not null and v_class_num is not null and v_shift is not null and v_section is not null then
          v_code := format('%s-%s-%s-%s', v_course_code, v_class_num, v_shift, v_section);
        else
          v_code := null;
        end if;

        if v_code is null and v_class_num is not null and v_shift is not null and v_section is not null then
          select
            count(*),
            (array_agg(t.id ORDER BY t.id))[1],
            max(t.status_validacao),
            (array_agg(t.curso_id ORDER BY t.curso_id))[1],
            (array_agg(t.classe_id ORDER BY t.classe_id))[1],
            max(t.turma_codigo)
          into
            v_existing_turmas_count,
            v_turma_id,
            v_turma_status,
            v_turma_curso_id,
            v_turma_classe_id,
            v_code
          from public.turmas t
          where t.escola_id = p_escola_id
            and t.ano_letivo = v_ano_letivo
            and t.classe_num = v_class_num
            and upper(coalesce(t.turno, '')) = v_shift
            and upper(coalesce(t.letra, '')) = v_section;

          if v_existing_turmas_count > 1 then
            raise exception 'Turma ambígua para %ª classe % turno turma % no ano %. Informe CURSO_CODIGO ou TURMA_CODIGO.',
              v_class_num, v_shift, v_section, v_ano_letivo;
          end if;

          if v_existing_turmas_count = 1 then
            v_curso_id := v_turma_curso_id;
            v_classe_id := v_turma_classe_id;
          end if;
        end if;

        if v_code is null and v_course_code is null and v_class_num is not null then
          select
            count(*),
            (array_agg(cl.id ORDER BY cl.id))[1],
            (array_agg(cl.curso_id ORDER BY cl.curso_id))[1],
            max(coalesce(nullif(c.course_code, ''), nullif(c.codigo, '')))
          into
            v_existing_classes_count,
            v_classe_id,
            v_curso_id,
            v_course_code
          from public.classes cl
          join public.cursos c on c.id = cl.curso_id
          where cl.escola_id = p_escola_id
            and cl.numero = v_class_num;

          if v_existing_classes_count > 1 then
            raise exception 'Classe % encontrada em múltiplos cursos. Informe CURSO_CODIGO ou TURMA_CODIGO para concluir a importação.', v_class_num;
          end if;

          if v_existing_classes_count = 1 and v_shift is not null and v_section is not null and v_course_code is not null then
            v_course_code := upper(regexp_replace(v_course_code, '[^A-Za-z0-9]', '', 'g'));
            v_code := format('%s-%s-%s-%s', v_course_code, v_class_num, v_shift, v_section);
          end if;
        end if;

        if v_code is null then
          raise exception 'Dados de turma insuficientes para %s. Informe TURMA_CODIGO ou mapeie CURSO_CODIGO + CLASSE_NUMERO + TURNO_CODIGO + TURMA_LETRA.',
            coalesce(r.nome, 'aluno sem nome');
        end if;

        if v_course_code is null then
          v_course_code := split_part(v_code, '-', 1);
        end if;
        if v_class_num is null then
          v_class_num := split_part(v_code, '-', 2)::int;
        end if;
        if v_shift is null then
          v_shift := split_part(v_code, '-', 3);
        end if;
        if v_section is null then
          v_section := split_part(v_code, '-', 4);
        end if;

        if v_curso_id is null then
          select c.id into v_curso_id
          from public.cursos c
          where c.escola_id = p_escola_id
            and upper(regexp_replace(coalesce(nullif(c.course_code, ''), nullif(c.codigo, '')), '[^A-Za-z0-9]', '', 'g')) = v_course_code
          limit 1;
        end if;

        select t.id, t.status_validacao, t.curso_id, t.classe_id
        into v_turma_id, v_turma_status, v_turma_curso_id, v_turma_classe_id
        from public.turmas t
        where t.escola_id = p_escola_id
          and t.ano_letivo = v_ano_letivo
          and t.turma_codigo = v_code
        limit 1;

        if v_turma_id is not null and v_turma_curso_id is not null then
          v_curso_id := v_turma_curso_id;
        end if;

        if v_turma_id is not null and v_turma_classe_id is not null then
          v_classe_id := v_turma_classe_id;
        end if;

        if v_curso_id is null then
          raise exception 'Curso não encontrado para sigla % na turma %.', v_course_code, v_code;
        end if;

        if v_classe_id is null then
          select cl.id into v_classe_id
          from public.classes cl
          where cl.escola_id = p_escola_id
            and cl.curso_id = v_curso_id
            and cl.numero = v_class_num
          limit 1;
        end if;

        if v_classe_id is null then
          raise exception 'Classe % não encontrada para o curso % na turma %.', v_class_num, v_course_code, v_code;
        end if;

        v_curriculo_publicado := false;
        if v_curso_id is not null then
          select exists (
            select 1
            from public.curso_curriculos cc
            join public.anos_letivos al on al.id = cc.ano_letivo_id
            where cc.escola_id = p_escola_id
              and cc.curso_id = v_curso_id
              and cc.classe_id = v_classe_id
              and al.escola_id = p_escola_id and al.ativo
              and al.ano = v_ano_letivo
              and cc.status = 'published'
          ) into v_curriculo_publicado;
        end if;

        -- The staging backfill is the only structural preparation path.
        -- Never create a placeholder or change an existing turma during enrollment.
        if v_turma_id is null or v_turma_status is distinct from 'ativo' or not v_curriculo_publicado
          or not exists(select 1 from public.turmas t join public.anos_letivos y on y.id=t.ano_letivo_id and y.escola_id=t.escola_id
            where t.id=v_turma_id and t.escola_id=p_escola_id and t.status_fecho='ABERTO'
              and t.session_id=y.id and y.ativo and y.ano=v_ano_letivo
              and t.curso_id=v_curso_id and t.classe_id=v_classe_id
              and t.classe_num=v_class_num and t.turno=v_shift and t.letra=v_section)
        then
          raise exception 'ACADEMIC_STRUCTURE_REVIEW_REQUIRED' using errcode='23514';
        end if;

        if v_turma_id is not null then
          v_matricula_status := 'pendente';
          v_matricula_ativo := false;
          if v_turma_status = 'ativo' and v_curriculo_publicado then
            v_matricula_status := 'ativo';
            v_matricula_ativo := true;
          end if;

          insert into public.matriculas (
            escola_id, aluno_id, turma_id, ano_letivo,
            session_id,
            status, ativo, data_matricula,
            numero_matricula,
            data_inicio_financeiro,
            import_id
          ) values (
            p_escola_id, v_aluno_id, v_turma_id, v_ano_letivo,
            (select al.id from public.anos_letivos al where al.escola_id = p_escola_id and al.ano = v_ano_letivo limit 1),
            v_matricula_status, v_matricula_ativo, current_date,
            null,
            p_data_inicio_financeiro,
            p_import_id
          )
          on conflict (escola_id, aluno_id, ano_letivo) do nothing;

          get diagnostics v_rowcount = row_count;
          if v_rowcount > 0 and v_matricula_status = 'pendente' then
            v_matriculas_pendentes := v_matriculas_pendentes + 1;
          end if;
        end if;
      end if;
      -- Link the existing source row only after successful registration/enrollment.
      IF coalesce(r.raw_data->'intake_context_v1','{}'::jsonb)<>'{}'::jsonb THEN
        UPDATE public.staging_alunos
        SET resolved_aluno_id=v_aluno_id
        WHERE id=r.id AND escola_id=p_escola_id AND import_id=p_import_id
          AND (resolved_aluno_id IS NULL OR resolved_aluno_id=v_aluno_id);
        IF NOT FOUND THEN RAISE EXCEPTION 'STUDENT_IDENTITY_CONFLICT' USING ERRCODE='P0001'; END IF;
      END IF;
      v_imported := v_imported + 1;

    exception when others then
      IF SQLERRM IN ('STUDENT_IDENTITY_CONFLICT','ARCHIVED_STUDENT_IDENTITY_CONFLICT') THEN RAISE; END IF;
      v_erros := v_erros + 1;
      insert into public.import_errors(import_id, message, raw_value)
      values (p_import_id, sqlerrm, coalesce(r.nome, ''));
    end;
  end loop;

  return query select true, v_imported, v_turmas_created, v_matriculas_pendentes, v_erros;
end;
$function$;
CREATE OR REPLACE FUNCTION public.update_import_configuration(p_import_id uuid,p_cursos_data jsonb,p_turmas_data jsonb)
RETURNS json LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $config$
DECLARE s uuid; c record; n int:=0; can_approve boolean;
BEGIN
 IF auth.uid() IS NULL THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE='42501'; END IF;
 SELECT escola_id INTO s FROM public.import_migrations WHERE id=p_import_id FOR UPDATE;
 IF NOT FOUND OR s IS DISTINCT FROM public.current_tenant_escola_id()
 OR NOT coalesce(public.user_has_role_in_school(s,ARRAY['secretaria','secretaria_financeiro','admin_financeiro','admin','admin_escola','staff_admin']),false)
 THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE='42501'; END IF;
 IF p_turmas_data IS NOT NULL AND p_turmas_data IS DISTINCT FROM '[]'::jsonb THEN RAISE EXCEPTION 'TURMA_APPROVAL_RETIRED' USING ERRCODE='23514'; END IF;
 can_approve:=coalesce(public.is_escola_admin(s,auth.uid()),false);
 FOR c IN SELECT * FROM jsonb_to_recordset(coalesce(p_cursos_data,'[]'::jsonb)) AS x(id uuid,nome text,status_aprovacao text)
 LOOP
  UPDATE public.cursos SET nome=coalesce(c.nome,nome),
    status_aprovacao=CASE WHEN can_approve AND c.status_aprovacao IN ('pendente','aprovado') THEN c.status_aprovacao ELSE status_aprovacao END
  WHERE id=c.id AND escola_id=s AND import_id=p_import_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE='42501'; END IF;
  n:=n+1;
 END LOOP;
 RETURN json_build_object('success',true,'cursos_updated',n,'turmas_updated',0);
END $config$;
REVOKE ALL ON FUNCTION public.update_import_configuration(uuid,jsonb,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.update_import_configuration(uuid,jsonb,jsonb) TO authenticated;
REVOKE EXECUTE ON FUNCTION public.aprovar_turmas(uuid[],uuid),public.aprovar_turmas(uuid,uuid[]) FROM PUBLIC,anon,authenticated,service_role;

COMMIT;
