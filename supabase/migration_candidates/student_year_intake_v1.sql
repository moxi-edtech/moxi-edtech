-- Revised candidate: no student_year_intake table. Apply after staging transaction
-- and before the metadata/import candidates. No historical backfill or new enrollment.
BEGIN;
-- Source identity is resolved only by the canonical importer, not by client mapping.
ALTER TABLE public.staging_alunos ADD COLUMN resolved_aluno_id uuid REFERENCES public.alunos(id) ON DELETE SET NULL;
CREATE INDEX staging_alunos_resolved_year_idx ON public.staging_alunos(escola_id,resolved_aluno_id,ano_letivo)
 WHERE resolved_aluno_id IS NOT NULL;

-- The staging transaction candidate removes client DML. Require that
-- invariant here: a resolved source identity must never be client-writable.
DO $$
BEGIN
 IF has_column_privilege('authenticated','public.staging_alunos','resolved_aluno_id','INSERT')
 OR has_column_privilege('authenticated','public.staging_alunos','resolved_aluno_id','UPDATE')
 OR has_column_privilege('anon','public.staging_alunos','resolved_aluno_id','INSERT')
 OR has_column_privilege('anon','public.staging_alunos','resolved_aluno_id','UPDATE')
 THEN RAISE EXCEPTION 'STAGING_SOURCE_LINK_PRIVILEGE_GATE' USING ERRCODE='42501'; END IF;
END $$;

