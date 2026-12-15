-- TEST FIXTURE ONLY. Exact definitions from the installed homologation schema,
-- not a migration or a parallel production writer. The candidate's source
-- hash guards verify these bodies before any patch. No tenant records.
CREATE OR REPLACE FUNCTION public.financeiro_resolver_preco_v1(p_escola_id uuid, p_ano_letivo integer, p_curso_id uuid, p_classe_id uuid)
 RETURNS SETOF financeiro_tabelas
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'public'
AS $function$
 SELECT f.* FROM public.financeiro_tabelas f
 WHERE f.escola_id=p_escola_id AND f.ano_letivo=p_ano_letivo
 AND (f.curso_id=p_curso_id OR f.curso_id IS NULL)
 AND (f.classe_id=p_classe_id OR f.classe_id IS NULL)
 AND EXISTS (SELECT 1 FROM public.anos_letivos y WHERE y.escola_id=f.escola_id AND y.ano=f.ano_letivo AND y.id=f.session_id)
 AND (p_curso_id IS NULL OR EXISTS(SELECT 1 FROM public.cursos c WHERE c.id=p_curso_id AND c.escola_id=p_escola_id))
 -- Historical classes were sometimes reused in a later session. The old
 -- exact price remains readable only in its original, now inactive year,
 -- with an actual matching historical turma. Never fall back across years
 -- or relax the guard on new writes.
 AND (p_classe_id IS NULL OR EXISTS(
   SELECT 1 FROM public.classes c
   WHERE c.id=p_classe_id AND c.escola_id=p_escola_id AND (p_curso_id IS NULL OR c.curso_id=p_curso_id)
   AND (c.ano_letivo_id IS NULL OR c.ano_letivo_id=f.session_id OR (
      f.classe_id=p_classe_id AND f.curso_id=p_curso_id AND c.curso_id=f.curso_id
      AND EXISTS(SELECT 1 FROM public.anos_letivos cy WHERE cy.id=c.ano_letivo_id AND cy.escola_id=f.escola_id AND cy.ano>f.ano_letivo)
      AND EXISTS(SELECT 1 FROM public.anos_letivos old_y JOIN public.turmas t ON t.escola_id=old_y.escola_id AND t.ano_letivo=old_y.ano AND t.session_id=old_y.id
        WHERE old_y.id=f.session_id AND old_y.escola_id=f.escola_id AND old_y.ano=f.ano_letivo AND old_y.ativo=false AND t.curso_id=f.curso_id AND t.classe_id=f.classe_id)
   ))
 ))
 ORDER BY CASE WHEN f.curso_id IS NOT NULL AND f.classe_id IS NOT NULL THEN 1
 WHEN f.classe_id IS NOT NULL THEN 2 WHEN f.curso_id IS NOT NULL THEN 3 ELSE 4 END
 LIMIT 1
