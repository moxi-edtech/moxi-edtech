BEGIN;

CREATE TABLE public.school_next_year_class_plans (
  escola_id uuid NOT NULL REFERENCES public.escolas(id) ON DELETE CASCADE,
  ano_letivo integer NOT NULL CHECK (ano_letivo BETWEEN 2000 AND 2100),
  turmas jsonb NOT NULL CHECK (
    CASE WHEN jsonb_typeof(turmas) = 'array' THEN jsonb_array_length(turmas) <= 300 ELSE false END
  ),
  rev integer NOT NULL CHECK (rev > 0),
  PRIMARY KEY (escola_id, ano_letivo)
);
ALTER TABLE public.school_next_year_class_plans ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.school_next_year_class_plans FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.school_next_year_class_plan(
  p_escola_id uuid, p_ano_letivo integer, p_rev integer DEFAULT NULL, p_turmas jsonb DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE v_plan public.school_next_year_class_plans;
BEGIN
  IF auth.uid() IS NULL OR p_escola_id IS NULL OR NOT coalesce(public.klasse_auth_session_live(), false)
    OR p_escola_id IS DISTINCT FROM public.current_tenant_escola_id()
    OR NOT EXISTS (
      SELECT 1 FROM public.escola_users e JOIN public.profiles p ON p.user_id = e.user_id
      WHERE e.escola_id = p_escola_id AND e.user_id = auth.uid() AND p.deleted_at IS NULL
        AND e.tenant_type = 'k12'
        AND lower(trim(coalesce(e.papel::text, e.role::text))) IN ('admin_escola','admin','staff_admin','admin_financeiro','diretor')
    )
  THEN RAISE EXCEPTION 'PLAN_FORBIDDEN' USING ERRCODE = '42501'; END IF;

  -- This draft may exist before the new academic year is configured.
  IF p_ano_letivo IS NULL OR p_ano_letivo NOT BETWEEN 2000 AND 2100
    OR NOT EXISTS (SELECT 1 FROM public.anos_letivos y
    WHERE y.escola_id = p_escola_id AND y.ativo IS TRUE AND y.ano = p_ano_letivo - 1 FOR SHARE)
  THEN RAISE EXCEPTION 'PLAN_YEAR_CHANGED' USING ERRCODE = '40001'; END IF;

  IF p_rev IS NULL AND p_turmas IS NULL THEN
    SELECT * INTO v_plan FROM public.school_next_year_class_plans
      WHERE escola_id = p_escola_id AND ano_letivo = p_ano_letivo;
    RETURN jsonb_build_object('rev', coalesce(v_plan.rev, 0), 'turmas', coalesce(v_plan.turmas,'[]'::jsonb));
  END IF;

  IF p_rev IS NULL OR p_rev < 0 OR p_turmas IS NULL OR jsonb_typeof(p_turmas) <> 'array'
  THEN RAISE EXCEPTION 'PLAN_INVALID' USING ERRCODE = '22023'; END IF;
  IF jsonb_array_length(p_turmas) > 300 OR EXISTS (
    SELECT 1 FROM jsonb_array_elements(p_turmas) t
    WHERE CASE WHEN jsonb_typeof(t) = 'object'
      THEN (t - ARRAY['classe_id','nome','turno','sala','vagas']) <> '{}'::jsonb
      ELSE true END
       OR jsonb_typeof(t->'classe_id') IS DISTINCT FROM 'string'
       OR jsonb_typeof(t->'nome') IS DISTINCT FROM 'string'
       OR jsonb_typeof(t->'turno') IS DISTINCT FROM 'string'
       OR jsonb_typeof(t->'sala') IS DISTINCT FROM 'string'
       OR jsonb_typeof(t->'vagas') IS DISTINCT FROM 'number'
       OR coalesce(char_length(trim(t->>'nome')), 0) NOT BETWEEN 1 AND 100
       OR coalesce(char_length(t->>'sala'), 0) > 50
       OR coalesce(t->>'turno','') NOT IN ('Manhã','Tarde','Noite')
       OR coalesce(t->>'vagas','') !~ '^([1-9][0-9]{0,2})$'
       OR NOT EXISTS (
         SELECT 1 FROM public.classes c JOIN public.cursos d ON d.id = c.curso_id AND d.escola_id = c.escola_id
         WHERE c.escola_id = p_escola_id AND c.id::text = t->>'classe_id'
           AND (c.ano_letivo_id IS NULL OR EXISTS (
             SELECT 1 FROM public.anos_letivos y WHERE y.id = c.ano_letivo_id AND y.escola_id = p_escola_id
               AND y.ano IN (p_ano_letivo - 1, p_ano_letivo)
           ))
       )
  ) OR EXISTS (
    SELECT 1 FROM jsonb_array_elements(p_turmas) t
    GROUP BY t->>'classe_id', t->>'turno', lower(trim(t->>'nome')) HAVING count(*) > 1
  ) THEN RAISE EXCEPTION 'PLAN_INVALID' USING ERRCODE = '22023'; END IF;

  IF p_rev = 0 THEN
    INSERT INTO public.school_next_year_class_plans (escola_id, ano_letivo, turmas, rev)
      VALUES (p_escola_id, p_ano_letivo, p_turmas, 1)
      ON CONFLICT DO NOTHING RETURNING * INTO v_plan;
  ELSE
    UPDATE public.school_next_year_class_plans SET turmas = p_turmas, rev = rev + 1
      WHERE escola_id = p_escola_id AND ano_letivo = p_ano_letivo AND rev = p_rev
      RETURNING * INTO v_plan;
  END IF;
  IF NOT FOUND THEN RAISE EXCEPTION 'PLAN_STALE' USING ERRCODE = '40001'; END IF;
  RETURN jsonb_build_object('rev', v_plan.rev, 'turmas', v_plan.turmas);
END;
$$;
REVOKE ALL ON FUNCTION public.school_next_year_class_plan(uuid,integer,integer,jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.school_next_year_class_plan(uuid,integer,integer,jsonb) TO authenticated;

COMMIT;
