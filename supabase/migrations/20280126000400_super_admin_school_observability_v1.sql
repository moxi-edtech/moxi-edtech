BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '10s';

CREATE SCHEMA IF NOT EXISTS klasse_super_admin_private;
REVOKE ALL ON SCHEMA klasse_super_admin_private FROM PUBLIC, anon;
GRANT USAGE ON SCHEMA klasse_super_admin_private TO authenticated;

CREATE OR REPLACE FUNCTION klasse_super_admin_private.school_observability_v1(
  p_escola_id uuid,
  p_section text,
  p_days integer DEFAULT 1,
  p_limit integer DEFAULT 50,
  p_cursor_at timestamptz DEFAULT NULL,
  p_cursor_id text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
SET statement_timeout = '5s'
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_now timestamptz := statement_timestamp();
  v_since timestamptz;
  v_limit integer := greatest(1, least(coalesce(p_limit, 50), 50));
  v_section text := lower(btrim(coalesce(p_section, '')));
  v_cursor uuid;
  v_access_cursor bigint;
  v_result jsonb;
BEGIN
  IF v_uid IS NULL
     OR NOT coalesce(public.klasse_auth_session_live(), false)
     OR NOT EXISTS (
       SELECT 1 FROM public.profiles p
       WHERE p.user_id = v_uid
         AND p.deleted_at IS NULL
         AND lower(trim(p.role::text)) IN ('super_admin','global_admin','superadmin')
     ) THEN
    RAISE EXCEPTION 'GLOBAL_PROFILE_REQUIRED' USING ERRCODE = '42501';
  END IF;

  IF p_escola_id IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.escolas e
    WHERE e.id = p_escola_id AND e.status = 'ativa'
  ) THEN
    RAISE EXCEPTION 'SCHOOL_NOT_FOUND' USING ERRCODE = '42501';
  END IF;

  IF v_section NOT IN ('summary','presence','access','activity') THEN
    RAISE EXCEPTION 'INVALID_OBSERVABILITY_SECTION' USING ERRCODE = '22023';
  END IF;
  IF p_days IS NULL OR p_days NOT IN (1,7,30) THEN
    RAISE EXCEPTION 'INVALID_OBSERVABILITY_PERIOD' USING ERRCODE = '22023';
  END IF;
  IF p_cursor_id IS NOT NULL AND v_section = 'activity' THEN
    BEGIN
      v_cursor := p_cursor_id::uuid;
    EXCEPTION WHEN invalid_text_representation THEN
      RAISE EXCEPTION 'INVALID_OBSERVABILITY_CURSOR' USING ERRCODE = '22023';
    END;
  ELSIF p_cursor_id IS NOT NULL AND v_section = 'access' THEN
    BEGIN
      v_access_cursor := p_cursor_id::bigint;
    EXCEPTION WHEN invalid_text_representation THEN
      RAISE EXCEPTION 'INVALID_OBSERVABILITY_CURSOR' USING ERRCODE = '22023';
    END;
  END IF;
  v_since := v_now - make_interval(days => p_days);

  IF v_section = 'summary' THEN
    SELECT jsonb_build_object(
      'ok', true, 'section', v_section, 'as_of', v_now,
      'school', jsonb_build_object('id',e.id,'nome',e.nome,'status',e.status,'plano_atual',e.plano_atual,'onboarding_finalizado',e.onboarding_finalizado),
      'school_metrics', to_jsonb(sm),
      'audit_metrics', to_jsonb(am),
      'freshness', jsonb_build_object(
        'school_metrics', 'scheduled_read_model',
        'audit_metrics', 'scheduled_read_model'
      )
    )
    INTO v_result
    FROM public.escolas e
    LEFT JOIN internal.mv_super_admin_escola_metrics sm ON sm.escola_id = e.id
    LEFT JOIN internal.mv_super_admin_audit_metrics am ON am.escola_id = e.id
    WHERE e.id = p_escola_id;
    RETURN v_result;
  END IF;

  IF v_section = 'presence' THEN
    SELECT jsonb_build_object(
      'ok', true, 'section', v_section, 'as_of', v_now,
      'window_seconds', 300,
      'items', coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.last_seen_at DESC, x.user_id),'[]'::jsonb),
      'count', count(*)
    )
    INTO v_result
    FROM (
      SELECT u.user_id, u.last_seen_at, p.nome, p.role::text AS role
      FROM klasse_presence_private.user_presence u
      JOIN public.profiles p ON p.user_id = u.user_id AND p.deleted_at IS NULL
      WHERE u.last_seen_at BETWEEN v_now - interval '5 minutes' AND v_now
        AND coalesce(p.current_escola_id, p.escola_id) = p_escola_id
      ORDER BY u.last_seen_at DESC, u.user_id
      LIMIT v_limit
    ) x;
    RETURN v_result;
  END IF;

  IF v_section = 'access' THEN
    SELECT jsonb_build_object(
      'ok', true, 'section', v_section, 'as_of', v_now, 'days', p_days,
      'login_count', (SELECT count(*) FROM public.audit_logs al
        WHERE al.escola_id = p_escola_id
          AND upper(coalesce(al.action, al.acao, '')) = 'LOGIN'
          AND al.created_at >= v_since AND al.created_at <= v_now),
      'page_view_count', (SELECT count(*) FROM public.audit_logs al
        WHERE al.escola_id = p_escola_id
          AND al.command_center_source = 'portal_report'
          AND al.action = 'PAGE_VIEW'
          AND al.created_at >= v_since AND al.created_at <= v_now),
      'last_login', (SELECT max(al.created_at) FROM public.audit_logs al
        WHERE al.escola_id = p_escola_id
          AND upper(coalesce(al.action, al.acao, '')) = 'LOGIN'),
      'items', coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.created_at DESC, x.id DESC)
        FROM (
          SELECT al.id, al.created_at, coalesce(al.actor_id, al.user_id) AS user_id,
                 p.nome, coalesce(p.role::text, al.actor_role) AS role,
                 al.portal
          FROM public.audit_logs al
          LEFT JOIN public.profiles p ON p.user_id = coalesce(al.actor_id, al.user_id)
          WHERE al.escola_id = p_escola_id
            AND upper(coalesce(al.action, al.acao, '')) = 'LOGIN'
            AND al.created_at >= v_since AND al.created_at <= v_now
            AND (p_cursor_at IS NULL OR (al.created_at, al.id) < (p_cursor_at, coalesce(v_access_cursor, 9223372036854775807)))
          ORDER BY al.created_at DESC, al.id DESC
          LIMIT v_limit
        ) x),'[]'::jsonb)
    )
    INTO v_result;
    RETURN v_result;
  END IF;

  SELECT jsonb_build_object(
    'ok', true, 'section', v_section, 'as_of', v_now, 'days', p_days,
    'source', 'admin_activity_events_curated',
    'items', coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.occurred_at DESC, x.id DESC),'[]'::jsonb)
  )
  INTO v_result
  FROM (
    SELECT e.id, e.occurred_at, e.event_type, e.event_family,
           e.actor_id, CASE WHEN e.actor_id IS NULL THEN 'Sistema' ELSE coalesce(p.nome, 'Utilizador não identificado') END AS actor_name,
           e.actor_role, e.entity_type, e.entity_id,
           CASE
             WHEN e.event_type = 'NOTA_LANCADA_BATCH' THEN 'Lançamento de notas concluído'
             WHEN e.event_type = 'PAGAMENTO_REGISTRADO' THEN 'Pagamento registado'
             WHEN e.event_type = 'DOCUMENTO_EMITIDO' THEN 'Documento emitido'
             WHEN e.event_type LIKE 'MATRICULA_%' THEN 'Actualização de matrícula'
             ELSE initcap(replace(lower(e.event_type), '_', ' '))
           END AS headline
    FROM public.admin_activity_events e
    LEFT JOIN public.profiles p ON p.user_id = e.actor_id
    WHERE e.escola_id = p_escola_id
      AND e.occurred_at >= v_since AND e.occurred_at <= v_now
      AND (p_cursor_at IS NULL OR e.occurred_at < p_cursor_at
        OR (e.occurred_at = p_cursor_at AND (v_cursor IS NULL OR e.id < v_cursor)))
    ORDER BY e.occurred_at DESC, e.id DESC
    LIMIT v_limit
  ) x;
  RETURN v_result;
END;
$$;

CREATE OR REPLACE FUNCTION public.klasse_admin_school_observability_v1(
  p_escola_id uuid,
  p_section text,
  p_days integer DEFAULT 1,
  p_limit integer DEFAULT 50,
  p_cursor_at timestamptz DEFAULT NULL,
  p_cursor_id text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
  SELECT klasse_super_admin_private.school_observability_v1(
    p_escola_id, p_section, p_days, p_limit, p_cursor_at, p_cursor_id
  );
$$;

REVOKE ALL ON FUNCTION klasse_super_admin_private.school_observability_v1(uuid,text,integer,integer,timestamptz,text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.klasse_admin_school_observability_v1(uuid,text,integer,integer,timestamptz,text) FROM PUBLIC, anon, authenticated;
-- The invoker wrapper needs EXECUTE on the guarded private reader.
-- The private schema must remain outside the Data API exposed schemas.
GRANT EXECUTE ON FUNCTION klasse_super_admin_private.school_observability_v1(uuid,text,integer,integer,timestamptz,text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.klasse_admin_school_observability_v1(uuid,text,integer,integer,timestamptz,text) TO authenticated;

COMMIT;