$function$;
CREATE OR REPLACE FUNCTION public.importar_alunos_v4(p_import_id uuid, p_escola_id uuid, p_modo text DEFAULT 'migracao'::text, p_data_inicio_financeiro date DEFAULT NULL::date)
 RETURNS TABLE(ok boolean, imported integer, turmas_created integer, matriculas_pendentes integer, errors integer)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  r record;
  v_partial boolean;
  v_error_message text;
  v_error_column text;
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
  SELECT i.crm_source_upload_id IS NULL INTO v_partial FROM public.import_migrations i WHERE i.id=p_import_id AND i.escola_id=p_escola_id;
  for r in
    select
      sa.*,
      sa.encarregado_nome as nome_encarregado,
      sa.encarregado_telefone as telefone_encarregado,
      sa.encarregado_email as email_encarregado,
      count(*) OVER (PARTITION BY internal.archived_student_doc(coalesce(nullif(btrim(sa.bi_numero),''),nullif(btrim(sa.raw_data->>'BI_NUMERO'),'')))) AS bi_matches,
      count(*) OVER (PARTITION BY upper(coalesce(nullif(btrim(sa.numero_processo),''),nullif(btrim(sa.raw_data->>'NUMERO_PROCESSO'),'')))) AS process_matches,
      count(*) OVER (PARTITION BY internal.archived_student_name(coalesce(nullif(btrim(sa.nome),''),nullif(btrim(sa.raw_data->>'NOME_COMPLETO'),''))),sa.data_nascimento) AS name_birth_matches
    from public.staging_alunos sa
    where sa.import_id = p_import_id AND sa.escola_id = p_escola_id
    order by sa.id
  loop
    begin
      IF v_partial THEN
        IF r.bi_matches>1 AND internal.archived_student_doc(coalesce(nullif(btrim(r.bi_numero),''),nullif(btrim(r.raw_data->>'BI_NUMERO'),''))) IS NOT NULL THEN
          RAISE EXCEPTION 'IMPORT_DUPLICATE_BI' USING ERRCODE='23514';
        END IF;
        IF r.process_matches>1 AND coalesce(nullif(btrim(r.numero_processo),''),nullif(btrim(r.raw_data->>'NUMERO_PROCESSO'),'')) IS NOT NULL THEN
          RAISE EXCEPTION 'IMPORT_DUPLICATE_PROCESS' USING ERRCODE='23514';
        END IF;
        IF r.name_birth_matches>1 AND r.data_nascimento IS NOT NULL AND internal.archived_student_name(coalesce(nullif(btrim(r.nome),''),nullif(btrim(r.raw_data->>'NOME_COMPLETO'),''))) IS NOT NULL THEN
          RAISE EXCEPTION 'IMPORT_DUPLICATE_NAME_BIRTH' USING ERRCODE='23514';
        END IF;
        IF coalesce(nullif(btrim(r.nome),''),nullif(btrim(r.raw_data->>'NOME_COMPLETO'),'')) IS NULL OR r.data_nascimento IS NULL THEN
          RAISE EXCEPTION 'IMPORT_REQUIRED_IDENTITY' USING ERRCODE='23514';
        END IF;
        IF p_modo='migracao' AND NOT EXISTS (
 SELECT 1 FROM public.turmas t JOIN public.cursos c ON c.id=t.curso_id AND c.escola_id=t.escola_id
 JOIN public.classes cl ON cl.id=t.classe_id AND cl.escola_id=t.escola_id AND cl.curso_id=c.id
 JOIN public.anos_letivos y ON y.id=t.session_id AND y.escola_id=t.escola_id AND y.ano=t.ano_letivo
 WHERE t.escola_id=p_escola_id AND t.ano_letivo=r.ano_letivo AND t.turma_codigo=r.turma_codigo AND t.ano_letivo_id=y.id
 AND t.status_validacao='ativo' AND t.status_fecho='ABERTO' AND y.ativo
 AND c.status_aprovacao='aprovado' AND c.course_code=r.curso_codigo AND cl.numero=r.classe_numero AND t.turno=r.turno_codigo AND t.letra=r.turma_letra
 AND EXISTS(SELECT 1 FROM public.curso_curriculos cc JOIN public.curso_matriz cm ON cm.curso_curriculo_id=cc.id AND cm.escola_id=cc.escola_id AND cm.classe_id=cl.id
 WHERE cc.escola_id=p_escola_id AND cc.curso_id=c.id AND cc.ano_letivo_id=y.id AND cc.status='published' AND (cc.classe_id IS NULL OR cc.classe_id=cl.id))
        ) THEN RAISE EXCEPTION 'ACADEMIC_STRUCTURE_REVIEW_REQUIRED' USING ERRCODE='23514'; END IF;
      END IF;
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

          -- An existing enrollment is reusable only with the same active class.
          -- Never silently accept a divergent enrollment or rebase its financial history.
          IF v_partial AND EXISTS (SELECT 1 FROM public.matriculas m
            WHERE m.escola_id=p_escola_id AND m.aluno_id=v_aluno_id AND m.ano_letivo=v_ano_letivo
              AND (m.turma_id IS DISTINCT FROM v_turma_id OR m.status NOT IN ('ativo','ativa') OR m.ativo IS DISTINCT FROM true))
          THEN RAISE EXCEPTION 'IMPORT_EXISTING_ENROLLMENT_REVIEW' USING ERRCODE='23514'; END IF;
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
      IF v_partial OR coalesce(r.raw_data->'intake_context_v1','{}'::jsonb)<>'{}'::jsonb THEN
        UPDATE public.staging_alunos
        SET resolved_aluno_id=v_aluno_id
        WHERE id=r.id AND escola_id=p_escola_id AND import_id=p_import_id
          AND (resolved_aluno_id IS NULL OR resolved_aluno_id=v_aluno_id);
        IF NOT FOUND THEN RAISE EXCEPTION 'STUDENT_IDENTITY_CONFLICT' USING ERRCODE='P0001'; END IF;
      END IF;
      v_imported := v_imported + 1;

    exception when others then
      IF NOT v_partial THEN
        IF SQLERRM IN ('STUDENT_IDENTITY_CONFLICT','ARCHIVED_STUDENT_IDENTITY_CONFLICT') THEN RAISE; END IF;
        v_error_message:=SQLERRM; v_error_column:=NULL;
      ELSE
        -- Reject only recognized row failures. Unexpected SQL/system failures
        -- abort the batch; do not report them as bad pupil data.
        CASE SQLERRM
          WHEN 'IMPORT_DUPLICATE_BI' THEN v_error_column:='BI_NUMERO'; v_error_message:='BI repetido na planilha. Confirme o documento de todos os alunos envolvidos.';
          WHEN 'IMPORT_DUPLICATE_PROCESS' THEN v_error_column:='NUMERO_PROCESSO'; v_error_message:='Número de processo repetido. Confirme o número de cada aluno.';
          WHEN 'IMPORT_DUPLICATE_NAME_BIRTH' THEN v_error_column:='NOME_COMPLETO / DATA_NASCIMENTO'; v_error_message:='Nome e nascimento repetidos. Confirme se são alunos distintos.';
          WHEN 'IMPORT_REQUIRED_IDENTITY' THEN v_error_column:='NOME_COMPLETO / DATA_NASCIMENTO'; v_error_message:='Informe o nome completo e a data de nascimento.';
          WHEN 'STUDENT_IDENTITY_CONFLICT' THEN v_error_column:='BI_NUMERO / NUMERO_PROCESSO'; v_error_message:='Identidade em conflito com um registo existente. Confirme nome, nascimento, BI e processo.';
          WHEN 'ARCHIVED_STUDENT_IDENTITY_CONFLICT' THEN v_error_column:='BI_NUMERO / NUMERO_PROCESSO'; v_error_message:='Identidade associada a um registo arquivado. Solicite revisão antes de importar.';
          WHEN 'ACADEMIC_STRUCTURE_REVIEW_REQUIRED' THEN v_error_column:='TURMA_CODIGO'; v_error_message:='Turma ou currículo não confirmado. Corrija o código ou conclua a configuração académica.';
          WHEN 'IMPORT_EXISTING_ENROLLMENT_REVIEW' THEN v_error_column:='TURMA_CODIGO'; v_error_message:='Já existe matrícula diferente ou inactiva neste ano. Reveja a matrícula existente.';
          ELSE
            IF SQLSTATE LIKE '22%' OR SQLSTATE IN ('23502','23514','23505') THEN
              v_error_column:=NULL; v_error_message:='Dados inválidos ou incompatíveis com o registo escolar. Reveja os dados da linha.';
            ELSE RAISE;
            END IF;
        END CASE;
      END IF;
      v_erros := v_erros + 1;
      insert into public.import_errors(import_id,row_number,column_name,message,raw_value)
      values (p_import_id,r.row_number,v_error_column,v_error_message,CASE WHEN v_partial THEN '' ELSE coalesce(r.nome,'') END);
    end;
  end loop;

  return query select true, v_imported, v_turmas_created, v_matriculas_pendentes, v_erros;
