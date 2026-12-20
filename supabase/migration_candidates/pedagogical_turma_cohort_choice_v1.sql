-- Forward-only candidate. Preserve the installed function, ACL and object guards.
BEGIN;
DO $cohort_choice$
DECLARE
  v_sig regprocedure := 'public.curriculo_set_turma_cohort_choice(uuid,uuid,uuid,jsonb)'::regprocedure;
  v_source text := pg_get_functiondef(v_sig);
  v_old constant text := $old$OR NOT COALESCE(public.user_has_role_in_school(p_escola_id,
      ARRAY['admin_escola','admin','admin_financeiro','admin_secretaria','diretor','super_admin','global_admin']),false)$old$;
  v_new constant text := $new$OR NOT (
      COALESCE(public.user_has_role_in_school(p_escola_id,
        ARRAY['admin_escola','admin','admin_financeiro','admin_secretaria','diretor','super_admin','global_admin']),false)
      OR (EXISTS (SELECT 1 FROM public.escola_users eu
           WHERE eu.escola_id = p_escola_id AND eu.user_id = v_actor
             AND eu.papel::text = 'diretor_pedagogico')
          AND COALESCE(public.curriculo_self_service_allowed_v1(p_escola_id), false))
    )$new$;
BEGIN
  IF strpos(v_source, v_old) = 0
     OR (length(v_source) - length(replace(v_source, v_old, ''))) <> length(v_old)
     OR strpos(v_source, 'cc_security.allowed_turma(') = 0
     OR strpos(v_source, 'CURRICULAR_COHORT_OFFERING_REVIEW_REQUIRED') = 0
  THEN RAISE EXCEPTION 'COHORT_CHOICE_BASELINE_CHANGED'; END IF;
  EXECUTE replace(v_source, v_old, v_new);
END
$cohort_choice$;
COMMIT;
