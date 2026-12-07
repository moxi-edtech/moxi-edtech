CREATE FUNCTION klasse_private.student_import_preflight(p_import_id uuid, p_escola_id uuid, p_revision uuid)
RETURNS TABLE (total integer, ano_letivo integer)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT (SELECT public.klasse_auth_session_live())
     OR NOT coalesce(public.user_has_role_in_school(p_escola_id,
       ARRAY['secretaria','secretaria_financeiro','admin_financeiro','admin','admin_escola','staff_admin']::text[]), false)
     OR NOT EXISTS (
       SELECT 1 FROM public.import_migrations m
       WHERE m.id = p_import_id AND m.escola_id = p_escola_id
         AND m.staging_revision = p_revision AND m.status = 'validado'
         AND (m.created_by = auth.uid() OR public.is_staff_escola(m.escola_id))
     ) THEN
    RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
  SELECT count(*)::integer, min(s.ano_letivo)::integer
  FROM public.staging_alunos s
  WHERE s.import_id = p_import_id AND s.escola_id = p_escola_id
  HAVING count(*) = count(s.ano_letivo)
     AND min(s.ano_letivo) = max(s.ano_letivo)
     AND min(s.ano_letivo) BETWEEN 2000 AND 2100;
END;
$$;

CREATE FUNCTION public.student_import_preflight(p_import_id uuid, p_escola_id uuid, p_revision uuid)
RETURNS TABLE (total integer, ano_letivo integer)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $$
  SELECT * FROM klasse_private.student_import_preflight(p_import_id, p_escola_id, p_revision);
$$;

REVOKE ALL ON FUNCTION klasse_private.student_import_preflight(uuid, uuid, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.student_import_preflight(uuid, uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION klasse_private.student_import_preflight(uuid, uuid, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.student_import_preflight(uuid, uuid, uuid) TO authenticated;