CREATE FUNCTION internal.student_intake_context_merge(p_old jsonb,p_patch jsonb)
RETURNS jsonb LANGUAGE plpgsql IMMUTABLE SET search_path='' AS $$
DECLARE k text; v jsonb; merged jsonb;
BEGIN
 IF jsonb_typeof(p_patch) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'INVALID_INTAKE_CONTEXT' USING ERRCODE='22023'; END IF;
 FOR k,v IN SELECT key,value FROM jsonb_each(p_patch) LOOP
  IF k NOT IN ('escola_proveniencia','modalidade_ingresso','situacao_classe','lingua_estrangeira','disciplina_opcional','dependencias_declaradas','processo_individual')
    OR (v<>'null'::jsonb AND (jsonb_typeof(v) IS DISTINCT FROM 'string' OR length(btrim(v#>>'{}')) NOT BETWEEN 1 AND 160))
  THEN RAISE EXCEPTION 'INVALID_INTAKE_CONTEXT' USING ERRCODE='22023'; END IF;
 END LOOP;
 merged:=(CASE WHEN jsonb_typeof(p_old)='object' THEN p_old ELSE '{}'::jsonb END)||p_patch;
 RETURN jsonb_strip_nulls(merged);
END $$;
REVOKE ALL ON FUNCTION internal.student_intake_context_merge(jsonb,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION internal.student_intake_context_merge(jsonb,jsonb) TO authenticated;


-- Restrictive policies are ANDed with existing permissive policies. Preserve the
-- established operational admission group (including hybrid finance roles).
-- This does NOT certify the other existing student-table policies.
CREATE POLICY candidaturas_new_intake_scope ON public.candidaturas AS RESTRICTIVE FOR ALL TO authenticated
 USING (NOT (coalesce(dados_candidato ? 'intake_context_v1',false) OR coalesce((dados_candidato->'campos_extras') ? 'student_record_v1',false))
 OR (auth.uid() IS NOT NULL AND coalesce(public.user_has_role_in_school(escola_id,ARRAY['secretaria','admin','admin_escola','staff_admin','financeiro','diretor','admin_secretaria','admin_secretario']::text[]),false)))
 WITH CHECK (NOT (coalesce(dados_candidato ? 'intake_context_v1',false) OR coalesce((dados_candidato->'campos_extras') ? 'student_record_v1',false))
 OR (auth.uid() IS NOT NULL AND coalesce(public.user_has_role_in_school(escola_id,ARRAY['secretaria','admin','admin_escola','staff_admin','financeiro','diretor','admin_secretaria','admin_secretario']::text[]),false)));

CREATE POLICY staging_alunos_new_intake_scope ON public.staging_alunos AS RESTRICTIVE FOR SELECT TO authenticated
 USING (NOT coalesce(raw_data ? 'intake_context_v1' OR raw_data ? 'student_record_v1',false)
 OR (auth.uid() IS NOT NULL AND coalesce(public.is_staff_escola(escola_id),false)));

-- Validate declarations without treating them as actual curriculum, enrollment,
-- historical result, or verified document status.
CREATE FUNCTION klasse_private.student_year_intake_get(p_escola_id uuid,p_aluno_id uuid,p_ano_letivo_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE yr int; result jsonb; n int; variants int; source_types int; one_source text; declaration jsonb;
BEGIN
 IF auth.uid() IS NULL OR NOT coalesce(public.user_has_role_in_school(p_escola_id,ARRAY['secretaria','admin','admin_escola','staff_admin','admin_secretaria','admin_secretario','diretor']::text[]),false)
 THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE='42501'; END IF;
 SELECT ano INTO yr FROM public.anos_letivos WHERE id=p_ano_letivo_id AND escola_id=p_escola_id;
 IF NOT FOUND OR NOT EXISTS (SELECT 1 FROM public.alunos WHERE id=p_aluno_id AND escola_id=p_escola_id AND deleted_at IS NULL)
 THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE='42501'; END IF;
 WITH sources AS (
  SELECT 'admissao'::text AS kind, c.dados_candidato->'intake_context_v1' AS data
  FROM public.candidaturas c
  WHERE c.escola_id=p_escola_id AND c.aluno_id=p_aluno_id AND c.ano_letivo=yr
   AND c.status='matriculado' AND c.matricula_id IS NOT NULL
   AND EXISTS(SELECT 1 FROM public.matriculas m WHERE m.id=c.matricula_id AND m.escola_id=p_escola_id AND m.aluno_id=p_aluno_id AND m.ano_letivo=yr)
  UNION ALL
  SELECT 'importacao'::text, s.raw_data->'intake_context_v1'
  FROM public.staging_alunos s JOIN public.import_migrations i ON i.id=s.import_id AND i.escola_id=s.escola_id
  WHERE s.escola_id=p_escola_id AND s.resolved_aluno_id=p_aluno_id AND s.ano_letivo=yr
   AND i.status='imported' AND i.processed_at IS NOT NULL
 ), normalized AS (
  SELECT kind,internal.student_intake_context_merge('{}',data) AS data FROM sources
  WHERE jsonb_typeof(data)='object' AND data<>'{}'::jsonb
 )
 SELECT count(*),count(DISTINCT data),count(DISTINCT kind),min(kind),(array_agg(DISTINCT data))[1]
 INTO n,variants,source_types,one_source,declaration FROM normalized WHERE data<>'{}'::jsonb;
 IF n=0 THEN RETURN jsonb_build_object('ano_letivo',yr,'declaration','{}'::jsonb); END IF;
 -- Distinct versions need review. Do not choose newest or oldest silently.
 IF variants>1 THEN RETURN jsonb_build_object('ano_letivo',yr,'source','conflito','conflict',true,'source_count',n,'declaration','{}'::jsonb); END IF;
 RETURN jsonb_build_object('ano_letivo',yr,'source',CASE WHEN source_types>1 THEN 'multiplas' ELSE one_source END,'source_count',n,'declaration',declaration);
END $$;
REVOKE ALL ON FUNCTION klasse_private.student_year_intake_get(uuid,uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION klasse_private.student_year_intake_get(uuid,uuid,uuid) TO authenticated;
CREATE FUNCTION public.student_year_intake_get(p_escola_id uuid,p_aluno_id uuid,p_ano_letivo_id uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
 SELECT klasse_private.student_year_intake_get(p_escola_id,p_aluno_id,p_ano_letivo_id)
$$;
REVOKE ALL ON FUNCTION public.student_year_intake_get(uuid,uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.student_year_intake_get(uuid,uuid,uuid) TO authenticated;
COMMIT;