end;
$function$;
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
 IF p_modo='migracao' AND p_data_inicio_financeiro IS NULL THEN
   RAISE EXCEPTION 'FINANCIAL_START_REQUIRED' USING ERRCODE='23514';
 END IF;
 IF p_modo='migracao' AND EXISTS (
   SELECT 1 FROM public.staging_alunos sa
   JOIN public.anos_letivos y ON y.escola_id=sa.escola_id AND y.ano=sa.ano_letivo AND y.ativo
   WHERE sa.import_id=p_import_id AND sa.escola_id=p_escola_id
     AND date_trunc('month',p_data_inicio_financeiro)::date NOT BETWEEN
         date_trunc('month',y.data_inicio)::date AND date_trunc('month',y.data_fim)::date
 ) THEN RAISE EXCEPTION 'FINANCIAL_START_OUTSIDE_ACADEMIC_YEAR' USING ERRCODE='23514'; END IF;
 SELECT * INTO STRICT r FROM public.importar_alunos_v4(p_import_id,p_escola_id,p_modo,p_data_inicio_financeiro);
 UPDATE public.import_migrations SET status=CASE WHEN r.ok AND r.errors=0 THEN 'imported' ELSE 'error' END,
 imported_rows=r.imported,error_rows=r.errors,processed_at=now() WHERE id=p_import_id AND escola_id=p_escola_id;
 RETURN QUERY SELECT r.ok,r.imported,r.turmas_created,r.matriculas_pendentes,r.errors;
END; $function$;
CREATE OR REPLACE FUNCTION public.execute_student_staging(p_import_id uuid, p_escola_id uuid, p_expected_revision uuid, p_modo text, p_data_inicio_financeiro date)
 RETURNS TABLE(ok boolean, imported integer, turmas_created integer, matriculas_pendentes integer, errors integer)
 LANGUAGE sql
 SET search_path TO ''
AS $function$ SELECT * FROM klasse_private.execute_student_staging(p_import_id,p_escola_id,p_expected_revision,p_modo,p_data_inicio_financeiro) $function$;

REVOKE ALL ON FUNCTION public.importar_alunos_v4(uuid,uuid,text,date) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION klasse_private.execute_student_staging(uuid,uuid,uuid,text,date) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION klasse_private.execute_student_staging(uuid,uuid,uuid,text,date) TO authenticated;
REVOKE ALL ON FUNCTION public.execute_student_staging(uuid,uuid,uuid,text,date) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.execute_student_staging(uuid,uuid,uuid,text,date) TO authenticated;
