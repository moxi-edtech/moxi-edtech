-- Candidate: apply before student_record_metadata_v1 and student_record_import_v1.
-- Source declarations only. No writes to matrículas, curriculum, grades, debts, documents or academic decisions.
BEGIN;
CREATE TABLE klasse_private.student_year_intake (
 escola_id uuid NOT NULL REFERENCES public.escolas(id) ON DELETE CASCADE,
 aluno_id uuid NOT NULL REFERENCES public.alunos(id) ON DELETE CASCADE,
 ano_letivo integer NOT NULL,
 source_kind text NOT NULL CHECK (source_kind IN ('admissao','importacao')),
 source_id uuid NOT NULL,
 declaration jsonb NOT NULL CHECK (jsonb_typeof(declaration)='object'),
 created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY (escola_id,aluno_id,ano_letivo),
 FOREIGN KEY (escola_id,ano_letivo) REFERENCES public.anos_letivos(escola_id,ano) ON DELETE CASCADE
);
ALTER TABLE klasse_private.student_year_intake ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON klasse_private.student_year_intake FROM PUBLIC,anon,authenticated;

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

-- Called only from the canonical, authorized conversion/import transaction.
CREATE FUNCTION internal.student_year_intake_capture(p_escola_id uuid,p_aluno_id uuid,p_year integer,p_kind text,p_source_id uuid,p_data jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE declaration jsonb;
BEGIN
 declaration:=internal.student_intake_context_merge('{}',coalesce(p_data,'{}'));
 IF declaration='{}'::jsonb THEN RETURN; END IF;
 IF auth.uid() IS NULL OR NOT EXISTS (SELECT 1 FROM public.alunos a WHERE a.id=p_aluno_id AND a.escola_id=p_escola_id AND a.deleted_at IS NULL)
 OR NOT EXISTS (SELECT 1 FROM public.anos_letivos y WHERE y.escola_id=p_escola_id AND y.ano=p_year)
 OR NOT (CASE p_kind
  WHEN 'admissao' THEN EXISTS(SELECT 1 FROM public.candidaturas c WHERE c.id=p_source_id AND c.escola_id=p_escola_id AND c.ano_letivo=p_year AND c.aluno_id=p_aluno_id)
  WHEN 'importacao' THEN EXISTS(SELECT 1 FROM public.import_migrations i WHERE i.id=p_source_id AND i.escola_id=p_escola_id)
  ELSE false END)
 THEN RAISE EXCEPTION 'INVALID_INTAKE_CONTEXT_SOURCE' USING ERRCODE='42501'; END IF;
 -- First source remains intact. Later divergent declarations stay in their original source for reconciliation.
 INSERT INTO klasse_private.student_year_intake(escola_id,aluno_id,ano_letivo,source_kind,source_id,declaration)
 VALUES(p_escola_id,p_aluno_id,p_year,p_kind,p_source_id,declaration)
 ON CONFLICT (escola_id,aluno_id,ano_letivo) DO NOTHING;
END $$;
REVOKE ALL ON FUNCTION internal.student_year_intake_capture(uuid,uuid,integer,text,uuid,jsonb) FROM PUBLIC,anon,authenticated;

CREATE FUNCTION klasse_private.student_year_intake_get(p_escola_id uuid,p_aluno_id uuid,p_ano_letivo_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE yr int; result jsonb;
BEGIN
 IF auth.uid() IS NULL OR NOT coalesce(public.user_has_role_in_school(p_escola_id,ARRAY['secretaria','admin','admin_escola','staff_admin','admin_secretaria','admin_secretario','diretor']::text[]),false)
 THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE='42501'; END IF;
 SELECT ano INTO yr FROM public.anos_letivos WHERE id=p_ano_letivo_id AND escola_id=p_escola_id;
 IF NOT FOUND OR NOT EXISTS (SELECT 1 FROM public.alunos WHERE id=p_aluno_id AND escola_id=p_escola_id AND deleted_at IS NULL)
 THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE='42501'; END IF;
 SELECT jsonb_build_object('ano_letivo',yr,'source',i.source_kind,'declaration',i.declaration)
 INTO result FROM klasse_private.student_year_intake i
 WHERE i.escola_id=p_escola_id AND i.aluno_id=p_aluno_id AND i.ano_letivo=yr;
 RETURN coalesce(result,jsonb_build_object('ano_letivo',yr,'declaration','{}'::jsonb));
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
