-- Scoped enrichment of the canonical academic teacher page.
-- No contacts, auth timestamps or salary/RH fields are returned in bulk.
BEGIN;
SET LOCAL lock_timeout='3s';
DO $preflight$
BEGIN
 IF md5(pg_get_functiondef('public.klasse_pedagogical_teachers_page_v1(uuid,text,integer,integer)'::regprocedure))
 IS DISTINCT FROM '836437d15e02e90764409674c6d9cbe9'
 OR md5(pg_get_functiondef('klasse_private.school_grade_progress_v1(uuid,uuid,uuid,text,text,integer,uuid)'::regprocedure))
 IS DISTINCT FROM '447cafaad85e99ee0e5b722600548327'
 THEN RAISE EXCEPTION 'TEACHER_DIRECTORY_BASELINE_DRIFT'; END IF;
END $preflight$;

-- Reuse the same academic reader. Absent/unaligned period is not zero.
CREATE FUNCTION klasse_private.teacher_directory_grade_summary_v1(p_school uuid,p_year uuid,p_period uuid,p_professor uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path='' AS $grade$
BEGIN
 RETURN klasse_private.school_grade_progress_v1(p_school,p_year,p_period,'','todos',0,p_professor)->'summary';
EXCEPTION WHEN insufficient_privilege OR check_violation OR object_not_in_prerequisite_state OR invalid_parameter_value THEN
 RETURN NULL;
END
$grade$;
REVOKE ALL ON FUNCTION klasse_private.teacher_directory_grade_summary_v1(uuid,uuid,uuid,uuid)
 FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.klasse_pedagogical_teacher_directory_v1(
 p_school uuid,p_query text DEFAULT '',p_page integer DEFAULT 1,p_limit integer DEFAULT 50
) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $directory$
DECLARE base jsonb; actor jsonb; v_year uuid; v_year_number integer; v_period uuid;
 v_grade boolean; v_credentials boolean; v_full boolean; rotation jsonb; result jsonb;
BEGIN
 PERFORM klasse_private.assert_pedagogical_private_reader(p_school,'teachers.read');
 IF public.klasse_auth_session_live() IS DISTINCT FROM true THEN
  RAISE EXCEPTION 'PEDAGOGICAL_READ_FORBIDDEN' USING ERRCODE='42501';
 END IF;
 actor:=klasse_private.institutional_membership_authority(p_school);
 base:=public.klasse_pedagogical_teachers_page_v1(p_school,p_query,p_page,p_limit);
 v_full:=cc_security.is_enforced(p_school) IS FALSE;
 v_grade:=coalesce(actor->'capabilities' ? 'grades.read',false)
    AND klasse_private.pedagogical_grade_allowed(p_school,'grades.read');
 rotation:=public.klasse_password_rotation_status();
 v_credentials:=v_full AND public.klasse_pedagogical_teacher_profile_actor_v1(p_school,auth.uid())
    AND rotation->>'required'='false' AND rotation->>'session_stale'='false';
 SELECT y.id,y.ano INTO v_year,v_year_number FROM public.anos_letivos y
 WHERE y.escola_id=p_school AND y.ativo AND y.arquivado_em IS NULL
 ORDER BY y.data_inicio DESC NULLS LAST,y.ano DESC,y.id LIMIT 1;
 IF v_grade AND v_year IS NOT NULL THEN
  SELECT p.id INTO v_period FROM public.periodos_letivos p WHERE p.escola_id=p_school
   AND p.ano_letivo_id=v_year AND p.tipo='TRIMESTRE' AND p.offering_id IS NULL
   AND p.data_inicio<=(now() AT TIME ZONE 'Africa/Luanda')::date
   ORDER BY p.data_inicio DESC,p.numero DESC,p.id LIMIT 1;
 END IF;

 WITH page AS MATERIALIZED (
  SELECT j.value AS item,j.ordinality AS ord,(j.value->>'user_id')::uuid AS user_id,
         (j.value->>'professor_id')::uuid AS professor_id
  FROM jsonb_array_elements(base->'items') WITH ORDINALITY j
 ), auth_scope AS MATERIALIZED (
  SELECT p.*,coalesce(v_credentials AND p.user_id IS DISTINCT FROM auth.uid()
      AND public.klasse_teacher_credentials_target_v1(p_school,p.user_id),false) AS credentials_allowed
  FROM page p
 ), assignments AS MATERIALIZED (
  SELECT p.ord,t.id AS turma_id,coalesce(t.nome,t.turma_codigo) AS turma_nome,
     cm.disciplina_id,dc.nome AS disciplina_nome,
     max(coalesce(td.carga_horaria_semanal,cm.carga_horaria_semanal))::integer AS carga
  FROM auth_scope p
  JOIN public.turmas t ON t.escola_id=p_school AND t.session_id=v_year
    AND t.ano_letivo_id=v_year AND t.ano_letivo=v_year_number
  JOIN public.turma_disciplinas td ON td.escola_id=t.escola_id AND td.turma_id=t.id
  JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=t.escola_id
    AND cm.curso_id=t.curso_id AND cm.classe_id=t.classe_id AND cm.ativo
  JOIN public.curso_curriculos pub ON pub.id=cm.curso_curriculo_id AND pub.escola_id=t.escola_id
    AND pub.ano_letivo_id=v_year AND pub.status='published'
  LEFT JOIN public.disciplinas_catalogo dc ON dc.id=cm.disciplina_id AND dc.escola_id=t.escola_id
  WHERE p.professor_id IS NOT NULL AND cc_security.allowed_turma(p_school,t.id,v_year_number)
    AND (td.professor_id=p.professor_id OR EXISTS(
      SELECT 1 FROM public.turma_disciplinas_professores link
      WHERE link.escola_id=p_school AND link.turma_id=t.id AND link.disciplina_id=cm.disciplina_id
        AND link.professor_id=p.professor_id))
  GROUP BY p.ord,t.id,coalesce(t.nome,t.turma_codigo),cm.disciplina_id,dc.nome
 ), by_teacher AS (
  SELECT a.ord,jsonb_agg(jsonb_build_object('turma_id',a.turma_id,'turma_nome',a.turma_nome,
    'disciplina_nome',a.disciplina_nome,'carga_horaria_semanal',a.carga)
    ORDER BY a.turma_nome,a.disciplina_nome,a.turma_id,a.disciplina_id) AS items
  FROM assignments a GROUP BY a.ord
 ), checked AS MATERIALIZED (
  SELECT p.*,a.items AS assignments,
    CASE WHEN p.credentials_allowed AND u.id IS NOT NULL THEN u.last_sign_in_at IS NOT NULL END AS has_login,
    CASE WHEN NOT p.credentials_allowed OR u.id IS NULL THEN NULL
         WHEN u.banned_until>statement_timestamp() THEN 'blocked'
         WHEN u.email_confirmed_at IS NULL THEN 'unconfirmed' ELSE 'confirmed' END AS access,
    CASE WHEN u.id IS NOT NULL AND p.credentials_allowed THEN coalesce(pr.required,false) END AS must_change,
    CASE WHEN v_full AND v_year IS NOT NULL AND p.professor_id IS NOT NULL AND actor->'capabilities' ? 'teachers.workload.manage'
         THEN (SELECT to_jsonb(w) FROM public.teacher_weekly_load_internal(p_school,v_year,p.professor_id) w) END AS workload,
    CASE WHEN v_grade AND v_period IS NOT NULL AND p.professor_id IS NOT NULL AND a.items IS NOT NULL
         THEN klasse_private.teacher_directory_grade_summary_v1(p_school,v_year,v_period,p.professor_id) END AS grades
  FROM auth_scope p
  LEFT JOIN by_teacher a ON a.ord=p.ord
  LEFT JOIN public.profiles pf ON pf.user_id=p.user_id AND p.credentials_allowed AND pf.deleted_at IS NULL
  LEFT JOIN auth.users u ON u.id=p.user_id AND p.credentials_allowed AND u.deleted_at IS NULL
    AND nullif(lower(btrim(u.email)),'')=nullif(lower(btrim(coalesce(nullif(pf.email_auth,''),pf.email))),'')
  LEFT JOIN LATERAL (
    SELECT x.completed_at IS NULL AS required FROM klasse_auth_security.password_rotations x
    WHERE x.user_id=u.id ORDER BY x.event_id DESC LIMIT 1
  ) pr ON true
 )
 SELECT coalesce(jsonb_agg(c.item || jsonb_build_object(
  'atribuicoes',CASE WHEN v_year IS NOT NULL AND c.professor_id IS NOT NULL THEN coalesce(c.assignments,'[]'::jsonb) END,
  'carga_horaria_real',c.workload->'tempos','carga_lectiva_minutos',c.workload->'minutos',
  'has_logged_in',c.has_login,'access_state',c.access,'password_change_required',c.must_change,
  'credentials_allowed',c.credentials_allowed,
  'pendencias_total',CASE WHEN c.grades IS NOT NULL AND (c.grades->>'indisponivel')::int=0 AND
    ((c.grades->>'concluida')::int+(c.grades->>'por_concluir')::int+(c.grades->>'notas_pendentes')::int+(c.grades->>'sem_alunos')::int)>=jsonb_array_length(c.assignments)
    THEN (c.grades->>'notas_pendentes')::int END,
  'compliance_status',CASE WHEN c.grades IS NULL OR (c.grades->>'indisponivel')::int>0 OR
    ((c.grades->>'concluida')::int+(c.grades->>'por_concluir')::int+(c.grades->>'notas_pendentes')::int+(c.grades->>'sem_alunos')::int)<jsonb_array_length(c.assignments) THEN NULL
    WHEN (c.grades->>'notas_pendentes')::int>0 THEN 'PENDING_MAC' ELSE 'OK' END
 ) ORDER BY c.ord),'[]'::jsonb) INTO result FROM checked c;
 RETURN jsonb_set(base,'{items}',result);
END
$directory$;
REVOKE ALL ON FUNCTION public.klasse_pedagogical_teacher_directory_v1(uuid,text,integer,integer)
 FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.klasse_pedagogical_teacher_directory_v1(uuid,text,integer,integer) TO authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
