BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '10s';

DROP FUNCTION IF EXISTS public.klasse_admin_school_observability_v1(uuid,text,integer,integer,timestamptz,text);
DROP FUNCTION IF EXISTS klasse_super_admin_private.school_observability_v1(uuid,text,integer,integer,timestamptz,text);

CREATE OR REPLACE FUNCTION klasse_super_admin_private.school_observability_v1(
  p_escola_id uuid,
  p_section text,
  p_days integer DEFAULT 1,
  p_limit integer DEFAULT 50,
  p_cursor_at timestamptz DEFAULT NULL,
  p_cursor_id text DEFAULT NULL,
  p_from_date date DEFAULT NULL,
  p_to_date date DEFAULT NULL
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
  v_tz constant text := 'Africa/Luanda';
  v_since timestamptz;
  v_until timestamptz;
  v_mode text;
  v_period jsonb;
  v_limit integer := greatest(1, least(coalesce(p_limit, 50), 50));
  v_section text := lower(btrim(coalesce(p_section, '')));
  v_cursor uuid;
  v_access_cursor bigint;
  v_users_cursor text;
  v_adoption_cursor uuid;
  v_errors_has_cursor boolean := false;
  v_errors_cursor_route text;
  v_errors_cursor_status integer;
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

  IF v_section NOT IN ('summary','presence','access','activity','users','errors','modules','adoption') THEN
    RAISE EXCEPTION 'INVALID_OBSERVABILITY_SECTION' USING ERRCODE = '22023';
  END IF;
  IF p_days IS NULL OR p_days NOT IN (1,7,30) THEN
    RAISE EXCEPTION 'INVALID_OBSERVABILITY_PERIOD' USING ERRCODE = '22023';
  END IF;
  IF (p_from_date IS NULL) <> (p_to_date IS NULL) THEN
    RAISE EXCEPTION 'INVALID_OBSERVABILITY_RANGE' USING ERRCODE = '22023';
  END IF;

  IF p_from_date IS NOT NULL THEN
    IF p_to_date <= p_from_date OR (p_to_date - p_from_date) > 31 THEN
      RAISE EXCEPTION 'INVALID_OBSERVABILITY_RANGE' USING ERRCODE = '22023';
    END IF;
    v_since := p_from_date::timestamp AT TIME ZONE v_tz;
    v_until := p_to_date::timestamp AT TIME ZONE v_tz;
    v_mode := 'explicit';
  ELSE
    v_since := v_now - make_interval(days => p_days);
    v_until := v_now;
    v_mode := 'rolling';
  END IF;
  v_period := jsonb_build_object(
    'mode', v_mode,
    'from', v_since,
    'to', v_until,
    'timezone', v_tz,
    'days', CASE WHEN v_mode = 'rolling' THEN p_days END
  );

  IF v_section = 'activity' AND p_cursor_id IS NOT NULL THEN
    BEGIN
      v_cursor := p_cursor_id::uuid;
    EXCEPTION WHEN invalid_text_representation THEN
      RAISE EXCEPTION 'INVALID_OBSERVABILITY_CURSOR' USING ERRCODE = '22023';
    END;
  ELSIF v_section = 'access' AND p_cursor_id IS NOT NULL THEN
    BEGIN
      v_access_cursor := p_cursor_id::bigint;
    EXCEPTION WHEN invalid_text_representation THEN
      RAISE EXCEPTION 'INVALID_OBSERVABILITY_CURSOR' USING ERRCODE = '22023';
    END;
  ELSIF v_section = 'users' THEN
    IF (p_cursor_id IS NULL) <> (p_cursor_at IS NULL) THEN
      RAISE EXCEPTION 'INVALID_OBSERVABILITY_CURSOR' USING ERRCODE = '22023';
    END IF;
    IF p_cursor_id IS NOT NULL THEN
      IF lower(p_cursor_id) = 'system' THEN
        v_users_cursor := 'system';
      ELSIF p_cursor_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
        v_users_cursor := (p_cursor_id::uuid)::text;
      ELSE
        RAISE EXCEPTION 'INVALID_OBSERVABILITY_CURSOR' USING ERRCODE = '22023';
      END IF;
    END IF;
  ELSIF v_section = 'adoption' THEN
    IF (p_cursor_id IS NULL) <> (p_cursor_at IS NULL) THEN
      RAISE EXCEPTION 'INVALID_OBSERVABILITY_CURSOR' USING ERRCODE = '22023';
    END IF;
    IF p_cursor_id IS NOT NULL THEN
      BEGIN
        v_adoption_cursor := p_cursor_id::uuid;
      EXCEPTION WHEN invalid_text_representation THEN
        RAISE EXCEPTION 'INVALID_OBSERVABILITY_CURSOR' USING ERRCODE = '22023';
      END;
    END IF;
  ELSIF v_section = 'errors' THEN
    IF (p_cursor_id IS NULL) <> (p_cursor_at IS NULL) THEN
      RAISE EXCEPTION 'INVALID_OBSERVABILITY_CURSOR' USING ERRCODE = '22023';
    END IF;
    IF p_cursor_id IS NOT NULL THEN
      IF p_cursor_id !~ '^[1-5][0-9]{2} /[A-Za-z0-9_./\[\]-]+$' OR length(p_cursor_id) > 200 THEN
        RAISE EXCEPTION 'INVALID_OBSERVABILITY_CURSOR' USING ERRCODE = '22023';
      END IF;
      v_errors_cursor_status := split_part(p_cursor_id, ' ', 1)::integer;
      v_errors_cursor_route := substr(p_cursor_id, strpos(p_cursor_id, ' ') + 1);
      IF v_errors_cursor_route NOT IN (
        '/professor/[...unmatched]','/escola/[id]/professor/[...unmatched]','/api/professor/[...unmatched]',
        '/api/professor/atividades/[id]','/api/professor/atividades/[id]/entregas/[entregaId]',
        '/api/professor/materiais-pedagogicos/[id]','/api/professor/pedagogia/interventions',
        '/api/professor/aulas/finalizar','/api/professor/aulas/iniciar','/api/professor/pauta',
        '/api/professor/periodos','/api/professor/presencas','/api/professor/profile',
        '/api/professor/turmas/[id]/horario'
      ) THEN
        RAISE EXCEPTION 'INVALID_OBSERVABILITY_CURSOR' USING ERRCODE = '22023';
      END IF;
      v_errors_has_cursor := true;
    END IF;
  ELSIF v_section = 'modules' AND (p_cursor_at IS NOT NULL OR p_cursor_id IS NOT NULL) THEN
    RAISE EXCEPTION 'INVALID_OBSERVABILITY_CURSOR' USING ERRCODE = '22023';
  END IF;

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
      'ok', true, 'section', v_section, 'as_of', v_now, 'days', p_days, 'period', v_period,
      'login_count', (SELECT count(*) FROM public.audit_logs al
        WHERE al.escola_id = p_escola_id
          AND upper(coalesce(al.action, al.acao, '')) = 'LOGIN'
          AND al.created_at >= v_since AND al.created_at < v_until),
      'page_view_count', (SELECT count(*) FROM public.audit_logs al
        WHERE al.escola_id = p_escola_id
          AND al.command_center_source = 'portal_report'
          AND al.action = 'PAGE_VIEW'
          AND al.created_at >= v_since AND al.created_at < v_until),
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
            AND al.created_at >= v_since AND al.created_at < v_until
            AND (p_cursor_at IS NULL OR (al.created_at, al.id) < (p_cursor_at, coalesce(v_access_cursor, 9223372036854775807)))
          ORDER BY al.created_at DESC, al.id DESC
          LIMIT v_limit
        ) x),'[]'::jsonb)
    )
    INTO v_result;
    RETURN v_result;
  END IF;

  IF v_section = 'activity' THEN
    SELECT jsonb_build_object(
      'ok', true, 'section', v_section, 'as_of', v_now, 'days', p_days, 'period', v_period,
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
        AND e.occurred_at >= v_since AND e.occurred_at < v_until
        AND (p_cursor_at IS NULL OR e.occurred_at < p_cursor_at
          OR (e.occurred_at = p_cursor_at AND (v_cursor IS NULL OR e.id < v_cursor)))
      ORDER BY e.occurred_at DESC, e.id DESC
      LIMIT v_limit
    ) x;
    RETURN v_result;
  END IF;

  IF v_section = 'users' THEN
    WITH ev AS (
      SELECT e.actor_id, e.event_type, count(*)::int AS n, max(e.occurred_at) AS last_at
      FROM public.admin_activity_events e
      WHERE e.escola_id = p_escola_id
        AND e.occurred_at >= v_since AND e.occurred_at < v_until
      GROUP BY e.actor_id, e.event_type
    ), ev_actor AS (
      SELECT ev.actor_id,
             coalesce(ev.actor_id::text, 'system') AS actor_key,
             sum(ev.n)::int AS operation_count,
             max(ev.last_at) AS last_op_at,
             jsonb_object_agg(ev.event_type, ev.n) AS operations
      FROM ev
      GROUP BY ev.actor_id
    ), ac AS (
      SELECT coalesce(al.actor_id, al.user_id) AS actor_id,
             count(*) FILTER (WHERE upper(coalesce(al.action, al.acao, '')) = 'LOGIN')::int AS logins,
             count(*) FILTER (WHERE al.command_center_source = 'portal_report' AND al.action = 'PAGE_VIEW')::int AS page_views,
             max(al.created_at) AS last_access_at
      FROM public.audit_logs al
      WHERE al.escola_id = p_escola_id
        AND al.created_at >= v_since AND al.created_at < v_until
        AND coalesce(al.actor_id, al.user_id) IS NOT NULL
        AND (upper(coalesce(al.action, al.acao, '')) = 'LOGIN'
             OR (al.command_center_source = 'portal_report' AND al.action = 'PAGE_VIEW'))
      GROUP BY coalesce(al.actor_id, al.user_id)
    ), latest_role AS (
      SELECT DISTINCT ON (coalesce(e.actor_id::text, 'system'))
             coalesce(e.actor_id::text, 'system') AS actor_key,
             e.actor_role
      FROM public.admin_activity_events e
      WHERE e.escola_id = p_escola_id
        AND e.occurred_at >= v_since AND e.occurred_at < v_until
        AND e.actor_role IS NOT NULL
      ORDER BY coalesce(e.actor_id::text, 'system'), e.occurred_at DESC, e.id DESC
    ), actors AS (
      SELECT coalesce(e.actor_id, a.actor_id) AS actor_id,
             coalesce(e.actor_key, a.actor_id::text, 'system') AS actor_key,
             coalesce(e.operation_count, 0) AS operation_count,
             coalesce(e.operations, '{}'::jsonb) AS operations,
             coalesce(e.last_op_at, '-infinity'::timestamptz) AS last_op_at,
             coalesce(a.logins, 0) AS logins,
             coalesce(a.page_views, 0) AS page_views,
             coalesce(a.last_access_at, '-infinity'::timestamptz) AS last_access_at
      FROM ev_actor e
      FULL OUTER JOIN ac a ON a.actor_id = e.actor_id
    ), enriched AS (
      SELECT ar.actor_id, ar.actor_key,
             CASE WHEN ar.actor_id IS NULL THEN 'automatic'
                  WHEN p.user_id IS NULL THEN 'unknown'
                  ELSE 'user' END AS actor_kind,
             coalesce(nullif(btrim(p.nome), ''),
                      CASE WHEN ar.actor_id IS NULL THEN 'Sistema' ELSE 'Utilizador não identificado' END) AS name,
             coalesce(p.role::text, lr.actor_role) AS role,
             ar.operation_count, ar.operations, ar.logins, ar.page_views,
             greatest(ar.last_op_at, ar.last_access_at) AS last_activity_at
      FROM actors ar
      LEFT JOIN public.profiles p ON p.user_id = ar.actor_id AND p.deleted_at IS NULL
      LEFT JOIN latest_role lr ON lr.actor_key = ar.actor_key
    ), ranked AS (
      SELECT * FROM enriched
      WHERE p_cursor_id IS NULL
         OR (last_activity_at, actor_key) < (p_cursor_at, v_users_cursor)
      ORDER BY last_activity_at DESC, actor_key DESC
      LIMIT v_limit + 1
    ), shown AS (
      SELECT * FROM ranked ORDER BY last_activity_at DESC, actor_key DESC LIMIT v_limit
    ), page_items AS (
      SELECT actor_id, actor_key, actor_kind, name, role, operation_count, operations, logins, page_views, last_activity_at
      FROM shown
    )
    SELECT jsonb_build_object(
      'ok', true, 'section', v_section, 'as_of', v_now, 'days', p_days, 'period', v_period,
      'source', 'admin_activity_events+audit_logs_validated_access',
      'provenance', jsonb_build_object(
        'operations', 'admin_activity_events_curated',
        'logins', 'audit_logs:LOGIN',
        'page_views', 'audit_logs:portal_report:PAGE_VIEW',
        'unverified_audit_rows_excluded', true
      ),
      'items', coalesce((SELECT jsonb_agg(to_jsonb(pi) - 'actor_key' ORDER BY pi.last_activity_at DESC, pi.actor_key DESC) FROM page_items pi), '[]'::jsonb),
      'count', (SELECT count(*)::int FROM shown),
      'has_more', (SELECT count(*)::int FROM ranked) > v_limit,
      'next_cursor', CASE WHEN (SELECT count(*)::int FROM ranked) > v_limit THEN
        (SELECT jsonb_build_object('at', s.last_activity_at, 'id', s.actor_key)
         FROM shown s ORDER BY s.last_activity_at ASC, s.actor_key ASC LIMIT 1) END
    ) INTO v_result;
    RETURN v_result;
  END IF;

  IF v_section = 'errors' THEN
    WITH allowed(route) AS (
      VALUES
        ('/professor/[...unmatched]'),
        ('/escola/[id]/professor/[...unmatched]'),
        ('/api/professor/[...unmatched]'),
        ('/api/professor/atividades/[id]'),
        ('/api/professor/atividades/[id]/entregas/[entregaId]'),
        ('/api/professor/materiais-pedagogicos/[id]'),
        ('/api/professor/pedagogia/interventions'),
        ('/api/professor/aulas/finalizar'),
        ('/api/professor/aulas/iniciar'),
        ('/api/professor/pauta'),
        ('/api/professor/periodos'),
        ('/api/professor/presencas'),
        ('/api/professor/profile'),
        ('/api/professor/turmas/[id]/horario')
    ), raw AS (
      SELECT al.entity AS route,
             CASE WHEN (al.details->>'status') ~ '^[1-5][0-9]{2}$'
                  THEN (al.details->>'status')::int ELSE 404 END AS status,
             al.created_at
      FROM public.audit_logs al
      JOIN allowed r ON r.route = al.entity
      WHERE al.escola_id = p_escola_id
        AND al.command_center_source = 'server_operation'
        AND al.tabela = 'http_404'
        AND al.created_at >= v_since AND al.created_at < v_until
    ), grouped AS (
      SELECT route, status, count(*)::int AS count, max(created_at) AS last_occurred_at
      FROM raw GROUP BY route, status
    ), ranked AS (
      SELECT * FROM grouped
      WHERE NOT v_errors_has_cursor
         OR (last_occurred_at, route, status) < (p_cursor_at, v_errors_cursor_route, v_errors_cursor_status)
      ORDER BY last_occurred_at DESC, route DESC, status DESC
      LIMIT v_limit + 1
    ), shown AS (
      SELECT * FROM ranked ORDER BY last_occurred_at DESC, route DESC, status DESC LIMIT v_limit
    )
    SELECT jsonb_build_object(
      'ok', true, 'section', v_section, 'as_of', v_now, 'days', p_days, 'period', v_period,
      'source', 'audit_logs:server_operation:http_404',
      'semantics', 'grouped_by_normalized_route_and_status',
      'coverage', jsonb_build_object(
        'status', 'partial',
        'instrumented_routes', (SELECT jsonb_agg(route ORDER BY route) FROM allowed),
        'uncovered', 'Falhas 5xx, timeouts e erros fora da instrumentação http_404 não são persistidos; ausência de registos não prova ausência de erros.'
      ),
      'total_errors', (SELECT coalesce(sum(count), 0)::int FROM grouped),
      'items', coalesce((SELECT jsonb_agg(to_jsonb(s) ORDER BY s.last_occurred_at DESC, s.route DESC, s.status DESC) FROM shown s), '[]'::jsonb),
      'count', (SELECT count(*)::int FROM shown),
      'has_more', (SELECT count(*)::int FROM ranked) > v_limit,
      'next_cursor', CASE WHEN (SELECT count(*)::int FROM ranked) > v_limit THEN
        (SELECT jsonb_build_object('at', s.last_occurred_at, 'id', s.status::text || ' ' || s.route)
         FROM shown s ORDER BY s.last_occurred_at ASC, s.route ASC, s.status ASC LIMIT 1) END
    ) INTO v_result;
    RETURN v_result;
  END IF;

  IF v_section = 'modules' THEN
    WITH curated AS (
      SELECT e.event_type, e.event_family, e.actor_id, e.occurred_at
      FROM public.admin_activity_events e
      WHERE e.escola_id = p_escola_id
        AND e.occurred_at >= v_since AND e.occurred_at < v_until
    ), ev_agg AS (
      SELECT CASE c.event_family
               WHEN 'academico' THEN 'notas'
               WHEN 'financeiro' THEN 'pagamentos'
               WHEN 'secretaria' THEN 'matriculas'
               WHEN 'documentos' THEN 'documentos'
               ELSE 'outros' END AS module,
             count(*)::int AS events,
             count(DISTINCT c.actor_id)::int AS actors,
             max(c.occurred_at) AS last_at
      FROM curated c
      GROUP BY 1
    ), pag AS (
      SELECT count(*)::int AS operations,
             count(DISTINCT m.aluno_id)::int AS entities,
             max(p.created_at) AS last_at
      FROM public.pagamentos p
      LEFT JOIN public.mensalidades m ON m.id = p.mensalidade_id
      WHERE p.escola_id = p_escola_id
        AND p.created_at >= v_since AND p.created_at < v_until
    ), mat AS (
      SELECT count(*)::int AS operations,
             count(DISTINCT m.aluno_id)::int AS entities,
             max(m.created_at) AS last_at
      FROM public.matriculas m
      WHERE m.escola_id = p_escola_id
        AND m.created_at >= v_since AND m.created_at < v_until
    ), doc AS (
      SELECT count(*)::int AS operations,
             count(DISTINCT d.aluno_id)::int AS entities,
             max(d.created_at) AS last_at
      FROM public.documentos_emitidos d
      WHERE d.escola_id = p_escola_id
        AND d.created_at >= v_since AND d.created_at < v_until
    ), hor AS (
      SELECT count(*)::int AS operations,
             count(DISTINCT h.turma_id)::int AS entities,
             count(DISTINCT h.created_by)::int AS actors,
             max(h.created_at) AS last_at
      FROM public.horario_eventos h
      WHERE h.escola_id = p_escola_id
        AND h.created_at >= v_since AND h.created_at < v_until
    ), atr AS (
      SELECT count(*)::int AS operations,
             count(DISTINCT t.turma_id)::int AS entities,
             max(t.created_at) AS last_at
      FROM public.turma_disciplinas_professores t
      WHERE t.escola_id = p_escola_id
        AND t.created_at >= v_since AND t.created_at < v_until
    ), notas_fact AS (
      SELECT count(DISTINCT td.turma_id)::int AS entities,
             max(n.created_at) AS last_at
      FROM public.notas n
      JOIN public.avaliacoes a ON a.id = n.avaliacao_id
      JOIN public.turma_disciplinas_professores td ON td.id = a.turma_disciplina_id
      WHERE n.escola_id = p_escola_id
        AND n.created_at >= v_since AND n.created_at < v_until
    ), rows AS (
      SELECT 1 AS ord, 'notas'::text AS module, 'Notas'::text AS label,
             'admin_activity_events+notas'::text AS source,
             coalesce((SELECT events FROM ev_agg WHERE module = 'notas'), 0)::int AS events,
             (SELECT count(*)::int FROM curated c WHERE c.event_type IN ('NOTA_LANCADA_BATCH','FREQUENCIA_LANCADA_BATCH')) AS operations,
             (SELECT entities FROM notas_fact) AS unique_entities,
             coalesce((SELECT actors FROM ev_agg WHERE module = 'notas'), 0)::int AS actors,
             greatest((SELECT last_at FROM ev_agg WHERE module = 'notas'), (SELECT last_at FROM notas_fact)) AS last_activity_at,
             'Eventos curados académicos; operações = lançamentos de notas/presenças (lote conta 1); entidades únicas = turmas com notas criadas no período.'::text AS semantics,
             'partial'::text AS coverage
      UNION ALL
      SELECT 2, 'pagamentos', 'Pagamentos', 'admin_activity_events+pagamentos',
             coalesce((SELECT events FROM ev_agg WHERE module = 'pagamentos'), 0)::int,
             (SELECT operations FROM pag),
             (SELECT entities FROM pag),
             coalesce((SELECT actors FROM ev_agg WHERE module = 'pagamentos'), 0)::int,
             greatest((SELECT last_at FROM ev_agg WHERE module = 'pagamentos'), (SELECT last_at FROM pag)),
             'Eventos curados financeiros; operações = pagamentos criados; entidades únicas = alunos distintos via mensalidades; vendas sem aluno não entram nas entidades.',
             'partial'
      UNION ALL
      SELECT 3, 'matriculas', 'Matrículas', 'admin_activity_events+matriculas',
             coalesce((SELECT events FROM ev_agg WHERE module = 'matriculas'), 0)::int,
             (SELECT operations FROM mat),
             (SELECT entities FROM mat),
             coalesce((SELECT actors FROM ev_agg WHERE module = 'matriculas'), 0)::int,
             greatest((SELECT last_at FROM ev_agg WHERE module = 'matriculas'), (SELECT last_at FROM mat)),
             'Eventos curados de secretaria; operações = matrículas criadas (registos filhos de lotes não contam como operações); entidades únicas = alunos distintos.',
             'partial'
      UNION ALL
      SELECT 4, 'documentos', 'Documentos', 'admin_activity_events+documentos_emitidos',
             coalesce((SELECT events FROM ev_agg WHERE module = 'documentos'), 0)::int,
             (SELECT operations FROM doc),
             (SELECT entities FROM doc),
             coalesce((SELECT actors FROM ev_agg WHERE module = 'documentos'), 0)::int,
             greatest((SELECT last_at FROM ev_agg WHERE module = 'documentos'), (SELECT last_at FROM doc)),
             'Eventos curados de documentos emitidos; operações = linhas criadas em documentos_emitidos; entidades únicas = alunos distintos.',
             'partial'
      UNION ALL
      SELECT 5, 'horarios', 'Horários', 'horario_eventos',
             (SELECT operations FROM hor),
             (SELECT operations FROM hor),
             (SELECT entities FROM hor),
             (SELECT actors FROM hor),
             (SELECT last_at FROM hor),
             'Fonte é o próprio log horario_eventos; cada linha é uma operação registada (DRAFT_SAVE, PUBLISH, UNPUBLISH, DELETE_VERSION); entidades = turmas distintas.',
             'event_log'
      UNION ALL
      SELECT 6, 'atribuicoes', 'Atribuições', 'turma_disciplinas_professores',
             NULL::int,
             (SELECT operations FROM atr),
             (SELECT entities FROM atr),
             NULL::int,
             (SELECT last_at FROM atr),
             'Apenas criação de vínculos em turma_disciplinas_professores; edições, substituições e remoções não têm log canónico nesta fonte; sem contagem de actores.',
             'creation_only'
    )
    SELECT jsonb_build_object(
      'ok', true, 'section', v_section, 'as_of', v_now, 'days', p_days, 'period', v_period,
      'sources', jsonb_build_object(
        'eventos', 'admin_activity_events / horario_eventos',
        'operacoes', 'admin_activity_events (lotes) / pagamentos / matriculas / documentos_emitidos / horario_eventos / turma_disciplinas_professores'
      ),
      'unmapped_events', (SELECT coalesce(sum(events), 0)::int FROM ev_agg WHERE module = 'outros'),
      'items', coalesce((
        SELECT jsonb_agg(to_jsonb(r) - 'ord' ORDER BY r.ord)
        FROM (
          SELECT ord, module, label, source, events, operations, unique_entities, actors, last_activity_at, semantics, coverage
          FROM rows
        ) r
      ), '[]'::jsonb)
    ) INTO v_result;
    RETURN v_result;
  END IF;

  WITH members AS (
    SELECT eu.user_id, eu.papel,
           coalesce(nullif(btrim(p.nome), ''), 'Perfil não disponível') AS nome
    FROM public.escola_users eu
    JOIN public.profiles p ON p.user_id = eu.user_id AND p.deleted_at IS NULL
    WHERE eu.escola_id = p_escola_id
      AND eu.papel <> 'aluno'
  ), period_access AS (
    SELECT coalesce(al.actor_id, al.user_id) AS user_id,
           count(*) FILTER (WHERE upper(coalesce(al.action, al.acao, '')) = 'LOGIN')::int AS logins,
           count(*) FILTER (WHERE al.command_center_source = 'portal_report' AND al.action = 'PAGE_VIEW')::int AS page_views,
           max(al.created_at) AS last_access_at
    FROM public.audit_logs al
    WHERE al.escola_id = p_escola_id
      AND al.created_at >= v_since AND al.created_at < v_until
      AND coalesce(al.actor_id, al.user_id) IS NOT NULL
      AND (upper(coalesce(al.action, al.acao, '')) = 'LOGIN'
           OR (al.command_center_source = 'portal_report' AND al.action = 'PAGE_VIEW'))
    GROUP BY coalesce(al.actor_id, al.user_id)
  ), period_ops AS (
    SELECT e.actor_id AS user_id,
           count(*)::int AS operations,
           max(e.occurred_at) AS last_op_at
    FROM public.admin_activity_events e
    WHERE e.escola_id = p_escola_id
      AND e.occurred_at >= v_since AND e.occurred_at < v_until
      AND e.actor_id IS NOT NULL
    GROUP BY e.actor_id
  ), history AS (
    SELECT h.user_id, max(h.ts) AS last_ever_at
    FROM (
      SELECT coalesce(al.actor_id, al.user_id) AS user_id, al.created_at AS ts
      FROM public.audit_logs al
      WHERE al.escola_id = p_escola_id
        AND coalesce(al.actor_id, al.user_id) IS NOT NULL
        AND (upper(coalesce(al.action, al.acao, '')) = 'LOGIN'
             OR (al.command_center_source = 'portal_report' AND al.action = 'PAGE_VIEW'))
      UNION ALL
      SELECT e.actor_id AS user_id, e.occurred_at AS ts
      FROM public.admin_activity_events e
      WHERE e.escola_id = p_escola_id
        AND e.actor_id IS NOT NULL
    ) h
    GROUP BY h.user_id
  ), school_history AS (
    SELECT min(s.ts) AS history_since
    FROM (
      SELECT min(al.created_at) AS ts
      FROM public.audit_logs al
      WHERE al.escola_id = p_escola_id
        AND (upper(coalesce(al.action, al.acao, '')) = 'LOGIN'
             OR (al.command_center_source = 'portal_report' AND al.action = 'PAGE_VIEW'))
      UNION ALL
      SELECT min(e.occurred_at) AS ts
      FROM public.admin_activity_events e
      WHERE e.escola_id = p_escola_id
    ) s
  ), combined AS (
    SELECT m.user_id, m.nome, m.papel,
           coalesce(pa.logins, 0) AS logins,
           coalesce(pa.page_views, 0) AS page_views,
           coalesce(po.operations, 0) AS operations,
           coalesce(pa.logins, 0) + coalesce(pa.page_views, 0) + coalesce(po.operations, 0) AS period_evidence,
           h.last_ever_at
    FROM members m
    LEFT JOIN period_access pa ON pa.user_id = m.user_id
    LEFT JOIN period_ops po ON po.user_id = m.user_id
    LEFT JOIN history h ON h.user_id = m.user_id
  ), statused AS (
    SELECT c.*,
           CASE WHEN c.period_evidence > 0 THEN 'active'
                WHEN c.last_ever_at IS NOT NULL THEN 'inactive'
                ELSE 'never_observed' END AS status,
           coalesce(c.last_ever_at, '1970-01-01T00:00:00Z'::timestamptz) AS last_activity_key
    FROM combined c
  ), ranked AS (
    SELECT * FROM statused
    WHERE p_cursor_id IS NULL
       OR (last_activity_key, user_id) < (p_cursor_at, v_adoption_cursor)
    ORDER BY last_activity_key DESC, user_id DESC
    LIMIT v_limit + 1
  ), shown AS (
    SELECT * FROM ranked ORDER BY last_activity_key DESC, user_id DESC LIMIT v_limit
  ), page_items AS (
    SELECT user_id, nome, papel, status, logins, page_views, operations, last_ever_at AS last_activity_at
    FROM shown
  )
  SELECT jsonb_build_object(
    'ok', true, 'section', v_section, 'as_of', v_now, 'days', p_days, 'period', v_period,
    'source', 'escola_users+audit_logs+admin_activity_events',
    'semantics', jsonb_build_object(
      'eligible_members', 'escola_users com papel diferente de aluno e perfil activo',
      'active', 'com evidência validada no período',
      'inactive', 'sem evidência no período mas com evidência histórica observada',
      'never_observed', 'sem evidência em todo o histórico observado; não prova que nunca acedeu'
    ),
    'summary', jsonb_build_object(
      'eligible_members', (SELECT count(*)::int FROM combined),
      'active', (SELECT count(*)::int FROM statused WHERE status = 'active'),
      'inactive', (SELECT count(*)::int FROM statused WHERE status = 'inactive'),
      'never_observed', (SELECT count(*)::int FROM statused WHERE status = 'never_observed')
    ),
    'coverage', jsonb_build_object(
      'status', 'partial',
      'history_since', (SELECT history_since FROM school_history),
      'sources', jsonb_build_array('audit_logs:LOGIN','audit_logs:portal_report:PAGE_VIEW','admin_activity_events'),
      'note', 'Ausência de evidência não prova que o membro nunca acedeu; apenas fontes validadas contam e o histórico de auditoria é parcial.'
    ),
    'items', coalesce((SELECT jsonb_agg(to_jsonb(pi) ORDER BY pi.last_activity_at DESC NULLS LAST, pi.user_id DESC) FROM page_items pi), '[]'::jsonb),
    'count', (SELECT count(*)::int FROM shown),
    'has_more', (SELECT count(*)::int FROM ranked) > v_limit,
    'next_cursor', CASE WHEN (SELECT count(*)::int FROM ranked) > v_limit THEN
      (SELECT jsonb_build_object('at', s.last_activity_key, 'id', s.user_id)
       FROM shown s ORDER BY s.last_activity_key ASC, s.user_id ASC LIMIT 1) END
  ) INTO v_result;
  RETURN v_result;
END;
$$;

CREATE OR REPLACE FUNCTION public.klasse_admin_school_observability_v1(
  p_escola_id uuid,
  p_section text,
  p_days integer DEFAULT 1,
  p_limit integer DEFAULT 50,
  p_cursor_at timestamptz DEFAULT NULL,
  p_cursor_id text DEFAULT NULL,
  p_from_date date DEFAULT NULL,
  p_to_date date DEFAULT NULL
)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
  SELECT klasse_super_admin_private.school_observability_v1(
    p_escola_id, p_section, p_days, p_limit, p_cursor_at, p_cursor_id, p_from_date, p_to_date
  );
$$;

REVOKE ALL ON FUNCTION klasse_super_admin_private.school_observability_v1(uuid,text,integer,integer,timestamptz,text,date,date) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.klasse_admin_school_observability_v1(uuid,text,integer,integer,timestamptz,text,date,date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION klasse_super_admin_private.school_observability_v1(uuid,text,integer,integer,timestamptz,text,date,date) TO authenticated;
GRANT EXECUTE ON FUNCTION public.klasse_admin_school_observability_v1(uuid,text,integer,integer,timestamptz,text,date,date) TO authenticated;

COMMIT;
