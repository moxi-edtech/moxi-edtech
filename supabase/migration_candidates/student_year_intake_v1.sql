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


-- Compose the existing exact membership authority with a live identity/session
-- check for the supplementary private data, not a JWT role or alias expansion.
CREATE FUNCTION internal.student_private_access_v1(p_escola_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT coalesce(
   auth.uid() IS NOT NULL AND p_escola_id IS NOT NULL
   AND public.current_tenant_escola_id()=p_escola_id
   AND EXISTS(SELECT 1 FROM public.profiles p WHERE p.user_id=auth.uid() AND p.deleted_at IS NULL)
   AND EXISTS(SELECT 1 FROM auth.users u WHERE u.id=auth.uid() AND (u.banned_until IS NULL OR u.banned_until<=now()))
   AND EXISTS(SELECT 1 FROM auth.sessions s WHERE s.user_id=auth.uid()
     AND s.id::text=auth.jwt()->>'session_id' AND (s.not_after IS NULL OR s.not_after>now()))
   AND public.raa_has_exact_school_role(p_escola_id,ARRAY['secretaria','admin','admin_escola','staff_admin','diretor','admin_secretaria','admin_secretario','secretaria_financeiro','admin_financeiro']::text[]),
 false)
$$;
REVOKE ALL ON FUNCTION internal.student_private_access_v1(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION internal.student_private_access_v1(uuid) TO authenticated;

-- Restrictive policies are ANDed with existing permissive policies. Preserve the
-- established operational admission group (including existing hybrid operational roles; exclude finance-only).
-- This does NOT certify the other existing student-table policies.
CREATE POLICY candidaturas_new_intake_scope ON public.candidaturas AS RESTRICTIVE FOR ALL TO authenticated
 USING (NOT (coalesce(dados_candidato ? 'intake_context_v1',false) OR coalesce((dados_candidato->'campos_extras') ? 'student_record_v1',false))
 OR internal.student_private_access_v1(escola_id))
 WITH CHECK (NOT (coalesce(dados_candidato ? 'intake_context_v1',false) OR coalesce((dados_candidato->'campos_extras') ? 'student_record_v1',false))
 OR internal.student_private_access_v1(escola_id));

CREATE POLICY staging_alunos_new_intake_scope ON public.staging_alunos AS RESTRICTIVE FOR SELECT TO authenticated
 USING (NOT coalesce(raw_data ? 'intake_context_v1' OR raw_data ? 'student_record_v1',false)
 OR internal.student_private_access_v1(escola_id));

-- Shared source projection; never grant clients raw admission/staging access here.
CREATE FUNCTION internal.student_intake_sources(p_escola_id uuid,p_year integer,p_aluno_id uuid DEFAULT NULL)
RETURNS TABLE(aluno_id uuid,kind text,data jsonb)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
 SELECT c.aluno_id,'admissao'::text,c.dados_candidato->'intake_context_v1'
 FROM public.candidaturas c
 WHERE c.escola_id=p_escola_id AND c.ano_letivo=p_year
  AND (p_aluno_id IS NULL OR c.aluno_id=p_aluno_id)
  AND c.status='matriculado' AND c.matricula_id IS NOT NULL
  AND c.dados_candidato?'intake_context_v1'
  AND EXISTS(SELECT 1 FROM public.matriculas m WHERE m.id=c.matricula_id AND m.escola_id=p_escola_id AND m.aluno_id=c.aluno_id AND m.ano_letivo=p_year)
 UNION ALL
 SELECT s.resolved_aluno_id,'importacao'::text,s.raw_data->'intake_context_v1'
 FROM public.staging_alunos s JOIN public.import_migrations i ON i.id=s.import_id AND i.escola_id=s.escola_id
 WHERE s.escola_id=p_escola_id AND s.ano_letivo=p_year AND s.resolved_aluno_id IS NOT NULL
  AND (p_aluno_id IS NULL OR s.resolved_aluno_id=p_aluno_id)
  AND s.raw_data?'intake_context_v1' AND i.status='imported' AND i.processed_at IS NOT NULL
$$;
REVOKE ALL ON FUNCTION internal.student_intake_sources(uuid,integer,uuid) FROM PUBLIC,anon,authenticated;

-- Validate declarations without treating them as actual curriculum, enrollment,
-- historical result, or verified document status.
CREATE FUNCTION klasse_private.student_year_intake_get(p_escola_id uuid,p_aluno_id uuid,p_ano_letivo_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE yr int; n int; variants int; source_types int; one_source text; declaration jsonb; record_fields jsonb;
BEGIN
 IF NOT internal.student_private_access_v1(p_escola_id)
 THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE='42501'; END IF;
 -- The same authorized projection supplies the dossier and existing edit reads.
 -- Never return the complete campos_extras document.
 SELECT coalesce((SELECT jsonb_object_agg(e.key,e.value)
   FROM jsonb_each(CASE WHEN jsonb_typeof(a.campos_extras->'student_record_v1')='object'
     THEN a.campos_extras->'student_record_v1' ELSE '{}'::jsonb END) e
   WHERE e.key IN ('documento_data_emissao','documento_data_validade','documento_local_emissao','encarregado_profissao')
     AND jsonb_typeof(e.value)='string' AND length(e.value#>>'{}') BETWEEN 1 AND 120),'{}'::jsonb)
 INTO record_fields FROM public.alunos a
 WHERE a.id=p_aluno_id AND a.escola_id=p_escola_id AND a.deleted_at IS NULL;
 IF NOT FOUND THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE='42501'; END IF;
 IF p_ano_letivo_id IS NULL THEN
  SELECT y.ano INTO yr FROM public.anos_letivos y
  WHERE y.escola_id=p_escola_id AND y.ativo ORDER BY y.ano DESC LIMIT 1;
 ELSE
  SELECT y.ano INTO yr FROM public.anos_letivos y WHERE y.id=p_ano_letivo_id AND y.escola_id=p_escola_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE='42501'; END IF;
 END IF;
 IF yr IS NULL THEN RETURN jsonb_build_object('ano_letivo',NULL,'student_record',record_fields,'declaration','{}'::jsonb); END IF;
 WITH sources AS (
  SELECT src.kind,src.data FROM internal.student_intake_sources(p_escola_id,yr,p_aluno_id) src
 ), normalized AS (
  SELECT kind,internal.student_intake_context_merge('{}',data) AS data FROM sources
  WHERE jsonb_typeof(data)='object' AND data<>'{}'::jsonb
 )
 SELECT count(*),count(DISTINCT data),count(DISTINCT kind),min(kind),(array_agg(DISTINCT data))[1]
 INTO n,variants,source_types,one_source,declaration FROM normalized WHERE data<>'{}'::jsonb;
 IF n=0 THEN RETURN jsonb_build_object('ano_letivo',yr,'student_record',record_fields,'declaration','{}'::jsonb); END IF;
 -- Distinct versions need review. Do not choose newest or oldest silently.
 IF variants>1 THEN RETURN jsonb_build_object('ano_letivo',yr,'student_record',record_fields,'source','conflito','conflict',true,'source_count',n,'declaration','{}'::jsonb); END IF;
 RETURN jsonb_build_object('ano_letivo',yr,'student_record',record_fields,'source',CASE WHEN source_types>1 THEN 'multiplas' ELSE one_source END,'source_count',n,'declaration',declaration);
END $$;
REVOKE ALL ON FUNCTION klasse_private.student_year_intake_get(uuid,uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION klasse_private.student_year_intake_get(uuid,uuid,uuid) TO authenticated;
CREATE FUNCTION public.student_year_intake_get(p_escola_id uuid,p_aluno_id uuid,p_ano_letivo_id uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
 SELECT klasse_private.student_year_intake_get(p_escola_id,p_aluno_id,p_ano_letivo_id)
$$;
REVOKE ALL ON FUNCTION public.student_year_intake_get(uuid,uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.student_year_intake_get(uuid,uuid,uuid) TO authenticated;
-- Read-only RAA intake queue: separate from canonical carryovers and their counters.
-- No inferred disciplines, fabricated origin enrollments, grades or automatic approval.
CREATE FUNCTION klasse_private.raa_intake_dependencies(p_escola_id uuid,p_ano_letivo_id uuid DEFAULT NULL,p_aluno_id uuid DEFAULT NULL,p_offset integer DEFAULT 0)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE yr integer; result jsonb;
BEGIN
 IF NOT internal.student_private_access_v1(p_escola_id)
 THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE='42501'; END IF;
 IF p_offset IS NULL OR p_offset<0 OR p_offset>1000000 THEN RAISE EXCEPTION 'INVALID_OFFSET' USING ERRCODE='22023'; END IF;
 IF p_ano_letivo_id IS NULL THEN
  SELECT y.ano INTO yr FROM public.anos_letivos y WHERE y.escola_id=p_escola_id AND y.ativo ORDER BY y.ano DESC LIMIT 1;
  IF NOT FOUND THEN RETURN jsonb_build_object('ano_letivo',NULL,'total',0,'items','[]'::jsonb); END IF;
 ELSE
  SELECT y.ano INTO yr FROM public.anos_letivos y WHERE y.escola_id=p_escola_id AND y.id=p_ano_letivo_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE='42501'; END IF;
 END IF;
 IF p_aluno_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.alunos a WHERE a.id=p_aluno_id AND a.escola_id=p_escola_id AND a.deleted_at IS NULL)
 THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE='42501'; END IF;
 WITH raw AS (
  SELECT src.aluno_id,src.kind,btrim(src.data->>'dependencias_declaradas') AS declared
  FROM internal.student_intake_sources(p_escola_id,yr,p_aluno_id) src
  WHERE jsonb_typeof(src.data->'dependencias_declaradas')='string'
   AND length(btrim(src.data->>'dependencias_declaradas')) BETWEEN 1 AND 160
 ), grouped AS (
  SELECT r.aluno_id,array_agg(DISTINCT r.declared ORDER BY r.declared) AS declarations,
    array_agg(DISTINCT r.kind ORDER BY r.kind) AS sources
  FROM raw r
  JOIN public.alunos a ON a.id=r.aluno_id AND a.escola_id=p_escola_id AND a.deleted_at IS NULL
  GROUP BY r.aluno_id
  -- Only explicit negatives are excluded; unknown or divergent declarations stay visible.
  HAVING bool_or(lower(r.declared) NOT IN ('não há','nao ha','nenhuma','nenhum','sem dependências','sem dependencias','0'))
 ), page AS (
  SELECT g.*,a.nome,a.numero_processo FROM grouped g
  JOIN public.alunos a ON a.id=g.aluno_id AND a.escola_id=p_escola_id
  ORDER BY a.nome NULLS LAST,g.aluno_id OFFSET p_offset LIMIT 50
 ), enriched AS (
  SELECT p.*, (SELECT count(*) FROM public.dependencias_academicas_transicao d
   JOIN public.matriculas m ON m.id=d.matricula_destino_id AND m.escola_id=p_escola_id AND m.aluno_id=p.aluno_id AND m.ano_letivo=yr
   WHERE d.escola_id=p_escola_id AND d.aluno_id=p.aluno_id AND d.status<>'cancelada') AS official_count
  FROM page p
 )
 SELECT jsonb_build_object('ano_letivo',yr,'total',(SELECT count(*) FROM grouped),
  'items',coalesce(jsonb_agg(jsonb_build_object('aluno_id',e.aluno_id,'nome',e.nome,'numero_processo',e.numero_processo,
   'declarations',e.declarations,'sources',e.sources,'conflict',cardinality(e.declarations)>1,'official_count',e.official_count)
   ORDER BY e.nome NULLS LAST,e.aluno_id),'[]'::jsonb))
 INTO result FROM enriched e;
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION klasse_private.raa_intake_dependencies(uuid,uuid,uuid,integer) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION klasse_private.raa_intake_dependencies(uuid,uuid,uuid,integer) TO authenticated;
CREATE FUNCTION public.raa_intake_dependencies(p_escola_id uuid,p_ano_letivo_id uuid DEFAULT NULL,p_aluno_id uuid DEFAULT NULL,p_offset integer DEFAULT 0)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
 SELECT klasse_private.raa_intake_dependencies(p_escola_id,p_ano_letivo_id,p_aluno_id,p_offset)
$$;
REVOKE ALL ON FUNCTION public.raa_intake_dependencies(uuid,uuid,uuid,integer) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.raa_intake_dependencies(uuid,uuid,uuid,integer) TO authenticated;

COMMIT;
